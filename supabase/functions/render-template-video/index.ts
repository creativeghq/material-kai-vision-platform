/** Creative Studio: turns a `video` asset that names a template into an MP4 on the render service, and collects it. */

// deno-lint-ignore-file no-explicit-any

import { countOf } from '../_shared/countOf.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, authFailureStatus, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { debitExternalServiceCredits } from '../_shared/credit-utils.ts';
import { refundCredits } from '../_shared/credit-reserve.ts';
import { resolveSecrets } from '../_shared/secrets.ts';
import { runInBackground } from '../_shared/background.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { reviewPlan } from '../_shared/creative-studio/compliance.ts';
import { CREATIVE_FORMAT_PIXELS, type CreativeAspectRatio } from '../_shared/creative-studio/creativeVocabulary.generated.ts';
import { videoPageHtml } from '../_shared/creative-studio/video-page.ts';
import { cleanVideoModel, type VideoModel } from '../_shared/creative-studio/videoModel.generated.ts';
import {
  VIDEO_FPS, VIDEO_SAFE_AREA, VIDEO_STYLE_PARAMS, VIDEO_TEMPO_RATES, cleanVideoCopy, cleanVideoSettings, missingVideoCopy,
  VIDEO_MUSIC_GAIN, VIDEO_MUSIC_NONE, isVideoClip, paceVideoScene, propertyPhotoId, videoColors, videoDetailsProblem, videoDuration, videoLengthProblem, videoNeedsModel, VIDEO_TEMPLATE_SERVICE, type VideoCopy, type VideoScene, type VideoSettings,
} from '../_shared/creative-studio/videoScene.generated.ts';

const MODULE_SLUG = 'creative-studio';
const CAPABILITY = 'marketing.seo';
const BUCKET = 'generation-images';
const OPERATION = 'creative_template_video';
const RUNNABLE_PLAN_STATUSES = ['approved', 'running', 'partially_failed', 'completed'];
const GIVE_UP_MS = 15 * 60_000;

interface Body { asset_id?: string; action?: 'start' | 'status'; copy?: unknown; settings?: unknown }

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => jsonResponse({ success: false, error, ...extra }, status);
const ASSET = 'id, plan_id, workspace_id, group_key, position, kind, channel, prompt, aspect_ratio, status, layout, reference_image_urls, social_post_id, output_url, render_ref, job_id, credits_used, started_at';

async function renderer(db: DbClient): Promise<{ url: string; headers: Record<string, string> } | null> {
  const s = await resolveSecrets(db as any, ['VIDEO_RENDER_URL', 'VIDEO_RENDER_KEY']);
  const url = s.VIDEO_RENDER_URL.value?.replace(/\/$/, '');
  const key = s.VIDEO_RENDER_KEY.value;
  return url && key ? { url, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } } : null;
}

function ownPublic(url: string): boolean {
  try {
    const base = new URL(Deno.env.get('SUPABASE_URL') ?? '');
    const u = new URL(url);
    return u.protocol === 'https:' && u.host === base.host && u.pathname.startsWith('/storage/v1/object/public/');
  } catch { return false; }
}

async function signPropertyPhotos(db: DbClient, workspaceId: string, photos: string[]): Promise<string[] | null> {
  const ids = photos.map(propertyPhotoId).filter((id): id is string => Boolean(id));
  if (!ids.length) return photos;
  const { data: rows, error } = await db.from('property_photos').select('id, storage_bucket, storage_path').in('id', ids).eq('workspace_id', workspaceId);
  if (error) throw new Error(`the listing photos could not be read: ${error.message}`);
  const signed = new Map<string, string>();
  for (const row of rows ?? []) {
    const { data } = await db.storage.from(row.storage_bucket || 'property-media').createSignedUrl(row.storage_path, 3600);
    if (data?.signedUrl) signed.set(row.id, data.signedUrl);
  }
  const out = photos.map((p) => { const id = propertyPhotoId(p); return id ? signed.get(id) ?? null : p; });
  return out.every((p): p is string => Boolean(p)) ? out : null;
}

async function attachToPost(db: DbClient, asset: any, url: string, credits: number, userId: string): Promise<string | null> {
  let postId: string | null = asset.social_post_id;
  if (!postId) {
    const { data } = await db.from('creative_assets').select('social_post_id')
      .eq('plan_id', asset.plan_id).eq('group_key', asset.group_key).not('social_post_id', 'is', null).limit(1).maybeSingle();
    postId = data?.social_post_id ?? null;
  }
  if (postId) {
    const { data: post } = await db.from('social_posts').select('credits_used, credits_breakdown')
      .eq('id', postId).eq('workspace_id', asset.workspace_id).maybeSingle();
    if (post) {
      const spent = (post.credits_breakdown ?? {}) as Record<string, unknown>;
      const { error } = await db.from('social_posts').update({
        video_url: url, credits_used: Number(post.credits_used ?? 0) + credits,
        credits_breakdown: { ...spent, video: Number(spent.video ?? 0) + credits },
      }).eq('id', postId);
      if (error) throw new Error(`the draft post was not updated: ${error.message}`);
      return postId;
    }
  }
  const { data, error } = await db.from('social_posts').insert({
    workspace_id: asset.workspace_id, user_id: userId, platform: asset.channel, post_type: 'video', video_url: url,
    status: 'draft', credits_used: credits, credits_breakdown: { video: credits }, generation_model: 'template', metadata: { creative_asset_id: asset.id },
  }).select('id').single();
  if (error) throw new Error(`its draft post was not created: ${error.message}`);
  return data.id;
}

/** The first caller to clear `render_ref` settles the render, so a refund or a post update happens once. */
async function settle(db: DbClient, asset: any, patch: Record<string, unknown>): Promise<boolean> {
  let q = db.from('creative_assets').update({ ...patch, render_ref: null, finished_at: new Date().toISOString() })
    .eq('id', asset.id).eq('status', 'rendering');
  q = asset.render_ref ? q.eq('render_ref', asset.render_ref) : q.is('render_ref', null);
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}

async function giveUp(db: DbClient, asset: any, userId: string, reason: string): Promise<Response> {
  const credits = Number(asset.credits_used ?? 0);
  const kept = Boolean(asset.output_url);
  // The clip is kept for the next try, so only the render is refunded.
  const clip = Math.min(credits, Number(asset.layout?.clip_credits ?? 0));
  const won = await settle(db, asset, { status: kept ? 'done' : 'failed', error: kept ? null : reason, credits_used: clip });
  if (won && credits > clip) await refundCredits(db, userId, asset.workspace_id, credits - clip, OPERATION, { plan_id: asset.plan_id, asset_id: asset.id });
  return jsonResponse({ success: true, status: 'failed', error: reason, video_url: asset.output_url ?? null, refunded: won ? credits - clip : 0 });
}

async function collect(db: DbClient, asset: any, userId: string): Promise<Response> {
  if (asset.status !== 'rendering') {
    return jsonResponse({ success: true, status: asset.status, video_url: asset.output_url, post_id: asset.social_post_id });
  }
  const late = Date.now() - new Date(asset.started_at ?? 0).getTime() > GIVE_UP_MS;
  if (asset.job_id && !asset.render_ref) return collectClip(db, asset, userId);
  if (!asset.render_ref) return late ? giveUp(db, asset, userId, 'The render never started.') : jsonResponse({ success: true, status: 'rendering' });
  const r = await renderer(db);
  if (!r) return fail('The video renderer is not configured.', 503);
  const res = await fetch(`${r.url}/render/${encodeURIComponent(asset.render_ref)}`, { headers: r.headers, signal: AbortSignal.timeout(60_000) });
  if (res.status === 202) {
    await res.body?.cancel();
    return late ? giveUp(db, asset, userId, 'The render took too long and was stopped.') : jsonResponse({ success: true, status: 'rendering' });
  }
  if (res.status === 422) {
    const detail = await res.json().catch(() => ({}));
    return giveUp(db, asset, userId, String(detail?.detail ?? 'The video could not be rendered.').slice(0, 400));
  }
  if (!res.ok) {
    await res.body?.cancel();
    return late ? giveUp(db, asset, userId, `The renderer stopped answering (${res.status}).`) : jsonResponse({ success: true, status: 'rendering' });
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const path = `creative-studio/${asset.workspace_id}/${asset.id}/${String(asset.render_ref).replace(/[^\w-]/g, '')}.mp4`;
  const { error: upErr } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'video/mp4', upsert: false });
  if (upErr && !/exists|duplicate/i.test(upErr.message)) return fail(`The video could not be stored yet: ${upErr.message}`, 500);
  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  if (!(await settle(db, asset, { status: 'done', output_url: url, error: null }))) {
    return jsonResponse({ success: true, status: 'done', video_url: url, post_id: asset.social_post_id });
  }
  try {
    const postId = await attachToPost(db, asset, url, Number(asset.credits_used ?? 0), userId);
    const { error: linkErr } = await db.from('creative_assets').update({ social_post_id: postId }).eq('id', asset.id);
    if (linkErr) throw new Error(`the post could not be linked: ${linkErr.message}`);
    return jsonResponse({ success: true, status: 'done', video_url: url, post_id: postId, credits_used: Number(asset.credits_used ?? 0) });
  } catch (e) {
    const error = `The video is ready but ${(e as Error).message}`;
    const { error: noteErr } = await db.from('creative_assets').update({ error }).eq('id', asset.id);
    if (noteErr) return fail(`${error}, and that could not be recorded: ${noteErr.message}`, 500);
    return jsonResponse({ success: true, status: 'done', video_url: url, post_id: null, attach_error: error });
  }
}

interface Ready { template: any; copy: VideoCopy; settings: VideoSettings; photos: string[]; model: VideoModel | null; spec: any; seconds: number; compliance: unknown }

async function makeClip(db: DbClient, asset: any, ready: Ready, still: string, jwt: string, userId: string): Promise<void> {
  const asked = new Date().toISOString();
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/generate-social-video`, {
    method: 'POST',
    headers: { Authorization: jwt, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_image_url: still, workspace_id: asset.workspace_id, model: asset.layout.footage, aspect_ratio: asset.aspect_ratio ?? '9:16',
      duration_seconds: Math.min(10, Math.max(5, Math.ceil(ready.seconds))),
      prompt: `${asset.prompt} Keep the room and the product exactly as in the photo. No text, logos or captions.`,
    }),
  }).catch(() => null);
  let data = await res?.json().catch(() => null);
  if (!res || res.status >= 500) {
    // The connection can drop while the generator finishes; its job row is the paid clip.
    const { data: job } = await db.from('generation_videos').select('id, credits_used, video_url').eq('user_id', userId)
      .eq('workspace_id', asset.workspace_id).eq('source_image_url', still).gte('created_at', asked).neq('status', 'failed').limit(1).maybeSingle();
    if (job) data = { success: true, job_id: job.id, credits_used: job.credits_used, video_url: job.video_url };
  }
  if (!data?.success) {
    await giveUp(db, asset, userId, `The moving background could not be made: ${String(data?.error ?? res?.status ?? 'no answer').slice(0, 250)}`);
    return;
  }
  const { data: linked, error } = await db.from('creative_assets').update({ job_id: data.job_id, credits_used: Number(data.credits_used ?? 0) })
    .eq('id', asset.id).eq('status', 'rendering').is('render_ref', null).select('id');
  if (error || !linked?.length) throw new Error(`the clip ${data.job_id} was made but its video is no longer waiting: ${error?.message ?? 'changed'}`);
  if (data.video_url) await collectClip(db, { ...asset, job_id: data.job_id, credits_used: Number(data.credits_used ?? 0) }, userId);
}

async function collectClip(db: DbClient, asset: any, userId: string): Promise<Response> {
  const { data: job } = await db.from('generation_videos').select('status, video_url, credits_used, error_message')
    .eq('id', asset.job_id).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (!job || job.status === 'failed') {
    return giveUp(db, { ...asset, credits_used: 0 }, userId, `The moving background failed: ${String(job?.error_message ?? 'its job is gone').slice(0, 250)}`);
  }
  if (job.status !== 'completed' || !job.video_url) return jsonResponse({ success: true, status: 'rendering', stage: 'footage' });
  const layout = { ...asset.layout, clip_url: job.video_url, clip_credits: Number(job.credits_used ?? 0) };
  // Two polls can see the finished clip; the one that clears job_id starts the render.
  const { data: won, error } = await db.from('creative_assets')
    .update({ job_id: null, layout, credits_used: layout.clip_credits, started_at: new Date().toISOString() })
    .eq('id', asset.id).eq('job_id', asset.job_id).eq('status', 'rendering').select('id');
  if (error) return fail(error.message, 500);
  if (!won?.length) return jsonResponse({ success: true, status: 'rendering' });
  const next = { ...asset, job_id: null, layout, credits_used: layout.clip_credits };
  const ready = await prepare(db, next, {}, userId);
  if (ready instanceof Response) {
    const { error: why } = await ready.json();
    return giveUp(db, next, userId, String(why));
  }
  return renderStage(db, next, ready, userId);
}

async function prepare(db: DbClient, asset: any, body: Partial<Body>, userId: string): Promise<Ready | Response> {
  const stored = asset.layout as Record<string, unknown>;
  const { data: template } = await db.from('creative_video_templates')
    .select('slug, scene, required, photos_min, photos_max, default_style, default_music').eq('slug', String(stored.template)).eq('is_active', true).maybeSingle();
  if (!template) return fail(`There is no video template called "${String(stored.template)}".`, 400);
  const storedCopy = cleanVideoCopy(stored);
  const copy = body.copy === undefined ? storedCopy : cleanVideoCopy(body.copy);
  const settings = cleanVideoSettings(body.settings ?? stored, template.default_style, template.default_music);
  if (settings.music !== VIDEO_MUSIC_NONE) {
    const { data: track } = await db.from('creative_video_music').select('slug').eq('slug', settings.music).eq('is_active', true).maybeSingle();
    if (!track) return fail(`There is no music track called "${settings.music}".`, 400);
  }
  const missing = missingVideoCopy(template.required, copy);
  if (missing.length) return fail(`This template needs: ${missing.join(', ')}.`, 400);

  const { data: siblings } = await db.from('creative_assets').select('kind, status, output_url')
    .eq('plan_id', asset.plan_id).eq('group_key', asset.group_key).eq('kind', 'image').eq('status', 'done');
  const photos = [...new Set([...(siblings ?? []).map((s: any) => s.output_url), ...(asset.reference_image_urls ?? [])].filter(Boolean))] as string[];
  const clip = typeof stored.clip_url === 'string' ? stored.clip_url : null;
  if (clip) photos.splice(Math.max(0, photos.findIndex((p) => !isVideoClip(p))), 1, clip);
  if (photos.some((p) => !propertyPhotoId(p) && !ownPublic(p))) return fail('Every photo must be an image stored on this platform.', 400);
  const model = videoNeedsModel(template.scene as unknown as VideoScene) ? cleanVideoModel(stored.model) : null;
  if (videoNeedsModel(template.scene as unknown as VideoScene) && !(model && ownPublic(model.url))) return fail('This template needs a product that can be shown in 3D.', 409);
  if (photos.length < template.photos_min) return fail(`This template needs ${countOf(template.photos_min, 'photo')} and has ${photos.length}.`, 409);

  const [{ data: kit }, { data: identity }] = await Promise.all([
    db.from('workspace_brand_kits').select('*').eq('workspace_id', asset.workspace_id).maybeSingle(),
    db.from('finance_settings').select('business_name, business_logo_path').eq('workspace_id', asset.workspace_id).maybeSingle(),
  ]);
  const tempo = VIDEO_TEMPO_RATES[settings.tempo];
  const scene = paceVideoScene(template.scene as unknown as VideoScene, copy, tempo, Math.min(photos.length, template.photos_max));
  const tooLong = videoDetailsProblem(template.scene, copy) ?? videoLengthProblem(scene, tempo);
  if (tooLong) return fail(tooLong, 400);
  let compliance: unknown = null;
  if (JSON.stringify(copy) !== JSON.stringify(storedCopy)) {
    const checked = await reviewPlan(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, [
      { position: asset.position, kind: 'video', channel: asset.channel, prompt: asset.prompt, layout: { template: template.slug, ...copy } },
    ]);
    if (!checked.ok) return fail(checked.error, checked.outOfCredits ? 402 : 503);
    if (checked.review.verdict === 'blocked') {
      return fail(`The compliance review blocked the new wording: ${checked.review.issues.map((i) => i.detail).join(' ')}`, 422, { compliance: checked.review });
    }
    compliance = checked.review;
  }

  const ratio = (asset.aspect_ratio ?? '9:16') as CreativeAspectRatio;
  const logo = (path: string | null | undefined) => (path ? db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null);
  const shown = await signPropertyPhotos(db, asset.workspace_id, photos.slice(0, template.photos_max));
  if (!shown) return fail('One of the listing photos is no longer available. Choose another and try again.', 409);
  if (stored.footage && !clip && photos.some(propertyPhotoId)) return fail('A listing photo cannot be turned into AI footage; leave footage out.', 400);
  const spec = {
    ...CREATIVE_FORMAT_PIXELS[ratio], safe: VIDEO_SAFE_AREA[ratio], scene, tempo, style: VIDEO_STYLE_PARAMS[settings.style],
    copy, photos: shown, colors: videoColors(kit), font: kit?.font_family ?? null,
    logo: { light: logo(kit?.logo_storage_path ?? identity?.business_logo_path), dark: logo(kit?.logo_dark_storage_path), name: identity?.business_name ?? null },
  };
  return { template, copy, settings, photos: shown, model, spec, seconds: videoDuration(scene, tempo), compliance };
}

async function start(db: DbClient, asset: any, plan: any, body: Body, userId: string, jwt: string): Promise<Response> {
  if (plan.compliance?.verdict === 'blocked') return fail('This plan was blocked by the compliance review; nothing in it is rendered.', 409);
  if (!RUNNABLE_PLAN_STATUSES.includes(plan.status)) return fail(`This plan is ${plan.status}; a video is made only for an approved plan.`, 409);
  if (asset.status === 'rendering') return fail('This video is already rendering.', 409);
  const ready = await prepare(db, asset, body, userId);
  if (ready instanceof Response) return ready;
  if (!(await renderer(db))) return fail('The video renderer is not configured.', 503);

  // The claim: a second start finds the status changed and neither renders nor charges.
  const { data: claimed } = await db.from('creative_assets')
    .update({ status: 'rendering', started_at: new Date().toISOString(), render_ref: null, job_id: null, error: null, credits_used: 0 })
    .eq('id', asset.id).eq('status', asset.status).select('id');
  if (!claimed?.length) return fail('This video changed while it was starting; read it again.', 409);

  const still = asset.layout.footage && !asset.layout.clip_url ? ready.photos.find((p) => !isVideoClip(p)) : null;
  if (!still) return renderStage(db, { ...asset, credits_used: 0, layout: { ...asset.layout, clip_credits: 0 } }, ready, userId);
  const { layout: before } = asset;
  const waiting = { ...asset, credits_used: 0, render_ref: null, layout: { ...before, ...ready.settings, ...ready.copy } };
  const { error: layoutErr } = await db.from('creative_assets').update({ layout: waiting.layout, ...(ready.compliance ? { compliance: ready.compliance } : {}) }).eq('id', asset.id);
  if (layoutErr) return giveUp(db, waiting, userId, `The video could not be started: ${layoutErr.message}`);
  runInBackground(makeClip(db, waiting, ready, still, jwt, userId), 'render-template-video:clip');
  return jsonResponse({ success: true, status: 'rendering', stage: 'footage' });
}

async function renderStage(db: DbClient, asset: any, ready: Ready, userId: string): Promise<Response> {
  const clipCredits = Number(asset.layout.clip_credits ?? 0);
  const { template, copy, settings, spec } = ready;
  const release = async (error: string, status: number) => {
    await db.from('creative_assets').update({ status: asset.output_url ? 'done' : 'failed', error: asset.output_url ? null : error, credits_used: clipCredits })
      .eq('id', asset.id).eq('status', 'rendering').is('render_ref', null);
    return fail(error, status);
  };

  const debit = await debitExternalServiceCredits(db, userId, VIDEO_TEMPLATE_SERVICE, OPERATION, 1, { plan_id: asset.plan_id, asset_id: asset.id }, asset.workspace_id);
  if (!debit.success) {
    const broke = /insufficient|member_limit_exceeded/i.test(debit.error ?? '');
    return release(broke ? 'Not enough credits to make this video.' : `The video could not be charged: ${debit.error}`, broke ? 402 : 503);
  }

  try {
    const r = await renderer(db);
    if (!r) throw new Error('the video renderer is not configured');
    const { font, ...scene } = spec;
    const res = await fetch(`${r.url}/render`, {
      method: 'POST', headers: r.headers, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        html: videoPageHtml(scene, font, ready.model), width: spec.width, height: spec.height, fps: VIDEO_FPS, duration: ready.seconds,
        sound: settings.sound, music: settings.music === VIDEO_MUSIC_NONE ? null : settings.music, music_gain: VIDEO_MUSIC_GAIN,
        clips: ready.photos.filter(isVideoClip),
      }),
    });
    const job = await res.json().catch(() => null);
    if (!res.ok || !job?.id) throw new Error(`the renderer refused the job (${res.status})`);
    const { error } = await db.from('creative_assets').update({
      render_ref: job.id, credits_used: clipCredits + debit.credits_debited, model_used: 'template',
      layout: {
        template: template.slug, ...settings, ...copy, ...(ready.model ? { model: ready.model } : {}),
        ...(asset.layout.footage ? { footage: asset.layout.footage } : {}), ...(asset.layout.clip_url ? { clip_url: asset.layout.clip_url, clip_credits: clipCredits } : {}),
      },
      duration_seconds: Math.round(ready.seconds), ...(ready.compliance ? { compliance: ready.compliance } : {}),
    }).eq('id', asset.id);
    if (error) throw new Error(error.message);
    return jsonResponse({ success: true, status: 'rendering', credits_used: clipCredits + debit.credits_debited });
  } catch (e) {
    await refundCredits(db, userId, asset.workspace_id, debit.credits_debited, OPERATION, { plan_id: asset.plan_id, asset_id: asset.id });
    return release(`The video could not be started: ${(e as Error).message}`, 502);
  }
}

Deno.serve(withApiLogging('render-template-video', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  let body: Body;
  try { body = await req.json(); } catch { return fail('Invalid JSON', 400); }
  if (!body.asset_id || !/^[0-9a-f-]{36}$/i.test(body.asset_id)) return fail('asset_id is required.', 400);
  if (body.action !== 'start' && body.action !== 'status') return fail('action must be start or status.', 400);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return fail(auth.error || 'Unauthorized', authFailureStatus(auth));
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;

  const { data: asset } = await db.from('creative_assets').select(ASSET).eq('id', body.asset_id).maybeSingle();
  if (!asset || !(await userHasWorkspaceCapability(db, auth.userId, asset.workspace_id, CAPABILITY))) return fail('Not found', 404);
  const ent = await assertEntitled(db, asset.workspace_id, MODULE_SLUG);
  if (!ent.ok) return ent.response;
  if (asset.kind !== 'video' || !(asset.layout as any)?.template) return fail('Only a video made from a template is rendered here.', 400);
  if (body.action === 'status') return collect(db, asset, auth.userId);

  const { data: plan } = await db.from('creative_plans').select('id, status, compliance')
    .eq('id', asset.plan_id).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (!plan) return fail('Not found', 404);
  return start(db, asset, plan, body, auth.userId, req.headers.get('Authorization') ?? '');
}));
