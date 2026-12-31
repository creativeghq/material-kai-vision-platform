import { getErrorMessage } from '@/utils/errorText';
// Unwrap Supabase edge-function invocation errors into the REAL reason.
// `supabase.functions.invoke()` converts any non-2xx response into a thrown
// `FunctionsHttpError` whose `.message` is the useless generic string
// "Edge Function returned a non-2xx status code". The actual reason the function
// returned (e.g. "Statement sending is disabled in finance settings.

/**
 * Resolve the human-readable message from a `supabase.functions.invoke` error.
 * Reads the response body (`error.context`) and prefers its `error`/`message`
 * field; falls back to the error's own message, then `fallback`.
 *
 * Safe to call with any thrown value. `error.context` is a `Response` whose body
 * can be read once — only call this once per error.
 */
export interface ParsedEdgeError {
  /** Human-readable reason (body `error`/`message` → error.message → fallback). */
  message: string;
  /** Machine code the function returned in the body, e.g. `not_entitled`, `insufficient_credits`. */
  code?: string;
  /** Module slug the refusal is about — the backend sets this on `not_entitled` (entitlement.ts). */
  module?: string;
  /** HTTP status of the non-2xx response (402 for both entitlement AND credit refusals). */
  status?: number;
  body?: Record<string, unknown>;
}

const SERVER_FAILED = 'Something failed on our side. Please try again in a moment.';
const ROW_NOT_ACCEPTED = 'Something entered here is not accepted. Check the values, especially dates and amounts, and try again.';
const REFUSED_ROW = /violates (check|foreign key|not-null|exclusion) constraint|invalid input syntax for type/i;
const TECHNICAL = /violates (?!unique)|does not exist|permission denied for|statement timeout|syntax error|JSON object requested|schema cache|fetch failed|is not a function|Cannot read prop|non-2xx status/i;

/**
 * Read a `functions.invoke` error's response body ONCE and return its structured fields.
 * The body (`error.context`, a Response) can only be read a single time — call this once per
 * error and reuse the result; don't also call `edgeErrorMessage` on the same error object.
 */
export async function parseEdgeError(error: unknown, fallback = 'Request failed'): Promise<ParsedEdgeError> {
  const anyErr = error as any;
  const status = typeof anyErr?.context?.status === 'number' ? anyErr.context.status : undefined;
  let code: string | undefined;
  let module: string | undefined;
  let message: string | undefined;
  let parsedBody: Record<string, unknown> | undefined;
  try {
    const body = await anyErr?.context?.json?.();
    if (body) {
      parsedBody = body;
      // Across the edge functions `error` is the MACHINE code (`gemi_not_found`,
      // `insufficient_credits`, `kiosk_disabled`) and `message` is the human sentence. Preferring
      // `error` printed the slug at the operator and threw the sentence away — "ΓΕΜΗ failed:
      // gemi_not_found" instead of "No ΓΕΜΗ record for this ΑΦΜ." A few functions instead put
      // prose straight in `error` and carry no slug, so only step over `error` when it is
      // slug-SHAPED; that keeps both conventions readable.
      const slug = typeof body.error === 'string' && /^[a-z][a-z0-9_]*$/.test(body.error) ? body.error : undefined;
      code = body.code ?? slug;
      module = body.module;
      message = slug ? (body.message ?? slug) : (body.error ?? body.message);
    }
  } catch {
    // body wasn't JSON (HTML 502, empty body, already-consumed) — fall through
  }
  const said = message ? String(message) : (anyErr?.message ? String(anyErr.message) : fallback);
  const unreadable = (status ?? 0) >= 500 && (/^[a-z][a-z0-9_]*$/.test(said) || TECHNICAL.test(said));
  if (!unreadable && REFUSED_ROW.test(said)) return { message: ROW_NOT_ACCEPTED, code, module, status, body: parsedBody };
  return { message: unreadable ? SERVER_FAILED : said, code, module, status, body: parsedBody };
}

/**
 * True when the refusal is "you are out of credits" — the twin of `isNotEntitledError`, and the
 * cue to open the top-up flow instead of printing a failure.
 */
export function isInsufficientCreditsError(parsed: ParsedEdgeError): boolean {
  return parsed.code === 'insufficient_credits';
}

/**
 * The same question for a refusal that reached us as TEXT rather than as a `functions.invoke`
 * error — a streamed agent turn, a raw `fetch`, an `Error` re-thrown by a service. Matches the
 * machine code in either spelling and the English sentence, because all three are in the wild:
 * `insufficient_credits` (agent-chat, seo-api), `Insufficient credits` (generate-* functions),
 * and `Not enough credits to run this audit.` (toolkit-audit).
 */
export function looksInsufficientCredits(text: unknown): boolean {
  if (!text) return false;
  const s = getErrorMessage(text);
  return /insufficient[_\s]credits|not enough credits/i.test(s);
}

/**
 * The human sentence inside a REFUSAL that reached us as raw TEXT — a streamed agent turn, which
 * reads the body with `response.text()` and has no `functions.invoke` error to unwrap.
 */
export function humanEdgeRefusal(text: unknown): string | null {
  if (!text) return null;
  const s = getErrorMessage(text);
  // The status immediately in front of the body, as AgentHub formats it. No status means we cannot
  // tell a refusal from a crash, so leave the text alone.
  const status = s.match(/\b(\d{3})\s*-\s*(?=\{)/);
  if (!status || Number(status[1]) < 400 || Number(status[1]) > 499) return null;
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const body = JSON.parse(s.slice(start, end + 1));
    const slugShaped = typeof body?.error === 'string' && /^[a-z][a-z0-9_]*$/.test(body.error);
    const message = typeof body?.message === 'string' && body.message
      ? body.message
      : (!slugShaped && typeof body?.error === 'string' && body.error ? body.error : null);
    return message && /\s/.test(message) ? message : null;
  } catch {
    return null;
  }
}

/** The balance the refusal reported, when it carried one — for "you have X, this needs Y". */
export function balanceFromCreditsError(text: unknown): number | null {
  if (!text) return null;
  const s = getErrorMessage(text);
  const m = s.match(/"current_balance"\s*:\s*(-?[\d.]+)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : null;
}

export async function edgeErrorMessage(error: unknown, fallback = 'Request failed'): Promise<string> {
  if (!error) return fallback;
  return (await parseEdgeError(error, fallback)).message;
}

/**
 * Convenience: turn a `functions.invoke` error into a real `Error` carrying the
 * unwrapped body message. Replacement for `if (error) throw error;`:
 *
 *   const { data, error } = await supabase.functions.invoke('fn', { body });
 *   if (error) throw await edgeError(error);
 */
export async function edgeError(error: unknown, fallback = 'Request failed'): Promise<Error> {
  if (!error) return new Error(fallback);
  const { message, body } = await parseEdgeError(error, fallback);
  return Object.assign(new Error(message), { body });
}

export function withEdgeReason<C extends { invoke: (...args: any[]) => Promise<any> }>(client: C): C {
  const invoke = client.invoke.bind(client);
  client.invoke = (async (...args: any[]) => {
    const result = await invoke(...args);
    const context = result?.error?.context;
    if (context instanceof Response && !context.bodyUsed) {
      result.error.message = (await parseEdgeError({ context: context.clone(), message: result.error.message })).message;
    }
    return result;
  }) as C['invoke'];
  return client;
}
