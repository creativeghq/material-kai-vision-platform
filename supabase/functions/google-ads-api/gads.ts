/** Google Ads REST client: token refresh, GAQL search, mutate, and errors turned into sentences. */
// deno-lint-ignore-file no-explicit-any
import { HttpError } from '../_shared/api-logger.ts';
import { refreshGoogleToken } from '../_shared/google-oauth.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import type { DbClient } from '../_shared/supabase-client.ts';

export interface Connection {
  id: string;
  workspace_id: string;
  status: string;
  google_email: string | null;
  customer_id: string | null;
  login_customer_id: string | null;
  account_name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  is_test_account: boolean | null;
  website_id: string | null;
  max_daily_budget: number | null;
  last_error: string | null;
}

export const CONNECTION_COLUMNS =
  'id, workspace_id, status, google_email, customer_id, login_customer_id, account_name, currency_code, time_zone, is_test_account, website_id, max_daily_budget, last_error';

/** Google answered and refused; `network` is the other case, where the outcome is not known. */
export class GoogleAdsError extends Error {
  constructor(message: string, readonly status: number, readonly details: string[] = []) { super(message); }
}

export interface Ads {
  customerId: string;
  search: (query: string, maxRows?: number) => Promise<Array<Record<string, any>>>;
  mutate: (resource: string, body: Record<string, unknown>) => Promise<Record<string, any>>;
  call: (path: string, init?: { method?: string; body?: unknown; loginCustomerId?: string | null }) => Promise<Record<string, any>>;
}

async function apiBase(db: DbClient): Promise<string> {
  const version = (await resolveSecret(db, 'GOOGLE_ADS_API_VERSION')).value || 'v26';
  return `https://googleads.googleapis.com/${version}`;
}

export async function accessTokenFor(db: DbClient, connectionId: string): Promise<string> {
  const { data: refresh, error } = await db.rpc('google_ads_refresh_token', { p_connection_id: connectionId });
  if (error) throw new HttpError(500, `Could not read the Google Ads connection: ${error.message}`);
  if (!refresh) throw new HttpError(409, 'Google Ads is not connected. Connect it under Google Ads → Settings.');
  try {
    return (await refreshGoogleToken(String(refresh))).access_token;
  } catch (e) {
    if ((e as { code?: string }).code === 'invalid_grant') {
      const { error: upErr } = await db.from('google_ads_connections')
        .update({ status: 'needs_reconnect', last_error: 'Google access was revoked or expired.' }).eq('id', connectionId);
      if (upErr) console.error('[google-ads-api] could not mark needs_reconnect', upErr.message);
      throw new HttpError(409, 'Google access was revoked or expired. Reconnect Google Ads under Google Ads → Settings.');
    }
    throw new HttpError(502, `Google did not refresh the access token: ${(e as Error).message}`);
  }
}

function explain(status: number, body: Record<string, any>): GoogleAdsError {
  const err = body?.error ?? {};
  const details: string[] = [];
  for (const d of (err.details ?? []) as Array<Record<string, any>>) {
    for (const e of (d.errors ?? []) as Array<Record<string, any>>) {
      const code = Object.entries(e.errorCode ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ');
      const where = ((e.location?.fieldPathElements ?? []) as Array<{ fieldName?: string; index?: number }>)
        .map((p) => (p.index === undefined ? p.fieldName : `${p.fieldName}[${p.index}]`)).join('.');
      details.push([e.message, code && `(${code})`, where && `at ${where}`].filter(Boolean).join(' '));
    }
  }
  const head = details[0] || err.message || `Google Ads answered ${status}`;
  return new GoogleAdsError(head, status, details);
}

export async function adsClient(db: DbClient, token: string, customerId: string, loginCustomerId: string | null): Promise<Ads> {
  const base = await apiBase(db);
  const devToken = (await resolveSecret(db, 'GOOGLE_ADS_DEVELOPER_TOKEN')).value;

  const call: Ads['call'] = async (path, init = {}) => {
    const login = init.loginCustomerId === undefined ? loginCustomerId : init.loginCustomerId;
    const res = await fetch(`${base}/${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(login ? { 'login-customer-id': login } : {}),
        ...(devToken ? { 'developer-token': devToken } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    let body: Record<string, any> = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { error: { message: text.slice(0, 300) } }; }
    if (!res.ok) throw explain(res.status, body);
    return body;
  };

  return {
    customerId,
    call,
    async search(query, maxRows = 5000) {
      const rows: Array<Record<string, any>> = [];
      let pageToken: string | undefined;
      do {
        const page = await call(`customers/${customerId}/googleAds:search`, { body: { query, ...(pageToken ? { pageToken } : {}) } });
        rows.push(...((page.results ?? []) as Array<Record<string, any>>));
        pageToken = page.nextPageToken || undefined;
      } while (pageToken && rows.length < maxRows);
      return rows.slice(0, maxRows);
    },
    mutate: (resource, body) => call(`customers/${customerId}/${resource}:mutate`, { body }),
  };
}

/** `YYYY-MM-DD` in the ACCOUNT's time zone, which is the calendar Google reports in. */
export function accountDate(timeZone: string | null, daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** The last `days` COMPLETE days, ending yesterday in the account's time zone (today is still partial). */
export const dateClause = (tz: string | null, days: number) =>
  `segments.date BETWEEN '${accountDate(tz, days)}' AND '${accountDate(tz, 1)}'`;

export const gaqlString = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
