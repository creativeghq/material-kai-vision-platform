/** A plan's Facebook / Instagram ad as Zernio's create-ad request, and the arithmetic of live Meta budgets. No imports that run. */
import type { AdDraft } from '../creative-studio/adDraft.generated.ts';

export interface AdPlace { key: string; name: string; type: 'city' | 'region'; country_code: string | null }

export interface MetaAdInput {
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

export function metaAdProblems(i: MetaAdInput, minDailyBudget: number | null): string[] {
  const out: string[] = [];
  if (!i.caption.trim()) out.push('The caption is not written yet.');
  if (!i.imageUrl && !i.video) out.push('The picture or video is not ready yet.');
  if (!(i.dailyBudget > 0)) out.push('Set a daily budget.');
  else if (minDailyBudget && i.dailyBudget < minDailyBudget) out.push(`This ad account's smallest daily budget is ${minDailyBudget}.`);
  if (i.ad.area && !i.places.length) out.push(`The plan says "${i.ad.area}". Choose the matching places, or the whole country.`);
  if (i.ad.goal === 'lead_generation' && !i.leadFormId) out.push('A leads ad needs one of your Facebook lead forms.');
  if (i.ad.goal === 'lead_generation' && i.ad.button && !LEAD_FORM_BUTTONS.includes(i.ad.button)) {
    out.push('Facebook does not allow this button with a lead form. Use Learn More, Get Quote, Get Offer, Sign Up or Download.');
  }
  if (i.ad.goal === 'conversions' && !i.pixelId) out.push('A sales ad needs the Meta Pixel that counts purchases on your site.');
  if (!i.advertiserName && i.ad.countries.some((c) => EU.has(c))) {
    out.push('Ads shown in the EU must name who pays for them. Add the advertiser name in Ads → Settings.');
  }
  return out;
}

/** Always PAUSED at campaign level with the levels below switched on, so ONE switch later starts it. */
export function buildMetaAd(i: MetaAdInput): Record<string, unknown> {
  const covered = new Set(i.places.map((p) => p.country_code?.toUpperCase()));
  const unknown = i.places.some((p) => !p.country_code);
  const countries = unknown ? [] : i.ad.countries.filter((c) => !covered.has(c));
  const keys = (type: AdPlace['type']) => i.places.filter((p) => p.type === type).map((p) => ({ key: p.key }));
  const body: Record<string, unknown> = {
    name: i.name,
    goal: i.ad.goal,
    status: 'PAUSED',
    campaignStatus: 'PAUSED',
    budgetAmount: i.dailyBudget,
    budgetType: 'daily',
    budgetLevel: 'campaign',
    headline: i.ad.headline,
    body: i.caption,
    callToAction: i.ad.button,
    linkUrl: i.ad.landing_url,
    countries: countries.length ? countries : undefined,
    cities: keys('city').length ? keys('city') : undefined,
    regions: keys('region').length ? keys('region') : undefined,
    ageMin: i.ad.special_category ? undefined : i.ad.age_min,
    ageMax: i.ad.special_category ? undefined : i.ad.age_max,
    specialAdCategories: i.ad.special_category ? [i.ad.special_category] : undefined,
    pageId: i.pageId ?? undefined,
    dsaBeneficiary: i.advertiserName ?? undefined,
    dsaPayor: i.advertiserName ?? undefined,
    leadGenFormId: i.ad.goal === 'lead_generation' ? i.leadFormId : undefined,
    promotedObject: i.ad.goal === 'conversions' ? { pixelId: i.pixelId, customEventType: 'PURCHASE' } : undefined,
    ...(i.video ? { video: i.video } : { imageUrl: i.imageUrl }),
  };
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== null));
}

interface Budgeted { dailyBudget?: unknown; lifetimeBudget?: unknown; budgetRemaining?: unknown }
export interface LiveCampaign extends Budgeted { platformCampaignId?: unknown; campaignName?: unknown }
export interface LiveAdSet extends Budgeted { platformCampaignId?: unknown }

const amount = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The most one entry can spend in a day: its daily budget, or all that is left of a lifetime one. */
const perDay = (b: Budgeted): number | null => amount(b.dailyBudget) || amount(b.budgetRemaining) || amount(b.lifetimeBudget) || null;

/** Daily budget of one campaign, from itself or its ad sets. Throws when a part has no readable budget: unknown is never zero. */
export function campaignDailyBudget(c: LiveCampaign, adSets: readonly LiveAdSet[]): number {
  const own = perDay(c);
  if (own !== null) return own;
  return adSets.filter((s) => String(s.platformCampaignId) === String(c.platformCampaignId)).reduce((sum, s) => {
    const b = perDay(s);
    if (b === null) throw new Error(`The budget of "${String(c.campaignName ?? c.platformCampaignId)}" could not be read.`);
    return sum + b;
  }, 0);
}
