/** Sends one Creative Studio plan ad, or one published post, to an ad network: always paused, and never twice. */
import { HttpError } from '../_shared/api-logger.ts';
import { AD_BUTTONS, AD_SPECIAL_CATEGORIES, adDraftProblems, cleanAdDrafts, type AdDraft } from '../_shared/creative-studio/adDraft.generated.ts';
import { requireAdsLimit, type SocialNetwork } from '../_shared/ads/limit.ts';
import { adProblems, BOOST_GOALS, boostProblems, buildAd, buildBoost, isOn, type AdPlace } from '../_shared/ads/socialAd.ts';
import { sentence, zernioV2 } from '../_shared/zernio-v2.ts';
import { logChange, NETWORK, refused, type Ctx } from './shared.ts';

const KEY_LIFE_MS = 23 * 3_600_000;
const ASSETS = 'group_key, kind, channel, status, output_url, output_text, layout, cover_url, position';
const LAUNCH = 'id, ad_account_id, plan_id, ad_group, social_post_id, status, request, idempotency_key, attempted_at, job_id, platform_campaign_id, last_error';

interface PlanAsset {
  group_key: string; kind: string; channel: string; status: string; output_url: string | null; output_text: string | null;
  layout: Record<string, any> | null; cover_url: string | null; position: number;
}

function material(assets: PlanAsset[], group: string) {
  const items = assets.filter((a) => a.group_key === group).sort((a, b) => a.position - b.position);
  const done = (...kinds: string[]) => items.find((a) => kinds.includes(a.kind) && a.status === 'done' && a.output_url && !a.layout?.shape_of);
  const video = done('video');
  const image = done('creative') ?? done('image');
  const caption = items.find((a) => a.kind === 'caption' && a.status === 'done')?.output_text ?? '';
  const waiting = items.some((a) => a.status === 'running' || a.status === 'rendering');
  return {
    caption: caption.trim(), waiting,
    video: video ? { url: video.output_url!, ...(video.cover_url ? { thumbnailUrl: video.cover_url } : {}) } : null,
    imageUrl: video ? null : image?.output_url ?? null,
  };
}

export async function listPlanAds(db: any, workspaceId: string) {
  const { data: plans, error } = await db.from('creative_plans').select('id, title, status, brief, created_at')
    .eq('workspace_id', workspaceId).neq('status', 'cancelled').not('brief->ads', 'is', null).order('created_at', { ascending: false }).limit(50);
  if (error) throw new HttpError(500, `Could not read the plans: ${error.message}`);
  const withAds = (plans ?? []).filter((p: any) => cleanAdDrafts(p.brief?.ads).length);
  if (!withAds.length) return [];
  const ids = withAds.map((p: any) => p.id);
  const [assets, launches] = await Promise.all([
    db.from('creative_assets').select(`plan_id, ${ASSETS}`).in('plan_id', ids),
    db.from('social_ads_launches').select('plan_id, ad_group, network, status, platform_campaign_id, last_error').in('plan_id', ids),
  ]);
  if (assets.error || launches.error) throw new HttpError(500, `Could not read the ads: ${(assets.error ?? launches.error).message}`);
  return withAds.flatMap((p: any) => cleanAdDrafts(p.brief?.ads).map((ad) => {
    const m = material((assets.data ?? []).filter((a: any) => a.plan_id === p.id), ad.group);
    const l = (launches.data ?? []).find((x: any) => x.plan_id === p.id && x.ad_group === ad.group && x.network === ad.network);
    return {
      plan_id: p.id, plan_title: p.title, group: ad.group, ad, caption: m.caption || null, image_url: m.imageUrl, video_url: m.video?.url ?? null,
      ready: !!m.caption && !!(m.video || (ad.network === 'meta' && m.imageUrl)), status: l?.status ?? 'draft', campaign_id: l?.platform_campaign_id ?? null, last_error: l?.last_error ?? null,
    };
  }));
}

const cleanPlaces = (v: unknown): AdPlace[] => (Array.isArray(v) ? v : []).slice(0, 50).flatMap((p: any): AdPlace[] => {
  const key = String(p?.key ?? '').trim();
  if (!/^[A-Za-z0-9:_-]{1,40}$/.test(key) || (p.type !== 'city' && p.type !== 'region')) return [];
  return [{ key, type: p.type, name: String(p.name ?? key).slice(0, 200), country_code: /^[A-Za-z]{2}$/.test(String(p.country_code ?? '')) ? String(p.country_code).toUpperCase() : null }];
});
const optionalId = (v: unknown): string | null => (/^[A-Za-z0-9_-]{1,80}$/.test(String(v ?? '')) ? String(v) : null);

export async function launchPlanAd(ctx: Ctx, input: Record<string, unknown>) {
  const { db, conn } = ctx;
  const planId = String(input.plan_id ?? '');
  const group = String(input.group ?? '');
  const { data: plan, error } = await db.from('creative_plans').select('id, title, status, brief, compliance')
    .eq('id', planId).eq('workspace_id', conn.workspace_id).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the plan: ${error.message}`);
  const ad = plan && (cleanAdDrafts(plan.brief?.ads) as AdDraft[]).find((a) => a.group === group && a.network === conn.network);
  if (!plan || !ad) throw new HttpError(404, 'Ad not found');
  if (plan.status === 'cancelled') throw new HttpError(409, 'This plan was cancelled.');
  if (plan.compliance?.verdict === 'blocked') throw new HttpError(409, 'The ad-rules review blocked this plan. Correct it first.');

  const [{ data: assets, error: aErr }, { data: prior, error: lErr }] = await Promise.all([
    db.from('creative_assets').select(ASSETS).eq('plan_id', plan.id),
    db.from('social_ads_launches').select(LAUNCH).eq('plan_id', plan.id).eq('ad_group', group).eq('network', conn.network).maybeSingle(),
  ]);
  if (aErr || lErr) throw new HttpError(500, `Could not read the ad: ${(aErr ?? lErr).message}`);
  if (prior?.status === 'created') throw new HttpError(409, 'This ad is already in your ad account.');

  const check = input.validate_only === true;
  if (!check && prior?.status === 'creating') return finish(ctx, prior);
  if (!check && prior?.status === 'unknown' && input.checked !== true) {
    throw new HttpError(409, unchecked(conn.network));
  }

  const found = material(assets ?? [], group);
  const dailyBudget = Number(input.daily_budget ?? ad.daily_budget ?? 0);
  const places = cleanPlaces(input.places);
  const spec = {
    ad: input.whole_country === true ? { ...ad, area: undefined } : ad, name: `${plan.title} · ${group}`.slice(0, 200), caption: found.caption,
    imageUrl: found.imageUrl, video: found.video, dailyBudget, places, pageId: conn.page_id, advertiserName: conn.advertiser_name,
    leadFormId: optionalId(input.lead_form_id), pixelId: optionalId(input.pixel_id),
  };
  const problems = [
    ...adDraftProblems([ad], (assets ?? []).map((a: PlanAsset) => ({ group: a.group_key, kind: a.kind, channel: a.channel }))),
    ...adProblems(spec, conn.min_daily_budget),
    ...(found.waiting ? ['Part of this ad is still being made.'] : []),
  ];
  const limit = await requireAdsLimit(db, conn.workspace_id, conn.currency_code);
  if (dailyBudget > limit) problems.push(`The daily budget is above the workspace limit of ${limit} ${conn.currency_code}.`);
  if (problems.length) return { ok: false, launched: false, problems };

  const request = buildAd(spec);
  if (check) return validate(ctx, 'ads', request);
  return finish(ctx, await claim(ctx, prior, request, { plan_id: plan.id, ad_group: group }));
}

const unchecked = (network: SocialNetwork) =>
  `The last attempt may have created something. Look in ${NETWORK[network].manager} first, then try again and confirm that you checked.`;

async function validate({ conn }: Ctx, kind: 'ads' | 'boosts', request: Record<string, unknown>) {
  try {
    await zernioV2('POST', `/ad-accounts/${encodeURIComponent(conn.ad_account_id!)}/${kind}/validations`, { body: request });
    return { ok: true, launched: false, validated: true, problems: [] as string[] };
  } catch (e) {
    if (refused(e)) return { ok: false, launched: false, validated: false, problems: [e.message] };
    throw new HttpError(502, `${NETWORK[conn.network].app} did not answer the check: ${(e as Error).message}`);
  }
}

/** Takes the one row for this ad before anything is sent, so two people cannot send it together. */
async function claim({ db, conn, userId }: Ctx, prior: any, request: Record<string, unknown>, subject: Record<string, unknown>) {
  const row = {
    connection_id: conn.id, ad_account_id: conn.ad_account_id, name: request.name, status: 'creating', request, job_id: null, last_error: null,
    idempotency_key: crypto.randomUUID(), attempted_at: new Date().toISOString(), created_by: userId,
  };
  const write = prior
    ? db.from('social_ads_launches').update(row).eq('id', prior.id).eq('status', prior.status).eq('idempotency_key', prior.idempotency_key)
    : db.from('social_ads_launches').insert({ ...row, ...subject, workspace_id: conn.workspace_id, network: conn.network });
  const { data: claimed, error } = await write.select(LAUNCH);
  if (error && error.code !== '23505') throw new HttpError(500, `Could not claim the ad: ${error.message}`);
  if (!claimed?.length) throw new HttpError(409, 'Someone else is sending this ad right now.');
  return claimed[0];
}

const POST_PLATFORMS: Record<SocialNetwork, string[]> = { meta: ['facebook', 'instagram'], tiktok: ['tiktok'] };
const networkOf = (platform: string): SocialNetwork => (platform === 'tiktok' ? 'tiktok' : 'meta');

export async function listBoostablePosts(db: any, workspaceId: string, network: SocialNetwork) {
  const { data: posts, error } = await db.from('social_posts').select('id, platform, caption, image_urls, video_cover_url, published_at, property_id')
    .eq('workspace_id', workspaceId).eq('status', 'published').not('zernio_post_id', 'is', null).in('platform', POST_PLATFORMS[network])
    .order('published_at', { ascending: false }).limit(50);
  if (error) throw new HttpError(500, `Could not read the posts: ${error.message}`);
  if (!posts?.length) return [];
  const { data: launches, error: lErr } = await db.from('social_ads_launches').select('social_post_id, status, platform_campaign_id, last_error')
    .eq('network', network).in('social_post_id', posts.map((p: any) => p.id)).order('attempted_at', { ascending: false });
  if (lErr) throw new HttpError(500, `Could not read the boosts: ${lErr.message}`);
  return posts.map((p: any) => {
    const l = (launches ?? []).find((x: any) => x.social_post_id === p.id);
    return {
      post_id: p.id, platform: p.platform, caption: p.caption ?? null, image_url: p.video_cover_url ?? p.image_urls?.[0] ?? null, published_at: p.published_at,
      housing: !!p.property_id, status: l?.status ?? 'draft', campaign_id: l?.platform_campaign_id ?? null, last_error: l?.last_error ?? null,
    };
  });
}

export async function launchBoost(ctx: Ctx, input: Record<string, unknown>) {
  const { db, conn } = ctx;
  const { data: post, error } = await db.from('social_posts').select('id, platform, caption, status, zernio_post_id, property_id')
    .eq('id', String(input.post_id ?? '')).eq('workspace_id', conn.workspace_id).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the post: ${error.message}`);
  if (!post || networkOf(post.platform) !== conn.network || !POST_PLATFORMS[conn.network].includes(post.platform)) throw new HttpError(404, 'Post not found');
  if (post.status !== 'published' || !post.zernio_post_id) throw new HttpError(409, 'Only a post that is already published can be boosted.');
  const { data: open, error: oErr } = await db.from('social_ads_launches').select(LAUNCH)
    .eq('social_post_id', post.id).eq('network', conn.network).in('status', ['creating', 'unknown']).maybeSingle();
  if (oErr) throw new HttpError(500, `Could not read the boost: ${oErr.message}`);
  const check = input.validate_only === true;
  if (!check && open?.status === 'creating') return finish(ctx, open);
  if (!check && open && input.checked !== true) throw new HttpError(409, unchecked(conn.network));

  const words = String(post.caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const spec = {
    network: conn.network, zernioPostId: String(post.zernio_post_id), name: `Boost · ${words || post.platform}`,
    goal: BOOST_GOALS.find((g) => g === input.goal) ?? 'engagement', dailyBudget: Number(input.daily_budget ?? 0),
    countries: (Array.isArray(input.countries) ? input.countries : []).map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 25),
    places: cleanPlaces(input.places), landingUrl: String(input.landing_url ?? '').trim().slice(0, 1000) || null,
    button: AD_BUTTONS.find((b) => b === input.button) ?? null, advertiserName: conn.advertiser_name,
    specialCategory: post.property_id ? 'HOUSING' as const : AD_SPECIAL_CATEGORIES.find((c) => c === input.special_category) ?? null,
  };
  const problems = boostProblems(spec, conn.min_daily_budget);
  const limit = await requireAdsLimit(db, conn.workspace_id, conn.currency_code);
  if (spec.dailyBudget > limit) problems.push(`The daily budget is above the workspace limit of ${limit} ${conn.currency_code}.`);
  if (problems.length) return { ok: false, launched: false, problems };
  const request = buildBoost(spec);
  if (check) return validate(ctx, 'boosts', request);
  return finish(ctx, await claim(ctx, open, request, { social_post_id: post.id }));
}

async function finish(ctx: Ctx, launch: any) {
  const { db, conn } = ctx;
  const { app, manager } = NETWORK[conn.network];
  const settle = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('social_ads_launches').update(patch).eq('id', launch.id);
    if (error) console.error('[social-ads-api] launch not saved', launch.id, error.message);
  };
  const base = {
    operation: launch.social_post_id ? 'boost_post' : 'launch_ad',
    request: launch.social_post_id ? { post_id: launch.social_post_id } : { plan_id: launch.plan_id, group: launch.ad_group },
    summary: `Created "${launch.request?.name}" paused, ${launch.request?.budgetAmount} ${conn.currency_code ?? ''} per day`,
  };
  const lost = async (why: string) => {
    await settle({ status: 'unknown', last_error: why });
    await logChange(ctx, { ...base, status: 'unknown', error: why });
    throw new HttpError(502, `${why} Look in ${manager} before trying again.`);
  };
  const fail = async (why: string) => {
    await settle({ status: 'failed', last_error: why.slice(0, 2000) });
    await logChange(ctx, { ...base, status: 'failed', error: why.slice(0, 2000) });
    return { ok: false, launched: false, problems: [why] };
  };

  let jobId: string | null = launch.job_id;
  if (!jobId) {
    if (Date.now() - new Date(launch.attempted_at).getTime() > KEY_LIFE_MS) return lost('The first attempt was never answered.');
    try {
      const res = await zernioV2('POST', `/ad-accounts/${encodeURIComponent(launch.ad_account_id)}/${launch.social_post_id ? 'boosts' : 'ads'}`, { body: launch.request, idempotencyKey: launch.idempotency_key });
      jobId = String(res.id ?? '') || null;
    } catch (e) {
      if (refused(e)) return fail(e.message);
      throw new HttpError(502, `${app} did not answer. Press Create again: it continues the same attempt and cannot make a second ad.`);
    }
    if (!jobId) return lost(`${app} accepted the ad but gave no way to follow it.`);
    await settle({ job_id: jobId });
  }

  for (let i = 0; i < 20; i++) {
    const job = await zernioV2('GET', `/jobs/${encodeURIComponent(jobId)}`).catch((e) => {
      if (refused(e) && e.status === 404) return null;
      throw e;
    });
    if (!job) return lost('The record of the last attempt has expired.');
    if (job.status === 'failed') {
      const errors = (job.errors ?? []) as any[];
      const why = errors.map(sentence).filter(Boolean).join(' ') || `${app} refused the ad.`;
      return errors.some((x) => x?.details?.unconfirmedWrite) ? lost(why) : fail(why);
    }
    if (job.status === 'succeeded') {
      const r = job.result ?? {};
      const campaignId = String(r.platformCampaignId ?? r.ads?.[0]?.platformCampaignId ?? '') || null;
      // Only Meta promises that a missing status means paused.
      const reported = r.platformCampaignStatus ?? r.ads?.[0]?.platformCampaignStatus ?? (conn.network === 'meta' ? 'PAUSED' : '');
      const running = isOn({ configuredStatus: reported });
      if (running && !campaignId) return lost(`The ad was created but ${app} did not say which campaign it is, so it could not be checked as paused.`);
      if (running) {
        await zernioV2('PATCH', `/campaigns/${campaignId}`, { query: { accountId: conn.zernio_account_id }, body: { status: 'paused' } })
          .catch(() => lost(`The ad was created but ${app} did not report it as paused, and pausing it was not confirmed.`));
      }
      await settle({ status: 'created', platform_campaign_id: campaignId, last_error: null });
      await logChange(ctx, { ...base, target: campaignId, status: 'applied' });
      return { ok: true, launched: true, campaign_id: campaignId, campaign_status: 'PAUSED', problems: [] };
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return { ok: true, launched: false, pending: true, problems: [] };
}
