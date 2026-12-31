/** One retry for a database read the network dropped, and a note of every read that still failed. */
import { requestContext } from './request-context.ts';

const DROPPED = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525]);
const RETRY_AFTER_MS = 400;

const readTarget = (input: RequestInfo | URL, init?: RequestInit): string | null => {
  const isRequest = input instanceof Request;
  const method = (init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return null;
  return /\/rest\/v1\/([a-z0-9_]+)/i.exec(isRequest ? input.url : String(input))?.[1] ?? null;
};

export function watchDbReads(run: typeof fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const table = readTarget(input, init);
    if (!table) return run(input, init);
    const aborted = () => init?.signal?.aborted || (input instanceof Request && input.signal.aborted);
    const attempt = () => run(input instanceof Request ? input.clone() : input, init);
    const failed = (why: string) => { requestContext.getStore()?.failedReads?.push(`${table}: ${why}`); };
    let res: Response | null = null;
    try { res = await attempt(); } catch (e) { if (aborted()) throw e; }
    if (!res || DROPPED.has(res.status)) {
      await res?.body?.cancel();
      await new Promise((done) => setTimeout(done, RETRY_AFTER_MS));
      try { res = await attempt(); } catch (e) { failed('no connection'); throw e; }
    }
    // 406 is `.single()` finding no row, which is an answer.
    if (res.status >= 500 || res.status === 400 || res.status === 404) failed(String(res.status));
    return res;
  };
}
