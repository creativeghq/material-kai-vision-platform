// GENERATED MIRROR of src/modules/google-ads/campaignSpec.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.


export const GOOGLE_ADS_MATCH_TYPES = ['EXACT', 'PHRASE', 'BROAD'] as const;
export type GoogleAdsMatchType = (typeof GOOGLE_ADS_MATCH_TYPES)[number];

export const GOOGLE_ADS_BIDDING_STRATEGIES = [
  'MAXIMIZE_CONVERSIONS', 'TARGET_CPA', 'MAXIMIZE_CONVERSION_VALUE', 'TARGET_ROAS', 'MAXIMIZE_CLICKS', 'MANUAL_CPC',
] as const;
export type GoogleAdsBiddingStrategy = (typeof GOOGLE_ADS_BIDDING_STRATEGIES)[number];

export const GOOGLE_ADS_BIDDING_LABELS: Record<GoogleAdsBiddingStrategy, string> = {
  MAXIMIZE_CONVERSIONS: 'Maximize Conversions',
  TARGET_CPA: 'Target CPA',
  MAXIMIZE_CONVERSION_VALUE: 'Maximize Conversion Value',
  TARGET_ROAS: 'Target ROAS',
  MAXIMIZE_CLICKS: 'Maximize Clicks',
  MANUAL_CPC: 'Manual CPC',
};

export const GOOGLE_ADS_ENTITY_STATUSES = ['ENABLED', 'PAUSED', 'REMOVED'] as const;
export type GoogleAdsEntityStatus = (typeof GOOGLE_ADS_ENTITY_STATUSES)[number];

export const GOOGLE_ADS_REPORT_KINDS = [
  'account', 'campaigns', 'ad_groups', 'keywords', 'ads', 'search_terms', 'bidding_strategies', 'conversion_actions',
] as const;
export type GoogleAdsReportKind = (typeof GOOGLE_ADS_REPORT_KINDS)[number];

export const GOOGLE_ADS_REPORT_LABELS: Record<GoogleAdsReportKind, string> = {
  account: 'Account',
  campaigns: 'Campaigns',
  ad_groups: 'Ad Groups',
  keywords: 'Keywords',
  ads: 'Ads',
  search_terms: 'Search Terms',
  bidding_strategies: 'Bidding Strategies',
  conversion_actions: 'Conversion Actions',
};

export const GOOGLE_ADS_DRAFT_STATUSES = ['draft', 'launching', 'launched', 'launch_unknown', 'failed'] as const;
export type GoogleAdsDraftStatus = (typeof GOOGLE_ADS_DRAFT_STATUSES)[number];

export const GOOGLE_ADS_CONVERSION_CATEGORIES = [
  'SUBMIT_LEAD_FORM', 'CONTACT', 'PHONE_CALL_LEAD', 'REQUEST_QUOTE', 'BOOK_APPOINTMENT', 'PURCHASE', 'SIGNUP',
] as const;
export type GoogleAdsConversionCategory = (typeof GOOGLE_ADS_CONVERSION_CATEGORIES)[number];

export const GOOGLE_ADS_LIMITS = {
  headlineMin: 3,
  headlineMax: 15,
  headlineChars: 30,
  descriptionMin: 2,
  descriptionMax: 4,
  descriptionChars: 90,
  pathChars: 15,
  calloutChars: 25,
  keywordChars: 80,
  keywordWords: 10,
  campaignNameChars: 255,
} as const;

export interface GoogleAdsKeywordSpec { text: string; match_type: GoogleAdsMatchType }
export interface GoogleAdsRsaSpec {
  final_url: string;
  headlines: string[];
  descriptions: string[];
  path1?: string;
  path2?: string;
}
export interface GoogleAdsAdGroupSpec {
  name: string;
  max_cpc?: number;
  keywords: GoogleAdsKeywordSpec[];
  ads: GoogleAdsRsaSpec[];
}
export interface GoogleAdsTargetSpec { id: string; name: string }
export interface GoogleAdsCampaignSpec {
  name: string;
  daily_budget: number;
  bidding: { strategy: GoogleAdsBiddingStrategy; target_cpa?: number; target_roas?: number; max_cpc?: number };
  locations: GoogleAdsTargetSpec[];
  languages: GoogleAdsTargetSpec[];
  networks: { search_partners: boolean; display: boolean };
  negative_keywords: GoogleAdsKeywordSpec[];
  callouts: string[];
  ad_groups: GoogleAdsAdGroupSpec[];
}

export interface GoogleAdsSpecIssue { path: string; level: 'error' | 'warning'; message: string }

export function googleAdsTextLength(text: string): number {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    const wide = (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3)
      || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60)
      || (c >= 0xffe0 && c <= 0xffe6);
    n += wide ? 2 : 1;
  }
  return n;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isHttpUrl = (v: string): boolean => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(v);

function keywordOf(raw: unknown): GoogleAdsKeywordSpec {
  const o = obj(raw);
  const text = str(typeof raw === 'string' ? raw : o.text).replace(/^[[\]"+]+|[[\]"]+$/g, '').trim();
  const mt = str(o.match_type).toUpperCase();
  return {
    text,
    match_type: (GOOGLE_ADS_MATCH_TYPES as readonly string[]).includes(mt) ? (mt as GoogleAdsMatchType) : 'PHRASE',
  };
}

function targetOf(raw: unknown): GoogleAdsTargetSpec {
  const o = obj(raw);
  return { id: str(o.id ?? (typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '')), name: str(o.name) };
}

export function normalizeGoogleAdsCampaignSpec(raw: unknown): GoogleAdsCampaignSpec {
  const o = obj(raw);
  const bidding = obj(o.bidding);
  const networks = obj(o.networks);
  const strategy = str(bidding.strategy).toUpperCase();
  return {
    name: str(o.name),
    daily_budget: num(o.daily_budget) ?? 0,
    bidding: {
      strategy: (GOOGLE_ADS_BIDDING_STRATEGIES as readonly string[]).includes(strategy)
        ? (strategy as GoogleAdsBiddingStrategy) : 'MAXIMIZE_CLICKS',
      target_cpa: num(bidding.target_cpa),
      target_roas: num(bidding.target_roas),
      max_cpc: num(bidding.max_cpc),
    },
    locations: arr(o.locations).map(targetOf).filter((t) => t.id),
    languages: arr(o.languages).map(targetOf).filter((t) => t.id),
    networks: { search_partners: networks.search_partners === true, display: networks.display === true },
    negative_keywords: arr(o.negative_keywords).map(keywordOf).filter((k) => k.text),
    callouts: arr(o.callouts).map(str).filter(Boolean),
    ad_groups: arr(o.ad_groups).map((g) => {
      const ag = obj(g);
      return {
        name: str(ag.name),
        max_cpc: num(ag.max_cpc),
        keywords: arr(ag.keywords).map(keywordOf).filter((k) => k.text),
        ads: arr(ag.ads).map((a) => {
          const ad = obj(a);
          return {
            final_url: str(ad.final_url),
            headlines: arr(ad.headlines).map(str).filter(Boolean),
            descriptions: arr(ad.descriptions).map(str).filter(Boolean),
            path1: str(ad.path1) || undefined,
            path2: str(ad.path2) || undefined,
          };
        }),
      };
    }),
  };
}

function checkKeyword(k: GoogleAdsKeywordSpec, path: string, out: GoogleAdsSpecIssue[]) {
  if (googleAdsTextLength(k.text) > GOOGLE_ADS_LIMITS.keywordChars) {
    out.push({ path, level: 'error', message: `"${k.text.slice(0, 40)}…" is over ${GOOGLE_ADS_LIMITS.keywordChars} characters.` });
  }
  if (k.text.split(' ').length > GOOGLE_ADS_LIMITS.keywordWords) {
    out.push({ path, level: 'error', message: `"${k.text.slice(0, 40)}…" has more than ${GOOGLE_ADS_LIMITS.keywordWords} words.` });
  }
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const v of values) {
    const k = v.toLowerCase();
    if (seen.has(k)) dup.add(v); else seen.add(k);
  }
  return [...dup];
}

export function validateGoogleAdsCampaignSpec(spec: GoogleAdsCampaignSpec): GoogleAdsSpecIssue[] {
  const out: GoogleAdsSpecIssue[] = [];
  const L = GOOGLE_ADS_LIMITS;
  const err = (path: string, message: string) => out.push({ path, level: 'error', message });
  const warn = (path: string, message: string) => out.push({ path, level: 'warning', message });

  if (!spec.name) err('name', 'The campaign needs a name.');
  else if (spec.name.length > L.campaignNameChars) err('name', `The campaign name is over ${L.campaignNameChars} characters.`);
  if (!(spec.daily_budget > 0)) err('daily_budget', 'Set a daily budget above zero.');

  const b = spec.bidding;
  if (b.strategy === 'TARGET_CPA' && !(b.target_cpa && b.target_cpa > 0)) err('bidding.target_cpa', 'Target CPA needs a target cost per conversion.');
  if (b.strategy === 'TARGET_ROAS' && !(b.target_roas && b.target_roas > 0)) err('bidding.target_roas', 'Target ROAS needs a target return (4 means 400%).');
  if (b.strategy === 'MANUAL_CPC' && !(b.max_cpc && b.max_cpc > 0) && spec.ad_groups.some((g) => !(g.max_cpc && g.max_cpc > 0))) {
    err('bidding.max_cpc', 'Manual CPC needs a maximum cost per click on the campaign or on every ad group.');
  }
  if (b.strategy !== 'MAXIMIZE_CLICKS' && b.strategy !== 'MANUAL_CPC') {
    warn('bidding.strategy', 'This strategy bids on conversions, so it only works once the account records them.');
  }

  if (!spec.locations.length) err('locations', 'Choose at least one location; without one Google shows the ads worldwide.');
  if (!spec.languages.length) warn('languages', 'No language chosen; Google will target every language.');
  for (const t of [...spec.locations, ...spec.languages]) {
    if (!/^[0-9]+$/.test(t.id)) err('locations', `"${t.name || t.id}" is not a Google target id.`);
  }
  if (spec.networks.display) warn('networks.display', 'Display Network is on; search budgets are usually diluted there.');

  spec.negative_keywords.forEach((k, i) => checkKeyword(k, `negative_keywords.${i}`, out));
  spec.callouts.forEach((c, i) => {
    if (googleAdsTextLength(c) > L.calloutChars) err(`callouts.${i}`, `Callout "${c}" is over ${L.calloutChars} characters.`);
  });

  if (!spec.ad_groups.length) err('ad_groups', 'Add at least one ad group.');
  for (const d of duplicates(spec.ad_groups.map((g) => g.name))) err('ad_groups', `Two ad groups are named "${d}".`);

  spec.ad_groups.forEach((g, gi) => {
    const gp = `ad_groups.${gi}`;
    if (!g.name) err(`${gp}.name`, 'Every ad group needs a name.');
    if (!g.keywords.length) err(`${gp}.keywords`, `Ad group "${g.name}" has no keywords.`);
    g.keywords.forEach((k, ki) => checkKeyword(k, `${gp}.keywords.${ki}`, out));
    for (const d of duplicates(g.keywords.map((k) => `${k.match_type}:${k.text}`))) {
      err(`${gp}.keywords`, `Keyword "${d.split(':').slice(1).join(':')}" is listed twice in "${g.name}".`);
    }
    for (const k of g.keywords) {
      const blocked = spec.negative_keywords.find((n) => negativeBlocks(n, k.text));
      if (blocked) err(`${gp}.keywords`, `Negative "${blocked.text}" would block the keyword "${k.text}".`);
    }
    if (!g.ads.length) err(`${gp}.ads`, `Ad group "${g.name}" has no ad.`);
    g.ads.forEach((ad, ai) => {
      const ap = `${gp}.ads.${ai}`;
      if (!isHttpUrl(ad.final_url)) err(`${ap}.final_url`, 'The ad needs a landing page URL starting with https://.');
      if (ad.headlines.length < L.headlineMin) err(`${ap}.headlines`, `An ad needs at least ${L.headlineMin} headlines (has ${ad.headlines.length}).`);
      if (ad.headlines.length > L.headlineMax) err(`${ap}.headlines`, `An ad takes at most ${L.headlineMax} headlines.`);
      if (ad.descriptions.length < L.descriptionMin) err(`${ap}.descriptions`, `An ad needs at least ${L.descriptionMin} descriptions (has ${ad.descriptions.length}).`);
      if (ad.descriptions.length > L.descriptionMax) err(`${ap}.descriptions`, `An ad takes at most ${L.descriptionMax} descriptions.`);
      ad.headlines.forEach((h, hi) => {
        const n = googleAdsTextLength(h);
        if (n > L.headlineChars) err(`${ap}.headlines.${hi}`, `Headline "${h}" is ${n} characters (limit ${L.headlineChars}).`);
        if (h.includes('!')) err(`${ap}.headlines.${hi}`, `Headline "${h}" has an exclamation mark, which Google refuses in headlines.`);
      });
      ad.descriptions.forEach((d, di) => {
        const n = googleAdsTextLength(d);
        if (n > L.descriptionChars) err(`${ap}.descriptions.${di}`, `A description is ${n} characters (limit ${L.descriptionChars}): "${d.slice(0, 40)}…"`);
      });
      for (const d of duplicates(ad.headlines)) err(`${ap}.headlines`, `Headline "${d}" is repeated.`);
      if (duplicates(ad.descriptions).length) err(`${ap}.descriptions`, 'A description is repeated.');
      for (const [key, p] of [['path1', ad.path1], ['path2', ad.path2]] as const) {
        if (p && googleAdsTextLength(p) > L.pathChars) err(`${ap}.${key}`, `Display path "${p}" is over ${L.pathChars} characters.`);
      }
      if (ad.path2 && !ad.path1) err(`${ap}.path2`, 'A second display path needs a first one.');
      if (ad.headlines.length >= L.headlineMin && ad.headlines.length < 8) {
        warn(`${ap}.headlines`, `Only ${ad.headlines.length} headlines; Google rates ads with more variety higher.`);
      }
    });
  });
  return out;
}

export function negativeBlocks(negative: GoogleAdsKeywordSpec, text: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
  const n = words(negative.text);
  const t = words(text);
  if (!n.length) return false;
  if (negative.match_type === 'EXACT') return n.join(' ') === t.join(' ');
  if (negative.match_type === 'PHRASE') return ` ${t.join(' ')} `.includes(` ${n.join(' ')} `);
  return n.every((w) => t.includes(w));
}

export const toMicros = (amount: number): string => String(Math.round(amount * 1_000_000));
export const fromMicros = (micros: unknown): number => Number(micros ?? 0) / 1_000_000;

function biddingFields(spec: GoogleAdsCampaignSpec): Record<string, unknown> {
  const b = spec.bidding;
  switch (b.strategy) {
    case 'MAXIMIZE_CONVERSIONS': return { maximizeConversions: {} };
    case 'TARGET_CPA': return { maximizeConversions: { targetCpaMicros: toMicros(b.target_cpa ?? 0) } };
    case 'MAXIMIZE_CONVERSION_VALUE': return { maximizeConversionValue: {} };
    case 'TARGET_ROAS': return { maximizeConversionValue: { targetRoas: b.target_roas } };
    case 'MANUAL_CPC': return { manualCpc: { enhancedCpcEnabled: false } };
    default: return { targetSpend: b.max_cpc ? { cpcBidCeilingMicros: toMicros(b.max_cpc) } : {} };
  }
}

export function buildGoogleAdsLaunchOperations(spec: GoogleAdsCampaignSpec, customerId: string): Array<Record<string, unknown>> {
  const base = `customers/${customerId}`;
  let temp = 0;
  const next = (kind: string) => `${base}/${kind}/${--temp}`;
  const budget = next('campaignBudgets');
  const campaign = next('campaigns');
  const ops: Array<Record<string, unknown>> = [
    { campaignBudgetOperation: { create: {
      resourceName: budget, name: `${spec.name} Budget`, amountMicros: toMicros(spec.daily_budget),
      deliveryMethod: 'STANDARD', explicitlyShared: false,
    } } },
    { campaignOperation: { create: {
      resourceName: campaign, name: spec.name, status: 'PAUSED', advertisingChannelType: 'SEARCH',
      campaignBudget: budget, containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
      networkSettings: {
        targetGoogleSearch: true, targetSearchNetwork: spec.networks.search_partners,
        targetContentNetwork: spec.networks.display, targetPartnerSearchNetwork: false,
      },
      ...biddingFields(spec),
    } } },
  ];
  for (const l of spec.locations) {
    ops.push({ campaignCriterionOperation: { create: { campaign, location: { geoTargetConstant: `geoTargetConstants/${l.id}` } } } });
  }
  for (const l of spec.languages) {
    ops.push({ campaignCriterionOperation: { create: { campaign, language: { languageConstant: `languageConstants/${l.id}` } } } });
  }
  for (const k of spec.negative_keywords) {
    ops.push({ campaignCriterionOperation: { create: { campaign, negative: true, keyword: { text: k.text, matchType: k.match_type } } } });
  }
  for (const text of spec.callouts) {
    const asset = next('assets');
    ops.push({ assetOperation: { create: { resourceName: asset, calloutAsset: { calloutText: text } } } });
    ops.push({ campaignAssetOperation: { create: { campaign, asset, fieldType: 'CALLOUT' } } });
  }
  for (const g of spec.ad_groups) {
    const adGroup = next('adGroups');
    const cpc = g.max_cpc ?? (spec.bidding.strategy === 'MANUAL_CPC' ? spec.bidding.max_cpc : undefined);
    ops.push({ adGroupOperation: { create: {
      resourceName: adGroup, campaign, name: g.name, status: 'ENABLED', type: 'SEARCH_STANDARD',
      ...(cpc ? { cpcBidMicros: toMicros(cpc) } : {}),
    } } });
    for (const k of g.keywords) {
      ops.push({ adGroupCriterionOperation: { create: { adGroup, status: 'ENABLED', keyword: { text: k.text, matchType: k.match_type } } } });
    }
    for (const ad of g.ads) {
      ops.push({ adGroupAdOperation: { create: { adGroup, status: 'ENABLED', ad: {
        finalUrls: [ad.final_url],
        responsiveSearchAd: {
          headlines: ad.headlines.map((text) => ({ text })),
          descriptions: ad.descriptions.map((text) => ({ text })),
          ...(ad.path1 ? { path1: ad.path1 } : {}),
          ...(ad.path2 ? { path2: ad.path2 } : {}),
        },
      } } } });
    }
  }
  return ops;
}
