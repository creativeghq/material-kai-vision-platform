/** Edge Function Observability Wrapper */

import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from './cors.ts';
import { captureException, captureMessage } from './sentry.ts';
import {
  ACCESS_DENIED_MESSAGE, ACTION_UNAVAILABLE_MESSAGE, UPSTREAM_UNAVAILABLE_MESSAGE,
  classifyDbFailure, describeDeniedObject, summariseUpstreamFailure,
} from './upstream-failure.ts';
import { callerRoleFromAuthHeader } from './caller-role.ts';
import { getTrustedClientIp } from './client-ip.ts';
import { requestContext } from './request-context.ts';
import { watchDbReads } from './db-read-watch.ts';
import { isCronAuthorized } from './auth.ts';

globalThis.fetch = watchDbReads(globalThis.fetch);

type Handler = (req: Request) => Promise<Response> | Response;

/**
 * Throw this from a handler to return a specific HTTP status. The wrapper honours
 * `.status` — a 4xx HttpError returns that code and is NOT reported to Sentry
 * (it's a client error, not a bug). New code should use this for validation/auth
 * failures instead of `throw new Error('… required')`.
 */
export class HttpError extends Error {
  status: number;
  /**
   * The failure being reported, when there is one — a PostgrestError, a fetch rejection.
   * Optional, because 207 existing call sites pass only `error.message`; the wrapper falls
   * back to reading that text. Pass it in new code: a structured `code` classifies exactly,
   * where a message can only be pattern-matched.
   */
  upstream?: unknown;
  constructor(status: number, message: string, upstream?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.upstream = upstream;
  }
}

/** One shape for every error body the wrapper writes itself. */
function jsonError(
  message: string,
  status: number,
  code: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({ error: message, code }),
    { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extraHeaders } },
  );
}

function getErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const s = (err as { status?: unknown; statusCode?: unknown }).status
      ?? (err as { statusCode?: unknown }).statusCode;
    if (typeof s === 'number' && s >= 400 && s <= 599) return s;
  }
  return undefined;
}

// Expected client errors — bad input, auth, method, not-found. Many functions
// signal these with a thrown Error or a blanket 500 instead of the correct 4xx
// (e.g. scrape-* return 500 for "Missing required parameters"; email-api returns
// 500 for "Domain is required"). We leave the HTTP response untouched but keep
// these OUT of Sentry so the dashboard stays signal-only. Tunable — widen/narrow
// as real noise vs. real bugs gets observed.
const CLIENT_ERROR_RE =
  /(unauthor|forbidden|not allowed|method not allowed|permission denied|\brequired\b|missing (required )?param|invalid (endpoint|request|param|parameter|input|body|json|argument|token|signature)|must be (a |an |provided|set)|not found|no .{0,40} found|bad request|malformed|workspace_sender_required|no verified email sender)/i;
function isLikelyClientError(message: string | null): boolean {
  return !!message && CLIENT_ERROR_RE.test(message);
}

// Per-worker throttle so a hot-looping failure can't flood Sentry — the DSN
// transport has no sampling. Same (function + status + message head) within the
// window is dropped. In-memory only; resets on cold start, which is fine for a
// best-effort noise cap.
const _recentlySent = new Map<string, number>();
const THROTTLE_MS = 60_000;
function isThrottled(key: string): boolean {
  const now = Date.now();
  const last = _recentlySent.get(key);
  if (last !== undefined && now - last < THROTTLE_MS) return true;
  _recentlySent.set(key, now);
  if (_recentlySent.size > 500) {
    for (const [k, t] of _recentlySent) if (now - t > THROTTLE_MS) _recentlySent.delete(k);
  }
  return false;
}

/** `name` may be a plain string, or a function of the request. */
export function withApiLogging(
  name: string | ((req: Request) => string),
  handler: Handler,
): Handler {
  const inner = async (req: Request): Promise<Response> => {
    const start = Date.now();

    // Skip logging for CORS preflight — they're noise
    if (req.method === 'OPTIONS') {
      return handler(req);
    }

    // Never let a naming resolver break the request it is only describing.
    let functionName: string;
    try {
      functionName = typeof name === 'function' ? name(req) : name;
    } catch {
      functionName = typeof name === 'function' ? 'unknown' : name;
    }

    /** The TRUSTED hop, and the precedence used to be backwards. */
    const trustedIp = getTrustedClientIp(req);
    const ip = trustedIp === 'unknown' ? '0.0.0.0' : trustedIp;
    const userAgent = req.headers.get('user-agent') || null;
    const method = req.method;

    const authHeader = req.headers.get('authorization') || '';

    let response: Response;
    let errorMessage: string | null = null;
    // Set only when the handler THREW (vs. returned its own error response) — a
    // real Error with a stack, which lets Sentry group by stack trace.
    let thrownError: Error | null = null;

    try {
      response = await handler(req);
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
      thrownError = err instanceof Error ? err : new Error(errorMessage);
      // Honour an explicit status (HttpError) — a thrown 4xx returns that code and
      // is treated as a client error below. Plain throws default to 500.
      const explicitStatus = getErrorStatus(err);
      response = new Response(
        JSON.stringify({ error: errorMessage }),
        { status: explicitStatus ?? 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const durationMs = Date.now() - start;
    let statusCode = response.status;

    if (statusCode >= 400) {
      // The table has no error column — surface the error to the function log
      // so it's still findable, without blocking the response.
      try {
        const cloned = response.clone();
        const body = await cloned.text();
        const parsed = JSON.parse(body);
        errorMessage = errorMessage || parsed.error || parsed.message || null;
      } catch {
        // Body not JSON or already consumed — skip
      }

      // A 4xx that is not actually the caller's fault. Both shapes reach here: a thrown
      // HttpError(400, …) and a handler that caught the error and returned its own 4xx.
      // The structured error wins when we have it; otherwise the message is all there is.
      if (statusCode < 500) {
        const failure = classifyDbFailure(
          (thrownError as HttpError | null)?.upstream ?? thrownError ?? errorMessage,
        );

        if (failure === 'upstream') {
          const detail = summariseUpstreamFailure(errorMessage);
          response = jsonError(UPSTREAM_UNAVAILABLE_MESSAGE, 503, 'upstream_unavailable', { 'Retry-After': '5' });
          statusCode = 503;
          // Kept out of CLIENT_ERROR_RE's way on purpose: this must reach Sentry.
          errorMessage = `upstream data service unavailable — ${detail}`;
        } else if (failure === 'grant_missing' && callerRoleFromAuthHeader(authHeader) === 'anon') {
          // An anon caller reaching an authenticated-only object. Postgres words this exactly
          // like a forgotten GRANT, but it is the intended refusal — the integration suite
          // produces a run of them on every deploy. A correct answer, and not a bug.
          response = jsonError(ACCESS_DENIED_MESSAGE, 403, 'forbidden');
          statusCode = 403;
          errorMessage = `refused for an anonymous caller — ${describeDeniedObject(errorMessage)}`;
        } else if (failure === 'grant_missing') {
          // A caller who WAS authenticated still could not use it: our deployment is wrong, not
          // their request. Phrased without the words "permission denied" so CLIENT_ERROR_RE
          // cannot suppress the report.
          const target = describeDeniedObject(errorMessage);
          response = jsonError(ACTION_UNAVAILABLE_MESSAGE, 500, 'grant_missing');
          statusCode = 500;
          errorMessage = `database GRANT missing — the calling role cannot use ${target}`;
        } else if (failure === 'rls_denied') {
          // A correct authorization answer. 403 says so; the policy's own text, which names
          // the table, stays in the log rather than the response body.
          const detail = summariseUpstreamFailure(errorMessage);
          response = jsonError(ACCESS_DENIED_MESSAGE, 403, 'forbidden');
          statusCode = 403;
          errorMessage = `row-level security refused it — ${detail}`;
        }
      }

      if (errorMessage) {
        console.error(`[api-logger] ${functionName} ${statusCode}: ${errorMessage}`);
      }
    }

    // Sentry gets ONLY real server faults. A failure is reported iff it is 5xx AND
    // the message doesn't read like an expected client error. This keeps validation
    // / auth / method complaints out of Sentry even when a function mislabels them
    // as 500 (a known pattern in scrape-* and email-api). 4xx are never reported.
    if (statusCode >= 500 && !isLikelyClientError(errorMessage)) {
      const dedupeKey = `${functionName}:${statusCode}:${(errorMessage ?? '').slice(0, 80)}`;
      if (!isThrottled(dedupeKey)) {
        if (thrownError) {
          // Real unhandled throw — omit fingerprint so Sentry groups by stack trace
          // (distinct bugs stay distinct instead of collapsing into one issue).
          await captureException(thrownError, {
            tags: { function: functionName, method, status: String(statusCode), error_kind: 'unhandled_exception' },
            extra: { error_message: errorMessage ?? undefined },
          }).catch((e) => console.error('[api-logger] Sentry capture failed:', e));
        } else {
          // Handler caught its own error and returned a 5xx — no stack available, so
          // group by function + status + message head.
          await captureMessage(`${functionName} responded ${statusCode}`, 'error', {
            tags: { function: functionName, method, status: String(statusCode), error_kind: 'error_response' },
            extra: { error_message: errorMessage ?? undefined },
            fingerprint: [functionName, 'error_response', String(statusCode), (errorMessage ?? '').slice(0, 60)],
          }).catch((e) => console.error('[api-logger] Sentry capture failed:', e));
        }
      }
    }

    const failedReads = [...new Set(requestContext.getStore()?.failedReads ?? [])];
    if (statusCode < 400 && failedReads.length) {
      console.error(`[api-logger] ${functionName} answered ${statusCode} with failed reads: ${failedReads.join(', ')}`);
      if (!isThrottled(`${functionName}:reads:${failedReads[0]}`)) {
        await captureMessage(`${functionName} answered although a database read failed`, 'error', {
          tags: { function: functionName, method, status: String(statusCode), error_kind: 'failed_read' },
          extra: { failed_reads: failedReads.slice(0, 20) },
          fingerprint: [functionName, 'failed_read', failedReads[0]],
        }).catch((e) => console.error('[api-logger] Sentry capture failed:', e));
      }
    }

    const isInternal = isCronAuthorized(req);
    const userId = requestContext.getStore()?.userId
      ?? (statusCode < 400 ? unverifiedAuthenticatedSub(authHeader) : null);

    // Fire-and-forget — never block the response
    logToDb(functionName, method, statusCode, durationMs, ip, userAgent, isInternal, userId).catch(
      (err) => console.error('[api-logger] Failed to log:', err.message),
    );

    return response;
  };
  return (req: Request) => requestContext.run({ failedReads: [] }, () => inner(req));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Log attribution only — never an authorization input. */
function unverifiedAuthenticatedSub(header: string): string | null {
  if (callerRoleFromAuthHeader(header) !== 'authenticated') return null;
  try {
    const b64 = header.replace(/^Bearer\s+/i, '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sub = (JSON.parse(atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '='))) as { sub?: unknown }).sub;
    return typeof sub === 'string' && UUID_RE.test(sub) ? sub : null;
  } catch {
    return null;
  }
}

async function logToDb(
  requestPath: string,
  requestMethod: string,
  responseStatus: number,
  responseTimeMs: number,
  ipAddress: string,
  userAgent: string | null,
  isInternal: boolean,
  userId: string | null,
): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !supabaseKey) return;

  const supabase = createClient(supabaseUrl, supabaseKey);

  const row = {
    request_path: requestPath,
    request_method: requestMethod,
    response_status: responseStatus,
    response_time_ms: responseTimeMs,
    ip_address: ipAddress,
    user_agent: userAgent,
    is_internal_request: isInternal,
    user_id: userId,
    created_at: new Date().toISOString(),
  };
  let { error } = await supabase.from('api_usage_logs').insert(row);
  if (error?.code === '23503' && userId) ({ error } = await supabase.from('api_usage_logs').insert({ ...row, user_id: null }));
  if (error) console.error('[api-logger] insert failed:', summariseUpstreamFailure(error.message));
}
