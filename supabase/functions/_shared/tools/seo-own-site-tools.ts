/** The workspace's own website, from what the platform measures: Search Console, rank tracker, research. */

import { resolveWebsite, type ResolvedWebsite } from '../seo-website.ts';
import { fail, type OnChunk, progress, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';

/** The connected website a tool reads. The lookup is workspace-scoped, so another tenant's id finds nothing. */
export async function ownWebsite(
  ctx: SeoWebsiteCtx | undefined, websiteId?: string,
): Promise<{ site: ResolvedWebsite; supabase: any; error?: undefined } | { error: string; site?: undefined; supabase?: undefined }> {
  if (!ctx?.supabase || !ctx.workspaceId) return { error: 'No workspace context — reading your own website needs a signed-in workspace.' };
  if (websiteId) {
    const site = await resolveWebsite(ctx.supabase, { workspaceId: ctx.workspaceId, explicitWebsiteId: websiteId });
    return site ? { site, supabase: ctx.supabase } : { error: 'That website is not connected to this workspace. Leave website_id out to use the default one.' };
  }
  if (ctx.defaultWebsite) return { site: ctx.defaultWebsite, supabase: ctx.supabase };
  return { error: 'No connected website. Ask the user to connect one under Profile → Websites; Search Console and the rank tracker both hang off it.' };
}

export const createSEOGscStrikingDistanceTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ website_id, days }) => {
      const { site, supabase, error: missing } = await ownWebsite(ctx, website_id);
      if (!site) return fail(missing);
      progress(onChunk, `Finding striking-distance keywords for ${site.domain}…`);
      const { data, error } = await supabase.rpc('get_gsc_striking_distance', { p_website_id: site.id, p_days: days ?? 28, p_limit: 25 });
      if (error) return fail(error.message);
      if (!data) return fail('Website not found.');
      const items: any[] = data.items || [];
      if (items.length === 0) {
        return JSON.stringify({ success: true, website: site.domain, count: 0, note: 'No striking-distance keywords yet — Search Console may not be connected/synced for this site, or there is not enough data.' });
      }
      onChunk?.({ type: 'seo_gsc_striking_distance_card', website: site.domain, days: data.days, items, timestamp: Date.now() });
      return JSON.stringify({
        success: true, website: site.domain, days: data.days, count: items.length,
        top: items.slice(0, 12).map((i) => ({ query: i.query, position: i.position, impressions: i.impressions, ctr: i.ctr })),
      });
    },
    {
      name: 'seo_gsc_striking_distance',
      description: 'Google Search Console: keywords this site ALREADY ranks for at average position 8–20 (just off page one) with real impression demand — the highest-leverage rewrite/optimize targets. Reads first-party GSC data (real impressions/clicks/position), not estimates. Requires the site to have Search Console connected. Defaults to the connected website when website_id is omitted.',
      schema: z.object({
        website_id: z.string().optional().describe('Connected website id. Omit to use the workspace default.'),
        days: z.number().int().min(1).max(180).optional().describe('Look-back window in days, default 28.'),
      }),
    },
  );
};

export const createSEOGscTopMoversTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const mover = (i: any) => ({ query: i.query, delta: i.delta, position_now: i.position_now });
  return tool(
    async ({ website_id, days }) => {
      const { site, supabase, error: missing } = await ownWebsite(ctx, website_id);
      if (!site) return fail(missing);
      progress(onChunk, `Computing top position movers for ${site.domain}…`);
      const { data, error } = await supabase.rpc('get_gsc_movers', { p_website_id: site.id, p_days: days ?? 28, p_limit: 20 });
      if (error) return fail(error.message);
      if (!data) return fail('Website not found.');
      const items: any[] = data.items || [];
      if (items.length === 0) {
        return JSON.stringify({ success: true, website: site.domain, count: 0, note: 'No movers yet — Search Console may not be connected/synced, or there is not enough history (needs two comparable windows).' });
      }
      onChunk?.({ type: 'seo_gsc_movers_card', website: site.domain, days: data.days, items, timestamp: Date.now() });
      return JSON.stringify({
        success: true, website: site.domain, days: data.days, count: items.length,
        biggest_gains: items.filter((i) => i.delta > 0).slice(0, 6).map(mover),
        biggest_drops: items.filter((i) => i.delta < 0).slice(0, 6).map(mover),
      });
    },
    {
      name: 'seo_gsc_top_movers',
      description: 'Google Search Console: the biggest average-position swings for this site — recent window vs the immediately-prior window. Positive delta = improved (rose toward #1); negative = slipped. Reads first-party GSC data. Use to answer "which of my pages/queries are gaining or losing rank?". Requires Search Console connected. Defaults to the connected website when website_id is omitted.',
      schema: z.object({
        website_id: z.string().optional().describe('Connected website id. Omit to use the workspace default.'),
        days: z.number().int().min(1).max(90).optional().describe('Window size in days (compared against the prior equal window), default 28.'),
      }),
    },
  );
};

/** One ranked answer to "what should I work on", derived in SQL so every reader sees the same list. */
export const createSEOOpportunitiesTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ website_id }) => {
      const { site, supabase, error: missing } = await ownWebsite(ctx, website_id);
      if (!site) return fail(missing);
      progress(onChunk, `Ranking opportunities for ${site.domain}…`);
      const { data, error } = await supabase.rpc('get_website_opportunities', { p_website_id: site.id });
      if (error) return fail(error.message);
      const rows: any[] = data || [];
      const actionable = rows.filter((x) => x.status === 'ok');
      // What could not be evaluated travels with the answer, so the list never looks complete when it is not.
      const unavailable = rows.filter((x) => x.status !== 'ok');
      onChunk?.({ type: 'seo_opportunities_card', website: site.domain, items: actionable, unavailable, timestamp: Date.now() });
      return JSON.stringify({
        success: true, website: site.domain, count: actionable.length,
        top: actionable.slice(0, 10).map((i) => ({ kind: i.kind, subject: i.subject, affected: i.affected, reason: i.reason })),
        not_evaluated: unavailable.map((u) => ({ kind: u.kind, why: u.reason })),
      });
    },
    {
      name: 'seo_opportunities',
      description: 'What to work on next for a site, as ONE ranked list derived in SQL: pages Google has never crawled or has crawled and declined, queries ranking 4–20 that are close, queries several of our own pages compete for, published articles slipping in Search Console, and keywords tracked competitors rank for where nothing of ours does. Each row states the reason it exists. Coverage counts are OBSERVED over the URLs inspected so far and never extrapolated to the whole site. Kinds that cannot be evaluated yet are returned with a stated reason rather than omitted.',
      schema: z.object({
        website_id: z.string().optional().describe('Connected website id. Omit to use the workspace default.'),
      }),
    },
  );
};

/** What the pages that rank for a keyword look like, as ranges, from research already run (no new spend). */
export const createSEOSerpContentAnalysisTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ keyword }) => {
      if (!ctx?.supabase || !ctx?.workspaceId) return fail('No workspace context.');
      const { data, error } = await ctx.supabase
        .from('seo_keyword_research')
        .select('id, target_keyword, created_at, research_data')
        .eq('workspace_id', ctx.workspaceId)
        .ilike('target_keyword', keyword.trim().replace(/[%_\\]/g, (c: string) => `\\${c}`))
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) return fail(error.message);
      const rc = data?.research_data?.rankingContent;
      if (!data || !rc) {
        return JSON.stringify({
          success: false,
          error: `No research has read the ranking pages for "${keyword}" yet. Run seo_research_keyword first; it reads them and this tool then reports their ranges at no extra cost.`,
        });
      }
      const g = rc.guidelines ?? null;
      onChunk?.({
        type: 'seo_serp_content_card',
        keyword: data.target_keyword,
        researched_at: data.created_at,
        research_id: data.id,
        read: rc.read, failed: rc.failed, note: rc.note,
        guidelines: g,
        common: (rc.common ?? []).slice(0, 15),
        timestamp: Date.now(),
      });
      return JSON.stringify({
        success: true,
        keyword: data.target_keyword,
        researched_at: data.created_at,
        pages_read: rc.read,
        note: rc.note,
        word_count: g?.wordCount ?? null,
        headings: g?.headings ?? null,
        images: g?.images ?? null,
        tables: g?.tables ?? null,
        top_terms: (g?.terms ?? []).slice(0, 20),
        questions: (g?.questions ?? []).slice(0, 15),
        common_sections: (rc.common ?? []).slice(0, 15).map((c: any) => `${c.label} (${c.pages} of ${rc.read})`),
        ...(g ? {} : { guidelines_note: 'This research predates the ranges; run the research again to get them.' }),
      });
    },
    {
      name: 'seo_serp_content_analysis',
      description: 'What the pages that rank for a keyword actually look like: word count, headings, images and tables as min–median–max ranges, the terms most of them use, the questions they answer and the sections most of them share. Read from the most recent keyword research, so it costs nothing; when no research has read the pages, it says so.',
      schema: z.object({
        keyword: z.string().describe('The keyword whose ranking pages to describe, as researched.'),
      }),
    },
  );
};

/** One keyword's daily rank history folded to a summary plus its last 7 days. */
function summarizeKeywordHistory(k: any) {
  const byDay = new Map<string, any>();
  for (const d of Array.isArray(k?.days) ? k.days : []) {
    const day = String(d?.date ?? '').slice(0, 10);
    if (day && !byDay.has(day)) byDay.set(day, d);
  }
  const days = [...byDay.entries()].map(([date, d]) => ({
    date, position: d.position ?? null, url: d.url ?? null, error: d.error ?? null,
    rechecked: d.rechecked ?? null, recheck_best_position: d.recheck_best_position ?? null,
  }));
  const ranked = days.filter((d) => !d.error && d.position != null);
  const positions = ranked.map((d) => Number(d.position));
  return {
    keyword: k?.keyword, device: k?.device ?? null, country_code: k?.country_code ?? null,
    days_checked: days.length,
    first_position: ranked[0]?.position ?? null,
    last_position: ranked[ranked.length - 1]?.position ?? null,
    best_position: positions.length ? Math.min(...positions) : null,
    worst_position: positions.length ? Math.max(...positions) : null,
    days_out_of_top_100: days.filter((d) => !d.error && d.position == null).length,
    days_with_errors: days.filter((d) => d.error).length,
    pages_that_ranked: [...new Set(ranked.map((d) => d.url).filter(Boolean))].slice(0, 5),
    search_console: k?.search_console ?? null,
    last_7_days: days.slice(-7),
  };
}

/** "Which keywords do we rank for?" from what the platform measures, never a third-party index. */
export const createSEOMyRankingsTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ website_id, days, keywords }) => {
      const { site, supabase, error: missing } = await ownWebsite(ctx, website_id);
      if (!site) return fail(missing);
      const windowDays = Math.min(Math.max(Math.trunc(days ?? 28), 7), 180);
      progress(onChunk, `Reading the rank tracker and Search Console for ${site.domain}…`);

      const wanted = (keywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 20);
      const wantedLc = wanted.map((w) => w.toLowerCase());
      const isWantedKeyword = (kw: unknown) => wantedLc.includes(String(kw || '').trim().toLowerCase());
      // Whole words only: "tile" must not pull in "textile".
      const wantedRe = wantedLc.map((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u'));
      const isWantedQuery = (q: unknown) => {
        const s = String(q || '').trim().toLowerCase();
        return wantedRe.some((re) => re.test(s));
      };
      const [rankRes, gscRes, connRes, histRes] = await Promise.all([
        supabase.rpc('get_website_rank_summary', { p_website_id: site.id, p_days: windowDays }),
        supabase.rpc('get_gsc_summary', { p_website_id: site.id, p_days: windowDays }),
        supabase.from('website_gsc_connections').select('is_active, last_sync_at, last_sync_error').eq('website_id', site.id).maybeSingle(),
        wanted.length
          ? supabase.rpc('get_keyword_rank_history', { p_website_id: site.id, p_keywords: wanted, p_days: windowDays })
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (rankRes.error) return fail(`rank tracker: ${rankRes.error.message}`);
      if (gscRes.error) return fail(`search console: ${gscRes.error.message}`);
      if (histRes.error) return fail(`keyword history: ${histRes.error.message}`);

      const rank = rankRes.data || { status: 'not_collected', tracked: 0 };
      const gsc = gscRes.data || { status: 'not_collected', totals: null, top_queries: [] };
      const conn = connRes?.data || null;
      const connected = !!conn?.is_active;
      const summary = rank.summary || {};
      const rows: any[] = Array.isArray(rank.keywords) ? rank.keywords : [];
      const scopedRows = wanted.length ? rows.filter((k: any) => isWantedKeyword(k.keyword)) : rows;
      const ranking = scopedRows.filter((k: any) => k.found && !k.error && k.position != null);
      const allQueries: any[] = Array.isArray(gsc.top_queries) ? gsc.top_queries : [];
      const queries = wanted.length ? allQueries.filter((q: any) => isWantedQuery(q.query)) : allQueries;
      const trackedSet = new Set(rows.map((k: any) => String(k.keyword || '').trim().toLowerCase()));
      const untracked = queries.filter((q: any) => Number(q.impressions) >= 5 && !trackedSet.has(String(q.query || '').trim().toLowerCase()));
      const gscStatus = connected ? gsc.status : 'not_connected';

      onChunk?.({
        type: 'seo_my_rankings_card',
        website: site.domain, days: windowDays, requested_keywords: wanted,
        tracker: {
          status: rank.status, note: rank.note ?? null, tracked: rank.tracked ?? 0, summary,
          // Series and SERP-feature arrays stay out of the card: 129 keywords × 28 points is
          // weight the chat message store carries forever and the card never reads.
          // Asked about named keywords → the card is about those, not all 130.
          keywords: scopedRows.map((k: any) => ({
            keyword: k.keyword, position: k.position, previous: k.previous, change: k.change,
            found: k.found, entered: k.entered, lost: k.lost, url: k.url, error: k.error,
            search_volume: k.search_volume, captured_at: k.captured_at, tags: k.tags,
          })),
        },
        gsc: {
          connected, status: gscStatus,
          last_sync_at: conn?.last_sync_at ?? null, sync_error: conn?.last_sync_error ?? null,
          totals: gsc.totals ?? null, top_queries: queries.slice(0, 25),
        },
        timestamp: Date.now(),
      });

      return JSON.stringify({
        success: true,
        website: site.domain,
        window_days: windowDays,
        rank_tracker: {
          status: rank.status,
          note: rank.note ?? null,
          tracked: rank.tracked ?? 0,
          checked_at: summary.captured_at ?? null,
          ...(wanted.length ? {
            counts_scope: 'The ranking / not_ranking / failed / top_10 / avg_position figures are for ALL tracked keywords, not only the ones asked about.',
            not_tracked: wanted.filter((w) => !trackedSet.has(w.toLowerCase())),
          } : {}),
          ranking: summary.ranking ?? 0,
          not_ranking: summary.not_ranking ?? 0,
          failed: summary.failed ?? 0,
          top_10: (summary.distribution?.top_3 ?? 0) + (summary.distribution?.top_10 ?? 0),
          avg_position: summary.avg_position ?? null,
          ranking_keywords: ranking.slice(0, 30).map((k: any) => ({
            keyword: k.keyword, position: k.position, previous: k.previous ?? null, change: k.change ?? null,
            url: k.url, volume: k.search_volume ?? null, tags: k.tags ?? [],
          })),
          entered: scopedRows.filter((k: any) => k.entered).map((k: any) => k.keyword).slice(0, 15),
          lost: scopedRows.filter((k: any) => k.lost).map((k: any) => k.keyword).slice(0, 15),
        },
        search_console: {
          connected,
          status: gscStatus,
          last_sync_at: conn?.last_sync_at ?? null,
          sync_error: conn?.last_sync_error ?? null,
          totals: gsc.totals ?? null,
          top_queries: queries.slice(0, 25).map((q: any) => ({ query: q.query, position: q.position, impressions: q.impressions, clicks: q.clicks })),
          queries_with_demand_not_tracked: untracked.slice(0, 10).map((q: any) => ({ query: q.query, position: q.position, impressions: q.impressions })),
        },
        ...(wanted.length ? {
          keyword_history: (histRes.data?.keywords ?? []).map(summarizeKeywordHistory),
          keyword_history_guidance: 'One entry per keyword: first/last/best/worst position over the window, days_out_of_top_100, days_with_errors, the pages that ranked, and last_7_days (one row per day). position is that day\'s FIRST read; null with no error = not in the top 100, an error = unknown. Each daily read is a single sample, and Google can return a different page for the same query seconds later, so a keyword that alternates in and out is volatile, not lost. Treat a drop as real only when it persists over several days, or when rechecked is true and recheck_best_position is also outside the top 10. Compare with search_console.avg_position, which averages every real impression.',
        } : {}),
        guidance: 'These are measurements, not estimates: the rank tracker is a live Google check of the keywords this workspace chose to track, and Search Console is what Google reports having shown. Answer from them. A third-party index (seo_ranked_keywords, seo_domain_snapshot) is refreshed weeks apart and routinely misses a site\'s own brand rank — never let it override these, and if you cite it, give its SERP date. A status of not_connected / not_collected is a fact to report, not a zero.',
      });
    },
    {
      name: 'seo_my_rankings',
      description: 'The workspace\'s OWN website: which keywords it ranks for and where, from FIRST-PARTY data — the platform\'s rank tracker (a live Google check of the keywords this workspace chose to follow, run daily) and Google Search Console (what Google reports having shown, with impressions and clicks). Use this FIRST for any question about our own site — "what do we rank for", "are we on page one", "how is the site doing" — before any third-party index. Free. Defaults to the connected website when website_id is omitted.',
      schema: z.object({
        website_id: z.string().optional().describe('Connected website id. Omit to use the workspace default.'),
        days: z.number().int().min(7).max(180).optional().describe('Search Console look-back and rank-history window in days, default 28.'),
        keywords: z.array(z.string()).max(20).optional().describe('Tracked keywords to return day-by-day position history for (with the page that ranked and Search Console totals). Use when asked why specific keywords moved.'),
      }),
    },
  );
};
