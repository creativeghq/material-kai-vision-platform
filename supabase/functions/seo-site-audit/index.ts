/** seo-site-audit — Site Health for connected websites. */

import { createClient } from '@supabase/supabase-js';
import { withApiLogging } from '../_shared/api-logger.ts';
import { authenticate, isCronAuthorized, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import { describeUpstreamError } from '../_shared/tool-result-shape.ts';
import { assertSafeUrl } from '../_shared/ssrf-guard.ts';
import { findWorkspacePage, recordPageAudit, type StoredPage } from '../_shared/seo/page-audit-store.ts';
import { callSEOAgentRoute, gatedGatewayPost } from '../_shared/tools/dataforseo-dispatch.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
const pct = (s: any): number | null => (typeof s === 'number' ? Math.round(s * 100) : null);
/** Stop starting work here; the gateway cuts the request at 150s. */
const RUN_DEADLINE_MS = 120_000;

/** MIVAA debits `user_id` per call; a cron run carries only `workspace_id`, so it is attributed but not billed. */
type Attribution = { workspace_id: string; user_id?: string | null };

// DataForSEO instant-page `checks` that mean a real problem when true. (Other checks like
// seo_friendly_url / has_html_doctype are GOOD when true, so we only whitelist negatives.)
const BAD_CHECKS: Record<string, string> = {
  no_title: 'Missing <title>', title_too_long: 'Title Too Long', title_too_short: 'Title Too Short',
  no_description: 'Missing meta description', no_h1_tag: 'Missing H1 Heading', no_image_alt: 'Images Missing Alt Text',
  no_favicon: 'Missing Favicon', no_doctype: 'Missing Doctype', is_http: 'Not served over HTTPS',
  high_loading_time: 'Slow Page Load', high_waiting_time: 'High Server Response Time', large_page_size: 'Large Page Size',
  low_content_rate: 'Thin Content', low_readability_rate: 'Low Readability', duplicate_title_tag: 'Duplicate title tag',
  duplicate_meta_tags: 'Duplicate meta tags', duplicate_description: 'Duplicate meta description',
  no_content_encoding: 'No gzip/brotli compression', has_render_blocking_resources: 'Render-Blocking Resources',
  redirect: 'Homepage redirects', is_4xx_code: 'Returns a 4xx error', is_5xx_code: 'Returns a 5xx error',
  canonical_another_domain: 'Canonical Points to Another Domain', has_meta_refresh_redirect: 'Uses Meta-Refresh Redirect',
  frame: 'Uses <frame>/<iframe> for content', lorem_ipsum: 'Contains Placeholder (Lorem Ipsum) Text',
  broken_links: 'Has Broken Links', broken_resources: 'Has Broken Resources', irrelevant_description: 'Meta description looks irrelevant',
  irrelevant_title: 'Title Looks Irrelevant', small_page_size: 'Very Small Page (Possibly Empty)',
};

/** Call MIVAA's quick-page audit for one URL (instant on-page + Lighthouse). */
async function quickPage(url: string, attribution: Attribution): Promise<any> {
  const { ok, status, parsed } = await gatedGatewayPost(
    'composite_onpage/quick-page', '/api/v1/seo-agent/onpage/quick-page', { url, for_mobile: false }, attribution, { composite: true },
  );
  if (!ok) throw new Error(`quick-page ${describeUpstreamError(status, parsed)}`);
  if (parsed?.success !== true) {
    throw new Error(`quick-page ${String(parsed?.data?.error || parsed?.error || 'the audit source reported an error inside a successful HTTP response').slice(0, 300)}`);
  }
  return parsed.data ?? {};
}

// ── OnPage crawl (async) ────────────────────────────────────────────────────

/** Call the DataForSEO dispatcher for one `kind`. Throws on transport failure. */
async function dfs(kind: string, params: Record<string, unknown>, attribution: Attribution): Promise<any> {
  const { ok, status, parsed } = await gatedGatewayPost(kind, `/api/v1/seo-agent/dataforseo/${kind}`, { params }, attribution);
  if (!ok) throw new Error(`${kind} ${describeUpstreamError(status, parsed)}`);
  // MIVAA answers 200 with `success:false` when DataForSEO refused (402, task error) and `raw: {}`.
  if (parsed?.success === false) throw new Error(`${kind} ${String(parsed?.data?.error || 'upstream refused the call').slice(0, 300)}`);
  return parsed?.data ?? {};
}

/**
 * The issue classes worth pulling once a crawl finishes, and what each one MEANS.
 *
 * Severity is assigned here rather than taken from the provider because the
 * provider does not rank them: it returns lists. A list that cannot be sorted by
 * "what actually costs me traffic" is a list nobody works through.
 */
const ISSUE_SECTIONS: Array<{
  kind: string;
  issue_type: string;
  severity: 'error' | 'warning' | 'notice';
  label: string;
  /** EXACTLY the params this endpoint's Python signature declares. */
  params?: Record<string, unknown>;
  /** Applied client-side when the endpoint has no server-side filter for it. */
  filter?: (item: any) => boolean;
}> = [
  // Each of these takes ONLY `task_id`. Passing a blanket `limit` to them returned
  // `HTTP_400 ... got an unexpected keyword argument 'limit'` on every one — the
  // dispatcher forwards params straight into the Python signature, so an extra is a
  // hard failure rather than an ignored field. Every section would have failed.
  { kind: 'onpage_non_indexable',     issue_type: 'non_indexable',     severity: 'error',
    label: 'Page cannot be indexed' },
  { kind: 'onpage_redirect_chains',   issue_type: 'redirect_chain',    severity: 'warning',
    label: 'Redirect Chain' },
  { kind: 'onpage_duplicate_tags',    issue_type: 'duplicate_tags',    severity: 'warning',
    label: 'Duplicate title or description' },
  { kind: 'onpage_duplicate_content', issue_type: 'duplicate_content', severity: 'warning',
    label: 'Duplicate content' },
  // `onpage_links` DOES take `limit` but has no `is_broken` server filter, so the
  // broken ones are selected here. Anything without a usable broken flag is dropped
  // rather than reported — an "unknown" link is not a broken link.
  { kind: 'onpage_links',             issue_type: 'broken_link',       severity: 'error',
    label: 'Broken Link', params: { limit: 500 },
    filter: (it) => it?.is_broken === true || Number(it?.page_to_status_code) >= 400 },
  // Pages the crawler could not load at all. `onpage_pages` takes `limit`.
  { kind: 'onpage_pages',             issue_type: 'error_page',        severity: 'error',
    label: 'Page returns an error', params: { limit: 500 },
    filter: (it) => Number(it?.status_code) >= 400 },
];


/**
 * Best-effort URL off whatever shape a given OnPage section returns. A redirect
 * chain has no URL of its own — the page that starts it is `chain[0].link_from`;
 * a duplicate-content group names its first page under `pages[0].page.url`.
 */
function issueUrl(item: any): string | null {
  return item?.url || item?.page_address || item?.from_url || item?.link_from || item?.address
    || item?.chain?.[0]?.link_from
    || item?.pages?.[0]?.page?.url || item?.pages?.[0]?.url
    || null;
}

/**
 * Poll one crawl; when the provider says it is done, pull each issue class and
 * store it. Each section is recorded in `section_status` independently: a section
 * that failed is UNKNOWN, and reporting "0 broken links" because the broken-links
 * pull errored is the same defect as reporting 0 backlinks for a failed fetch.
 */
async function syncCrawl(supabase: any, crawl: any, userId: string | null): Promise<any> {
  if (!crawl.task_id) return { ok: false, error: 'crawl has no task id' };
  const attribution: Attribution = { workspace_id: crawl.workspace_id, user_id: userId };
  let summary: any;
  try {
    const r = await dfs('onpage_summary', { task_id: crawl.task_id }, attribution);
    summary = (r.items || [])[0] || {};
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e).slice(0, 400);
    // Only a task the provider no longer knows is dead; anything else is retried on the next
    // poll, and the 24h stale sweep closes a crawl that never answers again.
    const permanent = /4040\d|task not found|invalid task/i.test(msg);
    const { error: markErr } = await supabase.from('website_crawls').update(
      permanent ? { status: 'failed', error: msg, finished_at: new Date().toISOString() } : { error: msg },
    ).eq('id', crawl.id);
    if (markErr) console.error('[seo-site-audit] could not record the summary failure:', markErr.message);
    return { ok: false, retry: !permanent, error: msg };
  }

  const info = summary.crawl_status || {};
  const metrics = summary.page_metrics || {};
  const done = Number(info.pages_in_queue ?? 0) === 0 && Number(info.pages_crawled ?? 0) > 0;
  const patch: Record<string, unknown> = {
    error: null,
    pages_crawled: info.pages_crawled ?? null,
    // `onpage_score` sits on page_metrics, NOT at the top of the summary. Reading it
    // from the root returned undefined and stored NULL on every crawl — the same
    // silent-null shape as the Lighthouse categories.
    onpage_score: typeof metrics.onpage_score === 'number' ? metrics.onpage_score : null,
    summary,
  };

  if (!done) {
    const { error: progErr } = await supabase.from('website_crawls').update(patch).eq('id', crawl.id);
    if (progErr) return { ok: false, error: `Could not record crawl progress: ${progErr.message}` };
    return { ok: true, status: 'running', pages_crawled: info.pages_crawled ?? 0 };
  }

  // Finished — pull every issue class. Replace this crawl's rows wholesale so a
  // re-sync cannot double-count.
  const { error: clearErr } = await supabase.from('website_crawl_issues').delete().eq('crawl_id', crawl.id);
  if (clearErr) return { ok: false, error: `Could not clear the previous issue rows: ${clearErr.message}` };
  const sectionStatus: Record<string, string> = {};
  const rows: any[] = [];

  for (const section of ISSUE_SECTIONS) {
    try {
      // Only the params this endpoint declares — see ISSUE_SECTIONS.
      const r = await dfs(section.kind, { task_id: crawl.task_id, ...(section.params || {}) }, attribution);
      // An OnPage section answers with a task envelope — `{crawl_progress, items_count,
      // items: [...]}` — and when the section is EMPTY the dispatcher hands that envelope
      // back as the one item (`items: null`). Stored as an issue it became "Cannot be
      // indexed: 1" with no URL and nothing to fix; two of those sat on materialshub.gr
      // for a week. An envelope is unwrapped to its inner items, and an empty one is
      // nothing found.
      const all: any[] = (r.items || []).flatMap((it: any) =>
        it && typeof it === 'object' && ('crawl_progress' in it || 'items_count' in it)
          ? (Array.isArray(it.items) ? it.items : [])
          : [it],
      );
      // A client-side filter narrows a general endpoint to the issue we asked about.
      // `no_data` still means the SECTION answered: 200 links of which none are broken
      // is a real "no broken links", not an absent check.
      const items = section.filter ? all.filter(section.filter) : all;
      sectionStatus[section.issue_type] = items.length ? 'ok' : 'no_data';
      for (const it of items.slice(0, 200)) {
        rows.push({
          crawl_id: crawl.id, website_id: crawl.website_id, workspace_id: crawl.workspace_id,
          issue_type: section.issue_type, severity: section.severity,
          url: issueUrl(it), title: section.label,
          detail: it,
        });
      }
    } catch (e) {
      // UNKNOWN, not clean. The report prints this rather than an implied zero.
      sectionStatus[section.issue_type] = 'failed';
      console.error(`[seo-site-audit] section ${section.kind} failed:`, e instanceof Error ? e.message : e);
    }
  }

  if (rows.length) {
    const { error: insErr } = await supabase.from('website_crawl_issues').insert(rows);
    if (insErr) {
      const msg = `The crawl finished but its ${rows.length} issues could not be stored: ${insErr.message}`.slice(0, 400);
      console.error('[seo-site-audit]', msg);
      await supabase.from('website_crawls').update({
        ...patch, status: 'failed', error: msg, section_status: sectionStatus, pages_with_issues: null,
        finished_at: new Date().toISOString(),
      }).eq('id', crawl.id);
      return { ok: false, error: msg };
    }
  }

  const { error: finErr } = await supabase.from('website_crawls').update({
    ...patch, status: 'finished', section_status: sectionStatus,
    pages_with_issues: rows.length ? new Set(rows.map((r) => r.url)).size : 0,
    finished_at: new Date().toISOString(),
  }).eq('id', crawl.id);
  if (finErr) return { ok: false, error: `Could not mark the crawl finished: ${finErr.message}` };

  return { ok: true, status: 'finished', issues: rows.length, sections: sectionStatus };
}

/** Audit one website and persist the result. Returns the stored summary. */
async function auditWebsite(supabase: any, website: { id: string; workspace_id: string; url: string }, userId: string | null): Promise<any> {
  const homepage = /^https?:\/\//i.test(website.url) ? website.url : `https://${website.url}`;
  try {
    const data = await quickPage(homepage, { workspace_id: website.workspace_id, user_id: userId });
    const sections = data?.sections || {};

    // Google Lighthouse is async on DataForSEO and often empty in the sync window — treat as a bonus.
    const cats = (sections?.lighthouse?.items?.[0]?.categories) || {};
    // The synchronous signal is the instant on-page audit.
    const ip = sections?.instant_page?.items?.[0] || {};
    const checks = ip?.checks || {};
    if (!sections?.instant_page?.items?.length && !Object.keys(cats).length) {
      const errs = Object.entries(data?.errors || {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
      throw new Error(errs || 'The audit returned no on-page data and no Lighthouse data.');
    }

    // No instant-page answer means the checks are UNKNOWN: `issues` stays null, never [].
    const onpageFailed = sections?.instant_page?.items?.length ? null
      : String(data?.errors?.instant_page || 'the on-page audit returned no page').slice(0, 300);
    const issues = onpageFailed ? null : Object.entries(BAD_CHECKS)
      .filter(([k]) => checks[k] === true || ip[k] === true)
      .map(([, title]) => ({ title, score: null as number | null, display_value: null as string | null }));
    if (issues && (ip.broken_links ?? 0) > 0 && !issues.some((i) => i.title.includes('broken links')))
      issues.push({ title: `Broken links: ${ip.broken_links}`, score: null, display_value: null });

    // Prefer the Lighthouse SEO score when present; else the instant on-page score (0-100).
    const seoScore = pct(cats.seo?.score) ?? (typeof ip.onpage_score === 'number' ? Math.round(ip.onpage_score) : null);

    const row = {
      website_id: website.id, workspace_id: website.workspace_id, url: homepage, status: 'ok',
      perf_score: pct(cats.performance?.score), a11y_score: pct(cats.accessibility?.score),
      // HYPHEN here on purpose: DataForSEO accepts `best_practices` in the REQUEST and
      // returns `best-practices` in the RESPONSE. Matching this to the request spelling
      // would read undefined forever.
      bp_score: pct(cats['best-practices']?.score), seo_score: seoScore,
      lighthouse: Object.keys(cats).length ? { categories: cats } : null,
      onpage: onpageFailed
        ? { failed: onpageFailed }
        : { onpage_score: ip.onpage_score ?? null, meta: ip.meta ?? null, page_timing: ip.page_timing ?? null, checks },
      issues, error: null,
    };
    // Previous on-page score (for the week-over-week change alert) — read BEFORE insert.
    const { data: prevRows } = await supabase.from('website_health_audits')
      .select('seo_score, created_at').eq('website_id', website.id).eq('status', 'ok')
      .order('created_at', { ascending: false }).limit(1);
    const prevScore: number | null = prevRows?.[0]?.seo_score ?? null;

    const { error } = await supabase.from('website_health_audits').insert(row);
    if (error) throw new Error(error.message);

    // Alert on a material on-page score change (regressed ≥10 pts, or recovered ≥15 pts).
    try {
      const cur = row.seo_score;
      if (prevScore != null && cur != null) {
        const delta = cur - prevScore;
        const regressed = delta <= -10, recovered = delta >= 15;
        if (regressed || recovered) {
          const domain = homepage.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
          await emitFlowEventToWorkspaceRoles(website.workspace_id, ['owner', 'admin'], 'seo.site_health_changed', (uid) => ({
            user_id: uid, workspace_id: website.workspace_id,
            title: `Site health ${regressed ? 'dropped' : 'recovered'} for ${domain}`,
            body: `On-page SEO score ${regressed ? 'fell' : 'rose'} from ${prevScore} to ${cur} since the last audit.`,
            action_url: '/profile?tab=websites', type: regressed ? 'warning' : 'success',
            website_id: website.id, domain, direction: regressed ? 'regressed' : 'recovered',
            previous_score: prevScore, current_score: cur,
          }));
        }
      }
    } catch (e) { console.warn('[seo-site-audit] health alert failed:', e instanceof Error ? e.message : e); }

    return { ok: true, ...row, lighthouse: undefined, onpage: undefined };
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e).slice(0, 500);
    await supabase.from('website_health_audits').insert({
      website_id: website.id, workspace_id: website.workspace_id, url: homepage, status: 'error', error: msg,
    });
    return { ok: false, error: msg };
  }
}

Deno.serve(withApiLogging('seo-site-audit', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  await bootstrapForFunction();
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const action = String(body?.action || '');

  // ── Cron: the homepage audit of every website whose owner scheduled one ──
  if (action === 'cron-run') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: due, error: sitesErr } = await supabase.rpc('website_collectors_due', { p_collector: 'site_audit', p_limit: 100 });
    if (sitesErr) return json({ ok: false, error: `Could not read the websites to audit: ${sitesErr.message}` }, 500);
    const deadline = Date.now() + RUN_DEADLINE_MS;
    let ok = 0, failed = 0;
    const notReached: string[] = [];
    for (const d of (due ?? []) as { website_id: string; workspace_id: string; url: string; payer_user_id: string | null }[]) {
      if (Date.now() > deadline) { notReached.push(d.website_id); continue; }
      const r = await auditWebsite(supabase, { id: d.website_id, workspace_id: d.workspace_id, url: d.url }, d.payer_user_id);
      if (r.ok) ok++; else failed++;
      // Every attempt reached the paid quick-page call, so a failure waits for the next due date too.
      const { error: markErr } = await supabase.rpc('mark_collector_run', { p_website_id: d.website_id, p_collector: 'site_audit' });
      if (markErr) console.error('[seo-site-audit] could not record the run:', markErr.message);
    }
    // Retention: keep 180 days of audit history.
    const { error: pruneErr } = await supabase.from('website_health_audits')
      .delete().lt('created_at', new Date(Date.now() - 180 * 86400000).toISOString());
    if (pruneErr) console.error('[seo-site-audit] retention sweep failed:', pruneErr.message);
    // The page check and page crawl the owners scheduled ride this same daily run; they act only on a schedule someone set.
    const collectors = await fetch(`${SUPABASE_URL}/functions/v1/crawl-user-website`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}`,
        'x-cron-secret': Deno.env.get('CRON_SECRET') || '',
      },
      body: JSON.stringify({ action: 'cron-collectors' }),
      signal: AbortSignal.timeout(130_000),
    }).then((r) => r.status).catch((e) => String(e));
    return json({
      ok: notReached.length === 0, audited: ok, failed, page_collectors: collectors,
      not_reached: notReached.length, not_reached_website_ids: notReached, retention_error: pruneErr?.message ?? null,
    });
  }

  // ── Cron: advance every running crawl ──
  // A crawl left un-polled never finishes, and a `running` row that nothing ever
  // moves is indistinguishable from one still working. This is what closes them.
  if (action === 'cron-sync-crawls') {
    if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
    const { data: running, error: runErr } = await supabase.from('website_crawls')
      .select('id, website_id, workspace_id, task_id')
      .eq('status', 'running').order('started_at').limit(25);
    if (runErr) return json({ ok: false, error: `Could not read the running crawls: ${runErr.message}` }, 500);
    const deadline = Date.now() + RUN_DEADLINE_MS;
    let advanced = 0, finished = 0, failedSyncs = 0, notReached = 0;
    for (const c of running || []) {
      if (Date.now() > deadline) { notReached++; continue; }
      const r = await syncCrawl(supabase, c, null);
      if (r.ok) { advanced++; if (r.status === 'finished') finished++; } else failedSyncs++;
    }
    // A crawl still 'running' after 24h is stuck, not slow. Left alone it stays a
    // permanent spinner on the panel with nothing saying it died.
    const { error: staleErr } = await supabase.from('website_crawls')
      .update({ status: 'failed', error: 'The crawl did not finish within 24 hours and was abandoned.', finished_at: new Date().toISOString() })
      .eq('status', 'running').lt('started_at', new Date(Date.now() - 86400000).toISOString());
    if (staleErr) console.error('[seo-site-audit] stale-crawl sweep failed:', staleErr.message);
    return json({
      ok: notReached === 0 && !staleErr, advanced, finished, failed: failedSyncs, not_reached: notReached,
      stale_sweep_error: staleErr?.message ?? null,
    });
  }

  // ── User: audit one website now ──
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const websiteId = String(body?.website_id || '');
  if (!websiteId) return json({ error: 'website_id required' }, 400);
  const { data: website } = await supabase.from('user_websites').select('id, workspace_id, url').eq('id', websiteId).maybeSingle();
  if (!website) return json({ error: 'Website not found' }, 404);
  if (!(await userHasWorkspaceCapability(supabase, auth.userId, website.workspace_id, 'marketing.seo'))) {
    return json({ error: 'Website not found' }, 404);
  }
  // Paid module — refuse before the MIVAA/Lighthouse audit (#212). Cron branch stays ungated.
  const ent = await assertEntitled(supabase, website.workspace_id, 'seo-toolkit');
  if (!ent.ok) return ent.response;
  // ── Start a multi-page crawl ──
  if (action === 'crawl-start') {
    const pages = Math.min(Math.max(Number(body?.max_pages) || 100, 10), 1000);
    // One crawl at a time per site: a second concurrent crawl doubles the bill and
    // produces two partial reports that disagree.
    const { data: existing } = await supabase.from('website_crawls')
      .select('id').eq('website_id', website.id).eq('status', 'running').limit(1).maybeSingle();
    if (existing) return json({ ok: false, error: 'A crawl is already running for this site.' }, 409);

    const { data: row, error: insErr } = await supabase.from('website_crawls').insert({
      website_id: website.id, workspace_id: website.workspace_id, requested_pages: pages,
    }).select('id, website_id, workspace_id').single();
    if (insErr?.code === '23505') return json({ ok: false, error: 'A crawl is already running for this site.' }, 409);
    if (insErr) return json({ ok: false, error: insErr.message }, 500);

    try {
      const target = website.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      // ONLY the parameters `onpage_task_post` actually declares. `enable_browser_rendering`
      // was invented here and the route rejects an unknown kwarg outright —
      // `HTTP_400 bad params: ... got an unexpected keyword argument`. The dispatcher
      // forwards params verbatim to the Python signature, so a plausible-sounding extra
      // is a hard 400, not an ignored field.
      const r = await dfs('onpage_task_post', {
        target, max_crawl_pages: pages, load_resources: false, enable_javascript: false,
      }, { workspace_id: website.workspace_id, user_id: auth.userId });
      // `task_post` returns 20100 "Task Created" with result:null — the id is on the TASK,
      // not in `result`, so the client's `items` projection is legitimately EMPTY here.
      // Reading items[0].id could never have worked.
      const taskId = r?.raw?.tasks?.[0]?.id || null;
      if (!taskId) {
        const upstream = r?.raw?.tasks?.[0]?.status_message || r?.error;
        throw new Error(`The provider did not return a crawl task id${upstream ? ` — ${upstream}` : ''}.`);
      }
      const { error: taskErr } = await supabase.from('website_crawls').update({ task_id: taskId }).eq('id', row.id);
      if (taskErr) throw new Error(`The crawl started (task ${taskId}) but could not be recorded: ${taskErr.message}`);
      return json({ ok: true, crawl_id: row.id, task_id: taskId, requested_pages: pages });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).slice(0, 400);
      // The row STAYS, marked failed. A crawl that could not start is a fact worth
      // showing; deleting the row would leave the panel saying "never crawled".
      const { error: failErr } = await supabase.from('website_crawls')
        .update({ status: 'failed', error: msg, finished_at: new Date().toISOString() })
        .eq('id', row.id);
      if (failErr) console.error('[seo-site-audit] could not mark the crawl failed:', failErr.message);
      return json({ ok: false, error: msg }, 502);
    }
  }

  // ── Audit ONE page of this site, metered through the shared DataForSEO dispatcher ──
  if (action === 'page') {
    let requested = String(body?.url || '');
    let knownPage: StoredPage | null = null;
    if (body?.page_id) {
      const { data: pageRow } = await supabase.from('user_website_pages')
        .select('id, url').eq('id', String(body.page_id)).eq('website_id', website.id).maybeSingle();
      if (!pageRow) return json({ ok: false, error: 'Page not found' }, 404);
      requested = pageRow.url;
      knownPage = { id: pageRow.id, url: pageRow.url, website_id: website.id, workspace_id: website.workspace_id };
    }
    let url: string;
    try {
      url = await assertSafeUrl(requested, { allowSchemes: ['https:'] });
    } catch (e) {
      return json({ ok: false, error: `That URL cannot be audited: ${e instanceof Error ? e.message : 'invalid address'}` }, 400);
    }
    const bare = (h: string) => h.toLowerCase().replace(/^www\./, '');
    const siteHost = bare(new URL(/^https?:\/\//i.test(website.url) ? website.url : `https://${website.url}`).hostname);
    const pageHost = bare(new URL(url).hostname);
    if (pageHost !== siteHost && !pageHost.endsWith(`.${siteHost}`)) {
      return json({ ok: false, error: `Only pages on ${siteHost} can be audited for this website.` }, 400);
    }
    const r = await callSEOAgentRoute('onpage/quick-page', {
      url, for_mobile: body?.for_mobile === true,
      attribution: { user_id: auth.userId, workspace_id: website.workspace_id },
    });
    if (!r.ok) return json({ ok: false, error: r.error }, 502);
    const sections = r.data?.sections || {};
    const ip = sections?.instant_page?.items?.[0] || {};
    const cats = sections?.lighthouse?.items?.[0]?.categories || {};
    const checks = ip?.checks || {};
    const issues = Object.entries(BAD_CHECKS)
      .filter(([k]) => checks[k] === true || ip[k] === true)
      .map(([, title]) => title);
    const page = knownPage ?? await findWorkspacePage(supabase, website.workspace_id, url, website.id);
    const auditId = page ? await recordPageAudit(supabase, page, auth.userId, sections, r.data?.errors) : null;
    return json({
      ok: true, url, page_id: page?.id ?? null, audit_id: auditId,
      seo_score: pct(cats.seo?.score) ?? (typeof ip.onpage_score === 'number' ? Math.round(ip.onpage_score) : null),
      perf_score: pct(cats.performance?.score), a11y_score: pct(cats.accessibility?.score),
      bp_score: pct(cats['best-practices']?.score),
      issues, sections, errors: r.data?.errors || {},
    });
  }

  // ── Poll the newest crawl for this site ──
  if (action === 'crawl-sync') {
    const { data: crawl } = await supabase.from('website_crawls')
      .select('id, website_id, workspace_id, task_id, status')
      .eq('website_id', website.id).order('started_at', { ascending: false }).limit(1).maybeSingle();
    if (!crawl) return json({ ok: false, error: 'No crawl to sync.' }, 404);
    if (crawl.status !== 'running') return json({ ok: true, status: crawl.status });
    return json(await syncCrawl(supabase, crawl, auth.userId));
  }

  const result = await auditWebsite(supabase, website, auth.userId);
  return json(result, result.ok ? 200 : 400);
}));
