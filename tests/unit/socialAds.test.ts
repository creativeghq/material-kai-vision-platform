import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import {
  adProblems, boostProblems, buildAd, buildBoost, campaignDailyBudget, costPer, enquiriesOf, isOn, type AdInput, type BoostInput,
} from '../../supabase/functions/_shared/ads/socialAd';
import type { NetworkLive } from '../../supabase/functions/_shared/ads/limit';
import { stripComments } from '../helpers/stripComments';

vi.mock('../../supabase/functions/_shared/google-ads/client.ts', () => ({ CONNECTION_COLUMNS: '', accessTokenFor: vi.fn(), adsClient: vi.fn() }));
vi.mock('../../supabase/functions/_shared/zernio.ts', () => ({ ensureZernioSecrets: vi.fn(), zernioKey: () => '' }));
vi.mock('../../supabase/functions/_shared/api-logger.ts', () => ({ HttpError: class extends Error {} }));
const { placeEnquiries } = await import('../../supabase/functions/social-ads-api/insight');
const { checkRoom } = await import('../../supabase/functions/_shared/ads/limit');

const code = (p: string) => stripComments(readFileSync(p, 'utf8'));

const input = (over: Partial<AdInput> = {}): AdInput => ({
  ad: { group: 'a', network: 'meta', goal: 'traffic', countries: ['GR'], landing_url: 'https://example.com', headline: 'H', button: 'LEARN_MORE' },
  name: 'Plan · a', caption: 'Text', imageUrl: 'https://example.com/a.png', video: null, dailyBudget: 10, places: [], pageId: null,
  advertiserName: 'Company', leadFormId: null, pixelId: null, ...over,
});
const athens = { key: '1', name: 'Athens', type: 'city' as const, country_code: 'GR' };

describe('the ad sent to Meta', () => {
  it('is paused, names its country and who pays for it', () => {
    expect(buildAd(input())).toMatchObject({
      status: 'PAUSED', campaignStatus: 'PAUSED', countries: ['GR'], dsaBeneficiary: 'Company', dsaPayor: 'Company', budgetAmount: 10, budgetLevel: 'campaign',
    });
  });

  it('never sends a city together with the country around it', () => {
    const body = buildAd(input({ places: [athens], ad: { ...input().ad, countries: ['GR', 'CY'] } }));
    expect(body.cities).toEqual([{ key: '1' }]);
    expect(body.countries).toEqual(['CY']);
    expect(buildAd(input({ places: [{ ...athens, country_code: null }] })).countries).toBeUndefined();
  });

  it('sends a video instead of the picture, and no age on a housing ad', () => {
    const body = buildAd(input({ video: { url: 'v' }, ad: { ...input().ad, special_category: 'HOUSING', age_min: 30 } }));
    expect(body.video).toEqual({ url: 'v' });
    expect(body).not.toHaveProperty('imageUrl');
    expect(body).not.toHaveProperty('ageMin');
    expect(body.specialAdCategories).toEqual(['HOUSING']);
  });

  it('says what is missing', () => {
    expect(adProblems(input(), 1)).toEqual([]);
    const has = (over: Partial<AdInput>, re: RegExp) => expect(adProblems(input(over), 5).join(' ')).toMatch(re);
    has({ advertiserName: null }, /who pays/);
    has({ caption: '' }, /caption/);
    has({ imageUrl: null }, /picture or video/);
    has({ dailyBudget: 2 }, /smallest daily budget/);
    has({ ad: { ...input().ad, area: 'Athens' } }, /Choose the matching places/);
    has({ ad: { ...input().ad, goal: 'lead_generation' } }, /lead forms/);
    has({ ad: { ...input().ad, goal: 'conversions' } }, /Pixel/);
  });
});

describe('the ad sent to TikTok', () => {
  const tiktok = (over: Partial<AdInput> = {}) => input({ ad: { ...input().ad, network: 'tiktok', goal: 'lead_generation' }, video: { url: 'v' }, imageUrl: null, pageId: 'id1', pixelId: 'px', advertiserName: null, ...over });

  it('is paused, carries the video and the account it runs as, and counts on the pixel', () => {
    expect(adProblems(tiktok(), 20).join(' ')).toMatch(/smallest daily budget/);
    expect(adProblems(tiktok({ dailyBudget: 20 }), 20)).toEqual([]);
    expect(buildAd(tiktok())).toMatchObject({ status: 'PAUSED', campaignStatus: 'PAUSED', imageUrl: 'v', identityId: 'id1', promotedObject: { pixelId: 'px', customEventType: 'FORM' } });
  });

  it('needs a video, and a pixel to count leads', () => {
    expect(adProblems(tiktok({ video: null, imageUrl: 'p' }), null).join(' ')).toMatch(/video is not ready/);
    expect(adProblems(tiktok({ pixelId: null }), null).join(' ')).toMatch(/TikTok Pixel/);
  });
});

describe('a boosted post', () => {
  const boost = (over: Partial<BoostInput> = {}): BoostInput => ({
    network: 'meta', zernioPostId: 'z1', name: 'Boost', goal: 'engagement', dailyBudget: 10, countries: ['GR'], places: [], landingUrl: null, button: null,
    specialCategory: null, advertiserName: 'Company', ...over,
  });

  it('is paused and never sends a country together with a place inside it', () => {
    expect(buildBoost(boost())).toMatchObject({ postId: 'z1', status: 'PAUSED', campaignStatus: 'PAUSED', targeting: { countries: ['GR'] }, dsaPayor: 'Company' });
    expect(buildBoost(boost({ places: [athens] })).targeting).toEqual({ cities: [{ key: '1' }] });
  });

  it('says what is missing', () => {
    expect(boostProblems(boost(), 1)).toEqual([]);
    const has = (over: Partial<BoostInput>, re: RegExp) => expect(boostProblems(boost(over), 5).join(' ')).toMatch(re);
    has({ dailyBudget: 1 }, /smallest daily budget/);
    has({ countries: [] }, /where it is shown/);
    has({ network: 'tiktok', places: [athens] }, /does not take cities/);
    has({ goal: 'traffic' }, /page people should land on/);
    has({ landingUrl: 'http://example.com', button: 'LEARN_MORE' }, /https/);
    has({ advertiserName: null }, /who pays/);
  });
});

describe('what an enquiry cost', () => {
  it('is unknown when the network did not say, and has no price without an enquiry', () => {
    expect(enquiriesOf('meta', null)).toBeNull();
    expect(enquiriesOf('meta', { spend: 5 })).toBeNull();
    expect(enquiriesOf('meta', { actions: { lead: 2, 'onsite_conversion.messaging_conversation_started_7d': 3 } })).toBe(5);
    expect(enquiriesOf('tiktok', { conversions: '4' })).toBe(4);
    expect(costPer(30, 4)).toBe(7.5);
    expect(costPer(30, 0)).toBeNull();
    expect(costPer(null, 4)).toBeNull();
  });

  it('puts an enquiry on its campaign, by the ad when needed, and keeps one it cannot place', () => {
    const e = { network: 'meta' as const, enquiries: 1, won_orders: 1, won_value_eur: 100 };
    const rows = placeEnquiries('meta', 'EUR', [{ campaign_id: 'c1', name: 'One', cost: 50, enquiries: 2, ad_ids: ['a1'] }], [
      { ...e, campaign_id: null, ad_id: 'a1' }, { ...e, campaign_id: 'c1', ad_id: null }, { ...e, campaign_id: 'old', ad_id: null, won_value_eur: null },
      { ...e, network: 'tiktok', campaign_id: 'c1', ad_id: null },
    ]);
    expect(rows).toMatchObject([
      { campaign_id: 'c1', cost_per_enquiry: 25, inbox_enquiries: 2, won_orders: 2, won_value_eur: 200 },
      { campaign_id: 'old', cost: null, inbox_enquiries: 1, won_value_eur: null },
    ]);
  });
});

describe('the live budget of a campaign', () => {
  it('comes from itself, or from its own ad sets, or is refused', () => {
    expect(campaignDailyBudget({ platformCampaignId: 'c', dailyBudget: 20 }, [])).toBe(20);
    expect(campaignDailyBudget({ platformCampaignId: 'c', lifetimeBudget: 300, budgetRemaining: 120 }, [])).toBe(120);
    expect(campaignDailyBudget({ platformCampaignId: 'c' }, [{ platformCampaignId: 'c', dailyBudget: 7 }, { platformCampaignId: 'c', dailyBudget: '3' }, { platformCampaignId: 'x', dailyBudget: 99 }])).toBe(10);
    expect(() => campaignDailyBudget({ platformCampaignId: 'c' }, [{ platformCampaignId: 'c', dailyBudget: null }])).toThrow(/could not be read/);
  });
});

describe('a switch', () => {
  it('counts as on unless it clearly says off', () => {
    for (const status of ['PAUSED', 'DISABLE', 'archived']) expect(isOn({ status }), status).toBe(false);
    for (const status of ['ACTIVE', 'ENABLE', 'SOMETHING_NEW', undefined]) expect(isOn({ status }), String(status)).toBe(true);
    expect(campaignDailyBudget({ platformCampaignId: 'c' }, [{ platformCampaignId: 'c', dailyBudget: 7 }, { platformCampaignId: 'c', dailyBudget: 9, status: 'DISABLE' }])).toBe(7);
  });
});

describe('one limit across networks', () => {
  const live = (over: Partial<NetworkLive> = {}): NetworkLive => ({ network: 'google', currency_code: 'EUR', daily_total: 30, error: null, ...over });

  it('adds what is live elsewhere', () => {
    expect(checkRoom(50, 'EUR', 20, [live()], 'Starting')).toBeNull();
    expect(checkRoom(50, 'EUR', 20.01, [live()], 'Starting')).toMatch(/above the workspace limit/);
  });

  it('refuses when a network is unreadable or in another currency, never counting it as zero', () => {
    expect(checkRoom(500, 'EUR', 1, [live({ daily_total: null, error: 'no answer' })], 'Starting')).toMatch(/could not be read/);
    expect(checkRoom(500, 'EUR', 1, [live({ currency_code: 'USD' })], 'Starting')).toMatch(/USD/);
  });
});

describe('the gates', () => {
  const api = code('supabase/functions/social-ads-api/index.ts');
  const launch = code('supabase/functions/social-ads-api/launch.ts');
  const tool = code('supabase/functions/_shared/tools/social-ads-tools.ts');

  it('checks the limit before a campaign is started or its budget raised', () => {
    for (const action of ['set_campaign_status', 'set_campaign_budget']) {
      const start = api.indexOf(`case '${action}'`);
      const room = api.indexOf('requireRoom(', start);
      expect(room, action).toBeGreaterThan(-1);
      expect(room, action).toBeLessThan(api.indexOf("zernioV2('PATCH'", start));
    }
  });

  it('checks the caller before any action, and an admin before the limit or the connection', () => {
    expect(api.indexOf("'marketing.seo'")).toBeLessThan(api.indexOf('switch (action)'));
    expect(api.indexOf('isWorkspaceEntitled(db')).toBeLessThan(api.indexOf('switch (action)'));
    for (const action of ['set_limit', 'connect', 'complete_connect', 'disconnect', 'set_account', 'set_settings']) {
      expect(api.slice(api.indexOf(`case '${action}'`)).slice(0, 120), action).toContain('requireAdmin()');
    }
    const complete = api.slice(api.indexOf("case 'complete_connect'"), api.indexOf("case 'disconnect'"));
    expect(complete.indexOf('fetchZernioAccount(accountId, { profileId })')).toBeLessThan(complete.indexOf('.upsert('));
  });

  it('claims the ad before it is sent, and sends it with the stored key and body', () => {
    expect(launch.match(/return finish\(ctx, await claim\(/g)).toHaveLength(2);
    expect(launch.match(/\.from\('social_ads_launches'\)\.insert\(/g)).toHaveLength(1);
    const claim = launch.slice(launch.indexOf('async function claim('), launch.indexOf('async function finish('));
    expect(claim).toContain(".eq('idempotency_key', prior.idempotency_key)");
    expect(claim.indexOf('if (!claimed?.length) throw')).toBeLessThan(claim.indexOf('return claimed[0]'));
    expect(launch).toContain('{ body: launch.request, idempotencyKey: launch.idempotency_key }');
    expect(launch.match(/idempotencyKey:/g)).toHaveLength(1);
  });

  it('the change tool returns for approval before it changes anything', () => {
    const manage = tool.slice(tool.indexOf('export const createManageSocialAdsTool'));
    const gate = manage.indexOf('if (confirm !== true)');
    const call = manage.indexOf('await callAds(jwt, workspaceId, payload)');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(call);
    expect(manage.slice(0, gate)).not.toContain("action: 'launch', plan_id: args.plan_id, validate_only: false");
    expect(manage.slice(0, gate)).toContain('validate_only: true');
    for (const f of tool.split('export const create').slice(1)) expect(f.slice(0, 500)).toContain('moduleGate(workspaceId, MODULE_SLUG)');
  });
});
