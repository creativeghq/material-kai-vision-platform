/** social-ads-api — a workspace's own Facebook / Instagram and TikTok ad accounts through Zernio, and the one spending limit for every network. */
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { isWorkspaceEntitled, notEntitledResponse } from '../_shared/entitlement.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { ensureZernioSecrets, fetchZernioAccount, publicAppUrl, resolveWorkspaceProfile, zernioKey } from '../_shared/zernio.ts';
import { zernioV2, zernioV2All, ZernioV2Error } from '../_shared/zernio-v2.ts';
import { ADS_NETWORK_NAMES, liveDailyBudgets, readAdsLimit, readLive, requireAdsLimit, requireRoom, type SocialNetwork } from '../_shared/ads/limit.ts';
import { campaignDailyBudget, enquiriesOf, isOn, switchOf } from '../_shared/ads/socialAd.ts';
import { launchBoost, launchPlanAd, listBoostablePosts, listPlanAds } from './launch.ts';
import { adsResults, searchAdLibrary } from './insight.ts';
import { change, columns, NETWORK, type Ctx, type SocialConnection } from './shared.ts';

type Body = Record<string, unknown>;

const MODULE_SLUG = 'google-ads';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[A-Za-z0-9_-]{1,80}$/;

const ref = (v: unknown, what: string): string => {
  const s = String(v ?? '').trim();
  if (!REF.test(s)) throw new HttpError(400, `${what} is required.`);
  return s;
};
const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

async function campaignNow(conn: SocialConnection, campaignId: string) {
  const { campaigns, adSets } = await readLive(conn.network, conn.ad_account_id!);
  const c = campaigns.find((x) => String(x.platformCampaignId) === campaignId);
  if (!c) throw new HttpError(404, 'Campaign not found in this ad account.');
  const daily = (v: unknown) => (Number(v) > 0 ? Number(v) : null);
  const own = daily(c.dailyBudget);
  const parts = adSets.filter((x) => String(x.platformCampaignId) === campaignId);
  // A TikTok campaign keeps its budget on its ad group; with exactly one, that budget is the campaign's.
  const only = own === null && parts.length === 1 && daily(parts[0].dailyBudget) !== null && parts[0].platformAdSetId ? parts[0] : null;
  return {
    name: String(c.campaignName ?? campaignId),
    active: isOn(c),
    ownDaily: own ?? (only ? daily(only.dailyBudget) : null),
    budgetPath: only ? `/ad-sets/${encodeURIComponent(String(only.platformAdSetId))}` : `/campaigns/${campaignId}`,
    daily: campaignDailyBudget(c, adSets),
  };
}

Deno.serve(withApiLogging('social-ads-api', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', {
    auth: { persistSession: false, autoRefreshToken: false },
  }) as any;
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  const body = await req.json().catch(() => ({})) as Body;
  const action = String(body.action ?? '');
  const workspaceId = String(body.workspace_id ?? '');
  if (!UUID.test(workspaceId) || !(await userHasWorkspaceCapability(db, userId, workspaceId, 'marketing.seo'))) {
    throw new HttpError(404, 'Workspace not found');
  }
  if (!(await isWorkspaceEntitled(db, workspaceId, MODULE_SLUG))) return notEntitledResponse(MODULE_SLUG, corsHeaders);
  await ensureZernioSecrets(db);

  const canManage = () => userHasWorkspaceCapability(db, userId, workspaceId, 'workspace.manage');
  const requireAdmin = async () => {
    if (!(await canManage())) throw new HttpError(403, 'Only a workspace owner or admin can change this.');
  };
  const network: SocialNetwork = body.network === 'tiktok' ? 'tiktok' : 'meta';
  const { app, manager, platform } = NETWORK[network];
  const loadConnection = async (of: SocialNetwork = network): Promise<SocialConnection | null> => {
    const { data, error } = await db.from('social_ads_connections').select(columns)
      .eq('workspace_id', workspaceId).eq('network', of).neq('status', 'disconnected').maybeSingle();
    if (error) throw new HttpError(500, `Could not read the connection: ${error.message}`);
    return data ?? null;
  };
  const connected = async (): Promise<SocialConnection> => {
    const conn = await loadConnection();
    if (!conn) throw new HttpError(409, `${ADS_NETWORK_NAMES[network]} ads are not connected. Connect them under Ads → Settings.`);
    return conn;
  };
  const active = async (): Promise<SocialConnection> => {
    const conn = await connected();
    if (conn.status !== 'active' || !conn.ad_account_id) throw new HttpError(409, 'No ad account is chosen yet. Choose one under Ads → Settings.');
    return conn;
  };
  const save = async (conn: SocialConnection, patch: Record<string, unknown>) => {
    const { error } = await db.from('social_ads_connections').update(patch).eq('id', conn.id);
    if (error) throw new HttpError(500, `Could not save: ${error.message}`);
    return json({ ok: true, connection: await loadConnection() });
  };
  /** Who an ad can come from: the login's Facebook Pages, or the TikTok accounts the advertiser may use. */
  const senders = async (conn: SocialConnection): Promise<Array<{ id: string; name: string; is_default: boolean }>> => {
    if (network === 'meta') {
      return (await zernioV2All(`/accounts/${encodeURIComponent(conn.zernio_account_id)}/destinations`))
        .map((p) => ({ id: String(p.id), name: String(p.name ?? p.id), is_default: p.isDefault === true }));
    }
    if (!conn.ad_account_id) return [];
    const found = (await zernioV2All(`/ad-accounts/${encodeURIComponent(conn.ad_account_id)}/tiktok-identities`)).filter((p) => p.identityType !== 'CUSTOMIZED_USER');
    return found.map((p) => ({ id: String(p.identityId), name: String(p.displayName ?? p.username ?? p.identityId), is_default: found.length === 1 }));
  };
  const ctxOf = (conn: SocialConnection): Ctx => ({ db, conn, userId, source: body.source === 'agent' ? 'agent' : 'ui' });

  try {
    switch (action) {
      case 'status': {
        const [connection, tiktok, can_manage, limit] = await Promise.all([loadConnection('meta'), loadConnection('tiktok'), canManage(), readAdsLimit(db, workspaceId)]);
        return json({ configured: !!zernioKey(), connection, tiktok, can_manage, limit });
      }

      case 'live_totals': {
        const [limit, networks] = await Promise.all([readAdsLimit(db, workspaceId), liveDailyBudgets(db, workspaceId)]);
        return json({ limit, networks });
      }

      case 'set_limit': {
        await requireAdmin();
        const raw = body.max_daily_budget;
        const value = raw === null || raw === undefined || raw === '' ? null : Number(raw);
        if (value !== null && !(value > 0)) throw new HttpError(400, 'The daily spending limit must be above zero.');
        const currency = String(body.currency_code ?? '').toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Choose the currency of the limit.');
        const { error } = await db.from('workspace_ads_settings').upsert({
          workspace_id: workspaceId, max_daily_budget: value, currency_code: currency, updated_by: userId, updated_at: new Date().toISOString(),
        }, { onConflict: 'workspace_id' });
        if (error) throw new HttpError(500, `Could not save the limit: ${error.message}`);
        const { error: logErr } = await db.from('google_ads_change_log').insert({
          workspace_id: workspaceId, network: 'limit', actor_user_id: userId, source: 'ui', operation: 'set_limit', status: 'applied',
          summary: value === null ? 'Cleared the daily spending limit' : `Daily spending limit set to ${value} ${currency}`,
        });
        if (logErr) console.error('[social-ads-api] change log insert failed', logErr.message);
        return json({ ok: true, limit: await readAdsLimit(db, workspaceId) });
      }

      case 'connect': {
        await requireAdmin();
        if (!zernioKey()) throw new HttpError(503, 'Social networks are not configured on this platform.');
        const profileId = await resolveWorkspaceProfile(db, workspaceId);
        // Linking the TikTok profile that posts lets ads run under its own name, and lets its videos be boosted.
        const { data: poster, error } = network === 'tiktok'
          ? await db.from('social_accounts').select('zernio_account_id').eq('workspace_id', workspaceId).eq('platform', 'tiktok').eq('is_active', true)
            .not('zernio_account_id', 'is', null).order('connected_at', { ascending: false }).limit(1).maybeSingle()
          : { data: null, error: null };
        if (error) throw new HttpError(500, `Could not read the TikTok profile: ${error.message}`);
        const res = await zernioV2('POST', '/connections', {
          body: {
            platform, profileId, redirectUrl: `${publicAppUrl()}/google-ads?tab=settings&view=${network}`,
            ...(poster ? { accountId: poster.zernio_account_id } : {}),
          },
        });
        if (!res.authUrl) throw new HttpError(502, `${app} did not return a sign-in address.`);
        return json({ auth_url: res.authUrl });
      }

      // The account id arrives in the browser's address bar, so it counts only if it sits on THIS workspace's own profile.
      case 'complete_connect': {
        await requireAdmin();
        const accountId = ref(body.account_id, 'account_id');
        const profileId = await resolveWorkspaceProfile(db, workspaceId);
        const account = await fetchZernioAccount(accountId, { profileId });
        if (!account || account.platform !== platform) throw new HttpError(404, `That ${app} ads login was not found for this workspace. Connect again.`);
        const { error } = await db.from('social_ads_connections').upsert({
          workspace_id: workspaceId, network, zernio_account_id: accountId, connected_by: userId, status: 'pending_account',
          ad_account_id: null, platform_ad_account_id: null, account_name: null, currency_code: null, time_zone: null, min_daily_budget: null,
          page_id: null, page_name: null,
        }, { onConflict: 'workspace_id,network' });
        if (error) throw new HttpError(500, `Could not save the connection: ${error.message}`);
        return json({ ok: true, connection: await loadConnection() });
      }

      case 'disconnect': {
        await requireAdmin();
        const conn = await connected();
        let revoked = true;
        try {
          await zernioV2('DELETE', `/accounts/${encodeURIComponent(conn.zernio_account_id)}`, { idempotencyKey: `disconnect-${conn.id}` });
        } catch (e) {
          if (!(e instanceof ZernioV2Error && e.status === 404)) { revoked = false; console.warn('[social-ads-api] disconnect not confirmed', (e as Error).message); }
        }
        const { error } = await db.from('social_ads_connections').update({ status: 'disconnected' }).eq('id', conn.id);
        if (error) throw new HttpError(500, `Could not disconnect: ${error.message}`);
        return json({ ok: true, access_revoked: revoked });
      }

      case 'list_accounts': {
        await requireAdmin();
        const conn = await connected();
        const id = encodeURIComponent(conn.zernio_account_id);
        const [accounts, pages] = await Promise.all([zernioV2('GET', `/accounts/${id}/ad-accounts`), senders(conn)]);
        return json({
          accounts: ((accounts.data ?? []) as any[]).map((a) => ({
            platform_ad_account_id: String(a.platformAdAccountId), name: a.name ?? null, currency_code: a.currency ?? null,
            time_zone: a.timezoneName ?? null, usable: a.selectable !== false && a.selected !== false,
            reason: a.unusableReason ?? (a.selected === false ? `Not ticked when ${app} was connected. Connect again and tick it.` : null),
            billing_missing: a.billingStatus === 'missing',
          })),
          pages,
        });
      }

      case 'set_account': {
        await requireAdmin();
        const conn = await connected();
        const wanted = ref(body.platform_ad_account_id, 'platform_ad_account_id');
        const res = await zernioV2('GET', `/accounts/${encodeURIComponent(conn.zernio_account_id)}/ad-accounts`);
        const a = ((res.data ?? []) as any[]).find((x) => String(x.platformAdAccountId) === wanted);
        if (!a) throw new HttpError(404, `That ad account is not reachable with the connected ${app} login.`);
        if (a.selectable === false || a.selected === false) throw new HttpError(409, a.unusableReason ?? `That ad account was not ticked when ${app} was connected. Connect again and tick it.`);
        if (!a.currency) throw new HttpError(409, `${app} did not say which currency that ad account uses, so it cannot be held to a spending limit.`);
        const dsa = network === 'meta' ? await zernioV2('GET', `/ad-accounts/${encodeURIComponent(a.id ?? wanted)}/dsa-defaults`).catch(() => null) : null;
        return save(conn, {
          status: 'active', ad_account_id: String(a.id ?? wanted), platform_ad_account_id: wanted, account_name: a.name ?? null,
          currency_code: String(a.currency).toUpperCase(), time_zone: a.timezoneName ?? null,
          min_daily_budget: Number(a.minimumDailyBudget) > 0 ? Number(a.minimumDailyBudget) : null,
          ...(network === 'tiktok' && wanted !== conn.platform_ad_account_id ? { page_id: null, page_name: null } : {}),
          ...(!conn.advertiser_name && dsa?.beneficiary ? { advertiser_name: String(dsa.beneficiary).slice(0, 100) } : {}),
        });
      }

      case 'set_settings': {
        await requireAdmin();
        const conn = await connected();
        const patch: Record<string, unknown> = {};
        if ('advertiser_name' in body) patch.advertiser_name = String(body.advertiser_name ?? '').trim().slice(0, 100) || null;
        if ('page_id' in body) {
          const page = (await senders(conn)).find((p) => p.id === String(body.page_id));
          if (!page) throw new HttpError(404, `That ${network === 'tiktok' ? 'TikTok account' : 'Facebook Page'} is not reachable with the connected login.`);
          Object.assign(patch, { page_id: page.id, page_name: page.name });
        }
        if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to change.');
        return save(conn, patch);
      }

      case 'search_places': {
        const conn = await active();
        const q = String(body.query ?? '').trim().slice(0, 80);
        if (q.length < 2) throw new HttpError(400, 'Type at least two letters.');
        const country = /^[A-Za-z]{2}$/.test(String(body.country_code ?? '')) ? String(body.country_code).toUpperCase() : undefined;
        const search = (geoType?: string) => zernioV2('GET', `/ad-accounts/${encodeURIComponent(conn.ad_account_id!)}/targeting/search`, {
          query: { q, dimension: 'geo', geoType, countryCode: country, limit: network === 'meta' ? 10 : 30 },
        }).then((res) => (res.results ?? []) as any[]);
        const found = network === 'meta'
          ? (await Promise.all((['city', 'region'] as const).map(async (type) => (await search(type)).map((x) => ({ ...x, type }))))).flat()
          : (await search()).flatMap((x) => {
            const type = String(x.type ?? '').toLowerCase();
            return type === 'city' ? [{ ...x, type }] : ['region', 'province', 'state'].includes(type) ? [{ ...x, type: 'region' }] : [];
          });
        return json({ places: found.map((x) => ({
          key: String(x.id), name: [x.name, ...(Array.isArray(x.path) ? x.path : [])].filter(Boolean).join(', '), type: x.type, country_code: x.countryCode ?? country ?? null,
        })) });
      }

      case 'launch_options': {
        const conn = await active();
        const goal = String(body.goal ?? '');
        if (goal === 'lead_generation' && network === 'meta') {
          const forms = await zernioV2All(`/accounts/${encodeURIComponent(conn.zernio_account_id)}/lead-forms`, { pageId: conn.page_id ?? undefined });
          return json({ options: forms.map((f) => ({ id: String(f.id), name: String(f.name ?? f.id) })) });
        }
        if (goal === 'conversions' || goal === 'lead_generation') {
          const tags = await zernioV2All('/tracking/tags', { adAccountId: conn.ad_account_id! });
          return json({ options: tags.filter((t) => t.kind === 'pixel').map((t) => ({ id: String(t.id), name: `${t.name ?? t.id}${t.lastFiredAt ? '' : ' (nothing recorded yet)'}` })) });
        }
        return json({ options: [] });
      }

      case 'plan_ads':
        return json({ ads: await listPlanAds(db, workspaceId) });

      case 'launch': {
        const conn = await active();
        await requireAdsLimit(db, workspaceId, conn.currency_code);
        return json(await launchPlanAd(ctxOf(conn), body));
      }

      case 'boostable_posts':
        return json({ posts: await listBoostablePosts(db, workspaceId, network) });

      case 'boost': {
        const conn = await active();
        await requireAdsLimit(db, workspaceId, conn.currency_code);
        return json(await launchBoost(ctxOf(conn), body));
      }

      case 'results':
        return json(await adsResults(db, workspaceId, body.days));

      case 'ad_library':
        return json(await searchAdLibrary(body));

      case 'report': {
        const conn = await active();
        const days = Math.min(Math.max(Math.round(Number(body.days) || 30), 1), 365);
        const path = `/ad-accounts/${encodeURIComponent(conn.ad_account_id!)}`;
        const [stored, { campaigns: live, adSets }] = await Promise.all([
          zernioV2All(`${path}/campaigns`, { fromDate: day(days), toDate: day(1), limit: 100, sort: 'spend-desc' }),
          readLive(network, conn.ad_account_id!),
        ]);
        const figures = new Map(stored.map((c) => [String(c.platformCampaignId), c]));
        const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
        const rows = live.map((c) => {
          const f = figures.get(String(c.platformCampaignId));
          const parts = adSets.filter((x) => String(x.platformCampaignId) === String(c.platformCampaignId));
          let daily: number | null = null;
          try { daily = campaignDailyBudget(c, adSets); } catch { /* shown as unknown */ }
          return {
            campaign_id: String(c.platformCampaignId), name: String(c.campaignName ?? c.platformCampaignId),
            status: isOn(c) ? 'ACTIVE' : switchOf(c) || 'PAUSED', review: f?.reviewStatus ?? null,
            daily_budget: daily || null, budget_editable: Number(c.dailyBudget) > 0 || (parts.length === 1 && Number(parts[0].dailyBudget) > 0),
            cost: num(f?.metrics?.spend), impressions: num(f?.metrics?.impressions), clicks: num(f?.metrics?.clicks), enquiries: enquiriesOf(network, f?.metrics),
          };
        }).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
        return json({ days, currency_code: conn.currency_code, account_name: conn.account_name, rows });
      }

      case 'set_campaign_status': {
        const conn = await active();
        const campaignId = ref(body.campaign_id, 'campaign_id');
        const status = String(body.status ?? '').toUpperCase();
        if (status !== 'ACTIVE' && status !== 'PAUSED') throw new HttpError(400, 'status must be ACTIVE or PAUSED.');
        let name = String(campaignId);
        let daily: number | null = null;
        if (status === 'ACTIVE') {
          const now = await campaignNow(conn, campaignId);
          ({ name, daily } = now);
          if (!daily) throw new HttpError(409, `"${name}" has no budget that could be read, so it was not started. Check it in ${manager}.`);
          await requireRoom(db, workspaceId, { network, campaignId, amount: daily, currency: conn.currency_code, what: `Starting "${name}"` });
        } else if (typeof body.name === 'string' && body.name.trim()) {
          name = body.name.trim().slice(0, 200);
        }
        const res = await change(ctxOf(conn), {
          operation: 'set_campaign_status', target: campaignId, request: { status },
          summary: `${status === 'ACTIVE' ? 'Started' : 'Paused'} campaign "${name}"`,
          run: () => zernioV2('PATCH', `/campaigns/${campaignId}`, { query: { accountId: conn.zernio_account_id }, body: { status: status.toLowerCase() } }),
        });
        return json({ ok: true, campaign_id: campaignId, name, status, daily_budget: daily, network_status: res?.platformStatus ?? null });
      }

      case 'set_campaign_budget': {
        const conn = await active();
        const campaignId = ref(body.campaign_id, 'campaign_id');
        const amount = Number(body.daily_budget);
        if (!(amount > 0)) throw new HttpError(400, 'daily_budget must be above zero.');
        const now = await campaignNow(conn, campaignId);
        if (now.ownDaily === null) throw new HttpError(409, `This campaign shares its budget between several parts, or has one for its whole life. Change it in ${manager}.`);
        if (now.active && amount > now.ownDaily) {
          await requireRoom(db, workspaceId, { network, campaignId, amount, currency: conn.currency_code, what: 'That budget' });
        } else if (amount > await requireAdsLimit(db, workspaceId, conn.currency_code)) {
          throw new HttpError(409, 'That budget alone is above the workspace limit.');
        }
        await change(ctxOf(conn), {
          operation: 'set_campaign_budget', target: campaignId, request: { from: now.ownDaily, to: amount },
          summary: `Daily budget of "${now.name}" ${now.ownDaily} → ${amount} ${conn.currency_code ?? ''}`,
          run: () => zernioV2('PATCH', now.budgetPath, { query: { accountId: conn.zernio_account_id }, body: { budget: { amount, type: 'daily' } } }),
        });
        return json({ ok: true, campaign_id: campaignId, name: now.name, previous: now.ownDaily, daily_budget: amount });
      }

      default:
        throw new HttpError(400, `Unknown action: ${action}`);
    }
  } catch (e) {
    if (e instanceof ZernioV2Error) {
      if (e.code === 'ads_addon_required') throw new HttpError(409, 'Ads are not switched on for the platform\'s Zernio plan yet. Contact support.', e);
      throw new HttpError(e.status >= 500 || e.status === 401 ? 502 : e.status === 429 ? 429 : 400, `${app} ads: ${e.message}`, e);
    }
    throw e;
  }
}));
