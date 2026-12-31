// GENERATED MIRROR of src/modules/creative-studio/adDraft.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** A paid ad for Facebook, Instagram or TikTok, kept on a creative plan next to its picture, video and text. Import-free: mirrored to Deno. */

export const AD_NETWORKS = ['meta', 'tiktok'] as const;
export type AdNetwork = typeof AD_NETWORKS[number];

export const AD_NETWORK_LABELS: Record<AdNetwork, string> = { meta: 'Facebook and Instagram', tiktok: 'TikTok' };

const AD_NETWORK_CHANNELS: Record<AdNetwork, readonly string[]> = { meta: ['facebook', 'instagram'], tiktok: ['tiktok'] };

export const AD_GOALS = ['lead_generation', 'engagement', 'traffic', 'conversions', 'awareness', 'video_views'] as const;
export type AdGoal = typeof AD_GOALS[number];

export const AD_GOAL_LABELS: Record<AdGoal, string> = {
  lead_generation: 'Leads',
  engagement: 'Engagement',
  traffic: 'Traffic',
  conversions: 'Sales',
  awareness: 'Awareness',
  video_views: 'Video Views',
};

export const AD_BUTTONS = ['LEARN_MORE', 'GET_QUOTE', 'CONTACT_US', 'SHOP_NOW', 'GET_OFFER', 'BOOK_NOW', 'SIGN_UP', 'DOWNLOAD'] as const;
export type AdButton = typeof AD_BUTTONS[number];

export const AD_BUTTON_LABELS: Record<AdButton, string> = {
  LEARN_MORE: 'Learn More',
  GET_QUOTE: 'Get Quote',
  CONTACT_US: 'Contact Us',
  SHOP_NOW: 'Shop Now',
  GET_OFFER: 'Get Offer',
  BOOK_NOW: 'Book Now',
  SIGN_UP: 'Sign Up',
  DOWNLOAD: 'Download',
};

export const AD_SPECIAL_CATEGORIES = ['HOUSING', 'EMPLOYMENT', 'CREDIT'] as const;
export type AdSpecialCategory = typeof AD_SPECIAL_CATEGORIES[number];

export const AD_SPECIAL_CATEGORY_LABELS: Record<AdSpecialCategory, string> = { HOUSING: 'Housing', EMPLOYMENT: 'Employment', CREDIT: 'Credit' };

export const AD_HEADLINE_CHARS = 255;

export interface AdDraft {
  group: string;
  network: AdNetwork;
  goal: AdGoal;
  countries: string[];
  area?: string;
  audience?: string;
  age_min?: number;
  age_max?: number;
  daily_budget?: number;
  landing_url?: string;
  headline?: string;
  button?: AdButton;
  special_category?: AdSpecialCategory;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);
const words = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const positive = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** Reads stored or given ads into the known fields only; an entry without a network, goal or post is dropped. */
export function cleanAdDrafts(value: unknown): AdDraft[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): AdDraft[] => {
    const v = (raw ?? {}) as Record<string, unknown>;
    const network = oneOf(AD_NETWORKS, v.network);
    const goal = oneOf(AD_GOALS, v.goal);
    const group = words(v.group, 40);
    if (!network || !goal || !group) return [];
    const draft: AdDraft = {
      group, network, goal,
      countries: Array.isArray(v.countries) ? [...new Set(v.countries.filter((c): c is string => typeof c === 'string').map((c) => c.trim().toUpperCase()).filter(Boolean))] : [],
      area: words(v.area, 200),
      audience: words(v.audience, 500),
      age_min: positive(v.age_min),
      age_max: positive(v.age_max),
      daily_budget: positive(v.daily_budget),
      landing_url: words(v.landing_url, 1000),
      headline: words(v.headline, 1000),
      button: oneOf(AD_BUTTONS, v.button),
      special_category: oneOf(AD_SPECIAL_CATEGORIES, v.special_category),
    };
    return [Object.fromEntries(Object.entries(draft).filter(([, x]) => x !== undefined)) as unknown as AdDraft];
  });
}

function isHttps(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

/** What stops each ad from being a complete ad. `assets` are the plan's assets. */
export function adDraftProblems(ads: readonly AdDraft[], assets: ReadonlyArray<{ group: string; kind: string; channel: string }>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const ad of ads) {
    const name = `The ${AD_NETWORK_LABELS[ad.network]} ad on "${ad.group}"`;
    const say = (text: string) => problems.push(`${name} ${text}`);
    if (seen.has(ad.group)) say('is there twice; one post carries one ad.');
    seen.add(ad.group);
    const items = assets.filter((a) => a.group === ad.group);
    if (!items.length) { say('has no assets with that group in the plan.'); continue; }
    if (!items.every((a) => AD_NETWORK_CHANNELS[ad.network].includes(a.channel.toLowerCase()))) {
      say(`needs assets for ${AD_NETWORK_CHANNELS[ad.network].join(' or ')}.`);
    }
    const has = (...kinds: string[]) => items.some((a) => kinds.includes(a.kind));
    if (ad.network === 'tiktok' && !has('video')) say('needs a video.');
    if (ad.network === 'meta' && !has('image', 'creative', 'video')) say('needs a picture or a video.');
    if (!has('caption')) say('needs a caption: it is the text of the ad.');
    if (!ad.countries.length || ad.countries.some((c) => !/^[A-Z]{2}$/.test(c))) say('needs its countries as two-letter codes.');
    const linkOptional = ad.goal === 'engagement' || (ad.network === 'meta' && ad.goal === 'lead_generation');
    if (!ad.landing_url && !linkOptional) say('needs a landing page.');
    if (ad.landing_url && !isHttps(ad.landing_url)) say('needs a landing page that starts with https://.');
    if (ad.network === 'meta') {
      if (!ad.headline) say('needs a headline.');
      if ((ad.headline?.length ?? 0) > AD_HEADLINE_CHARS) say(`has a headline over ${AD_HEADLINE_CHARS} characters.`);
      if (!ad.button && (ad.landing_url || ad.goal !== 'engagement')) say('needs a button.');
    } else if (ad.headline) {
      say('has a headline, but TikTok shows none; put those words in the video or the caption.');
    }
    if (ad.age_min && ad.age_max && ad.age_min > ad.age_max) say('has its ages the wrong way round.');
    if (ad.special_category && (ad.age_min || ad.age_max)) say(`is a ${AD_SPECIAL_CATEGORY_LABELS[ad.special_category].toLowerCase()} ad, which may not be aimed by age.`);
  }
  return problems;
}
