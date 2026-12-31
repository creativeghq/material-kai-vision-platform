/** Outside estimates for any domain: footprint, keywords, rivals, traffic, tech and registration. */

import { callDataForSEO, callSEOAgentRoute } from './dataforseo-dispatch.ts';
import { clip, compactJson, kwRow, organicOf, domainFigures, monthOf } from './seo-readings.ts';
import {
  estimateSource, languageOf, marketOf, MODEL_ROWS, type OnChunk, seoLookup, type SeoWebsiteCtx, tool, z,
} from './seo-tool-kit.ts';

const NO_RANKINGS = 'Normal for a new or low-traffic domain, or for a market it does not rank in. Try another country_code before concluding anything.';

export const createSEODomainSnapshotTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Fetching domain snapshot for ${domain}...`,
        call: (by) => callDataForSEO('labs_domain_rank_overview', { target: domain, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { domain, market },
        none: { what: 'ranking data', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_domain_snapshot_card', domain, country: market, figures: domainFigures(items[0]), items }),
        answer: ([row]) => ({ ...estimateSource(domain, ctx), data_status: 'ok', ...domainFigures(row) }),
      });
    },
    {
      name: 'seo_domain_snapshot',
      description: 'Domain-level SEO snapshot for one country: ranking keywords, how many are in the top 10, estimated monthly visits and what that traffic would cost in ads. Links and domain rank are in seo_backlinks_summary. Country defaults to US, so pass the market the site sells in.',
      schema: z.object({
        domain: z.string().min(3).describe('Domain (no protocol), e.g. "flobali.gr".'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEORankedKeywordsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const crawledOn = (i: any) =>
    String(i.ranked_serp_element?.last_updated_time || i.keyword_data?.serp_info?.last_updated_time || '').slice(0, 10) || null;
  return tool(
    ({ domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Fetching top ranking keywords for ${domain}...`,
        call: (by) => callDataForSEO('labs_ranked_keywords', { target: domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 50 }, by),
        subject: { domain, market },
        none: { what: 'ranking keywords', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_ranked_keywords_card', domain, country: market, items }),
        answer: (items) => {
          const dates = items.map(crawledOn).filter((d): d is string => !!d).sort();
          return {
            count: items.length,
            serp_crawled_between: dates.length ? [dates[0], dates[dates.length - 1]] : null,
            note: 'DataForSEO Labs INDEX: each row is the date its SERP was last crawled, not a live check, and the index can miss recent movement and a site\'s own brand terms. Say the date when you cite a position. For the workspace\'s own connected website, seo_my_rankings reads the rank tracker and Search Console instead.',
            top: items.slice(0, 10).map((i) => ({
              keyword: i.keyword_data?.keyword,
              rank: i.ranked_serp_element?.serp_item?.rank_absolute,
              volume: i.keyword_data?.keyword_info?.search_volume,
              traffic: i.ranked_serp_element?.serp_item?.etv,
              serp_crawled: crawledOn(i),
            })),
          };
        },
      });
    },
    {
      name: 'seo_ranked_keywords',
      description: 'Keywords a domain ranks for in the DataForSEO Labs INDEX — rank position, volume, estimated traffic share, and the date each SERP was crawled (weeks apart; not a live check). Use for competitors and market sizing. For the workspace\'s OWN connected website use seo_my_rankings first: the index misses recent movement and often a site\'s own brand rank.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEODomainCompetitorsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Finding competitors for ${domain}...`,
        call: (by) => callDataForSEO('labs_competitors_domain', { target: domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 20 }, by),
        subject: { domain, market },
        none: { what: 'competing domains', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_domain_competitors_card', domain, items }),
        answer: (items) => ({
          top: items.slice(0, 10).map((i) => ({
            competitor: i.domain, shared_keywords: i.intersections, ranking_keywords: i.full_domain_metrics?.organic?.count ?? null,
          })),
        }),
      });
    },
    {
      name: 'seo_domain_competitors',
      description: 'Top organic competitors for a domain — domains ranking on the same keyword set. Use to identify who you are competing against.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(5).max(100).optional(),
      }),
    },
  );
};

const positionOf = (serp: any) => serp?.rank_absolute ?? serp?.rank_group ?? null;

export const createSEOKeywordGapTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ your_domain, competitor_domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Computing keyword gap: ${your_domain} vs ${competitor_domain}...`,
        call: (attribution) => callSEOAgentRoute('keyword-gap', {
          your_domain, competitor_domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 100, attribution,
        }),
        subject: { your_domain, competitor_domain, market },
        card: (items) => ({ type: 'seo_keyword_gap_card', your_domain, competitor_domain, items }),
        // The competitor is the first domain of the comparison.
        answer: (items) => ({
          gap_count: items.length,
          top: items.slice(0, 10).map((i) => ({
            keyword: i.keyword_data?.keyword,
            competitor_rank: positionOf(i.first_domain_serp_element),
            volume: i.keyword_data?.keyword_info?.search_volume,
          })),
        }),
      });
    },
    {
      name: 'seo_keyword_gap',
      description: 'Keywords where COMPETITOR ranks but YOU do not — pure content-gap delta. Highest-leverage tool for finding what to write next.',
      schema: z.object({
        your_domain: z.string().min(3),
        competitor_domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEODomainIntersectionTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ target1, target2, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Keyword intersection: ${target1} vs ${target2}...`,
        call: (by) => callDataForSEO('labs_domain_intersection', { targets: [target1, target2], country_code: market, language_code: languageOf(language_code), limit: limit ?? 100 }, by),
        subject: { target1, target2, market },
        card: (items) => ({ type: 'seo_domain_intersection_card', target1, target2, items }),
        answer: (items) => ({
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({
            keyword: i?.keyword_data?.keyword ?? i?.keyword ?? null,
            volume: i?.keyword_data?.keyword_info?.search_volume ?? null,
            target1_position: positionOf(i.first_domain_serp_element),
            target2_position: positionOf(i.second_domain_serp_element),
          })),
        }),
      });
    },
    {
      name: 'seo_domain_intersection',
      description: 'Keywords BOTH domains rank for, side by side with each domain\'s position — the competitive keyword overlap. For keywords only the competitor has, use seo_keyword_gap.',
      schema: z.object({
        target1: z.string().min(3).describe('Your domain.'),
        target2: z.string().min(3).describe('Competitor domain.'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEOTrafficEstimationTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domains, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Estimating traffic for ${domains.length} domains...`,
        call: (by) => callDataForSEO('labs_bulk_traffic_estimation', { targets: domains, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { market },
        none: { what: 'traffic estimates', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_traffic_estimation_card', items, country: market }),
        answer: (items) => ({
          count: items.length,
          sample: items.slice(0, 10).map((i) => ({
            target: i.target, organic_etv: i.metrics?.organic?.etv ?? null, paid_etv: i.metrics?.paid?.etv ?? null,
          })),
        }),
      });
    },
    {
      name: 'seo_traffic_estimation',
      description: 'Bulk-estimate monthly organic + paid traffic for up to 1000 domains in one call. Use to compare market share across competitors.',
      schema: z.object({
        domains: z.array(z.string()).min(1).max(1000),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOSubdomainsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Listing subdomains for ${domain}...`,
        call: (by) => callDataForSEO('labs_subdomains', { target: domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 50 }, by),
        subject: { domain, market },
        none: { what: 'subdomains', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_subdomains_card', domain, items }),
        answer: (items) => ({
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({ subdomain: i.subdomain ?? null, ...organicOf(i) })),
        }),
      });
    },
    {
      name: 'seo_subdomains',
      description: 'List indexed subdomains of a target domain with their organic-ranking metrics. Reveals subdomain strategy.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEORelevantPagesTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Top pages for ${domain}...`,
        call: (by) => callDataForSEO('labs_relevant_pages', { target: domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 50 }, by),
        subject: { domain, market },
        none: { what: 'ranking pages', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_relevant_pages_card', domain, items }),
        answer: (items) => ({
          ...estimateSource(domain, ctx),
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({ page: i.page_address ?? null, ...organicOf(i) })),
        }),
      });
    },
    {
      name: 'seo_relevant_pages',
      description: 'Top-ranking pages of a domain by traffic share. Use to identify which page templates are performing best.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEOCategoriesForDomainTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Categorising ${domain}...`,
        call: (by) => callDataForSEO('labs_categories_for_domain', { target: domain, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { domain, market },
        none: { what: 'categories', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_categories_card', domain, items: items.filter((i) => i.category_name) }),
        answer: (items) => ({
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({ category: i.category_name ?? null, ...organicOf(i) })),
        }),
      });
    },
    {
      name: 'seo_categories_for_domain',
      description: 'Identify what categories Google Ads associates with a domain (interior design / e-commerce / building materials / etc.) — useful for understanding what algorithm thinks the site is about.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOHistoricalRankOverviewTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const point = (i: any) => {
    const m = i?.metrics?.organic ?? {};
    return { date: monthOf(i), keywords: m.count ?? null, etv: m.etv ?? null, traffic_value: m.estimated_paid_traffic_cost ?? null };
  };
  return tool(
    ({ domain, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Historical rank overview for ${domain}...`,
        call: async (by) => {
          const r = await callDataForSEO('labs_historical_rank_overview', { target: domain, country_code: market, language_code: languageOf(language_code) }, by);
          r.data?.items?.sort((a, b) => (a.year - b.year) || (a.month - b.month));
          return r;
        },
        subject: { domain, market },
        none: { what: 'ranking history', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_historical_rank_card', domain, items }),
        answer: (items) => ({
          ...estimateSource(domain, ctx),
          points: items.length,
          first: point(items[0]), last: point(items[items.length - 1]),
          recent: items.slice(-12).map(point),
        }),
      });
    },
    {
      name: 'seo_historical_rank_overview',
      description: 'Domain organic visibility OVER TIME — ranking-keyword count, estimated traffic (ETV) and traffic value month by month. The rank-tracker view GSC lacks (GSC gives only a blended avg position for queries you already get impressions on).',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOKeywordsForSiteTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Keywords relevant to ${domain}...`,
        call: (by) => callDataForSEO('labs_keywords_for_site', { target: domain, country_code: market, language_code: languageOf(language_code), limit: limit ?? 100 }, by),
        subject: { domain, market },
        none: { what: 'relevant keywords', hint: NO_RANKINGS },
        card: (items) => ({ type: 'seo_keywords_for_site_card', domain, items }),
        answer: (items) => ({
          count: items.length,
          note: 'Keywords RELEVANT to the domain. This list says nothing about where it ranks; seo_ranked_keywords has positions.',
          top: items.slice(0, MODEL_ROWS).map(kwRow),
        }),
      });
    },
    {
      name: 'seo_keywords_for_site',
      description: 'Keywords RELEVANT to a domain, with volume, CPC and search intent: topic ideas drawn from what the site is about. It does not say where the domain ranks; use seo_ranked_keywords for positions.',
      schema: z.object({
        domain: z.string().min(3),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEODomainTechnologiesTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Identifying tech stack for ${domain}...`,
      call: (by) => callDataForSEO('domain_technologies', { target: domain }, by),
      subject: { domain },
      none: { what: 'technology record' },
      card: ([row]) => ({ type: 'seo_domain_tech_card', domain, technologies: row?.technologies }),
      answer: ([row]) => ({ technologies: compactJson(row.technologies ?? {}), last_checked: row.last_visited ?? null }),
    }),
    {
      name: 'seo_domain_technologies',
      description: 'Tech stack identification for any domain — CMS, analytics, CDN, JavaScript frameworks, e-commerce platform, marketing tools. Use for competitive intelligence.',
      schema: z.object({
        domain: z.string().min(3),
      }),
    },
  );
};

export const createSEODomainWhoisTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ domain }) => {
      const bare = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      return seoLookup({ userId, onChunk, ctx }, {
        status: `WHOIS for ${bare}...`,
        call: async (by) => {
          const r = await callDataForSEO('domain_whois', { target: bare }, by);
          // Another domain's record must never be read as this one's.
          if (r.ok && r.data) r.data.items = (r.data.items ?? []).filter((i) => String(i?.domain ?? '').toLowerCase() === bare);
          return r;
        },
        subject: { domain: bare },
        none: { what: 'registration record' },
        card: ([row]) => ({ type: 'seo_whois_card', domain: bare, item: row ?? {} }),
        answer: ([row]) => ({
          registered: row.created_datetime ?? null, expires: row.expiration_datetime ?? null, registrar: clip(row.registrar),
        }),
      });
    },
    {
      name: 'seo_domain_whois',
      description: 'Domain WHOIS data + age + registrar. Useful signal: a 6-month-old domain ranking high probably has artificial backlinks.',
      schema: z.object({ domain: z.string().min(3) }),
    },
  );
};
