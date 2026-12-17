/** gsc-api — Google Search Console integration for connected websites. */

import { createClient } from '@supabase/supabase-js';
import { HttpError, withApiLogging } from '../_shared/api-logger.ts';
import { authenticate, isCronAuthorized, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { inspectSiteUrls, buildInspectionQueue, INSPECT_QUOTA_PER_DAY } from './urlInspection.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { consumeOAuthNonce, issueOAuthNonce, timingSafeEqualHex } from '../_shared/google-oauth.ts';
import { guardedFetch } from '../_shared/ssrf-guard.ts';
import { AI_REFERRAL_SOURCE_REGEX } from '../_shared/ai-crawler.ts';
import {
  GA_BREAKDOWNS, GA_COHORT, GA_FUNNELS, GA_FUNNEL_MIN_STEPS, GA_REALTIME,
  type GaBreakdownSpec,
} from '../_shared/gaVocabulary.generated.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
// Lazy getters so the platform_secrets bootstrap (run at handler entry) is honored.
const GOOGLE_CLIENT_ID = () => Deno.env.get('GOOGLE_CLIENT_ID') || '';
const GOOGLE_CLIENT_SECRET = () => Deno.env.get('GOOGLE_CLIENT_SECRET') || '';
const APP_URL = () => (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
// The redirect_uri sent to Google (and echoed at token-exchange) — this function itself.
// Register THIS exact URL in the Google client. Override via GOOGLE_OAUTH_REDIRECT_URI only if needed.
const GOOGLE_REDIRECT_URI = () => Deno.env.get('GOOGLE_OAUTH_REDIRECT_URI') || `${SUPABASE_URL}/functions/v1/gsc-api`;

// Analytics rides the SAME Google grant. `include_granted_scopes=true` on the consent
// URL means asking for this later MERGES it into the existing authorization rather than
// replacing it, so widening the scope cannot break a working Search Console connection —
// the user re-consents once and keeps both.
// `webmasters` (not `.readonly`): sitemap submission and removal need write access.
// `content`: Merchant Center — register the product feed and read item disapprovals.
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/content https://www.googleapis.com/auth/analytics.readonly openid email';
const GA_ADMIN_URL = 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries';
const GA_DATA_URL = (prop: string) => `https://analyticsdata.googleapis.com/v1beta/${prop}:runReport`;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SITES_URL = 'https://www.googleapis.com/webmasters/v3/sites';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
/** Stop starting work here; the gateway cuts the request at 150s. */
const RUN_DEADLINE_MS = 120_000;
const RECONNECT_MESSAGE = 'Google access for this site was revoked or has expired. Reconnect Search Console to resume syncing.';

/** The Google grant itself is gone: no retry fixes it, only the user reconnecting. */
class GrantRevokedError extends HttpError {
  constructor(detail?: string) {
    super(409, detail ? `${RECONNECT_MESSAGE} (Google: ${detail})` : RECONNECT_MESSAGE);
  }
}

function errorStatus(e: unknown, fallback: number): number {
  return e instanceof HttpError ? e.status : fallback;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
/** 302 back to the app's Websites tab with a status flag (no OAuth code in the URL). */
function redirectToApp(params: Record<string, string>): Response {
  const u = new URL(`${APP_URL()}/profile`);
  u.searchParams.set('tab', 'websites');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString() } });
}

// ── state signing: HMAC-SHA256 over "website_id.user_id.ts" with the service key ──
async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SERVICE_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
// deno-lint-ignore no-explicit-any
async function signState(db: any, websiteId: string, userId: string): Promise<string> {
  const payload = `${websiteId}.${userId}.${Date.now()}.${await issueOAuthNonce(db, userId)}`;
  return `${payload}.${await hmac(payload)}`;
}
// deno-lint-ignore no-explicit-any
async function verifyState(db: any, state: string): Promise<{ websiteId: string; userId: string } | null> {
  const parts = (state || '').split('.');
  if (parts.length !== 5) return null;
  const [websiteId, userId, ts, nonce, sig] = parts;
  if (!websiteId || !userId || !ts || !nonce) return null;
  if (Date.now() - Number(ts) > STATE_TTL_MS) return null;
  if (!timingSafeEqualHex(sig, await hmac(`${websiteId}.${userId}.${ts}.${nonce}`))) return null;
  return (await consumeOAuthNonce(db, nonce, userId)) ? { websiteId, userId } : null;
}

function domainOf(url: string): string {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./i, ''); }
  catch { return String(url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0] || ''; }
}
function matchProperty(sites: any[], domain: string): string | null {
  const urls: string[] = (sites || []).map((s) => s.siteUrl).filter(Boolean);
  const scDomain = `sc-domain:${domain}`;
  if (urls.includes(scDomain)) return scDomain;
  return urls.find((u) => { try { return domainOf(u) === domain; } catch { return false; } }) || null;
}

/** The bare domain a Search Console property covers — `sc-domain:x` and `https://x/` both give x. */
function propertyDomain(property: string): string {
  const p = (property || '').trim();
  return p.toLowerCase().startsWith('sc-domain:')
    ? p.slice('sc-domain:'.length).replace(/^www\./i, '').toLowerCase()
    : domainOf(p).toLowerCase();
}

/** Is `property` a property this connected website may legitimately claim? */
function propertyClaimError(sites: any[], property: string, websiteUrl: string): string | null {
  const entry = (sites || []).find((s) => s?.siteUrl === property);
  if (!entry) {
    return 'That property is not available to the connected Google account. Pick one from the list.';
  }
  if (String(entry.permissionLevel || '') === 'siteUnverifiedUser') {
    return 'The connected Google account is not a verified owner or user of that property.';
  }
  const site = domainOf(websiteUrl).toLowerCase();
  const prop = propertyDomain(property);
  if (!prop || !site) return 'Could not compare that property against this website\'s domain.';
  if (prop !== site && !site.endsWith(`.${prop}`)) {
    return `That property covers ${prop}, which is not this website (${site}).`;
  }
  return null;
}

// ── Google token helpers ─────────────────────────────────────────────────────────
async function exchangeCode(code: string): Promise<any> {
  const body = new URLSearchParams({
    code, client_id: GOOGLE_CLIENT_ID(), client_secret: GOOGLE_CLIENT_SECRET(),
    redirect_uri: GOOGLE_REDIRECT_URI(), grant_type: 'authorization_code',
  });
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.error || `token exchange ${r.status}`);
  return j;
}
async function refreshToken(refresh: string): Promise<any> {
  const body = new URLSearchParams({
    refresh_token: refresh, client_id: GOOGLE_CLIENT_ID(), client_secret: GOOGLE_CLIENT_SECRET(), grant_type: 'refresh_token',
  });
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = j.error_description || j.error || `token refresh ${r.status}`;
    if (j.error === 'invalid_grant' || j.error === 'unauthorized_client' || r.status === 401) throw new GrantRevokedError(detail);
    throw new Error(detail);
  }
  return j;
}

/** Stops the crons retrying a dead grant; the status RPC then reads `connected:false` with the reason. */
async function markNeedsReconnect(supabase: any, websiteId: string, message: string): Promise<void> {
  const { error } = await supabase.from('website_gsc_connections')
    .update({ is_active: false, access_token: null, token_expires_at: null, last_sync_error: message.slice(0, 500), updated_at: new Date().toISOString() })
    .eq('website_id', websiteId);
  if (error) console.error('[gsc-api] could not mark the connection for reconnect:', error.message);
}

async function validAccessToken(supabase: any, conn: any): Promise<string> {
  const exp = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
  if (conn.access_token && exp - Date.now() > REFRESH_BUFFER_MS) return conn.access_token;
  if (!conn.refresh_secret_id) throw new GrantRevokedError();
  const { data: refresh, error: vaultErr } = await supabase.rpc('gsc_refresh_token', { p_website_id: conn.website_id });
  if (vaultErr) throw new Error(`Could not read the stored Google token: ${vaultErr.message}`);
  if (typeof refresh !== 'string' || !refresh) {
    const e = new GrantRevokedError();
    await markNeedsReconnect(supabase, conn.website_id, e.message);
    throw e;
  }
  let t: any;
  try {
    t = await refreshToken(refresh);
  } catch (e) {
    if (e instanceof GrantRevokedError) await markNeedsReconnect(supabase, conn.website_id, e.message);
    throw e;
  }
  const expiresAt = new Date(Date.now() + (Number(t.expires_in || 3600) * 1000)).toISOString();
  await supabase.from('website_gsc_connections')
    .update({ access_token: t.access_token, token_expires_at: expiresAt, is_active: true, updated_at: new Date().toISOString() })
    .eq('website_id', conn.website_id);
  return t.access_token;
}
async function listSites(accessToken: string): Promise<any[]> {
  const r = await fetch(SITES_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new GrantRevokedError(j.error?.message);
  if (r.status === 403) {
    throw new HttpError(403, `Google refused the Search Console site list (${j.error?.message || 'forbidden'}). Check that the connected Google account can read this property.`);
  }
  if (!r.ok) throw new Error(j.error?.message || `sites list ${r.status}`);
  return j.siteEntry || [];
}
/**
 * Submit the site's sitemap index and remove submitted sitemaps that no longer
 * resolve (404/410). The index is the only file that should be submitted: its
 * children are read through it, so nothing else is added.
 */
async function syncSitemaps(accessToken: string, property: string, indexUrl: string) {
  const base = `${SITES_URL}/${encodeURIComponent(property)}/sitemaps`;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const refused = async (r: Response, what: string) => {
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new GrantRevokedError(j.error?.message);
    if (r.status === 403) {
      throw new HttpError(403, `Google refused to ${what} (${j.error?.message || 'forbidden'}). Reconnect Search Console to grant write access.`);
    }
    throw new Error(j.error?.message || `${what}: ${r.status}`);
  };
  const listed = await fetch(base, { headers: auth });
  if (!listed.ok) await refused(listed, 'list the sitemaps');
  const existing: string[] = ((await listed.json()).sitemap || []).map((s: { path: string }) => s.path);

  const removed: string[] = [];
  for (const path of existing) {
    if (path === indexUrl) continue;
    const probe = await guardedFetch(path, { method: 'GET' }).catch(() => null);
    await probe?.body?.cancel().catch(() => {});
    if (probe && (probe.status === 404 || probe.status === 410)) {
      const del = await fetch(`${base}/${encodeURIComponent(path)}`, { method: 'DELETE', headers: auth });
      if (!del.ok && del.status !== 404) await refused(del, `remove ${path}`);
      removed.push(path);
    }
  }
  const put = await fetch(`${base}/${encodeURIComponent(indexUrl)}`, { method: 'PUT', headers: auth });
  if (!put.ok) await refused(put, `submit ${indexUrl}`);
  return { submitted: indexUrl, removed, kept: existing.filter((p) => p !== indexUrl && !removed.includes(p)) };
}

const sitemapIndexOf = (site: { url: string; sitemap_url: string | null }) =>
  site.sitemap_url || `${site.url.replace(/\/$/, '')}/sitemap-index.xml`;

function ymd(d: Date): string { return d.toISOString().slice(0, 10); }

const GSC_ROW_LIMIT = 25000;

/** Run a Search Analytics query for one property, paginating past the 25k row cap. */
async function gaMeasurementId(token: string, property: string): Promise<string | null> {
  try {
    const r = await fetch(`https://analyticsadmin.googleapis.com/v1beta/${property}/dataStreams?pageSize=50`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const j = await r.json();
    for (const s of j.dataStreams || []) {
      if (s?.webStreamData?.measurementId) return s.webStreamData.measurementId as string;
    }
  } catch { /* the picker is more useful without it than not at all */ }
  return null;
}

/** GA4 properties the connected Google account can read. */
async function listGaProperties(token: string): Promise<Array<{ property: string; name: string; account: string; measurement_id?: string | null }>> {
  const resp = await fetch(`${GA_ADMIN_URL}?pageSize=200`, { headers: { Authorization: `Bearer ${token}` } });
  const jsonBody = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    // 403 here is almost always the Analytics Admin API not being enabled on the
    // Cloud project, which is a console setting no amount of retrying fixes. Say so.
    const msg = jsonBody?.error?.message || `HTTP ${resp.status}`;
    if (resp.status === 401) throw new GrantRevokedError(msg);
    if (resp.status === 403) {
      throw new HttpError(403, `Google refused the Analytics request (${msg}). Enable the Google Analytics Admin API and Data API on the Cloud project behind these OAuth credentials.`);
    }
    throw new Error(`Analytics property list failed: ${msg}`);
  }
  const out: Array<{ property: string; name: string; account: string; measurement_id?: string | null }> = [];
  for (const acct of jsonBody.accountSummaries || []) {
    for (const p of acct.propertySummaries || []) {
      out.push({ property: p.property, name: p.displayName || p.property, account: acct.displayName || '' });
    }
  }
  for (const p of out.slice(0, 40)) p.measurement_id = await gaMeasurementId(token, p.property);
  return out;
}

/**
 * Pull daily GA4 rows for one property.
 *
 * Two reports rather than one: a totals report and a channel breakdown. Asking for
 * date × channel alone and summing the channels client-side would be a SECOND
 * derivation of the daily total, and the two disagree the moment Google applies
 * thresholding to a sparse channel.
 */
async function gaRunReport(
  token: string, property: string, startDate: string, endDate: string, withChannel: boolean,
): Promise<any[]> {
  const dimensions = withChannel
    ? [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }]
    : [{ name: 'date' }];
  const resp = await fetch(GA_DATA_URL(property), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      dimensions,
      metrics: [
        { name: 'sessions' }, { name: 'activeUsers' }, { name: 'newUsers' },
        { name: 'engagedSessions' }, { name: 'conversions' }, { name: 'totalRevenue' },
        { name: 'bounceRate' }, { name: 'averageSessionDuration' },
      ],
      limit: 10000,
    }),
  });
  const jsonBody = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(jsonBody?.error?.message || `Analytics report failed: HTTP ${resp.status}`);
  return jsonBody.rows || [];
}

const gaNum = (v: any): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

interface GaCapabilities { dimensions: Set<string>; metrics: Set<string> }

async function gaCapabilities(token: string, property: string): Promise<GaCapabilities | null> {
  try {
    const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/${property}/metadata`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const j = await r.json();
    return {
      dimensions: new Set<string>((j.dimensions || []).map((d: any) => d.apiName).filter(Boolean)),
      metrics: new Set<string>((j.metrics || []).map((m: any) => m.apiName).filter(Boolean)),
    };
  } catch {
    return null;
  }
}

interface ResolvedSpec {
  dimensions: string[];
  limit: number;
  metrics: { ga: string; col: string }[];
  /** What the property does not have, for the note. */
  missing: string[];
}

function resolveSpec(spec: GaBreakdownSpec, caps: GaCapabilities | null): ResolvedSpec {
  if (!caps) {
    return { dimensions: [...spec.dimensions], limit: spec.limit, metrics: spec.metrics.map((m) => ({ ga: m.ga, col: m.col })), missing: [] };
  }
  const missing: string[] = [];
  const dimensions = spec.dimensions.filter((d) => {
    if (caps.dimensions.has(d)) return true;
    missing.push(d);
    return false;
  });
  const metrics: { ga: string; col: string }[] = [];
  for (const m of spec.metrics) {
    const name = caps.metrics.has(m.ga) ? m.ga : (m.alt && caps.metrics.has(m.alt) ? m.alt : null);
    if (name) metrics.push({ ga: name, col: m.col });
    else missing.push(m.alt ? `${m.ga}/${m.alt}` : m.ga);
  }
  return { dimensions, limit: spec.limit, metrics, missing };
}

/** One GA4 breakdown report, mapped onto the `ga_breakdown` column set. */
async function gaBreakdownReport(
  token: string, property: string, spec: ResolvedSpec, startDate: string, endDate: string,
  withDate = false,
): Promise<Record<string, unknown>[]> {
  const resp = await fetch(GA_DATA_URL(property), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      dimensions: (withDate ? ['date', ...spec.dimensions] : spec.dimensions).map((name) => ({ name })),
      metrics: spec.metrics.map((m) => ({ name: m.ga })),
      // Ordered by the FIRST metric, which is what `limit` then truncates against — sessions for
      // everything except events and products, which are counted rather than sessionised.
      orderBys: [{ desc: true, metric: { metricName: spec.metrics[0].ga } }],
      limit: withDate ? 20000 : spec.limit,
    }),
  });
  let body: any;
  if (resp.ok) {
    try {
      body = await resp.json();
    } catch (e) {
      throw new Error(`GA returned 200 with an unreadable body: ${e instanceof Error ? e.message : e}`);
    }
  } else {
    body = await resp.json().catch(() => ({}));
    throw new Error(body?.error?.message || `HTTP ${resp.status}`);
  }
  return (body.rows || []).map((r: any) => {
    const d = r.dimensionValues || [];
    const m = r.metricValues || [];
    // With `date` prepended the identity shifts one place right; nothing else about the row moves.
    const off = withDate ? 1 : 0;
    const raw = String(d[0]?.value || '');
    const out: Record<string, unknown> = {
      value: d[off]?.value ?? '',
      label: spec.dimensions.length > 1 ? (d[off + 1]?.value ?? null) : null,
    };
    if (withDate) out.date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    spec.metrics.forEach((bind, i) => { out[bind.col] = gaNum(m[i]?.value); });
    return out;
  });
}

const GA_DRILL_MAX_FILTERS = 6;
const GA_DRILL_MAX_VALUE = 500;

interface GaDrillFilter { spec: GaBreakdownSpec; value: string; label: string | null }

function gaSpecByKey(key: unknown): GaBreakdownSpec | null {
  return GA_BREAKDOWNS.find((b) => b.key === key) ?? null;
}

function gaExact(fieldName: string, value: string) {
  return { filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: true } } };
}

/** Dimension names come from GA_BREAKDOWNS only — a caller names a breakdown KEY, never a GA field. */
function parseGaDrill(body: any):
  { target: GaBreakdownSpec; filters: GaDrillFilter[]; search: string; orderCol: string | null; desc: boolean; days: number; limit: number }
  | { error: string } {
  const target = gaSpecByKey(body?.dimension);
  if (!target) return { error: 'dimension must be one of the Analytics breakdowns.' };
  const raw = Array.isArray(body?.filters) ? body.filters : [];
  if (raw.length > GA_DRILL_MAX_FILTERS) return { error: `At most ${GA_DRILL_MAX_FILTERS} filters.` };
  const filters: GaDrillFilter[] = [];
  for (const f of raw) {
    const spec = gaSpecByKey(f?.dimension);
    if (!spec) return { error: 'Every filter must name one of the Analytics breakdowns.' };
    if (typeof f?.value !== 'string' || f.value.length > GA_DRILL_MAX_VALUE) return { error: 'A filter value must be a string.' };
    const label = typeof f?.label === 'string' && spec.dimensions.length > 1 ? f.label.slice(0, GA_DRILL_MAX_VALUE) : null;
    filters.push({ spec, value: f.value, label });
  }
  const search = typeof body?.search === 'string' ? body.search.trim().slice(0, 200) : '';
  const orderCol = typeof body?.order_by === 'string' ? body.order_by : null;
  return {
    target, filters, search, orderCol,
    desc: body?.desc !== false,
    days: Math.min(Math.max(Math.trunc(Number(body?.days)) || 28, 1), 365),
    limit: Math.min(Math.max(Math.trunc(Number(body?.limit)) || 50, 1), 250),
  };
}

async function gaDrillReport(
  token: string, property: string,
  q: { target: GaBreakdownSpec; filters: GaDrillFilter[]; search: string; orderCol: string | null; desc: boolean; days: number; limit: number },
) {
  const caps = await gaCapabilities(token, property);
  const resolved = resolveSpec(q.target, caps);
  if (resolved.dimensions.length < q.target.dimensions.length || !resolved.metrics.length) {
    throw new Error(`This property does not report ${resolved.missing.join(', ')}`
      + (q.target.requires ? ` — it needs ${q.target.requires}.` : '.'));
  }
  if (caps) {
    for (const f of q.filters) {
      const lacking = f.spec.dimensions.filter((d) => !caps.dimensions.has(d));
      if (lacking.length) throw new Error(`This property does not report ${lacking.join(', ')}.`);
    }
  }

  const expressions: unknown[] = [];
  for (const f of q.filters) {
    expressions.push(gaExact(f.spec.dimensions[0], f.value));
    if (f.label != null) expressions.push(gaExact(f.spec.dimensions[1], f.label));
  }
  if (q.search) {
    expressions.push({
      orGroup: {
        expressions: resolved.dimensions.map((fieldName) => ({
          filter: { fieldName, stringFilter: { matchType: 'CONTAINS', value: q.search, caseSensitive: false } },
        })),
      },
    });
  }

  const gaNames = [...new Set(resolved.metrics.map((m) => m.ga))];
  const orderMetric = resolved.metrics.find((m) => m.col === q.orderCol)?.ga ?? resolved.metrics[0].ga;
  const end = ymd(new Date(Date.now() - 86400000));
  const start = ymd(new Date(Date.now() - q.days * 86400000));

  const resp = await fetch(GA_DATA_URL(property), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: resolved.dimensions.map((name) => ({ name })),
      metrics: gaNames.map((name) => ({ name })),
      ...(expressions.length
        ? { dimensionFilter: expressions.length === 1 ? expressions[0] : { andGroup: { expressions } } }
        : {}),
      orderBys: [{ desc: q.desc, metric: { metricName: orderMetric } }],
      limit: q.limit,
    }),
  });
  const body = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error(body?.error?.message || `Analytics report failed: HTTP ${resp.status}`);
  if (!body) throw new Error('Analytics returned 200 with an unreadable body.');

  const rows = (body.rows || []).map((r: any) => {
    const d = r.dimensionValues || [];
    const m = r.metricValues || [];
    const out: Record<string, unknown> = {
      value: d[0]?.value ?? '',
      label: resolved.dimensions.length > 1 ? (d[1]?.value ?? null) : null,
      series: [],
    };
    for (const bind of resolved.metrics) out[bind.col] = gaNum(m[gaNames.indexOf(bind.ga)]?.value);
    const sessions = out.sessions as number | null | undefined;
    const secs = out.engagement_secs as number | null | undefined;
    // Same derivation as seo_website_ga_breakdowns, so a live row and a stored row agree.
    out.secs_per_session = sessions && sessions > 0 && secs != null ? Math.round((secs / sessions) * 10) / 10 : null;
    return out;
  });
  return {
    rows,
    row_count: Number(body.rowCount ?? rows.length) || 0,
    period_start: start,
    period_end: end,
    days: q.days,
    metrics: resolved.metrics.map((m) => m.col),
    missing: resolved.missing,
  };
}

/**
 * One report per breakdown, each recording its own outcome. A dimension GA rejects must not take
 * the others down, and "we could not fetch this" has to reach the panel as a stated reason.
 */
async function syncGaBreakdowns(
  supabase: any, websiteId: string, workspaceId: string, property: string, token: string,
  startDate: string, endDate: string, windowDays: number,
): Promise<{ ok: number; failed: string[]; unsupported: string[]; rows: number; capabilities: boolean; events: Set<string> }> {
  const failed: string[] = [];
  const unsupported: string[] = [];
  const events = new Set<string>();
  let ok = 0;
  let rows = 0;

  const caps = await gaCapabilities(token, property);

  for (const spec of GA_BREAKDOWNS) {
    const resolved = resolveSpec(spec, caps);
    let status = 'ok';
    let error: string | null = null;
    let payload: Record<string, unknown>[] = [];
    let daily: Record<string, unknown>[] | null = null;

    // Cannot answer the question at all: not a failure, and not an absence of visitors.
    if (resolved.dimensions.length < spec.dimensions.length || !resolved.metrics.length) {
      status = 'not_supported';
      error = `This property does not report ${resolved.missing.join(', ')}`
        + (spec.requires ? ` — it needs ${spec.requires}.` : '.');
      unsupported.push(spec.key);
    } else {
      try {
        payload = await gaBreakdownReport(token, property, resolved, startDate, endDate);
        if (!payload.length) status = 'no_data';
        // A trend failure costs the sparkline, never the row — caught separately on purpose.
        if (status === 'ok' && spec.daily) {
          try {
            daily = await gaBreakdownReport(token, property, resolved, startDate, endDate, true);
          } catch { daily = null; }
        }
      } catch (e) {
        status = 'collector_failed';
        error = String(e instanceof Error ? e.message : e).slice(0, 900);
        failed.push(spec.key);
      }
    }

    const { error: rpcErr } = await supabase.rpc('ga_replace_breakdown', {
      p_website_id: websiteId, p_dimension: spec.key, p_window_days: windowDays,
      p_period_start: startDate, p_period_end: endDate,
      p_rows: payload, p_status: status, p_error: error, p_daily: daily,
    });
    if (rpcErr) {
      failed.push(`${spec.key}:store`);
      await supabase.from('ga_breakdown_status').upsert({
        website_id: websiteId, workspace_id: workspaceId, dimension: spec.key,
        status: 'collector_failed',
        error: `could not store this breakdown: ${rpcErr.message}`.slice(0, 1000),
        window_days: windowDays, period_start: startDate, period_end: endDate,
        row_count: 0, captured_at: new Date().toISOString(),
      }, { onConflict: 'website_id,dimension' });
      continue;
    }
    // Which events this property fires — the funnel picks its ladder from this.
    if (spec.key === 'event' && status === 'ok') {
      for (const r of payload) { const v = String(r.value ?? ''); if (v) events.add(v); }
    }
    if (status === 'ok' || status === 'no_data') { ok++; rows += payload.length; }
  }
  return { ok, failed, unsupported, rows, capabilities: !!caps, events };
}

/** Landing page x assistant source, for the crawl -> referral join (#487 B3). */
async function syncGaAiLanding(
  supabase: any, websiteId: string, property: string, token: string,
  startDate: string, endDate: string, windowDays: number,
): Promise<string> {
  let status = 'ok';
  let error: string | null = null;
  let rows: Record<string, unknown>[] = [];
  try {
    const caps = await gaCapabilities(token, property);
    const conv = !caps || caps.metrics.has('conversions') ? 'conversions' : 'keyEvents';
    const resp = await fetch(GA_DATA_URL(property), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: 'landingPage' }, { name: 'sessionSource' }, { name: 'sessionMedium' }],
        metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: conv }],
        dimensionFilter: {
          orGroup: {
            expressions: [
              { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: AI_REFERRAL_SOURCE_REGEX, caseSensitive: false } } },
              gaExact('sessionMedium', 'ai-assistant'),
            ],
          },
        },
        orderBys: [{ desc: true, metric: { metricName: 'sessions' } }],
        limit: 1000,
      }),
    });
    const body = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error(body?.error?.message || `HTTP ${resp.status}`);
    if (!body) throw new Error('Analytics returned 200 with an unreadable body.');
    rows = (body.rows || []).map((r: any) => {
      const d = r.dimensionValues || [];
      const m = r.metricValues || [];
      return {
        value: d[0]?.value ?? '', label: d[1]?.value ?? '', medium: d[2]?.value ?? '',
        sessions: gaNum(m[0]?.value), engaged_sessions: gaNum(m[1]?.value), conversions: gaNum(m[2]?.value),
      };
    });
    if (!rows.length) status = 'no_data';
  } catch (e) {
    status = 'collector_failed';
    error = String(e instanceof Error ? e.message : e).slice(0, 900);
  }
  const { error: rpcErr } = await supabase.rpc('ga_replace_ai_landing', {
    p_website_id: websiteId, p_window_days: windowDays, p_period_start: startDate, p_period_end: endDate,
    p_rows: rows, p_status: status, p_error: error,
  });
  return rpcErr ? `store_failed: ${rpcErr.message}` : status;
}

/** The site's lead events by the session's landing page and source: a lead counts for the page it arrived on. */
async function syncGaLeadAttribution(
  supabase: any, websiteId: string, property: string, token: string,
  startDate: string, endDate: string, windowDays: number,
): Promise<string> {
  let status = 'ok';
  let error: string | null = null;
  let rows: Record<string, unknown>[] = [];
  try {
    // Which events are leads is the site's own answer (or our suggestion from its events), never a fixed list.
    const { data: named, error: namedErr } = await supabase.rpc('website_lead_event_names', { p_website_id: websiteId });
    if (namedErr) throw new Error(`lead events unavailable: ${namedErr.message}`);
    const names = ((named ?? []) as string[]).filter(Boolean).slice(0, 50);
    if (!names.length) {
      const { error: noneErr } = await supabase.rpc('ga_replace_lead_attribution', {
        p_website_id: websiteId, p_window_days: windowDays, p_period_start: startDate, p_period_end: endDate,
        p_rows: [], p_status: 'no_data', p_error: 'No event on this property looks like a lead yet, and none has been chosen.',
      });
      return noneErr ? `store_failed: ${noneErr.message}` : 'no_data';
    }
    const caps = await gaCapabilities(token, property);
    const key = !caps || caps.metrics.has('keyEvents') ? 'keyEvents' : 'conversions';
    const resp = await fetch(GA_DATA_URL(property), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: 'landingPage' }, { name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'eventName' }],
        metrics: [{ name: 'eventCount' }, { name: key }],
        dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: names, caseSensitive: true } } },
        orderBys: [{ desc: true, metric: { metricName: 'eventCount' } }],
        limit: 10000,
      }),
    });
    const body = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error(body?.error?.message || `HTTP ${resp.status}`);
    if (!body) throw new Error('Analytics returned 200 with an unreadable body.');
    rows = (body.rows || []).map((r: any) => {
      const d = r.dimensionValues || [];
      const m = r.metricValues || [];
      return {
        landing_page: d[0]?.value ?? '', source: d[1]?.value ?? '', medium: d[2]?.value ?? '', event_name: d[3]?.value ?? '',
        event_count: gaNum(m[0]?.value), key_events: gaNum(m[1]?.value),
      };
    });
    if (!rows.length) status = 'no_data';
  } catch (e) {
    status = 'collector_failed';
    error = String(e instanceof Error ? e.message : e).slice(0, 900);
  }
  const { error: rpcErr } = await supabase.rpc('ga_replace_lead_attribution', {
    p_website_id: websiteId, p_window_days: windowDays, p_period_start: startDate, p_period_end: endDate,
    p_rows: rows, p_status: status, p_error: error,
  });
  return rpcErr ? `store_failed: ${rpcErr.message}` : status;
}

async function syncGaFunnel(
  supabase: any, websiteId: string, property: string, token: string,
  startDate: string, endDate: string, windowDays: number, presentEvents: Set<string>,
): Promise<string> {
  let best: { ladder: typeof GA_FUNNELS[number]; steps: typeof GA_FUNNELS[number]['steps'] } | null = null;
  for (const ladder of GA_FUNNELS) {
    const steps = ladder.steps.filter((st) => presentEvents.has(st.event));
    if (steps.length >= GA_FUNNEL_MIN_STEPS && (!best || steps.length > best.steps.length)) {
      best = { ladder, steps };
    }
  }

  if (!best) {
    const wanted = GA_FUNNELS.map((l) => `${l.label} (${l.steps.map((st) => st.event).join(' → ')})`).join('; ');
    await supabase.rpc('ga_replace_funnel', {
      p_website_id: websiteId, p_ladder: 'none', p_window_days: windowDays,
      p_period_start: startDate, p_period_end: endDate, p_rows: null, p_status: 'not_supported',
      p_error: `This property does not report enough of a recognised journey to draw one. Wanted at least ${GA_FUNNEL_MIN_STEPS} steps of: ${wanted}`,
    });
    return 'not_supported';
  }

  let status = 'ok';
  let error: string | null = null;
  let rows: Record<string, unknown>[] = [];
  try {
    const resp = await fetch(`https://analyticsdata.googleapis.com/v1alpha/${property}:runFunnelReport`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        funnel: {
          steps: best.steps.map((st) => ({
            name: st.label,
            filterExpression: { funnelEventFilter: { eventName: st.event } },
          })),
        },
      }),
    });
    if (!resp.ok) {
      const j = await resp.json().catch(() => ({}));
      throw new Error(j?.error?.message || `runFunnelReport: HTTP ${resp.status}`);
    }
    const body = await resp.json();
    const table = body.funnelTable || {};
    const metricNames: string[] = (table.metricHeaders || []).map((h: any) => h.name);
    const idx = (name: string) => metricNames.indexOf(name);

    rows = (table.rows || []).map((r: any, i: number) => {
      const m = r.metricValues || [];
      const at = (name: string) => {
        const k = idx(name);
        return k >= 0 ? gaNum(m[k]?.value) : null;
      };
      const step = best!.steps[i];
      return {
        step_index: i,
        step_label: step?.label ?? r.dimensionValues?.[0]?.value ?? `Step ${i + 1}`,
        event_name: step?.event ?? '',
        active_users: at('activeUsers'),
        completion_rate: at('funnelStepCompletionRate'),
        abandonments: at('funnelStepAbandonments'),
        abandonment_rate: at('funnelStepAbandonmentRate'),
      };
    });
    if (!rows.length) status = 'no_data';
  } catch (e) {
    status = 'collector_failed';
    error = String(e instanceof Error ? e.message : e).slice(0, 900);
  }

  await supabase.rpc('ga_replace_funnel', {
    p_website_id: websiteId, p_ladder: best.ladder.key, p_window_days: windowDays,
    p_period_start: startDate, p_period_end: endDate, p_rows: rows, p_status: status, p_error: error,
  });
  return status;
}

async function syncGaCohorts(
  supabase: any, websiteId: string, property: string, token: string, windowDays: number,
): Promise<string> {
  const weeks = GA_COHORT.weeks;
  const day = 86400000;
  // Whole weeks from the last COMPLETE day — never a part week posing as a full one.
  const end = new Date(Date.now() - day);
  const cohorts = Array.from({ length: weeks }, (_, i) => {
    const from = new Date(end.getTime() - (weeks - i) * 7 * day);
    const to = new Date(from.getTime() + 6 * day);
    return { name: `cohort_${i}`, start: ymd(from), end: ymd(to) };
  });

  let status = 'ok';
  let error: string | null = null;
  let rows: Record<string, unknown>[] = [];
  try {
    const resp = await fetch(GA_DATA_URL(property), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cohortSpec: {
          cohorts: cohorts.map((c) => ({
            cohort: c.name,
            dimension: 'firstSessionDate',
            dateRange: { startDate: c.start, endDate: c.end },
          })),
          cohortsRange: { granularity: GA_COHORT.granularity, startOffset: 0, endOffset: weeks - 1 },
        },
        dimensions: [{ name: 'cohort' }, { name: 'cohortNthWeek' }],
        metrics: [{ name: 'cohortActiveUsers' }, { name: 'cohortTotalUsers' }],
        limit: 500,
      }),
    });
    if (!resp.ok) {
      const j = await resp.json().catch(() => ({}));
      throw new Error(j?.error?.message || `cohort report: HTTP ${resp.status}`);
    }
    const body = await resp.json();
    const byName = new Map(cohorts.map((c) => [c.name, c]));
    rows = (body.rows || []).map((r: any) => {
      const d = r.dimensionValues || [];
      const m = r.metricValues || [];
      const name = String(d[0]?.value ?? '');
      const c = byName.get(name);
      // GA returns the offset as `0000` — a string that parses but does not compare.
      const nth = Number(String(d[1]?.value ?? '').replace(/\D/g, '')) || 0;
      return {
        cohort_label: c ? `Week of ${c.start}` : name,
        cohort_start: c?.start ?? null,
        nth_period: nth,
        active_users: gaNum(m[0]?.value),
        total_users: gaNum(m[1]?.value),
      };
    });
    if (!rows.length) status = 'no_data';
  } catch (e) {
    status = 'collector_failed';
    error = String(e instanceof Error ? e.message : e).slice(0, 900);
  }

  await supabase.rpc('ga_replace_cohort', {
    p_website_id: websiteId, p_window_days: windowDays,
    p_period_start: cohorts[0].start, p_period_end: ymd(end),
    p_rows: rows, p_status: status, p_error: error,
  });
  return status;
}

async function gaRealtime(token: string, property: string): Promise<{
  active_users: number | null;
  pages: { value: string; users: number }[];
  countries: { value: string; users: number }[];
  devices: { value: string; users: number }[];
}> {
  const call = async (dimension: string) => {
    const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/${property}:runRealtimeReport`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dimensions: [{ name: dimension }],
        metrics: [{ name: GA_REALTIME.metric }],
        orderBys: [{ desc: true, metric: { metricName: GA_REALTIME.metric } }],
        limit: GA_REALTIME.limit,
      }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j?.error?.message || `realtime ${dimension}: HTTP ${r.status}`);
    }
    const j = await r.json();
    return (j.rows || []).map((row: any) => ({
      value: row.dimensionValues?.[0]?.value ?? '(not set)',
      users: Number(row.metricValues?.[0]?.value ?? 0) || 0,
    }));
  };

  const [pages, countries, devices] = await Promise.all(
    GA_REALTIME.dimensions.map((d) => call(d)),
  );
  // From the DEVICE split — every session has exactly one. Pages would double-count open tabs.
  const active = devices.reduce((n: number, d: any) => n + d.users, 0);
  return { active_users: active, pages, countries, devices };
}

/** Map GA4 report rows onto ga_performance and upsert them. */
async function storeGaRows(
  supabase: any, websiteId: string, workspaceId: string, rows: any[], withChannel: boolean,
): Promise<number> {
  const out = rows.map((r) => {
    const d = r.dimensionValues || [];
    const m = r.metricValues || [];
    const raw = String(d[0]?.value || '');
    return {
      website_id: websiteId, workspace_id: workspaceId,
      // GA4 returns YYYYMMDD; the column is a date.
      date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
      channel: withChannel ? (d[1]?.value || 'unknown') : 'total',
      sessions: gaNum(m[0]?.value), active_users: gaNum(m[1]?.value),
      new_users: gaNum(m[2]?.value), engaged_sessions: gaNum(m[3]?.value),
      conversions: gaNum(m[4]?.value), total_revenue: gaNum(m[5]?.value),
      bounce_rate: gaNum(m[6]?.value), avg_session_secs: gaNum(m[7]?.value),
    };
  }).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  if (!out.length) return 0;
  const { error } = await supabase.from('ga_performance').upsert(out, { onConflict: 'website_id,date,channel' });
  if (error) throw new Error(error.message);
  return out.length;
}

async function gscQuery(token: string, property: string, body: Record<string, unknown>): Promise<any[]> {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
  const all: any[] = [];
  for (let startRow = 0, page = 0; page < 40; page++, startRow += GSC_ROW_LIMIT) { // hard cap 1M rows
    const r = await fetch(url, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, rowLimit: GSC_ROW_LIMIT, startRow, dataState: 'all' }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new GrantRevokedError(j.error?.message);
    if (r.status === 403) throw new HttpError(403, `Google refused the Search Console query (${j.error?.message || 'forbidden'}).`);
    if (!r.ok) throw new Error(j.error?.message || `searchAnalytics ${r.status}`);
    const rows: any[] = j.rows || [];
    all.push(...rows);
    if (rows.length < GSC_ROW_LIMIT) break;
  }
  return all;
}

async function upsertChunked(supabase: any, table: string, rows: any[], onConflict: string): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + 500), { onConflict });
    if (error) throw new Error(error.message);
  }
}

// Extra Performance-report dimensions (mirrors what the GSC UI shows): accurate daily
// totals + device / country / search-appearance splits. Each is its own query because
// stacking every dimension into one explodes rows and hits the API cap.
// searchAppearance cannot be grouped with ANY other dimension, date included, so it is
// queried one day at a time and the date comes from the request window.
const GSC_BREAKDOWNS: { dim: string; gscDims: string[]; perDay?: boolean }[] = [
  { dim: 'total', gscDims: ['date'] },
  { dim: 'device', gscDims: ['date', 'device'] },
  { dim: 'country', gscDims: ['date', 'country'] },
  { dim: 'searchAppearance', gscDims: ['searchAppearance'], perDay: true },
];

function daysBetween(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${startDate}T00:00:00Z`); ymd(d) <= endDate; d.setUTCDate(d.getUTCDate() + 1)) out.push(ymd(d));
  return out;
}

/** Rows as [date, value, row]; a per-day dimension is fetched day by day, a few in parallel. */
async function breakdownRows(token: string, property: string, startDate: string, endDate: string,
  gscDims: string[], perDay?: boolean): Promise<[string, string, any][]> {
  if (!perDay) {
    const rows = await gscQuery(token, property, { startDate, endDate, dimensions: gscDims });
    return rows.map((row) => { const k = row.keys || []; return [k[0], gscDims.length > 1 ? (k[1] ?? '') : '', row]; });
  }
  const days = daysBetween(startDate, endDate);
  const out: [string, string, any][] = [];
  for (let i = 0; i < days.length; i += 6) {
    const batch = await Promise.all(days.slice(i, i + 6).map(async (day) => {
      const rows = await gscQuery(token, property, { startDate: day, endDate: day, dimensions: gscDims });
      return rows.map((row): [string, string, any] => [day, (row.keys || [])[0] ?? '', row]);
    }));
    for (const b of batch) out.push(...b);
  }
  return out;
}

type SyncResult = { rows: number; partial: string[] };

/** What a sync leaves in `last_sync_error`: null only when every part answered. */
function syncNote(r: SyncResult): string | null {
  return r.partial.length ? `Synced, but these parts failed: ${r.partial.join(' · ')}`.slice(0, 500) : null;
}

/**
 * Pull all of a property's search-analytics for [startDate,endDate] and upsert it:
 *   - query×page×date   → gsc_performance (paginated past 25k)
 *   - date/device/country/searchAppearance → gsc_breakdown
 * A failed breakdown does not fail the sync; it is returned in `partial` and kept in `last_sync_error`.
 */
async function syncConnection(supabase: any, conn: any, startDate: string, endDate: string): Promise<SyncResult> {
  const partial: string[] = [];
  const token = await validAccessToken(supabase, conn);
  const base = { website_id: conn.website_id, workspace_id: conn.workspace_id };

  // 1. Core query × page grain
  const core = await gscQuery(token, conn.property, { startDate, endDate, dimensions: ['date', 'query', 'page'] });
  const corePayload = core.map((row) => {
    const [date, query, page] = row.keys || [];
    return { ...base, date, query: query ?? '', page: page ?? '',
      clicks: Math.round(row.clicks || 0), impressions: Math.round(row.impressions || 0), ctr: row.ctr || 0, position: row.position || 0 };
  });
  if (corePayload.length) await upsertChunked(supabase, 'gsc_performance', corePayload, 'website_id,date,query,page');

  // 2. Dimension breakdowns
  for (const { dim, gscDims, perDay } of GSC_BREAKDOWNS) {
    try {
      const rows = await breakdownRows(token, conn.property, startDate, endDate, gscDims, perDay);
      const payload = rows.map(([date, value, row]) => {
        return { ...base, date, dimension: dim, value,
          clicks: Math.round(row.clicks || 0), impressions: Math.round(row.impressions || 0), ctr: row.ctr || 0, position: row.position || 0 };
      });
      if (payload.length) await upsertChunked(supabase, 'gsc_breakdown', payload, 'website_id,date,dimension,value');
    } catch (e) {
      if (e instanceof GrantRevokedError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[gsc-api] breakdown '${dim}' failed for ${conn.property}:`, msg);
      partial.push(`${dim}: ${msg.slice(0, 120)}`);
    }
  }

  // 3. Query × country / device. A site with none yet gets a 90-day backfill.
  const { count: haveQueryBreakdown, error: qbCountErr } = await supabase.from('gsc_query_breakdown')
    .select('id', { count: 'exact', head: true }).eq('website_id', conn.website_id);
  if (qbCountErr) partial.push(`query breakdown backfill check: ${qbCountErr.message.slice(0, 120)}`);
  const qbStart = haveQueryBreakdown || qbCountErr ? startDate : ymd(new Date(Date.now() - 90 * 86400000));
  for (const dim of ['country', 'device']) {
    try {
      const rows = await gscQuery(token, conn.property, { startDate: qbStart, endDate, dimensions: ['date', 'query', dim] });
      const payload = rows.map((row) => {
        const [date, query, value] = row.keys || [];
        return { ...base, date, query: query ?? '', dimension: dim, value: String(value ?? '').toLowerCase(),
          clicks: Math.round(row.clicks || 0), impressions: Math.round(row.impressions || 0), ctr: row.ctr || 0, position: row.position || 0 };
      });
      if (payload.length) await upsertChunked(supabase, 'gsc_query_breakdown', payload, 'website_id,date,query,dimension,value');
    } catch (e) {
      if (e instanceof GrantRevokedError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[gsc-api] query×${dim} failed for ${conn.property}:`, msg);
      partial.push(`query×${dim}: ${msg.slice(0, 120)}`);
    }
  }

  // 4. Page × date with NO query dimension — the per-page totals the query grain anonymises away —
  //    for web search and Google Images. A site with none yet gets a 90-day backfill.
  for (const searchType of ['web', 'image'] as const) {
    try {
      const { count: have, error: haveErr } = await supabase.from('gsc_page_performance')
        .select('id', { count: 'exact', head: true }).eq('website_id', conn.website_id).eq('search_type', searchType);
      if (haveErr) throw new Error(haveErr.message);
      const from = have ? startDate : ymd(new Date(Date.now() - 90 * 86400000));
      const rows = await gscQuery(token, conn.property, { startDate: from, endDate, dimensions: ['date', 'page'], type: searchType });
      const payload = rows.map((row) => {
        const [date, page] = row.keys || [];
        return { ...base, date, page: page ?? '', search_type: searchType,
          clicks: Math.round(row.clicks || 0), impressions: Math.round(row.impressions || 0), ctr: row.ctr || 0, position: row.position || 0 };
      });
      if (payload.length) await upsertChunked(supabase, 'gsc_page_performance', payload, 'website_id,date,page,search_type');
    } catch (e) {
      if (e instanceof GrantRevokedError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[gsc-api] page×${searchType} failed for ${conn.property}:`, msg);
      partial.push(`page×${searchType}: ${msg.slice(0, 120)}`);
    }
  }
  return { rows: corePayload.length, partial };
}

/** Pull one site's Analytics window and record the outcome on the connection; throws on failure. */
async function syncGaConnection(supabase: any, conn: any, days: number) {
  const websiteId = conn.website_id;
  const end = ymd(new Date(Date.now() - 86400000));
  const start = ymd(new Date(Date.now() - days * 86400000));
  try {
    const token = await validAccessToken(supabase, conn);
    // Totals and channels are separate reports on purpose — summing channels
    // to get the total would be a second derivation, and the two diverge as
    // soon as Google thresholds a sparse channel.
    const totals = await gaRunReport(token, conn.ga_property_id, start, end, false);
    const byChannel = await gaRunReport(token, conn.ga_property_id, start, end, true);
    const n = await storeGaRows(supabase, websiteId, conn.workspace_id, totals, false)
            + await storeGaRows(supabase, websiteId, conn.workspace_id, byChannel, true);
    // Each records its own outcome, so a dimension GA rejects leaves the other nine intact.
    const bd = await syncGaBreakdowns(
      supabase, websiteId, conn.workspace_id, conn.ga_property_id, token, start, end, days,
    );
    const funnel = await syncGaFunnel(
      supabase, websiteId, conn.ga_property_id, token, start, end, days, bd.events,
    );
    const cohorts = await syncGaCohorts(supabase, websiteId, conn.ga_property_id, token, days);
    const aiLanding = await syncGaAiLanding(supabase, websiteId, conn.ga_property_id, token, start, end, days);
    const leads = await syncGaLeadAttribution(supabase, websiteId, conn.ga_property_id, token, start, end, days);
    const { error: stampErr } = await supabase.from('website_gsc_connections')
      .update({ ga_last_sync_at: new Date().toISOString(), ga_last_sync_error: null })
      .eq('website_id', websiteId);
    if (stampErr) console.error('[gsc-api] ga_last_sync_at write failed:', stampErr.message);
    return {
      rows: n, days, breakdowns: { ...bd, events: bd.events.size }, funnel, cohorts, ai_landing: aiLanding, leads,
      stamp_error: stampErr?.message ?? null,
    };
  } catch (e) {
    // Recorded, not swallowed: an Analytics panel that is empty because the
    // sync failed must not look like an Analytics panel with no traffic.
    const { error: errStampErr } = await supabase.from('website_gsc_connections')
      .update({ ga_last_sync_error: String(e instanceof Error ? e.message : e).slice(0, 500) })
      .eq('website_id', websiteId);
    if (errStampErr) console.error('[gsc-api] ga_last_sync_error write failed:', errStampErr.message);
    throw e;
  }
}

/** Exchange the code, store the connection, auto-match the property, and backfill 28 days.
 *  Shared by the GET callback. Tenancy comes from the (already-verified) website row. */
async function finishConnect(
  supabase: any,
  args: { websiteId: string; userId: string; workspaceId: string; websiteUrl: string; code: string },
): Promise<{ property: string | null }> {
  const tok = await exchangeCode(args.code);
  if (!tok.refresh_token) {
    throw new Error('Google did not return a refresh token. Remove the app under your Google Account → Security → Third-party access, then reconnect.');
  }
  let email = '';
  try {
    const ui = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (ui.ok) email = (await ui.json())?.email || '';
  } catch { /* non-fatal */ }
  const sites = await listSites(tok.access_token);
  const property = matchProperty(sites, domainOf(args.websiteUrl));
  const expiresAt = new Date(Date.now() + (Number(tok.expires_in || 3600) * 1000)).toISOString();

  const { error: upErr } = await supabase.from('website_gsc_connections').upsert({
    website_id: args.websiteId, workspace_id: args.workspaceId,
    google_email: email || null, property,
    access_token: tok.access_token,
    token_expires_at: expiresAt, scope: tok.scope || GOOGLE_SCOPE,
    connected_by: args.userId, connected_at: new Date().toISOString(),
    is_active: true, last_sync_error: null, updated_at: new Date().toISOString(),
  }, { onConflict: 'website_id' });
  if (upErr) throw new Error(upErr.message);
  const { error: vaultErr } = await supabase.rpc('gsc_store_refresh_token', { p_website_id: args.websiteId, p_token: tok.refresh_token });
  if (vaultErr) throw new Error(`Could not store the Google token: ${vaultErr.message}`);

  if (property) {
    try {
      const { data: fresh } = await supabase.from('website_gsc_connections')
        .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at').eq('website_id', args.websiteId).single();
      const end = ymd(new Date(Date.now() - 1 * 86400000));
      const start = ymd(new Date(Date.now() - 28 * 86400000));
      const r = await syncConnection(supabase, fresh, start, end);
      await supabase.from('website_gsc_connections')
        .update({ last_sync_at: new Date().toISOString(), last_sync_error: syncNote(r) }).eq('website_id', args.websiteId);
    } catch (e) {
      await supabase.from('website_gsc_connections').update({ last_sync_error: String(e instanceof Error ? e.message : e).slice(0, 500) }).eq('website_id', args.websiteId);
    }
  }
  return { property };
}

// ── handler ──────────────────────────────────────────────────────────────────────
/** Sites whose owner has not switched this Google collector off (Website → Reports → Schedules). */
async function googleCollectorsDue(supabase: any, collector: 'search_console' | 'url_inspection' | 'analytics'): Promise<Set<string>> {
  const { data, error } = await supabase.rpc('google_collectors_due', { p_collector: collector });
  if (error) throw new Error(`google_collectors_due(${collector}) failed: ${error.message}`);
  return new Set(((data ?? []) as Array<{ website_id: string }>).map((r) => r.website_id));
}

Deno.serve(withApiLogging('gsc-api', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  await bootstrapForFunction();
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  // ── GET: Google's server-side OAuth redirect target ──
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const err = q.get('error');
    if (err) return redirectToApp({ gsc: 'error', msg: err.slice(0, 120) });
    const code = q.get('code'); const state = q.get('state') || '';
    if (!code) return redirectToApp({ gsc: 'error', msg: 'missing_code' });
    const st = await verifyState(supabase, state);
    if (!st) return redirectToApp({ gsc: 'error', msg: 'invalid_state' });
    const { data: website } = await supabase.from('user_websites')
      .select('id, workspace_id, url').eq('id', st.websiteId).maybeSingle();
    if (!website || !(await userHasWorkspaceCapability(supabase, st.userId, website.workspace_id, 'marketing.seo'))) {
      return redirectToApp({ gsc: 'error', msg: 'website_not_found' });
    }
    try {
      const { property } = await finishConnect(supabase, {
        websiteId: website.id, userId: st.userId, workspaceId: website.workspace_id, websiteUrl: website.url, code,
      });
      return redirectToApp({ gsc: property ? 'connected' : 'pick_property', website: website.id });
    } catch (e) {
      return redirectToApp({ gsc: 'error', website: website.id, msg: String(e instanceof Error ? e.message : e).slice(0, 160) });
    }
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const action = String(body?.action || '');

  // ── Cron: ask Google what it has crawled and indexed ──
  // Separate from cron-sync on purpose: performance rows are a 5-day window refreshed daily,
  // while inspection is a 2,000/day-per-site backfill that takes days to walk a real sitemap.
  // Sharing a schedule would either starve the backfill or re-pull performance data hourly.
  if (action === 'cron-inspect') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: conns, error: connErr } = await supabase.from('website_gsc_connections')
      .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at')
      .eq('is_active', true).not('property', 'is', null).not('refresh_secret_id', 'is', null);
    if (connErr) return json({ ok: false, error: connErr.message }, 500);
    let due: Set<string>;
    try { due = await googleCollectorsDue(supabase, 'url_inspection'); } catch (e) {
      return json({ ok: false, error: String(e instanceof Error ? e.message : e) }, 500);
    }
    const deadline = Date.now() + RUN_DEADLINE_MS;
    const results: unknown[] = [];
    const notReached: string[] = [];
    for (const c of (conns || []).filter((x: any) => due.has(x.website_id))) {
      if (Date.now() > deadline) { notReached.push(c.website_id); continue; }
      try {
        const token = await validAccessToken(supabase, c);
        const queue = await buildInspectionQueue(supabase, c.website_id, INSPECT_QUOTA_PER_DAY);
        const r = await inspectSiteUrls(supabase, c, token, queue);
        results.push({ website_id: c.website_id, ...r });
      } catch (e) {
        const msg = String(e instanceof Error ? e.message : e).slice(0, 500);
        // Recorded against the connection, not swallowed: a collector that fails silently is
        // indistinguishable from one that found nothing.
        if (!(e instanceof GrantRevokedError)) {
          await supabase.from('website_gsc_connections').update({ last_sync_error: msg }).eq('website_id', c.website_id);
        }
        results.push({ website_id: c.website_id, error: msg });
      }
    }
    return json({ ok: notReached.length === 0, sites: results, not_reached: notReached });
  }
  // ── Cron/ops: resubmit every site's sitemap index, drop dead submissions ──
  if (action === 'cron-submit-sitemaps') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: conns, error: connErr } = await supabase.from('website_gsc_connections')
      .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at, user_websites!inner(url, sitemap_url)')
      .eq('is_active', true).not('property', 'is', null).not('refresh_secret_id', 'is', null);
    if (connErr) return json({ ok: false, error: connErr.message }, 500);
    const results: unknown[] = [];
    for (const c of conns || []) {
      try {
        const token = await validAccessToken(supabase, c);
        results.push({ website_id: c.website_id, ...(await syncSitemaps(token, c.property, sitemapIndexOf((c as any).user_websites))) });
      } catch (e) {
        results.push({ website_id: c.website_id, error: String(e instanceof Error ? e.message : e).slice(0, 400) });
      }
    }
    return json({ ok: results.every((r: any) => !r.error), sites: results });
  }
  // ── Cron: refresh Analytics for every connection with a GA property ──
  if (action === 'cron-ga-sync') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: conns, error: connErr } = await supabase.from('website_gsc_connections')
      .select('website_id, workspace_id, ga_property_id, access_token, refresh_secret_id, token_expires_at')
      .eq('is_active', true).not('ga_property_id', 'is', null).not('refresh_secret_id', 'is', null);
    if (connErr) return json({ ok: false, error: connErr.message }, 500);
    let due: Set<string>;
    try { due = await googleCollectorsDue(supabase, 'analytics'); } catch (e) {
      return json({ ok: false, error: String(e instanceof Error ? e.message : e) }, 500);
    }
    const deadline = Date.now() + RUN_DEADLINE_MS;
    const results: unknown[] = [];
    const notReached: string[] = [];
    for (const c of (conns || []).filter((x: any) => due.has(x.website_id))) {
      if (Date.now() > deadline) { notReached.push(c.website_id); continue; }
      try {
        const r = await syncGaConnection(supabase, c, 28);
        results.push({ website_id: c.website_id, rows: r.rows, stamp_error: r.stamp_error });
      } catch (e) {
        results.push({ website_id: c.website_id, error: String(e instanceof Error ? e.message : e).slice(0, 300) });
      }
    }
    return json({ ok: notReached.length === 0, sites: results, not_reached: notReached });
  }
  // ── Cron: refresh every active, property-bound connection ──
  if (action === 'cron-sync') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: conns, error: connErr } = await supabase.from('website_gsc_connections')
      .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at')
      .eq('is_active', true).not('property', 'is', null).not('refresh_secret_id', 'is', null);
    if (connErr) return json({ ok: false, error: connErr.message }, 500);
    let due: Set<string>;
    try { due = await googleCollectorsDue(supabase, 'search_console'); } catch (e) {
      return json({ ok: false, error: String(e instanceof Error ? e.message : e) }, 500);
    }
    const end = ymd(new Date(Date.now() - 1 * 86400000));
    const start = ymd(new Date(Date.now() - 5 * 86400000));
    const deadline = Date.now() + RUN_DEADLINE_MS;
    let ok = 0, failed = 0, partialSites = 0, stampFailed = 0, rows = 0;
    const notReached: string[] = [];
    for (const c of (conns || []).filter((x: any) => due.has(x.website_id))) {
      if (Date.now() > deadline) { notReached.push(c.website_id); continue; }
      try {
        const r = await syncConnection(supabase, c, start, end);
        rows += r.rows;
        if (r.partial.length) partialSites++;
        const { error: stampErr } = await supabase.from('website_gsc_connections')
          .update({ last_sync_at: new Date().toISOString(), last_sync_error: syncNote(r) }).eq('website_id', c.website_id);
        if (stampErr) { stampFailed++; console.error('[gsc-api] last_sync_at write failed:', stampErr.message); }
        ok++;
      } catch (e) {
        failed++;
        if (!(e instanceof GrantRevokedError)) {
          await supabase.from('website_gsc_connections').update({ last_sync_error: String(e instanceof Error ? e.message : e).slice(0, 500) }).eq('website_id', c.website_id);
        }
      }
    }
    const cutoff = ymd(new Date(Date.now() - 180 * 86400000));
    const retentionErrors: string[] = [];
    for (const table of ['gsc_performance', 'gsc_breakdown', 'gsc_query_breakdown', 'gsc_page_performance']) {
      const { error: delErr } = await supabase.from(table).delete().lt('date', cutoff);
      if (delErr) retentionErrors.push(`${table}: ${delErr.message}`);
    }
    if (retentionErrors.length) console.error('[gsc-api] retention sweep failed:', retentionErrors.join(' · '));

    // The day's rows have landed, so this is the moment the keyword engine has
    // something new to judge: promote the queries that now clear the bar, retire the
    // automatic ones whose evidence is gone. Runs only for sites that opted in, and
    // records its own outcome per site — a sweep that says nothing is indistinguishable
    // from one that never ran.
    let autotrack: unknown = null;
    try {
      const { data: sweep, error: sweepErr } = await supabase.rpc('seo_autotrack_sweep', { p_website_id: null });
      if (sweepErr) throw new Error(sweepErr.message);
      autotrack = sweep;
    } catch (e) {
      autotrack = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
      console.warn('[gsc-api] autotrack sweep failed:', autotrack);
    }
    return json({
      ok: notReached.length === 0, synced: ok, failed, partial: partialSites, stamp_failed: stampFailed, rows,
      not_reached: notReached, retention_errors: retentionErrors, autotrack,
    });
  }

  // ── User actions require a JWT ──
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;

  const websiteId = String(body?.website_id || '');
  if (!websiteId) return json({ error: 'website_id required' }, 400);
  const { data: website } = await supabase.from('user_websites').select('id, workspace_id, url').eq('id', websiteId).maybeSingle();
  if (!website) return json({ error: 'Website not found' }, 404);
  if (!(await userHasWorkspaceCapability(supabase, userId, website.workspace_id, 'marketing.seo'))) {
    return json({ error: 'Website not found' }, 404); // 404, not 403 — no id enumeration
  }

  try {
    switch (action) {
      case 'authorize': {
        if (!GOOGLE_CLIENT_ID()) return json({ error: 'Google OAuth is not configured. Add GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET under Operations → Keys.' }, 400);
        const state = await signState(supabase, websiteId, userId);
        const u = new URL(AUTH_URL);
        u.searchParams.set('client_id', GOOGLE_CLIENT_ID());
        u.searchParams.set('redirect_uri', GOOGLE_REDIRECT_URI());
        u.searchParams.set('response_type', 'code');
        u.searchParams.set('scope', GOOGLE_SCOPE);
        u.searchParams.set('access_type', 'offline');
        u.searchParams.set('include_granted_scopes', 'true');
        u.searchParams.set('prompt', 'consent');
        u.searchParams.set('state', state);
        return json({ ok: true, auth_url: u.toString() });
      }

      case 'list_properties': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Not connected' }, 400);
        const token = await validAccessToken(supabase, conn);
        const sites = await listSites(token);
        return json({ ok: true, properties: (sites || []).map((s) => ({ property: s.siteUrl, permission: s.permissionLevel })) });
      }

      case 'set_property': {
        const property = String(body?.property || '');
        if (!property) return json({ error: 'property required' }, 400);

        // Verify against Google before storing (#364 EX-8) — the OAuth account must actually
        // hold the property, and the property must cover this website's domain.
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Not connected' }, 400);
        const sites = await listSites(await validAccessToken(supabase, conn));
        const claimErr = propertyClaimError(sites, property, website.url);
        if (claimErr) return json({ error: claimErr }, 403);

        const { error } = await supabase.from('website_gsc_connections')
          .update({ property, last_sync_error: null, updated_at: new Date().toISOString() }).eq('website_id', websiteId);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true, property });
      }

      // ── Google Analytics 4, on the same Google grant ──
      case 'ga_list_properties': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Connect Google first.' }, 400);
        const props = await listGaProperties(await validAccessToken(supabase, conn));
        return json({ ok: true, properties: props });
      }

      case 'ga_set_property': {
        const prop = String(body?.ga_property_id || '');
        // `properties/123` is the only form the Data API accepts; a bare id or a
        // measurement id (G-XXXX) fails later with an opaque 400.
        if (!/^properties\/\d+$/.test(prop)) {
          return json({ error: 'Pick a property — it must look like properties/123456789.' }, 400);
        }
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Connect Google first.' }, 400);

        // Verify the connected account actually holds it before storing, same rule
        // the Search Console property follows — storing an unverified id turns a
        // permissions problem into a silent empty chart.
        const props = await listGaProperties(await validAccessToken(supabase, conn));
        const match = props.find((p) => p.property === prop);
        if (!match) return json({ error: 'This Google account cannot read that Analytics property.' }, 403);

        const { error } = await supabase.from('website_gsc_connections')
          .update({
            ga_property_id: prop, ga_property_name: match.name,
            ga_measurement_id: match.measurement_id ?? null, ga_last_sync_error: null,
          })
          .eq('website_id', websiteId);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true, ga_property_id: prop, ga_property_name: match.name, ga_measurement_id: match.measurement_id ?? null });
      }

      case 'ga_realtime': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, ga_property_id, access_token, refresh_secret_id, token_expires_at')
          .eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Connect Google first.' }, 400);
        if (!conn.ga_property_id) return json({ error: 'No Analytics property selected for this site yet.' }, 400);
        try {
          const token = await validAccessToken(supabase, conn);
          return json({ ok: true, ...(await gaRealtime(token, conn.ga_property_id)) });
        } catch (e) {
          // Never zero: nobody on the site and we could not ask are different answers.
          return json({ ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 400) }, errorStatus(e, 502));
        }
      }

      case 'ga_drill': {
        const q = parseGaDrill(body);
        if ('error' in q) return json({ error: q.error }, 400);
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, ga_property_id, access_token, refresh_secret_id, token_expires_at')
          .eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ ok: false, error: 'Connect Google first.' }, 400);
        if (!conn.ga_property_id) return json({ ok: false, error: 'No Analytics property selected for this site yet.' }, 400);
        try {
          const token = await validAccessToken(supabase, conn);
          return json({ ok: true, ...(await gaDrillReport(token, conn.ga_property_id, q)) });
        } catch (e) {
          return json({ ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 500) }, errorStatus(e, 502));
        }
      }

      case 'ga_sync': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, workspace_id, ga_property_id, access_token, refresh_secret_id, token_expires_at')
          .eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Connect Google first.' }, 400);
        if (!conn.ga_property_id) return json({ error: 'No Analytics property selected for this site yet.' }, 400);
        const days = Math.min(Math.max(Number(body?.days) || 28, 1), 365);
        try {
          return json({ ok: true, ...(await syncGaConnection(supabase, { ...conn, workspace_id: website.workspace_id }, days)) });
        } catch (e) {
          return json({ ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 500) }, errorStatus(e, 502));
        }
      }

      case 'submit_sitemaps': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, property, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Not connected' }, 400);
        if (!conn.property) return json({ error: 'No Search Console property selected for this site yet.' }, 400);
        const { data: site } = await supabase.from('user_websites').select('url, sitemap_url').eq('id', websiteId).maybeSingle();
        try {
          const token = await validAccessToken(supabase, conn);
          return json({ ok: true, ...(await syncSitemaps(token, conn.property, sitemapIndexOf(site ?? { url: website.url, sitemap_url: null }))) });
        } catch (e) {
          return json({ ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 500) }, errorStatus(e, 400));
        }
      }

      case 'inspect_urls': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Not connected' }, 400);
        if (!conn.property) return json({ error: 'No Search Console property selected for this site yet.' }, 400);
        const want = Math.min(Math.max(Number(body?.limit) || 50, 1), INSPECT_QUOTA_PER_DAY);
        try {
          const token = await validAccessToken(supabase, conn);
          const queue = await buildInspectionQueue(supabase, websiteId, want);
          const r = await inspectSiteUrls(supabase, conn, token, queue);
          return json({ ok: true, ...r });
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e).slice(0, 500);
          if (!(e instanceof GrantRevokedError)) {
            await supabase.from('website_gsc_connections').update({ last_sync_error: msg }).eq('website_id', websiteId);
          }
          return json({ ok: false, error: msg }, errorStatus(e, 400));
        }
      }
      case 'sync': {
        const { data: conn } = await supabase.from('website_gsc_connections')
          .select('website_id, workspace_id, property, access_token, refresh_secret_id, token_expires_at').eq('website_id', websiteId).maybeSingle();
        if (!conn?.refresh_secret_id) return json({ error: 'Not connected' }, 400);
        if (!conn.property) return json({ error: 'No Search Console property selected for this site yet.' }, 400);
        const days = Math.min(Math.max(Number(body?.days) || 28, 1), 180);
        const end = ymd(new Date(Date.now() - 1 * 86400000));
        const start = ymd(new Date(Date.now() - days * 86400000));
        try {
          const r = await syncConnection(supabase, conn, start, end);
          const { error: stampErr } = await supabase.from('website_gsc_connections')
            .update({ last_sync_at: new Date().toISOString(), last_sync_error: syncNote(r) }).eq('website_id', websiteId);
          if (stampErr) return json({ ok: false, error: `Synced ${r.rows} rows but could not record the sync: ${stampErr.message}` }, 500);
          return json({ ok: true, rows: r.rows, partial: r.partial, from: start, to: end });
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e).slice(0, 500);
          if (!(e instanceof GrantRevokedError)) {
            await supabase.from('website_gsc_connections').update({ last_sync_error: msg }).eq('website_id', websiteId);
          }
          return json({ ok: false, error: msg }, errorStatus(e, 400));
        }
      }

      case 'disconnect': {
        const { error } = await supabase.from('website_gsc_connections')
          .update({ is_active: false, access_token: null, token_expires_at: null, updated_at: new Date().toISOString() })
          .eq('website_id', websiteId);
        if (error) return json({ error: error.message }, 400);
        const { error: forgetErr } = await supabase.rpc('gsc_forget_token', { p_website_id: websiteId });
        if (forgetErr) return json({ error: forgetErr.message }, 500);
        return json({ ok: true, connected: false });
      }

      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
}));
