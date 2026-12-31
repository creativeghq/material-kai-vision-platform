const BASE = 'https://api.storecove.com/api/v2';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 12 * 1024 * 1024;

export class AccessPointError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface PeppolCredentials { apiKey: string; legalEntityId: number }

interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export async function peppolCredentials(db: RpcClient, workspaceId: string): Promise<PeppolCredentials | null> {
  const { data, error } = await db.rpc('peppol_credentials', { p_workspace_id: workspaceId });
  if (error) throw new Error(`The Peppol connection could not be read: ${error.message}`);
  const row = (data as { api_key: string; legal_entity_id: number }[] | null)?.[0];
  return row ? { apiKey: row.api_key, legalEntityId: Number(row.legal_entity_id) } : null;
}

function reasonOf(raw: string): string {
  try {
    const j = JSON.parse(raw);
    const list = Array.isArray(j) ? j : j?.errors ?? [j];
    const text = (list as Record<string, unknown>[]).map((e) => [e.source, e.details ?? e.message ?? e.error].filter(Boolean).join(': ')).filter(Boolean).join(' · ');
    if (text) return text.slice(0, 600);
  } catch { /* not JSON */ }
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** AccessPointError = it answered with a refusal; any other error = no answer, so the call may have worked. */
export async function storecove<T>(apiKey: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T | null> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) { await res.body?.cancel(); throw new AccessPointError('The answer is too large.', 413); }
  const raw = await res.text();
  if (!res.ok) throw new AccessPointError(reasonOf(raw) || `Storecove answered ${res.status}`, res.status);
  return raw.trim() ? JSON.parse(raw) as T : null;
}
