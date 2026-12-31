/** Technical audits of any site: one page, a whole crawl, or the combined review. */

import { assertSafeUrl } from '../ssrf-guard.ts';
import { findWorkspacePage, recordPageAudit } from '../seo/page-audit-store.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { callDataForSEO, callSEOAgentRoute } from './dataforseo-dispatch.ts';
import { clip, rankedRow, domainFigures, failedCheckNames, onpageIssueRow } from './seo-readings.ts';
import { fail, languageOf, marketOf, type OnChunk, progress, seoLookup, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';

const LH_UNSCORED_MODES = new Set(['notApplicable', 'informative', 'manual', 'error']);

/** Lighthouse audits scoring under 0.9, by title. */
function failedLighthouseAudits(lh: any, max = 25): string[] {
  const audits = lh?.audits && typeof lh.audits === 'object' ? Object.values(lh.audits) : [];
  return (audits as any[])
    .filter((a) => a && typeof a.score === 'number' && a.score < 0.9 && !LH_UNSCORED_MODES.has(a.scoreDisplayMode))
    .sort((a, b) => a.score - b.score)
    .slice(0, max)
    .map((a) => String(a.title ?? a.id ?? ''));
}

/** Only what the URL-audit card reads: category scores, failed audits, page meta + checks. */
function projectUrlAuditSections(sections: any) {
  const lh = sections?.lighthouse?.items?.[0];
  const ip = sections?.instant_page?.items?.[0];
  const out: Record<string, unknown> = {};
  if (lh) {
    const categories: Record<string, { score: number | null }> = {};
    for (const [k, c] of Object.entries(lh.categories || {})) categories[k] = { score: (c as any)?.score ?? null };
    out.lighthouse = { items: [{ categories, failed_audits: failedLighthouseAudits(lh) }] };
  }
  if (ip) {
    out.instant_page = {
      items: [{
        url: ip.url ?? null, status_code: ip.status_code ?? null,
        meta: ip.meta ? {
          title: ip.meta.title ?? null,
          internal_links_count: ip.meta.internal_links_count ?? null,
          external_links_count: ip.meta.external_links_count ?? null,
          images_count: ip.meta.images_count ?? null,
        } : null,
        page_metrics: ip.page_metrics ? {
          onpage_score: { value: ip.page_metrics.onpage_score?.value ?? ip.onpage_score ?? null },
          checks: ip.page_metrics.checks ?? null,
        } : null,
        checks: ip.checks ?? null,
      }],
    };
  }
  return out;
}

export const createSEOAuditUrlTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ url, for_mobile }) => {
      // The model chose this URL and quick-page opens it from OUR host (invariant 7).
      try {
        url = await assertSafeUrl(url, { allowSchemes: ['https:'] });
      } catch (e) {
        return fail(`That URL cannot be audited: ${e instanceof Error ? e.message : 'invalid or non-public address'}`);
      }
      progress(onChunk, `Auditing ${url}...`);
      const r = await callSEOAgentRoute('onpage/quick-page', {
        url, for_mobile: !!for_mobile, attribution: { user_id: userId, workspace_id: ctx?.workspaceId ?? undefined },
      });
      if (!r.ok) return fail(r.error ?? 'the audit did not answer');
      const sections = r.data?.sections || {};
      const errors = r.data?.errors || {};
      const page = ctx?.supabase ? await findWorkspacePage(ctx.supabase, ctx.workspaceId, url) : null;
      let contentScores: Record<string, unknown> | null = null;
      if (page) {
        await recordPageAudit(ctx!.supabase, page, userId, sections, r.data?.errors);
        const { data: scored } = await ctx!.supabase.from('website_page_audits')
          .select('content_scores').eq('page_id', page.id).not('content_scores', 'is', null)
          .order('created_at', { ascending: false }).limit(1).maybeSingle();
        contentScores = scored?.content_scores ?? null;
      }
      onChunk?.({
        type: 'seo_url_audit_card',
        url, for_mobile: !!for_mobile,
        sections: projectUrlAuditSections(sections),
        errors,
        saved_to_page: page ? { page_id: page.id, website_id: page.website_id } : null,
        content_scores: contentScores,
        timestamp: Date.now(),
      });
      const lh = sections.lighthouse?.items?.[0];
      const ip = sections.instant_page?.items?.[0];
      const score = (k: string) => lh?.categories?.[k]?.score ?? null;
      return JSON.stringify({
        success: true, url,
        lighthouse_scores: { performance: score('performance'), accessibility: score('accessibility'), best_practices: score('best-practices'), seo: score('seo') },
        failed_audits: failedLighthouseAudits(lh, 10),
        page_issues: failedCheckNames(ip?.checks),
        ...(Object.keys(errors).length ? { not_answered: Object.keys(errors) } : {}),
      });
    },
    {
      name: 'seo_audit_url',
      description: 'Audit any public URL — runs DataForSEO instant-page audit + Google Lighthouse (performance / accessibility / best-practices / SEO scores) + content-parsing in parallel. Returns scores plus on-page issues. Works on competitor pages too.',
      schema: z.object({
        url: z.string().url().describe('Full https URL to audit.'),
        for_mobile: z.boolean().optional().describe('Use mobile Lighthouse profile when true.'),
      }),
    },
  );
};

export const createSEOSiteCrawlStartTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ target, max_pages }) => {
      progress(onChunk, `Starting site crawl of ${target}...`);
      const r = await callSEOAgentRoute('onpage/start', {
        target, max_crawl_pages: max_pages ?? 50,
        attribution: { user_id: userId, workspace_id: ctx?.workspaceId ?? undefined },
      });
      const taskId = r.data?.task_id;
      if (!r.ok || !taskId) return fail(r.error ?? 'the crawl was not started');
      onChunk?.({ type: 'seo_site_crawl_started_card', target, task_id: taskId, max_pages: max_pages ?? 50, timestamp: Date.now() });
      return JSON.stringify({
        success: true, target, task_id: taskId,
        message: 'Crawl started — ask me for its status in a few minutes.',
        next_step: 'Call seo_site_crawl_status with this task_id when the user asks for the result; do not poll it now.',
      });
    },
    {
      name: 'seo_site_crawl_start',
      description: 'Kick off a full DataForSEO OnPage crawl of a domain (up to 1000 pages). Returns task_id immediately. Crawl runs in background. Use seo_site_crawl_status to check.',
      schema: z.object({
        target: z.string().min(3).describe('Root domain to crawl, e.g. "flobali.gr".'),
        max_pages: z.number().int().min(1).max(1000).optional().describe('Default 50.'),
      }),
    },
  );
};

export const createSEOSiteCrawlStatusTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ task_id }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Checking crawl ${task_id}...`,
      call: (by) => callDataForSEO('onpage_summary', { task_id }, by),
      subject: { task_id },
      card: ([row]) => ({ type: 'seo_site_crawl_status_card', task_id, status: row?.crawl_progress || 'unknown', summary: row ?? {} }),
      answer: ([row]) => ({
        status: row?.crawl_progress || 'unknown',
        ready: row?.crawl_progress === 'finished',
        pages_crawled: row?.crawl_status?.pages_crawled ?? null,
        pages_in_queue: row?.crawl_status?.pages_in_queue ?? null,
        domain_info: row?.domain_info,
        page_metrics: row?.page_metrics,
      }),
    }),
    {
      name: 'seo_site_crawl_status',
      description: 'Poll a running site-crawl by task_id. Returns whether it finished, pages crawled, and the site-wide counts (broken links, duplicate titles, issues per check).',
      schema: z.object({
        task_id: z.string().describe('Task ID returned from seo_site_crawl_start.'),
      }),
    },
  );
};

const ISSUE_LISTS: Record<string, { kind: string; params?: Record<string, unknown> }> = {
  non_indexable: { kind: 'onpage_non_indexable' },
  redirects: { kind: 'onpage_redirect_chains' },
  duplicate_tags: { kind: 'onpage_duplicate_tags' },
  duplicate_content: { kind: 'onpage_duplicate_content' },
  broken_links: { kind: 'onpage_links', params: { broken_only: true } },
  structured_data: { kind: 'onpage_microdata' },
  pages: { kind: 'onpage_pages' },
};

/** An empty list comes back as the bare task envelope, which is not a finding. */
const findings = (items: any[]) => items.flatMap((i) =>
  i && typeof i === 'object' && ('crawl_progress' in i || 'items_count' in i) ? (Array.isArray(i.items) ? i.items : []) : [i]);

export const createSEOOnpageIssuesTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ task_id, issue_type, limit }) => {
      const list = ISSUE_LISTS[issue_type];
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Fetching ${issue_type.replace(/_/g, ' ')} for crawl ${task_id}...`,
        call: async (by) => {
          const r = await callDataForSEO(list.kind, { task_id, limit: limit ?? 100, ...list.params }, by);
          if (r.ok && r.data) r.data.items = findings(r.data.items ?? []);
          return r;
        },
        subject: { issue_type },
        card: (items) => ({ type: 'seo_onpage_issues_card', task_id, issue_type, items: items.map(onpageIssueRow) }),
        answer: (items) => ({
          count: items.length,
          sample: wrapUntrusted('crawled page issues', JSON.stringify(items.slice(0, 8).map(onpageIssueRow))),
        }),
      });
    },
    {
      name: 'seo_onpage_issues',
      description: 'Technical site-audit detail for a FINISHED crawl (from seo_site_crawl_start → seo_site_crawl_status=finished). issue_type: non_indexable | redirects | duplicate_tags | duplicate_content | broken_links | structured_data (pages whose structured data has errors) | pages (every crawled page). For Lighthouse scores of one page use seo_audit_url.',
      schema: z.object({
        task_id: z.string().describe('Crawl task_id from seo_site_crawl_start.'),
        issue_type: z.enum(['non_indexable', 'redirects', 'duplicate_tags', 'duplicate_content', 'broken_links', 'structured_data', 'pages']),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
    },
  );
};

export const createSEOSiteReviewTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code, include_backlinks, include_competitors }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Running full site review for ${domain}...`,
        call: (attribution) => callSEOAgentRoute('site-review', {
          domain, country_code: market, language_code: languageOf(language_code),
          include_backlinks: include_backlinks !== false, include_competitors: include_competitors !== false, attribution,
        }),
        subject: { domain, market },
        card: (_items, data) => ({ type: 'seo_site_review_card', domain, sections: data.sections || {}, errors: data.errors || {}, country: market }),
        answer: (_items, data) => {
          const rows = (section: string): any[] | null => data.sections?.[section]?.items ?? null;
          const links = rows('backlinks_summary')?.[0];
          const failed = Object.keys(data.errors || {});
          return {
            source: 'outside estimate, not measured traffic',
            footprint: rows('domain_rank_overview')?.[0] ? domainFigures(rows('domain_rank_overview')![0]) : null,
            backlinks: links ? {
              backlinks: links.backlinks ?? null, referring_domains: links.referring_domains ?? null,
              domain_rank: links.rank ?? null, spam_score: links.backlinks_spam_score ?? null,
            } : null,
            top_keywords: rows('ranked_keywords')?.slice(0, 10).map(rankedRow) ?? null,
            competitors: rows('competitors')?.slice(0, 10).map((c) => ({ domain: c.domain, shared_keywords: c.intersections ?? null })) ?? null,
            top_anchors: wrapUntrusted('backlink anchor texts', JSON.stringify(rows('backlinks_anchors')?.slice(0, 8).map((a) => clip(a.anchor)) ?? null)),
            ...(failed.length ? { not_answered: failed } : {}),
            reading: 'null means the source returned nothing for that part or was not asked. Report it as unknown, never as zero.',
          };
        },
      });
    },
    {
      name: 'seo_site_review',
      description: 'Composite multi-section domain audit: domain rank overview + top ranking keywords + competitors + backlinks summary + top anchors. ONE tool call. Use for "give me the full picture for example.com".',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        include_backlinks: z.boolean().optional(),
        include_competitors: z.boolean().optional(),
      }),
    },
  );
};
