/** seo-rank-tracker — daily positions for the keywords a workspace CHOSE. */

import { createClient } from '@supabase/supabase-js';
import { withApiLogging } from '../_shared/api-logger.ts';
import { authenticate, isCronAuthorized, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import { describeUpstreamError } from '../_shared/tool-result-shape.ts';
import { agentReviewLink } from '../_shared/agent-handoff.ts';
import { callDataForSEO, gatedGatewayPost } from '../_shared/tools/dataforseo-dispatch.ts';
import { RANK_SERP_DEPTH, RANK_SERP_POISON_CHECK } from '../_shared/seo/serp-price.ts';
import { resolveOwnGoto } from '../_shared/seo/serp-goto.ts';
import { closeTask, collectQueued, markCollected, openKeywordIds, postQueued, pruneClosedTasks, type Prefetched, type QueueTask } from './queue.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/** Live checks per invocation. A run that would exceed this rotates instead of billing for it. */
const MAX_PER_RUN = 60;

/** Queued checks one scheduled run may post. Posting is one call per hundred, so the bound is spend, not time. */
const QUEUE_MAX_PER_SITE = 1000;
const QUEUE_MAX_PER_RUN = 2000;

/** SERP calls in flight. One keyword takes ~19s and the gateway 504s at 150s, so serial checked ten of 129. */
const CONCURRENCY = 12;

/** A live SERP answers in 7–15 s; one silent for 45 s is hung and would hold a worker until the platform kills the run. */
const SERP_TIMEOUT_MS = 45_000;

/** Stop STARTING keywords at 120 s: the gateway 504s at 150 s and a run that dies there loses its alerts and its report. */
const RUN_DEADLINE_MS = 120_000;

/** A call sent with less than this left is a guaranteed abort that still pays for the upstream task. */
const MIN_CALL_BUDGET_MS = 6_000;

/**
 * "The run ended before this keyword was answered" — NOT a failed check. It must never
 * be written as one: an `error` row is a claim that we asked and were refused, it stamps
 * `last_checked_at`, and the stamp then hides the keyword from the rest of the day's
 * legs. Out of time means record nothing and leave it stale, which is the front of the
 * next leg's queue.
 */
class OutOfTime extends Error {
  constructor() {
    super('run ended before this keyword was checked');
    this.name = 'OutOfTime';
  }
}

/** One row of `seo_keywords_due` — the queue, derived in SQL. */
type DueKeyword = {
  id: string;
  website_id: string;
  workspace_id: string;
  url: string;
  keyword: string;
  country_code: string;
  language_code: string;
  device: string;
  location_code: number | null;
  last_checked_at: string | null;
  /** Last ANSWERED position, or null. A shallow read cannot contradict it. */
  last_position: number | null;
  retry: boolean;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function hostOf(url: string): string {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./i, '').toLowerCase(); }
  catch { return String(url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase(); }
}

/**
 * DataForSEO via MIVAA's dispatcher. Only params the endpoint declares.
 *
 * `acceptPartial`: DataForSEO's 40106 "partial results" returns the result pages it
 * DID fetch. A position found in those pages is real; "not found in a partial set" is
 * unknown. The caller accepts a partial set only on its last attempt, so a full page
 * set is still preferred when a retry can get one.
 */
/**
 * The abort reads back as `Signal timed out.` — a browser's words for our own decision,
 * and the note prints the message as what "the source said". Say what actually happened.
 */
async function fetchSerp(
  budget: number, payload: { params: Record<string, unknown> }, attribution: { user_id: string | null; workspace_id: string },
): Promise<{ ok: boolean; status: number; parsed: any }> {
  try {
    return await gatedGatewayPost(
      'serp_google_organic', '/api/v1/seo-agent/dataforseo/serp_google_organic', payload, attribution,
      { signal: AbortSignal.timeout(budget) },
    );
  } catch (e) {
    if ((e as { name?: string })?.name === 'TimeoutError') {
      throw new Error(`the SERP source did not answer within ${Math.round(budget / 1000)}s`);
    }
    throw e;
  }
}

/** Who the SERP is fetched for. A city `location_code` replaces the country. */
type SerpTarget = Pick<DueKeyword, 'keyword' | 'country_code' | 'language_code' | 'device' | 'location_code' | 'workspace_id'>;

async function serp(
  kw: SerpTarget, userId: string | null,
  acceptPartial = false, depth = RANK_SERP_DEPTH, deadline = Number.POSITIVE_INFINITY,
): Promise<any> {
  // Whichever comes first: a hung call, or the end of the run. Without the second
  // term the timeout is per CALL and the run's own budget means nothing — three deep
  // attempts plus a shallow one is ~3 minutes, twice the gateway's patience.
  const remaining = deadline - Date.now();
  if (remaining < MIN_CALL_BUDGET_MS) throw new OutOfTime();
  const budget = Math.min(SERP_TIMEOUT_MS, remaining);
  // `location_code` only for a city: the client maps `country_code` itself.
  const { ok, status, parsed } = await fetchSerp(budget, {
    params: {
      keyword: kw.keyword, country_code: kw.country_code, language_code: kw.language_code, depth,
      device: kw.device === 'mobile' ? 'mobile' : 'desktop', resolve_poisoned: RANK_SERP_POISON_CHECK,
      ...(kw.location_code ? { location_code: kw.location_code } : {}),
    },
  }, { user_id: userId, workspace_id: kw.workspace_id });
  if (!ok) throw new Error(describeUpstreamError(status, parsed, 200));
  // MIVAA answers HTTP 200 with `success:false` when DataForSEO itself failed —
  // task 40106 "partial results", zero items. That is UNKNOWN, not "not in the top
  // 100": on 2026-09-05 three such calls were stored as unranked with no error and
  // an empty feature list, indistinguishable in the panel from a real miss. A
  // Google results page with no blocks of any kind does not exist either, so an
  // empty item list is the same fact wearing a different envelope.
  if (parsed?.success === false || parsed?.data?.error) {
    const err = String(parsed?.data?.error || 'upstream returned no result');
    const partialItems = Array.isArray(parsed?.data?.items) ? parsed.data.items : [];
    if (acceptPartial && /40106/.test(err) && partialItems.length > 0) {
      // `depth` travels with the result or the row claims the depth it did not read:
      // the caller stores `depth_checked` from it, and the panel prints that number
      // as "not in top N".
      return { ...parsed.data, partial: true, partial_error: err, depth };
    }
    throw new Error(err);
  }
  const data = parsed?.data ?? {};
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('upstream returned an empty SERP');
  }
  return { ...data, depth };
}

/** Three attempts: DataForSEO fails 8–12% of Greek depth-100 tasks on the first try
 *  (40106 partial, 40101 internal SE), transient by their own description, and one
 *  retry still left 5–8% of a sweep unknown (2026-09-05: 15 of 128). */
const SERP_ATTEMPTS = 3;
const SERP_BACKOFF_MS = [1500, 4000];

/** Payment, auth and quota are states of the ACCOUNT, not the request: the backoff buys
 *  nothing and, once funded, turns one charge per keyword into three. */
const TERMINAL_UPSTREAM = /\b(402|401|403)\b|payment required|unauthor|forbidden|quota|credit|insufficient|balance/i;

async function serpWithRetry(kw: SerpTarget, userId: string | null, deadline: number): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < SERP_ATTEMPTS; attempt++) {
    // A retry that cannot finish inside the run is not started. What the caller records
    // then depends on whether we OBSERVED anything: a failure we saw is a real failure
    // and is stored with its message; seeing nothing at all is not a check.
    if (deadline - Date.now() < MIN_CALL_BUDGET_MS) {
      if (last === undefined) throw new OutOfTime();
      break;
    }
    try {
      return await serp(kw, userId, attempt === SERP_ATTEMPTS - 1, 100, deadline);
    } catch (e) {
      last = e;
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[seo-rank-tracker] attempt ${attempt + 1} failed for "${kw.keyword}":`, msg);
      if (TERMINAL_UPSTREAM.test(msg)) {
        console.warn(`[seo-rank-tracker] not retrying "${kw.keyword}" — the account refused, not the request`);
        break;
      }
      if (attempt < SERP_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, SERP_BACKOFF_MS[attempt] ?? 4000));
    }
  }
  throw last ?? new OutOfTime();
}

/** Measured 2026-10-17: the same query seconds apart read #3 and "not in top 100", #6 and #16. */
const DROP_RECHECKS = 2;

/** Re-read a keyword whose reading just left the top 10. Stops at the first re-read back inside it. */
async function recheckDrop(kw: DueKeyword, userId: string | null, deadline: number): Promise<{ rechecked: boolean; best: number | null }> {
  let rechecked = false;
  let best: number | null = null;
  for (let i = 0; i < DROP_RECHECKS; i++) {
    if (deadline - Date.now() < MIN_CALL_BUDGET_MS) break;
    try {
      const r = await serp(kw, userId, false, RANK_SERP_DEPTH, deadline);
      rechecked = true;
      const p = findPosition(r.items || [], hostOf(kw.url)).position;
      if (p != null && (best == null || p < best)) best = p;
      if (best != null && best <= 10) break;
    } catch {
      // A failed re-read confirms nothing; an unconfirmed drop is never announced.
    }
  }
  return { rechecked, best };
}

type SerpLocation = { location_code: number; location_name: string; location_type: string };

/** Location lists change a few times a year; one fetch per country per warm instance. */
const LOCATION_CACHE = new Map<string, { at: number; locations: SerpLocation[] }>();
const LOCATION_TTL_MS = 12 * 3600_000;
/** Postal codes run to thousands per country and nobody targets a rank check at one. */
const LOCATION_TYPES_SKIPPED = new Set(['Postal Code', 'Country']);

async function listLocations(country: string): Promise<{ ok: true; locations: SerpLocation[] } | { ok: false; error: string }> {
  const hit = LOCATION_CACHE.get(country);
  if (hit && Date.now() - hit.at < LOCATION_TTL_MS) return { ok: true, locations: hit.locations };
  // No payer on the attribution: the endpoint is free upstream, so nothing is debited.
  const r = await callDataForSEO('serp_google_locations', { country_code: country });
  if (!r.ok) return { ok: false, error: r.error || 'the location list could not be fetched' };
  const locations = ((r.data?.items ?? []) as Record<string, unknown>[])
    .map((it) => ({
      location_code: Number(it?.location_code),
      location_name: String(it?.location_name ?? ''),
      location_type: String(it?.location_type ?? ''),
    }))
    .filter((l) => Number.isInteger(l.location_code) && l.location_code > 0 && l.location_name
      && !LOCATION_TYPES_SKIPPED.has(l.location_type))
    .sort((a, b) => a.location_name.localeCompare(b.location_name));
  if (locations.length === 0) return { ok: false, error: 'the location source answered with no locations' };
  LOCATION_CACHE.set(country, { at: Date.now(), locations });
  return { ok: true, locations };
}

/** Find our best organic position on one SERP. */
function findPosition(items: any[], host: string): { position: number | null; url: string | null; goto: string | null } {
  let best: { position: number; url: string | null; goto: string | null } | null = null;
  for (const it of items) {
    if (it?.type !== 'organic') continue;
    const d = String(it.domain || '').replace(/^www\./i, '').toLowerCase();
    if (!d || (d !== host && !d.endsWith(`.${host}`))) continue;
    const rank = Number(it.rank_group);
    if (!Number.isFinite(rank) || rank < 1) continue;
    if (!best || rank < best.position) best = { position: rank, url: it.url ?? null, goto: it.goto_url ?? null };
  }
  return best ?? { position: null, url: null, goto: null };
}

function isOurHost(value: unknown, host: string): boolean {
  if (typeof value !== 'string' || !value) return false;
  let d = value;
  if (/^https?:\/\//i.test(d)) { try { d = new URL(d).hostname; } catch { return false; } }
  d = d.replace(/^www\./i, '').toLowerCase();
  return d === host || d.endsWith(`.${host}`);
}

/** Does any `domain`/`url` anywhere inside this SERP block name us? Bounded walk. */
function blockNamesUs(node: unknown, host: string, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 5) return false;
  if (Array.isArray(node)) return node.some((n) => blockNamesUs(n, host, depth + 1));
  const o = node as Record<string, unknown>;
  if (isOurHost(o.domain, host) || isOurHost(o.url, host) || isOurHost(o.source_url, host)) return true;
  return Object.values(o).some((v) => v && typeof v === 'object' && blockNamesUs(v, host, depth + 1));
}

/** The SERP blocks worth knowing we hold, in the order they matter. */
const OWNABLE_FEATURES = [
  'featured_snippet', 'ai_overview', 'people_also_ask', 'local_pack', 'knowledge_graph',
  'images', 'video', 'top_stories', 'shopping', 'popular_products',
];

/**
 * Which non-organic blocks on the page cite or show us. A position of 4 under an AI
 * Overview that cites us is a different day from a position of 4 under one that cites
 * three rivals, and `serp_features` alone (which blocks EXIST) cannot tell them apart.
 */
function ownedFeatures(items: any[], host: string): string[] {
  const owned = new Set<string>();
  for (const it of items) {
    const type = String(it?.type || '');
    if (!OWNABLE_FEATURES.includes(type)) continue;
    if (blockNamesUs(it, host)) owned.add(type);
  }
  return OWNABLE_FEATURES.filter((f) => owned.has(f));
}

/** Check the keywords handed to us and store today's positions. */
async function trackKeywords(
  supabase: any,
  keywords: DueKeyword[],
  userId: string | null,
  deadline: number,
  prefetched?: Map<string, Prefetched>,
): Promise<{
  checked: number; ranking: number; failed: number; writeFailed: number; advanceFailed: number; notReached: number;
  doneIdsBySite: Map<string, string[]>;
}> {
  const today = new Date().toISOString().slice(0, 10);
  const hosts = new Map<string, string>();
  const hostFor = (url: string): string => {
    let h = hosts.get(url);
    if (!h) { h = hostOf(url); hosts.set(url, h); }
    return h;
  };

  let checked = 0, ranking = 0, failed = 0, writeFailed = 0, advanceFailed = 0, outOfTime = 0;
  const doneIdsBySite = new Map<string, string[]>();

  /**
   * One answered SERP → one row. `depth` comes off the result, never assumed.
   *
   * THROWS when the read was too shallow to contradict what we already know: a keyword
   * last answered at #60, read only to depth 50 because the deep pages failed, is not
   * "not ranking" — it is unknown, and storing the shallow miss as a fact is the same
   * defect as storing a failed check as unranked. Finding us is never ambiguous, and a
   * keyword with no answered position yet has nothing to contradict.
   */
  const rowFrom = (kw: DueKeyword, r: any, items: any[], day: string): Record<string, unknown> => {
    const host = hostFor(kw.url);
    const { position, url } = findPosition(items, host);
    const depth = Number(r.depth) || RANK_SERP_DEPTH;
    if (position == null && kw.last_position != null && kw.last_position > depth) {
      throw new Error(`read to depth ${depth} only; last answered at #${kw.last_position}, deeper pages unavailable`);
    }
    // Every distinct block type on the page, so "we lost the featured snippet"
    // is answerable later without re-fetching.
    const features = [...new Set(items.map((i: any) => i?.type).filter(Boolean))] as string[];
    return {
      tracked_keyword_id: kw.id, website_id: kw.website_id, workspace_id: kw.workspace_id,
      captured_at: day,
      position, found: position != null, url,
      serp_features: features, owned_features: ownedFeatures(items, host), error: null,
      depth_checked: depth, rechecked: false, recheck_best_position: null,
    };
  };

  const checkOne = async (kw: DueKeyword): Promise<void> => {
    let row: Record<string, unknown>;
    let triedShallow = false;
    let ourGoto: string | null = null;
    // A queued SERP belongs to the day it was fetched, which is not always the day it is stored.
    const pre = prefetched?.get(kw.id);
    const day = pre?.capturedAt ?? today;
    try {
      let r = pre ? pre.result : await serpWithRetry(kw, userId, deadline);
      let items: any[] = r.items || [];
      // A partial page set that does not contain us says nothing about the pages that
      // did not load. Before giving up as unknown, read the top 50 — half the pages,
      // which DataForSEO fetches reliably where the deep Greek pages fail — and record
      // the depth so the panel says "not in top 50", not "not in top 100".
      if (r.partial && findPosition(items, hostFor(kw.url)).position == null) {
        triedShallow = true;
        // With no time for the shallow read, a partial set we are not in stays UNKNOWN.
        // Falling through would store "not in top 100" off pages that never loaded.
        if (deadline - Date.now() < MIN_CALL_BUDGET_MS) {
          throw new Error(String(r.partial_error || 'partial results'));
        }
        try {
          r = await serp(kw, userId, false, 50, deadline);
          items = r.items || [];
        } catch (fallbackErr) {
          throw new Error(String(r.partial_error || (fallbackErr instanceof Error ? fallbackErr.message : 'partial results')));
        }
      }
      row = rowFrom(kw, r, items, day);
      ourGoto = findPosition(items, hostFor(kw.url)).goto;
    } catch (e) {
      // The last thing to try before recording UNKNOWN: one read of the top 50. What
      // DataForSEO fails on is the DEEP pages — 40106 says exactly that, and the 40101s
      // land on the same Greek depth-100 tasks — so the shallower ask often answers
      // where three deep ones did not. "Not in the top 50" is a real answer and the row
      // carries the depth that produced it; unknown is not an answer at all.
      // Nothing was observed — the run simply ended.
      if (e instanceof OutOfTime) { outOfTime++; return; }
      try {
        if (triedShallow) throw e;
        const r = await serp(kw, userId, false, 50, deadline);
        row = rowFrom(kw, r, r.items || [], day);
        ourGoto = findPosition(r.items || [], hostFor(kw.url)).goto;
      } catch {
        // UNKNOWN, not unranked. `found:false` with an error set is a different fact
        // from `found:false` with none, and the report separates them. The feature
        // arrays are cleared explicitly: this upsert can land on a row an earlier run
        // wrote TODAY, and inheriting that read's badges would put a featured snippet
        // next to a position we are saying we could not read.
        row = {
          tracked_keyword_id: kw.id, website_id: kw.website_id, workspace_id: kw.workspace_id,
          captured_at: day, position: null, found: false, url: null,
          serp_features: [], owned_features: [],
          error: String(e instanceof Error ? e.message : e).slice(0, 300),
          rechecked: false, recheck_best_position: null,
        };
      }
    }
    const pos = row.position as number | null;
    if (pos != null && row.url == null && ourGoto) {
      row = { ...row, url: await resolveOwnGoto(ourGoto, hostFor(kw.url)) };
    }
    if (row.error == null && kw.last_position != null && kw.last_position <= 10 && (pos == null || pos > 10)) {
      const rc = await recheckDrop(kw, userId, deadline);
      row = { ...row, rechecked: rc.rechecked, recheck_best_position: rc.best };
    }
    const { error: upErr } = await supabase
      .from('seo_keyword_positions')
      .upsert(row, { onConflict: 'tracked_keyword_id,captured_at' });
    if (upErr) {
      // No row was written, so there is nothing to report and nothing to stamp: a
      // stamp here would hide the keyword from `p_only_stale` for the rest of the day
      // with neither a position nor an error to show for the call we paid for. COUNTED,
      // because silently re-buying the same 60 SERP calls on every leg forever while
      // the run reports `ok` is the platform's own silent-zero shape.
      writeFailed++;
      console.error('[seo-rank-tracker] position write failed:', upErr.message);
      return;
    }
    // Counted off the row that was actually STORED, never off the attempt: a run that
    // reports work it did not persist is the same lie in miniature as a figure with no
    // capture behind it.
    checked++;
    if (row.error != null) failed++;
    else if (row.position != null) ranking++;
    const bucket = doneIdsBySite.get(kw.website_id);
    if (bucket) bucket.push(kw.id);
    else doneIdsBySite.set(kw.website_id, [kw.id]);
    // Stamped even when the check FAILED, or a keyword whose SERP call errors would
    // stay first in the rotation forever and starve every keyword behind it. Being
    // taken first on the next DAY's first leg is `seo_keywords_due`'s job, and it
    // reads the error row this just wrote.
    const stamp = supabase.from('seo_tracked_keywords')
      .update({ last_checked_at: pre?.checkedAt ?? new Date().toISOString() }).eq('id', kw.id);
    // A queued result never moves the stamp backwards past a check made since it was posted.
    const { error: stampErr } = await (pre ? stamp.or(`last_checked_at.is.null,last_checked_at.lt."${pre.checkedAt}"`) : stamp);
    if (stampErr) {
      advanceFailed++;
      console.error('[seo-rank-tracker] last_checked_at write failed — this keyword stays due:', stampErr.message);
    }
  };

  // A pool, not batches: a slow SERP holds up one slot, not the eleven beside it.
  // Each worker pulls the next keyword off the shared queue until it is empty or the
  // run is out of time.
  const queue: DueKeyword[] = [...keywords];
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let kw = queue.shift(); kw; kw = queue.shift()) {
      if (Date.now() > deadline) break;
      await checkOne(kw);
    }
  }));

  return { checked, ranking, failed, writeFailed, advanceFailed, notReached: queue.length + outOfTime, doneIdsBySite };
}

/**
 * Tell somebody when a keyword falls out of the top 10 — the move that actually
 * costs traffic. Deliberately NOT every position change: a tracker that alerts on
 * noise gets muted, and then it cannot alert on anything.
 */
async function alertOnDrops(
  supabase: any,
  website: { id: string; workspace_id: string; url: string },
  today: string,
  checkedInThisRun: string[],
): Promise<void> {
  try {
    const { data: all } = await supabase.rpc('seo_keywords_dropped_out_of_top10' as any, {
      p_website_id: website.id, p_captured_at: today,
    });
    // The sweep runs in several legs and every leg sees the SAME day's captures, so an
    // unfiltered alert would re-announce leg one's drops at every later leg. A keyword
    // can only have dropped in the run that actually re-checked it — matched by ID,
    // because one site may legitimately track the same text twice (another country or
    // device) and only one of the two may have been re-checked.
    const inThisRun = new Set(checkedInThisRun);
    const dropped = ((all as any[] | null) || []).filter((d: any) => inThisRun.has(d.tracked_keyword_id));
    if (!dropped.length) return;
    const pathOf = (u: string | null): string => { try { return u ? new URL(u).pathname : ''; } catch { return ''; } };
    const lines = dropped.slice(0, 5).map((d: any) => {
      const now = d.current_position == null ? 'not in the top 100' : `#${d.current_position}`;
      const page = pathOf(d.previous_url);
      return `${d.keyword} #${d.previous_position} → ${now}${page ? ` (${page})` : ''}`;
    });
    const more = dropped.length > 5 ? ` and ${dropped.length - 5} more` : '';
    const host = hostOf(website.url);
    const prompt = `Review what happened to ${host}'s Google rankings. On ${today} the rank tracker confirmed `
      + `${dropped.length} keyword${dropped.length === 1 ? '' : 's'} left the top 10: ${lines.join('; ')}${more}. `
      + `Read their day-by-day history and Search Console with seo_my_rankings (website_id ${website.id}, keywords: `
      + `${JSON.stringify(dropped.slice(0, 5).map((d: any) => d.keyword))}). For each one say whether the drop is real or day-to-day `
      + `volatility, which page was ranking, and what to do about it.`;
    // The existing `seo.ranking_movement` trigger, never a second one: a new trigger matches zero flows.
    await emitFlowEventToWorkspaceRoles(
      website.workspace_id, ['owner', 'admin'], 'seo.ranking_movement', (uid) => ({
        user_id: uid, workspace_id: website.workspace_id,
        title: `${dropped.length} keyword${dropped.length === 1 ? '' : 's'} left the top 10`,
        body: `${host}: ${lines.join('; ')}${more}.`,
        action_url: agentReviewLink('marketing', prompt),
        type: 'warning',
        website_id: website.id,
      }),
    );
  } catch (e) {
    console.warn('[seo-rank-tracker] drop alert failed:', e instanceof Error ? e.message : e);
  }
}

Deno.serve(withApiLogging('seo-rank-tracker', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  await bootstrapForFunction();
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const action = String(body?.action || '');
  const today = new Date().toISOString().slice(0, 10);

  // ── One leg of the daily sweep ──
  if (action === 'cron-run') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const deadline = Date.now() + RUN_DEADLINE_MS;
    const sites = new Map<string, { id: string; workspace_id: string; url: string }>();
    const r = { checked: 0, ranking: 0, failed: 0, writeFailed: 0, advanceFailed: 0, notReached: 0 };
    const doneByDay = new Map<string, Map<string, string[]>>();
    const run = async (batch: DueKeyword[], payer: string | null, pre?: Map<string, Prefetched>): Promise<Set<string>> => {
      const part = await trackKeywords(supabase, batch, payer, deadline, pre);
      r.checked += part.checked; r.ranking += part.ranking; r.failed += part.failed;
      r.writeFailed += part.writeFailed; r.advanceFailed += part.advanceFailed; r.notReached += part.notReached;
      const done = new Set<string>();
      for (const [site, ids] of part.doneIdsBySite) {
        for (const id of ids) {
          done.add(id);
          const day = pre?.get(id)?.capturedAt ?? today;
          const bySite = doneByDay.get(day) ?? new Map<string, string[]>();
          doneByDay.set(day, bySite);
          bySite.set(site, [...(bySite.get(site) ?? []), id]);
        }
      }
      return done;
    };

    // ── Collect what earlier runs queued. A task with no answer is replaced by a live check. ──
    const q = await collectQueued(supabase, deadline);
    if (q.error) console.error('[seo-rank-tracker] queued checks could not be read:', q.error);
    const touched = new Map<string, QueueTask>([...q.fallback, ...q.taskOf]);
    const liveChecked = new Set<string>();
    let collected = 0;
    if (touched.size > 0) {
      const siteIds = [...new Set([...touched.values()].map((t) => t.website_id))];
      const { data: siteRows, error: sitesErr } = await supabase.from('user_websites').select('id, workspace_id, url').in('id', siteIds);
      if (sitesErr) return json({ error: sitesErr.message }, 500);
      for (const s of (siteRows ?? []) as { id: string; workspace_id: string; url: string }[]) sites.set(s.id, s);
      const known = new Map<string, DueKeyword>();
      for (const siteId of siteIds) {
        const { data: kws, error: kwErr } = await supabase.rpc('seo_keywords_due', { p_website_id: siteId, p_limit: 100000, p_only_stale: false });
        if (kwErr) return json({ error: kwErr.message }, 500);
        for (const k of (kws as DueKeyword[] | null) || []) known.set(k.id, k);
      }
      const byPayer = new Map<string | null, DueKeyword[]>();
      for (const [kwId, task] of touched) {
        const kw = known.get(kwId);
        if (!kw) {
          if (q.taskOf.has(kwId)) await closeTask(supabase, task, 'expired', 'the keyword is no longer tracked');
          continue;
        }
        byPayer.set(task.payer_user_id, [...(byPayer.get(task.payer_user_id) ?? []), kw]);
      }
      for (const [payer, batch] of byPayer) {
        const done = await run(batch, payer, q.prefetched);
        for (const kw of batch) {
          const task = q.taskOf.get(kw.id);
          if (!task) liveChecked.add(kw.id);
          else if (done.has(kw.id)) {
            await markCollected(supabase, task, q.finalCost.get(task.id) ?? null);
            collected++;
          }
        }
      }
    }

    // ── Queue what is due. Only sites whose owner scheduled rank tracking, billed to whoever turned it on. ──
    const { data: dueSites, error: siteErr } = await supabase.rpc('website_collectors_due', { p_collector: 'rank_tracking', p_limit: 500 });
    if (siteErr) return json({ error: siteErr.message }, 500);
    const payerOf = new Map<string, string | null>();
    const rows: DueKeyword[] = [];
    for (const site of (dueSites ?? []) as { website_id: string; workspace_id: string; url: string; payer_user_id: string | null }[]) {
      if (rows.length >= QUEUE_MAX_PER_RUN) break;
      const { data: kws, error: dueErr } = await supabase.rpc('seo_keywords_due', {
        p_website_id: site.website_id, p_limit: Math.min(QUEUE_MAX_PER_SITE, QUEUE_MAX_PER_RUN - rows.length), p_only_stale: true,
      });
      if (dueErr) return json({ error: dueErr.message }, 500);
      sites.set(site.website_id, { id: site.website_id, workspace_id: site.workspace_id, url: site.url });
      payerOf.set(site.website_id, site.payer_user_id);
      rows.push(...((kws as DueKeyword[] | null) || []));
    }
    let open: Set<string>;
    try {
      open = await openKeywordIds(supabase, [...payerOf.keys()]);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'queued checks could not be read' }, 500);
    }
    const groups = new Map<string, { payer: string | null; batch: DueKeyword[] }>();
    for (const k of rows) {
      if (open.has(k.id) || liveChecked.has(k.id)) continue;
      const payer = payerOf.get(k.website_id) ?? null;
      const key = `${payer ?? ''}|${k.workspace_id}`;
      const group = groups.get(key) ?? { payer, batch: [] };
      group.batch.push(k);
      groups.set(key, group);
    }
    let posted = 0, skipped = 0, liveBudget = MAX_PER_RUN;
    for (const { payer, batch } of groups.values()) {
      const p = await postQueued(supabase, batch, payer);
      posted += p.posted; skipped += p.skipped;
      const refused = batch.filter((k) => p.live.has(k.id));
      const live = refused.slice(0, liveBudget);
      liveBudget -= live.length;
      r.notReached += refused.length - live.length;
      if (live.length > 0) await run(live, payer);
    }

    // A site is done for this cadence once every keyword was answered today, by the queue or live.
    for (const siteId of sites.keys()) {
      const { data: complete } = await supabase.rpc('website_rank_run_complete', { p_website_id: siteId });
      if (complete === true) {
        const { error: markErr } = await supabase.rpc('mark_collector_run', { p_website_id: siteId, p_collector: 'rank_tracking' });
        if (markErr) console.error('[seo-rank-tracker] could not record the run:', markErr.message);
      }
    }
    // Work was bought and none of it was stored: a 200 would let every later run re-buy it with nothing raised.
    if (r.writeFailed > 0 && r.checked === 0) {
      return json({ ok: false, error: 'every position write failed', write_failed: r.writeFailed, due: rows.length }, 500);
    }
    for (const [day, bySite] of doneByDay) {
      for (const [websiteId, ids] of bySite) {
        const site = sites.get(websiteId);
        if (site && ids.length > 0) await alertOnDrops(supabase, site, day, ids);
      }
    }
    // 730 days of history is the RPC's ceiling; keep a little past it and no more.
    const { error: pruneErr } = await supabase.from('seo_keyword_positions')
      .delete().lt('captured_at', new Date(Date.now() - 760 * 86400000).toISOString().slice(0, 10));
    if (pruneErr) console.error('[seo-rank-tracker] retention sweep failed:', pruneErr.message);
    const taskPruneErr = await pruneClosedTasks(supabase);
    if (taskPruneErr) console.error('[seo-rank-tracker] queued-check cleanup failed:', taskPruneErr);
    return json({
      ok: true, due: rows.length, posted, collected, waiting: q.waiting, answered_live: q.fallback.size, skipped,
      checked: r.checked, failed: r.failed, write_failed: r.writeFailed,
      advance_failed: r.advanceFailed, not_reached: r.notReached, retention_error: pruneErr?.message ?? taskPruneErr,
    });
  }

  // ── User: check one website now ──
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const websiteId = String(body?.website_id || '');
  if (!websiteId) return json({ error: 'website_id required' }, 400);

  const { data: website } = await supabase
    .from('user_websites').select('id, workspace_id, url').eq('id', websiteId).maybeSingle();
  if (!website) return json({ error: 'Website not found' }, 404);
  if (!(await userHasWorkspaceCapability(supabase, auth.userId, website.workspace_id, 'marketing.seo'))) {
    return json({ error: 'Website not found' }, 404); // 404 not 403 — no id enumeration
  }
  // Paid module — refuse BEFORE spending a SERP call per keyword (invariant 10).
  const ent = await assertEntitled(supabase, website.workspace_id, 'seo-toolkit');
  if (!ent.ok) return ent.response;

  if (action === 'locations') {
    const country = String(body?.country_code || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return json({ error: 'country_code must be a two-letter ISO code' }, 400);
    const r = await listLocations(country);
    if (!r.ok) return json({ ok: false, error: r.error }, 502);
    return json({ ok: true, country_code: country, locations: r.locations });
  }

  // `p_only_stale: false` — a person pressing Check now gets work done whatever the
  // sweep already covered today. The order is the same, so the keywords they have been
  // waiting on are still the ones that go first.
  const tag = typeof body?.tag === 'string' && body.tag.trim() ? body.tag.trim().slice(0, 60) : null;
  const { data: due, error: dueErr } = await supabase.rpc('seo_keywords_due', {
    p_website_id: website.id, p_limit: tag ? 1000 : MAX_PER_RUN, p_only_stale: false,
  });
  if (dueErr) return json({ error: dueErr.message }, 500);
  let batch = (due as DueKeyword[] | null) || [];
  if (tag) {
    const { data: tagged, error: tagErr } = await supabase.from('seo_tracked_keywords').select('id')
      .eq('website_id', website.id).eq('is_active', true).contains('tags', [tag]);
    if (tagErr) return json({ error: tagErr.message }, 500);
    const ids = new Set(((tagged ?? []) as { id: string }[]).map((t) => t.id));
    batch = batch.filter((k) => ids.has(k.id)).slice(0, MAX_PER_RUN);
  }

  const r = await trackKeywords(supabase, batch, auth.userId, Date.now() + RUN_DEADLINE_MS);
  const doneIds = r.doneIdsBySite.get(website.id) ?? [];
  if (doneIds.length > 0) await alertOnDrops(supabase, website, today, doneIds);
  return json({
    ok: true, checked: r.checked, ranking: r.ranking, failed: r.failed,
    write_failed: r.writeFailed, advance_failed: r.advanceFailed, not_reached: r.notReached,
  });
}));
