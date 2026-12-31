import { describe, expect, it } from 'vitest';
import { AD_HEADLINE_CHARS, adDraftProblems, cleanAdDrafts, type AdDraft } from '@/modules/creative-studio/adDraft';

const meta: AdDraft = {
  group: 'g1', network: 'meta', goal: 'traffic', countries: ['GR'], landing_url: 'https://example.com/p', headline: 'Real stone look', button: 'GET_QUOTE',
};
const tiktok: AdDraft = { group: 'g2', network: 'tiktok', goal: 'traffic', countries: ['GR'], landing_url: 'https://example.com/p' };
const assets = [
  { group: 'g1', kind: 'caption', channel: 'instagram' }, { group: 'g1', kind: 'image', channel: 'instagram' },
  { group: 'g2', kind: 'caption', channel: 'tiktok' }, { group: 'g2', kind: 'video', channel: 'tiktok' },
];
const problems = (ad: AdDraft, over: Partial<AdDraft>, of = assets) => adDraftProblems([{ ...ad, ...over }], of).join(' ');

describe('paid ad drafts on a creative plan', () => {
  it('accepts a complete Meta ad and a complete TikTok ad', () => {
    expect(adDraftProblems([meta, tiktok], assets)).toEqual([]);
  });

  it('refuses an ad with no place: the ad service would run it in another country', () => {
    expect(problems(meta, { countries: [] })).toContain('countries');
    expect(problems(meta, { countries: ['GREECE'] })).toContain('countries');
  });

  it('knows what each network needs', () => {
    expect(problems(meta, { headline: undefined })).toContain('headline');
    expect(problems(meta, { headline: 'x'.repeat(AD_HEADLINE_CHARS + 1) })).toContain('headline');
    expect(problems(meta, { button: undefined })).toContain('button');
    expect(problems(tiktok, { headline: 'Hello' })).toContain('TikTok shows none');
    expect(problems(tiktok, {}, assets.filter((a) => a.kind !== 'video'))).toContain('needs a video');
    expect(problems(tiktok, { group: 'g1' })).toContain('needs assets for tiktok');
  });

  it('needs an https landing page unless the goal happens on the network', () => {
    expect(problems(meta, { landing_url: undefined })).toContain('landing page');
    expect(problems(meta, { landing_url: 'http://example.com' })).toContain('https://');
    expect(problems(meta, { landing_url: 'javascript:alert(1)' })).toContain('https://');
    expect(problems(meta, { landing_url: undefined, goal: 'lead_generation' })).toBe('');
    expect(problems(tiktok, { landing_url: undefined, goal: 'lead_generation' })).toContain('landing page');
  });

  it('refuses age targeting on housing, job and credit ads', () => {
    expect(problems(meta, { special_category: 'HOUSING', age_min: 30 })).toContain('may not be aimed by age');
    expect(problems(meta, { special_category: 'HOUSING' })).toBe('');
  });

  it('refuses two ads on one post, and an ad on a post that is not in the plan', () => {
    expect(adDraftProblems([meta, meta], assets).join(' ')).toContain('twice');
    expect(problems(meta, { group: 'nope' })).toContain('no assets');
  });

  it('keeps known fields only', () => {
    expect(cleanAdDrafts([{ ...meta, countries: [' gr ', 'GR'], status: 'ACTIVE', button: 'CALL_NOW' }, { network: 'myspace' }, null]))
      .toEqual([{ ...meta, button: undefined }].map(({ button: _b, ...rest }) => rest));
    expect(cleanAdDrafts(undefined)).toEqual([]);
  });
});
