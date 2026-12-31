import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { buildMetaAd, campaignDailyBudget, metaAdProblems, type MetaAdInput } from '../../supabase/functions/_shared/ads/metaAd';
import type { NetworkLive } from '../../supabase/functions/_shared/ads/limit';
import { stripComments } from '../helpers/stripComments';

vi.mock('../../supabase/functions/_shared/google-ads/client.ts', () => ({ CONNECTION_COLUMNS: '', accessTokenFor: vi.fn(), adsClient: vi.fn() }));
vi.mock('../../supabase/functions/_shared/zernio.ts', () => ({ ensureZernioSecrets: vi.fn(), zernioKey: () => '' }));
vi.mock('../../supabase/functions/_shared/api-logger.ts', () => ({ HttpError: class extends Error {} }));
const { checkRoom } = await import('../../supabase/functions/_shared/ads/limit');

const code = (p: string) => stripComments(readFileSync(p, 'utf8'));

const input = (over: Partial<MetaAdInput> = {}): MetaAdInput => ({
  ad: { group: 'a', network: 'meta', goal: 'traffic', countries: ['GR'], landing_url: 'https://example.com', headline: 'H', button: 'LEARN_MORE' },
  name: 'Plan · a', caption: 'Text', imageUrl: 'https://example.com/a.png', video: null, dailyBudget: 10, places: [], pageId: null,
  advertiserName: 'Company', leadFormId: null, pixelId: null, ...over,
});
const athens = { key: '1', name: 'Athens', type: 'city' as const, country_code: 'GR' };

describe('the ad sent to Meta', () => {
  it('is paused, names its country and who pays for it', () => {
    expect(buildMetaAd(input())).toMatchObject({
      status: 'PAUSED', campaignStatus: 'PAUSED', countries: ['GR'], dsaBeneficiary: 'Company', dsaPayor: 'Company', budgetAmount: 10, budgetLevel: 'campaign',
    });
  });

  it('never sends a city together with the country around it', () => {
    const body = buildMetaAd(input({ places: [athens], ad: { ...input().ad, countries: ['GR', 'CY'] } }));
    expect(body.cities).toEqual([{ key: '1' }]);
    expect(body.countries).toEqual(['CY']);
    expect(buildMetaAd(input({ places: [{ ...athens, country_code: null }] })).countries).toBeUndefined();
  });

  it('sends a video instead of the picture, and no age on a housing ad', () => {
    const body = buildMetaAd(input({ video: { url: 'v' }, ad: { ...input().ad, special_category: 'HOUSING', age_min: 30 } }));
    expect(body.video).toEqual({ url: 'v' });
    expect(body).not.toHaveProperty('imageUrl');
    expect(body).not.toHaveProperty('ageMin');
    expect(body.specialAdCategories).toEqual(['HOUSING']);
  });

  it('says what is missing', () => {
    expect(metaAdProblems(input(), 1)).toEqual([]);
    const has = (over: Partial<MetaAdInput>, re: RegExp) => expect(metaAdProblems(input(over), 5).join(' ')).toMatch(re);
    has({ advertiserName: null }, /who pays/);
    has({ caption: '' }, /caption/);
    has({ imageUrl: null }, /picture or video/);
    has({ dailyBudget: 2 }, /smallest daily budget/);
    has({ ad: { ...input().ad, area: 'Athens' } }, /Choose the matching places/);
    has({ ad: { ...input().ad, goal: 'lead_generation' } }, /lead forms/);
    has({ ad: { ...input().ad, goal: 'conversions' } }, /Pixel/);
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
    expect(launch.indexOf(".from('social_ads_launches').insert(")).toBeLessThan(launch.indexOf('return finish(ctx, claimed[0])'));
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
