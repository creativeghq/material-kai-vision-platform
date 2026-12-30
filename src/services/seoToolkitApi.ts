/** SEO Toolkit API client. */

import { supabase } from '@/integrations/supabase/client';

// ─────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────

export type SeoRunKind =
  | 'keyword_research'
  | 'keyword_difficulty' | 'keyword_suggestions' | 'search_intent'
  | 'keyword_overview' | 'ai_keyword_volume'
  | 'serp_audit' | 'historical_serps' | 'url_audit'
  | 'domain_snapshot' | 'ranked_keywords' | 'domain_competitors'
  | 'keyword_gap' | 'traffic_estimation' | 'subdomains'
  | 'relevant_pages' | 'categories_for_domain'
  | 'backlinks_summary' | 'backlinks_anchors' | 'referring_domains'
  | 'site_crawl' | 'content_sentiment' | 'domain_technologies' | 'domain_whois'
  | 'llm_mentions_search' | 'youtube_search' | 'local_pack' | 'google_trends'
  | 'amazon_asin' | 'app_keywords'
  | 'trustpilot_search' | 'pinterest_search' | 'reddit_search'
  | 'site_review' | 'brand_search_audit' | 'dataforseo_call';

export interface SeoResearchRun {
  id: string;
  user_id: string;
  workspace_id: string | null;
  kind: SeoRunKind | string;
  subject: string;
  request_params: Record<string, any>;
  response: Record<string, any> | null;
  country_code: string | null;
  language_code: string | null;
  cost_usd: number;
  latency_ms: number | null;
  success: boolean;
  error_message: string | null;
  label: string | null;
  starred: boolean;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────
// Research history (tab: Keyword Research)
// ─────────────────────────────────────────────────────────────────────

export async function listResearchRuns(opts: {
  kinds?: SeoRunKind[];
  starredOnly?: boolean;
  limit?: number;
} = {}): Promise<SeoResearchRun[]> {
  let q = (supabase as any)
    .from('seo_research_runs')
    .select('*')
    .order('created_at', { ascending: false });
  if (opts.kinds?.length) q = q.in('kind', opts.kinds);
  if (opts.starredOnly) q = q.eq('starred', true);
  q = q.limit(opts.limit ?? 100);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as SeoResearchRun[];
}

// ─────────────────────────────────────────────────────────────────────
// Tracked domains (tab: Domain Audit)
// ─────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────
// Audit history (tab: Domain Audit detail trendline)
// ─────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────
// Re-audit trigger — invokes the seo-agent backend via the agent-chat
// edge function (so credit attribution stays consistent). The edge function
// fires the composite site-review and persists the snapshot via
// recordAuditSnapshot.
// ─────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────
// Persist a research run (called from agent tools after they get a result,
// OR from the dashboard's "save this" flow). Best-effort.
// ─────────────────────────────────────────────────────────────────────

export async function persistResearchRun(input: {
  kind: SeoRunKind | string;
  subject: string;
  request_params: Record<string, any>;
  response?: Record<string, any> | null;
  country_code?: string | null;
  language_code?: string | null;
  cost_usd?: number;
  latency_ms?: number | null;
  success?: boolean;
  error_message?: string | null;
  label?: string | null;
}): Promise<SeoResearchRun | null> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data, error } = await (supabase as any)
    .from('seo_research_runs')
    .insert({
      user_id: userData.user.id,
      kind: input.kind,
      subject: input.subject.slice(0, 200),
      request_params: input.request_params,
      response: input.response ?? null,
      country_code: input.country_code ?? null,
      language_code: input.language_code ?? null,
      cost_usd: input.cost_usd ?? 0,
      latency_ms: input.latency_ms ?? null,
      success: input.success ?? true,
      error_message: input.error_message ?? null,
      label: input.label ?? null,
    })
    .select('*')
    .single();
  if (error) {
    console.warn('[seoToolkitApi] persistResearchRun failed:', error.message);
    return null;
  }
  return data as SeoResearchRun;
}

// ─────────────────────────────────────────────────────────────────────
// Aggregate stats for dashboard cards
// ─────────────────────────────────────────────────────────────────────

