import { supabase } from '@/integrations/supabase/client';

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
  output_data: { factories?: number; open_findings?: number; resolved?: number; unknown_cases?: string[] } | null;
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
  setCompany: (id: string, companyId: string | null) => call<null>('set_website_quality_company', { p_id: id, p_company: companyId }),
};
