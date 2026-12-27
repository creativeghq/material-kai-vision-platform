const JOIN_WINDOW_MS = 1_000;
const READ_RPC = /\/rest\/v1\/rpc\/(get_|list_|my_|workspace_quota$|workspace_plan_level$|hr_overview_analytics$)/;

interface Shared { promise: Promise<Response>; startedAt: number }

function readKey(url: string, method: string, init?: RequestInit): string | null {
  if (!url.includes('/rest/v1/') || init?.signal) return null;
  const path = url.split('?')[0];
  if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && READ_RPC.test(path))) return null;
  if (init?.body != null && typeof init.body !== 'string') return null;
  const headers = [...new Headers(init?.headers)].map(([k, v]) => `${k}:${v}`).sort().join('\n');
  return `${method} ${url}\n${headers}\n${init?.body ?? ''}`;
}

export function shareReads(run: typeof fetch): typeof fetch {
  const inflight = new Map<string, Shared>();
  return (input, init) => {
    if (typeof input !== 'string' && !(input instanceof URL)) { inflight.clear(); return run(input, init); }
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const key = readKey(url, method, init);
    if (!key) {
      const reads = method === 'GET' || method === 'HEAD' || url.includes('/auth/v1/');
      if (reads) return run(input, init);
      // Before AND after: a re-read following this write must never join a read that began before it.
      inflight.clear();
      return run(input, init).finally(() => inflight.clear());
    }
    const hit = inflight.get(key);
    if (hit && Date.now() - hit.startedAt < JOIN_WINDOW_MS) return hit.promise.then((r) => r.clone());
    const entry: Shared = { promise: run(input, init), startedAt: Date.now() };
    inflight.set(key, entry);
    const done = () => { if (inflight.get(key) === entry) inflight.delete(key); };
    entry.promise.then(done, done);
    return entry.promise.then((r) => r.clone());
  };
}
