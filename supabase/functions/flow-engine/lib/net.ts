import type { DbClient } from '../../_shared/supabase-client.ts';
import type { Fields } from './types.ts';

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function withRetry<T>(fn: () => Promise<T>, retries = 1, delayMs = 600): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (retries <= 0) throw err;
    await new Promise((r) => setTimeout(r, delayMs));
    return withRetry(fn, retries - 1, delayMs * 2);
  }
}

export async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** A lookup at an outside provider: one retry, and an error answer is an error, never an empty result. */
// deno-lint-ignore no-explicit-any
export function providerJson(provider: string, url: string, timeoutMs: number, init: RequestInit = {}): Promise<any> {
  return withRetry(() => withTimeout(timeoutMs, async (signal) => {
    const response = await fetch(url, { ...init, signal });
    if (!response.ok) throw new Error(`${provider} API error ${response.status}: ${(await response.text()).slice(0, 500)}`);
    return await response.json();
  }));
}

/** Calls one of our own functions and gives back the reason it states, not "non-2xx status code". */
export async function invokeFunction(
  supabase: DbClient, name: string, body: Fields,
): Promise<{ data: Fields; status: number; failure: string | null }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return { data: (data ?? {}) as Fields, status: 200, failure: null };
  const response = (error as { context?: Response }).context;
  const text = response && typeof response.text === 'function' ? await response.text().catch(() => '') : '';
  let said: unknown;
  try {
    const parsed = JSON.parse(text) as Fields;
    said = parsed.error ?? parsed.message;
  } catch { said = text; }
  const reason = typeof said === 'string' ? said : said ? JSON.stringify(said) : '';
  return { data: {}, status: response?.status ?? 500, failure: (reason || messageOf(error)).slice(0, 500) };
}
