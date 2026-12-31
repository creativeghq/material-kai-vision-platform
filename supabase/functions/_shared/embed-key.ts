/** Embed-key authentication for the public embed surface (#321 M1, #258). */
import type { DbClient } from './supabase-client.ts';
import { embedCorsHeaders } from './cors.ts';

export type EmbedScopeType = 'all' | 'categories' | 'products' | 'blueprints';

export interface EmbedKeyContext {
  keyId: string;
  /** The key as the merchant's page sent it. Public by design; used only to build links back into the embed. */
  publicKey: string;
  /** Derived from the key row. The ONLY source of tenancy on an embed request. */
  workspaceId: string;
  /**
   * Which slice of the published catalog this key may read.
   *
   * Enforced server-side on every action. It cannot be a request parameter: the key is public, so
   * anything the request can say, an attacker can say too.
   */
  scopeType: EmbedScopeType;
  scopeValues: string[];
  /** CORS headers every response on this request must carry. */
  cors: Record<string, string>;
}

/** Combine id restrictions, where `null` means "no restriction" and `[]` means "nothing matches". */
export function intersectIdFilters(...filters: (string[] | null)[]): string[] | null {
  const present = filters.filter((f): f is string[] => f !== null);
  if (present.length === 0) return null;
  return present.reduce((acc, next) => {
    const nextSet = new Set(next);
    return acc.filter((id) => nextSet.has(id));
  });
}

export type EmbedAuthResult =
  | { ok: true; ctx: EmbedKeyContext }
  | { ok: false; response: Response };

/** Header first (what the web component sends), query param second (hand-written <img>/link uses). */
export function readEmbedKey(req: Request): string | null {
  const header = req.headers.get('x-embed-key');
  if (header && header.trim()) return header.trim();
  try {
    const param = new URL(req.url).searchParams.get('key');
    if (param && param.trim()) return param.trim();
  } catch {
    // Unparseable URL — treat as no key.
  }
  return null;
}

/** A refusal the CALLING PAGE CAN READ. */
function readableRefusal(req: Request, message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': req.headers.get('Origin') ?? '*',
      'Vary': 'Origin',
    },
  });
}

/**
 * Preflight. A browser sends no custom headers on OPTIONS, so without `?key=` the key is unknown and
 * the answer is permissive: the real request is where the key and its origins are checked.
 */
export async function answerEmbedPreflight(supabase: DbClient, req: Request): Promise<Response> {
  const key = new URL(req.url).searchParams.get('key');
  if (!key) {
    return new Response(null, {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': req.headers.get('Origin') ?? '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-embed-key',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin',
      },
    });
  }
  const { data } = await supabase.from('material_kai_keys').select('allowed_origins')
    .eq('api_key', key).eq('is_active', true).maybeSingle();
  const cors = embedCorsHeaders(req, (data?.allowed_origins as string[] | null) ?? null);
  return new Response(null, { status: cors ? 200 : 403, headers: cors ?? { 'Vary': 'Origin' } });
}

/** JSON response carrying this request's per-key CORS headers. */
export function embedJson<T>(body: T, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

/**
 * Resolve the caller's embed key to a workspace, or produce the refusal to return.
 *
 * `supabase` must be the SERVICE-ROLE client: the caller is anonymous by design, so there is no
 * JWT for RLS to act on. That makes the checks below the whole of the access control, which is
 * why they are here and not copied into each endpoint.
 */
export async function authenticateEmbedKey(
  supabase: DbClient,
  req: Request,
): Promise<EmbedAuthResult> {
  const key = readEmbedKey(req);
  if (!key) return { ok: false, response: readableRefusal(req, 'Missing embed key', 401) };

  // Plaintext compare is correct: an embed key ships in the merchant's page source and is bounded by
  // `allowed_origins`, not secrecy (#390 hashed it and was reverted). Partner `api_keys` ARE hashed.
  const { data: row, error } = await supabase
    .from('material_kai_keys')
    .select('id, workspace_id, is_active, expires_at, allowed_origins, rate_limit_per_minute, scope_type, scope_values, key_kind')
    .eq('api_key', key)
    .maybeSingle();

  // One indistinguishable answer for unknown / disabled / expired, so the endpoint cannot be used
  // to test which keys exist.
  if (error || !row || !row.is_active) {
    return { ok: false, response: readableRefusal(req, 'Invalid embed key', 401) };
  }
  if (row.expires_at && new Date(row.expires_at as string) < new Date()) {
    return { ok: false, response: readableRefusal(req, 'Invalid embed key', 401) };
  }

  const cors = embedCorsHeaders(req, row.allowed_origins as string[] | null);
  if (!cors) {
    return {
      ok: false,
      response: readableRefusal(req, 'This origin is not allowed to use this embed key', 403),
    };
  }

  // Quota AFTER the origin check — a blocked origin should not be able to burn a tenant's budget.
  const { data: allowed, error: quotaError } = await supabase.rpc('consume_embed_key_quota', {
    p_key_id: row.id as string,
    p_limit: (row.rate_limit_per_minute as number | null) ?? 60,
  });
  // Fail CLOSED. A quota check that errors is not evidence of headroom, and this endpoint is
  // anonymous — treating an outage as "allow" turns one broken RPC into an open relay.
  if (quotaError) {
    return { ok: false, response: embedJson({ error: 'Rate limit unavailable' }, 503, cors) };
  }
  if (allowed === false) {
    return {
      ok: false,
      response: embedJson({ error: 'Rate limit exceeded for this embed key' }, 429, cors),
    };
  }

  // A tools key serves no catalogue, and its stored scope is 'all' — so it must not reach scoping as 'all'.
  const toolsKey = row.key_kind === 'tools';
  return {
    ok: true,
    ctx: {
      keyId: row.id as string,
      publicKey: key,
      workspaceId: row.workspace_id as string,
      // Default to the most restrictive reading of a missing value. A row that somehow carries no
      // scope_type is a bug, and an unrecognised one must not fall through to "serve everything".
      scopeType: toolsKey ? 'products' : (['all', 'categories', 'products', 'blueprints'] as const).includes(row.scope_type as EmbedScopeType)
        ? (row.scope_type as EmbedScopeType)
        : 'products',
      scopeValues: toolsKey ? [] : (row.scope_values as string[] | null) ?? [],
      cors,
    },
  };
}
