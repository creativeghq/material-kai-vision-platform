import { describe, expect, it, vi } from 'vitest';

import { shareReads } from '@/integrations/supabase/sharedReads';

const BASE = 'https://x.supabase.co/rest/v1';

function setup() {
  let n = 0;
  const release: (() => void)[] = [];
  const run = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => {
    const body = JSON.stringify({ n: ++n });
    return new Promise<Response>((resolve) => { release.push(() => resolve(new Response(body))); });
  });
  return { run, shared: shareReads(run as unknown as typeof fetch), flush: () => release.splice(0).forEach((r) => r()) };
}
const json = async (p: Promise<Response>) => (await p).json();

describe('shareReads', () => {
  it('sends identical reads in flight once and gives each caller its own body', async () => {
    const { run, shared, flush } = setup();
    const a = shared(`${BASE}/modules?select=*`);
    const b = shared(`${BASE}/modules?select=*`);
    flush();
    expect(await Promise.all([json(a), json(b)])).toEqual([{ n: 1 }, { n: 1 }]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never shares across users, workspaces or arguments', () => {
    const { run, shared } = setup();
    void shared(`${BASE}/orders`, { headers: { authorization: 'Bearer a' } });
    void shared(`${BASE}/orders`, { headers: { authorization: 'Bearer b' } });
    void shared(`${BASE}/orders`, { headers: { authorization: 'Bearer a', 'x-workspace-id': '2' } });
    void shared(`${BASE}/rpc/get_order_board`, { method: 'POST', body: '{"p":1}' });
    void shared(`${BASE}/rpc/get_order_board`, { method: 'POST', body: '{"p":2}' });
    expect(run).toHaveBeenCalledTimes(5);
  });

  it('keeps nothing once the answer has arrived', async () => {
    const { run, shared, flush } = setup();
    const first = shared(`${BASE}/orders`);
    flush();
    await first;
    await Promise.resolve();
    void shared(`${BASE}/orders`);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a re-read after a write never joins a read that began before or during it', async () => {
    const { run, shared, flush } = setup();
    void shared(`${BASE}/orders`);
    const write = shared(`${BASE}/orders?id=eq.1`, { method: 'PATCH', body: '{}' });
    void shared(`${BASE}/orders`);
    flush();
    await write;
    void shared(`${BASE}/orders`);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('always sends writes and unknown functions', () => {
    const { run, shared } = setup();
    void shared(`${BASE}/orders`, { method: 'POST', body: '{}' });
    void shared(`${BASE}/orders`, { method: 'POST', body: '{}' });
    void shared(`${BASE}/rpc/issue_invoice`, { method: 'POST', body: '{}' });
    void shared(`${BASE}/rpc/issue_invoice`, { method: 'POST', body: '{}' });
    expect(run).toHaveBeenCalledTimes(4);
  });
});
