import { supabase } from '@/integrations/supabase/client';
import { parseEdgeError } from '@/utils/edgeError';

import type { GoogleAdsAuditStatus, GoogleAdsControlResult } from '../audit';
import {
  normalizeGoogleAdsCampaignSpec,
  type GoogleAdsCampaignSpec,
  type GoogleAdsConversionCategory,
  type GoogleAdsDraftStatus,
  type GoogleAdsEntityStatus,
  type GoogleAdsKeywordSpec,
  type GoogleAdsSpecIssue,
} from '../campaignSpec';

export class GoogleAdsApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'GoogleAdsApiError';
  }
}

export const isOutcomeUnknown = (e: unknown): boolean => e instanceof GoogleAdsApiError && e.status === 502;
export const errorSentence = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.');

export type GoogleAdsConnectionStatus = 'pending_account' | 'active' | 'needs_reconnect';

export interface GoogleAdsConnection {
  id: string;
  status: GoogleAdsConnectionStatus;
  google_email: string | null;
  customer_id: string | null;
  login_customer_id: string | null;
  account_name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  is_test_account: boolean | null;
  website_id: string | null;
  max_daily_budget: number | null;
  last_error: string | null;
}

export interface GoogleAdsStatus {
  configured: boolean;
  connection: GoogleAdsConnection | null;
  can_manage: boolean;
}

export interface GoogleAdsAccount {
  customer_id: string;
  name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  is_manager: boolean;
  is_test_account: boolean;
  login_customer_id: string | null;
}

export interface GoogleAdsAccountList {
  accounts: GoogleAdsAccount[];
  unreadable: Array<{ customer_id: string; error: string }>;
}

export interface GoogleAdsMetrics {
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversion_value: number;
  ctr: number | null;
  avg_cpc: number | null;
  cost_per_conversion: number | null;
}

export interface GoogleAdsAccountRow extends GoogleAdsMetrics {
  customer_id: string;
  name: string | null;
  currency: string | null;
}

export interface GoogleAdsCampaignRow extends GoogleAdsMetrics {
  campaign_id: string;
  name: string;
  status: string;
  channel: string | null;
  bidding: string | null;
  daily_budget: number;
  impression_share: number | null;
  budget_lost_share: number | null;
  rank_lost_share: number | null;
}

export interface GoogleAdsAdGroupRow extends GoogleAdsMetrics {
  ad_group_id: string;
  name: string;
  status: string;
  campaign_id: string;
  campaign: string;
}

export interface GoogleAdsKeywordRow extends GoogleAdsMetrics {
  criterion_id: string;
  keyword: string;
  match_type: string;
  status: string;
  quality_score: number | null;
  ad_group_id: string;
  ad_group: string;
  campaign: string;
}

export interface GoogleAdsAdRow extends GoogleAdsMetrics {
  ad_id: string;
  type: string | null;
  status: string;
  ad_strength: string | null;
  final_url: string | null;
  headlines: string[];
  descriptions: string[];
  ad_group_id: string;
  ad_group: string;
  campaign: string;
}

export interface GoogleAdsSearchTermRow extends GoogleAdsMetrics {
  search_term: string;
  added_or_excluded: string | null;
  campaign_id: string;
  campaign: string;
  ad_group: string;
}

export interface GoogleAdsBiddingStrategyRow {
  campaign_id: string;
  campaign: string;
  status: string;
  strategy: string | null;
  target_cpa: number | null;
  target_roas: number | null;
}

export interface GoogleAdsConversionActionRow {
  conversion_action_id: string;
  name: string;
  status: string;
  type: string | null;
  category: string | null;
  origin: string | null;
  primary: boolean;
}

export interface GoogleAdsReportRows {
  account: GoogleAdsAccountRow;
  campaigns: GoogleAdsCampaignRow;
  ad_groups: GoogleAdsAdGroupRow;
  keywords: GoogleAdsKeywordRow;
  ads: GoogleAdsAdRow;
  search_terms: GoogleAdsSearchTermRow;
  bidding_strategies: GoogleAdsBiddingStrategyRow;
  conversion_actions: GoogleAdsConversionActionRow;
}

export interface GoogleAdsReport<K extends keyof GoogleAdsReportRows> {
  kind: K;
  days: number;
  currency_code: string | null;
  account_name: string | null;
  rows: Array<GoogleAdsReportRows[K]>;
}

export interface GoogleAdsAuditCategory { category: string; label: string; weight: number }

export interface GoogleAdsAudit {
  id: string;
  created_at: string;
  window_days: number | null;
  status: GoogleAdsAuditStatus;
  health: number | null;
  coverage: number;
  categories: GoogleAdsAuditCategory[];
  controls: GoogleAdsControlResult[];
}

export interface GoogleAdsLocation {
  id: string;
  name: string;
  type: string | null;
  country_code: string | null;
  reach: number | null;
}

export interface GoogleAdsLanguage { id: string; name: string; code: string | null }

export interface GoogleAdsDraft {
  id: string;
  name: string;
  status: GoogleAdsDraftStatus;
  spec: GoogleAdsCampaignSpec;
  issues: GoogleAdsSpecIssue[];
  campaign_id: string | null;
  launched_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface GoogleAdsSavedDraft {
  id: string;
  name: string;
  status: GoogleAdsDraftStatus;
  spec: GoogleAdsCampaignSpec;
  issues: GoogleAdsSpecIssue[];
}

export interface GoogleAdsLaunchResult {
  ok: boolean;
  launched: boolean;
  validated?: boolean;
  issues: GoogleAdsSpecIssue[];
  google_errors?: string[];
  error?: string;
  campaign_id?: string | null;
  campaign_status?: string;
  recovered?: boolean;
}

export interface GoogleAdsChangeLogEntry {
  id: string;
  actor_user_id: string | null;
  source: 'ui' | 'agent';
  operation: string;
  target: string | null;
  summary: string;
  status: 'applied' | 'failed' | 'unknown';
  error: string | null;
  created_at: string;
}

export interface GoogleAdsConversionActionCreated {
  conversion_action_id: string;
  name: string;
  tag_snippets: Array<{ type?: string; pageFormat?: string; globalSiteTag?: string; eventSnippet?: string }>;
}

export interface GoogleAdsWebsiteOption { id: string; url: string; display_name: string | null }

async function call<T>(workspaceId: string, action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('google-ads-api', {
    body: { action, workspace_id: workspaceId, ...extra },
  });
  if (error) {
    const parsed = await parseEdgeError(error, 'Google Ads request failed');
    throw new GoogleAdsApiError(parsed.message, parsed.status, parsed.code);
  }
  return data as T;
}

const issuesOf = (raw: unknown): GoogleAdsSpecIssue[] => (Array.isArray(raw) ? (raw as GoogleAdsSpecIssue[]) : []);

export const googleAdsService = {
  status: (ws: string) => call<GoogleAdsStatus>(ws, 'status'),

  async connectUrl(ws: string): Promise<string> {
    const res = await call<{ auth_url?: string }>(ws, 'connect');
    if (!res.auth_url) throw new GoogleAdsApiError('Google did not return a sign-in address.');
    return res.auth_url;
  },

  disconnect: (ws: string) => call<{ ok: boolean; google_access_revoked?: boolean }>(ws, 'disconnect'),

  listAccounts: (ws: string) => call<GoogleAdsAccountList>(ws, 'list_accounts'),

  setAccount: (ws: string, customerId: string) =>
    call<{ ok: boolean; connection: GoogleAdsConnection }>(ws, 'set_account', { customer_id: customerId }),

  setSettings: (ws: string, patch: { max_daily_budget?: number | null; website_id?: string | null }) =>
    call<{ ok: boolean; connection: GoogleAdsConnection }>(ws, 'set_settings', patch),

  report: <K extends keyof GoogleAdsReportRows>(ws: string, kind: K, days: number, limit = 200) =>
    call<GoogleAdsReport<K>>(ws, 'report', { kind, days, limit }),

  async runAudit(ws: string, days: number): Promise<GoogleAdsAudit> {
    const res = await call<Omit<GoogleAdsAudit, 'window_days'> & { days: number }>(ws, 'audit', { days });
    return { ...res, window_days: res.days };
  },

  async suggestLocations(ws: string, query: string, countryCode?: string): Promise<GoogleAdsLocation[]> {
    const res = await call<{ locations: GoogleAdsLocation[] }>(ws, 'suggest_locations', {
      query, ...(countryCode ? { country_code: countryCode } : {}),
    });
    return res.locations ?? [];
  },

  async listLanguages(ws: string): Promise<GoogleAdsLanguage[]> {
    const res = await call<{ languages: GoogleAdsLanguage[] }>(ws, 'list_languages');
    return (res.languages ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  },

  async saveDraft(ws: string, spec: GoogleAdsCampaignSpec, draftId?: string): Promise<GoogleAdsSavedDraft> {
    const res = await call<{ ok: boolean; draft: GoogleAdsSavedDraft }>(ws, 'draft_save', {
      spec, ...(draftId ? { draft_id: draftId } : {}),
    });
    return res.draft;
  },

  deleteDraft: (ws: string, draftId: string) => call<{ ok: boolean }>(ws, 'draft_delete', { draft_id: draftId }),

  launch: (ws: string, draftId: string, validateOnly = false) =>
    call<GoogleAdsLaunchResult>(ws, 'launch', { draft_id: draftId, validate_only: validateOnly }),

  setCampaignStatus: (ws: string, campaignId: string, status: GoogleAdsEntityStatus) =>
    call<{ ok: boolean; status: string; daily_budget: number }>(ws, 'set_campaign_status', { campaign_id: String(campaignId), status }),

  setCampaignBudget: (ws: string, campaignId: string, dailyBudget: number) =>
    call<{ ok: boolean; previous: number; daily_budget: number }>(ws, 'set_campaign_budget', {
      campaign_id: String(campaignId), daily_budget: dailyBudget,
    }),

  updateCampaign: (ws: string, campaignId: string, patch: {
    name?: string; target_cpa?: number; target_roas?: number; search_partners?: boolean; display?: boolean;
  }) => call<{ ok: boolean; changed: string[] }>(ws, 'update_campaign', { campaign_id: String(campaignId), ...patch }),

  setAdStatus: (ws: string, adGroupId: string, adId: string, status: GoogleAdsEntityStatus) =>
    call<{ ok: boolean; status: string }>(ws, 'set_ad_status', { ad_group_id: String(adGroupId), ad_id: String(adId), status }),

  setKeywordStatus: (ws: string, adGroupId: string, criterionId: string, status: GoogleAdsEntityStatus) =>
    call<{ ok: boolean; status: string }>(ws, 'set_keyword_status', {
      ad_group_id: String(adGroupId), criterion_id: String(criterionId), status,
    }),

  addNegativeKeywords: (ws: string, campaignId: string, keywords: GoogleAdsKeywordSpec[]) =>
    call<{ ok: boolean; added: number }>(ws, 'add_negative_keywords', { campaign_id: String(campaignId), keywords }),

  addKeywords: (ws: string, adGroupId: string, keywords: GoogleAdsKeywordSpec[]) =>
    call<{ ok: boolean; added: number }>(ws, 'add_keywords', { ad_group_id: String(adGroupId), keywords }),

  createConversionAction: (ws: string, input: { name: string; category: GoogleAdsConversionCategory; default_value?: number }) =>
    call<GoogleAdsConversionActionCreated>(ws, 'create_conversion_action', input),

  async listDrafts(ws: string): Promise<GoogleAdsDraft[]> {
    const { data, error } = await supabase
      .from('google_ads_campaign_drafts')
      .select('id, name, spec, issues, status, campaign_id, launched_at, last_error, created_at, updated_at')
      .eq('workspace_id', ws)
      .order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((d) => ({
      ...d,
      status: d.status as GoogleAdsDraftStatus,
      spec: normalizeGoogleAdsCampaignSpec(d.spec),
      issues: issuesOf(d.issues),
    }));
  },

  async listChangeLog(ws: string, limit = 200): Promise<GoogleAdsChangeLogEntry[]> {
    const { data, error } = await supabase
      .from('google_ads_change_log')
      .select('id, actor_user_id, source, operation, target, summary, status, error, created_at')
      .eq('workspace_id', ws)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as GoogleAdsChangeLogEntry[];
  },

  async latestAudit(ws: string): Promise<GoogleAdsAudit | null> {
    const { data, error } = await supabase
      .from('google_ads_audits')
      .select('id, window_days, status, health, coverage, controls, created_at')
      .eq('workspace_id', ws)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return {
      id: data.id,
      created_at: data.created_at,
      window_days: data.window_days,
      status: data.status as GoogleAdsAuditStatus,
      health: data.health,
      coverage: data.coverage,
      categories: [],
      controls: Array.isArray(data.controls) ? (data.controls as unknown as GoogleAdsControlResult[]) : [],
    };
  },

  async listWebsites(ws: string): Promise<GoogleAdsWebsiteOption[]> {
    const { data, error } = await supabase
      .from('user_websites')
      .select('id, url, display_name')
      .eq('workspace_id', ws)
      .order('url');
    if (error) throw new Error(error.message);
    return data ?? [];
  },
};
