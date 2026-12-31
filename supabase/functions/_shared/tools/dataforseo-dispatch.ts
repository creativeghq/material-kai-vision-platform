/** The ONE way an edge function reaches DataForSEO. */

import { openSpendGate, dataForSeoTaskError, type SpendGate } from './dataforseo-spend-gate.ts';
import { describeUpstreamError } from '../tool-result-shape.ts';
import { createClient } from '@supabase/supabase-js';
import { resolveSecret } from '../secrets.ts';

export interface DataForSeoAttribution {
  user_id?: string;
  workspace_id?: string;
  /** `metered_upstream` rides along here; MIVAA turns the whole object into a CostAttribution. */
  [key: string]: unknown;
}

export interface DataForSeoCall {
  ok: boolean;
  /**
   * Normalized `DataForSEOResult`: { items, raw, status_code, cost_usd, latency_ms, error }.
   *
   * `items` stays loose because its shape is DataForSEO's and differs per endpoint — a keyword
   * item, a backlink row and a business listing share only the array. Narrowing it here would
   * mean 70 endpoint interfaces mirroring a third party's undocumented drift; callers read the
   * three or four fields they need and are responsible for `?? null` on each.
   */
  // deno-lint-ignore no-explicit-any
  data?: { items?: any[]; cost_usd?: number; [key: string]: any };
  error?: string;
}

// Read per call: the edge bootstrap fills env at handler entry, after this module has loaded.
const gatewayUrl = () => Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

/** An admin-saved CRON_SECRET lives only in platform_secrets, which Deno.env never sees. */
async function cronSecret(): Promise<string> {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const secret = (await resolveSecret(db, 'CRON_SECRET')).value;
  if (!secret) throw new Error('CRON_SECRET not configured');
  return secret;
}

/**
 * Tell MIVAA this call's credits are already reserved here.
 *
 * Set only when the gate actually metered, so a pass-through (no payer, no pricing row) still
 * pays MIVAA's unit rather than nothing.
 */
export function meteredAttribution(
  gate: SpendGate,
  attribution?: DataForSeoAttribution,
): Record<string, unknown> | undefined {
  if (!gate.metered || !attribution) return attribution;
  return { ...attribution, metered_upstream: true };
}

/** A method name or route segment: lowercase words, `_`/`-`/`/` only, never a `..` traversal. */
export function isSafeRouteSegment(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z0-9_/-]+$/.test(v) && !v.includes('..') && !v.startsWith('/') && !v.includes('//');
}

/**
 * Total upstream cost of a composite response. Returns undefined — never 0 — when no section
 * reports one, so the gate keeps its reserve rather than settling a paid call to free.
 */
export function sumSectionCost(data: any): number | undefined {
  if (!data || typeof data !== 'object') return undefined;
  if (typeof data.cost_usd === 'number') return data.cost_usd;
  const sections = data.sections;
  if (!sections || typeof sections !== 'object') return undefined;
  let total = 0;
  let seen = false;
  for (const section of Object.values(sections as Record<string, any>)) {
    const c = Number(section?.cost_usd);
    if (Number.isFinite(c)) { total += c; seen = true; }
  }
  return seen ? total : undefined;
}

export class SpendRefused extends Error {}

/**
 * A raw MIVAA DataForSEO POST behind the spend gate, for a caller that parses the reply itself.
 * A refused or failed call settles to 0; a composite settles to the sum of its sections.
 */
export async function gatedGatewayPost(
  kind: string,
  path: string,
  payload: Record<string, unknown>,
  attribution: { user_id?: string | null; workspace_id?: string | null } | undefined,
  opts: { signal?: AbortSignal; composite?: boolean } = {},
  // deno-lint-ignore no-explicit-any
): Promise<{ ok: boolean; status: number; parsed: any }> {
  const secret = await cronSecret();
  const attr = attribution ? { ...attribution, user_id: attribution.user_id ?? undefined, workspace_id: attribution.workspace_id ?? undefined } : undefined;
  const gate = await openSpendGate(kind, attr?.user_id, payload, attr?.workspace_id);
  if (!gate.ok) throw new SpendRefused(gate.message);
  let resp: Response;
  let text: string;
  try {
    resp = await fetch(`${gatewayUrl()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      signal: opts.signal,
      body: JSON.stringify({ ...payload, attribution: meteredAttribution(gate, attr as DataForSeoAttribution | undefined) }),
    });
    text = await resp.text();
  } catch (e) {
    await gate.settle(0);
    throw e;
  }
  // deno-lint-ignore no-explicit-any
  let parsed: any = null;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  const data = parsed?.data;
  const reported = opts.composite ? sumSectionCost(data) : (typeof data?.cost_usd === 'number' ? data.cost_usd : undefined);
  await gate.settle(!resp.ok ? 0 : reported ?? (parsed?.success === false ? 0 : undefined));
  return { ok: resp.ok, status: resp.status, parsed };
}

/** One gated POST answered as `{ ok, data }` or `{ ok, error }`; never throws. */
async function ask(
  kind: string,
  path: string,
  payload: Record<string, unknown>,
  attribution: DataForSeoAttribution | undefined,
  composite = false,
): Promise<DataForSeoCall> {
  try {
    const { ok, status, parsed } = await gatedGatewayPost(kind, path, payload, attribution, { composite });
    if (!ok) return { ok: false, error: describeUpstreamError(status, parsed) };
    const taskError = dataForSeoTaskError(parsed?.data);
    return taskError ? { ok: false, error: taskError } : { ok: true, data: parsed?.data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'network error' };
  }
}

/**
 * Call `POST /api/v1/seo-agent/dataforseo/{kind}` on MIVAA. `kind` is a method name on
 * `DataForSEOUnifiedClient` (whitelisted there); `params` is forwarded as **kwargs, so a name the
 * method does not declare is refused.
 */
export function callDataForSEO(
  kind: string,
  params: Record<string, unknown>,
  attribution?: DataForSeoAttribution,
): Promise<DataForSeoCall> {
  if (!isSafeRouteSegment(kind) || kind.includes('/')) {
    return Promise.resolve({ ok: false, error: `invalid DataForSEO kind: ${String(kind).slice(0, 60)}` });
  }
  return ask(kind, `/api/v1/seo-agent/dataforseo/${kind}`, { params }, attribution);
}

/** Routes that fan out to several DataForSEO calls (site-review, brand-search, keyword-gap, quick-page). */
export function callSEOAgentRoute(
  path: string,
  { attribution, ...body }: Record<string, any>,
): Promise<DataForSeoCall> {
  if (!isSafeRouteSegment(path)) {
    return Promise.resolve({ ok: false, error: `invalid SEO route: ${String(path).slice(0, 60)}` });
  }
  return ask(`composite_${path}`, `/api/v1/seo-agent/${path}`, body, attribution, true);
}

/** The keyword research engine: live SERP, related keywords and competitors for one subject. */
export function callOpportunities(
  body: Record<string, unknown>,
  attribution: DataForSeoAttribution,
): Promise<DataForSeoCall> {
  return ask('composite_opportunities', '/api/v1/mention-monitoring/opportunities-stateless', body, attribution);
}
