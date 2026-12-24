/**
 * DataForSEO API Client
 *
 * Handles all DataForSEO API calls for the SEO pipeline.
 * Uses Basic Auth (base64(login:password)) — the only auth method DataForSEO supports.
 *
 * Environment variables:
 *   - DATAFORSEO_LOGIN
 *   - DATAFORSEO_PASSWORD
 */

import { normalizeGotoInPlace } from './seo/serp-goto.ts';
import { POISON_CHECK_USD, serpLiveAdvancedUsd } from './seo/serp-price.ts';
import type {
  KeyTerm,
  KeywordCluster,
  KeywordResearchResult,
  CompetitorData,
  SerpFeatures,
  ContentLandscapeSummary,
} from './seo-types.ts';

const DATAFORSEO_BASE_URL = 'https://api.dataforseo.com/v3';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1_000;
/** A funded account still gets ~1 in 5 calls refused with 402 (measured 2026-10-10); refusals are free. */
const RETRYABLE_HTTP = new Set([402, 429, 503]);

/** What ChatGPT users get today: gpt-4.1-mini (2025) missed us on supplier questions gpt-6.2 cites us for. */
export const CHATGPT_ANSWER_MODEL = 'gpt-6.2-sol';
export const PERPLEXITY_ANSWER_MODEL = 'sonar';

export interface LlmAnswer {
  text: string;
  references: { url: string; domain: string; title: string }[];
}

/** Every source an AI Mode answer cites: Google attaches them to the answer AND to each paragraph of it. */
export function aiModeReferences(items: any[]): { url: string; domain: string; title: string; source?: string }[] {
  const out: { url: string; domain: string; title: string; source?: string }[] = [];
  const seen = new Set<string>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    for (const r of Array.isArray(node.references) ? node.references : []) {
      const url = withoutTracking(String(r?.url || '')).split('#')[0];
      const domain = String(r?.domain || '');
      const key = url || (domain && `${domain}|${r?.title ?? ''}`);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ url, domain, title: String(r?.title || ''), ...(r?.source ? { source: String(r.source) } : {}) });
    }
    for (const child of Array.isArray(node.items) ? node.items : []) walk(child);
  };
  for (const item of items) walk(item);
  return out.slice(0, 60);
}

function withoutTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (k.startsWith('utm_')) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return '';
  }
}

/** A failure the upstream already decided; retrying it only spends money again. */
class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

/**
 * DataForSEO reports failure inside a 200 response. Returns a message when the top-level or any
 * per-task status is an error, `null` when everything succeeded.
 * 20000 = Ok, 20100 = Task Created. 30000+ is a failure of some kind; 40000+ is a hard error.
 */
function taskStatusError(endpoint: string, json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const d = json as Record<string, any>;

  const bad = (code: unknown): boolean => {
    const n = Number(code);
    return Number.isFinite(n) && n >= 30000;
  };

  if (bad(d.status_code)) {
    return `DataForSEO ${endpoint} failed (status ${d.status_code}): ${d.status_message ?? 'no message'}`;
  }
  const tasks = Array.isArray(d.tasks) ? d.tasks : [];
  for (const t of tasks) {
    if (bad(t?.status_code)) {
      return `DataForSEO ${endpoint} task failed (status ${t.status_code}): ${t.status_message ?? 'no message'}`;
    }
  }
  // `tasks_error` is the count DataForSEO puts alongside `tasks_count`; a non-zero value with no
  // per-task code still means part of what we paid for did not run.
  if (Number(d.tasks_error) > 0) {
    return `DataForSEO ${endpoint} reported ${d.tasks_error} failed task(s) of ${d.tasks_count ?? '?'}`;
  }
  return null;
}

export class DataForSEOClient {
  private authHeader: string;
  /** USD the provider reported across every call this instance made; the caller bills it. */
  spentUsd = 0;
  /** Calls whose response carried no cost — the caller must not settle below its ceiling. */
  unpricedCalls = 0;

  constructor(login: string, password: string) {
    this.authHeader = 'Basic ' + btoa(`${login}:${password}`);
  }

  // ── Main research method: runs 6 API calls in parallel ──
  async researchKeyword(
    targetKeyword: string,
    topic: string,
    locationCode: number = 2840,
    languageCode: string = 'en',
  ): Promise<KeywordResearchResult> {
    const startTime = Date.now();
    console.log(`[dataforseo] Starting research for "${targetKeyword}" (location: ${locationCode}, language: ${languageCode})`);

    // Run all 6 API calls in parallel
    const [
      keywordsForKeywordsResult,
      relatedKeywordsResult,
      bulkDifficultyResult,
      serpAdvancedResult,
      serpRegularResult,
      contentAnalysisResult,
    ] = await Promise.allSettled([
      // 1. Keyword expansion + volume/CPC
      this.getKeywordsForKeywords(targetKeyword, locationCode, languageCode),
      // 2. Semantically related keywords
      this.getRelatedKeywords(targetKeyword, locationCode, languageCode),
      // 3. Bulk keyword difficulty (will be populated after we have keyword list)
      Promise.resolve([]), // placeholder — we'll batch KD after merging keywords
      // 4. People Also Ask questions
      this.getSerpAdvanced(targetKeyword, locationCode, languageCode),
      // 5. Top 10 SERP competitors
      this.getSerpRegular(targetKeyword, locationCode, languageCode),
      // 6. Content landscape analysis
      this.getContentAnalysis(targetKeyword, languageCode),
    ]);

    // Extract results (graceful handling of failures)
    const expandedKeywords = keywordsForKeywordsResult.status === 'fulfilled'
      ? keywordsForKeywordsResult.value
      : [];
    const relatedKeywords = relatedKeywordsResult.status === 'fulfilled'
      ? relatedKeywordsResult.value
      : [];
    const serpAdvancedData = serpAdvancedResult.status === 'fulfilled'
      ? serpAdvancedResult.value
      : { questions: [], serpFeatures: { hasAiOverview: false, aiOverviewSources: [], hasFeaturedSnippet: false, featuredSnippetType: null, featuredSnippetContent: null, hasKnowledgeGraph: false, hasPeopleAlsoAsk: false, serpFeatureTypes: [] } as SerpFeatures };
    const paaQuestions = serpAdvancedData.questions;
    const serpFeatures = serpAdvancedData.serpFeatures;
    const rawSerpCompetitors = serpRegularResult.status === 'fulfilled'
      ? serpRegularResult.value
      : [];
    const contentLandscapeRaw = contentAnalysisResult.status === 'fulfilled'
      ? contentAnalysisResult.value
      : [];

    // Enrich competitors with Content Analysis data (word count, domain rank, content score)
    const serpCompetitors = this.enrichCompetitorsFromContentAnalysis(rawSerpCompetitors, contentLandscapeRaw);

    // Build content landscape summary for statistics
    const contentLandscape = this.buildContentLandscape(contentLandscapeRaw);

    // Log failures
    const results = [
      keywordsForKeywordsResult, relatedKeywordsResult, bulkDifficultyResult,
      serpAdvancedResult, serpRegularResult, contentAnalysisResult,
    ];
    const names = [
      'keywords_for_keywords', 'related_keywords', 'bulk_difficulty',
      'serp_advanced', 'serp_regular', 'content_analysis',
    ];
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        console.error(`[dataforseo] ${names[i]} failed:`, r.reason?.message || r.reason);
      }
    });

    // Merge and deduplicate keywords
    const allKeywords = this.mergeKeywords(expandedKeywords, relatedKeywords);

    // Get keyword difficulty scores for top keywords
    const topKeywordTerms = allKeywords.slice(0, 100).map((k) => k.term);
    let difficultyMap: Record<string, number> = {};
    if (topKeywordTerms.length > 0) {
      try {
        difficultyMap = await this.getBulkKeywordDifficulty(
          topKeywordTerms,
          locationCode,
          languageCode,
        );
      } catch (err) {
        console.error('[dataforseo] bulk_keyword_difficulty failed:', err);
      }
    }

    // Enrich keywords with difficulty scores and calculate opportunity
    const enrichedKeywords = allKeywords.map((kw) => ({
      ...kw,
      keywordDifficulty: difficultyMap[kw.term] ?? null,
      opportunityScore: this.calculateOpportunityScore(
        kw.searchVolume,
        kw.competition,
        difficultyMap[kw.term] ?? 50,
      ),
    }));

    // Sort by opportunity score
    enrichedKeywords.sort((a, b) => b.opportunityScore - a.opportunityScore);

    // Build keyword clusters
    const clusters = this.buildClusters(enrichedKeywords, targetKeyword);

    // Find recommended primary and secondaries
    const recommendedPrimary = enrichedKeywords.find(
      (k) => k.term.toLowerCase() === targetKeyword.toLowerCase(),
    ) || enrichedKeywords[0];

    const recommendedSecondaries = enrichedKeywords
      .filter((k) => k.term.toLowerCase() !== targetKeyword.toLowerCase())
      .slice(0, 10);

    // Extract competitor headings for gap analysis
    const gapOpportunities = this.extractContentGaps(serpCompetitors, contentLandscapeRaw);

    const totalVolume = enrichedKeywords.reduce(
      (sum, k) => sum + k.searchVolume,
      0,
    );

    console.log(
      `[dataforseo] Research complete in ${Date.now() - startTime}ms: ` +
      `${enrichedKeywords.length} keywords, ${serpCompetitors.length} competitors, ${paaQuestions.length} PAA questions`,
    );

    return {
      topic,
      targetKeyword,
      clusters,
      serpInsights: serpCompetitors,
      recommendedPrimary,
      recommendedSecondaries,
      totalAddressableVolume: totalVolume,
      contentGapOpportunities: gapOpportunities,
      paaQuestions,
      serpFeatures,
      contentLandscape,
      researchedAt: new Date().toISOString(),
    };
  }

  /**
   * Keyword ideas around ONE seed — expansion + semantically related, merged and
   * sorted by volume. Two calls, no SERP, no difficulty: the light form of
   * `researchKeyword` for "what should this page also be about", where the reader
   * wants a list to pick from, not a report.
   */
  async keywordIdeas(
    seed: string,
    locationCode: number,
    languageCode: string,
    limit = 60,
  ): Promise<{ items: KeyTerm[]; costUsd: number | null }> {
    // The provider prices each task in its response (`tasks[].cost`); the spend gate settles
    // against that figure, so it is read here rather than discarded the way the research
    // helpers do. A response with no cost settles at the ceiling and is logged as a defect.
    const taskCost = (data: any): number | null => {
      const c = Number(data?.tasks?.[0]?.cost);
      return Number.isFinite(c) ? c : null;
    };
    const [expanded, related] = await Promise.allSettled([
      this.apiCall('/keywords_data/google_ads/keywords_for_keywords/live', [{
        keywords: [seed], location_code: locationCode, language_code: languageCode,
        sort_by: 'relevance', include_adult_keywords: false,
      }]),
      this.apiCall('/dataforseo_labs/google/related_keywords/live', [{
        keyword: seed, location_code: locationCode, language_code: languageCode, limit: 100,
      }]),
    ]);
    if (expanded.status === 'rejected' && related.status === 'rejected') {
      throw expanded.reason instanceof Error ? expanded.reason : new Error(String(expanded.reason));
    }
    const expandedItems: KeyTerm[] = expanded.status === 'fulfilled'
      ? (expanded.value?.tasks?.[0]?.result || []).map((item: any) => this.parseKeyTerm(item))
      : [];
    const relatedItems: KeyTerm[] = related.status === 'fulfilled'
      ? (related.value?.tasks?.[0]?.result?.[0]?.items || []).map((item: any) => ({
          ...this.parseKeyTerm(item.keyword_data || item),
          term: item.keyword || item.keyword_data?.keyword || '',
        }))
      : [];
    const costs = [expanded, related]
      .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
      .map((r) => taskCost(r.value));
    const costUsd = costs.some((c) => c == null)
      ? null
      : costs.reduce<number>((s, c) => s + (c ?? 0), 0);
    const items = this.mergeKeywords(expandedItems, relatedItems)
      .filter((k) => k.term)
      .sort((a, b) => (b.searchVolume || 0) - (a.searchVolume || 0))
      .slice(0, limit);
    return { items, costUsd };
  }

  // ════════════════════════════════════════════════════════════════
  // API CALL METHODS
  // ════════════════════════════════════════════════════════════════

  /** 1. Keyword expansion — returns related keywords with volume/CPC */
  private async getKeywordsForKeywords(
    keyword: string,
    locationCode: number,
    languageCode: string,
  ): Promise<KeyTerm[]> {
    const data = await this.apiCall(
      '/keywords_data/google_ads/keywords_for_keywords/live',
      [
        {
          keywords: [keyword],
          location_code: locationCode,
          language_code: languageCode,
          sort_by: 'relevance',
          include_adult_keywords: false,
        },
      ],
    );

    const items = data?.tasks?.[0]?.result || [];
    return items.map((item: any) => this.parseKeyTerm(item));
  }

  /** 2. Semantically related keywords */
  private async getRelatedKeywords(
    keyword: string,
    locationCode: number,
    languageCode: string,
  ): Promise<KeyTerm[]> {
    const data = await this.apiCall(
      '/dataforseo_labs/google/related_keywords/live',
      [
        {
          keyword,
          location_code: locationCode,
          language_code: languageCode,
          limit: 100,
        },
      ],
    );

    const items = data?.tasks?.[0]?.result?.[0]?.items || [];
    return items.map((item: any) => ({
      ...this.parseKeyTerm(item.keyword_data || item),
      term: item.keyword || item.keyword_data?.keyword || '',
    }));
  }

  /** 3. Bulk keyword difficulty scores */
  private async getBulkKeywordDifficulty(
    keywords: string[],
    locationCode: number,
    languageCode: string,
  ): Promise<Record<string, number>> {
    const data = await this.apiCall(
      '/dataforseo_labs/google/bulk_keyword_difficulty/live',
      [
        {
          keywords: keywords.slice(0, 1000), // API limit
          location_code: locationCode,
          language_code: languageCode,
        },
      ],
    );

    const items = data?.tasks?.[0]?.result || [];
    const map: Record<string, number> = {};
    for (const item of items) {
      if (item.keyword && item.keyword_difficulty != null) {
        map[item.keyword] = item.keyword_difficulty;
      }
    }
    return map;
  }

  /** 4. SERP Advanced — extracts PAA questions + all SERP features (AI Overview, Featured Snippet, etc.) */
  private async getSerpAdvanced(
    keyword: string,
    locationCode: number,
    languageCode: string,
  ): Promise<{ questions: string[]; serpFeatures: SerpFeatures }> {
    const data = await this.apiCall(
      '/serp/google/organic/live/advanced',
      [
        {
          keyword,
          location_code: locationCode,
          language_code: languageCode,
          device: 'desktop',
          depth: 10,
          resolve_poisoned_results: false,
        },
      ],
    );

    const items = data?.tasks?.[0]?.result?.[0]?.items || [];
    const questions: string[] = [];
    const featureTypes = new Set<string>();

    const serpFeatures: SerpFeatures = {
      hasAiOverview: false,
      aiOverviewSources: [],
      hasFeaturedSnippet: false,
      featuredSnippetType: null,
      featuredSnippetContent: null,
      hasKnowledgeGraph: false,
      hasPeopleAlsoAsk: false,
      serpFeatureTypes: [],
    };

    for (const item of items) {
      if (item.type) featureTypes.add(item.type);

      // People Also Ask
      if (item.type === 'people_also_ask' && Array.isArray(item.items)) {
        serpFeatures.hasPeopleAlsoAsk = true;
        for (const paa of item.items) {
          if (paa.title) questions.push(paa.title);
        }
      }

      // AI Overview
      if (item.type === 'ai_overview') {
        serpFeatures.hasAiOverview = true;
        // Extract cited sources from AI Overview references
        const refs = item.references || item.items || [];
        if (Array.isArray(refs)) {
          for (const ref of refs) {
            const link = ref.url || ref.goto_url;
            if (link) {
              serpFeatures.aiOverviewSources.push({
                url: link,
                title: ref.title || '',
                domain: ref.domain || (ref.url ? new URL(ref.url).hostname : ''),
              });
            }
          }
        }
      }

      // Featured Snippet
      if (item.type === 'featured_snippet') {
        serpFeatures.hasFeaturedSnippet = true;
        serpFeatures.featuredSnippetType = item.featured_snippet?.type || item.description ? 'paragraph' : null;
        serpFeatures.featuredSnippetContent = item.description || item.featured_snippet?.description || null;
      }

      // Knowledge Graph
      if (item.type === 'knowledge_graph') {
        serpFeatures.hasKnowledgeGraph = true;
      }
    }

    serpFeatures.serpFeatureTypes = [...featureTypes];

    return { questions, serpFeatures };
  }

  /** Google AI Mode's answer for a query: the generative answer readers see. Null when Google gives none. */
  async aiModeAnswer(
    keyword: string,
    locationCode: number,
    languageCode: string,
  ): Promise<{ text: string; references: { url: string; domain: string; title: string; source?: string }[] } | null> {
    const data = await this.apiCall('/serp/google/ai_mode/live/advanced', [
      { keyword, location_code: locationCode, language_code: languageCode },
    ]);
    const item = (data?.tasks?.[0]?.result?.[0]?.items || []).find((i: any) => i?.markdown || i?.items?.length);
    if (!item) return null;
    const text = String(item.markdown || (item.items || []).map((s: any) => s?.text || '').join('\n')).trim();
    if (!text) return null;
    return { text: text.slice(0, 4000), references: aiModeReferences(data?.tasks?.[0]?.result?.[0]?.items || []) };
  }

  /** ChatGPT's searched answer, forced to search so a reasoning model cannot answer from memory. */
  chatGptAnswer(keyword: string, countryIso: string | null): Promise<LlmAnswer | null> {
    return this.llmAnswer('chat_gpt', {
      user_prompt: keyword.slice(0, 500), model_name: CHATGPT_ANSWER_MODEL, max_output_tokens: 4096,
      web_search: true, force_web_search: true,
      ...(countryIso ? { web_search_country_iso_code: countryIso } : {}),
    });
  }

  /** Perplexity's answer; Sonar always searches and takes no `web_search` flag. */
  perplexityAnswer(keyword: string, countryIso: string | null): Promise<LlmAnswer | null> {
    return this.llmAnswer('perplexity', {
      user_prompt: keyword.slice(0, 500), model_name: PERPLEXITY_ANSWER_MODEL, max_output_tokens: 2048,
      ...(countryIso ? { web_search_country_iso_code: countryIso } : {}),
    });
  }

  private async llmAnswer(family: 'chat_gpt' | 'perplexity', task: Record<string, unknown>): Promise<LlmAnswer | null> {
    const data = await this.apiCall(`/ai_optimization/${family}/llm_responses/live`, [task]);
    const sections = (data?.tasks?.[0]?.result?.[0]?.items || [])
      .filter((i: any) => i?.type === 'message')
      .flatMap((i: any) => i?.sections || []);
    const text = sections.map((s: any) => (s?.type === 'text' && s?.text) || '').filter(Boolean).join('\n').trim();
    const seen = new Set<string>();
    const references: LlmAnswer['references'] = [];
    for (const a of sections.flatMap((s: any) => s?.annotations || [])) {
      const url = withoutTracking(String(a?.url || ''));
      if (!url || seen.has(url)) continue;
      seen.add(url);
      let domain = '';
      try { domain = new URL(url).host.replace(/^www\./, ''); } catch { continue; }
      references.push({ url, domain, title: String(a?.title || '') });
    }
    if (!text && !references.length) return null;
    return { text: text.slice(0, 4000), references: references.slice(0, 30) };
  }

  /** The organic results for any query (the guide form of a topic, for instance). */
  serpOrganic(keyword: string, locationCode: number, languageCode: string): Promise<CompetitorData[]> {
    return this.getSerpRegular(keyword, locationCode, languageCode);
  }

  /** Same results with Google's GoTo redirects followed (~55-65s). Abort books its known price. */
  async serpOrganicResolved(
    keyword: string, locationCode: number, languageCode: string, signal: AbortSignal,
  ): Promise<CompetitorData[] | null> {
    try {
      return await this.getSerpRegular(keyword, locationCode, languageCode, { resolveGoto: true, signal });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') this.spentUsd += serpLiveAdvancedUsd(10) + POISON_CHECK_USD;
      return null;
    }
  }

  private async getSerpRegular(
    keyword: string,
    locationCode: number,
    languageCode: string,
    opts: { resolveGoto?: boolean; signal?: AbortSignal } = {},
  ): Promise<CompetitorData[]> {
    const data = await this.apiCall(
      '/serp/google/organic/live/regular',
      [
        {
          keyword,
          location_code: locationCode,
          language_code: languageCode,
          device: 'desktop',
          depth: 10,
          resolve_poisoned_results: true,
          ...(opts.resolveGoto ? { resolve_goto_urls: true } : {}),
        },
      ],
      opts.resolveGoto ? { timeoutMs: 120_000, signal: opts.signal, retries: 0 } : {},
    );

    const items = data?.tasks?.[0]?.result?.[0]?.items || [];
    return items
      .filter((item: any) => item.type === 'organic')
      .map((item: any) => ({
        url: item.url || '',
        title: item.title || '',
        domain: item.domain || '',
        position: item.rank_group || 0,
        wordCount: 0, // Not available from SERP
        headings: [],  // Not available from SERP
        contentScore: null,
        domainAuthority: null,
      }));
  }

  /** 6. Content analysis — landscape of existing content */
  private async getContentAnalysis(
    keyword: string,
    languageCode: string,
  ): Promise<any[]> {
    const data = await this.apiCall(
      '/content_analysis/search/live',
      [
        {
          keyword,
          search_mode: 'as_is',
          page_size: 10,
          internal_list_limit: 5,
        },
      ],
    );

    return data?.tasks?.[0]?.result?.[0]?.items || [];
  }

  // ════════════════════════════════════════════════════════════════
  // DATA ENRICHMENT
  // ════════════════════════════════════════════════════════════════

  /** Enrich SERP competitors with Content Analysis data (word count, domain rank) */
  private enrichCompetitorsFromContentAnalysis(
    competitors: CompetitorData[],
    contentItems: any[],
  ): CompetitorData[] {
    if (!contentItems.length) return competitors;

    // Index content analysis items by domain for fast lookup
    const domainMap = new Map<string, any>();
    for (const item of contentItems) {
      const domain = item.page_category?.domain || item.url?.match(/https?:\/\/([^/]+)/)?.[1] || '';
      if (domain && !domainMap.has(domain)) {
        domainMap.set(domain, item);
      }
    }

    return competitors.map((comp) => {
      const match = domainMap.get(comp.domain);
      if (!match) return comp;

      return {
        ...comp,
        wordCount: match.content_info?.word_count || match.word_count || comp.wordCount,
        domainAuthority: match.domain_info?.rank || match.domain_rank || comp.domainAuthority,
        contentScore: match.content_info?.score || match.content_score || comp.contentScore,
      };
    });
  }

  /** Build content landscape summary from Content Analysis API results */
  private buildContentLandscape(contentItems: any[]): ContentLandscapeSummary {
    const empty: ContentLandscapeSummary = {
      avgWordCount: 0,
      avgContentScore: 0,
      avgDomainRank: 0,
      dateRange: { earliest: '', latest: '' },
      contentTypes: {},
      sentiments: {},
    };

    if (!contentItems.length) return empty;

    const wordCounts: number[] = [];
    const domainRanks: number[] = [];
    const contentScores: number[] = [];
    const dates: string[] = [];
    const contentTypes: Record<string, number> = {};
    const sentiments: Record<string, number> = {};

    for (const item of contentItems) {
      const wc = item.content_info?.word_count || item.word_count || 0;
      if (wc > 0) wordCounts.push(wc);

      const dr = item.domain_info?.rank || item.domain_rank || 0;
      if (dr > 0) domainRanks.push(dr);

      const cs = item.content_info?.score || item.content_score || 0;
      if (cs > 0) contentScores.push(cs);

      const date = item.date_published || item.content_info?.date_published || '';
      if (date) dates.push(date);

      const ct = item.content_info?.content_type || item.content_type || 'unknown';
      contentTypes[ct] = (contentTypes[ct] || 0) + 1;

      const sent = item.content_info?.sentiment?.connotation || item.sentiment_connotation || 'neutral';
      sentiments[sent] = (sentiments[sent] || 0) + 1;
    }

    const avg = (arr: number[]) => arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : 0;
    const sortedDates = dates.filter(Boolean).sort();

    return {
      avgWordCount: avg(wordCounts),
      avgContentScore: avg(contentScores),
      avgDomainRank: avg(domainRanks),
      dateRange: {
        earliest: sortedDates[0] || '',
        latest: sortedDates[sortedDates.length - 1] || '',
      },
      contentTypes,
      sentiments,
    };
  }

  // ════════════════════════════════════════════════════════════════
  // HELPERS
  // ════════════════════════════════════════════════════════════════

  /** Make an API call with retry and timeout */
  private async apiCall(
    endpoint: string, body: any[],
    opts: { timeoutMs?: number; signal?: AbortSignal; retries?: number } = {},
  ): Promise<any> {
    let lastError: Error | null = null;
    const maxRetries = opts.retries ?? MAX_RETRIES;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(
          () => controller.abort(),
          opts.timeoutMs ?? REQUEST_TIMEOUT_MS,
        );
        opts.signal?.addEventListener('abort', () => controller.abort(), { once: true });

        const response = await fetch(`${DATAFORSEO_BASE_URL}${endpoint}`, {
          method: 'POST',
          headers: {
            Authorization: this.authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const errText = await response.text();
          if (RETRYABLE_HTTP.has(response.status) && attempt < maxRetries) {
            console.warn(
              `[dataforseo] ${endpoint} returned ${response.status}, retrying in ${RETRY_DELAY_MS * (attempt + 1)}ms...`,
            );
            await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (attempt + 1)));
            continue;
          }
          throw new NonRetryableError(
            `DataForSEO ${endpoint} error (${response.status}): ${errText}`,
          );
        }

        const json = await response.json();
        const cost = Number(json?.cost ?? NaN);
        if (Number.isFinite(cost)) this.spentUsd += cost;
        else this.unpricedCalls += 1;
        // DataForSEO answers HTTP 200 for a FAILED task and puts the verdict in `status_code`
        // (20000-29999 = ok). Returning the body unchecked means a paid call that produced
        // nothing reads as a successful one and its `result` array is simply empty — a silent
        // zero with a receipt. (#365 AD-14)
        const statusError = taskStatusError(endpoint, json);
        // Not retried: the upstream ANSWERED, and it answered with a rejection. Retrying a
        // deterministic task error just pays DataForSEO twice for the same refusal.
        if (statusError) throw new NonRetryableError(statusError);
        if (endpoint.startsWith('/serp/')) normalizeGotoInPlace(json);
        return json;
      } catch (error) {
        lastError = error as Error;
        if (
          lastError.name === 'AbortError' ||
          lastError instanceof NonRetryableError ||
          (attempt >= maxRetries)
        ) {
          break;
        }
        console.warn(
          `[dataforseo] ${endpoint} attempt ${attempt + 1} failed, retrying...`,
        );
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      }
    }

    throw lastError || new Error(`DataForSEO ${endpoint} failed after retries`);
  }

  /** Parse a DataForSEO keyword result into our KeyTerm format */
  private parseKeyTerm(item: any): KeyTerm {
    const searchVolume = item.search_volume || item.keyword_info?.search_volume || 0;
    const competition = item.competition_index ?? item.keyword_info?.competition ?? 0;
    const cpc = item.cpc || item.keyword_info?.cpc || 0;

    // Calculate trend from monthly_searches
    const monthlies = item.monthly_searches || item.keyword_info?.monthly_searches || [];
    const { trend, trendDelta } = this.calculateTrend(monthlies);

    return {
      term: item.keyword || '',
      searchVolume,
      competition: typeof competition === 'number' ? competition / 100 : 0,
      cpc,
      keywordDifficulty: null, // Filled later by bulk difficulty
      importance: Math.min(10, Math.max(1, Math.round(searchVolume / 1000) + 1)),
      usage: 0,
      usageRange: searchVolume > 10000 ? '5-15' : searchVolume > 1000 ? '3-9' : '1-5',
      trend,
      trendDelta,
      opportunityScore: 0, // Filled later
    };
  }

  /** Calculate trend direction from monthly search volumes */
  private calculateTrend(
    monthlies: { year: number; month: number; search_volume: number }[],
  ): { trend: 'up' | 'down' | 'stable'; trendDelta: number } {
    if (!monthlies || monthlies.length < 3) {
      return { trend: 'stable', trendDelta: 0 };
    }

    // Compare last 3 months average vs previous 3 months
    const sorted = [...monthlies].sort(
      (a, b) => b.year * 100 + b.month - (a.year * 100 + a.month),
    );
    const recent = sorted.slice(0, 3);
    const previous = sorted.slice(3, 6);

    if (previous.length === 0) return { trend: 'stable', trendDelta: 0 };

    const recentAvg =
      recent.reduce((s, m) => s + m.search_volume, 0) / recent.length;
    const previousAvg =
      previous.reduce((s, m) => s + m.search_volume, 0) / previous.length;

    if (previousAvg === 0) return { trend: 'stable', trendDelta: 0 };

    const delta = ((recentAvg - previousAvg) / previousAvg) * 100;

    if (delta > 10) return { trend: 'up', trendDelta: Math.round(delta) };
    if (delta < -10) return { trend: 'down', trendDelta: Math.round(delta) };
    return { trend: 'stable', trendDelta: Math.round(delta) };
  }

  /** Calculate opportunity score: volume * (1 - competition) * (1 - difficulty) */
  private calculateOpportunityScore(
    volume: number,
    competition: number,
    difficulty: number,
  ): number {
    const volumeNorm = Math.min(1, volume / 10000); // Normalize to 0-1
    const score =
      volumeNorm * 0.4 +
      (1 - competition) * 0.3 +
      (1 - difficulty / 100) * 0.3;
    return Math.round(score * 100);
  }

  /** Merge and deduplicate keywords from multiple sources */
  private mergeKeywords(
    expanded: KeyTerm[],
    related: KeyTerm[],
  ): KeyTerm[] {
    const seen = new Map<string, KeyTerm>();

    // Expanded keywords first (more reliable data)
    for (const kw of expanded) {
      const key = kw.term.toLowerCase().trim();
      if (key && !seen.has(key)) {
        seen.set(key, kw);
      }
    }

    // Related keywords fill gaps
    for (const kw of related) {
      const key = kw.term.toLowerCase().trim();
      if (key && !seen.has(key)) {
        seen.set(key, kw);
      }
    }

    return Array.from(seen.values());
  }

  /** Build keyword clusters by grouping keywords with shared terms */
  private buildClusters(
    keywords: KeyTerm[],
    targetKeyword: string,
  ): KeywordCluster[] {
    const targetWords = new Set(targetKeyword.toLowerCase().split(/\s+/));
    const clusters: KeywordCluster[] = [];

    // Primary cluster: keywords containing the target keyword terms
    const primaryCluster: KeyTerm[] = [];
    const remaining: KeyTerm[] = [];

    for (const kw of keywords) {
      const kwWords = kw.term.toLowerCase().split(/\s+/);
      const overlap = kwWords.filter((w) => targetWords.has(w)).length;
      if (overlap > 0) {
        primaryCluster.push(kw);
      } else {
        remaining.push(kw);
      }
    }

    if (primaryCluster.length > 0) {
      clusters.push({
        clusterName: targetKeyword,
        primaryKeyword: primaryCluster[0],
        secondaryKeywords: primaryCluster.slice(1, 10),
        lsiKeywords: primaryCluster.slice(10, 20).map((k) => k.term),
        questions: [],
      });
    }

    // Group remaining keywords by common terms (simple heuristic)
    const wordGroups = new Map<string, KeyTerm[]>();
    for (const kw of remaining) {
      const words = kw.term.toLowerCase().split(/\s+/);
      const groupWord = words.find((w) => w.length > 3) || words[0];
      if (!wordGroups.has(groupWord)) {
        wordGroups.set(groupWord, []);
      }
      wordGroups.get(groupWord)!.push(kw);
    }

    // Create clusters for groups with 3+ keywords
    for (const [groupName, groupKws] of wordGroups) {
      if (groupKws.length >= 3) {
        clusters.push({
          clusterName: groupName,
          primaryKeyword: groupKws[0],
          secondaryKeywords: groupKws.slice(1, 8),
          lsiKeywords: groupKws.slice(8, 15).map((k) => k.term),
          questions: [],
        });
      }
    }

    return clusters;
  }

  /** Extract content gaps from competitor data */
  private extractContentGaps(
    competitors: CompetitorData[],
    contentLandscape: any[],
  ): string[] {
    const gaps: string[] = [];

    // Extract topics from content analysis results
    for (const item of contentLandscape) {
      if (item.title) {
        gaps.push(item.title);
      }
    }

    // Extract competitor titles as gap indicators
    for (const comp of competitors) {
      if (comp.title) {
        gaps.push(comp.title);
      }
    }

    // Deduplicate and limit
    return [...new Set(gaps)].slice(0, 20);
  }
}
