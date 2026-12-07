/** Rank checks through DataForSEO's Standard queue: posted by one run, collected by a later one (#603). */

import { callDataForSEO, gatedGatewayPost, SpendRefused } from '../_shared/tools/dataforseo-dispatch.ts';
import { creditsForProviderUsd } from '../_shared/tools/dataforseo-spend-gate.ts';
import { refundCredits } from '../_shared/credit-reserve.ts';
import { RANK_SERP_DEPTH, RANK_SERP_POISON_CHECK } from '../_shared/seo/serp-price.ts';

// deno-lint-ignore no-explicit-any
type Sb = any;

const TABLE = 'seo_rank_serp_tasks';
const OPEN = ['posting', 'posted'];
const POST_BATCH = 100;
const POST_TIMEOUT_MS = 60_000;
const COLLECT_LIMIT = 500;
const COLLECT_CONCURRENCY = 8;
const COLLECT_RESERVE_MS = 20_000;
const BILLING_OP = 'dataforseo_serp_google_organic_task_post';

/** A queued check answers in about four minutes; one still open at the next run is answered live instead. */
export const QUEUE_EXPIRE_MS = 90 * 60_000;
/** `tasks_ready` lists a task once; after that a result is only reachable by asking for it. */
const DIRECT_GET_AFTER_MS = 30 * 60_000;

export type QueueKeyword = {
  id: string; website_id: string; workspace_id: string; keyword: string;
  country_code: string; language_code: string; device: string; location_code: number | null;
};

export type Prefetched = { result: { items: unknown[]; depth: number }; capturedAt: string; checkedAt: string };

export type QueueTask = {
  id: string; tracked_keyword_id: string; website_id: string; workspace_id: string;
  dfs_task_id: string | null; depth: number; payer_user_id: string | null; status: string;
  credits_charged: number | null; posted_at: string;
};

const TASK_COLUMNS = 'id, tracked_keyword_id, website_id, workspace_id, dfs_task_id, depth, payer_user_id, status, credits_charged, posted_at';

/** Close an open task that produced no position, and give its charge back. False when it was already closed. */
export async function closeTask(supabase: Sb, task: QueueTask, status: 'failed' | 'expired', reason: string): Promise<boolean> {
  const { data, error } = await supabase.from(TABLE)
    .update({ status, last_error: reason.slice(0, 300), collected_at: new Date().toISOString() })
    .eq('id', task.id).in('status', OPEN).select('id');
  if (error) {
    console.error('[seo-rank-tracker] could not close a queued check:', error.message);
    return false;
  }
  if (!data?.length) return false;
  const charged = Number(task.credits_charged);
  if (task.payer_user_id && charged > 0) {
    await refundCredits(supabase, task.payer_user_id, task.workspace_id, charged, BILLING_OP, { task: task.dfs_task_id, reason: status });
  }
  return true;
}

/** Mark a task stored, and refund the part of its posted price DataForSEO did not finally charge. */
export async function markCollected(supabase: Sb, task: QueueTask, finalCostUsd: number | null): Promise<void> {
  const known = typeof finalCostUsd === 'number' && Number.isFinite(finalCostUsd) && finalCostUsd >= 0;
  const { data, error } = await supabase.from(TABLE)
    .update({ status: 'collected', collected_at: new Date().toISOString(), ...(known ? { cost_usd: finalCostUsd } : {}) })
    .eq('id', task.id).in('status', OPEN).select('id');
  if (error) {
    console.error('[seo-rank-tracker] could not mark a queued check collected:', error.message);
    return;
  }
  const charged = Number(task.credits_charged);
  if (!data?.length || !known || !task.payer_user_id || !(charged > 0)) return;
  const finalCredits = await creditsForProviderUsd(supabase, finalCostUsd as number, 'up');
  if (finalCredits == null) return;
  const surplus = Math.round((charged - finalCredits) * 100) / 100;
  if (surplus > 0) {
    await refundCredits(supabase, task.payer_user_id, task.workspace_id, surplus, BILLING_OP, { task: task.dfs_task_id, settle: true, cost_usd: finalCostUsd });
  }
}

/**
 * Queue one payer's keywords, all in ONE workspace. `live` are the keywords the queue did not
 * take and a live check must answer; `skipped` could not be claimed or confirmed and stay due.
 */
export async function postQueued(
  supabase: Sb, keywords: QueueKeyword[], payer: string | null,
): Promise<{ posted: number; live: Set<string>; skipped: number }> {
  const live = new Set<string>();
  let posted = 0, skipped = 0;
  const creditsByCost = new Map<number, number | null>();
  for (let i = 0; i < keywords.length; i += POST_BATCH) {
    const chunk = keywords.slice(i, i + POST_BATCH);
    // The claim is written BEFORE the post, so a task that was created and never recorded can still be adopted by its tag.
    const { data: claims, error: claimErr } = await supabase.from(TABLE).insert(chunk.map((k) => ({
      tracked_keyword_id: k.id, website_id: k.website_id, workspace_id: k.workspace_id,
      payer_user_id: payer, depth: RANK_SERP_DEPTH, status: 'posting',
    }))).select('id, tracked_keyword_id');
    if (claimErr || !claims?.length) {
      skipped += chunk.length;
      console.error('[seo-rank-tracker] could not claim queued checks:', claimErr?.message ?? 'no rows returned');
      continue;
    }
    const claimOf = new Map<string, string>((claims as { id: string; tracked_keyword_id: string }[]).map((c) => [c.tracked_keyword_id, c.id]));
    const release = async (ids: string[]): Promise<void> => {
      if (ids.length === 0) return;
      const { error } = await supabase.from(TABLE).delete().in('id', ids).eq('status', 'posting');
      if (error) console.error('[seo-rank-tracker] could not release queue claims:', error.message);
    };
    const toLive = async (ks: QueueKeyword[]): Promise<void> => {
      await release(ks.map((k) => claimOf.get(k.id)).filter((id): id is string => !!id));
      for (const k of ks) live.add(k.id);
    };

    let reply: { ok: boolean; status: number; parsed: any };
    try {
      reply = await gatedGatewayPost(
        'serp_google_organic_task_post', '/api/v1/seo-agent/dataforseo/serp_google_organic_task_post',
        {
          params: {
            tasks: chunk.map((k) => ({
              tag: claimOf.get(k.id), keyword: k.keyword, country_code: k.country_code, language_code: k.language_code,
              device: k.device === 'mobile' ? 'mobile' : 'desktop',
              ...(k.location_code ? { location_code: k.location_code } : {}),
            })),
            depth: RANK_SERP_DEPTH, resolve_poisoned: RANK_SERP_POISON_CHECK,
          },
        },
        { user_id: payer, workspace_id: chunk[0].workspace_id },
        { signal: AbortSignal.timeout(POST_TIMEOUT_MS) },
      );
    } catch (e) {
      if (e instanceof SpendRefused) await toLive(chunk);
      else {
        skipped += chunk.length;
        console.warn('[seo-rank-tracker] the queue post did not answer; claims kept:', e instanceof Error ? e.message : e);
      }
      continue;
    }
    const rows: any[] = Array.isArray(reply.parsed?.data?.items) ? reply.parsed.data.items : [];
    if (reply.status >= 500) {
      skipped += chunk.length;
      console.warn(`[seo-rank-tracker] the queue post answered ${reply.status}; claims kept`);
      continue;
    }
    if (!reply.ok || rows.length === 0) {
      console.warn('[seo-rank-tracker] the queue refused the batch:', String(reply.parsed?.data?.error ?? reply.status));
      await toLive(chunk);
      continue;
    }
    const byTag = new Map<string, any>(rows.map((r) => [String(r?.tag ?? ''), r]));
    const refused: QueueKeyword[] = [];
    await Promise.all(chunk.map(async (k) => {
      const claim = claimOf.get(k.id);
      const r = claim ? byTag.get(claim) : null;
      if (!claim || !r?.created || !r.id) { refused.push(k); return; }
      const cost = Number(r.cost_usd) || 0;
      if (payer && !creditsByCost.has(cost)) creditsByCost.set(cost, await creditsForProviderUsd(supabase, cost, 'down'));
      const { error } = await supabase.from(TABLE)
        .update({ dfs_task_id: String(r.id), status: 'posted', cost_usd: cost, credits_charged: payer ? creditsByCost.get(cost) ?? null : null })
        .eq('id', claim);
      if (error) console.error('[seo-rank-tracker] queued check posted but not recorded (adopted by tag later):', error.message);
      posted++;
    }));
    await toLive(refused);
  }
  return { posted, live, skipped };
}

/**
 * Read every open task's state. `prefetched` are answered SERPs keyed by tracked keyword;
 * `fallback` are tasks closed with no answer, whose keyword needs a live check.
 */
export async function collectQueued(supabase: Sb, deadline: number): Promise<{
  prefetched: Map<string, Prefetched>; taskOf: Map<string, QueueTask>; finalCost: Map<string, number | null>;
  fallback: Map<string, QueueTask>; waiting: number; error: string | null;
}> {
  const out = {
    prefetched: new Map<string, Prefetched>(), taskOf: new Map<string, QueueTask>(),
    finalCost: new Map<string, number | null>(), fallback: new Map<string, QueueTask>(), waiting: 0, error: null as string | null,
  };
  const { data, error } = await supabase.from(TABLE).select(TASK_COLUMNS)
    .in('status', OPEN).order('posted_at', { ascending: true }).limit(COLLECT_LIMIT);
  if (error) { out.error = error.message; return out; }
  const open = (data ?? []) as QueueTask[];
  if (open.length === 0) return out;

  const ready = await callDataForSEO('serp_google_organic_tasks_ready', {});
  if (!ready.ok) console.warn('[seo-rank-tracker] the ready list could not be read:', ready.error);
  const readyIds = new Set<string>();
  const readyByTag = new Map<string, string>();
  for (const r of (ready.ok ? ready.data?.items ?? [] : [])) {
    if (!r?.id) continue;
    readyIds.add(String(r.id));
    if (r.tag) readyByTag.set(String(r.tag), String(r.id));
  }

  const now = Date.now();
  const expire = async (task: QueueTask, reason: string): Promise<void> => {
    if (await closeTask(supabase, task, 'expired', reason)) out.fallback.set(task.tracked_keyword_id, task);
  };
  const toFetch: QueueTask[] = [];
  for (const task of open) {
    const age = now - Date.parse(task.posted_at);
    if (!task.dfs_task_id && readyByTag.has(task.id)) {
      task.dfs_task_id = readyByTag.get(task.id) as string;
      const { error: adoptErr } = await supabase.from(TABLE).update({ dfs_task_id: task.dfs_task_id, status: 'posted' }).eq('id', task.id);
      if (adoptErr) console.error('[seo-rank-tracker] could not adopt a queued check:', adoptErr.message);
    }
    if (task.dfs_task_id && (readyIds.has(task.dfs_task_id) || age > DIRECT_GET_AFTER_MS)) toFetch.push(task);
    else if (age > QUEUE_EXPIRE_MS) await expire(task, task.dfs_task_id ? 'not answered by the queue in time' : 'the post was never confirmed');
    else out.waiting++;
  }

  const fetchOne = async (task: QueueTask): Promise<void> => {
    const r = await callDataForSEO('serp_google_organic_task_get', { task_id: task.dfs_task_id }, { workspace_id: task.workspace_id });
    const items = r.ok && Array.isArray(r.data?.items) ? r.data.items : [];
    if (items.length > 0) {
      const day = String(r.data?.raw?.datetime ?? '').slice(0, 10);
      out.prefetched.set(task.tracked_keyword_id, {
        result: { items, depth: task.depth },
        capturedAt: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : task.posted_at.slice(0, 10),
        checkedAt: task.posted_at,
      });
      out.taskOf.set(task.tracked_keyword_id, task);
      out.finalCost.set(task.id, typeof r.data?.cost_usd === 'number' ? r.data.cost_usd : null);
      return;
    }
    const message = r.ok ? 'the queued check returned an empty SERP' : String(r.error ?? 'no answer');
    const aged = Date.now() - Date.parse(task.posted_at) > QUEUE_EXPIRE_MS;
    if (/task 4060[12]\b/.test(message)) {
      if (aged) await expire(task, 'not answered by the queue in time');
      else out.waiting++;
    } else if (r.ok || message.startsWith('DataForSEO')) {
      if (await closeTask(supabase, task, 'failed', message)) out.fallback.set(task.tracked_keyword_id, task);
    } else if (aged) {
      await expire(task, message);
    } else {
      out.waiting++;
    }
  };
  const queue = [...toFetch];
  await Promise.all(Array.from({ length: Math.min(COLLECT_CONCURRENCY, queue.length) }, async () => {
    for (let task = queue.shift(); task; task = queue.shift()) {
      if (Date.now() > deadline - COLLECT_RESERVE_MS) { out.waiting++; continue; }
      await fetchOne(task);
    }
  }));
  return out;
}

/** Closed tasks are a 30-day audit trail, not history. */
export async function pruneClosedTasks(supabase: Sb): Promise<string | null> {
  const { error } = await supabase.from(TABLE).delete()
    .not('status', 'in', `(${OPEN.join(',')})`).lt('posted_at', new Date(Date.now() - 30 * 86400000).toISOString());
  return error?.message ?? null;
}

/** Keywords of these sites that already have a check in the queue. */
export async function openKeywordIds(supabase: Sb, websiteIds: string[]): Promise<Set<string>> {
  if (websiteIds.length === 0) return new Set();
  const { data, error } = await supabase.from(TABLE).select('tracked_keyword_id').in('status', OPEN).in('website_id', websiteIds);
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as { tracked_keyword_id: string }[]).map((r) => r.tracked_keyword_id));
}
