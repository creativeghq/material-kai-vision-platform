/** Firecrawl Monitoring → page watch ingestion (issue #331). */

import { serviceClient, type DbClient } from '../_shared/supabase-client.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { PAGE_WATCH_STATUSES } from '../_shared/pageWatchVocabulary.generated.ts';
import { debitExternalServiceCredits } from '../_shared/credit-utils.ts';

const WEBHOOK_SECRET_KEY = 'FIRECRAWL_WEBHOOK_SECRET';
const SECRET_HEADER = 'x-firecrawl-webhook-secret';

/**
 * `serviceClient()` reads env at CALL time, not module load — which is the only
 * reason this works: the bootstrap populates env at handler entry, so a
 * module-level client would capture an empty URL.
 */

/**
 * Length-independent, content-constant-time comparison.
 *
 * Compares over a fixed 64-byte window so that neither the loop count nor the
 * early-exit reveals the expected length. `a.length !== b.length` first would
 * defeat the point.
 */
function secretsMatch(provided: string, expected: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(provided);
  const b = enc.encode(expected);
  const width = Math.max(a.length, b.length, 64);
  let diff = a.length ^ b.length;
  for (let i = 0; i < width; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * The `monitor.page` entry, as Firecrawl actually sends it (captured from a live
 * delivery 2026-08-16, not read off the docs):
 */
interface MeaningfulChange {
  type?: string;
  before?: string;
  after?: string;
  reason?: string;
}

interface MonitorPageEntry {
  monitorId?: string;
  checkId?: string;
  url?: string;
  status?: 'same' | 'new' | 'changed' | 'removed' | 'error';
  error?: string | null;
  isMeaningful?: boolean | null;
  judgment?: {
    meaningful?: boolean;
    confidence?: string;
    reason?: string;
    meaningfulChanges?: MeaningfulChange[];
  } | null;
  diff?: { text?: string; json?: unknown } | null;
}

interface CheckCompletedEntry {
  monitorId?: string;
  checkId?: string;
  status?: 'completed' | 'failed' | 'partial';
  summary?: Record<string, number>;
}

interface WatchRow {
  id: string;
  workspace_id: string;
  created_by: string | null;
  name: string;
  category: string;
  is_active: boolean;
}

const CONFIDENCE = new Set(['high', 'medium', 'low']);
// One source (#391) — the generated mirror. This Set was the second SHAPE of the union
// in `pageWatchService`; it is rebuilt from the shared list rather than retyped.
const STATUSES = new Set<string>(PAGE_WATCH_STATUSES);

/**
 * Resolve the watch that owns a Firecrawl monitor.
 *
 * This is the tenancy boundary: `workspace_id` comes from OUR row, keyed on the
 * monitor id we created. The payload's own fields are never trusted for it —
 * a forged body naming another tenant's workspace must not be able to write there.
 */
async function findWatch(
  supabase: DbClient,
  monitorId: string | undefined,
): Promise<WatchRow | null> {
  if (!monitorId) return null;
  const { data } = await supabase
    .from('page_watches')
    .select('id, workspace_id, created_by, name, category, is_active')
    .eq('firecrawl_monitor_id', monitorId)
    .maybeSingle();
  return (data as WatchRow | null) ?? null;
}

const RUN_OPS = ['page_watch.scheduled_run', 'page_watch.manual_run'];

async function pauseWatch(supabase: DbClient, watch: WatchRow, monitorId: string, reason: string): Promise<void> {
  await supabase.from('page_watches').update({
    is_active: false, cache_status: 'failed', last_error: reason, updated_at: new Date().toISOString(),
  }).eq('id', watch.id);
  await pauseUpstream(supabase, monitorId);
}

async function pauseUpstream(supabase: DbClient, monitorId: string): Promise<void> {
  const apiKey = await resolveSecret(supabase, 'FIRECRAWL_API_KEY');
  if (!apiKey.value) return;
  const res = await fetch(`https://api.firecrawl.dev/v2/monitor/${encodeURIComponent(monitorId)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${apiKey.value}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'paused' }),
  }).catch(() => null);
  if (!res?.ok) console.error(`[page-watch-webhook] could not pause monitor ${monitorId} upstream (HTTP ${res?.status ?? 'none'})`);
  await res?.body?.cancel();
}

/**
 * One debit per Firecrawl check, taken before anything about it is recorded. A replayed delivery, or the
 * page and completion events of the same check, find the existing row; a manual run's up-front debit is
 * claimed by the first check that follows it.
 */
async function ensureCheckPaid(
  supabase: DbClient, watch: WatchRow, monitorId: string, checkId: string | undefined,
): Promise<boolean> {
  if (!checkId) {
    console.warn(`[page-watch-webhook] check without checkId for watch ${watch.id}; not recorded (cannot bill it once)`);
    return false;
  }
  const { data: billed } = await supabase.from('ai_usage_logs').select('id')
    .eq('workspace_id', watch.workspace_id).in('operation_type', RUN_OPS)
    .eq('metadata->>firecrawl_check_id', checkId).limit(1).maybeSingle();
  if (billed) return true;

  const { data: manual } = await supabase.from('ai_usage_logs').select('id, metadata')
    .eq('workspace_id', watch.workspace_id).eq('operation_type', 'page_watch.manual_run')
    .eq('metadata->>page_watch_id', watch.id).is('metadata->>firecrawl_check_id', null)
    .gte('created_at', new Date(Date.now() - 3600_000).toISOString())
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (manual) {
    const m = manual as { id: string; metadata: Record<string, unknown> | null };
    const { data: claimed } = await supabase.from('ai_usage_logs')
      .update({ metadata: { ...(m.metadata ?? {}), firecrawl_check_id: checkId } })
      .eq('id', m.id).is('metadata->>firecrawl_check_id', null).select('id');
    if (claimed?.length) return true;
  }

  // A scheduled check for a watch the customer turned off is the upstream pause that did not land: re-pause, never bill.
  if (!watch.is_active) {
    console.warn(`[page-watch-webhook] check ${checkId} arrived for paused watch ${watch.id}; re-pausing upstream, not billing`);
    await pauseUpstream(supabase, monitorId);
    return false;
  }
  if (!watch.created_by) {
    await pauseWatch(supabase, watch, monitorId, 'Paused: this watch has no owner to bill its checks to.');
    return false;
  }
  const debit = await debitExternalServiceCredits(
    supabase, watch.created_by, 'firecrawl-scrape', 'page_watch.scheduled_run', 1,
    { page_watch_id: watch.id, firecrawl_check_id: checkId }, watch.workspace_id,
  );
  if (!debit.success) {
    await pauseWatch(supabase, watch, monitorId, `Paused: the scheduled check could not be paid for (${debit.error ?? 'insufficient credits'}).`);
    return false;
  }
  return true;
}

/** What the notification should SAY, which is not the same for every status. */
function notificationCopy(watchName: string, status: string, reason: string | null) {
  switch (status) {
    case 'new':
      // The first check after a watch is created is a baseline, not a change.
      // Calling it "changed" trains the operator to ignore the next one.
      return {
        title: `Now watching ${watchName}`,
        body: 'The first snapshot has been taken. You will hear from this watch when the page changes.',
      };
    case 'removed':
      return {
        title: `${watchName} disappeared`,
        body: reason || 'The page is no longer reachable at that address.',
      };
    case 'error':
      return {
        title: `${watchName} could not be checked`,
        body: reason || 'The check failed. It will be retried on the next schedule.',
      };
    default:
      return {
        title: `${watchName} changed`,
        body: reason || 'The page you are watching changed.',
      };
  }
}

async function handleMonitorPage(
  supabase: DbClient,
  entries: MonitorPageEntry[],
): Promise<number> {
  let written = 0;

  for (const e of entries) {
    const watch = await findWatch(supabase, e.monitorId);
    if (!watch) {
      // An unknown monitor is not an error worth retrying — most likely a watch
      // we deleted locally while its monitor lingered upstream. Log and move on.
      console.warn(`[page-watch-webhook] no watch for monitor ${e.monitorId}; ignoring page event`);
      continue;
    }

    const status = STATUSES.has(e.status ?? '') ? e.status! : 'error';

    if (!(await ensureCheckPaid(supabase, watch, e.monitorId!, e.checkId))) continue;

    // 'same' is the overwhelming majority of deliveries and carries nothing: no
    // diff, no judgment, no error. Recording it would turn the change log into a
    // check log — one empty row per watch per day, for a table with no TTL — and
    // bury the actual changes in the operator's history dialog. That the check
    // ran at all is already recorded on the watch by monitor.check.completed.
    if (status === 'same') continue;

    const confidence = CONFIDENCE.has(e.judgment?.confidence ?? '') ? e.judgment!.confidence! : null;

    // git-diff mode returns no `diff.json`; the structured half of the change is
    // the judge's per-change list. Keeping it is what lets the UI say "payment
    // terms: 30 days → 14 days" instead of only showing a unified diff.
    const changes = Array.isArray(e.judgment?.meaningfulChanges) ? e.judgment!.meaningfulChanges! : null;

    // Allowlisted payload — never spread the request body into a write
    // (invariant 8). Everything below is either ours or explicitly narrowed.
    const row = {
      page_watch_id: watch.id,
      workspace_id: watch.workspace_id,
      firecrawl_check_id: e.checkId ?? null,
      url: e.url ?? '',
      status,
      is_meaningful: typeof e.isMeaningful === 'boolean'
        ? e.isMeaningful
        : (typeof e.judgment?.meaningful === 'boolean' ? e.judgment.meaningful : null),
      judge_confidence: confidence,
      judge_reason: e.judgment?.reason ?? null,
      diff_text: e.diff?.text ?? null,
      diff_json: e.diff?.json ?? (changes && changes.length ? { meaningful_changes: changes } : null),
      error: e.error ?? null,
    };
    if (!row.url) continue;

    // Idempotent by the partial unique index. `ignoreDuplicates` makes a replayed
    // delivery a no-op rather than a second notification.
    const { data: inserted, error } = await supabase
      .from('page_watch_changes')
      .upsert(row, {
        onConflict: 'page_watch_id,firecrawl_check_id,url',
        ignoreDuplicates: true,
      })
      .select('id')
      .maybeSingle();

    if (error) {
      console.error(`[page-watch-webhook] insert failed for watch ${watch.id}: ${error.message}`);
      continue;
    }
    // Nothing came back → the row already existed. A retry, not a new change.
    if (!inserted) continue;
    written++;

    // The judge is ADVISORY (invariant 9): a low-confidence "not meaningful"
    // suppresses nothing, it only annotates. The row is written either way and
    // the operator sees the verdict next to the diff.
    const copy = notificationCopy(watch.name, status, row.judge_reason ?? row.error ?? null);
    await emitFlowEvent('page_watch_changed', {
      user_id: watch.created_by,
      workspace_id: watch.workspace_id,
      page_watch_id: watch.id,
      watch_name: watch.name,
      category: watch.category,
      url: row.url,
      status,
      is_meaningful: row.is_meaningful,
      judge_confidence: row.judge_confidence,
      judge_reason: row.judge_reason,
      title: copy.title,
      body: copy.body,
      action_url: '/monitoring/pages',
      type: 'page_watch_changed',
    });
  }

  return written;
}

/** Ask Firecrawl what HTTP status the watched page actually returned. */
async function probeWatchedPageHealth(
  supabase: DbClient,
  monitorId: string,
  checkId: string,
): Promise<{ code: number; url: string } | null | undefined> {
  const apiKey = await resolveSecret(supabase, 'FIRECRAWL_API_KEY');
  if (!apiKey.value) return undefined;

  let res: Response;
  try {
    res = await fetch(`https://api.firecrawl.dev/v2/monitor/${monitorId}/checks/${checkId}`, {
      headers: { Authorization: `Bearer ${apiKey.value}` },
    });
  } catch (e) {
    console.warn(`[page-watch-webhook] health lookup failed for check ${checkId}: ${e}`);
    return undefined;
  }
  if (!res.ok) {
    console.warn(`[page-watch-webhook] health lookup HTTP ${res.status} for check ${checkId}`);
    return undefined;
  }

  let body: { data?: { pages?: { url?: string; statusCode?: number }[] } };
  try {
    body = await res.json();
  } catch {
    return undefined;
  }

  const pages = body.data?.pages ?? [];
  if (!pages.length) return undefined;
  const broken = pages.find((pg) => typeof pg.statusCode === 'number' && pg.statusCode >= 400);
  return broken ? { code: broken.statusCode!, url: broken.url ?? '' } : null;
}

async function handleCheckCompleted(
  supabase: DbClient,
  entries: CheckCompletedEntry[],
): Promise<number> {
  let updated = 0;

  for (const e of entries) {
    const watch = await findWatch(supabase, e.monitorId);
    if (!watch) continue;
    if (!(await ensureCheckPaid(supabase, watch, e.monitorId!, e.checkId))) continue;

    // cache_status distinguishes "ran clean, nothing changed" from "the check
    // itself broke and must be retried" — the difference the price pipeline
    // learned to record the hard way.
    const checkFailed = e.status === 'failed';
    const pagesErrored = Number(e.summary?.error ?? 0) > 0;
    const health = (!checkFailed && e.monitorId && e.checkId)
      ? await probeWatchedPageHealth(supabase, e.monitorId, e.checkId)
      : undefined;

    const failed = checkFailed || pagesErrored || !!health;
    const reason = checkFailed
      ? `Firecrawl check ${e.checkId ?? ''} reported failed`
      : pagesErrored
        ? `Firecrawl reported ${e.summary?.error} page error(s) in check ${e.checkId ?? ''}`
        : health
          ? `The page returns HTTP ${health.code} — this watch is comparing an error page, not the page you meant.`
          : null;

    const patch: Record<string, unknown> = {
      last_check_at: new Date().toISOString(),
      last_check_status: e.status ?? null,
      updated_at: new Date().toISOString(),
    };
    // `health === undefined` means we could not find out. Leave the existing
    // verdict standing rather than clearing a real failure with a guess.
    if (failed) {
      patch.cache_status = 'failed';
      patch.last_error = reason;
    } else if (health === null) {
      patch.cache_status = 'ok';
      patch.last_error = null;
    }

    const { error } = await supabase.from('page_watches').update(patch).eq('id', watch.id);

    if (error) {
      console.error(`[page-watch-webhook] watch update failed ${watch.id}: ${error.message}`);
      continue;
    }
    updated++;
  }

  return updated;
}

Deno.serve(withApiLogging('page-watch-webhook', async (req) => {
  await bootstrapForFunction();

  if (req.method !== 'POST') throw new HttpError(405, 'POST only');

  const supabase = serviceClient();

  // ── Authenticate BEFORE touching the body. Fail closed. ──
  const secret = await resolveSecret(supabase, WEBHOOK_SECRET_KEY);
  if (!secret.value) {
    // 503, not 500: this is a configuration gap that resolves the moment an
    // admin sets the key, and the function must not have processed anything
    // in the meantime.
    return new Response(
      JSON.stringify({
        error: `Page monitoring webhooks are not configured — set ${WEBHOOK_SECRET_KEY}.`,
        code: 'page_watch_webhook_not_configured',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const provided = req.headers.get(SECRET_HEADER) ?? '';
  if (!secretsMatch(provided, secret.value)) {
    throw new HttpError(401, 'Invalid or missing webhook secret');
  }

  // ── Authenticated. Only now does the body get read. ──
  let payload: { type?: string; data?: unknown };
  try {
    payload = await req.json();
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }

  const entries = Array.isArray(payload.data) ? payload.data : [];

  let result: Record<string, unknown>;
  switch (payload.type) {
    case 'monitor.page':
      result = { changes_written: await handleMonitorPage(supabase, entries as MonitorPageEntry[]) };
      break;
    case 'monitor.check.completed':
      result = { watches_updated: await handleCheckCompleted(supabase, entries as CheckCompletedEntry[]) };
      break;
    default:
      // Unknown event types are acknowledged, not retried. Firecrawl may add
      // types later and a 4xx would make them redeliver forever.
      result = { ignored: payload.type ?? 'unknown' };
  }

  return new Response(JSON.stringify({ success: true, ...result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}));
