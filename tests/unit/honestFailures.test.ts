import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isSingleRowWrite, refuseEmptyWrite, withRowCount } from '@/integrations/supabase/singleWrite';
import { loginRefused, retryRefusedLogin } from '@/integrations/supabase/readFailures';
import { edgeErrorMessage, withEdgeReason } from '@/utils/edgeError';
import { watchDbReads } from '../../supabase/functions/_shared/db-read-watch';
import { requestContext } from '../../supabase/functions/_shared/request-context';
import { reportRefusedCopies } from '../../src/utils/clipboardNotice';
import { toast } from '../../src/hooks/use-toast';

vi.mock('../../src/hooks/use-toast', () => ({ toast: vi.fn() }));

const url = (q: string, table = 'orders') => `https://x.supabase.co/rest/v1/${table}?${q}`;

describe('a save that changed nothing is not a success', () => {
  it('watches one named record, and leaves bulk, conditional and read-back writes alone', () => {
    const plain = new Headers({ prefer: 'return=minimal' });
    expect(isSingleRowWrite(url('id=eq.1'), 'PATCH', plain)).toBe(true);
    expect(isSingleRowWrite(url('id=eq.1&status=eq.draft'), 'DELETE', plain)).toBe(true);
    expect(isSingleRowWrite(url('workspace_id=eq.1', 'finance_settings'), 'PATCH', plain)).toBe(true);
    expect(isSingleRowWrite(url('workspace_id=eq.1'), 'PATCH', plain)).toBe(false);
    expect(isSingleRowWrite(url('id=eq.1&cost=is.null'), 'PATCH', plain)).toBe(false);
    expect(isSingleRowWrite(url('id=in.(1,2)'), 'DELETE', plain)).toBe(false);
    expect(isSingleRowWrite(url('id=eq.1'), 'PATCH', new Headers({ prefer: 'return=representation' }))).toBe(false);
    expect(isSingleRowWrite(url('id=eq.1'), 'GET', plain)).toBe(false);
    expect(withRowCount(plain).get('prefer')).toBe('return=minimal,count=exact');
  });

  it('turns 0 rows into a refusal and passes everything else', async () => {
    const said = (range?: string) => refuseEmptyWrite(new Response(null, { status: 204, headers: range ? { 'content-range': range } : {} }));
    expect(said('*/0').status).toBe(404);
    expect((await said('*/0').json()).message).toMatch(/Nothing was changed/);
    expect(said('*/1').status).toBe(204);
    expect(said('0-9/10').status).toBe(204);
    expect(said().status).toBe(204);
  });

  it('is wired into the shared client', () => {
    const client = readFileSync('src/integrations/supabase/client.ts', 'utf8');
    expect(client).toMatch(/\.then\(refuseEmptyWrite\)/);
    expect(client).toMatch(/withEdgeReason\(functionsOf\.call/);
  });
});

describe('"none yet" is only said when everything was read', () => {
  it('an inline line uses NoneYet, a box uses HubEmptyState', () => {
    const list = String.raw`<(p|td|TableCell|div|li|CardContent)( [^>]*)?>(No|Nothing) [^<]* yet[^<]*</`;
    let hits: string[] = [];
    try { hits = execFileSync('git', ['grep', '-nE', list, '--', 'src/*.tsx'], { encoding: 'utf8' }).split('\n').filter(Boolean); } catch { hits = []; }
    const notALoad = /TaxDepreciationCard|SEOGenericCard|HubArtifact|PlanView2D|DocumentEditor|ArticleContent/;
    expect(hits.filter((l) => !notALoad.test(l) && !/match|filter|search/i.test(l.split(':').slice(2).join(':')))).toEqual([]);
  });

  it('a module list that did not load is not "switched off"', () => {
    expect(readFileSync('src/modules/_core/ModuleRoutes.tsx', 'utf8')).toMatch(/if \(failed\)[\s\S]+?if \(!enabled\)/);
  });
});

describe('a login the server briefly refused', () => {
  const refused = () => Response.json({ code: 'PGRST301', message: 'No suitable key' }, { status: 401 });

  it('is tried once more (nothing ran, so a write is safe too), and counts as not loaded when still refused', async () => {
    const answers = [refused(), Response.json([1])];
    expect((await retryRefusedLogin(async () => answers.shift()!, 0)).status).toBe(200);
    const send = vi.fn(async () => refused());
    expect(await loginRefused(await retryRefusedLogin(send, 0))).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a visitor without access is not retried', async () => {
    const send = vi.fn(async () => Response.json({ code: '42501', message: 'permission denied' }, { status: 401 }));
    expect(await loginRefused(await retryRefusedLogin(send, 0))).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('a refusal says why', () => {
  it('a server function error carries its reason, and its body can still be read', async () => {
    const context = Response.json({ error: 'The customer has no city.' }, { status: 422 });
    const client = withEdgeReason({ invoke: async () => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context } }) });
    const { error } = await client.invoke();
    expect(error.message).toBe('The customer has no city.');
    expect(await edgeErrorMessage(error)).toBe('The customer has no city.');
  });

  it('no caught failure is announced without its reason', () => {
    const grep = (pattern: string) => {
      try { return execFileSync('git', ['grep', '-nE', pattern, '--', 'src'], { encoding: 'utf8' }).split('\n').filter(Boolean); } catch { return []; }
    };
    expect(grep(String.raw`description: '(Failed to|Could not) `)).toEqual([]);
    expect(grep(String.raw`title: '(Failed to|Could not) [^']*', variant: 'destructive'`).filter((l) => !/Could not copy/.test(l))).toEqual([]);
  });
});

describe('a server function notices a database read that failed', () => {
  const read = (run: typeof fetch) => requestContext.run({ failedReads: [] }, async () => {
    const res = await watchDbReads(run)(url('select=id'));
    return { status: res.status, failed: requestContext.getStore()?.failedReads };
  });

  it('retries a dropped connection once', async () => {
    const run = vi.fn().mockResolvedValueOnce(new Response('', { status: 521 })).mockResolvedValueOnce(new Response('[]'));
    expect(await read(run as typeof fetch)).toEqual({ status: 200, failed: [] });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('notes a failed read, and never repeats a slow query or a write', async () => {
    const run = vi.fn().mockImplementation(async () => new Response('', { status: 500 }));
    expect(await read(run as typeof fetch)).toEqual({ status: 500, failed: ['orders: 500'] });
    await watchDbReads(run as typeof fetch)(url('id=eq.1'), { method: 'PATCH' });
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('a copy the browser refused is not reported as copied', () => {
  it('announces the refusal after the caller has spoken, and still rejects', async () => {
    vi.useFakeTimers();
    const clipboard = { writeText: vi.fn().mockRejectedValue(new Error('denied')) } as unknown as Clipboard;
    reportRefusedCopies(clipboard);
    await expect(clipboard.writeText('RF18')).rejects.toThrow('denied');
    expect(toast).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Nothing was copied' }));
    vi.useRealTimers();
  });
});
