/** Zernio API v2, where the ads routes live. Same key as `zernioApi` (v1); await ensureZernioSecrets() first. */
import { zernioKey } from './zernio.ts';

const BASE = 'https://api.zernio.com/v2';

/** Zernio answered and refused. A network error or a 5xx on a write is the other case: the outcome is not known. */
export class ZernioV2Error extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

export async function zernioV2(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string,
  init: { query?: Record<string, string | number | undefined>; body?: unknown; idempotencyKey?: string } = {},
): Promise<any> {
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${zernioKey()}`,
      'Content-Type': 'application/json',
      ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { error: { message: text.slice(0, 300) } }; }
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new ZernioV2Error(sentence(e) || `The ads service answered ${res.status}`, res.status, String(e.code ?? ''));
  }
  return body;
}

/** The network's own words when it gave any: Zernio's `message` is often only "the platform refused". */
export function sentence(e: any): string {
  const p = e?.details?.platformError;
  const own = p?.error_user_msg ?? p?.message;
  return [e?.message, own && own !== e?.message ? own : null].filter(Boolean).join(' ');
}

export async function zernioV2All(path: string, query: Record<string, string | number | undefined> = {}, maxPages = 20): Promise<any[]> {
  const rows: any[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await zernioV2('GET', path, { query: { ...query, cursor } });
    if (!Array.isArray(res?.data)) throw new Error('The ads service answered without a list.');
    rows.push(...res.data);
    cursor = res.pagination?.nextCursor ?? undefined;
    if (!cursor) return rows;
  }
  throw new Error('The ad account has more entries than can be read at once.');
}
