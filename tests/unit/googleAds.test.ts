/** Google Ads: a draft is checked against Google's limits, launches paused in one request, and the audit never grades what it could not read. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildGoogleAdsLaunchOperations, GOOGLE_ADS_LIMITS, googleAdsTextLength, negativeBlocks, normalizeGoogleAdsCampaignSpec,
  toMicros, validateGoogleAdsCampaignSpec, type GoogleAdsCampaignSpec,
} from '../../src/modules/google-ads/campaignSpec';
import { evaluateGoogleAdsAudit, type GoogleAdsAuditEvidence, type GoogleAdsControlDef } from '../../src/modules/google-ads/audit';
import { stripComments } from '../helpers/stripComments';

const ROOT = join(__dirname, '..', '..');
const code = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8'));

const goodSpec = (): GoogleAdsCampaignSpec => ({
  name: 'Porcelain Tiles Athens',
  daily_budget: 20,
  bidding: { strategy: 'MAXIMIZE_CLICKS', max_cpc: 1.2 },
  locations: [{ id: '1007945', name: 'Athens' }],
  languages: [{ id: '1022', name: 'Greek' }],
  networks: { search_partners: false, display: false },
  negative_keywords: [{ text: 'jobs', match_type: 'BROAD' }],
  callouts: ['Free Samples'],
  ad_groups: [{
    name: 'Large Format',
    keywords: [{ text: 'large format porcelain tiles', match_type: 'PHRASE' }, { text: '120x120 tiles', match_type: 'EXACT' }],
    ads: [{
      final_url: 'https://example.com/tiles',
      headlines: ['Large Format Tiles', 'Porcelain 120x120', 'Tiles In Athens', 'See The Collection', 'Order Samples Today', 'Italian Porcelain', 'Slabs For Floors', 'Visit Our Site'],
      descriptions: ['Large format porcelain for floors and walls.', 'Order samples and see the full collection online.'],
      path1: 'tiles',
    }],
  }],
});
const errors = (s: GoogleAdsCampaignSpec) => validateGoogleAdsCampaignSpec(s).filter((i) => i.level === 'error');

describe('a campaign draft is checked against Google\'s limits', () => {
  it('accepts a complete draft', () => {
    expect(errors(goodSpec())).toEqual([]);
  });

  it('refuses each limit Google enforces', () => {
    const cases: Array<[string, (s: GoogleAdsCampaignSpec) => void]> = [
      ['headline over 30', (s) => { s.ad_groups[0].ads[0].headlines[0] = 'x'.repeat(GOOGLE_ADS_LIMITS.headlineChars + 1); }],
      ['description over 90', (s) => { s.ad_groups[0].ads[0].descriptions[0] = 'x'.repeat(GOOGLE_ADS_LIMITS.descriptionChars + 1); }],
      ['two headlines', (s) => { s.ad_groups[0].ads[0].headlines.length = 2; }],
      ['one description', (s) => { s.ad_groups[0].ads[0].descriptions.length = 1; }],
      ['sixteen headlines', (s) => { s.ad_groups[0].ads[0].headlines = Array.from({ length: 16 }, (_, i) => `Headline ${i}`); }],
      ['exclamation in headline', (s) => { s.ad_groups[0].ads[0].headlines[0] = 'Buy Now!'; }],
      ['path over 15', (s) => { s.ad_groups[0].ads[0].path1 = 'x'.repeat(16); }],
      ['callout over 25', (s) => { s.callouts = ['x'.repeat(26)]; }],
      ['no budget', (s) => { s.daily_budget = 0; }],
      ['no location', (s) => { s.locations = []; }],
      ['no landing page', (s) => { s.ad_groups[0].ads[0].final_url = 'tiles page'; }],
      ['no keywords', (s) => { s.ad_groups[0].keywords = []; }],
      ['target CPA without a target', (s) => { s.bidding = { strategy: 'TARGET_CPA' }; }],
    ];
    for (const [label, mutate] of cases) {
      const s = goodSpec();
      mutate(s);
      expect(errors(s).length, label).toBeGreaterThan(0);
    }
  });

  it('counts a double-width character as two, the way Google does', () => {
    expect(googleAdsTextLength('πλακάκια')).toBe(8);
    expect(googleAdsTextLength('瓷砖')).toBe(4);
  });

  it('refuses a negative that would block the campaign\'s own keyword', () => {
    const s = goodSpec();
    s.negative_keywords = [{ text: 'porcelain', match_type: 'BROAD' }];
    expect(errors(s).some((i) => /would block/.test(i.message))).toBe(true);
    expect(negativeBlocks({ text: 'tiles porcelain', match_type: 'PHRASE' }, 'large format porcelain tiles')).toBe(false);
    expect(negativeBlocks({ text: 'porcelain tiles', match_type: 'PHRASE' }, 'large format porcelain tiles')).toBe(true);
    expect(negativeBlocks({ text: 'porcelain tiles', match_type: 'EXACT' }, 'large format porcelain tiles')).toBe(false);
  });

  it('rebuilds a stored draft field by field', () => {
    const s = normalizeGoogleAdsCampaignSpec({ ...goodSpec(), status: 'ENABLED', workspace_id: 'x', bidding: { strategy: 'nonsense' } });
    expect(Object.keys(s).sort()).toEqual(Object.keys(goodSpec()).sort());
    expect(s.bidding.strategy).toBe('MAXIMIZE_CLICKS');
  });
});

describe('a launch is one atomic request that cannot spend', () => {
  const ops = buildGoogleAdsLaunchOperations(goodSpec(), '1234567890');
  const kinds = ops.map((o) => Object.keys(o)[0]);
  const campaign = (ops.find((o) => o.campaignOperation) as { campaignOperation: { create: Record<string, unknown> } }).campaignOperation.create;

  it('creates the campaign PAUSED', () => {
    expect(campaign.status).toBe('PAUSED');
  });

  it('declares the EU political advertising field Google requires', () => {
    expect(campaign.containsEuPoliticalAdvertising).toBe('DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING');
  });

  it('creates the budget before the campaign and links them by temporary id', () => {
    expect(kinds[0]).toBe('campaignBudgetOperation');
    expect(kinds[1]).toBe('campaignOperation');
    expect(campaign.campaignBudget).toBe('customers/1234567890/campaignBudgets/-1');
    expect(toMicros(20)).toBe('20000000');
  });

  it('carries every part of the draft', () => {
    expect(kinds.filter((k) => k === 'adGroupCriterionOperation')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'adGroupAdOperation')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'campaignCriterionOperation')).toHaveLength(3);
    expect(kinds).toContain('campaignAssetOperation');
  });

  it('is sent as ONE mutate, validated first on request, after the draft is claimed', () => {
    const src = code('supabase/functions/google-ads-api/index.ts');
    const launch = src.slice(src.indexOf('async function launchDraft'), src.indexOf('Deno.serve('));
    expect(launch.match(/googleAds:mutate/g)).toHaveLength(2);
    expect(launch).toContain('validateOnly: true');
    const claim = launch.indexOf(".update({ status: 'launching'");
    const send = launch.lastIndexOf('googleAds:mutate');
    expect(claim).toBeGreaterThan(-1);
    expect(claim).toBeLessThan(send);
    expect(launch.indexOf('requireAdsLimit(')).toBeGreaterThan(-1);
    expect(launch.indexOf('requireAdsLimit(')).toBeLessThan(claim);
    expect(launch).toContain("status: 'launch_unknown'");
  });
});

describe('spending is gated by the ceiling and by a person', () => {
  const src = code('supabase/functions/google-ads-api/index.ts');
  const tool = code('supabase/functions/_shared/tools/google-ads-tools.ts');

  it('checks the limit across networks before a campaign is enabled or its budget raised', () => {
    for (const action of ['set_campaign_status', 'set_campaign_budget']) {
      const start = src.indexOf(`case '${action}'`);
      const body = src.slice(start, src.indexOf('return json(', start));
      expect(body.indexOf('requireRoom('), action).toBeGreaterThan(-1);
      expect(body.indexOf('requireRoom('), action).toBeLessThan(body.indexOf('ads.mutate('));
    }
  });

  it('derives the workspace from the caller and checks capability and module before any action', () => {
    const gate = src.indexOf("userHasWorkspaceCapability(db, userId, workspaceId, 'marketing.seo')");
    expect(gate).toBeGreaterThan(-1);
    expect(src.indexOf('isWorkspaceEntitled(db, workspaceId, MODULE_SLUG)')).toBeGreaterThan(gate);
    expect(src.indexOf('switch (action)')).toBeGreaterThan(gate);
  });

  it('the change tool returns for approval before it calls the account', () => {
    const manage = tool.slice(tool.indexOf('export const createManageGoogleAdsTool'));
    const gate = manage.indexOf('if (confirm !== true)');
    const call = manage.indexOf('await callAds(jwt, workspaceId, payload)');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(call);
    expect(manage.slice(gate, call)).toContain('awaiting_confirmation');
  });

  it('every tool asks the module gate', () => {
    const factories = tool.split('export const create').slice(1);
    expect(factories).toHaveLength(5);
    for (const f of factories) expect(f.slice(0, 600)).toContain('moduleGate(workspaceId, MODULE_SLUG)');
  });
});

describe('the audit never grades what it could not read', () => {
  const defs: GoogleAdsControlDef[] = [
    { key: 'conversion_action_present', label: 'A', category: 'measurement', severity: 'critical', threshold: null, threshold_unit: null, description: '' },
    { key: 'conversions_recorded', label: 'B', category: 'measurement', severity: 'critical', threshold: null, threshold_unit: null, description: '' },
    { key: 'wasted_search_term_spend', label: 'C', category: 'keywords_and_queries', severity: 'high', threshold: 20, threshold_unit: 'percent_of_spend', description: '' },
    { key: 'search_campaign_on_display', label: 'D', category: 'bidding_and_budgets', severity: 'medium', threshold: null, threshold_unit: null, description: '' },
  ];
  const weights = { measurement: 40, keywords_and_queries: 25, bidding_and_budgets: 25, ads_and_assets: 10 };
  const nothing: GoogleAdsAuditEvidence = {
    spend: null, conversions: null, conversionActions: null, searchTerms: null, keywords: null, campaigns: null, adGroups: null, ads: null,
  };

  it('a read that failed is unknown, and an audit of unknowns has no health', () => {
    const out = evaluateGoogleAdsAudit(defs, weights, nothing);
    expect(out.controls.every((c) => c.state === 'unknown')).toBe(true);
    expect(out.status).toBe('insufficient_evidence');
    expect(out.health).toBeNull();
    expect(out.coverage).toBe(0);
  });

  it('grades from the controls that have a verdict', () => {
    const out = evaluateGoogleAdsAudit(defs, weights, {
      ...nothing, spend: 100, conversions: 0,
      conversionActions: [{ name: 'Lead', category: 'SUBMIT_LEAD_FORM', origin: 'WEBSITE', primary: true, enabled: true }],
      searchTerms: [{ term: 'free tiles', cost: 60, clicks: 30, conversions: 0 }, { term: 'porcelain tiles', cost: 40, clicks: 10, conversions: 2 }],
      campaigns: [{ name: 'Search', channel: 'SEARCH', cost: 100, budgetLostIs: 0.1, rankLostIs: 0.2, display: false }],
    });
    const state = Object.fromEntries(out.controls.map((c) => [c.key, c.state]));
    expect(state).toEqual({
      conversion_action_present: 'pass', conversions_recorded: 'fail', wasted_search_term_spend: 'fail', search_campaign_on_display: 'pass',
    });
    expect(out.status).toBe('graded');
    expect(out.health).toBe(50);
  });

  it('an account that spent nothing is not applicable, not a failure', () => {
    const out = evaluateGoogleAdsAudit(defs, weights, { ...nothing, spend: 0, conversions: 0 });
    expect(out.controls.find((c) => c.key === 'conversions_recorded')?.state).toBe('not_applicable');
  });
});
