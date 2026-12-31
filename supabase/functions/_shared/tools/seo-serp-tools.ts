/** What search engines, maps, video, review sites and AI assistants show for a query. */

import { callDataForSEO, callSEOAgentRoute } from './dataforseo-dispatch.ts';
import { UNTRUSTED_FIELDS_NOTE, wrapUntrusted } from '../untrusted.ts';
import { clip, compactJson, isOwnListing, readAiAnswer } from './seo-readings.ts';
import { languageOf, marketOf, MODEL_ROWS, type OnChunk, seoLookup, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';

const countByType = (items: any[]) => {
  const types: Record<string, number> = {};
  for (const i of items) {
    const type = String(i.type || 'other').toLowerCase();
    types[type] = (types[type] || 0) + 1;
  }
  return types;
};

export const createSEOSerpAuditTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code, depth }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Fetching live SERP for "${keyword}"...`,
        call: (by) => callDataForSEO('serp_google_organic', { keyword, country_code: market, language_code: languageOf(language_code), depth: depth ?? 30 }, by),
        subject: { keyword, market },
        none: { what: 'results page' },
        card: (items) => ({
          type: 'seo_serp_audit_card', keyword, country: market,
          items: items.map((i) => ({ type: i.type, rank_absolute: i.rank_absolute ?? null, domain: i.domain ?? null, url: i.url ?? null })),
          types_summary: countByType(items),
        }),
        answer: (items) => ({
          _untrusted: UNTRUSTED_FIELDS_NOTE,
          item_count: items.length, types: countByType(items),
          top_organic: items.filter((i) => i.type === 'organic').slice(0, 10).map((i) => ({
            rank: i.rank_absolute ?? i.rank_group, domain: i.domain, title: clip(i.title), url: i.url,
          })),
        }),
      });
    },
    {
      name: 'seo_serp_audit',
      description: 'Fetch the raw, complete Google SERP for one keyword — every block type (organic, PAA, AI Overview, featured snippet, related searches, video, news, knowledge graph, paid, shopping). Most granular research tool.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        depth: z.number().int().min(10).max(100).optional(),
      }),
    },
  );
};

export const createSEOBrandSearchAuditTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ brand_name, country_code, language_code }) => {
      const market = marketOf(country_code);
      const read = (items: any[]) => ({
        knowledgePanel: items.some((i) => i.type === 'knowledge_graph'),
        aiOverview: items.some((i) => i.type === 'ai_overview'),
        paid: items.filter((i) => i.type === 'paid').map((i) => i.domain ?? null),
        organic: items.filter((i) => i.type === 'organic').slice(0, 10).map((i) => ({
          title: i.title ?? null, domain: i.domain ?? null, url: i.url ?? null,
          own: isOwnListing(i.domain, brand_name, ctx?.defaultWebsite?.domain),
        })),
      });
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Brand-search audit for "${brand_name}"...`,
        call: (attribution) => callSEOAgentRoute('brand-search-audit', { brand_name, country_code: market, language_code: languageOf(language_code), attribution }),
        subject: { brand_name, market },
        none: { what: 'results page' },
        card: (items) => {
          const page = read(items);
          return {
            type: 'seo_brand_audit_card', brand_name,
            kp_present: page.knowledgePanel, ai_overview_present: page.aiOverview, organic_top: page.organic,
          };
        },
        answer: (items) => {
          const page = read(items);
          return {
            _untrusted: UNTRUSTED_FIELDS_NOTE,
            knowledge_panel: page.knowledgePanel, ai_overview: page.aiOverview,
            paid_bidders: page.paid,
            own_listings: page.organic.filter((o) => o.own).map((o) => o.url),
            other_listings: page.organic.filter((o) => !o.own).map((o) => ({ title: clip(o.title), domain: o.domain })),
            own_rule: 'A listing counts as own when its domain carries the brand name or is the connected website. Social profiles and directories are listed as other.',
          };
        },
      });
    },
    {
      name: 'seo_brand_search_audit',
      description: 'Brand-search SERP audit for "{brand}" query. Surfaces Knowledge Panel state, AI Overview brand mention, which top listings are the brand\'s own, and any paid bids on own brand name.',
      schema: z.object({
        brand_name: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOHistoricalSerpsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const snapshot = (s: any) => ({
    datetime: s.datetime ?? s.date ?? null,
    se_results_count: s.se_results_count ?? null,
    top: (Array.isArray(s.items) ? s.items : [])
      .filter((x: any) => x?.type === 'organic').slice(0, 10)
      .map((x: any) => ({ rank: x.rank_absolute ?? x.rank_group ?? null, domain: x.domain ?? null })),
  });
  return tool(
    ({ keyword, country_code, language_code, date_from, date_to }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Historical SERP for "${keyword}"...`,
        call: (by) => callDataForSEO('labs_historical_serps', {
          keyword, country_code: market, language_code: languageOf(language_code), date_from: date_from || null, date_to: date_to || null,
        }, by),
        subject: { keyword, market },
        none: { what: 'past results pages' },
        card: (items) => ({ type: 'seo_historical_serps_card', keyword, items: items.map(snapshot) }),
        answer: (items) => ({ snapshot_count: items.length, snapshots: items.slice(0, 12).map(snapshot) }),
      });
    },
    {
      name: 'seo_historical_serps',
      description: 'Historical SERP snapshots for a keyword. Track how positions changed over time — who lost rank, who gained.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        date_from: z.string().optional().describe('YYYY-MM-DD'),
        date_to: z.string().optional().describe('YYYY-MM-DD'),
      }),
    },
  );
};

export const createSEOYouTubeSearchTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `YouTube search for "${keyword}"...`,
        call: (by) => callDataForSEO('serp_youtube_organic', { keyword, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_youtube_card', keyword, items }),
        answer: (items) => ({
          _untrusted: UNTRUSTED_FIELDS_NOTE,
          count: items.length,
          top: items.slice(0, 5).map((v) => ({ title: v.title, channel: v.channel_name ?? null, views: v.views_count ?? null, url: v.url })),
        }),
      });
    },
    {
      name: 'seo_youtube_search',
      description: 'YouTube organic search — top videos for a keyword with view counts and channel. Use for video-SEO research.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOLocalPackTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Checking local pack for "${keyword}"...`,
        call: (by) => callDataForSEO('serp_google_local_finder', { keyword, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_local_pack_card', keyword, items }),
        answer: (items) => ({
          count: items.length,
          top3: wrapUntrusted('local pack listings', JSON.stringify(items.slice(0, 3).map((p) => ({
            title: p.title, details: clip(p.description), rating: p.rating?.value, reviews: p.rating?.votes_count,
          })))),
        }),
      });
    },
    {
      name: 'seo_local_pack',
      description: 'Google Maps 3-pack for a keyword in a specific country. Use for local-SEO research — does the brand show up for "X near me"?',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOGoogleMapsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Google Maps results for "${keyword}"...`,
        call: (by) => callDataForSEO('serp_google_maps', { keyword, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_google_maps_card', keyword, items }),
        answer: (items) => ({
          _untrusted: UNTRUSTED_FIELDS_NOTE,
          count: items.length,
          top: items.slice(0, 5).map((p) => ({ title: p.title, rating: p.rating?.value, reviews: p.rating?.votes_count, address: p.address })),
        }),
      });
    },
    {
      name: 'seo_google_maps',
      description: 'Google Maps organic results for a keyword (fuller than the 3-pack local finder) — titles, ratings, review counts, addresses. Local-SEO ranking view.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOGbpInfoTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Google Business Profile for "${keyword}"...`,
        call: (by) => callDataForSEO('business_google_my_business_info', { keyword, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { keyword, market },
        none: { what: 'business profile', hint: 'Google shows no profile for this name in this market. Try the exact business name or another country_code.' },
        card: ([row]) => ({ type: 'seo_gbp_info_card', keyword, item: row ?? {} }),
        answer: ([row]) => ({
          profile: wrapUntrusted('google business profile', JSON.stringify({
            title: row.title, rating: row.rating?.value, reviews: row.rating?.votes_count, category: row.category, address: row.address,
          })),
        }),
      });
    },
    {
      name: 'seo_gbp_info',
      description: 'Google Business Profile snapshot for a business name/brand — rating, review count, category, hours, attributes. Local reputation + listing health.',
      schema: z.object({
        keyword: z.string().min(1).describe('Business name or brand.'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOAiOverviewTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Asking Google AI Mode about "${keyword}"...`,
        call: (by) => callDataForSEO('serp_google_ai_summary', { keyword, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_ai_overview_card', keyword, ...readAiAnswer(items) }),
        answer: (items) => {
          const { text, sources } = readAiAnswer(items);
          return {
            _untrusted: UNTRUSTED_FIELDS_NOTE,
            present: !!text || sources.length > 0,
            answer_excerpt: clip(text, 600),
            cited_sources: sources.slice(0, MODEL_ROWS).map((s) => ({ ...s, title: clip(s.title) })),
          };
        },
      });
    },
    {
      name: 'seo_ai_overview',
      description: 'Google AI Mode answer + cited sources for a keyword. Use to check whether the brand/site is cited in Google\'s generative answer, and who is.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOLlmMentionsSearchTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const mention = (i: any) => ({
    question: i.question ?? null, platform: i.platform ?? null, model: i.model_name ?? null,
    ai_search_volume: i.ai_search_volume ?? null,
    sources: (Array.isArray(i.sources) ? i.sources : []).map((s: any) => ({ title: s?.title ?? null, domain: s?.domain ?? null, url: s?.url ?? null })),
  });
  return tool(
    ({ keyword, language_code }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Searching LLM mentions for "${keyword}"...`,
      call: (by) => callDataForSEO('ai_llm_mentions_search', { keyword, language_code: languageOf(language_code) }, by),
      subject: { keyword },
      card: (items) => ({ type: 'seo_llm_mentions_card', keyword, items: items.map(mention) }),
      answer: (items) => ({
        _untrusted: UNTRUSTED_FIELDS_NOTE,
        count: items.length,
        top: items.slice(0, MODEL_ROWS).map(mention).map((m) => ({
          ...m, question: clip(m.question, 150), sources: m.sources.slice(0, 5).map((s: any) => s.domain ?? s.url),
        })),
      }),
    }),
    {
      name: 'seo_llm_mentions_search',
      description: 'DataForSEO native LLM-mention search. Returns pages and domains LLMs cite when answering questions related to the keyword. Different from our own probe matrix — this aggregates DataForSEO\'s LLM crawl corpus.',
      schema: z.object({
        keyword: z.string().min(1),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOContentSentimentTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const distribution = (row: any) => {
    const d = row?.positive_connotation_distribution;
    return d ? {
      positive: d.positive?.total_count ?? 0, neutral: d.neutral?.total_count ?? 0, negative: d.negative?.total_count ?? 0,
    } : null;
  };
  return tool(
    ({ keyword }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Analysing sentiment around "${keyword}"...`,
      call: async (by) => {
        const r = await callDataForSEO('content_sentiment_analysis', { keyword }, by);
        if (r.ok && r.data) r.data.items = (r.data.items ?? []).filter((i) => distribution(i));
        return r;
      },
      subject: { keyword },
      none: { what: 'pages mentioning this term' },
      card: ([row]) => ({ type: 'seo_sentiment_card', keyword, distribution: distribution(row) }),
      answer: ([row]) => ({ pages_by_sentiment: distribution(row) }),
    }),
    {
      name: 'seo_content_sentiment',
      description: 'Sentiment distribution (positive / negative / neutral) across all web mentions of a keyword. Different from LLM-mentions — this is the open-web text corpus.',
      schema: z.object({
        keyword: z.string().min(1),
      }),
    },
  );
};

export const createSEOTrustpilotSearchTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Trustpilot search for "${keyword}"...`,
        call: (by) => callDataForSEO('business_trustpilot_search', { keyword, country_code: market }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_trustpilot_search_card', keyword, items }),
        answer: (items) => ({
          count: items.length,
          top: items.slice(0, 5).map((i) => ({ domain: i.domain, rating: i.rating, reviews: i.reviews_count })),
        }),
      });
    },
    {
      name: 'seo_trustpilot_search',
      description: 'Find Trustpilot business listings for a search term. Returns ratings + review counts. Use for reputation research.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
      }),
    },
  );
};

export const createSEOPinterestSearchTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Pinterest search for "${keyword}"...`,
        call: (by) => callDataForSEO('business_pinterest', { keyword, country_code: market }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_pinterest_card', keyword, items }),
        answer: (items) => ({
          _untrusted: UNTRUSTED_FIELDS_NOTE,
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({ title: clip(i.title) ?? clip(i.description, 80), author: i.author ?? null, url: i.url ?? null })),
        }),
      });
    },
    {
      name: 'seo_pinterest_search',
      description: 'Pinterest pin/board search for a keyword. Surfaces visual-trend signal — what aesthetic dominates the topic on Pinterest.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
      }),
    },
  );
};

export const createSEORedditSearchTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Reddit search for "${keyword}"...`,
        call: (by) => callDataForSEO('business_reddit', { keyword, country_code: market }, by),
        subject: { keyword, market },
        card: (items) => ({ type: 'seo_reddit_card', keyword, items }),
        answer: (items) => ({
          _untrusted: UNTRUSTED_FIELDS_NOTE,
          count: items.length,
          top: items.slice(0, MODEL_ROWS).map((i) => ({ title: clip(i.title), subreddit: i.subreddit ?? null, url: i.url ?? null })),
        }),
      });
    },
    {
      name: 'seo_reddit_search',
      description: 'Reddit thread search for a keyword. Surfaces real user discussion + pain points — useful for FAQ and "real questions people ask" research.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
      }),
    },
  );
};

export const createSEODataForSEOCallTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ kind, params }) => seoLookup({ userId, onChunk, ctx }, {
      status: `DataForSEO call: ${kind}...`,
      call: (by) => callDataForSEO(kind, params || {}, by),
      subject: { kind },
      card: (items, data) => ({ type: 'seo_dataforseo_raw_card', kind, items, cost_usd: data.cost_usd, latency_ms: data.latency_ms }),
      answer: (items, data) => ({
        item_count: items.length, cost_usd: data.cost_usd,
        sample: wrapUntrusted('dataforseo response sample', JSON.stringify(compactJson(items.slice(0, 3)))),
      }),
    }),
    {
      name: 'seo_dataforseo_call',
      description: 'ESCAPE HATCH — call any DataForSEO endpoint by name when no specific tool fits. Valid kinds: serp_google_organic, serp_youtube_organic, labs_related_keywords, labs_keyword_overview, labs_subdomains, labs_relevant_pages, labs_historical_serps, labs_categories_for_domain, kw_google_trends_explore, kw_clickstream_search_volume, content_search, content_phrase_trends, domain_whois, domain_domains_by_technology, business_pinterest, business_reddit, business_listings_search, app_data_search, etc. AI Optimization (generative-engine visibility): ai_llm_response (ask an engine directly, web_search on), ai_llm_scraper (the real chatgpt.com/gemini surface), ai_llm_models, ai_keyword_search_volume (how often a term is asked of AI, not Google), and the LLM Mentions corpus — ai_llm_mentions_search, ai_llm_mentions_aggregated_metrics, ai_llm_mentions_multi_target_metrics, ai_llm_mentions_top_pages, ai_llm_mentions_top_domains, ai_llm_mentions_top_brands, ai_llm_mentions_top_brand_categories, ai_llm_mentions_historical, ai_llm_mentions_timeseries_delta, ai_llm_mentions_timeseries_new_lost (each takes lite:true for the cheaper counts-only tier). (full list at /docs/seo-agent-tools-reference.md). Pass params matching the underlying endpoint signature.',
      schema: z.object({
        kind: z.string().describe('Method name on the DataForSEO unified client (see description for the catalog).'),
        params: z.record(z.any()).optional().describe('Parameters forwarded to the endpoint.'),
      }),
    },
  );
};
