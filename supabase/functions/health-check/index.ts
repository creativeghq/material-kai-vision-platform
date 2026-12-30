/** Health Check Edge Function */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { resolveSecrets } from '../_shared/secrets.ts';
import { VOYAGE_QUERY_MODEL } from '../_shared/embedding-utils.ts';
import { isCronAuthorized } from '../_shared/auth.ts';
import { captureMessage } from '../_shared/sentry.ts';

const ANTHROPIC_API_KEY = () => Deno.env.get('ANTHROPIC_API_KEY') || '';
const VOYAGE_API_KEY = () => Deno.env.get('VOYAGE_API_KEY') || '';
const MIVAA_GATEWAY_URL   = Deno.env.get('MIVAA_GATEWAY_URL')   || 'https://v1api.materialshub.gr';
const SUPABASE_URL        = Deno.env.get('SUPABASE_URL')        || '';
const SUPABASE_ANON_KEY   = Deno.env.get('SUPABASE_ANON_KEY')   || '';
const SUPABASE_SERVICE_ROLE_KEY = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/** Cloudflare configuration. Resolved with `resolveSecret`, never `Deno.env.get`. */
const CLOUDFLARE_SECRET_KEYS = [
  'TURNSTILE_SECRET_KEY',
  'INBOUND_EMAIL_DOMAIN',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_EMAIL_WORKER_NAME',
] as const;

interface CloudflareConfig {
  turnstileSecret: string;
  inboundDomain: string;
  apiToken: string;
  accountId: string;
  /** wrangler.toml `name`. The Worker Email Routing invokes for inbound mail. */
  workerName: string;
}

/** cloudflare/app-worker/wrangler.jsonc `name`, and the hostname it serves. */
const APP_WORKER_NAME = 'materialshub-app';
const APP_URL = 'https://app.materialshub.gr';

const EMPTY_CLOUDFLARE_CONFIG: CloudflareConfig = {
  turnstileSecret: '', inboundDomain: '', apiToken: '', accountId: '',
  workerName: 'inbound-email-worker',
};

async function loadCloudflareConfig(): Promise<CloudflareConfig> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY()) return EMPTY_CLOUDFLARE_CONFIG;
  try {
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY());
    const r = await resolveSecrets(admin, [...CLOUDFLARE_SECRET_KEYS]);
    return {
      turnstileSecret: r.TURNSTILE_SECRET_KEY?.value ?? '',
      inboundDomain:   r.INBOUND_EMAIL_DOMAIN?.value ?? '',
      apiToken:        r.CLOUDFLARE_API_TOKEN?.value ?? '',
      accountId:       r.CLOUDFLARE_ACCOUNT_ID?.value ?? '',
      workerName:      r.CLOUDFLARE_EMAIL_WORKER_NAME?.value || 'inbound-email-worker',
    };
  } catch (e) {
    console.warn('[health-check] Cloudflare secret resolution failed:', e);
    return EMPTY_CLOUDFLARE_CONFIG;
  }
}

interface ServiceResult {
  status: 'healthy' | 'unhealthy';
  latency_ms: number;
  message?: string;
  error?: string;
}

interface ExternalResult extends ServiceResult {
  http_status?: number;
}

/**
 * Cloudflare checks carry `unknown` because two of the three can genuinely be unmeasurable, and
 * #365 `AD-1` is precisely what happens when that state gets rounded to `healthy`: a hosting light
 * that was green whether the host was up or down. Not configured is NOT healthy.
 */
interface CloudflareCheck {
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  latency_ms: number;
  message?: string;
  error?: string;
  detail?: Record<string, unknown>;
}

// ── AI Provider checks ─────────────────────────────────────────────────────

async function checkClaude(): Promise<ServiceResult> {
  if (!ANTHROPIC_API_KEY()) return { status: 'unhealthy', latency_ms: 0, error: 'API key not configured' };
  const start = Date.now();
  try {
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: { 'x-api-key': ANTHROPIC_API_KEY(), 'anthropic-version': '2023-06-01' },
      signal: AbortSignal.timeout(8000),
    });
    const latency_ms = Date.now() - start;
    if (res.ok) return { status: 'healthy', latency_ms, message: 'API key valid' };
    const body = await res.json().catch(() => ({}));
    return { status: 'unhealthy', latency_ms, error: body?.error?.message || `HTTP ${res.status}` };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}


interface GpuWatchRow {
  service: string;
  status: string;
  error?: string;
  message?: string;
  detail?: Record<string, unknown>;
}

/** Modal GPU state from Modal's account API via MIVAA. Never calls a GPU endpoint, so it cannot wake one. */
async function readGpuWatch(admin: SupabaseClient): Promise<GpuWatchRow[]> {
  let facts: unknown;
  try {
    const r = await resolveSecrets(admin, ['PYTHON_BACKEND_URL', 'CRON_SECRET']);
    const base = (r.PYTHON_BACKEND_URL?.value || MIVAA_GATEWAY_URL).replace(/\/+$/, '');
    const res = await fetch(`${base}/api/internal/gpu-watch`, {
      headers: { 'x-cron-secret': r.CRON_SECRET?.value ?? '' },
      signal: AbortSignal.timeout(90000),
    });
    facts = res.ok ? await res.json() : { ok: false, error: `gpu-watch HTTP ${res.status}` };
  } catch (e) {
    facts = { ok: false, error: `gpu-watch unreachable: ${e instanceof Error ? e.message : String(e)}` };
  }
  const { data, error } = await admin.rpc('gpu_watch_verdict', { p_facts: facts });
  if (error) {
    return ['modal.gpu_idle', 'modal.gpu_spend'].map((service) => ({ service, status: 'unknown', error: error.message }));
  }
  return (data ?? []) as GpuWatchRow[];
}

/** Reads our own failed calls: a spent balance still passes every reachability and key check. */
async function checkProviderCredit(admin: SupabaseClient): Promise<CloudflareCheck> {
  const { data, error } = await admin.rpc('providers_out_of_credit');
  if (error) return { status: 'unknown', latency_ms: 0, error: error.message };
  const spent = (data ?? []) as Array<{ model_name: string; since: string }>;
  if (spent.length === 0) return { status: 'healthy', latency_ms: 0, message: 'No provider has refused a call for lack of credit' };
  return {
    status: 'unhealthy', latency_ms: 0, detail: { spent },
    error: `Out of credit: ${spent.map((m) => `${m.model_name} since ${m.since.slice(0, 10)}`).join(', ')}`,
  };
}

/** Per-app summary for the System Health tiles: a scaled-to-zero app is healthy, not unknown. */
function gpuAppStatus(rows: GpuWatchRow[], app: string): ServiceResult {
  const idle = rows.find((r) => r.service === 'modal.gpu_idle');
  if (!idle || idle.status === 'unknown' || !idle.detail) {
    return { status: 'unhealthy', latency_ms: 0, error: idle?.error ?? 'GPU watch unavailable' };
  }
  const containers = ((idle.detail?.containers as Array<{ app: string }> | undefined) ?? []).filter((c) => c.app === app);
  const flagged = ((idle.detail?.idle as Array<{ app: string }> | undefined) ?? []).some((c) => c.app === app);
  if (flagged) return { status: 'unhealthy', latency_ms: 0, error: idle.error ?? 'Idle GPU container' };
  return {
    status: 'healthy', latency_ms: 0,
    message: containers.length ? `${containers.length} container(s) running on Modal` : 'Scaled to zero on Modal (not probed)',
  };
}

async function checkVoyageAI(): Promise<ServiceResult> {
  if (!VOYAGE_API_KEY()) return { status: 'unhealthy', latency_ms: 0, error: 'API key not configured' };
  const start = Date.now();
  try {
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${VOYAGE_API_KEY()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: VOYAGE_QUERY_MODEL, input: 'ping' }),
      signal: AbortSignal.timeout(10000),
    });
    const latency_ms = Date.now() - start;
    if (res.ok) return { status: 'healthy', latency_ms, message: 'Embeddings API reachable' };
    const body = await res.json().catch(() => ({}));
    return { status: 'unhealthy', latency_ms, error: body?.detail || `HTTP ${res.status}` };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Python backend service checks ──────────────────────────────────────────

async function checkPythonEndpoint(path: string): Promise<ServiceResult> {
  const start = Date.now();
  try {
    const res = await fetch(`${MIVAA_GATEWAY_URL}${path}`, { signal: AbortSignal.timeout(8000) });
    const latency_ms = Date.now() - start;
    if (res.ok) return { status: 'healthy', latency_ms, message: 'Service operational' };
    return { status: 'unhealthy', latency_ms, error: `HTTP ${res.status}` };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

// ── External service reachability checks ──────────────────────────────────
// Any HTTP response (including 401/403/429) = service is UP.
// Only connection errors / timeouts = DOWN.

const EXTERNAL_SERVICES = [
  { name: 'Zernio',      url: 'https://zernio.com/api/v1',     category: 'messaging', icon: '📱' },
  { name: 'Apollo',      url: 'https://api.apollo.io',         category: 'b2b',       icon: '🏢' },
  { name: 'Hunter.io',   url: 'https://api.hunter.io/v2',      category: 'b2b',       icon: '📧' },
  { name: 'ZeroBounce',  url: 'https://api.zerobounce.net/v2', category: 'b2b',       icon: '✉️' },
  { name: 'Firecrawl',   url: 'https://api.firecrawl.dev',     category: 'scraping',  icon: '🕷️' },
  { name: 'Stripe',      url: 'https://api.stripe.com/v1',     category: 'payments',  icon: '💳' },
  { name: 'Zernio',      url: 'https://zernio.com',            category: 'social',    icon: '📲' },
  { name: 'xAI Aurora',  url: 'https://api.x.ai',              category: 'social',    icon: '✨' },
];

// Module-gated external services: included only when the listed module is enabled.
// Keyed by module slug → service definitions (same shape as EXTERNAL_SERVICES).
const MODULE_SERVICES: Record<string, { name: string; url: string; category: string; icon: string }[]> = {
  'greek-marketplaces': [
    { name: 'Skroutz',      url: 'https://www.skroutz.gr',    category: 'marketplace', icon: '🛒' },
    { name: 'Bestprice.gr', url: 'https://www.bestprice.gr',  category: 'marketplace', icon: '🛍️' },
    { name: 'Shopflix.gr',  url: 'https://www.shopflix.gr',   category: 'marketplace', icon: '🏬' },
  ],
};

// ── Cloudflare ─────────────────────────────────────────────────────────────
// Three independent surfaces, deliberately checked three different ways, because they fail
// differently and only one of them can be pinged.

/** Turnstile — the bot gate on every public form (/tools estimator, kitchen lead, careers). */
async function checkTurnstile(cfg: CloudflareConfig): Promise<CloudflareCheck> {
  const secret = cfg.turnstileSecret;
  if (!secret) {
    return { status: 'unknown', latency_ms: 0, message: 'TURNSTILE_SECRET_KEY not set — public forms are ungated, and this check cannot run' };
  }
  const start = Date.now();
  try {
    const body = new FormData();
    body.append('secret', secret);
    body.append('response', 'health-check-probe-expected-to-fail');
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body, signal: AbortSignal.timeout(8000),
    });
    const latency_ms = Date.now() - start;
    if (!res.ok) {
      return { status: 'unhealthy', latency_ms, error: `siteverify returned HTTP ${res.status}` };
    }
    const json = await res.json().catch(() => ({})) as { success?: boolean; 'error-codes'?: string[] };
    const codes = json['error-codes'] ?? [];
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      return {
        status: 'unhealthy', latency_ms,
        error: 'Cloudflare rejected our Turnstile SECRET — every public form is refusing real submissions',
        detail: { error_codes: codes },
      };
    }
    if (codes.includes('invalid-input-response')) {
      return { status: 'healthy', latency_ms, message: 'siteverify reachable, secret accepted' };
    }
    if (json.success === true) {
      // We sent a token that cannot be valid, and Cloudflare said yes. That is what its TESTING
      // secrets do (`1x0000…AA` always passes) — verified against the live endpoint. In production
      // it means the bot gate is accepting everything, which is indistinguishable from healthy
      // from anywhere else on this dashboard.
      return {
        status: 'unhealthy', latency_ms,
        error: 'siteverify ACCEPTED a deliberately-invalid token — this is a Cloudflare testing secret, so the bot gate is passing everything',
      };
    }
    // Some other shape. The endpoint answered but not in a way we recognise, and an unrecognised
    // answer is not a passing one.
    return {
      status: 'degraded', latency_ms,
      message: 'siteverify answered with an unrecognised result',
      detail: { success: json.success, error_codes: codes },
    };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Email Routing — the MX half.
 *
 * The inbound Worker has NO fetch handler (wrangler.toml sets `workers_dev = false` on purpose),
 * so there is nothing to ping: Email Routing invokes it over SMTP and HTTP never does. What CAN be
 * checked, and is the single most likely silent failure, is whether the receiving domain's MX still
 * points at Cloudflare. Lose that record and mail simply stops arriving — no error, no alert, no
 * row anywhere. Resolved over DNS-over-HTTPS so it needs no credential.
 */
async function checkEmailRoutingMx(cfg: CloudflareConfig): Promise<CloudflareCheck> {
  const domain = cfg.inboundDomain;
  if (!domain) {
    return { status: 'unknown', latency_ms: 0, message: 'INBOUND_EMAIL_DOMAIN not set — no receiving domain to check' };
  }
  const start = Date.now();
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) },
    );
    const latency_ms = Date.now() - start;
    if (!res.ok) return { status: 'unknown', latency_ms, error: `DNS query failed: HTTP ${res.status}` };
    const json = await res.json().catch(() => ({})) as { Answer?: Array<{ data?: string }> };
    const hosts = (json.Answer ?? []).map((a) => String(a.data ?? '').toLowerCase());
    const routed = hosts.filter((h) => h.includes('mx.cloudflare.net'));
    if (hosts.length === 0) {
      return {
        status: 'unhealthy', latency_ms,
        error: `${domain} has NO MX record — inbound mail is not being delivered anywhere`,
      };
    }
    if (routed.length === 0) {
      return {
        status: 'unhealthy', latency_ms,
        error: `${domain} MX does not point at Cloudflare Email Routing — the inbound Worker cannot be reached`,
        detail: { mx: hosts },
      };
    }
    return {
      status: 'healthy', latency_ms,
      message: `${domain} MX → Cloudflare Email Routing (${routed.length} record${routed.length === 1 ? '' : 's'})`,
      detail: { mx: hosts },
    };
  } catch (e) {
    return { status: 'unknown', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Workers — the only part with a real API behind it, and the only part that needs a credential.
 *
 * Verifies the token, then confirms the inbound Worker script actually exists on the account.
 * Without a token this reports UNKNOWN and names the two secrets to add. It does not report
 * healthy: an unconfigured check has measured nothing.
 */
async function checkCloudflareWorkers(cfg: CloudflareConfig): Promise<CloudflareCheck> {
  const token = cfg.apiToken;
  const accountId = cfg.accountId;
  if (!token) {
    return {
      status: 'unknown', latency_ms: 0,
      message: 'Not measured — set CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID) to verify the deployed Worker',
    };
  }
  const start = Date.now();
  const auth = { Authorization: `Bearer ${token}` };
  try {
    // Cloudflare has TWO token families and they verify at DIFFERENT endpoints. A user-owned token
    // verifies at /user/tokens/verify; an ACCOUNT-OWNED token (the `cfat_` prefix) is rejected
    // there with "Invalid API Token" and must go to /accounts/{id}/tokens/verify. Checking only
    // the user endpoint reports a perfectly good account token as REJECTED — a health check
    // inventing an outage, which is the same class of lie as reporting a green light that measures
    // nothing. Confirmed against a live cfat_ token: /user/...
    const verifyUrls = accountId
      ? [`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/tokens/verify`,
         'https://api.cloudflare.com/client/v4/user/tokens/verify']
      : ['https://api.cloudflare.com/client/v4/user/tokens/verify'];

    let verified = false;
    let tokenStatus: string | undefined;
    let lastStatus = 0;
    for (const url of verifyUrls) {
      const res = await fetch(url, { headers: auth, signal: AbortSignal.timeout(8000) });
      lastStatus = res.status;
      const json = await res.json().catch(() => ({})) as { success?: boolean; result?: { status?: string } };
      if (res.ok && json.success === true) {
        verified = true;
        tokenStatus = json.result?.status;
        break;
      }
    }

    if (!verified) {
      return {
        status: 'unhealthy', latency_ms: Date.now() - start,
        error: `Cloudflare API token rejected by both the account and user verify endpoints (last HTTP ${lastStatus})`,
      };
    }
    if (tokenStatus && tokenStatus !== 'active') {
      return {
        status: 'unhealthy', latency_ms: Date.now() - start,
        error: `Cloudflare API token is ${tokenStatus}`,
      };
    }

    if (!accountId) {
      return {
        status: 'degraded', latency_ms: Date.now() - start,
        message: 'Token valid, but CLOUDFLARE_ACCOUNT_ID is unset — the Worker itself was not checked',
      };
    }

    const wants = [cfg.workerName, APP_WORKER_NAME];
    const scripts = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts`,
      { headers: auth, signal: AbortSignal.timeout(8000) },
    );
    const latency_ms = Date.now() - start;
    const scriptsJson = await scripts.json().catch(() => ({})) as {
      success?: boolean; result?: Array<{ id?: string; modified_on?: string }>;
    };
    if (!scripts.ok || scriptsJson.success !== true) {
      return {
        status: 'degraded', latency_ms,
        error: `Token is valid but the Workers list was refused (HTTP ${scripts.status}) — check the token's permissions`,
      };
    }
    const deployed = scriptsJson.result ?? [];
    const missing = wants.filter((w) => !deployed.some((r) => r.id === w));
    if (missing.length > 0) {
      return {
        status: 'unhealthy', latency_ms,
        error: `Worker(s) not deployed on this account: ${missing.join(', ')}`,
        detail: { deployed: deployed.map((r) => r.id).filter(Boolean) },
      };
    }
    // Deployed is not serving: the app Worker must also answer on its own hostname.
    const app = await fetch(APP_URL, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) })
      .then((r) => r.status)
      .catch(() => 0);
    const detail = {
      workers: wants.map((w) => ({ name: w, modified_on: deployed.find((r) => r.id === w)?.modified_on ?? null })),
      app_http_status: app,
    };
    if (app === 0 || app >= 400) {
      return {
        status: 'unhealthy', latency_ms: Date.now() - start, detail,
        error: `${APP_URL} ${app === 0 ? 'is unreachable' : `returned HTTP ${app}`}`,
      };
    }
    return {
      status: 'healthy', latency_ms: Date.now() - start, detail,
      message: `Workers ${wants.join(', ')} deployed; ${APP_URL} serving (${app})`,
    };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

const INBOUND_SPOOL_BUCKET = 'inbound-email-spool';
/** The Worker retries every 2 minutes; a message still spooled after this is mail nobody has. */
const SPOOL_STUCK_MINUTES = 30;

/** Mail the Worker accepted but could not hand to the platform yet. Waiting is fine; stuck is an outage. */
async function checkInboundSpool(cfg: CloudflareConfig): Promise<CloudflareCheck> {
  if (!cfg.apiToken || !cfg.accountId) {
    return { status: 'unknown', latency_ms: 0, message: 'Not measured — needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID' };
  }
  const start = Date.now();
  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/r2/buckets/${INBOUND_SPOOL_BUCKET}/objects?prefix=spool/&per_page=100`,
      { headers: { Authorization: `Bearer ${cfg.apiToken}` }, signal: AbortSignal.timeout(8000) },
    );
    const latency_ms = Date.now() - start;
    const json = await res.json().catch(() => ({})) as {
      success?: boolean; result?: Array<{ key?: string; last_modified?: string; size?: number }>;
    };
    if (!res.ok || json.success !== true) {
      return { status: 'unhealthy', latency_ms, error: `Inbound spool unreadable (HTTP ${res.status}) — waiting mail cannot be counted` };
    }
    const items = json.result ?? [];
    const oldest = items.reduce<number | null>((min, o) => {
      const t = o.last_modified ? Date.parse(o.last_modified) : NaN;
      return Number.isFinite(t) && (min === null || t < min) ? t : min;
    }, null);
    const oldestMinutes = oldest === null ? 0 : Math.round((Date.now() - oldest) / 60_000);
    const detail = { pending: items.length, oldest_minutes: oldestMinutes };
    if (items.length === 0) return { status: 'healthy', latency_ms, message: 'No mail waiting', detail };
    if (oldestMinutes >= SPOOL_STUCK_MINUTES) {
      return {
        status: 'unhealthy', latency_ms, detail,
        error: `${items.length} inbound email(s) accepted but not delivered — oldest waiting ${oldestMinutes} min`,
      };
    }
    return { status: 'degraded', latency_ms, detail, message: `${items.length} inbound email(s) waiting for retry` };
  } catch (e) {
    return { status: 'unknown', latency_ms: Date.now() - start, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Worst-of, with `unknown` ranked between healthy and degraded — it is not a pass. */
function worstCloudflareStatus(parts: CloudflareCheck[]): CloudflareCheck['status'] {
  const rank = { healthy: 0, unknown: 1, degraded: 2, unhealthy: 3 } as const;
  let worst: CloudflareCheck['status'] = 'healthy';
  for (const p of parts) if (rank[p.status] > rank[worst]) worst = p.status;
  return worst;
}

async function checkExternalService(url: string): Promise<ExternalResult> {
  const start = Date.now();
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    const latency_ms = Date.now() - start;
    return { status: 'healthy', latency_ms, http_status: res.status };
  } catch (e) {
    return { status: 'unhealthy', latency_ms: Date.now() - start, error: 'Unreachable' };
  }
}

interface HealthRow {
  service: string;
  status: string;
  latency_ms?: number;
  error?: string;
  message?: string;
  detail?: unknown;
  http_status?: number;
  /** Third-party reachability is recorded but never pages — their outage is not ours to fix. */
  paged: boolean;
}

/** Cron path: persist state, then page Sentry on a sustained failure and note the recovery. */
async function recordAndPage(
  supabase: SupabaseClient,
  rows: HealthRow[],
): Promise<void> {
  const payload = rows.map((r) => ({
    service: r.service,
    status: r.status,
    latency_ms: r.latency_ms ?? null,
    error: r.error ?? null,
    detail: { message: r.message ?? null, http_status: r.http_status ?? null, ...(r.detail as object ?? {}) },
  }));
  const { data, error } = await supabase.rpc('record_platform_health', { p_results: payload });
  if (error) throw new Error(`record_platform_health failed: ${error.message}`);

  const paged = new Map(rows.map((r) => [r.service, r]));
  for (const t of (data ?? []) as Array<{ service: string; consecutive_failures: number; should_alert: boolean; recovered: boolean }>) {
    const row = paged.get(t.service);
    if (!row?.paged) continue;
    if (t.should_alert) {
      await captureMessage(`Platform health: ${t.service} is DOWN — ${row.error ?? 'unhealthy'}`, 'error', {
        tags: { area: 'platform-health', service: t.service },
        extra: { consecutive_failures: t.consecutive_failures, latency_ms: row.latency_ms, detail: row.detail ?? null },
        fingerprint: ['platform-health', t.service],
      });
    } else if (t.recovered) {
      await captureMessage(`Platform health: ${t.service} recovered`, 'info', {
        tags: { area: 'platform-health', service: t.service },
        fingerprint: ['platform-health', t.service, 'recovered'],
      });
    }
  }
}

// ── Handler ────────────────────────────────────────────────────────────────

serve(withApiLogging('health-check', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const cronMode = isCronAuthorized(req);
  const authHeader = req.headers.get('Authorization');
  if (!cronMode && !authHeader) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabase = cronMode
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY(), { auth: { persistSession: false } })
    : createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader! } } });
  if (!cronMode) {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // Error text, account ids and worker names are operator detail, not a member's business.
    const { data: isAdmin } = await supabase.rpc('is_platform_admin');
    if (isAdmin !== true) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  let enabledModuleSlugs: string[] = [];
  try {
    const { data: moduleRows } = await supabase
      .from('modules')
      .select('slug')
      .eq('enabled', true);
    enabledModuleSlugs = (moduleRows || []).map((r: { slug: string }) => r.slug);
  } catch {
    // If the query fails, silently skip module-gated checks.
  }

  const activeServices = [
    ...EXTERNAL_SERVICES,
    ...enabledModuleSlugs.flatMap((slug) => MODULE_SERVICES[slug] || []),
  ];

  const cfConfig = await loadCloudflareConfig();

  const externalChecks = activeServices.map(svc => checkExternalService(svc.url));

  const gpuAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY(), { auth: { persistSession: false } });
  const [
    claude, gpu, voyage_ai,
    embeddings, ai_services,
    turnstile, emailRoutingMx, workers, inboundSpool, providerCredit, inboundDelivery,
    ...externalResults
  ] = await Promise.all([
    checkClaude(),
    readGpuWatch(gpuAdmin),
    checkVoyageAI(),
    checkPythonEndpoint('/api/embeddings/health'),
    checkPythonEndpoint('/api/v1/ai-services/health'),
    checkTurnstile(cfConfig),
    checkEmailRoutingMx(cfConfig),
    checkCloudflareWorkers(cfConfig),
    checkInboundSpool(cfConfig),
    checkProviderCredit(gpuAdmin),
    // Delivery OUTCOMES for the Email Routing → Worker → email-webhooks path. Read through the
    // caller's own client so the RPC's is_platform_admin() self-guard applies.
    (async () => {
      if (cronMode) return null;
      try {
        const { data, error } = await supabase.rpc('get_inbound_email_health', { p_days: 7 });
        return error ? null : data;
      } catch {
        return null;
      }
    })(),
    ...externalChecks,
  ]);

  const cloudflare = {
    status: worstCloudflareStatus([turnstile, emailRoutingMx, workers, inboundSpool]),
    turnstile,
    email_routing: emailRoutingMx,
    workers,
    inbound_spool: inboundSpool,
    // Never rolled into the status above. Zero inbound mail on a low-volume receiving domain is a
    // legitimate quiet, not a fault — the MX check is what says whether mail COULD arrive. Shown
    // so an operator can tell the two apart instead of guessing from a colour.
    inbound_delivery: inboundDelivery ?? null,
  };

  const slig = gpuAppStatus(gpu, 'slig');
  const paddleocr = gpuAppStatus(gpu, 'paddleocr-vl');

  const external = activeServices.map((svc, i) => ({
    name: svc.name,
    category: svc.category,
    icon: svc.icon,
    ...externalResults[i],
  }));

  if (cronMode) {
    const core: Array<[string, { status: string; latency_ms: number; error?: string; message?: string; detail?: unknown }]> = [
      ['claude', claude], ['voyage_ai', voyage_ai],
      ['mivaa.embeddings', embeddings], ['mivaa.ai_services', ai_services],
      ['cloudflare.turnstile', turnstile], ['cloudflare.email_routing', emailRoutingMx], ['cloudflare.workers', workers],
      ['cloudflare.inbound_spool', inboundSpool],
      ['ai.credit', providerCredit],
    ];
    await recordAndPage(supabase, [
      ...core.map(([service, r]) => ({ service, paged: true, ...r })),
      ...gpu.map((g) => ({ ...g, latency_ms: 0, paged: true })),
      ...external.map((e) => ({ service: `external.${e.category}.${e.name.toLowerCase()}`, paged: false, ...e })),
    ]);
  }

  return new Response(JSON.stringify({
    claude, slig, paddleocr, voyage_ai,
    embeddings, ai_services,
    provider_credit: providerCredit,
    gpu,
    cloudflare,
    external,
    timestamp: new Date().toISOString(),
  }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}));
