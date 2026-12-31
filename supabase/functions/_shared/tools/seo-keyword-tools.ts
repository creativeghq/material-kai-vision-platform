/** Keyword research: what a word is worth, what surrounds it, and how interest moves. */

import { resolveWebsite, type ResolvedWebsite } from '../seo-website.ts';
import { callDataForSEO, callOpportunities } from './dataforseo-dispatch.ts';
import { UNTRUSTED_FIELDS_NOTE } from '../untrusted.ts';
import { kwRow, rankedRow, trendsByTerm } from './seo-readings.ts';
import {
  fail, languageOf, marketOf, MODEL_ROWS, type OnChunk, progress, seoLookup, type SeoWebsiteCtx, tool, z,
} from './seo-tool-kit.ts';

/** The research engine's answer cut down to what the model needs; the card carries the rest. */
function condenseForLLM(data: any): Record<string, any> {
  const ops: any[] = data?.opportunities || [];
  const byType: Record<string, number> = {};
  for (const op of ops) byType[op.type] = (byType[op.type] || 0) + 1;
  const first = (type: string) => ops.find((o) => o.type === type);
  const top = (type: string, n: number) => ops.filter((o) => o.type === type).slice(0, n);

  const ai = first('ai_overview');
  return {
    // Titles, questions and related searches are written by whoever wants to rank (#352 A17).
    _untrusted: UNTRUSTED_FIELDS_NOTE,
    subject: data?.subject_label,
    opportunity_count: ops.length,
    types: byType,
    ai_overview_present: !!ai && ai.source?.snapshot_present !== false,
    ai_overview_brand_mentioned: ai?.source?.brand_mentioned ?? null,
    featured_snippet_held_by: first('featured_snippet')?.source?.current_domain || null,
    knowledge_graph_present: first('knowledge_graph')?.source?.knowledge_graph_present ?? null,
    related_searches: top('related_search', 8).map((o) => o.title),
    top_paa: top('pao_question', 5).map((o) => o.title),
    top_competitors: top('competitor_ranking', 5).map((o) => ({ rank: o.source?.rank, domain: o.source?.domain, title: o.source?.title })),
    top_keywords: top('keyword_opportunity', 8).map((o) => ({
      keyword: o.source?.keyword, volume: o.source?.search_volume, difficulty: o.source?.difficulty, intent: o.source?.intent,
    })),
  };
}

const SUBJECT_TYPES = [
  'keyword_opportunity', 'pao_question', 'ai_overview', 'featured_snippet', 'related_search', 'competitor_ranking',
  'video_carousel', 'news_carousel', 'knowledge_graph', 'paid_competitor', 'shopping_listing',
];

export const createSEOResearchKeywordTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    async ({ keyword, brand_name, aliases, country_code, language_code, homepage_domain, website_id, types, limit_per_type }) => {
      progress(onChunk, `Researching "${keyword}" — fetching live SERP, AI Overview, PAA, related searches, competitors...`);

      let site: ResolvedWebsite | null = ctx?.defaultWebsite ?? null;
      if (website_id && ctx?.supabase && ctx?.workspaceId) {
        site = await resolveWebsite(ctx.supabase, { workspaceId: ctx.workspaceId, explicitWebsiteId: website_id });
        if (!site) return fail('That website is not connected to this workspace.');
      }
      const domain = homepage_domain || site?.domain || undefined;
      const country = marketOf(country_code);
      const language = languageOf(language_code);
      const r = await callOpportunities({
        subject_label: keyword,
        brand_name: brand_name || undefined,
        aliases: aliases?.length ? aliases : undefined,
        language_codes: [language],
        country_codes: [country],
        homepage_domain: domain,
        types: types || [...SUBJECT_TYPES, ...(domain ? ['domain_snapshot'] : [])],
        limit_per_type: limit_per_type ?? 5,
        // Whose spend this is: the session's workspace, never anything the model supplied.
        workspace_id: ctx?.workspaceId ?? undefined,
      }, { user_id: userId, workspace_id: ctx?.workspaceId ?? undefined });
      if (!r.ok) {
        const error = r.error || 'keyword research did not answer';
        progress(onChunk, `SEO research failed: ${error}`);
        return fail(error);
      }

      const summary = condenseForLLM(r.data);

      // Filed so it shows on the website's own SEO page. A failed save never blocks the answer.
      let saved = false;
      if (ctx?.supabase && ctx?.workspaceId) {
        const { error } = await ctx.supabase.from('seo_research_runs').insert({
          user_id: userId,
          workspace_id: ctx.workspaceId,
          website_id: site?.id ?? null,
          kind: 'keyword_research',
          subject: keyword.slice(0, 200),
          request_params: { keyword, country_code: country, language_code: language, homepage_domain: domain ?? null },
          response: r.data ?? null,
          country_code: country,
          language_code: language,
          cost_usd: r.data?.cost_usd ?? null,
          latency_ms: r.data?.latency_ms ?? null,
          success: true,
        });
        saved = !error;
        if (error) console.warn('[seo_research_keyword] research not saved:', error.message);
      }

      onChunk?.({
        type: 'seo_research_card',
        keyword, country, language,
        website_id: site?.id ?? null,
        website_domain: site?.domain ?? null,
        opportunity_count: summary.opportunity_count,
        summary,
        opportunities: r.data?.opportunities || [],
        errors: r.data?.errors || {},
        latency_ms: r.data?.latency_ms,
        timestamp: Date.now(),
      });
      progress(onChunk, `Done — ${summary.opportunity_count} signals across ${Object.keys(summary.types).length} types${site && saved ? ` · filed under ${site.domain}` : ''}.`);

      const failed = Object.keys(r.data?.errors || {});
      return JSON.stringify({
        success: true, keyword, country, language,
        website: site ? { id: site.id, domain: site.domain } : null,
        ...(failed.length ? { not_answered: failed } : {}),
        ...summary,
      });
    },
    {
      name: 'seo_research_keyword',
      description: [
        'Run a full SEO research pass on a single keyword. Returns Google AI Overview text + cited sources, featured snippet, top organic competitors, People Also Ask questions with current top answers, related searches, video / news / shopping carousels, knowledge graph state, paid bidders, and DataForSEO-Labs related keywords with volume + difficulty + search intent.',
        '',
        'Use this when:',
        '  - the user asks "what does Google show for X?" / "research X" / "is X a good keyword?"',
        '  - the user wants to know whether their brand is cited in Google AI Overview for a keyword',
        '  - the user wants to see who currently ranks for a keyword',
        '  - the user is exploring whether to write content for a keyword (vs. generating an article — that\'s create_seo_article)',
        '',
        'Costs credits, like every live SEO lookup.',
      ].join('\n'),
      schema: z.object({
        keyword: z.string().min(1).max(200).describe('The keyword/topic/brand to research, e.g. "recycled concrete aggregates" or "Flobali tiles"'),
        brand_name: z.string().optional().describe('Brand name when known — used as fallback seed if the literal keyword has no SERP data.'),
        aliases: z.array(z.string()).optional().describe('Alternate strings to try if the primary keyword returns empty — e.g. SKU variants, abbreviations, multi-language spellings.'),
        country_code: z.string().length(2).optional().describe('ISO-3166 alpha-2 country code (US, GB, DE, FR, IT, ES, GR, NL, BE, AT, CH, PT, IE, CA, AU, PL, SE, DK, NO, FI, TR, BG, RO, CY). Default: US.'),
        language_code: z.string().min(2).max(5).optional().describe('ISO 639-1 language code, default "en".'),
        homepage_domain: z.string().optional().describe('Brand homepage domain (e.g. "flobali.gr"). Defaults to the connected website\'s domain when omitted. When set, also returns a domain_snapshot card with its search footprint.'),
        website_id: z.string().optional().describe('Connected website id to file this research under and derive the homepage_domain from. Omit to use the workspace\'s default connected website.'),
        types: z.array(z.string()).optional().describe('Subset of opportunity types to return. Default = all subject-driven (11 types + domain_snapshot when a homepage domain is set/derived).'),
        limit_per_type: z.number().int().min(1).max(20).optional().describe('Max items per opportunity type, default 5.'),
      }),
    },
  );
};

export const createSEOKeywordDifficultyTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Bulk-scoring difficulty for ${keywords.length} keywords...`,
        call: (by) => callDataForSEO('labs_bulk_keyword_difficulty', { keywords, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { market },
        none: { what: 'difficulty scores' },
        card: (items) => ({ type: 'seo_keyword_difficulty_card', keywords_requested: keywords.length, items_returned: items.length, items, country: market }),
        answer: (items) => ({
          count: items.length,
          top10: items.slice(0, 10).map((i) => ({ keyword: i.keyword, difficulty: i.keyword_difficulty ?? null })),
        }),
      });
    },
    {
      name: 'seo_keyword_difficulty',
      description: 'Bulk-score SEO ranking difficulty (0-100) for up to 1000 keywords in one call. Use for prioritising which keywords to target first.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(1000).describe('Keywords to score.'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOKeywordSuggestionsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Expanding "${keyword}" via Keyword Suggestions...`,
        call: (by) => callDataForSEO('labs_keyword_suggestions', { keyword, country_code: market, language_code: languageOf(language_code), limit: limit ?? 50 }, by),
        subject: { seed: keyword, market },
        none: { what: 'keyword suggestions' },
        card: (items) => ({
          type: 'seo_keywords_card', seed: keyword, source: 'suggestions', country: market,
          items: items.map((i) => {
            const row = kwRow(i);
            return {
              keyword: row.keyword,
              keyword_data: {
                keyword: row.keyword,
                keyword_info: { search_volume: row.volume, cpc: row.cpc, competition: (i.keyword_data ?? i).keyword_info?.competition ?? null },
                keyword_properties: { keyword_difficulty: row.difficulty },
              },
            };
          }),
        }),
        answer: (items) => ({ count: items.length, top10: items.slice(0, 10).map(kwRow) }),
      });
    },
    {
      name: 'seo_keyword_suggestions',
      description: 'Phrase-match keyword expansion. Returns up to 1000 keywords containing the seed phrase, with volume and competition. Use when DataForSEO Related Keywords returned empty (niche brands).',
      schema: z.object({
        keyword: z.string().min(1).describe('Seed phrase.'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      }),
    },
  );
};

export const createSEOSearchIntentTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, language_code }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Classifying intent for ${keywords.length} keywords...`,
      call: (by) => callDataForSEO('labs_search_intent', { keywords, language_code: languageOf(language_code) }, by),
      subject: {},
      none: { what: 'intent' },
      card: (items) => ({ type: 'seo_intent_card', items }),
      answer: (items) => ({
        count: items.length,
        sample: items.slice(0, MODEL_ROWS).map((i) => ({ keyword: i.keyword, intent: i.keyword_intent?.label ?? null })),
      }),
    }),
    {
      name: 'seo_search_intent',
      description: 'Bulk-classify keyword intent (informational / navigational / commercial / transactional). Use to decide article format — informational keywords want guides; transactional keywords want product pages.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(1000),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOKeywordOverviewTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Keyword overview for ${keywords.length} keywords...`,
        call: (by) => callDataForSEO('labs_keyword_overview', { keywords, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { market },
        none: { what: 'keyword data' },
        card: (items) => ({ type: 'seo_keyword_overview_card', items }),
        answer: (items) => ({ count: items.length, sample: items.slice(0, MODEL_ROWS).map(kwRow) }),
      });
    },
    {
      name: 'seo_keyword_overview',
      description: 'Single-call keyword overview: volume, KD, intent, CPC, competition, monthly searches history. Bulk up to 700 keywords.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(700),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOKeywordIdeasTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Keyword ideas for ${keywords.join(', ')}...`,
        call: (by) => callDataForSEO('labs_keyword_ideas', { keywords, country_code: market, language_code: languageOf(language_code), limit: limit ?? 100 }, by),
        subject: { market },
        none: { what: 'keyword ideas' },
        card: (items) => ({ type: 'seo_keyword_ideas_card', seeds: keywords, items }),
        answer: (items) => ({ count: items.length, top: items.slice(0, MODEL_ROWS).map(kwRow) }),
      });
    },
    {
      name: 'seo_keyword_ideas',
      description: 'Keyword expansion — ideas semantically related to seed keywords, with volume + difficulty. Broader than phrase-match suggestions. Use to build a topic cluster.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(200),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEORelatedKeywordsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keyword, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Related keywords for "${keyword}"...`,
        call: (by) => callDataForSEO('labs_related_keywords', { keyword, country_code: market, language_code: languageOf(language_code), limit: limit ?? 100 }, by),
        subject: { keyword, market },
        none: { what: 'related keywords' },
        card: (items) => ({ type: 'seo_related_keywords_card', keyword, items }),
        answer: (items) => ({ count: items.length, top: items.slice(0, MODEL_ROWS).map(kwRow) }),
      });
    },
    {
      name: 'seo_related_keywords',
      description: 'The Google "related searches" expansion tree for a seed keyword (depth-based), with volume. Use for intent mapping and FAQ discovery.',
      schema: z.object({
        keyword: z.string().min(1),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEOSearchVolumeTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, country_code, language_code }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Search volume + CPC for ${keywords.length} keywords...`,
        call: (by) => callDataForSEO('kw_google_ads_search_volume', { keywords, country_code: market, language_code: languageOf(language_code) }, by),
        subject: { market },
        none: { what: 'search volume' },
        card: (items) => ({ type: 'seo_search_volume_card', items }),
        answer: (items) => ({
          count: items.length,
          sample: items.slice(0, MODEL_ROWS).map((i) => ({
            keyword: i.keyword, volume: i.search_volume ?? null, cpc: i.cpc ?? null, competition: i.competition ?? null,
          })),
        }),
      });
    },
    {
      name: 'seo_search_volume',
      description: 'Real Google Ads search volume + CPC + competition for up to 1000 keywords. GSC has NONE of this — it only reports YOUR impressions. Use to turn GSC striking-distance into a prioritised, revenue-weighted list.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(1000),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOAIKeywordVolumeTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, language_code }) => seoLookup({ userId, onChunk, ctx }, {
      status: `AI keyword volume for ${keywords.length} keywords...`,
      call: (by) => callDataForSEO('ai_keyword_search_volume', { keywords, language_code: languageOf(language_code) }, by),
      subject: {},
      none: { what: 'AI search volume' },
      card: (items) => ({ type: 'seo_ai_keyword_volume_card', items }),
      answer: (items) => ({
        count: items.length,
        top: items.slice(0, MODEL_ROWS).map((i) => ({ keyword: i.keyword ?? null, ai_search_volume: i.ai_search_volume ?? null })),
      }),
    }),
    {
      name: 'seo_ai_keyword_volume',
      description: 'LLM-search keyword volume — how often this query is asked of AI engines (ChatGPT, Claude, Gemini, Perplexity). Different from Google Ads volume.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(1000),
        language_code: z.string().optional(),
      }),
    },
  );
};

export const createSEOGoogleTrendsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ keywords, country_code, time_range }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Google Trends for ${keywords.join(', ')}...`,
        call: (by) => callDataForSEO('kw_google_trends_explore', { keywords, country_code: market, time_range: time_range || 'past_12_months' }, by),
        subject: { market },
        none: { what: 'trend data' },
        card: (items) => {
          const terms = trendsByTerm(items, keywords);
          return {
            type: 'seo_trends_card', keywords, country: market,
            terms: terms.map(({ keyword, average, series }) => ({ keyword, average, last: series[series.length - 1]?.v ?? null })),
            trend: terms[0]?.series ?? [],
          };
        },
        answer: (items) => ({
          scale: 'Google Trends relative interest, 0-100 within this query',
          trend: trendsByTerm(items, keywords).map(({ keyword, average, series }) => ({
            keyword, average, points: series.length,
            first: series[0] ?? null, last: series[series.length - 1] ?? null,
            peak: series.reduce<{ date: string | null; v: number } | null>((m, p) => (!m || p.v > m.v ? p : m), null),
            last_points: series.slice(-6),
          })),
        }),
      });
    },
    {
      name: 'seo_google_trends',
      description: 'Google Trends interest-over-time for up to 5 keywords. Use to spot rising/falling interest.',
      schema: z.object({
        keywords: z.array(z.string()).min(1).max(5),
        country_code: z.string().length(2).optional(),
        time_range: z.enum(['past_hour', 'past_4_hours', 'past_day', 'past_7_days', 'past_30_days', 'past_90_days', 'past_12_months', 'past_5_years']).optional().describe('Default past_12_months.'),
      }),
    },
  );
};

export const createSEOAmazonAsinTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ asin, country_code, language_code, limit }) => {
      const market = marketOf(country_code);
      return seoLookup({ userId, onChunk, ctx }, {
        status: `Amazon ASIN keywords for ${asin}...`,
        call: (by) => callDataForSEO('labs_amazon_ranked_keywords', { asin, country_code: market, language_code: languageOf(language_code), limit: limit ?? 50 }, by),
        subject: { asin, market },
        none: { what: 'ranked keywords' },
        card: (items) => ({ type: 'seo_amazon_asin_card', asin, items }),
        answer: (items) => ({ count: items.length, top: items.slice(0, MODEL_ROWS).map(rankedRow) }),
      });
    },
    {
      name: 'seo_amazon_asin',
      description: 'Amazon SEO — list every keyword an ASIN ranks for, with rank and volume. Use for Amazon listing optimization.',
      schema: z.object({
        asin: z.string().describe('Amazon Standard Identification Number, e.g. B07ZPKBL9V'),
        country_code: z.string().length(2).optional(),
        language_code: z.string().optional(),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEOAppKeywordsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ store, app_id, limit }) => seoLookup({ userId, onChunk, ctx }, {
      status: `${store} keywords for ${app_id}...`,
      call: (by) => callDataForSEO('labs_app_keywords', { store, app_id, limit: limit ?? 50 }, by),
      subject: { store, app_id, market: 'US' },
      none: { what: 'ranked keywords' },
      card: (items) => ({ type: 'seo_app_keywords_card', store, app_id, items }),
      answer: (items) => ({ count: items.length, top: items.slice(0, MODEL_ROWS).map(rankedRow) }),
    }),
    {
      name: 'seo_app_keywords',
      description: 'Mobile-app SEO — keywords a Google Play / Apple App Store app ranks for in the United States, the only market the source covers. Use for ASO (App Store Optimization).',
      schema: z.object({
        store: z.enum(['google_play', 'app_store']),
        app_id: z.string().describe('Bundle ID for App Store or package name for Google Play.'),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};
