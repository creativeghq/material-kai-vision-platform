import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { (globalThis as any).Deno = { env: { get: () => undefined } }; });
const E = '../../supabase/functions';
vi.mock('../../supabase/functions/_shared/ai-client.ts', () => ({ callClaudeMessages: vi.fn() }));
vi.mock('../../supabase/functions/_shared/b2b-company-query.ts', () => ({}));
vi.mock('../../supabase/functions/_shared/ssrf-guard.ts', () => ({ assertSafeUrl: async (u: string) => u }));
vi.mock('../../supabase/functions/_shared/credit-utils.ts', () => ({
  checkCreditBalance: vi.fn(async () => ({ sufficient: true })), debitExternalServiceCredits: vi.fn(),
}));
const { ran } = vi.hoisted(() => ({ ran: vi.fn() }));
vi.mock('../../supabase/functions/flow-engine/actions/index.ts', () => ({ executeAction: ran }));

const { resolveTemplate } = await import(`${E}/flow-engine/lib/templates.ts`);
const { matchesConfig } = await import(`${E}/flow-engine/lib/config.ts`);
const { httpRequest, hunterFindContacts } = await import(`${E}/flow-engine/actions/external.ts`);
const { executeFlowGraph, RunFailed } = await import(`${E}/flow-engine/walker.ts`);
const credits = await import(`${E}/_shared/credit-utils.ts`);

const answering = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));
const run = (resolved: Record<string, unknown>, more = {}) =>
  ({ supabase: {}, actionType: '', config: resolved, resolved, context: { trigger: { data: {} } }, event: {}, ...more }) as any;

beforeEach(() => vi.clearAllMocks());

describe('filling in a message', () => {
  const ctx = { trigger: { data: { name: null, lines: { count: 2 }, n: 0 } } };
  it('writes nothing for an empty value, never the word null or [object Object]', () => {
    expect(resolveTemplate('Hi {{trigger.data.name}}!', ctx)).toBe('Hi !');
    expect(resolveTemplate('{{trigger.data.lines}} {{trigger.data.n}}', ctx)).toBe('{"count":2} 0');
    expect(resolveTemplate('{{trigger.data.missing}}', ctx)).toBe('{{trigger.data.missing}}');
  });
});

describe('a web request', () => {
  it('keeps a reply that is not JSON, and sends a POST once', async () => {
    vi.stubGlobal('fetch', answering('OK'));
    expect(await httpRequest(run({ url: 'https://x.test' }))).toEqual({ status: 200, ok: true, body: 'OK' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not repeat a POST that failed: it may have arrived', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout'); }));
    await expect(httpRequest(run({ url: 'https://x.test' }))).rejects.toThrow('timeout');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('a paid lookup', () => {
  const tenant = { scope: { workspaceId: 'w', isGlobal: false, ownerUserId: 'o' } };
  it('is not charged when the provider refused it', async () => {
    (globalThis as any).Deno.env.get = (k: string) => (k === 'HUNTER_API_KEY' ? 'k' : undefined);
    vi.stubGlobal('fetch', answering('{"errors":[]}', 401));
    await expect(hunterFindContacts(run({ domain: 'x.test' }, tenant))).rejects.toThrow('Hunter API error 401');
    expect(credits.debitExternalServiceCredits).not.toHaveBeenCalled();
  });
});

describe('narrowing a flow to some events', () => {
  it('ignores blank settings and matches lists', () => {
    expect(matchesConfig({ stage: '', cron: '* * * * *' }, { stage: 'won' })).toBe(true);
    expect(matchesConfig({ stage: ['won', 'lost'] }, { stage: 'won' })).toBe(true);
    expect(matchesConfig({ stage: 'lost' }, { stage: 'won' })).toBe(false);
  });
});

describe('the walk', () => {
  const written: Array<Record<string, any>> = [];
  const db = {
    from: () => {
      const q: any = {
        insert: (row: any) => { written.push(row); return q; }, update: (row: any) => { written.push(row); return q; },
        select: () => q, eq: () => q, single: async () => ({ data: { id: 's' }, error: null }),
        then: (ok: (v: unknown) => unknown) => ok({ data: null, error: null }),
      };
      return q;
    },
  } as any;
  const node = (id: string, type: string, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { label: id, category: 'action', config: {}, ...data } });
  const graph = {
    nodes: [
      node('t', 'triggerNode'),
      node('loop', 'conditionNode', { conditionType: 'loop', config: { collection_field: '{{trigger.data.people}}', item_variable: 'person' } }),
      node('bell', 'actionNode'), node('after', 'actionNode'), node('beside', 'actionNode'),
    ],
    edges: [['t', 'loop'], ['loop', 'bell'], ['bell', 'after'], ['t', 'beside']].map(([source, target], i) => ({ id: String(i), source, target })),
    viewport: { x: 0, y: 0, zoom: 1 },
  } as any;
  const walk = () => executeFlowGraph(db, graph, 'run', { people: ['a', 'b', 'c'] }, false);

  it('one person failing in a loop costs nobody else their notification', async () => {
    const reached: unknown[] = [];
    ran.mockImplementation(async (_db: unknown, n: any, ctx: any) => {
      if (n.id !== 'bell') { reached.push(n.id); return {}; }
      if (ctx.person === 'a') throw new Error('no such user');
      reached.push(ctx.person);
      return {};
    });
    await expect(walk()).rejects.toThrow(RunFailed);
    expect(reached).toEqual(['b', 'c', 'beside']);
    expect(written.filter((r) => String(r.node_label).startsWith('bell')).map((r) => r.status)).toEqual(['failed', 'completed', 'completed']);
    expect(written.at(-1)).toMatchObject({ status: 'failed', error_message: '1 of 3 repeats failed: no such user', error_node_id: 'loop' });
  });

  it('what follows the repeated step runs once', async () => {
    ran.mockResolvedValue({});
    expect(await walk()).toEqual({ waits: 0 });
    expect(ran.mock.calls.map((c) => c[1].id)).toEqual(['bell', 'bell', 'bell', 'beside', 'after']);
  });
});
