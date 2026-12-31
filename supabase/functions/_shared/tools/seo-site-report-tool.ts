/** Every derived read the platform holds about the workspace's own website, behind one tool. */

import { ownWebsite } from './seo-own-site-tools.ts';
import { compactJson } from './seo-readings.ts';
import { fail, type OnChunk, progress, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';

const SITE_REPORT_DEFAULT_DAYS: Record<string, number> = {
  search_metrics: 180, domain_intel: 180, ai_visibility: 90, ai_answers: 90,
  ai_citations: 90, ai_citability: 90, ai_corpus: 90,
  cannibalisation: 90, competitors: 365, analytics: 28, search_queries: 28, page_queries: 90, query_pages: 28, families: 28,
};

const SITE_REPORT_MAX_CHARS = 15000;

function boundedReport(data: any): { data: any; truncated?: string } {
  const compact = compactJson(data);
  if (JSON.stringify(compact ?? null).length <= SITE_REPORT_MAX_CHARS) return { data: compact };
  return {
    data: compactJson(data, 0, 5, 200),
    truncated: 'This report was shortened to fit: lists cut to their first 5 rows and long text to 200 characters. Ask for a narrower report (a page, a query, a shorter window) for the full rows.',
  };
}

const SITE_REPORT_LIST_KEYS = ['items', 'issue_groups', 'issues', 'top_keywords', 'questions', 'competitors', 'channels', 'prompts', 'models', 'queries', 'subjects', 'trend', 'toolkit_runs', 'articles'];
const SITE_REPORT_LABEL_KEYS = ['query', 'keyword', 'title', 'name', 'label', 'question', 'competitor', 'domain', 'issue', 'issue_type', 'type', 'channel', 'model', 'page', 'url', 'date', 'kind', 'prompt'];
const SITE_REPORT_VALUE_KEYS = ['position', 'count', 'impressions', 'clicks', 'score', 'share', 'mentions', 'pages', 'total', 'delta', 'value', 'v', 'organic_traffic', 'severity', 'rank'];

/**
 * A `public.seo_metric` struct — a value PLUS the verdict on it. Flattened into scalars it
 * became four nameless rows ("metrics organic traffic delta pct 1335.5") minus the `status`.
 */
function isSeoMetric(v: any): boolean {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && 'status' in v && 'value' in v && 'previous' in v && 'delta' in v;
}

/** The struct with an EMPTY series: 129 points is weight the card never reads. */
function trimMetric(m: any) {
  return {
    value: m.value ?? null, previous: m.previous ?? null,
    delta: m.delta ?? null, delta_pct: m.delta_pct ?? null,
    status: m.status ?? 'not_collected', note: m.note ?? null,
    series: Array.isArray(m.series) ? m.series.slice(-60) : [],
  };
}

/**
 * Card projection: metric structs kept whole, remaining scalars (one level of nesting flattened)
 * as stats, the first list of objects as rows. Generic on purpose — eleven reports, one renderer
 * — and honest: it shows what the RPC returned, it never computes a number of its own.
 */
function siteReportCardProjection(data: any): {
  stats: Array<{ label: string; value: string }>;
  items: Array<{ left: string; right?: string; sub?: string; href?: string }>;
  metrics: Array<{ key: string; metric: Record<string, unknown> }>;
  positions: any;
} {
  const stats: Array<{ label: string; value: string }> = [];
  const items: Array<{ left: string; right?: string; sub?: string; href?: string }> = [];
  const metrics: Array<{ key: string; metric: Record<string, unknown> }> = [];
  const skip = /(^id$|_id$|url|^task|^error$|^note$|^status$|_at$)/;
  /** How the subject is SET UP, which is never a finding. */
  const SUBJECT_KEYS = new Set(['website', 'site', 'domain_record']);
  const CONFIG_KEYS = new Set(['is_default', 'is_active', 'max_pages', 'display_name', 'name', 'slug']);
  const scalar = (v: any) => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 40);
  const fmt = (v: any) => typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { stats, items, metrics, positions: null };

  // `metrics` on the search/GSC/Analytics reports, `scores` on health. Collected first so
  // the scalar walk below never sees them.
  const metricGroups = new Set<string>();
  for (const group of ['metrics', 'scores']) {
    const g = data[group];
    if (!g || typeof g !== 'object' || Array.isArray(g)) continue;
    for (const [k, v] of Object.entries(g)) {
      if (!isSeoMetric(v)) continue;
      metrics.push({ key: k, metric: trimMetric(v) });
      metricGroups.add(group);
    }
  }
  for (const [k, v] of Object.entries(data)) if (isSeoMetric(v)) metrics.push({ key: k, metric: trimMetric(v) });
  // Buckets and movement, already labelled by the RPC — not "positions movement lost 0".
  const positions = data.positions && typeof data.positions === 'object' && Array.isArray(data.positions.buckets)
    ? data.positions : null;

  /**
   * TWO levels, not one: at one level `articles: { total, by_status: {...} }` rendered
   * "articles total 2" and dropped the breakdown, which is the half a person asks for.
   */
  const push = (label: string, v: unknown) => {
    if (stats.length >= 12) return;
    stats.push({ label: label.replace(/_/g, ' '), value: fmt(v) });
  };
  const walk = (obj: Record<string, unknown>, prefix: string, depth: number, drop?: Set<string>) => {
    for (const [k, v] of Object.entries(obj)) {
      if (stats.length >= 12) return;
      if (skip.test(k) || drop?.has(k)) continue;
      const label = prefix ? `${prefix} ${k}` : k;
      if (scalar(v)) push(label, v);
      else if (v && typeof v === 'object' && !Array.isArray(v) && depth < 2) {
        walk(v as Record<string, unknown>, label, depth + 1, drop);
      }
    }
  };

  for (const [k, v] of Object.entries(data)) {
    if (stats.length >= 12) break;
    if (skip.test(k) || metricGroups.has(k) || isSeoMetric(v)) continue;
    if (positions && k === 'positions') continue;
    if (scalar(v)) push(k, v);
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      walk(v as Record<string, unknown>, k, 1, SUBJECT_KEYS.has(k) ? CONFIG_KEYS : undefined);
    }
  }

  const listKey = SITE_REPORT_LIST_KEYS.find((k) => Array.isArray(data[k]) && data[k].length > 0)
    ?? Object.keys(data).find((k) => Array.isArray(data[k]) && data[k].length > 0);
  const list: any[] = listKey ? data[listKey] : [];
  for (const row of list.slice(0, 12)) {
    if (!row || typeof row !== 'object') { items.push({ left: String(row) }); continue; }
    const labelKey = SITE_REPORT_LABEL_KEYS.find((k) => typeof row[k] === 'string' && row[k]);
    const valueKey = SITE_REPORT_VALUE_KEYS.find((k) => typeof row[k] === 'number');
    const rest = Object.entries(row)
      .filter(([k, v]) => k !== labelKey && k !== valueKey && scalar(v) && !skip.test(k))
      .slice(0, 3)
      .map(([k, v]) => `${k.replace(/_/g, ' ')} ${fmt(v)}`);
    items.push({
      left: labelKey ? String(row[labelKey]) : JSON.stringify(row).slice(0, 80),
      right: valueKey ? `${valueKey.replace(/_/g, ' ')} ${fmt(row[valueKey])}` : undefined,
      sub: rest.length ? rest.join(' · ') : undefined,
      href: typeof row.url === 'string' && /^https?:/.test(row.url) ? row.url : undefined,
    });
  }
  return { stats, items, metrics, positions };
}

async function readSiteReport(
  supabase: any, siteId: string, kind: string, days: number, page?: string, metric?: string,
  query?: string, groupBy?: string,
): Promise<{ data: any; error?: string }> {
  // Named `rpc` so `scripts/audit-agent-data-coverage.mjs` sees these reads the same way it sees
  // a direct `.rpc('…')` — the coverage baseline is scanned from source.
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  try {
    switch (kind) {
      case 'overview':
        return { data: await rpc('get_website_seo_overview', { p_website_id: siteId }) };
      case 'health': {
        const [summary, latest] = await Promise.all([
          rpc('seo_website_health_summary', { p_website_id: siteId }),
          rpc('get_website_health', { p_website_id: siteId }),
        ]);
        return {
          data: {
            ...(summary || {}),
            latest_audit: latest ? {
              url: latest.url, audited_at: latest.created_at,
              scores: { performance: latest.perf_score, seo: latest.seo_score, accessibility: latest.a11y_score, best_practices: latest.bp_score },
              issues: latest.issues ?? [],
            } : null,
          },
        };
      }
      case 'crawl':
        return { data: await rpc('get_website_crawl_report', { p_website_id: siteId }) };
      case 'search_metrics':
        return { data: await rpc('get_website_search_metrics', { p_website_id: siteId, p_days: days }) };
      case 'domain_intel':
        return { data: await rpc('get_website_domain_intel', { p_website_id: siteId, p_days: days }) };
      case 'ai_visibility':
        return { data: await rpc('get_website_ai_visibility', { p_website_id: siteId, p_days: days }) };
      case 'ai_answers':
        return { data: await rpc('get_website_ai_answers', { p_website_id: siteId, p_days: days }) };
      case 'ai_citations':
        return { data: await rpc('get_website_ai_citation_report', { p_website_id: siteId, p_days: days }) };
      case 'ai_citability':
        return { data: await rpc('get_website_citability_report', { p_website_id: siteId, p_days: days }) };
      case 'ai_corpus':
        return { data: await rpc('get_website_llm_mentions', { p_website_id: siteId, p_days: days }) };
      case 'families': {
        const [report, pageCheck] = await Promise.all([
          rpc('get_website_family_report', { p_website_id: siteId, p_days: Math.min(days, 180) }),
          rpc('get_website_page_check', { p_website_id: siteId }),
        ]);
        return { data: { ...(report || {}), page_check: pageCheck } };
      }
      case 'cannibalisation':
        return { data: await rpc('get_website_cannibalisation', { p_website_id: siteId, p_days: days, p_min_impressions: 10 }) };
      case 'search_queries': {
        const { dismissed_list: _, candidates, ...report } = (await rpc('seo_keyword_candidates', { p_website_id: siteId, p_days: Math.min(days, 180), p_limit: 50 }) ?? {}) as Record<string, any>;
        return { data: { ...report, queries: candidates ?? [] } };
      }
      case 'competitors':
        return { data: await rpc('get_website_competitor_series', { p_website_id: siteId, p_days: days, p_metric: metric || 'organic_traffic' }) };
      case 'analytics':
        return { data: await rpc('seo_website_ga_summary', { p_website_id: siteId, p_days: days }) };
      case 'page_queries': {
        if (!page) return { data: null, error: 'page_queries needs the page URL (page).' };
        const rows = await rpc('get_page_gsc_queries', { p_website_id: siteId, p_page: page, p_days: days });
        const list = Array.isArray(rows) ? rows : [];
        return { data: { page, window_days: days, status: list.length ? 'ok' : 'no_data', queries: list } };
      }
      case 'query_pages':
        return {
          data: await rpc('get_gsc_query_page_rows', {
            p_website_id: siteId, p_days: Math.min(days, 180), p_group_by: groupBy ?? (page ? 'query' : 'page'),
            p_page: page ?? null, p_query: query ?? null, p_search: null, p_limit: 200, p_country: null, p_device: null,
          }),
        };
      default:
        return { data: null, error: `unknown report kind "${kind}"` };
    }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : String(e) };
  }
}

export const createSEOSiteReportTool = (_userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ kind, website_id, days, page, metric, query, group_by }) => {
      const { site, supabase, error: missing } = await ownWebsite(ctx, website_id);
      if (!site) return fail(missing);
      const windowDays = Math.min(Math.max(Math.trunc(days ?? SITE_REPORT_DEFAULT_DAYS[kind] ?? 90), 7), 365);
      progress(onChunk, `Reading the ${kind.replace(/_/g, ' ')} report for ${site.domain}…`);

      const r = await readSiteReport(supabase, site.id, kind, windowDays, page, metric, query, group_by);
      if (r.error) return fail(r.error);
      const data = r.data;
      const status = typeof data?.status === 'string' ? data.status : null;
      const note = typeof data?.note === 'string' ? data.note : null;
      const { stats, items, metrics, positions } = siteReportCardProjection(data);

      onChunk?.({
        type: 'seo_site_report_card',
        kind, website: site.domain, days: windowDays, status, note,
        stats, items, metrics, positions, timestamp: Date.now(),
      });
      return JSON.stringify({
        success: true,
        website: site.domain,
        kind,
        window_days: windowDays,
        status,
        note,
        ...boundedReport(data),
        guidance: status && status !== 'ok'
          ? `The source reports status "${status}": say that in those words — it is a fact about the collector, not a zero.`
          : 'First-party measurement of the workspace\'s own site. Quote the figures with the dates they carry; nothing here is an estimate.',
      });
    },
    {
      name: 'seo_site_report',
      description: 'A report on the workspace\'s OWN connected website from what the platform already measures — free, first-party, no upstream call. kind: overview (site, tracked domains, research, articles at a glance) · health (latest Lighthouse/on-page audit: scores + issues) · crawl (last site crawl: pages, issues by severity, issue groups) · search_metrics (Search Console + tracked-domain metrics with verdicts) · domain_intel (the weekly DataForSEO snapshot of the site itself: rank, keywords, backlinks, trend) · ai_visibility (how often ChatGPT/Gemini/Claude probes mention the site, by model and prompt, with competitors) · ai_citations (the citation half: per-assistant citation rate and mention rate each with a verdict on whether the figure is real, plus who is CITED and who is NAMED instead of us in the answers that left us out - an assistant that returned no sources reports citation as not_collected, never 0%) · ai_citability (for each question we lost, the page of ours that should have answered it, scored on eight extraction dimensions, with the specific fixes) · ai_corpus (the DataForSEO index of real AI answers: how often the domain is cited, and which domains, pages and brands lead the market - a SEPARATE sample from our own probes, never merged, and ChatGPT coverage there is United States only) · ai_answers (what each assistant answered each question) · families (per page family the owner defined — tile series, boilers, articles: pages, pages shown in Google, clicks/impressions/position with the prior period, top-10 click rate, title candidates (top-10 pages people do not click), Google Images, indexing verdicts, and leads (the site\'s chosen lead events, else ones suggested from the events it fires) by the family the visit LANDED on and by source incl. ChatGPT; each source carries a status, and a non-ok one is unknown, never zero; page_check = how many listed pages were checked and answer, redirect or are gone, with listed_redirected / listed_gone = dead URLs the sitemap still lists) · cannibalisation (queries where two of our pages compete) · search_queries (the Search Console queries nobody tracks yet, buyers first: each has intent buyer, research or other (not a customer), null when not sorted yet; counts has buyers and unsorted. Use it for "what do people ready to buy search for" and to pick article topics. Sorting new queries costs credits and is done by the person under Websites → Keywords) · competitors (tracked competitors\' series for a metric) · analytics (Google Analytics summary) · page_queries (Search Console queries for ONE page — needs page) · query_pages (the query × page drill-down within the window: group_by query or page, filtered to one page and/or one query — "which queries bring traffic to this page", "which of our pages rank for this query"). Use this before any paid crawl or third-party lookup when the question is about our own site. Defaults to the connected website.',
      schema: z.object({
        kind: z.enum(['overview', 'health', 'crawl', 'search_metrics', 'domain_intel', 'ai_visibility', 'ai_citations', 'ai_citability', 'ai_corpus', 'ai_answers', 'families', 'cannibalisation', 'search_queries', 'competitors', 'analytics', 'page_queries', 'query_pages'])
          .describe('Which report to read.'),
        website_id: z.string().optional().describe('Connected website id. Omit to use the workspace default.'),
        days: z.number().int().min(7).max(365).optional().describe('Look-back window in days. Defaults per report (28 analytics, 90 AI/cannibalisation, 180 search/domain, 365 competitors).'),
        page: z.string().optional().describe('page_queries / query_pages: the page URL whose Search Console queries to list.'),
        query: z.string().optional().describe('query_pages only: limit to one search query.'),
        group_by: z.enum(['query', 'page']).optional().describe('query_pages only: one row per query (default when a page is given) or per page.'),
        metric: z.string().optional().describe('competitors only: which metric series to read, default organic_traffic.'),
      }),
    },
  );
};
