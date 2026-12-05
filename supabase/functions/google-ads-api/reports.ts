/** The GAQL behind each report, flattened to rows in currency units, plus the audit's evidence reads. */
// deno-lint-ignore-file no-explicit-any
import type { GoogleAdsReportKind } from '../_shared/google-ads/campaignSpec.generated.ts';
import { fromMicros } from '../_shared/google-ads/campaignSpec.generated.ts';
import type { GoogleAdsAuditEvidence } from '../_shared/google-ads/audit.generated.ts';
import { type Ads, dateClause } from './gads.ts';

type Row = Record<string, any>;
const n = (v: unknown) => Number(v ?? 0);
const share = (v: unknown): number | null => (v === undefined || v === null ? null : Number(v));

const METRICS = 'metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value';

function metrics(m: Row = {}) {
  const cost = fromMicros(m.costMicros);
  const clicks = n(m.clicks);
  const impressions = n(m.impressions);
  const conversions = n(m.conversions);
  return {
    cost: Math.round(cost * 100) / 100,
    clicks,
    impressions,
    conversions: Math.round(conversions * 100) / 100,
    conversion_value: Math.round(n(m.conversionsValue) * 100) / 100,
    ctr: impressions ? Math.round((clicks / impressions) * 10000) / 100 : null,
    avg_cpc: clicks ? Math.round((cost / clicks) * 100) / 100 : null,
    cost_per_conversion: conversions ? Math.round((cost / conversions) * 100) / 100 : null,
  };
}

const QUERIES: Record<GoogleAdsReportKind, (where: string) => { query: string; map: (r: Row) => Row }> = {
  account: (where) => ({
    query: `SELECT customer.id, customer.descriptive_name, customer.currency_code, ${METRICS} FROM customer WHERE ${where}`,
    map: (r) => ({ customer_id: r.customer?.id, name: r.customer?.descriptiveName, currency: r.customer?.currencyCode, ...metrics(r.metrics) }),
  }),
  campaigns: (where) => ({
    query: `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, `
      + `campaign_budget.amount_micros, metrics.search_impression_share, metrics.search_budget_lost_impression_share, `
      + `metrics.search_rank_lost_impression_share, ${METRICS} FROM campaign WHERE ${where} AND campaign.status != 'REMOVED' `
      + 'ORDER BY metrics.cost_micros DESC',
    map: (r) => ({
      campaign_id: r.campaign?.id, name: r.campaign?.name, status: r.campaign?.status,
      channel: r.campaign?.advertisingChannelType, bidding: r.campaign?.biddingStrategyType,
      daily_budget: fromMicros(r.campaignBudget?.amountMicros),
      impression_share: share(r.metrics?.searchImpressionShare),
      budget_lost_share: share(r.metrics?.searchBudgetLostImpressionShare),
      rank_lost_share: share(r.metrics?.searchRankLostImpressionShare),
      ...metrics(r.metrics),
    }),
  }),
  ad_groups: (where) => ({
    query: `SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id, campaign.name, ${METRICS} FROM ad_group `
      + `WHERE ${where} AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC`,
    map: (r) => ({
      ad_group_id: r.adGroup?.id, name: r.adGroup?.name, status: r.adGroup?.status,
      campaign_id: r.campaign?.id, campaign: r.campaign?.name, ...metrics(r.metrics),
    }),
  }),
  keywords: (where) => ({
    query: 'SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, '
      + `ad_group_criterion.status, ad_group_criterion.quality_info.quality_score, ad_group.id, ad_group.name, campaign.name, ${METRICS} `
      + `FROM keyword_view WHERE ${where} AND ad_group_criterion.status != 'REMOVED' AND campaign.status != 'REMOVED' `
      + 'ORDER BY metrics.cost_micros DESC',
    map: (r) => ({
      criterion_id: r.adGroupCriterion?.criterionId, keyword: r.adGroupCriterion?.keyword?.text,
      match_type: r.adGroupCriterion?.keyword?.matchType, status: r.adGroupCriterion?.status,
      quality_score: r.adGroupCriterion?.qualityInfo?.qualityScore ?? null,
      ad_group_id: r.adGroup?.id, ad_group: r.adGroup?.name, campaign: r.campaign?.name, ...metrics(r.metrics),
    }),
  }),
  ads: (where) => ({
    query: 'SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad_strength, ad_group_ad.ad.final_urls, '
      + 'ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group.id, ad_group.name, '
      + `campaign.name, ${METRICS} FROM ad_group_ad WHERE ${where} AND ad_group_ad.status != 'REMOVED' AND campaign.status != 'REMOVED' `
      + 'ORDER BY metrics.cost_micros DESC',
    map: (r) => ({
      ad_id: r.adGroupAd?.ad?.id, type: r.adGroupAd?.ad?.type, status: r.adGroupAd?.status, ad_strength: r.adGroupAd?.adStrength ?? null,
      final_url: (r.adGroupAd?.ad?.finalUrls ?? [])[0] ?? null,
      headlines: ((r.adGroupAd?.ad?.responsiveSearchAd?.headlines ?? []) as Row[]).map((h) => h.text),
      descriptions: ((r.adGroupAd?.ad?.responsiveSearchAd?.descriptions ?? []) as Row[]).map((d) => d.text),
      ad_group_id: r.adGroup?.id, ad_group: r.adGroup?.name, campaign: r.campaign?.name, ...metrics(r.metrics),
    }),
  }),
  search_terms: (where) => ({
    query: `SELECT search_term_view.search_term, search_term_view.status, campaign.id, campaign.name, ad_group.name, ${METRICS} `
      + `FROM search_term_view WHERE ${where} ORDER BY metrics.cost_micros DESC`,
    map: (r) => ({
      search_term: r.searchTermView?.searchTerm, added_or_excluded: r.searchTermView?.status,
      campaign_id: r.campaign?.id, campaign: r.campaign?.name, ad_group: r.adGroup?.name, ...metrics(r.metrics),
    }),
  }),
  bidding_strategies: () => ({
    query: 'SELECT campaign.id, campaign.name, campaign.status, campaign.bidding_strategy_type, campaign.maximize_conversions.target_cpa_micros, '
      + "campaign.maximize_conversion_value.target_roas, campaign.target_cpa.target_cpa_micros, campaign.target_roas.target_roas FROM campaign "
      + "WHERE campaign.status != 'REMOVED'",
    map: (r) => ({
      campaign_id: r.campaign?.id, campaign: r.campaign?.name, status: r.campaign?.status, strategy: r.campaign?.biddingStrategyType,
      target_cpa: fromMicros(r.campaign?.maximizeConversions?.targetCpaMicros ?? r.campaign?.targetCpa?.targetCpaMicros) || null,
      target_roas: r.campaign?.maximizeConversionValue?.targetRoas ?? r.campaign?.targetRoas?.targetRoas ?? null,
    }),
  }),
  conversion_actions: () => ({
    query: 'SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type, conversion_action.category, '
      + "conversion_action.origin, conversion_action.primary_for_goal FROM conversion_action WHERE conversion_action.status != 'REMOVED'",
    map: (r) => ({
      conversion_action_id: r.conversionAction?.id, name: r.conversionAction?.name, status: r.conversionAction?.status,
      type: r.conversionAction?.type, category: r.conversionAction?.category, origin: r.conversionAction?.origin,
      primary: r.conversionAction?.primaryForGoal === true,
    }),
  }),
};

export async function runReport(ads: Ads, kind: GoogleAdsReportKind, tz: string | null, days: number, limit: number): Promise<Row[]> {
  const { query, map } = QUERIES[kind](dateClause(tz, days));
  return (await ads.search(query, limit)).map(map);
}

/** Each read is isolated: one that fails becomes `null`, so its controls answer "unknown". */
export async function gatherAuditEvidence(ads: Ads, tz: string | null, days: number): Promise<GoogleAdsAuditEvidence> {
  const safe = async <T>(label: string, run: () => Promise<T>): Promise<T | null> => {
    try { return await run(); } catch (e) { console.error(`[google-ads-api] audit read failed: ${label}`, (e as Error).message); return null; }
  };
  const where = dateClause(tz, days);
  const [account, conversionActions, searchTerms, keywords, negatives, campaigns, adGroups, ads_] = await Promise.all([
    safe('account', () => runReport(ads, 'account', tz, days, 10)),
    safe('conversion_actions', () => runReport(ads, 'conversion_actions', tz, days, 500)),
    safe('search_terms', () => runReport(ads, 'search_terms', tz, days, 5000)),
    safe('keywords', () => ads.search(
      'SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, campaign.name, metrics.impressions FROM keyword_view '
      + `WHERE ${where} AND ad_group_criterion.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'`, 10000)),
    safe('negatives', () => ads.search(
      'SELECT campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign.name FROM campaign_criterion '
      + "WHERE campaign_criterion.type = 'KEYWORD' AND campaign_criterion.negative = TRUE AND campaign.status = 'ENABLED'", 10000)),
    safe('campaigns', () => ads.search(
      'SELECT campaign.name, campaign.advertising_channel_type, campaign.network_settings.target_content_network, metrics.cost_micros, '
      + 'metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share FROM campaign '
      + `WHERE ${where} AND campaign.status = 'ENABLED'`, 2000)),
    safe('ad_groups', () => ads.search(
      "SELECT ad_group.id, ad_group.name, campaign.name FROM ad_group WHERE ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED' "
      + "AND campaign.advertising_channel_type = 'SEARCH'", 5000)),
    safe('ads', () => ads.search(
      'SELECT ad_group.id, ad_group.name, ad_group_ad.ad_strength FROM ad_group_ad '
      + "WHERE ad_group_ad.status = 'ENABLED' AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ad_group.status = 'ENABLED' "
      + "AND campaign.status = 'ENABLED'", 10000)),
  ]);
  const adsPerGroup = new Map<string, number>();
  for (const a of ads_ ?? []) adsPerGroup.set(String(a.adGroup?.id), (adsPerGroup.get(String(a.adGroup?.id)) ?? 0) + 1);
  return {
    spend: account ? account.reduce((s, r) => s + n(r.cost), 0) : null,
    conversions: account ? account.reduce((s, r) => s + n(r.conversions), 0) : null,
    conversionActions: conversionActions?.map((a) => ({
      name: String(a.name ?? ''), category: String(a.category ?? ''), origin: String(a.origin ?? ''),
      primary: a.primary === true, enabled: a.status === 'ENABLED',
    })) ?? null,
    searchTerms: searchTerms?.map((t) => ({ term: String(t.search_term ?? ''), cost: n(t.cost), clicks: n(t.clicks), conversions: n(t.conversions) })) ?? null,
    keywords: keywords && negatives ? [
      ...keywords.map((k) => ({
        campaign: String(k.campaign?.name ?? ''), text: String(k.adGroupCriterion?.keyword?.text ?? ''),
        matchType: String(k.adGroupCriterion?.keyword?.matchType ?? ''), negative: false, impressions: n(k.metrics?.impressions),
      })),
      ...negatives.map((k) => ({
        campaign: String(k.campaign?.name ?? ''), text: String(k.campaignCriterion?.keyword?.text ?? ''),
        matchType: String(k.campaignCriterion?.keyword?.matchType ?? ''), negative: true, impressions: 0,
      })),
    ] : null,
    campaigns: campaigns?.map((c) => ({
      name: String(c.campaign?.name ?? ''), channel: String(c.campaign?.advertisingChannelType ?? ''), cost: fromMicros(c.metrics?.costMicros),
      budgetLostIs: share(c.metrics?.searchBudgetLostImpressionShare), rankLostIs: share(c.metrics?.searchRankLostImpressionShare),
      display: c.campaign?.networkSettings?.targetContentNetwork === true,
    })) ?? null,
    adGroups: adGroups && ads_ ? adGroups.map((g) => ({
      campaign: String(g.campaign?.name ?? ''), name: String(g.adGroup?.name ?? ''), responsiveAds: adsPerGroup.get(String(g.adGroup?.id)) ?? 0,
    })) : null,
    ads: ads_?.map((a) => ({ adGroup: String(a.adGroup?.name ?? ''), strength: String(a.adGroupAd?.adStrength ?? '') })) ?? null,
  };
}
