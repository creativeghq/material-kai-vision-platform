// GENERATED MIRROR of src/modules/google-ads/audit.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.


const countOf = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const GOOGLE_ADS_CONTROL_STATES = ['pass', 'fail', 'unknown', 'not_applicable'] as const;
export type GoogleAdsControlState = (typeof GOOGLE_ADS_CONTROL_STATES)[number];

export const GOOGLE_ADS_AUDIT_STATUSES = ['graded', 'provisional', 'insufficient_evidence'] as const;
export type GoogleAdsAuditStatus = (typeof GOOGLE_ADS_AUDIT_STATUSES)[number];

export const GOOGLE_ADS_AUDIT_STATUS_LABELS: Record<GoogleAdsAuditStatus, string> = {
  graded: 'Graded',
  provisional: 'Provisional',
  insufficient_evidence: 'Insufficient Evidence',
};

export const GOOGLE_ADS_SEVERITY_WEIGHT: Record<string, number> = { critical: 5, high: 3, medium: 1 };

export interface GoogleAdsControlDef {
  key: string;
  label: string;
  category: string;
  severity: string;
  threshold: number | null;
  threshold_unit: string | null;
  description: string;
}

export interface GoogleAdsControlResult extends GoogleAdsControlDef {
  state: GoogleAdsControlState;
  finding: string;
  value: number | null;
  examples: string[];
}

export interface GoogleAdsAuditEvidence {
  spend: number | null;
  conversions: number | null;
  conversionActions: Array<{ name: string; category: string; origin: string; primary: boolean; enabled: boolean }> | null;
  searchTerms: Array<{ term: string; cost: number; clicks: number; conversions: number }> | null;
  keywords: Array<{ campaign: string; text: string; matchType: string; negative: boolean; impressions: number }> | null;
  campaigns: Array<{
    name: string; channel: string; cost: number; budgetLostIs: number | null; rankLostIs: number | null; display: boolean;
  }> | null;
  adGroups: Array<{ campaign: string; name: string; responsiveAds: number }> | null;
  ads: Array<{ adGroup: string; strength: string }> | null;
}

type Verdict = { state: GoogleAdsControlState; finding: string; value?: number | null; examples?: string[] };
const unknown = (what: string): Verdict => ({ state: 'unknown', finding: `Could not read ${what} from Google Ads.` });
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

function blocks(negText: string, negMatch: string, text: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
  const n = words(negText);
  const t = words(text);
  if (!n.length) return false;
  if (negMatch === 'EXACT') return n.join(' ') === t.join(' ');
  if (negMatch === 'PHRASE') return ` ${t.join(' ')} `.includes(` ${n.join(' ')} `);
  return n.every((w) => t.includes(w));
}

const EVALUATORS: Record<string, (e: GoogleAdsAuditEvidence, threshold: number | null) => Verdict> = {
  conversion_action_present: (e) => {
    if (!e.conversionActions) return unknown('conversion actions');
    const live = e.conversionActions.filter((a) => a.enabled && a.primary);
    return live.length
      ? { state: 'pass', finding: `${countOf(live.length, 'primary conversion action is', 'primary conversion actions are')} enabled.`, value: live.length, examples: live.map((a) => a.name).slice(0, 5) }
      : { state: 'fail', finding: 'No enabled primary conversion action; bidding has nothing to optimise for.', value: 0 };
  },
  conversions_recorded: (e) => {
    if (e.spend === null || e.conversions === null) return unknown('spend and conversions');
    if (e.spend <= 0) return { state: 'not_applicable', finding: 'The account spent nothing in this window.' };
    return e.conversions > 0
      ? { state: 'pass', finding: `${countOf(e.conversions, 'conversion')} recorded.`, value: e.conversions }
      : { state: 'fail', finding: 'Money was spent and no conversion was recorded.', value: 0 };
  },
  duplicate_primary_conversions: (e) => {
    if (!e.conversionActions) return unknown('conversion actions');
    const live = e.conversionActions.filter((a) => a.enabled && a.primary);
    if (live.length < 2) return { state: 'not_applicable', finding: 'Fewer than two primary conversion actions.' };
    const seen = new Map<string, string[]>();
    for (const a of live) seen.set(`${a.category}|${a.origin}`, [...(seen.get(`${a.category}|${a.origin}`) ?? []), a.name]);
    const dup = [...seen.values()].filter((names) => names.length > 1);
    return dup.length
      ? { state: 'fail', finding: `${countOf(dup.length, 'group')} of primary actions with the same category and origin.`, value: dup.length, examples: dup.map((d) => d.join(' + ')).slice(0, 5) }
      : { state: 'pass', finding: 'No two primary actions count the same thing.', value: 0 };
  },
  wasted_search_term_spend: (e, threshold) => {
    if (!e.searchTerms) return unknown('the search terms report');
    const total = e.searchTerms.reduce((s, t) => s + t.cost, 0);
    if (total <= 0) return { state: 'not_applicable', finding: 'No search-term spend in this window.' };
    const wasted = e.searchTerms.filter((t) => t.clicks > 0 && t.conversions === 0).sort((a, b) => b.cost - a.cost);
    const share = pct(wasted.reduce((s, t) => s + t.cost, 0), total);
    const examples = wasted.slice(0, 5).map((t) => `${t.term} (${t.cost.toFixed(2)})`);
    if (threshold === null) return { state: 'unknown', finding: 'No threshold is set for this control.', value: share, examples };
    return {
      state: share > threshold ? 'fail' : 'pass', value: share, examples,
      finding: `${share}% of search-term spend went to terms with no conversion (limit ${threshold}%).`,
    };
  },
  negative_keyword_conflicts: (e) => {
    if (!e.keywords) return unknown('keywords');
    const negatives = e.keywords.filter((k) => k.negative);
    if (!negatives.length) return { state: 'not_applicable', finding: 'The account has no campaign negatives.' };
    const hits: string[] = [];
    for (const n of negatives) {
      for (const k of e.keywords) {
        if (!k.negative && k.campaign === n.campaign && blocks(n.text, n.matchType, k.text)) hits.push(`-${n.text} blocks "${k.text}" in ${k.campaign}`);
      }
    }
    return hits.length
      ? { state: 'fail', finding: `${countOf(hits.length, 'keyword is', 'keywords are')} blocked by a negative in their own campaign.`, value: hits.length, examples: hits.slice(0, 5) }
      : { state: 'pass', finding: 'No negative blocks a keyword in its own campaign.', value: 0 };
  },
  zero_impression_keywords: (e, threshold) => {
    if (!e.keywords) return unknown('keywords');
    const positive = e.keywords.filter((k) => !k.negative);
    if (!positive.length) return { state: 'not_applicable', finding: 'The account has no enabled keywords.' };
    const idle = positive.filter((k) => k.impressions === 0);
    const share = pct(idle.length, positive.length);
    const examples = idle.slice(0, 5).map((k) => k.text);
    if (threshold === null) return { state: 'unknown', finding: 'No threshold is set for this control.', value: share, examples };
    return {
      state: share > threshold ? 'fail' : 'pass', value: share, examples,
      finding: `${idle.length} of ${positive.length} keywords (${share}%) had no impressions (limit ${threshold}%).`,
    };
  },
  budget_lost_impression_share: (e, threshold) => lostShare(e, threshold, 'budgetLostIs', 'budget'),
  rank_lost_impression_share: (e, threshold) => lostShare(e, threshold, 'rankLostIs', 'ad rank'),
  search_campaign_on_display: (e) => {
    if (!e.campaigns) return unknown('campaigns');
    const search = e.campaigns.filter((c) => c.channel === 'SEARCH');
    if (!search.length) return { state: 'not_applicable', finding: 'The account has no enabled Search campaign.' };
    const on = search.filter((c) => c.display);
    return on.length
      ? { state: 'fail', finding: `${countOf(on.length, 'Search campaign')} also shown on the Display Network.`, value: on.length, examples: on.map((c) => c.name).slice(0, 5) }
      : { state: 'pass', finding: 'No Search campaign serves on the Display Network.', value: 0 };
  },
  ad_group_has_responsive_ad: (e) => {
    if (!e.adGroups) return unknown('ad groups');
    if (!e.adGroups.length) return { state: 'not_applicable', finding: 'The account has no enabled Search ad group.' };
    const bare = e.adGroups.filter((g) => g.responsiveAds === 0);
    return bare.length
      ? { state: 'fail', finding: `${countOf(bare.length, 'ad group has', 'ad groups have')} no enabled responsive search ad.`, value: bare.length, examples: bare.map((g) => `${g.campaign} / ${g.name}`).slice(0, 5) }
      : { state: 'pass', finding: 'Every ad group has an enabled responsive search ad.', value: 0 };
  },
  ad_strength: (e, threshold) => {
    if (!e.ads) return unknown('ads');
    const rated = e.ads.filter((a) => a.strength && a.strength !== 'PENDING' && a.strength !== 'UNSPECIFIED' && a.strength !== 'UNKNOWN');
    if (!rated.length) return { state: 'not_applicable', finding: 'No responsive search ad has a strength rating yet.' };
    const poor = rated.filter((a) => a.strength === 'POOR' || a.strength === 'NO_ADS');
    const share = pct(poor.length, rated.length);
    const examples = poor.slice(0, 5).map((a) => a.adGroup);
    if (threshold === null) return { state: 'unknown', finding: 'No threshold is set for this control.', value: share, examples };
    return {
      state: share > threshold ? 'fail' : 'pass', value: share, examples,
      finding: `${poor.length} of ${rated.length} ads (${share}%) are rated Poor (limit ${threshold}%).`,
    };
  },
};

function lostShare(e: GoogleAdsAuditEvidence, threshold: number | null, field: 'budgetLostIs' | 'rankLostIs', cause: string): Verdict {
  if (!e.campaigns) return unknown('campaigns');
  const spending = e.campaigns.filter((c) => c.channel === 'SEARCH' && c.cost > 0);
  if (!spending.length) return { state: 'not_applicable', finding: 'No Search campaign spent in this window.' };
  const measured = spending.filter((c) => c[field] !== null);
  if (!measured.length) return { state: 'unknown', finding: 'Google reported no impression share for the spending campaigns.' };
  const worst = Math.round(Math.max(...measured.map((c) => c[field] ?? 0)) * 1000) / 10;
  if (threshold === null) return { state: 'unknown', finding: 'No threshold is set for this control.', value: worst };
  const over = measured.filter((c) => (c[field] ?? 0) * 100 > threshold);
  return {
    state: over.length ? 'fail' : 'pass', value: worst,
    examples: over.map((c) => `${c.name} (${Math.round((c[field] ?? 0) * 100)}%)`).slice(0, 5),
    finding: over.length
      ? `${countOf(over.length, 'campaign loses', 'campaigns lose')} more than ${threshold}% of impression share to ${cause}.`
      : `No campaign loses more than ${threshold}% of impression share to ${cause}.`,
  };
}

export interface GoogleAdsAuditOutcome {
  status: GoogleAdsAuditStatus;
  health: number | null;
  coverage: number;
  controls: GoogleAdsControlResult[];
}

export function evaluateGoogleAdsAudit(
  defs: GoogleAdsControlDef[],
  categoryWeights: Record<string, number>,
  evidence: GoogleAdsAuditEvidence,
): GoogleAdsAuditOutcome {
  const controls: GoogleAdsControlResult[] = defs.map((d) => {
    const run = EVALUATORS[d.key];
    const v: Verdict = run ? run(evidence, d.threshold) : { state: 'unknown', finding: 'This control has no evaluator.' };
    return { ...d, state: v.state, finding: v.finding, value: v.value ?? null, examples: v.examples ?? [] };
  });
  const weight = (c: GoogleAdsControlResult) => GOOGLE_ADS_SEVERITY_WEIGHT[c.severity] ?? 1;
  const applicable = controls.filter((c) => c.state !== 'not_applicable');
  const known = applicable.filter((c) => c.state !== 'unknown');
  const sum = (list: GoogleAdsControlResult[]) => list.reduce((s, c) => s + weight(c), 0);
  const coverage = applicable.length ? Math.round((sum(known) / sum(applicable)) * 1000) / 10 : 0;

  let healthNum = 0;
  let healthDen = 0;
  for (const [category, catWeight] of Object.entries(categoryWeights)) {
    const inCat = known.filter((c) => c.category === category);
    if (!inCat.length) continue;
    healthNum += catWeight * (sum(inCat.filter((c) => c.state === 'pass')) / sum(inCat));
    healthDen += catWeight;
  }
  const status: GoogleAdsAuditStatus = coverage >= 80 ? 'graded' : coverage >= 60 ? 'provisional' : 'insufficient_evidence';
  const health = status === 'insufficient_evidence' || healthDen === 0 ? null : Math.round((healthNum / healthDen) * 1000) / 10;
  return { status, health, coverage, controls };
}
