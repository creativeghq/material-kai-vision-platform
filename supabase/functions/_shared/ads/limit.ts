/** One daily spending limit for every ad network of a workspace, checked against what is live on all of them right now. */
import { HttpError } from '../api-logger.ts';
import { fromMicros } from '../google-ads/campaignSpec.generated.ts';
import { accessTokenFor, adsClient, CONNECTION_COLUMNS, type Ads, type Connection } from '../google-ads/client.ts';
import { ensureZernioSecrets } from '../zernio.ts';
import { zernioV2All } from '../zernio-v2.ts';
import { campaignDailyBudget, type LiveAdSet, type LiveCampaign } from './metaAd.ts';

type Db = any;
export type AdsNetwork = 'google' | 'meta';
export const ADS_NETWORK_NAMES: Record<AdsNetwork, string> = { google: 'Google Ads', meta: 'Facebook and Instagram' };

export interface AdsLimit { max_daily_budget: number | null; currency_code: string }
export interface NetworkLive { network: AdsNetwork; currency_code: string | null; daily_total: number | null; error: string | null }

export async function readAdsLimit(db: Db, workspaceId: string): Promise<AdsLimit | null> {
  const { data, error } = await db.from('workspace_ads_settings').select('max_daily_budget, currency_code').eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the spending limit: ${error.message}`);
  return data ? { max_daily_budget: data.max_daily_budget === null ? null : Number(data.max_daily_budget), currency_code: data.currency_code } : null;
}

/** The limit, in the currency of the account about to spend. Without one, nothing may be started. */
export async function requireAdsLimit(db: Db, workspaceId: string, currency: string | null): Promise<number> {
  const limit = await readAdsLimit(db, workspaceId);
  if (!limit?.max_daily_budget) {
    throw new HttpError(409, 'No daily spending limit is set. A workspace admin sets it under Ads → Settings before anything can spend.');
  }
  if (!currency || currency !== limit.currency_code) {
    throw new HttpError(409, `The spending limit is in ${limit.currency_code} but this ad account spends in ${currency ?? 'an unknown currency'}, so the two cannot be compared.`);
  }
  return limit.max_daily_budget;
}

export async function googleEnabledDaily(ads: Ads, exceptCampaignId?: string): Promise<number> {
  const rows = await ads.search(
    "SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros FROM campaign WHERE campaign.status = 'ENABLED'", 5000);
  const budgets = new Map<string, number>();
  for (const r of rows) {
    if (String(r.campaign?.id) === exceptCampaignId) continue;
    budgets.set(String(r.campaign?.campaignBudget), fromMicros(r.campaignBudget?.amountMicros));
  }
  return [...budgets.values()].reduce((s, v) => s + v, 0);
}

export async function metaLive(adAccountId: string): Promise<{ campaigns: LiveCampaign[]; adSets: LiveAdSet[] }> {
  const path = `/ad-accounts/${encodeURIComponent(adAccountId)}`;
  const [campaigns, adSets] = await Promise.all([
    zernioV2All(`${path}/live-campaigns`, { status: 'ACTIVE,IN_PROCESS,WITH_ISSUES', limit: 200 }),
    zernioV2All(`${path}/live-ad-sets`, { status: 'ACTIVE,IN_PROCESS,WITH_ISSUES,CAMPAIGN_PAUSED', limit: 200 }),
  ]);
  return { campaigns, adSets };
}

/** What each connected network may spend per day now. A network that cannot be read carries its error, never a zero. */
export async function liveDailyBudgets(
  db: Db, workspaceId: string, except?: { network: AdsNetwork; campaignId: string },
): Promise<NetworkLive[]> {
  const [g, m] = await Promise.all([
    db.from('google_ads_connections').select(CONNECTION_COLUMNS).eq('workspace_id', workspaceId).neq('status', 'disconnected').maybeSingle(),
    db.from('social_ads_connections').select('ad_account_id, currency_code').eq('workspace_id', workspaceId).eq('network', 'meta').eq('status', 'active').maybeSingle(),
  ]);
  if (g.error || m.error) throw new HttpError(500, `Could not read the ad connections: ${(g.error ?? m.error).message}`);
  const jobs: Array<Promise<NetworkLive>> = [];
  const read = async (network: AdsNetwork, currency: string | null, total: () => Promise<number>): Promise<NetworkLive> => {
    try {
      return { network, currency_code: currency, daily_total: await total(), error: null };
    } catch (e) {
      return { network, currency_code: currency, daily_total: null, error: (e as Error).message };
    }
  };
  const google = g.data as Connection | null;
  if (google?.customer_id) {
    jobs.push(read('google', google.currency_code, async () => {
      const ads = await adsClient(db, await accessTokenFor(db, google.id), google.customer_id!, google.login_customer_id);
      return googleEnabledDaily(ads, except?.network === 'google' ? except.campaignId : undefined);
    }));
  }
  if (m.data?.ad_account_id) {
    jobs.push(read('meta', m.data.currency_code, async () => {
      await ensureZernioSecrets(db);
      const { campaigns, adSets } = await metaLive(m.data.ad_account_id);
      return campaigns
        .filter((c) => !(except?.network === 'meta' && String(c.platformCampaignId) === except.campaignId))
        .reduce((s, c) => s + campaignDailyBudget(c, adSets), 0);
    }));
  }
  return Promise.all(jobs);
}

export function checkRoom(limit: number, currency: string, amount: number, live: readonly NetworkLive[], what: string): string | null {
  const blind = live.find((n) => n.daily_total === null);
  if (blind) {
    return `${what} was stopped: ${ADS_NETWORK_NAMES[blind.network]} could not be read, so today's total spending is not known. ${blind.error ?? ''}`.trim();
  }
  const foreign = live.find((n) => n.daily_total! > 0 && n.currency_code !== currency);
  if (foreign) {
    return `${what} was stopped: ${ADS_NETWORK_NAMES[foreign.network]} spends in ${foreign.currency_code ?? 'an unknown currency'}, which cannot be added to a limit in ${currency}.`;
  }
  const total = live.reduce((s, n) => s + n.daily_total!, 0) + amount;
  if (Math.round(total * 100) <= Math.round(limit * 100)) return null;
  const parts = live.filter((n) => n.daily_total! > 0).map((n) => `${ADS_NETWORK_NAMES[n.network]} ${n.daily_total!.toFixed(2)}`).join(', ');
  return `${what} would put ${total.toFixed(2)} ${currency} per day live, above the workspace limit of ${limit.toFixed(2)}.${parts ? ` Already live: ${parts}.` : ''}`;
}

export async function requireRoom(
  db: Db, workspaceId: string, spend: { network: AdsNetwork; campaignId: string; amount: number; currency: string | null; what: string },
): Promise<void> {
  const limit = await requireAdsLimit(db, workspaceId, spend.currency);
  const live = await liveDailyBudgets(db, workspaceId, { network: spend.network, campaignId: spend.campaignId });
  const refusal = checkRoom(limit, spend.currency!, spend.amount, live, spend.what);
  if (refusal) throw new HttpError(409, refusal);
}
