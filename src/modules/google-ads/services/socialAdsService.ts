import { supabase } from '@/integrations/supabase/client';
import { parseEdgeError } from '@/utils/edgeError';

import type { AdDraft } from '@/modules/creative-studio/adDraft';
import { GoogleAdsApiError } from './googleAdsService';

export interface AdsLimit { max_daily_budget: number | null; currency_code: string }

export interface MetaConnection {
  status: 'pending_account' | 'active';
  platform_ad_account_id: string | null;
  account_name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  min_daily_budget: number | null;
  page_id: string | null;
  page_name: string | null;
  advertiser_name: string | null;
}

export interface SocialAdsStatus {
  configured: boolean;
  connection: MetaConnection | null;
  can_manage: boolean;
  limit: AdsLimit | null;
}

export interface NetworkLive { network: 'google' | 'meta'; currency_code: string | null; daily_total: number | null; error: string | null }

export interface MetaAccountOption {
  platform_ad_account_id: string;
  name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  usable: boolean;
  reason: string | null;
  billing_missing: boolean;
}

export interface AdPlace { key: string; name: string; type: 'city' | 'region'; country_code: string | null }

export interface PlanAd {
  plan_id: string;
  plan_title: string;
  group: string;
  ad: AdDraft;
  caption: string | null;
  image_url: string | null;
  video_url: string | null;
  ready: boolean;
  status: 'draft' | 'creating' | 'created' | 'failed' | 'unknown';
  campaign_id: string | null;
  last_error: string | null;
}

export interface MetaCampaignRow {
  campaign_id: string;
  name: string;
  status: string;
  review: string | null;
  daily_budget: number | null;
  budget_editable: boolean;
  cost: number | null;
  impressions: number | null;
  clicks: number | null;
}

export interface LaunchInput {
  plan_id: string;
  group: string;
  daily_budget: number | null;
  places: AdPlace[];
  whole_country: boolean;
  lead_form_id?: string;
  pixel_id?: string;
  validate_only?: boolean;
  checked?: boolean;
}

export interface LaunchResult { ok: boolean; launched: boolean; validated?: boolean; pending?: boolean; problems: string[]; campaign_id?: string | null }

async function call<T>(workspaceId: string, action: string, extra: object = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('social-ads-api', { body: { ...extra, action, workspace_id: workspaceId } });
  if (error) {
    const parsed = await parseEdgeError(error, 'The ads request failed');
    throw new GoogleAdsApiError(parsed.message, parsed.status, parsed.code);
  }
  return data as T;
}

export const socialAdsService = {
  status: (ws: string) => call<SocialAdsStatus>(ws, 'status'),
  liveTotals: (ws: string) => call<{ limit: AdsLimit | null; networks: NetworkLive[] }>(ws, 'live_totals'),
  setLimit: (ws: string, max_daily_budget: number | null, currency_code: string) => call<{ ok: boolean }>(ws, 'set_limit', { max_daily_budget, currency_code }),
  connectUrl: async (ws: string) => (await call<{ auth_url: string }>(ws, 'connect')).auth_url,
  completeConnect: (ws: string, account_id: string) => call<{ ok: boolean }>(ws, 'complete_connect', { account_id }),
  disconnect: (ws: string) => call<{ ok: boolean; access_revoked: boolean }>(ws, 'disconnect'),
  listAccounts: (ws: string) => call<{ accounts: MetaAccountOption[]; pages: Array<{ id: string; name: string; is_default: boolean }> }>(ws, 'list_accounts'),
  setAccount: (ws: string, platform_ad_account_id: string) => call<{ ok: boolean }>(ws, 'set_account', { platform_ad_account_id }),
  setSettings: (ws: string, patch: { advertiser_name?: string; page_id?: string }) => call<{ ok: boolean }>(ws, 'set_settings', patch),
  planAds: async (ws: string) => (await call<{ ads: PlanAd[] }>(ws, 'plan_ads')).ads,
  searchPlaces: async (ws: string, query: string, country_code?: string) => (await call<{ places: AdPlace[] }>(ws, 'search_places', { query, country_code })).places,
  launchOptions: async (ws: string, goal: string) => (await call<{ options: Array<{ id: string; name: string }> }>(ws, 'launch_options', { goal })).options,
  launch: (ws: string, input: LaunchInput) => call<LaunchResult>(ws, 'launch', input),
  report: (ws: string, days: number) => call<{ currency_code: string | null; account_name: string | null; rows: MetaCampaignRow[] }>(ws, 'report', { days }),
  setCampaignStatus: (ws: string, row: MetaCampaignRow, status: 'ACTIVE' | 'PAUSED') => call<{ ok: boolean }>(ws, 'set_campaign_status', { campaign_id: row.campaign_id, name: row.name, status }),
  setCampaignBudget: (ws: string, campaign_id: string, daily_budget: number) => call<{ ok: boolean }>(ws, 'set_campaign_budget', { campaign_id, daily_budget }),
};
