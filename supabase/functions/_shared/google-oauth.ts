/** The platform's one Google OAuth client (GOOGLE_CLIENT_ID / _SECRET): signed state, code exchange, refresh. */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const STATE_TTL_MS = 10 * 60 * 1000;
const enc = new TextEncoder();

export const googleClientId = () => Deno.env.get('GOOGLE_CLIENT_ID') || '';
const googleClientSecret = () => Deno.env.get('GOOGLE_CLIENT_SECRET') || '';
const stateKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

async function hmacHex(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(stateKey()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// deno-lint-ignore no-explicit-any
export async function issueOAuthNonce(db: any, userId: string): Promise<string> {
  await db.from('oauth_state_nonces').delete().lt('expires_at', new Date().toISOString());
  const { data, error } = await db.from('oauth_state_nonces')
    .insert({ user_id: userId, expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString() })
    .select('nonce').single();
  if (error || !data?.nonce) throw new Error(`Could not start the Google connection: ${error?.message ?? 'no nonce'}`);
  return data.nonce as string;
}

// deno-lint-ignore no-explicit-any
export async function consumeOAuthNonce(db: any, nonce: unknown, userId: string): Promise<boolean> {
  if (typeof nonce !== 'string' || !/^[0-9a-f-]{36}$/i.test(nonce)) return false;
  const { data, error } = await db.from('oauth_state_nonces').delete()
    .eq('nonce', nonce).eq('user_id', userId).gt('expires_at', new Date().toISOString()).select('nonce');
  return !error && Array.isArray(data) && data.length === 1;
}

/** State the callback can trust: who asked, for which workspace, when, and a single-use nonce. */
// deno-lint-ignore no-explicit-any
export async function signOAuthState(db: any, data: Record<string, string> & { user_id: string }): Promise<string> {
  const payload = JSON.stringify({ ...data, nonce: await issueOAuthNonce(db, data.user_id), ts: Date.now() });
  return `${btoa(payload)}.${await hmacHex(payload)}`;
}

// deno-lint-ignore no-explicit-any
export async function verifyOAuthState(db: any, state: string): Promise<Record<string, string> | null> {
  const [b64, sig] = String(state).split('.');
  if (!b64 || !sig) return null;
  let payload: string;
  try { payload = atob(b64); } catch { return null; }
  if (!timingSafeEqualHex(await hmacHex(payload), sig)) return null;
  try {
    const parsed = JSON.parse(payload);
    if (Date.now() - Number(parsed.ts ?? 0) > STATE_TTL_MS) return null;
    if (typeof parsed.user_id !== 'string' || !(await consumeOAuthNonce(db, parsed.nonce, parsed.user_id))) return null;
    return parsed;
  } catch { return null; }
}

export function googleConsentUrl(opts: { redirectUri: string; scope: string; state: string; loginHint?: string }): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set('client_id', googleClientId());
  u.searchParams.set('redirect_uri', opts.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', opts.scope);
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('include_granted_scopes', 'true');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', opts.state);
  if (opts.loginHint) u.searchParams.set('login_hint', opts.loginHint);
  return u.toString();
}

export interface GoogleTokens { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }

async function tokenCall(body: Record<string, string>): Promise<GoogleTokens> {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: googleClientId(), client_secret: googleClientSecret(), ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j.error_description || j.error || `Google token call ${r.status}`) as Error & { code?: string };
    err.code = j.error;
    throw err;
  }
  return j as GoogleTokens;
}

export const exchangeGoogleCode = (code: string, redirectUri: string) =>
  tokenCall({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });

/** Throws with `code === 'invalid_grant'` when the user revoked access or the token expired. */
export const refreshGoogleToken = (refreshToken: string) =>
  tokenCall({ refresh_token: refreshToken, grant_type: 'refresh_token' });

/** True when Google confirmed the revoke; false means the grant may still be live on their side. */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  const res = await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' })
    .catch(() => null);
  return !!res && res.ok;
}
