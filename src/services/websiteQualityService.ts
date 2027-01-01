import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';

export type QualityKind = 'facts' | 'prices' | 'content';
export type CaseWeight = 'high' | 'medium' | 'low';
export type CrmMatch = 'matched' | 'confirmed' | 'review' | 'none' | 'not_in_crm';
export type FactoryPriority = 'high' | 'normal' | 'low';

export interface QualityCase {
  key: string; kind: QualityKind; weight: CaseWeight; title: string; description: string;
  is_gap: boolean; is_question: boolean; checked_at: string | null; open: number; reviewed: number;
}

export interface LatestScore {
  score: number | null; grade: string | null; previous: number | null;
  checked_on: string | null; checked_sample: number | null; checked_wrong: number | null;
}

export interface FactoryRow {
  id: string; product_type: string; slug: string; name: string; series_count: number; next_step: string | null;
  priority: FactoryPriority; paused: boolean; published: boolean; last_scored_at: string | null;
  crm_company_id: string | null; crm_company_name: string | null; crm_match: CrmMatch;
  scores: Partial<Record<QualityKind, LatestScore>>;
  open: Record<string, number>;
}

export interface Measure { label: string; value: number | string | null; of: number | null }

export interface StoredScore {
  kind: QualityKind; score: number | null; grade: string | null; measures: Measure[]; next_step: string | null;
  checked_on: string | null; checked_sample: number | null; checked_wrong: number | null; scored_at: string;
}

export interface QualityFinding {
  id: string; case: string; title: string; weight: CaseWeight; kind: QualityKind;
  series_name: string | null; detail: string; url: string | null; first_seen_at: string;
  is_gap: boolean; is_question: boolean; reviewed_on: string | null; review_note: string | null;
}

export interface SeriesRow { slug: string; name: string; facts: number | null; prices: number | null; own_chars: number | null }

export interface FactoryDetail {
  id: string; product_type: string; slug: string; name: string; series_count: number; next_step: string | null;
  reported_site: string | null; last_scored_at: string | null; published: boolean;
  series: SeriesRow[]; sources: string[];
  official_site: string | null; catalogue_links: string[]; contact: string | null; priority: FactoryPriority;
  sources_use: string[]; sources_avoid: string[]; notes: string | null; paused: boolean;
  crm_company_id: string | null; crm_company_name: string | null; crm_match: CrmMatch;
  candidates: Array<{ id: string; name: string; reason: string }>;
  findings: QualityFinding[]; scores: StoredScore[];
}

export type FactorySettings = Pick<FactoryDetail,
  'official_site' | 'catalogue_links' | 'contact' | 'priority' | 'sources_use' | 'sources_avoid' | 'notes' | 'paused'>;

export interface QualityRun {
  id: string; agent: string; status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  created_at: string; duration_ms: number | null; error_message: string | null; cost_usd: number | null;
  output_data: { product_type?: string; factories?: number; open_findings?: number; resolved?: number; unknown_cases?: string[]; message?: string | null } | null;
}

export type WebsiteAgentKind = 'prices' | 'facts' | 'arrivals';
export type UpdateState = 'checking' | 'ready' | 'checks_failed' | 'approved' | 'live' | 'reverted' | 'closed' | 'replaced';
interface PriceMove { slug: string; name: string; from: number | null; to: number | null; pct: number | null }
export interface WebsiteUpdate {
  run_id: string; product_type: string; kind: WebsiteAgentKind; pr_number: number; pr_url: string; title: string; state: UpdateState;
  checks_url: string | null; note: string | null; created_at: string; approved_at: string | null; finished_at: string | null; cost_usd: number | null;
  summary: {
    pages_changed?: number | null; up?: number | null; down?: number | null; estimates_moved?: number | null;
    checked?: number | null; corrected?: number | null; refused?: number | null;
    moves?: PriceMove[]; estimate_moves?: PriceMove[]; lost?: Omit<PriceMove, 'pct'>[]; examples?: string[];
    corrections?: Array<{ slug: string; name: string; field: string; was: string | null; now: string | null; quote: string | null; url: string | null }>;
    arrivals?: Array<{ what: string; maker: string; name: string; detail: string | null; url: string | null }>;
    sources?: Array<{ name: string; state: string; note: string | null }>;
    guides?: Array<{ file: string; tiles: string[] }>;
  };
}

export type NeedAnswer = 'accept' | 'reject' | 'done';
export interface WebsiteNeed {
  id: string; product_type: string; agent: WebsiteAgentKind; kind: string; title: string; detail: string; url: string | null;
  state: 'open' | 'answered'; answer: NeedAnswer | null; first_seen_at: string; last_seen_at: string;
}

export interface WebsiteAgent {
  type: string; name: string; description: string; enabled: boolean; schedule: string | null; running: boolean;
  last_run_at: string | null; last_run_status: string | null;
  budget: { limit_usd: number; spent_usd: number; left_usd: number } | null;
}
export interface GithubStatus { state: 'not_created' | 'not_installed' | 'connected'; repo: string; owner: string; install_url: string | null }

async function edge<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('website-quality-admin', { body });
  if (error) throw new Error(await edgeErrorMessage(error));
  return data as T;
}

const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string, args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const websiteQualityService = {
  overview: () => call<{ cases: QualityCase[]; factories: FactoryRow[] }>('website_quality_overview'),
  factory: (id: string) => call<FactoryDetail | null>('website_quality_factory', { p_id: id }),
  runs: () => call<QualityRun[]>('website_quality_runs'),
  update: (id: string, patch: FactorySettings) => call<null>('update_website_quality_factory', { p_id: id, p_patch: patch }),
  updates: () => call<WebsiteUpdate[]>('website_quality_updates'),
  needs: () => call<WebsiteNeed[]>('website_quality_needs'),
  answerNeed: (id: string, answer: NeedAnswer | null) => call<null>('website_quality_answer', { p_id: id, p_answer: answer }),
  agents: () => call<WebsiteAgent[]>('website_quality_agents'),
  setAgent: (type: string, patch: { enabled?: boolean; weeklyLimitUsd?: number }) =>
    call<null>('set_website_quality_agent', { p_type: type, p_enabled: patch.enabled ?? null, p_weekly_limit_usd: patch.weeklyLimitUsd ?? null }),
  github: () => edge<GithubStatus>({ action: 'status' }),
  connectGithub: (code: string) => edge<{ install_url: string }>({ action: 'connect', code }),
  runAgent: (type: string) => edge<{ run_id: string }>({ action: 'run', type }),
  decideUpdate: (runId: string, action: 'approve' | 'close') => edge<{ state: UpdateState }>({ action, run_id: runId }),
  setCompany: (id: string, companyId: string | null) => call<null>('set_website_quality_company', { p_id: id, p_company: companyId }),
};
