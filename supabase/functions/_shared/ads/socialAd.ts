/** A plan's ad or a published post as Zernio's request, and the arithmetic of live budgets. No imports that run. */
import type { AdDraft, AdSpecialCategory } from '../creative-studio/adDraft.generated.ts';

export interface AdPlace { key: string; name: string; type: 'city' | 'region'; country_code: string | null }

export interface AdInput {
  ad: AdDraft;
  name: string;
  caption: string;
  imageUrl: string | null;
  video: { url: string; thumbnailUrl?: string } | null;
  dailyBudget: number;
  places: AdPlace[];
  pageId: string | null;
  advertiserName: string | null;
  leadFormId: string | null;
  pixelId: string | null;
}

const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
const LEAD_FORM_BUTTONS = ['LEARN_MORE', 'GET_QUOTE', 'GET_OFFER', 'SIGN_UP', 'DOWNLOAD'];

export const needsAdvertiser = (countries: readonly string[]) => countries.some((c) => EU.has(c));
const NO_ADVERTISER = 'Ads shown in the EU must name who pays for them. Add the advertiser name in Ads → Settings.';

export function adProblems(i: AdInput, minDailyBudget: number | null): string[] {
  const out: string[] = [];
  if (!i.caption.trim()) out.push('The caption is not written yet.');
  const tiktok = i.ad.network === 'tiktok';
  if (tiktok ? !i.video : !i.imageUrl && !i.video) out.push(tiktok ? 'The video is not ready yet.' : 'The picture or video is not ready yet.');
  if (!(i.dailyBudget > 0)) out.push('Set a daily budget.');
  else if (minDailyBudget && i.dailyBudget < minDailyBudget) out.push(`This ad account's smallest daily budget is ${minDailyBudget}.`);
  if (i.ad.area && !i.places.length) out.push(`The plan says "${i.ad.area}". Choose the matching places, or the whole country.`);
  if (tiktok) {
    if (!i.pixelId && (i.ad.goal === 'conversions' || i.ad.goal === 'lead_generation')) out.push('A leads or sales ad on TikTok needs the TikTok Pixel of your site.');
    return out;
  }
  if (i.ad.goal === 'lead_generation' && !i.leadFormId) out.push('A leads ad needs one of your Facebook lead forms.');
  if (i.ad.goal === 'lead_generation' && i.ad.button && !LEAD_FORM_BUTTONS.includes(i.ad.button)) {
    out.push('Facebook does not allow this button with a lead form. Use Learn More, Get Quote, Get Offer, Sign Up or Download.');
  }
  if (i.ad.goal === 'conversions' && !i.pixelId) out.push('A sales ad needs the Meta Pixel that counts purchases on your site.');
  if (!i.advertiserName && needsAdvertiser(i.ad.countries)) out.push(NO_ADVERTISER);
  return out;
}

const compact = (body: Record<string, unknown>) => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== null));

/** A country is left out once a place inside it is chosen: the networks refuse, or widen to, the country around it. */
function where(places: readonly AdPlace[], countries: readonly string[]) {
  const covered = new Set(places.map((p) => p.country_code?.toUpperCase()));
  const left = places.some((p) => !p.country_code) ? [] : countries.filter((c) => !covered.has(c));
  const keys = (type: AdPlace['type']) => places.filter((p) => p.type === type).map((p) => ({ key: p.key }));
  return {
    countries: left.length ? left : undefined,
    cities: keys('city').length ? keys('city') : undefined,
    regions: keys('region').length ? keys('region') : undefined,
  };
}

const PIXEL_EVENT: Partial<Record<AdDraft['goal'], string>> = { conversions: 'SHOPPING', lead_generation: 'FORM' };

/** Always PAUSED at campaign level with the levels below switched on, so ONE switch later starts it. */
export function buildAd(i: AdInput): Record<string, unknown> {
  const shared = {
    name: i.name,
    goal: i.ad.goal,
    status: 'PAUSED',
    campaignStatus: 'PAUSED',
    budgetAmount: i.dailyBudget,
    budgetType: 'daily',
    body: i.caption,
    callToAction: i.ad.button,
    linkUrl: i.ad.landing_url,
    ...where(i.places, i.ad.countries),
    ageMin: i.ad.special_category ? undefined : i.ad.age_min,
    ageMax: i.ad.special_category ? undefined : i.ad.age_max,
    specialAdCategories: i.ad.special_category ? [i.ad.special_category] : undefined,
  };
  if (i.ad.network === 'tiktok') {
    const event = PIXEL_EVENT[i.ad.goal];
    // Zernio takes a TikTok video in `imageUrl`.
    return compact({ ...shared, imageUrl: i.video?.url, identityId: i.pageId, promotedObject: event ? { pixelId: i.pixelId, customEventType: event } : undefined });
  }
  return compact({
    ...shared,
    budgetLevel: 'campaign',
    headline: i.ad.headline,
    pageId: i.pageId,
    dsaBeneficiary: i.advertiserName,
    dsaPayor: i.advertiserName,
    leadGenFormId: i.ad.goal === 'lead_generation' ? i.leadFormId : undefined,
    promotedObject: i.ad.goal === 'conversions' ? { pixelId: i.pixelId, customEventType: 'PURCHASE' } : undefined,
    ...(i.video ? { video: i.video } : { imageUrl: i.imageUrl }),
  });
}

export const BOOST_GOALS = ['engagement', 'traffic', 'video_views', 'awareness'] as const;
export type BoostGoal = typeof BOOST_GOALS[number];

export interface BoostInput {
  network: AdDraft['network'];
  zernioPostId: string;
  name: string;
  goal: BoostGoal;
  dailyBudget: number;
  countries: string[];
  places: AdPlace[];
  landingUrl: string | null;
  button: string | null;
  specialCategory: AdSpecialCategory | null;
  advertiserName: string | null;
}

export function boostProblems(i: BoostInput, minDailyBudget: number | null): string[] {
  const out: string[] = [];
  if (!(i.dailyBudget > 0)) out.push('Set a daily budget.');
  else if (minDailyBudget && i.dailyBudget < minDailyBudget) out.push(`This ad account's smallest daily budget is ${minDailyBudget}.`);
  if (!i.countries.length && !i.places.length) out.push('Choose where it is shown.');
  if (i.network === 'tiktok' && i.places.some((p) => p.type === 'city')) out.push('TikTok does not take cities when a post is boosted. Choose a region or the whole country.');
  if (i.goal === 'traffic' && !i.landingUrl) out.push('Traffic needs the page people should land on.');
  if (i.landingUrl && !/^https:\/\/\S+$/.test(i.landingUrl)) out.push('The page must start with https://.');
  if (i.landingUrl && !i.button) out.push('Choose the button that opens the page.');
  if (i.network === 'meta' && !i.advertiserName && needsAdvertiser([...i.countries, ...i.places.map((p) => p.country_code ?? '')])) out.push(NO_ADVERTISER);
  return out;
}

export function buildBoost(i: BoostInput): Record<string, unknown> {
  return compact({
    postId: i.zernioPostId,
    name: i.name,
    goal: i.goal,
    status: 'PAUSED',
    campaignStatus: 'PAUSED',
    budgetAmount: i.dailyBudget,
    budgetType: 'daily',
    budgetLevel: i.network === 'meta' ? 'campaign' : undefined,
    targeting: compact(where(i.places, i.countries)),
    linkUrl: i.landingUrl,
    callToAction: i.landingUrl ? i.button : undefined,
    specialAdCategories: i.specialCategory ? [i.specialCategory] : undefined,
    dsaBeneficiary: i.network === 'meta' ? i.advertiserName : undefined,
    dsaPayor: i.network === 'meta' ? i.advertiserName : undefined,
  });
}

interface Budgeted { dailyBudget?: unknown; lifetimeBudget?: unknown; budgetRemaining?: unknown }
interface Switched { configuredStatus?: unknown; platformCampaignStatus?: unknown; status?: unknown }
export interface LiveCampaign extends Budgeted, Switched { platformCampaignId?: unknown; campaignName?: unknown }
export interface LiveAdSet extends Budgeted, Switched { platformCampaignId?: unknown; platformAdSetId?: unknown }

const OFF = ['PAUSED', 'DISABLE', 'DISABLED', 'DELETED', 'ARCHIVED'];
export const switchOf = (x: Switched): string => String(x.configuredStatus ?? x.platformCampaignStatus ?? x.status ?? '').toUpperCase();
/** Anything not clearly off counts as on, so an unfamiliar word can only make the live total larger. */
export const isOn = (x: Switched): boolean => !OFF.includes(switchOf(x));

const amount = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The most one entry can spend in a day: its daily budget, or all that is left of a lifetime one. */
const perDay = (b: Budgeted): number | null => amount(b.dailyBudget) || amount(b.budgetRemaining) || amount(b.lifetimeBudget) || null;

/** Daily budget of one campaign, from itself or its ad sets. Throws when a part has no readable budget: unknown is never zero. */
export function campaignDailyBudget(c: LiveCampaign, adSets: readonly LiveAdSet[]): number {
  const own = perDay(c);
  if (own !== null) return own;
  return adSets.filter((s) => String(s.platformCampaignId) === String(c.platformCampaignId) && isOn(s)).reduce((sum, s) => {
    const b = perDay(s);
    if (b === null) throw new Error(`The budget of "${String(c.campaignName ?? c.platformCampaignId)}" could not be read.`);
    return sum + b;
  }, 0);
}

export interface AdFigures { spend?: unknown; conversions?: unknown; actions?: Record<string, unknown> | null }

/** What each network calls an enquiry: lead forms and chats started on Meta, its own conversions elsewhere. Null when it did not say. */
export function enquiriesOf(network: AdDraft['network'], m: AdFigures | null | undefined): number | null {
  if (!m) return null;
  if (network === 'tiktok') return amount(m.conversions);
  if (!m.actions) return null;
  return (amount(m.actions.lead) ?? 0) + (amount(m.actions['onsite_conversion.messaging_conversation_started_7d']) ?? 0);
}

export const costPer = (cost: number | null, n: number | null): number | null => (cost === null || !n ? null : Math.round((cost / n) * 100) / 100);
