/** What the ads brought: cost per enquiry on every network, the orders that followed, and what other companies advertise. */
import { HttpError } from '../_shared/api-logger.ts';
import { ADS_NETWORK_NAMES, type AdsNetwork, type SocialNetwork } from '../_shared/ads/limit.ts';
import { costPer, enquiriesOf } from '../_shared/ads/socialAd.ts';
import { fromMicros } from '../_shared/google-ads/campaignSpec.generated.ts';
import { accessTokenFor, adsClient, CONNECTION_COLUMNS, dateClause, type Connection } from '../_shared/google-ads/client.ts';
import { zernioV2, zernioV2All, ZernioV2Error } from '../_shared/zernio-v2.ts';

interface CampaignResult {
  network: AdsNetwork; campaign_id: string | null; name: string; currency_code: string | null; cost: number | null; enquiries: number | null;
  cost_per_enquiry: number | null; inbox_enquiries: number | null; won_orders: number | null; won_value_eur: number | null;
}
interface NetworkResult {
  network: AdsNetwork; account_name: string | null; currency_code: string | null; cost: number | null; enquiries: number | null;
  cost_per_enquiry: number | null; error: string | null;
}
interface Counted { campaign_id: string; name: string; cost: number | null; enquiries: number | null; ad_ids: string[] }
interface Enquiry { network: SocialNetwork; campaign_id: string | null; ad_id: string | null; enquiries: number; won_orders: number; won_value_eur: number | null }

const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const cents = (v: number) => Math.round(v * 100) / 100;
/** One unknown part makes the sum unknown. */
const sum = (values: Array<number | null>): number | null => (values.some((v) => v === null) ? null : cents(values.reduce<number>((s, v) => s + v!, 0)));

/** Puts each Inbox enquiry on the campaign it came from; what cannot be placed keeps its own row instead of vanishing. */
export function placeEnquiries(network: SocialNetwork, currency: string | null, campaigns: readonly Counted[], found: readonly Enquiry[]): CampaignResult[] {
  const byAd = new Map(campaigns.flatMap((c) => c.ad_ids.map((id) => [id, c.campaign_id] as const)));
  const groups = new Map<string | null, Enquiry[]>();
  for (const e of found.filter((x) => x.network === network)) {
    const id = e.campaign_id ?? (e.ad_id ? byAd.get(e.ad_id) : undefined) ?? null;
    groups.set(id, [...(groups.get(id) ?? []), e]);
  }
  const reached = (id: string | null) => {
    const list = groups.get(id) ?? [];
    return {
      inbox_enquiries: list.reduce((s, e) => s + e.enquiries, 0), won_orders: list.reduce((s, e) => s + e.won_orders, 0),
      won_value_eur: sum(list.map((e) => num(e.won_value_eur))),
    };
  };
  const rows = campaigns.map((c): CampaignResult => ({
    network, campaign_id: c.campaign_id, name: c.name, currency_code: currency, cost: c.cost, enquiries: c.enquiries,
    cost_per_enquiry: costPer(c.cost, c.enquiries), ...reached(c.campaign_id),
  }));
  const known = new Set(campaigns.map((c) => c.campaign_id));
  for (const id of groups.keys()) {
    if (id !== null && known.has(id)) continue;
    rows.push({
      network, campaign_id: id, name: id ? `Campaign ${id}` : 'Campaign Unknown', currency_code: currency, cost: null, enquiries: null, cost_per_enquiry: null, ...reached(id),
    });
  }
  return rows;
}

const utcDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

export async function adsResults(db: any, workspaceId: string, rawDays: unknown) {
  const days = Math.min(Math.max(Math.round(Number(rawDays) || 90), 1), 365);
  const [g, s, e] = await Promise.all([
    db.from('google_ads_connections').select(CONNECTION_COLUMNS).eq('workspace_id', workspaceId).neq('status', 'disconnected').maybeSingle(),
    db.from('social_ads_connections').select('network, ad_account_id, account_name, currency_code').eq('workspace_id', workspaceId).eq('status', 'active'),
    db.rpc('ads_enquiries', { p_workspace_id: workspaceId, p_since: `${utcDay(days)}T00:00:00Z` }),
  ]);
  const failed = g.error ?? s.error ?? e.error;
  if (failed) throw new HttpError(500, `Could not read the results: ${failed.message}`);
  const found = (e.data ?? []) as Enquiry[];
  const networks: NetworkResult[] = [];
  const campaigns: CampaignResult[] = [];

  const read = async (network: AdsNetwork, account: string | null, currency: string | null, load: () => Promise<Counted[]>) => {
    let rows: Counted[] = [];
    let error: string | null = null;
    try { rows = await load(); } catch (err) { error = (err as Error).message; }
    const cost = error ? null : sum(rows.map((r) => r.cost));
    const enquiries = error ? null : sum(rows.map((r) => r.enquiries));
    networks.push({ network, account_name: account, currency_code: currency, cost, enquiries, cost_per_enquiry: costPer(cost, enquiries), error });
    // Google does not say which visitor wrote to us, so what followed is not known there.
    if (network === 'google') {
      campaigns.push(...rows.map((r) => ({
        network, campaign_id: r.campaign_id, name: r.name, currency_code: currency, cost: r.cost, enquiries: r.enquiries,
        cost_per_enquiry: costPer(r.cost, r.enquiries), inbox_enquiries: null, won_orders: null, won_value_eur: null,
      })));
    } else campaigns.push(...placeEnquiries(network, currency, rows, found));
  };

  const google = g.data as Connection | null;
  const jobs = ((s.data ?? []) as Array<{ network: SocialNetwork; ad_account_id: string; account_name: string | null; currency_code: string | null }>)
    .map((c) => read(c.network, c.account_name, c.currency_code, async () =>
      (await zernioV2All(`/ad-accounts/${encodeURIComponent(c.ad_account_id)}/campaigns`, {
        fromDate: utcDay(days), toDate: utcDay(1), limit: 100, sort: 'spend-desc', include: 'ads',
      })).map((x) => ({
        campaign_id: String(x.platformCampaignId), name: String(x.campaignName ?? x.name ?? x.platformCampaignId),
        cost: num(x.metrics?.spend), enquiries: enquiriesOf(c.network, x.metrics),
        ad_ids: ((x.adSets ?? []) as any[]).flatMap((a) => ((a.ads ?? []) as any[]).map((ad) => String(ad.platformAdId ?? ''))).filter(Boolean),
      }))));
  if (google?.customer_id) {
    jobs.push(read('google', google.account_name ?? null, google.currency_code, async () => {
      const ads = await adsClient(db, await accessTokenFor(db, google.id), google.customer_id!, google.login_customer_id);
      const rows = await ads.search('SELECT campaign.id, campaign.name, metrics.cost_micros, metrics.conversions FROM campaign '
        + `WHERE ${dateClause(google.time_zone, days)} AND campaign.status != 'REMOVED'`, 2000);
      return rows.map((r: any) => ({
        campaign_id: String(r.campaign?.id), name: String(r.campaign?.name ?? r.campaign?.id), cost: cents(fromMicros(r.metrics?.costMicros)),
        enquiries: cents(Number(r.metrics?.conversions ?? 0)), ad_ids: [],
      }));
    }));
  }
  await Promise.all(jobs);
  // A network that was disconnected keeps the enquiries it already brought.
  for (const network of ['meta', 'tiktok'] as const) {
    if (!networks.some((n) => n.network === network)) campaigns.push(...placeEnquiries(network, null, [], found));
  }
  const spent = (r: CampaignResult) => r.cost ?? -1;
  return {
    days, networks,
    campaigns: campaigns.filter((c) => c.cost !== 0 || c.enquiries !== 0 || c.inbox_enquiries).sort((a, b) => spent(b) - spent(a)),
    counted: { google: 'Conversions', meta: 'Lead Forms and Chats Started', tiktok: 'Conversions' },
  };
}

const LIBRARY_STATUS = ['ACTIVE', 'INACTIVE', 'ALL'];

export async function searchAdLibrary(input: Record<string, unknown>) {
  const q = String(input.query ?? '').trim().slice(0, 100);
  const pageIds = (Array.isArray(input.page_ids) ? input.page_ids : []).map(String).filter((x) => /^\d{5,25}$/.test(x)).slice(0, 10);
  if (q.length < 2 && !pageIds.length) throw new HttpError(400, 'Type a company or a product.');
  const countries = (Array.isArray(input.countries) ? input.countries : []).map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 10);
  const status = LIBRARY_STATUS.find((x) => x === input.status) ?? 'ACTIVE';
  let res: any;
  try {
    res = await zernioV2('GET', '/ad-library', {
      query: {
        platform: 'meta', q: pageIds.length ? undefined : q, pageIds: pageIds.join(',') || undefined, countries: countries.join(',') || undefined, status, limit: 25,
        searchType: input.exact === true && !pageIds.length ? 'KEYWORD_EXACT_PHRASE' : undefined,
        cursor: typeof input.cursor === 'string' && input.cursor ? input.cursor.slice(0, 2000) : undefined,
      },
    });
  } catch (e) {
    if (!(e instanceof ZernioV2Error)) throw e;
    if (e.code === 'payment_required') throw new HttpError(409, 'Searching other companies\' ads needs a payment card on the platform\'s Zernio account. The searches are free, but Zernio asks for a card first.');
    if (e.status === 429) throw new HttpError(429, 'Too many searches in the last hour. Try again later.');
    if (e.code === 'platform_disabled') throw new HttpError(503, 'Facebook\'s ad library cannot be reached at the moment. Try again later.');
    throw e;
  }
  if (!Array.isArray(res?.data)) throw new HttpError(502, 'The ad library answered without a list.');
  return {
    // The library's own address for an ad: `ad_snapshot_url` carries an access key and never leaves here.
    ads: (res.data as any[]).filter((a) => /^\d+$/.test(String(a?.id ?? ''))).map((a) => ({
      ad_id: String(a.id), company: a.page_name ?? null, page_id: a.page_id ? String(a.page_id) : null,
      text: Array.isArray(a.ad_creative_bodies) ? a.ad_creative_bodies.filter((x: unknown) => typeof x === 'string').join('\n\n').slice(0, 1500) || null : null,
      started: a.ad_delivery_start_time ?? null, stopped: a.ad_delivery_stop_time ?? null,
      platforms: Array.isArray(a.publisher_platforms) ? a.publisher_platforms.map((p: unknown) => String(p).toLowerCase()) : [],
      people_reached_eu: num(a.eu_total_reach), url: `https://www.facebook.com/ads/library/?id=${a.id}`,
    })),
    next_cursor: res.pagination?.hasMore ? res.pagination?.nextCursor ?? null : null,
    network: ADS_NETWORK_NAMES.meta,
  };
}
