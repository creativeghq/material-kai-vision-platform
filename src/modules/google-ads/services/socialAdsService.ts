import { supabase } from '@/integrations/supabase/client';
import { parseEdgeError } from '@/utils/edgeError';

import type { AdButton, AdDraft, AdNetwork, AdSpecialCategory } from '@/modules/creative-studio/adDraft';
import { GoogleAdsApiError } from './googleAdsService';

export interface AdsLimit { max_daily_budget: number | null; currency_code: string }

export interface SocialConnection {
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
  connection: SocialConnection | null;
  tiktok: SocialConnection | null;
  can_manage: boolean;
  limit: AdsLimit | null;
}

export const connectionOf = (s: SocialAdsStatus, network: AdNetwork) => (network === 'tiktok' ? s.tiktok : s.connection);

export interface NetworkLive { network: 'google' | AdNetwork; currency_code: string | null; daily_total: number | null; error: string | null }

export interface SocialAccountOption {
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

export interface SocialCampaignRow {
  campaign_id: string;
  name: string;
  status: string;
  review: string | null;
  daily_budget: number | null;
  budget_editable: boolean;
  cost: number | null;
  impressions: number | null;
  clicks: number | null;
  enquiries: number | null;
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

export interface BoostablePost {
  post_id: string;
  platform: string;
  caption: string | null;
  image_url: string | null;
  published_at: string | null;
  housing: boolean;
  status: PlanAd['status'];
  campaign_id: string | null;
  last_error: string | null;
}

export interface BoostRequest {
  post_id: string;
  goal: string;
  daily_budget: number | null;
  countries: string[];
  places: AdPlace[];
  landing_url?: string;
  button?: AdButton;
  special_category?: AdSpecialCategory;
  validate_only?: boolean;
  checked?: boolean;
}

export interface NetworkResult {
  network: 'google' | AdNetwork;
  account_name: string | null;
  currency_code: string | null;
  cost: number | null;
  enquiries: number | null;
  cost_per_enquiry: number | null;
  error: string | null;
}

export interface CampaignResult extends Pick<NetworkResult, 'network' | 'currency_code' | 'cost' | 'enquiries' | 'cost_per_enquiry'> {
  campaign_id: string | null;
  name: string;
  inbox_enquiries: number | null;
  won_orders: number | null;
  won_value_eur: number | null;
}

export interface AdsResults { days: number; networks: NetworkResult[]; campaigns: CampaignResult[]; counted: Record<'google' | AdNetwork, string> }

export interface LibraryAd {
  ad_id: string;
  company: string | null;
  page_id: string | null;
  text: string | null;
  started: string | null;
  stopped: string | null;
  platforms: string[];
  people_reached_eu: number | null;
  url: string;
}

export interface LibrarySearch { query: string; countries: string[]; status: 'ACTIVE' | 'INACTIVE' | 'ALL'; exact: boolean; page_ids?: string[]; cursor?: string }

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
  connectUrl: async (ws: string, network: AdNetwork) => (await call<{ auth_url: string }>(ws, 'connect', { network })).auth_url,
  completeConnect: (ws: string, network: AdNetwork, account_id: string) => call<{ ok: boolean }>(ws, 'complete_connect', { network, account_id }),
  disconnect: (ws: string, network: AdNetwork) => call<{ ok: boolean; access_revoked: boolean }>(ws, 'disconnect', { network }),
  listAccounts: (ws: string, network: AdNetwork) => call<{ accounts: SocialAccountOption[]; pages: Array<{ id: string; name: string; is_default: boolean }> }>(ws, 'list_accounts', { network }),
  setAccount: (ws: string, network: AdNetwork, platform_ad_account_id: string) => call<{ ok: boolean }>(ws, 'set_account', { network, platform_ad_account_id }),
  setSettings: (ws: string, network: AdNetwork, patch: { advertiser_name?: string; page_id?: string }) => call<{ ok: boolean }>(ws, 'set_settings', { ...patch, network }),
  planAds: async (ws: string) => (await call<{ ads: PlanAd[] }>(ws, 'plan_ads')).ads,
  searchPlaces: async (ws: string, network: AdNetwork, query: string, country_code?: string) => (await call<{ places: AdPlace[] }>(ws, 'search_places', { network, query, country_code })).places,
  launchOptions: async (ws: string, network: AdNetwork, goal: string) => (await call<{ options: Array<{ id: string; name: string }> }>(ws, 'launch_options', { network, goal })).options,
  launch: (ws: string, network: AdNetwork, input: LaunchInput) => call<LaunchResult>(ws, 'launch', { ...input, network }),
  boostablePosts: async (ws: string, network: AdNetwork) => (await call<{ posts: BoostablePost[] }>(ws, 'boostable_posts', { network })).posts,
  boost: (ws: string, network: AdNetwork, input: BoostRequest) => call<LaunchResult>(ws, 'boost', { ...input, network }),
  results: (ws: string, days: number) => call<AdsResults>(ws, 'results', { days }),
  searchLibrary: (ws: string, input: LibrarySearch) => call<{ ads: LibraryAd[]; next_cursor: string | null }>(ws, 'ad_library', input),
  report: (ws: string, network: AdNetwork, days: number) => call<{ currency_code: string | null; account_name: string | null; rows: SocialCampaignRow[] }>(ws, 'report', { network, days }),
  setCampaignStatus: (ws: string, network: AdNetwork, row: SocialCampaignRow, status: 'ACTIVE' | 'PAUSED') => call<{ ok: boolean }>(ws, 'set_campaign_status', { network, campaign_id: row.campaign_id, name: row.name, status }),
  setCampaignBudget: (ws: string, network: AdNetwork, campaign_id: string, daily_budget: number) => call<{ ok: boolean }>(ws, 'set_campaign_budget', { network, campaign_id, daily_budget }),
};
