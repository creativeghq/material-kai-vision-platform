/** IndexNow: tell Bing, Yandex, Seznam, Naver and Yep a page is new or changed, from a key the site itself serves. */

import type { DbClient } from '../supabase-client.ts';
import { guardedFetch, SSRFError } from '../ssrf-guard.ts';

const ENDPOINT = 'https://api.indexnow.org/indexnow';
const MAX_URLS = 1000;
const KEY_FILE_MAX_BYTES = 1024;

export type IndexNowTrigger = 'publish' | 'manual' | 'agent';

export interface IndexNowSite { id: string; workspace_id: string; url: string; indexnow_key: string | null; indexnow_verified_at: string | null }

export interface IndexNowResult {
  outcome: 'accepted' | 'rejected' | 'failed' | 'not_sent';
  submitted: string[];
  skipped: { url: string; why: string }[];
  http_status?: number;
  error?: string;
}

export const siteHostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

export function newIndexNowKey(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

export function keyFileUrl(site: { url: string }, key: string): string {
  return `${new URL(site.url).origin}/${key}.txt`;
}

export function urlsForSite(siteUrl: string, urls: unknown[]): { ok: string[]; skipped: { url: string; why: string }[] } {
  const host = siteHostOf(siteUrl)?.replace(/^www\./, '');
  const ok = new Set<string>();
  const skipped: { url: string; why: string }[] = [];
  for (const raw of urls) {
    const u = String(raw ?? '').trim();
    let parsed: URL;
    try {
      parsed = new URL(u);
    } catch {
      skipped.push({ url: u, why: 'not a URL' });
      continue;
    }
    if (parsed.protocol !== 'https:') skipped.push({ url: u, why: 'not https' });
    else if (parsed.hostname.toLowerCase().replace(/^www\./, '') !== host) skipped.push({ url: u, why: 'another site' });
    else ok.add(parsed.toString());
  }
  const list = [...ok];
  for (const u of list.slice(MAX_URLS)) skipped.push({ url: u, why: `over ${MAX_URLS} in one ping` });
  return { ok: list.slice(0, MAX_URLS), skipped };
}

/** The key file as the site serves it, compared byte for byte with the key; no redirect is followed. */
export async function readKeyFile(site: { url: string }, key: string): Promise<{ ok: boolean; reason?: string }> {
  try {
    const res = await guardedFetch(keyFileUrl(site, key), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false, reason: `the key file answered HTTP ${res.status}` };
    }
    const text = (await res.text()).slice(0, KEY_FILE_MAX_BYTES).trim();
    return text === key ? { ok: true } : { ok: false, reason: 'the file is there but does not contain the key' };
  } catch (e) {
    return { ok: false, reason: e instanceof SSRFError ? `the key file cannot be read: ${e.message}` : `the key file cannot be read: ${(e as Error).message}` };
  }
}

export async function submitIndexNow(
  supabase: DbClient,
  site: IndexNowSite,
  urls: unknown[],
  opts: { trigger: IndexNowTrigger; userId: string | null },
): Promise<IndexNowResult> {
  const { ok, skipped } = urlsForSite(site.url, urls);
  if (!ok.length) return { outcome: 'not_sent', submitted: [], skipped, error: 'no URL of this site to submit' };
  if (!site.indexnow_key || !site.indexnow_verified_at) {
    return { outcome: 'not_sent', submitted: [], skipped, error: 'IndexNow is not verified for this site: serve the key file and verify it first' };
  }
  const host = siteHostOf(site.url)!;
  let outcome: IndexNowResult['outcome'];
  let status: number | undefined;
  let error: string | undefined;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key: site.indexnow_key, keyLocation: keyFileUrl(site, site.indexnow_key), urlList: ok }),
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    const text = (await res.text().catch(() => '')).slice(0, 300);
    outcome = res.status === 200 || res.status === 202 ? 'accepted' : 'rejected';
    if (outcome === 'rejected') error = INDEXNOW_STATUS[res.status] ?? `HTTP ${res.status}${text ? `: ${text}` : ''}`;
  } catch (e) {
    outcome = 'failed';
    error = (e as Error).message.slice(0, 300);
  }
  const { error: logErr } = await supabase.from('seo_indexnow_submissions').insert({
    website_id: site.id, workspace_id: site.workspace_id, urls: ok, trigger: opts.trigger,
    outcome, http_status: status ?? null, error: error ?? null, submitted_by: opts.userId,
  });
  if (logErr) console.error('[indexnow] could not record the submission:', logErr.message);
  // A key the endpoint refuses means the file moved or changed: stop pinging until it is verified again.
  if (status === 403) {
    await supabase.from('user_websites').update({ indexnow_verified_at: null }).eq('id', site.id);
  }
  return { outcome, submitted: ok, skipped, ...(status ? { http_status: status } : {}), ...(error ? { error } : {}) };
}

const INDEXNOW_STATUS: Record<number, string> = {
  400: 'the request was malformed',
  403: 'the key file was not found or does not match the key (verify again)',
  422: 'a URL does not belong to this host, or the key does not match the protocol',
  429: 'too many requests: IndexNow is rate-limiting this site',
};
