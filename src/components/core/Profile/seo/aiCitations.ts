/** The AI Citations vocabulary — one copy, read by the panel and every card in it. */
import type { SourceHostKind } from '@/services/seo/citableSources';
import type { SeoMetricStatus } from './seoMetrics';

/** A figure plus the verdict on whether it is real — `seo_metric` minus the series. */
export interface AiRate {
  value: number | null;
  status: SeoMetricStatus | string;
  note: string | null;
}

export interface AiEngine {
  model: string;
  probes: number;
  answered: number;
  failed: number;
  named: number;
  cited: number;
  /** Bar segments, partitioned in SQL: `named - cited` overflows on a ghost citation. */
  named_not_cited: number;
  absent: number;
  cited_unnamed: number;
  /** Answers that carried ANY source. Zero means the engine did not browse. */
  sourced: number;
  avg_position: number | null;
  cost_usd: number | null;
  avg_latency_ms: number | null;
  last_run_at: string | null;
  /** The newest upstream error, even when other calls to this engine answered. */
  sample_error?: string | null;
  last_error_at?: string | null;
  mention_rate: AiRate;
  citation_rate: AiRate;
  /** Pages the engine READ while answering; `reported` 0 means it does not say. */
  retrieval?: AiRetrieval;
  browses: boolean;
  status: SeoMetricStatus | string;
  note: string | null;
}

export interface AiRetrieval {
  reported: number;
  retrieved: number;
  retrieved_not_cited: number;
  status: SeoMetricStatus | string;
  note: string | null;
}

export interface AiRival {
  /** A domain on `cited_instead`, a brand name on `named_instead`. */
  domain?: string;
  name?: string;
  /** What kind of site it is. null = not labelled yet. */
  kind?: SourceHostKind | null;
  answers: number;
  engines: string[];
}

export interface AiCitationReport {
  status: 'ok' | 'no_sources' | 'collector_failed' | 'not_collected' | string;
  window_days: number;
  note: string | null;
  totals: {
    probes: number; answered: number; failed: number;
    named: number; cited: number; sourced: number;
    cost_usd: number | null;
    first_run_at: string | null; last_run_at: string | null;
    mention_rate: number | null;
    citation_rate: number | null;
  };
  engines: AiEngine[];
  cited_instead: AiRival[];
  named_instead: AiRival[];
}

/** Three surfaces for one engine: the vendor API, DataForSEO, and the page a buyer is
 *  actually shown. Different retrieval each time, so never one merged rate. */
export const DFS_PREFIX = 'dfs:';

export const SCRAPE_PREFIX = 'scrape:';

/** A model's own display name. Never invent a vendor label we cannot verify. */
export function modelLabel(model: string): string {
  if (model.startsWith(SCRAPE_PREFIX)) {
    return `${engineName(model.slice(SCRAPE_PREFIX.length))} · as a buyer sees it`;
  }
  if (model.startsWith(DFS_PREFIX)) {
    return `${engineName(model.slice(DFS_PREFIX.length))} · via DataForSEO`;
  }
  return engineName(model);
}

function engineName(model: string): string {
  if (model.startsWith('claude')) return 'Claude';
  if (model.startsWith('chat_gpt') || model.startsWith('gpt') || model.startsWith('o1') || model.startsWith('o3')) return 'ChatGPT';
  if (model.startsWith('sonar') || model.startsWith('perplexity')) return 'Perplexity';
  if (model.startsWith('gemini')) return 'Gemini';
  return model;
}

export type AnswerVerdict = 'cited' | 'named' | 'absent' | 'failed' | 'not_run';

export const VERDICT_LABEL: Record<AnswerVerdict, string> = {
  cited: 'Cited you',
  named: 'Named you',
  absent: 'Left you out',
  failed: 'Failed',
  not_run: 'Not run',
};

export const VERDICT_BADGE: Record<AnswerVerdict, 'success' | 'info' | 'neutral' | 'warning'> = {
  cited: 'success',
  named: 'info',
  absent: 'neutral',
  failed: 'warning',
  not_run: 'warning',
};

/** Verdict bar segments. Tinted — four saturated fills read as four buttons. */
export const VERDICT_FILL: Record<AnswerVerdict, string> = {
  cited: 'bg-primary',
  named: 'bg-primary/60',
  absent: 'bg-muted-foreground/25',
  failed: 'bg-[hsl(var(--error)/0.45)]',
  not_run: 'bg-muted',
};

/** A failed call is not an absent mention. Testing `mentioned` alone collapses the
 *  two, which is how a dead API key reads as "assistants never mention us". */
export function answerVerdict(a: {
  error?: string | null;
  mentioned?: boolean | null;
  brand_cited?: boolean | null;
} | null | undefined): AnswerVerdict {
  if (!a) return 'not_run';
  if (a.error) return 'failed';
  if (a.brand_cited) return 'cited';
  return a.mentioned ? 'named' : 'absent';
}

/** An upstream error as a sentence: DataForSEO wraps the real cause in a JSON envelope whose top level says "Ok.". */
export function describeProbeError(raw: string): string {
  const http = raw.match(/^(\d{3})(?!\d)/)?.[1];
  const messages = [...raw.matchAll(/"status_message":"([^"]*)"/g)].map((m) => m[1]).filter((m) => m && m !== 'Ok.');
  if (http === '402' || messages.some((m) => /payment required|insufficient/i.test(m))) {
    return 'out of DataForSEO credit (402 Payment Required)';
  }
  if (http === '429') return 'rate-limited by the provider (429)';
  const msg = messages[0] ?? (raw.trim().startsWith('{') || raw.includes(': {') ? null : raw.trim());
  if (!msg) return http ? `provider returned HTTP ${http}` : 'provider returned an error';
  return http ? `${msg.replace(/\.$/, '')} (HTTP ${http})` : msg;
}

export function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] || url;
  }
}

export function formatUsd(v: number | null | undefined): string {
  if (v == null) return '—';
  return v < 0.01 && v > 0 ? '<$0.01' : `$${v.toFixed(2)}`;
}

export interface LostQuestionPage {
  url: string;
  score: number | null;
  status: SeoMetricStatus | string;
  note: string | null;
  gaps: string[];
  words: number | null;
  analysed_at: string | null;
}

export interface LostQuestion {
  prompt_text: string;
  template_key: string;
  answers: number;
  cited: number;
  named: number;
  engines: string[];
  last_asked: string | null;
  rival_urls: string[];
  rival_brands: string[];
  page: LostQuestionPage | null;
  status: SeoMetricStatus | string;
}

/** GA4 sessions an AI assistant referred. Derived by `get_website_ai_referrals`. */
export interface AiReferrals {
  status: string;
  note: string | null;
  window_days: number | null;
  period_start: string | null;
  period_end: string | null;
  captured_at: string | null;
  site_sessions: number;
  ai_sessions: number;
  ai_share: number | null;
  ai_engaged_rate: number | null;
  site_engaged_rate: number | null;
  ai_conversions: number;
  ai_revenue: number;
  platforms: {
    platform: string;
    label: string;
    sessions: number;
    engaged_rate: number | null;
    conversions: number;
    revenue: number;
    sources: { source: string; medium: string | null; sessions: number }[];
  }[];
  series: { date: string; v: number }[];
}

export interface CitabilityDimensionScore {
  key: string;
  score: number | null;
  status: string;
  evidence: string;
}

/** A page cited instead of ours, scored on the same scale, beside our stored score. Not persisted. */
export interface CitedPageComparison {
  success: boolean;
  rival: { url: string; status: string; score: number | null; note: string | null; dimensions: CitabilityDimensionScore[]; words: number };
  ours: { url: string; score: number | null; status: string; dimensions: CitabilityDimensionScore[] | null; analysed_at: string | null } | null;
}

export interface CitabilityReport {
  status: string;
  window_days: number;
  note: string | null;
  probes?: number;
  answered?: number;
  pages_known: number;
  pages_read: number;
  pages_note: string | null;
  questions: LostQuestion[];
}

export function withRosterEngines(
  engines: AiEngine[],
  roster: { model: string; enabled: boolean }[] | undefined,
): AiEngine[] {
  const seen = new Set(engines.map((e) => e.model));
  const missing = (roster ?? []).filter((m) => !seen.has(m.model));
  const absent = missing.map((m): AiEngine => {
    const note = m.enabled
      ? 'This assistant is configured but produced no probe in this window.'
      : 'No API key is configured for this assistant, so it is dropped from the run entirely — it has never answered.';
    const rate: AiRate = { value: null, status: 'not_collected', note };
    return {
      model: m.model,
      probes: 0, answered: 0, failed: 0, named: 0, cited: 0,
      named_not_cited: 0, absent: 0, cited_unnamed: 0, sourced: 0,
      avg_position: null, cost_usd: null, avg_latency_ms: null, last_run_at: null,
      mention_rate: rate, citation_rate: rate,
      browses: false, status: 'not_collected', note,
    };
  });
  return [...engines, ...absent];
}

export interface LlmLeader {
  label?: string;
  /** Rows stored before the collector normalised them carry the vendor's own key. */
  domain?: string;
  brand?: string;
  url?: string;
  mentions?: number | null;
  citations?: number | null;
  ai_search_volume?: number | null;
}

export interface LlmMentionTarget {
  target: string;
  target_kind: 'domain' | 'keyword';
  platform: string | null;
  language_code: string | null;
  country_code?: string | null;
  market_source?: string | null;
  status: SeoMetricStatus | string;
  note: string | null;
  metrics: {
    mentions?: number | null;
    ai_search_volume?: number | null;
    by_platform?: LlmLeader[];
    sources_domain?: LlmLeader[];
    search_results_domain?: LlmLeader[];
    brand_entities?: LlmLeader[];
    brand_categories?: LlmLeader[];
    [key: string]: unknown;
  };
  top_domains: LlmLeader[];
  top_pages: LlmLeader[];
  top_brands: LlmLeader[];
  series: { date?: string; value?: number | null; ai_search_volume?: number | null }[];
  captured_at: string;
}

export interface LlmMarket {
  country_code: string | null;
  language_code: string | null;
  source: 'tracked_keywords' | 'tracked_subject' | 'request' | string | null;
  note: string | null;
}

export interface LlmPlatformCoverage {
  platform: string;
  label: string;
  covered: boolean;
  note: string | null;
}

export interface LlmMentionsReport {
  status: string;
  window_days: number;
  note: string | null;
  market?: LlmMarket;
  platforms?: LlmPlatformCoverage[];
  reads?: number;
  last_read_at?: string | null;
  schedule?: string;
  targets: LlmMentionTarget[];
}

export function leaderLabel(l: LlmLeader): string {
  return l.label ?? l.domain ?? l.brand ?? l.url ?? '—';
}

export function leaderCount(l: LlmLeader): number | null {
  return l.mentions ?? l.citations ?? null;
}

export const PLATFORM_LABEL: Record<string, string> = {
  chat_gpt_us_rewrite: 'ChatGPT (US, Rewritten)',
  google: 'Google AI Overview',
  chat_gpt: 'ChatGPT',
};

export interface AiKeywordVolume {
  keyword: string;
  ai_volume: number | null;
  status: SeoMetricStatus | string;
  note: string | null;
  captured_at: string;
}

export interface AiKeywordVolumes {
  status: string;
  note: string | null;
  volumes: AiKeywordVolume[];
}

export interface AiCitedQuestion {
  platform: string;
  model_name: string | null;
  question: string;
  answer: string | null;
  our_sources: { url: string; title: string | null; position: number | null }[];
  source_count: number;
  ai_search_volume: number | null;
  first_response_at: string | null;
  last_response_at: string | null;
  captured_at: string;
  tracked: boolean;
}

export interface AiQuestionsFetchStatus {
  platform: string;
  status: string;
  note: string | null;
  total_count: number | null;
  stored: number | null;
  country_code: string | null;
  language_code: string | null;
  captured_at: string;
}

export interface SearchQuestion {
  query: string;
  clicks: number;
  impressions: number;
  position: number | null;
  top_page: string | null;
  ai_overview: 'cites_you' | 'cites_others' | 'none' | 'unknown';
  ai_overview_checked_at: string | null;
  tracked: boolean;
}

export interface MarketQuestion {
  platform: string;
  question: string;
  topics: string[];
  ai_search_volume: number | null;
  cites_you: boolean;
  our_sources: { url: string; title: string | null; position: number | null }[];
  rival_sources: { domain: string; url: string; position: number | null }[];
  source_count: number;
  answer: string | null;
  last_response_at: string | null;
  captured_at: string;
  tracked: boolean;
  translated_from?: { question: string; country_code: string; language_code: string; ai_search_volume: number | null } | null;
}

export interface MarketQuestionsFetch {
  platform: string;
  status: string;
  note: string | null;
  found: number | null;
  stored: number | null;
  per_topic: { topic: string; status: string; total_count: number | null; error?: string }[];
  cost_usd: number | null;
  country_code: string | null;
  language_code: string | null;
  captured_at: string;
}

export interface AiQuestionsReport {
  cited: { status: AiQuestionsFetchStatus[]; rows: AiCitedQuestion[] };
  /** Absent on a payload from before the topic search existed. */
  market?: {
    status: 'ok' | 'no_data' | 'not_collected' | string;
    topics: string[];
    topics_source: 'set' | 'tracked_keywords' | 'none';
    fetches: MarketQuestionsFetch[];
    rows: MarketQuestion[];
  };
  search: { days: number; from: string; to: string; status: 'ok' | 'no_data' | 'not_connected' | string; rows: SearchQuestion[] };
  /** Absent on a payload from before the PAA source existed. */
  paa?: { status: 'ok' | 'no_data' | 'not_collected' | string; research_runs: number; rows: PaaQuestion[] };
  enquiries?: { status: 'ok' | 'no_data' | string; rows: EnquiryQuestion[] };
}

export interface EnquiryQuestion {
  id: string;
  question: string;
  enquiries: number;
  language_code: string | null;
  first_seen_at: string;
  last_seen_at: string;
  tracked: boolean;
}

export interface PaaQuestion {
  question: string;
  seen: number;
  keywords: string[];
  last_seen: string | null;
  tracked: boolean;
}

/** Where a tracked question came from; stored on its `custom_probes` entry. */
export type AiQuestionSource = 'ai_cited' | 'ai_market' | 'gsc' | 'paa' | 'manual' | 'enquiry';

/** Where a question put on a page came from; `assign_question_to_page` refuses anything else. */
export type QuestionPageSource = AiQuestionSource | 'probe';

/** A page that could answer a question. Ranked by `suggest_pages_for_question`: Search Console first, then title/H1 match. */
export interface QuestionPageSuggestion {
  page_id: string;
  url: string;
  title: string | null;
  h1: string | null;
  match: number;
  gsc_impressions: number | null;
  reason: 'gsc' | 'text';
  open_questions: number;
}

/** A question waiting on (open) or answered by (applied) a page. Applied is set by the crawler, never by hand. */
export interface QuestionAssignment {
  id: string;
  question: string;
  question_norm: string;
  status: 'open' | 'applied';
  source: 'page_review' | 'ai_questions';
  question_source: string | null;
  page_id: string;
  url: string;
  title: string | null;
  fetched_at: string | null;
  created_at: string;
  resolved_at: string | null;
}

/** Same rule as `page_question_norm` in SQL, so a row can tell it is already on a page. */
export const questionNorm = (q: string): string =>
  q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const urlPath = (url: string | null): string => {
  if (!url) return '—';
  try { return decodeURIComponent(new URL(url).pathname) || '/'; } catch { return url; }
};
