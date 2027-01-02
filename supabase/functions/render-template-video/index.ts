// deno-lint-ignore-file no-explicit-any

import { countOf } from '../_shared/countOf.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, authFailureStatus, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { debitExternalServiceCredits, estimateServiceCredits } from '../_shared/credit-utils.ts';
import { refundCredits } from '../_shared/credit-reserve.ts';
import { listenWithTimings, speakWithTimings } from '../_shared/ai-client.ts';
import { resolveSecrets } from '../_shared/secrets.ts';
import { captureException } from '../_shared/sentry.ts';
import { runInBackground } from '../_shared/background.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { loadCreativeBrand, planWebsite } from '../_shared/creative-studio/brand.ts';
import { reviewPlan } from '../_shared/creative-studio/compliance.ts';
import { loadBrandContext } from '../_shared/brand-context.ts';
import { checkVideoQuality, critiqueSeconds, critiqueVideo, writeVideoOpenings, type CoachSubject, type WatchedScene } from '../_shared/creative-studio/video-coach.ts';
import { VIDEO_QUALITY_WAIT_MS, asVideoCritique, asVideoOpenings, asVideoQuality, qualityStills, videoCritiqueState, type VideoQuality } from '../_shared/creative-studio/videoCoach.generated.ts';
import { CREATIVE_ASPECT_RATIOS, CREATIVE_FORMAT_PIXELS, derivePlanStatus, type CreativeAspectRatio, type CreativeAssetStatus } from '../_shared/creative-studio/creativeVocabulary.generated.ts';
import { videoFilmHtml, videoPageHtml } from '../_shared/creative-studio/video-page.ts';
import { ownPublic } from '../_shared/creative-studio/own-storage.ts';
import { estimateFilm, filmOf, filmProblems, filmScenes, filmWords, loadFilmLibrary, type FilmLibrary } from '../_shared/creative-studio/video-film.ts';
import { readStreetMap } from '../_shared/creative-studio/street-map.ts';
import { TYPE_MODEL_PREFERENCE } from '../_shared/video-models.ts';
import { findPrivatePhotos, privatePhoto, signPrivatePhotos } from '../_shared/creative-studio/privatePhotos.generated.ts';
import { cleanVideoModel, type VideoModel } from '../_shared/creative-studio/videoModel.generated.ts';
import {
  VIDEO_FPS, VIDEO_SAFE_AREA, VIDEO_STYLE_PARAMS, VIDEO_TEMPO_RATES, cleanVideoCopy, cleanVideoSettings, missingVideoCopy,
  VIDEO_COVER_POINT, VIDEO_MAX_PHOTOS, VIDEO_MUSIC_GAIN, VIDEO_MUSIC_NONE, isVideoClip, VIDEO_FOOTAGE, changeVideoFootage, videoPhotosWithClip, videoTakesFootage, type VideoFootage, videoCoverPath, paceVideoScene, videoColors, videoDetailsProblem, videoDuration, videoLengthProblem, videoNeedsFootage, videoNeedsMap, videoNeedsModel, cleanVideoFocus, cleanVideoMap, videoOpeningAt, type VideoFocus, type VideoMap, VIDEO_TEMPLATE_SERVICE, type VideoCopy, type VideoScene, type VideoSettings,
  VIDEO_CUT_SECONDS, VIDEO_FOOTAGE_CREDITS, VIDEO_FOOTAGE_MODELS, cleanVideoFilm, filmShotsToFilm, filmVoiceText, keepFilmClips, timeVideoFilm, type VideoFilm, type VideoTempo,
  VIDEO_LISTEN_SERVICE, VIDEO_VOICE_SERVICE, cleanVideoSpeech, cleanVideoVoice, editVideoCaptions, timeVideoScene, videoCaptionLines, videoNeedsClip, videoSpeechAt, videoSpeechFits, videoVoiceSeconds, videoVoiceUnits, type VideoSpeech, type VideoVoice,
} from '../_shared/creative-studio/videoScene.generated.ts';

const MODULE_SLUG = 'creative-studio';
const CAPABILITY = 'marketing.seo';
const BUCKET = 'generation-images';
const OPERATION = 'creative_template_video';
const RUNNABLE_PLAN_STATUSES = ['approved', 'running', 'partially_failed', 'completed'];
const GIVE_UP_MS = 15 * 60_000;

const ACTIONS = ['start', 'status', 'cover', 'shapes', 'use_on_post', 'critique', 'apply_critique', 'openings', 'use_openings', 'save_film'] as const;
interface Body { asset_id?: string; action?: typeof ACTIONS[number]; copy?: unknown; settings?: unknown; photos?: unknown; focus?: unknown; footage?: unknown; voice?: unknown; captions?: unknown; cover_at?: unknown; ratios?: unknown; lines?: unknown; film?: unknown }

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => jsonResponse({ success: false, error, ...extra }, status);
const ASSET = 'id, plan_id, workspace_id, group_key, position, kind, channel, prompt, aspect_ratio, status, layout, reference_image_urls, social_post_id, output_url, render_ref, job_id, credits_used, started_at, duration_seconds, product_id, project_id, model, estimated_credits, compliance, cover_url, cover_at, critique, openings, quality';

interface Renderer { own: boolean; url: string; headers: Record<string, string> }

async function renderers(db: DbClient): Promise<Renderer[]> {
  const s = await resolveSecrets(db as any, ['VIDEO_RENDER_OWN_URL', 'VIDEO_RENDER_URL', 'VIDEO_RENDER_KEY']);
  const key = s.VIDEO_RENDER_KEY.value;
  if (!key) return [];
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return [{ own: true, url: s.VIDEO_RENDER_OWN_URL.value }, { own: false, url: s.VIDEO_RENDER_URL.value }]
    .flatMap(({ own, url }) => (url ? [{ own, url: url.replace(/\/$/, ''), headers }] : []));
}

/** Asks each renderer in turn; the next one is asked only when this one is away or busy, never when it said no. */
async function askRenderer(list: Renderer[], path: string, body: unknown, timeoutMs: number): Promise<Response> {
  let last: Response | null = null;
  for (const r of list) {
    await last?.body?.cancel();
    last = await fetch(`${r.url}${path}`, { method: 'POST', headers: r.headers, body: JSON.stringify(body), signal: AbortSignal.timeout(r.own ? Math.min(timeoutMs, 40_000) : timeoutMs) })
      .catch((e) => { console.warn(`[render-template-video] ${r.own ? 'own' : 'Modal'} renderer${path}:`, (e as Error).message); return null; });
    if (last && last.status < 500 && last.status !== 404) return last;
  }
  if (!last) throw new Error(list.length ? 'the video renderer did not answer' : 'the video renderer is not configured');
  return last;
}

interface Cover { url: string; at: number }

async function takeStill(db: DbClient, videoUrl: string, at: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!ownPublic(videoUrl)) throw new Error('the video is not stored on this platform');
  const res = await askRenderer(await renderers(db), '/cover', { url: videoUrl, at }, 60_000);
  if (!res.ok) { await res.body?.cancel(); throw new Error(`the picture could not be taken (${res.status})`); }
  return new Uint8Array(await res.arrayBuffer());
}

async function makeCover(db: DbClient, asset: any, videoUrl: string, at: number): Promise<Cover> {
  const still = await takeStill(db, videoUrl, at);
  const path = videoCoverPath(new URL(videoUrl).pathname.split(`/public/${BUCKET}/`)[1] ?? `creative-studio/${asset.workspace_id}/${asset.id}/video.mp4`, at);
  const { error } = await db.storage.from(BUCKET).upload(path, still, { contentType: 'image/jpeg', upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`the picture could not be stored: ${error.message}`);
  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const { error: saveErr } = await db.from('creative_assets').update({ cover_url: url, cover_at: at }).eq('id', asset.id);
  if (saveErr) throw new Error(`the picture could not be saved: ${saveErr.message}`);
  return { url, at };
}

const onPost = (cover: Cover | null) => ({ video_cover_url: cover?.url ?? null, video_cover_ms: cover ? Math.round(cover.at * 1000) : null });

async function firstPostWords(db: DbClient, asset: any): Promise<{ caption?: string; hashtags?: string[] }> {
  if (!asset.layout?.opening_of) return {};
  const { data: first } = await db.from('creative_assets').select('social_post_id').eq('id', asset.layout.opening_of).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (!first?.social_post_id) return {};
  const { data: post } = await db.from('social_posts').select('caption, hashtags').eq('id', first.social_post_id).eq('workspace_id', asset.workspace_id).maybeSingle();
  return post ? { caption: post.caption, hashtags: post.hashtags } : {};
}

async function attachToPost(db: DbClient, asset: any, url: string, credits: number, userId: string, cover: Cover | null): Promise<string | null> {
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
        video_url: url, ...onPost(cover), credits_used: Number(post.credits_used ?? 0) + credits,
        credits_breakdown: { ...spent, video: Number(spent.video ?? 0) + credits },
      }).eq('id', postId);
      if (error) throw new Error(`the draft post was not updated: ${error.message}`);
      return postId;
    }
  }
  const { data, error } = await db.from('social_posts').insert({
    ...await firstPostWords(db, asset),
    workspace_id: asset.workspace_id, user_id: userId, platform: asset.channel, post_type: 'video', video_url: url, ...onPost(cover),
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

/** What a video goes back to when a new version of it could not be made: a rejected one stays rejected. */
function beforeTry(asset: any, reason: string): { status: string; error: string | null } {
  if (!asset.output_url) return { status: 'failed', error: reason };
  const check = asVideoQuality(asset.quality);
  if (check?.verdict !== 'hold') return { status: 'done', error: null };
  const why = check.problems.map((p) => p.problem).join(' ') || check.note;
  return { status: 'held', error: `Held back by the quality check. ${why} The new version could not be made: ${reason}`.slice(0, 900) };
}

async function giveUp(db: DbClient, asset: any, userId: string, reason: string): Promise<Response> {
  const credits = Number(asset.credits_used ?? 0);
  // The clip and the voice are kept for the next try, so only the render is refunded.
  const clip = Math.min(credits, Number(asset.layout?.clip_credits ?? 0) + Number(asset.layout?.speech_credits ?? 0));
  const won = await settle(db, asset, { ...beforeTry(asset, reason), credits_used: clip });
  if (won && credits > clip) await refundCredits(db, userId, asset.workspace_id, credits - clip, OPERATION, { plan_id: asset.plan_id, asset_id: asset.id });
  return jsonResponse({ success: true, status: 'failed', error: reason, video_url: asset.output_url ?? null, refunded: won ? credits - clip : 0 });
}

async function collect(db: DbClient, asset: any, userId: string): Promise<Response> {
  if (asset.status !== 'rendering') {
    const check = asVideoQuality(asset.quality);
    const waiting = asset.status === 'done' && check?.verdict === 'checking';
    if (!waiting || !check) return jsonResponse({ success: true, status: asset.status, video_url: asset.output_url, post_id: asset.social_post_id, error: asset.status === 'held' ? asset.error : undefined });
    if (Date.now() - Date.parse(check.checked_at) < VIDEO_QUALITY_WAIT_MS) return jsonResponse({ success: true, status: 'done', checking: true, video_url: asset.output_url });
    return jsonResponse({ success: true, ...await finishCheck(db, asset, userId, { ...check, verdict: 'unchecked', note: 'The quality check did not answer in time. Watch the video before you publish it.' }, 0) });
  }
  const late = Date.now() - new Date(asset.started_at ?? 0).getTime() > GIVE_UP_MS;
  if (asset.job_id && !asset.render_ref) return filmOf(asset.layout) ? collectFilmClips(db, asset, userId) : collectClip(db, asset, userId);
  if (!asset.render_ref) return late ? giveUp(db, asset, userId, 'The render never started.') : jsonResponse({ success: true, status: 'rendering' });
  const own = String(asset.render_ref).startsWith('own-');
  const r = (await renderers(db)).find((x) => x.own === own);
  if (!r) return fail('The video renderer is not configured.', 503);
  const res = await fetch(`${r.url}/render/${encodeURIComponent(asset.render_ref)}`, { headers: r.headers, signal: AbortSignal.timeout(60_000) })
    .catch(() => new Response(null, { status: 504 }));
  if (own && res.status === 404) {
    await res.body?.cancel();
    return giveUp(db, asset, userId, 'The renderer restarted while it was making this video. Please make it again.');
  }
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
  const note = res.headers.get('X-Render-Note');
  if (note) runInBackground(captureException(new Error(`Video renderer fell back to Chrome: ${note}`)), 'render-template-video:fallback');
  const bytes = new Uint8Array(await res.arrayBuffer());
  const path = `creative-studio/${asset.workspace_id}/${asset.id}/${String(asset.render_ref).replace(/[^\w-]/g, '')}.mp4`;
  const { error: upErr } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'video/mp4', upsert: false });
  if (upErr && !/exists|duplicate/i.test(upErr.message)) return fail(`The video could not be stored yet: ${upErr.message}`, 500);
  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  // Footage can change the product it shows, so a filmed video is watched before it reaches a draft post.
  const watched = !asset.layout?.shape_of && Boolean(asset.layout?.film || asset.layout?.footage);
  const quality: VideoQuality | null = watched ? { verdict: 'checking', video_url: url, checked_at: new Date().toISOString(), note: null, score: null, problems: [] } : null;
  if (!(await settle(db, asset, { status: 'done', output_url: url, error: null, quality }))) {
    return jsonResponse({ success: true, status: 'done', video_url: url, post_id: asset.social_post_id });
  }
  const seconds = Number(asset.duration_seconds ?? 0);
  // Without a cover the networks show the first frame, so a failed picture never fails the video.
  const cover = await makeCover(db, asset, url, asset.cover_at == null ? seconds * VIDEO_COVER_POINT : Math.min(Number(asset.cover_at), Math.max(0, seconds - 0.5)))
    .catch((e) => { console.error('[render-template-video] cover:', (e as Error).message); return null; });
  if (!cover && asset.cover_url) await db.from('creative_assets').update({ cover_url: null }).eq('id', asset.id);
  if (asset.layout?.shape_of) return jsonResponse({ success: true, status: 'done', video_url: url, post_id: null, credits_used: Number(asset.credits_used ?? 0) });
  const made = { ...asset, status: 'done', output_url: url, cover_url: cover?.url ?? null, cover_at: cover?.at ?? asset.cover_at };
  if (quality) {
    runInBackground(watch(db, made, userId, quality), 'render-template-video:quality');
    return jsonResponse({ success: true, status: 'done', checking: true, video_url: url, credits_used: Number(asset.credits_used ?? 0) });
  }
  return jsonResponse({ success: true, ...await putOnPost(db, made, userId, Number(asset.credits_used ?? 0)) });
}

async function putOnPost(db: DbClient, asset: any, userId: string, credits: number): Promise<Record<string, unknown>> {
  const url = asset.output_url;
  try {
    const postId = await attachToPost(db, asset, url, credits, userId, asset.cover_url ? { url: asset.cover_url, at: Number(asset.cover_at ?? 0) } : null);
    const { error: linkErr } = await db.from('creative_assets').update({ social_post_id: postId }).eq('id', asset.id);
    if (linkErr) throw new Error(`the post could not be linked: ${linkErr.message}`);
    return { status: 'done', video_url: url, post_id: postId, credits_used: credits };
  } catch (e) {
    const error = `The video is ready but ${(e as Error).message}`;
    const { error: noteErr } = await db.from('creative_assets').update({ error }).eq('id', asset.id);
    if (noteErr) console.error('[render-template-video] attach note:', noteErr.message);
    return { status: 'done', video_url: url, post_id: null, attach_error: error };
  }
}

/** What the reviewer looks at: each scene's stills, the photo it was filmed from, and its words. */
async function watchedScenes(db: DbClient, asset: any): Promise<WatchedScene[]> {
  const film = filmOf(asset.layout);
  const library = film ? await loadFilmLibrary(db) : null;
  const scenes = film && library ? filmScenes(film, library, asset.layout) : [{ start: 0, seconds: Number(asset.duration_seconds ?? 10), filmed: true }];
  const words = film ? filmWords(film) : [{ ...cleanVideoCopy(asset.layout), filmed: asset.prompt }];
  const out = scenes.map((s, i): WatchedScene => ({ ...s, words: words[i], photo: film ? film.shots[i].clip_of ?? null : asset.layout.clip_of ?? null, stills: [] }));
  const wanted = qualityStills(scenes);
  // Four at a time: each still makes our renderer read the whole file.
  for (let i = 0; i < wanted.length; i += 4) {
    const got = await Promise.all(wanted.slice(i, i + 4).map(async ({ scene, at }) => ({ scene, at, jpeg: await takeStill(db, asset.output_url, at) })));
    for (const { scene, at, jpeg } of got) out[scene - 1].stills.push({ at, jpeg });
  }
  return out;
}

async function watch(db: DbClient, asset: any, userId: string, waiting: VideoQuality): Promise<void> {
  const unchecked = (why: string): VideoQuality => ({ ...waiting, verdict: 'unchecked', note: `The quality check could not run (${why.slice(0, 160)}). Watch the video before you publish it.` });
  let result: VideoQuality;
  let credits = 0;
  try {
    const told = await checkVideoQuality(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, await watchedScenes(db, asset));
    result = told.ok ? { ...waiting, ...told.value } : unchecked(told.error);
    if (told.ok) credits = told.credits;
  } catch (e) { result = unchecked((e as Error).message); }
  await finishCheck(db, asset, userId, result, credits);
}

/** The first answer for this very file wins, so a video is attached, or refunded and held, once. */
async function finishCheck(db: DbClient, asset: any, userId: string, result: VideoQuality, credits: number): Promise<Record<string, unknown>> {
  const quality = { ...result, checked_at: new Date().toISOString() };
  const spent = Number(asset.credits_used ?? 0) + credits;
  const claim = (patch: Record<string, unknown>) => db.from('creative_assets').update({ quality, ...patch })
    .eq('id', asset.id).eq('output_url', asset.output_url).eq('status', 'done').eq('quality->>verdict', 'checking').select('id');
  if (result.verdict !== 'hold') {
    const { data: won, error } = await claim({ credits_used: spent });
    if (error) throw new Error(error.message);
    return won?.length ? putOnPost(db, asset, userId, spent) : { status: 'done', video_url: asset.output_url };
  }

  const film = filmOf(asset.layout);
  const paid = (asset.layout.clip_paid ?? {}) as Record<string, number>;
  const broken = new Set(result.problems.filter((p) => p.refilm).map((p) => (film ? film.shots[p.scene - 1]?.clip_url : asset.layout.clip_url)).filter(Boolean) as string[]);
  const clips = film ? [...broken].reduce((n, url) => n + Number(paid[url] ?? 0), 0) : broken.size ? Number(asset.layout.clip_credits ?? 0) : 0;
  const render = Number(asset.credits_used ?? 0) - Number(asset.layout.clip_credits ?? 0) - Number(asset.layout.speech_credits ?? 0);
  const back = Math.round((clips + Math.max(0, render)) * 100) / 100;
  // A broken clip is dropped, so the next try films it again; the good ones and the voice are kept.
  const layout = film ? { ...asset.layout, film: { ...film, shots: film.shots.map((s) => (s.clip_url && broken.has(s.clip_url) ? { ...s, clip_url: undefined, clip_of: undefined } : s)) } }
    : broken.size ? { ...asset.layout, clip_url: undefined, clip_of: undefined, clip_credits: undefined } : asset.layout;
  const reasons = result.problems.map((p) => `${film ? `Scene ${p.scene}: ` : ''}${p.problem}`).join(' ') || result.note;
  const why = `Held back by the quality check${back ? ` (${back} credits refunded)` : ''}. ${reasons}`.slice(0, 900);
  const { data: won, error } = await claim({ status: 'held', error: why, layout, credits_used: Math.round((spent - back) * 100) / 100 });
  if (error) throw new Error(error.message);
  if (won?.length) {
    await refundCredits(db, userId, asset.workspace_id, back, OPERATION, { plan_id: asset.plan_id, asset_id: asset.id, reason: 'quality_check' });
    const { data: rows } = await db.from('creative_assets').select('status').eq('plan_id', asset.plan_id);
    await db.from('creative_plans').update({ status: derivePlanStatus((rows ?? []).map((r) => r.status as CreativeAssetStatus)) }).eq('id', asset.plan_id).not('status', 'in', '("draft","cancelled")');
  }
  return { status: 'held', video_url: asset.output_url, error: why };
}

interface ReadyVoice extends VideoVoice { provider_voice: string; language: string | null }
interface Ready { voice: ReadyVoice | null; speech: VideoSpeech | null; clip: { url: string; seconds: number; sound: boolean } | null; paced: VideoScene; tempo: number; film: { film: VideoFilm; library: FilmLibrary } | null; template: any; copy: VideoCopy; settings: VideoSettings; photos: string[]; model: VideoModel | null; map: VideoMap | null; focus: VideoFocus | null; spec: any; seconds: number; compliance: unknown }

const keptClipPrices = (layout: any, film: VideoFilm): Record<string, number> =>
  Object.fromEntries(film.shots.flatMap((s) => (!s.job_id && s.clip_url && layout.clip_paid?.[s.clip_url] ? [[s.clip_url, Number(layout.clip_paid[s.clip_url])]] : [])));

/** Orders the clips of a film one after another; each job is written down at once, because it is already paid for. */
async function makeFilmClips(db: DbClient, asset: any, ready: Ready, jwt: string, userId: string): Promise<void> {
  const { film, library } = ready.film!;
  const shots = film.shots.map((s) => ({ ...s }));
  const timed = timeVideoFilm(film, library.kinds, ready.tempo, ready.speech, Boolean(ready.voice)).shots;
  let layout = { ...asset.layout, film: { ...film, shots }, clip_paid: { ...asset.layout.clip_paid } as Record<string, number>, clip_credits: Number(asset.layout.clip_credits ?? 0) };
  let problem: string | null = null;
  for (const i of filmShotsToFilm(film)) {
    const shot = shots[i];
    if (shot.job_id) continue;
    const still = shot.photos.find((p) => !isVideoClip(p))!;
    const ordered = await orderClip(db, jwt, userId, asset, {
      still, model: VIDEO_FOOTAGE_MODELS[shot.footage!], seconds: timed[i].seconds + VIDEO_CUT_SECONDS + 1,
      prompt: `${library.moves.get(shot.move!)}${shot.detail ? ` ${shot.detail.replace(/[.\s]*$/, '.')}` : ''} No text, logos or captions.`,
    });
    if ('error' in ordered) { problem = `Scene ${i + 1} could not be filmed: ${ordered.error}`; break; }
    shot.job_id = ordered.job_id;
    layout = { ...layout, clip_paid: { ...layout.clip_paid, [ordered.job_id]: ordered.credits }, clip_credits: layout.clip_credits + ordered.credits };
    const { data: kept, error } = await db.from('creative_assets').update({ layout, credits_used: layout.clip_credits }).eq('id', asset.id).eq('status', 'rendering').is('render_ref', null).select('id');
    if (error || !kept?.length) throw new Error(`the clip ${ordered.job_id} was ordered but its film is no longer waiting: ${error?.message ?? 'changed'}`);
  }
  const waiting = { ...asset, layout, credits_used: layout.clip_credits };
  const last = shots.findLast((s) => s.job_id)?.job_id;
  if (problem || !last) { await giveUp(db, waiting, userId, problem ?? 'None of the scenes could be filmed.'); return; }
  // The latch: nobody collects the clips until the last one is ordered.
  const { error } = await db.from('creative_assets').update({ job_id: last }).eq('id', asset.id).eq('status', 'rendering').is('render_ref', null);
  if (error) throw new Error(error.message);
}

async function collectFilmClips(db: DbClient, asset: any, userId: string): Promise<Response> {
  const film = filmOf(asset.layout)!;
  const ids = film.shots.flatMap((s) => s.job_id ?? []);
  const { data: jobs, error: readErr } = await db.from('generation_videos').select('id, status, video_url, error_message, source_image_url').in('id', ids).eq('workspace_id', asset.workspace_id);
  if (readErr) return fail(readErr.message, 500);
  const byId = new Map((jobs ?? []).map((j) => [j.id, j]));
  const open = ids.filter((id) => byId.has(id) && byId.get(id)!.status !== 'failed' && !(byId.get(id)!.status === 'completed' && byId.get(id)!.video_url));
  if (open.length) return jsonResponse({ success: true, status: 'rendering', stage: 'footage', filmed: ids.length - open.length, to_film: ids.length });
  const before = (asset.layout.clip_paid ?? {}) as Record<string, number>;
  const paid = keptClipPrices(asset.layout, film);
  const failed: string[] = [];
  const shots = film.shots.map(({ job_id, ...s }, i) => {
    if (!job_id) return s;
    const job = byId.get(job_id);
    if (!job?.video_url || job.status !== 'completed') { failed.push(`Scene ${i + 1} could not be filmed: ${String(job?.error_message ?? 'its job is gone').slice(0, 200)}`); return s; }
    paid[job.video_url] = Number(before[job_id] ?? 0);
    return { ...s, clip_url: job.video_url, clip_of: s.photos.find((p) => !isVideoClip(p)) };
  });
  const credits = Object.values(paid).reduce((a, b) => a + b, 0);
  const layout = { ...asset.layout, film: { ...film, shots }, clip_paid: paid, clip_credits: credits };
  const { data: won, error } = await db.from('creative_assets').update({ job_id: null, layout, credits_used: credits, started_at: new Date().toISOString() })
    .eq('id', asset.id).eq('job_id', asset.job_id).eq('status', 'rendering').select('id');
  if (error) return fail(error.message, 500);
  if (!won?.length) return jsonResponse({ success: true, status: 'rendering' });
  const next = { ...asset, job_id: null, layout, credits_used: credits };
  if (failed.length) return giveUp(db, next, userId, `${failed.join(' ')} The other clips are kept; make it again to film only what is missing.`);
  const ready = await prepare(db, next, {}, userId);
  if (ready instanceof Response) return giveUp(db, next, userId, String((await ready.json()).error));
  return renderStage(db, next, ready, userId);
}

type Ordered = { job_id: string; credits: number; video_url: string | null } | { error: string };

async function orderClip(db: DbClient, jwt: string, userId: string, asset: any, clip: { still: string; model: string; seconds: number; prompt: string }): Promise<Ordered> {
  const asked = new Date().toISOString();
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/generate-social-video`, {
    method: 'POST',
    headers: { Authorization: jwt, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_image_url: clip.still, workspace_id: asset.workspace_id, model: clip.model, aspect_ratio: asset.aspect_ratio ?? '9:16',
      duration_seconds: Math.min(15, Math.max(5, Math.ceil(clip.seconds))), prompt: clip.prompt,
    }),
  }).catch(() => null);
  let data = await res?.json().catch(() => null);
  if (!res || res.status >= 500) {
    // The connection can drop while the generator finishes; its job row is the paid clip.
    const { data: job } = await db.from('generation_videos').select('id, credits_used, video_url').eq('user_id', userId)
      .eq('workspace_id', asset.workspace_id).eq('source_image_url', clip.still).gte('created_at', asked).neq('status', 'failed').limit(1).maybeSingle();
    if (job) data = { success: true, job_id: job.id, credits_used: job.credits_used, video_url: job.video_url };
  }
  if (!data?.success) return { error: String(data?.error ?? res?.status ?? 'no answer').slice(0, 250) };
  return { job_id: data.job_id, credits: Number(data.credits_used ?? 0), video_url: data.video_url ?? null };
}

async function makeClip(db: DbClient, asset: any, ready: Ready, still: string, jwt: string, userId: string): Promise<void> {
  const data = await orderClip(db, jwt, userId, asset, {
    still, model: asset.layout.footage, seconds: ready.seconds,
    prompt: `${videoNeedsFootage(ready.template.scene) ? 'Locked, motionless camera. Only what is named here moves, gently; everything else stays perfectly still. ' : ''}${asset.prompt} Keep the room and the product exactly as in the photo. No text, logos or captions.`,
  });
  if ('error' in data) {
    await giveUp(db, asset, userId, `The moving background could not be made: ${data.error}`);
    return;
  }
  const { data: linked, error } = await db.from('creative_assets').update({ job_id: data.job_id, credits_used: data.credits })
    .eq('id', asset.id).eq('status', 'rendering').is('render_ref', null).select('id');
  if (error || !linked?.length) throw new Error(`the clip ${data.job_id} was made but its video is no longer waiting: ${error?.message ?? 'changed'}`);
  if (data.video_url) await collectClip(db, { ...asset, job_id: data.job_id, credits_used: data.credits }, userId);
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

async function readVoice(db: DbClient, asset: any, asked: VideoVoice | null): Promise<ReadyVoice | null | Response> {
  if (!asked) return null;
  const [{ data: known }, { data: plan }] = await Promise.all([
    db.from('creative_video_voices').select('provider_voice').eq('slug', asked.voice).eq('is_active', true).maybeSingle(),
    db.from('creative_plans').select('language').eq('id', asset.plan_id).maybeSingle(),
  ]);
  if (!known) return fail(`There is no voice called "${asked.voice}".`, 400);
  return { ...asked, provider_voice: known.provider_voice, language: /^[a-z]{2}$/.test(plan?.language ?? '') ? plan!.language : null };
}

const knownTrack = async (db: DbClient, music: string): Promise<boolean> => music === VIDEO_MUSIC_NONE
  || Boolean((await db.from('creative_video_music').select('slug').eq('slug', music).eq('is_active', true).maybeSingle()).data);

async function look(db: DbClient, asset: any, settings: VideoSettings) {
  const kit = await loadCreativeBrand(db, asset.workspace_id, await planWebsite(db, asset.plan_id));
  const ratio = (asset.aspect_ratio ?? '9:16') as CreativeAspectRatio;
  const logo = (path: string | null | undefined) => (path ? db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null);
  return {
    ...CREATIVE_FORMAT_PIXELS[ratio], safe: VIDEO_SAFE_AREA[ratio], style: VIDEO_STYLE_PARAMS[settings.style], colors: videoColors(kit), font: kit.font_family,
    logo: { light: logo(kit.logo_storage_path), dark: logo(kit.logo_dark_storage_path), name: kit.name },
  };
}

/** A film as it is asked for now: the scenes of the request, with the clips this film already has. */
function askedFilm(stored: Record<string, unknown>, asked: unknown): VideoFilm | null {
  const before = filmOf(stored);
  if (asked === undefined || !before) return before;
  const next = cleanVideoFilm({ story: before.story, shots: (asked as { shots?: unknown } | null)?.shots });
  return next ? keepFilmClips(next, before) : null;
}

async function prepareFilm(db: DbClient, asset: any, body: Partial<Body>, userId: string): Promise<Ready | Response> {
  const stored = asset.layout as Record<string, unknown>;
  const film = askedFilm(stored, body.film);
  if (!film) return fail('This film has no scenes.', 400);
  const library = await loadFilmLibrary(db);
  const story = library.stories.get(film.story);
  const settings = cleanVideoSettings(body.settings ?? stored, story?.default_style ?? 'calm', story?.default_music ?? null);
  if (!(await knownTrack(db, settings.music))) return fail(`There is no music track called "${settings.music}".`, 400);
  const problems = filmProblems(film, library, settings.tempo);
  if (problems.length) return fail(problems.join(' '), 400);
  const text = filmVoiceText(film);
  let slug = (body.voice as { voice?: unknown } | undefined)?.voice ?? stored.voice;
  if (text && !slug) slug = (await db.from('creative_video_voices').select('slug').eq('is_active', true).order('sort_order').limit(1).maybeSingle()).data?.slug;
  const voice = await readVoice(db, asset, cleanVideoVoice({ voice_text: text, voice: slug }));
  if (voice instanceof Response) return voice;
  if (text && !voice) return fail('There is no voice to read this film.', 409);
  const kept = cleanVideoSpeech(stored.speech);
  const speech = videoSpeechFits(kept, voice, null) ? kept : null;

  let compliance: unknown = null;
  if (JSON.stringify(filmWords(film)) !== JSON.stringify(filmWords(filmOf(stored)!))) {
    const checked = await reviewPlan(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, [
      { position: asset.position, kind: 'video', channel: asset.channel, prompt: asset.prompt, product_id: asset.product_id, layout: { film } },
    ]);
    if (!checked.ok) return fail(checked.error, checked.outOfCredits ? 402 : 503);
    if (checked.review.verdict === 'blocked') return fail(`The compliance review blocked the new wording: ${checked.review.issues.map((i) => i.detail).join(' ')}`, 422, { compliance: checked.review });
    compliance = checked.review;
  }
  const own = [...new Set(film.shots.flatMap((s) => s.photos.filter(privatePhoto)))];
  const signed = await signPrivatePhotos(db, own, asset.workspace_id);
  if (own.some((p) => !signed.get(p))) return fail('One of the photos is no longer available. Choose another and try again.', 409);
  const tempo = VIDEO_TEMPO_RATES[settings.tempo];
  const timed = timeVideoFilm(film, library.kinds, tempo, speech, Boolean(voice));
  const spec = { ...await look(db, asset, settings), signed };
  return {
    film: { film, library }, template: { slug: String(stored.template), scene: { duration: 0, background: 'dark', layers: [] } }, copy: {}, settings, photos: timed.shots.flatMap((s) => s.photos), model: null, map: null, focus: null,
    spec, seconds: timed.duration, compliance, voice, speech, clip: null, paced: { duration: 0, background: 'dark', layers: [] }, tempo,
  };
}

/** Changes the script of a film that is still waiting for approval; nothing is made and nothing is charged. */
async function saveFilm(db: DbClient, asset: any, plan: any, body: Body, caller: DbClient | null): Promise<Response> {
  if (plan.status !== 'draft' || asset.status !== 'planned') return fail('This film is past its plan; edit and make it again instead.', 409);
  const stored = asset.layout as Record<string, unknown>;
  const film = askedFilm(stored, body.film);
  if (!film) return fail('This film has no scenes.', 400);
  const hidden = await hiddenPhotos(caller, film.shots.flatMap((s) => s.photos), asset.workspace_id);
  if (hidden) return hidden;
  const library = await loadFilmLibrary(db);
  const settings = cleanVideoSettings(body.settings ?? stored, String(stored.style), String(stored.music));
  const problems = filmProblems(film, library, settings.tempo);
  if (problems.length) return fail(problems.join(' '), 400);
  const text = filmVoiceText(film);
  const voice = (body.voice as { voice?: unknown } | undefined)?.voice ?? stored.voice;
  if (text && !cleanVideoVoice({ voice_text: text, voice })) return fail('Choose a voice for the spoken lines.', 400);
  const layout = { ...stored, ...settings, film, voice_text: text || undefined, voice };
  const credits = await estimateFilm(db, film, library, layout);
  if (credits === null) return fail('No price is on record for this film; it cannot be estimated.', 409);
  const seconds = timeVideoFilm(film, library.kinds, VIDEO_TEMPO_RATES[settings.tempo], null, Boolean(text)).duration;
  const { data: saved, error } = await db.from('creative_assets').update({ layout, estimated_credits: credits, duration_seconds: Math.round(seconds) }).eq('id', asset.id).eq('status', 'planned').select('id');
  if (error || !saved?.length) return fail(`The script was not saved: ${error?.message ?? 'the plan changed'}`, 409);
  // A verdict is about the words it read; approving always reviews the plan again.
  if (plan.compliance?.verdict === 'blocked' && JSON.stringify(filmWords(film)) !== JSON.stringify(filmWords(filmOf(stored)!))) {
    const { error: staleErr } = await db.from('creative_plans').update({ compliance: {} }).eq('id', plan.id).eq('status', 'draft');
    if (staleErr) return fail(`The script is saved, but the plan still carries the old review: ${staleErr.message}. Save it again.`, 500);
  }
  return jsonResponse({ success: true, estimated_credits: credits });
}

/** Read as the user: a member who is not on a project's team may not show its photos. */
async function hiddenPhotos(caller: DbClient | null, photos: string[], workspaceId: string): Promise<Response | null> {
  const own = [...new Set(photos.filter(privatePhoto))];
  if (!caller) return fail('Sign in again to use these photos.', 401);
  return own.length && (await findPrivatePhotos(caller, own, workspaceId)).size < own.length ? fail('One of these photos is not visible to you.', 404) : null;
}

async function prepare(db: DbClient, asset: any, body: Partial<Body>, userId: string): Promise<Ready | Response> {
  const stored = asset.layout as Record<string, unknown>;
  if (stored.film) return prepareFilm(db, asset, body, userId);
  const { data: template } = await db.from('creative_video_templates')
    .select('slug, scene, required, photos_min, photos_max, default_style, default_music').eq('slug', String(stored.template)).eq('is_active', true).maybeSingle();
  if (!template) return fail(`There is no video template called "${String(stored.template)}".`, 400);
  const storedCopy = cleanVideoCopy(stored);
  const copy = body.copy === undefined ? storedCopy : cleanVideoCopy(body.copy);
  const settings = cleanVideoSettings(body.settings ?? stored, template.default_style, template.default_music);
  if (!(await knownTrack(db, settings.music))) return fail(`There is no music track called "${settings.music}".`, 400);
  const missing = missingVideoCopy(template.required, copy);
  if (missing.length) return fail(`This template needs: ${missing.join(', ')}.`, 400);

  const { data: siblings } = await db.from('creative_assets').select('kind, status, output_url')
    .eq('plan_id', asset.plan_id).eq('group_key', asset.group_key).eq('kind', 'image').eq('status', 'done');
  const chosen = Array.isArray(stored.photos) ? stored.photos : [...(siblings ?? []).map((s: any) => s.output_url), ...(asset.reference_image_urls ?? [])];
  const clip = typeof stored.clip_url === 'string' ? stored.clip_url : null;
  const photos = videoPhotosWithClip([...new Set(chosen.filter(Boolean))] as string[], clip, stored.clip_of);
  if (photos.some((p) => !privatePhoto(p) && !ownPublic(p))) return fail('Every photo must be an image stored on this platform.', 400);
  const model = videoNeedsModel(template.scene as unknown as VideoScene) ? cleanVideoModel(stored.model) : null;
  if (videoNeedsModel(template.scene as unknown as VideoScene) && !(model && ownPublic(model.url))) return fail('This template needs a product that can be shown in 3D.', 409);
  const focus = videoNeedsFootage(template.scene as unknown as VideoScene) ? cleanVideoFocus(stored.focus) : null;
  let map: VideoMap | null = null;
  if (videoNeedsMap(template.scene as unknown as VideoScene) && copy.subhead) {
    map = cleanVideoMap(stored.map);
    if (map?.address !== copy.subhead) {
      const drawn = await readStreetMap(copy.subhead);
      if (typeof drawn === 'string') return fail(drawn, 400);
      map = drawn;
    }
  }
  let filmed: Ready['clip'] = null;
  if (videoNeedsClip(template.scene as unknown as VideoScene)) {
    if (!photos[0] || !isVideoClip(photos[0])) return fail('This design needs a clip you filmed, as its first picture.', 409);
    const res = await askRenderer(await renderers(db), '/clip', { url: photos[0] }, 90_000).catch(() => null);
    const facts = await res?.json().catch(() => null);
    if (!res?.ok || typeof facts?.seconds !== 'number') return fail(`The clip could not be read: ${String(facts?.detail ?? res?.status ?? 'no answer').slice(0, 200)}`, 422);
    filmed = { url: photos[0], seconds: facts.seconds, sound: Boolean(facts.sound) };
  }
  const storedVoice = cleanVideoVoice(stored);
  const asked = body.voice === undefined ? storedVoice : cleanVideoVoice(body.voice);
  const voice = await readVoice(db, asset, asked);
  if (voice instanceof Response) return voice;
  const kept = cleanVideoSpeech(stored.speech);
  const speech = videoSpeechFits(kept, voice, filmed?.url ?? null) ? { ...kept, captions: editVideoCaptions(kept.captions, body.captions) } : null;
  if (photos.length < template.photos_min) return fail(`This template needs ${countOf(template.photos_min, 'photo')} and has ${photos.length}.`, 409);

  const tempo = VIDEO_TEMPO_RATES[settings.tempo];
  const paced = paceVideoScene(template.scene as unknown as VideoScene, copy, tempo, Math.min(photos.length, template.photos_max));
  const timed = timeVideoScene(paced, tempo, filmed?.seconds ?? null, voice ? speech?.seconds ?? videoVoiceSeconds(voice.text) : null);
  const tooLong = videoDetailsProblem(template.scene, copy) ?? videoLengthProblem(paced, tempo) ?? timed.problem;
  if (tooLong) return fail(tooLong, 400);
  let compliance: unknown = null;
  const lines = (s: VideoSpeech | null) => s?.captions.map((c) => c.text) ?? [];
  const reworded = speech && JSON.stringify(lines(speech)) !== JSON.stringify(lines(kept));
  if (JSON.stringify(copy) !== JSON.stringify(storedCopy) || (voice && voice.text !== storedVoice?.text) || reworded) {
    const checked = await reviewPlan(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, [
      { position: asset.position, kind: 'video', channel: asset.channel, prompt: asset.prompt, product_id: asset.product_id, layout: { template: template.slug, ...copy, ...(voice ? { voice_text: voice.text } : {}), ...(reworded ? { captions: lines(speech) } : {}) } },
    ]);
    if (!checked.ok) return fail(checked.error, checked.outOfCredits ? 402 : 503);
    if (checked.review.verdict === 'blocked') {
      return fail(`The compliance review blocked the new wording: ${checked.review.issues.map((i) => i.detail).join(' ')}`, 422, { compliance: checked.review });
    }
    compliance = checked.review;
  }

  const used = photos.slice(0, template.photos_max);
  const signed = await signPrivatePhotos(db, used.filter(privatePhoto), asset.workspace_id);
  const shown = used.map((p) => (privatePhoto(p) ? signed.get(p) ?? '' : p));
  if (shown.includes('')) return fail('One of the photos is no longer available. Choose another and try again.', 409);
  if (stored.footage && !clip && !videoTakesFootage(template.scene as unknown as VideoScene)) return fail('This design cannot use moving footage.', 400);
  if (stored.footage && !clip && photos.some(privatePhoto)) return fail('A private listing or project photo cannot be turned into AI footage; leave footage out.', 400);
  const spec = { ...await look(db, asset, settings), scene: timed.scene, tempo: timed.tempo, copy, photos: shown, map, focus };
  return { film: null, template, copy, settings, photos: shown, model, map, focus, spec, seconds: videoDuration(timed.scene, timed.tempo), compliance, voice, speech, clip: filmed, paced, tempo };
}

/** Makes the voice, or listens to the clip, once; the result is stored at once so a later try never pays for it again. */
async function hear(db: DbClient, asset: any, ready: Ready, userId: string): Promise<{ speech: VideoSpeech | null; credits: number; compliance?: unknown } | { error: string; status: number; credits: number }> {
  const { voice, clip } = ready;
  if (ready.speech) return { speech: ready.speech, credits: 0 };
  if (!voice && !clip?.sound) return { speech: null, credits: 0 };
  const service = voice ? VIDEO_VOICE_SERVICE : VIDEO_LISTEN_SERVICE;
  const meta = { plan_id: asset.plan_id, asset_id: asset.id };
  const debit = await debitExternalServiceCredits(db, userId, service, service, voice ? videoVoiceUnits(voice.text) : clip!.seconds / 60, meta, asset.workspace_id);
  if (!debit.success) {
    const broke = /insufficient|member_limit_exceeded/i.test(debit.error ?? '');
    return { error: broke ? 'Not enough credits for the voice.' : `The voice could not be charged: ${debit.error}`, status: broke ? 402 : 503, credits: 0 };
  }
  let speech: VideoSpeech;
  try {
    const store = async (bytes: Uint8Array<ArrayBuffer>) => {
      const path = `creative-studio/${asset.workspace_id}/${asset.id}/voice-${crypto.randomUUID()}.mp3`;
      const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'audio/mpeg', upsert: false });
      if (error) throw new Error(`it could not be stored: ${error.message}`);
      return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    };
    const usage = { task: service, userId, workspaceId: asset.workspace_id, chargedSeparately: true };
    if (voice) {
      const { audio, words } = await speakWithTimings(voice.text, voice.provider_voice, voice.language, service, usage);
      speech = { url: await store(audio), seconds: words[words.length - 1].end, captions: videoCaptionLines(words), voice: voice.voice, text: voice.text };
    } else {
      const res = await askRenderer(await renderers(db), '/sound', { url: clip!.url }, 90_000);
      if (!res.ok) throw new Error(`the clip's sound could not be read (${res.status})`);
      const url = await store(new Uint8Array(await res.arrayBuffer()));
      speech = { url, seconds: clip!.seconds, captions: videoCaptionLines(await listenWithTimings(url, clip!.seconds, service, usage)), clip: clip!.url };
    }
    const { data, error } = await db.from('creative_assets').update({ layout: { ...asset.layout, voice_text: voice?.text, voice: voice?.voice, speech, speech_credits: debit.credits_debited } })
      .eq('id', asset.id).eq('status', 'rendering').select('id');
    if (error || !data?.length) throw new Error(`it could not be saved: ${error?.message ?? 'the video changed'}`);
  } catch (e) {
    await refundCredits(db, userId, asset.workspace_id, debit.credits_debited, service, meta);
    return { error: `${voice ? 'The voice could not be made' : 'The captions could not be made'}: ${(e as Error).message}`, status: 502, credits: 0 };
  }
  const done = { speech, credits: debit.credits_debited };
  if (voice || !speech.captions.length) return done;
  const checked = await reviewPlan(db, { userId, workspaceId: asset.workspace_id, meta }, [
    { position: asset.position, kind: 'video', channel: asset.channel, prompt: asset.prompt, product_id: asset.product_id, layout: { template: ready.template.slug, ...ready.copy, captions: speech.captions.map((c) => c.text) } },
  ]);
  if (!checked.ok) return { error: checked.error, status: checked.outOfCredits ? 402 : 503, credits: done.credits };
  if (checked.review.verdict === 'blocked') {
    return { error: `The compliance review stopped what is said in the clip: ${checked.review.issues.map((i) => i.detail).join(' ')}`, status: 422, credits: done.credits };
  }
  return { ...done, compliance: checked.review };
}

async function start(db: DbClient, asset: any, plan: any, body: Body, userId: string, jwt: string, caller: DbClient | null): Promise<Response> {
  if (plan.compliance?.verdict === 'blocked') return fail('This plan was blocked by the compliance review; nothing in it is rendered.', 409);
  if (!RUNNABLE_PLAN_STATUSES.includes(plan.status)) return fail(`This plan is ${plan.status}; a video is made only for an approved plan.`, 409);
  if (asset.status === 'rendering') return fail('This video is already rendering.', 409);
  if (body.footage !== undefined && !VIDEO_FOOTAGE.includes(body.footage as VideoFootage)) return fail(`footage must be one of ${VIDEO_FOOTAGE.join(', ')}.`, 400);
  const footage = body.footage as VideoFootage | undefined;
  if (asset.layout.film) {
    const hidden = body.film === undefined ? null : await hiddenPhotos(caller, cleanVideoFilm({ ...(body.film as object), story: 'x' })?.shots.flatMap((x) => x.photos) ?? [], asset.workspace_id);
    if (hidden) return hidden;
  } else if (body.photos !== undefined) {
    const chosen = Array.isArray(body.photos) ? body.photos.filter((p): p is string => typeof p === 'string') : [];
    if (chosen.length > VIDEO_MAX_PHOTOS) return fail(`A video shows at most ${VIDEO_MAX_PHOTOS} photos.`, 400);
    const hidden = await hiddenPhotos(caller, chosen, asset.workspace_id);
    if (hidden) return hidden;
    asset = { ...asset, layout: changeVideoFootage(asset.layout, { photos: chosen, ...(footage ? { footage } : {}) }) };
  } else if (footage) {
    asset = { ...asset, layout: changeVideoFootage(asset.layout, { footage }) };
  }
  if (body.focus !== undefined && !asset.layout.film) asset = { ...asset, layout: { ...asset.layout, focus: cleanVideoFocus(body.focus) } };
  const ready = await prepare(db, asset, body, userId);
  if (ready instanceof Response) return ready;
  if (ready.film) asset = { ...asset, layout: { ...asset.layout, ...ready.settings, film: ready.film.film, voice_text: ready.voice?.text, voice: ready.voice?.voice ?? asset.layout.voice } };
  if (videoNeedsFootage(ready.template.scene) && !ready.photos.some(isVideoClip) && !asset.layout.footage) {
    if ((asset.layout.photos ?? []).some(privatePhoto)) return fail('A private listing or project photo cannot be turned into AI footage; choose another design.', 400);
    asset = { ...asset, layout: { ...asset.layout, footage: TYPE_MODEL_PREFERENCE.social_reel[0] } };
  }
  if (!(await renderers(db)).some((r) => !r.own || !ready.model)) return fail('The video renderer is not configured.', 503);

  // The claim: a second start finds the status changed and neither renders nor charges.
  asset = { ...asset, quality: asset.status === 'held' ? asset.quality : null };
  const { data: claimed } = await db.from('creative_assets')
    .update({ status: 'rendering', started_at: new Date().toISOString(), render_ref: null, job_id: null, error: null, credits_used: 0, quality: asset.quality })
    .eq('id', asset.id).eq('status', asset.status).select('id');
  if (!claimed?.length) return fail('This video changed while it was starting; read it again.', 409);

  // Clips of a film that never reached a post are still part of what it costs; once posted, they are on that post's bill.
  const kept = ready.film && !asset.social_post_id ? keptClipPrices(asset.layout, ready.film.film) : {};
  const keptCredits = Object.values(kept).reduce((a, b) => a + b, 0);
  if (ready.film && filmShotsToFilm(ready.film.film).length) {
    const waiting = { ...asset, credits_used: keptCredits, render_ref: null, layout: { ...asset.layout, speech_credits: 0, clip_paid: kept, clip_credits: keptCredits } };
    const { error: filmErr } = await db.from('creative_assets').update({ layout: waiting.layout, ...(ready.compliance ? { compliance: ready.compliance } : {}) }).eq('id', asset.id);
    if (filmErr) return giveUp(db, waiting, userId, `The film could not be started: ${filmErr.message}`);
    runInBackground(makeFilmClips(db, waiting, ready, jwt, userId), 'render-template-video:film');
    return jsonResponse({ success: true, status: 'rendering', stage: 'footage' });
  }
  const still = !ready.film && asset.layout.footage && !asset.layout.clip_url ? ready.photos.find((p) => !isVideoClip(p)) : null;
  if (!still) return renderStage(db, { ...asset, credits_used: 0, layout: { ...asset.layout, clip_credits: keptCredits, clip_paid: ready.film ? kept : undefined, speech_credits: 0 } }, ready, userId);
  const { layout: before } = asset;
  const waiting = { ...asset, credits_used: 0, render_ref: null, layout: { ...before, clip_of: still, ...ready.settings, ...ready.copy, voice_text: ready.voice?.text, voice: ready.voice?.voice, speech_credits: 0 } };
  const { error: layoutErr } = await db.from('creative_assets').update({ layout: waiting.layout, ...(ready.compliance ? { compliance: ready.compliance } : {}) }).eq('id', asset.id);
  if (layoutErr) return giveUp(db, waiting, userId, `The video could not be started: ${layoutErr.message}`);
  runInBackground(makeClip(db, waiting, ready, still, jwt, userId), 'render-template-video:clip');
  return jsonResponse({ success: true, status: 'rendering', stage: 'footage' });
}

async function renderStage(db: DbClient, asset: any, ready: Ready, userId: string): Promise<Response> {
  const clipCredits = Number(asset.layout.clip_credits ?? 0);
  let spent = clipCredits;
  const { template, copy, settings } = ready;
  const release = async (error: string, status: number) => {
    await db.from('creative_assets').update({ ...beforeTry(asset, error), credits_used: spent })
      .eq('id', asset.id).eq('status', 'rendering').is('render_ref', null);
    return fail(error, status);
  };

  const heard = await hear(db, asset, ready, userId);
  spent += heard.credits;
  if ('error' in heard) return release(heard.error, heard.status);
  const { speech } = heard;
  const film = ready.film ? timeVideoFilm(ready.film.film, ready.film.library.kinds, ready.tempo, speech, Boolean(ready.voice)) : null;
  const timed = timeVideoScene(ready.paced, ready.tempo, ready.clip?.seconds ?? null, ready.voice && speech && !film ? speech.seconds : null);
  const late = film ? film.problem : timed.problem;
  if (late) return release(late, 400);
  const seconds = film?.duration ?? videoDuration(timed.scene, timed.tempo);
  const at = film?.speechAt ?? (speech ? videoSpeechAt(speech) : 0);
  const { signed, ...drawn } = ready.spec;
  const spec = film ? { ...drawn, duration: seconds, shots: film.shots.map((s) => ({ ...s, photos: s.photos.map((p) => signed.get(p) ?? p) })) } : { ...ready.spec, scene: timed.scene, tempo: timed.tempo, captions: speech?.captions.map((c) => ({ ...c, at: c.at + at, end: c.end + at, ...(c.starts ? { starts: c.starts.map((t) => t + at) } : {}) })) };
  const compliance = heard.compliance ?? ready.compliance;

  const debit = await debitExternalServiceCredits(db, userId, VIDEO_TEMPLATE_SERVICE, OPERATION, 1, { plan_id: asset.plan_id, asset_id: asset.id }, asset.workspace_id);
  if (!debit.success) {
    const broke = /insufficient|member_limit_exceeded/i.test(debit.error ?? '');
    return release(broke ? 'Not enough credits to make this video.' : `The video could not be charged: ${debit.error}`, broke ? 402 : 503);
  }

  try {
    const { font, ...scene } = spec;
    // Drawing 3D takes our two processors over a minute, so it goes to the larger machine.
    const res = await askRenderer((await renderers(db)).filter((r) => !r.own || !ready.model), '/render', {
      html: film ? videoFilmHtml(scene, font) : videoPageHtml(scene, font, ready.model), width: spec.width, height: spec.height, fps: VIDEO_FPS, duration: seconds, three: Boolean(ready.model),
      sound: settings.sound, music: settings.music === VIDEO_MUSIC_NONE ? null : settings.music, music_gain: VIDEO_MUSIC_GAIN,
      clips: [...new Set(ready.photos.filter(isVideoClip))], speech: speech?.url ?? null, speech_at: at,
    }, 60_000);
    const job = await res.json().catch(() => null);
    if (!res.ok || !job?.id) throw new Error(`the renderer refused the job (${res.status})`);
    const { error } = await db.from('creative_assets').update({
      render_ref: job.id, credits_used: spent + debit.credits_debited, model_used: 'template',
      layout: {
        template: template.slug, ...(ready.film ? { film: ready.film.film, clip_paid: asset.layout.clip_paid, clip_credits: clipCredits } : {}), ...settings, ...copy, ...(ready.model ? { model: ready.model } : {}), ...(ready.map ? { map: ready.map } : {}), ...(ready.focus ? { focus: ready.focus } : {}),
        ...(ready.voice ? { voice_text: ready.voice.text, voice: ready.voice.voice } : {}), ...(speech ? { speech, speech_credits: heard.credits } : {}),
        ...(asset.layout.photos ? { photos: asset.layout.photos } : {}), ...(asset.layout.shape_of ? { shape_of: asset.layout.shape_of } : {}), ...(asset.layout.opening_of ? { opening_of: asset.layout.opening_of } : {}),
        ...(asset.layout.footage ? { footage: asset.layout.footage } : {}), ...(asset.layout.clip_url ? { clip_url: asset.layout.clip_url, clip_of: asset.layout.clip_of, clip_credits: clipCredits } : {}),
      },
      duration_seconds: Math.round(seconds), ...(compliance ? { compliance } : {}),
    }).eq('id', asset.id);
    if (error) throw new Error(error.message);
    return jsonResponse({ success: true, status: 'rendering', credits_used: spent + debit.credits_debited });
  } catch (e) {
    await refundCredits(db, userId, asset.workspace_id, debit.credits_debited, OPERATION, { plan_id: asset.plan_id, asset_id: asset.id });
    return release(`The video could not be started: ${(e as Error).message}`, 502);
  }
}

async function photosOf(db: DbClient, asset: any): Promise<string[]> {
  if (asset.layout.photos) return asset.layout.photos;
  const { data: images, error } = await db.from('creative_assets').select('output_url')
    .eq('plan_id', asset.plan_id).eq('group_key', asset.group_key).eq('kind', 'image').eq('status', 'done');
  if (error) throw new Error(error.message);
  return [...new Set([...(images ?? []).map((i) => i.output_url), ...(asset.reference_image_urls ?? [])].filter(Boolean))] as string[];
}

/** The same video in other shapes: one row each, made again when the original changes, and never put on the post by itself. */
async function shapes(db: DbClient, asset: any, plan: any, ratios: unknown, userId: string, jwt: string, caller: DbClient | null): Promise<Response> {
  if (asset.layout.shape_of) return fail('Make the other shapes from the original video.', 400);
  if ((asset.layout.footage && !asset.layout.clip_url) || (asset.layout.film && filmShotsToFilm(filmOf(asset.layout)!).length)) return fail('Make this video first; the other shapes use its moving background.', 409);
  const wanted = CREATIVE_ASPECT_RATIOS.filter((r) => Array.isArray(ratios) && ratios.includes(r) && r !== (asset.aspect_ratio ?? '9:16'));
  if (!wanted.length) return fail('Choose at least one other shape.', 400);
  const { data: rows, error } = await db.from('creative_assets').select(ASSET).eq('plan_id', asset.plan_id).order('position');
  if (error) return fail(error.message, 500);
  let position = Math.max(...(rows ?? []).map((r) => r.position));
  const started: string[] = [];
  const problems: string[] = [];
  const { photos: _p, shape_of: _s, clip_credits: _c, clip_paid: _d, speech_credits: _v, ...rest } = asset.layout;
  const layout = { ...rest, shape_of: asset.id, ...(rest.film ? {} : { photos: await photosOf(db, asset) }) };
  for (const ratio of wanted) {
    let row: any = (rows ?? []).find((r) => (r.layout as any)?.shape_of === asset.id && r.aspect_ratio === ratio);
    if (row?.status === 'rendering') continue;
    if (row) {
      row = { ...row, layout };
    } else {
      position += 1;
      const { data: made, error: addErr } = await db.from('creative_assets').insert({
        plan_id: asset.plan_id, workspace_id: asset.workspace_id, position, group_key: asset.group_key, kind: 'video', channel: asset.channel,
        prompt: asset.prompt, aspect_ratio: ratio, layout, model: asset.model, product_id: asset.product_id, project_id: asset.project_id, duration_seconds: asset.duration_seconds,
        reference_image_urls: asset.reference_image_urls, estimated_credits: asset.estimated_credits, compliance: asset.compliance, cover_at: asset.cover_at,
      }).select(ASSET).single();
      if (addErr) { problems.push(`${ratio}: ${addErr.message}`); break; }
      row = made;
    }
    const res = await start(db, row, plan, { settings: asset.layout, copy: asset.layout }, userId, jwt, caller);
    if (res.ok) { started.push(ratio); continue; }
    const why = String((await res.json()).error);
    problems.push(`${ratio}: ${why}`);
    const { error: noteErr } = await db.from('creative_assets').update({ status: 'failed', error: why }).eq('id', row.id).eq('status', 'planned');
    if (noteErr) problems.push(`${ratio}: ${noteErr.message}`);
    if (res.status === 402) break;
  }
  if (!started.length && problems.length) return fail(problems.join(' '), 409);
  return jsonResponse({ success: true, started, problems });
}

async function coachSubject(db: DbClient, asset: any): Promise<CoachSubject | string> {
  const [template, plan, product] = await Promise.all([
    db.from('creative_video_templates').select('scene, required, default_style, default_music').eq('slug', String(asset.layout.template)).eq('is_active', true).maybeSingle(),
    db.from('creative_plans').select('brief, language, website_id').eq('id', asset.plan_id).maybeSingle(),
    asset.product_id ? db.from('products').select('name, description').eq('id', asset.product_id).maybeSingle() : { data: null, error: null },
  ]);
  const failed = template.error ?? plan.error ?? product.error;
  if (failed) return `The video could not be read: ${failed.message}`;
  if (!template.data) return 'This video\'s template was withdrawn.';
  const brand = await loadBrandContext(db, asset.workspace_id, plan.data?.website_id ?? null);
  if (brand.status === 'unavailable') return `The brand voice could not be read: ${brand.error}`;
  return {
    scene: template.data.scene as unknown as VideoScene, required: template.data.required, layout: asset.layout, settings: cleanVideoSettings(asset.layout, template.data.default_style, template.data.default_music),
    prompt: asset.prompt, channel: asset.channel, seconds: asset.duration_seconds, language: plan.data?.language ?? null, brief: plan.data?.brief ?? null, product: product.data, brand,
  };
}

async function critique(db: DbClient, asset: any, userId: string): Promise<Response> {
  if (asset.layout.shape_of) return fail('Ask about the original video.', 400);
  if (asset.status !== 'done' || !asset.output_url) return fail('This video is not finished yet.', 409);
  const before = asVideoCritique(asset.critique);
  const state = videoCritiqueState(before, asset.output_url);
  if (state === 'current') return jsonResponse({ success: true, critique: before, credits_used: 0 });
  if (state === 'spent') return fail('This video was already improved once. Another round changes taste, not quality; edit it yourself if something still bothers you.', 409);
  const subject = await coachSubject(db, asset);
  if (typeof subject === 'string') return fail(subject, 409);
  let stills: Array<{ at: number; jpeg: Uint8Array }>;
  try {
    stills = await Promise.all(critiqueSeconds(Number(asset.duration_seconds ?? 10)).map(async (at) => ({ at, jpeg: await takeStill(db, asset.output_url, at) })));
  } catch (e) { return fail(`The video could not be watched: ${(e as Error).message}.`, 502); }
  const told = await critiqueVideo(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, subject, stills);
  if (!told.ok) return fail(told.error, told.outOfCredits ? 402 : 503);
  const kept = { ...told.value, video_url: asset.output_url, checked_at: new Date().toISOString(), apply_credits: told.value.change ? await estimateServiceCredits(db, VIDEO_TEMPLATE_SERVICE) : null };
  const { error } = await db.from('creative_assets').update({ critique: kept }).eq('id', asset.id);
  if (error) return fail(`The note could not be saved: ${error.message}`, 500);
  return jsonResponse({ success: true, critique: kept });
}

async function applyCritique(db: DbClient, asset: any, plan: any, userId: string, jwt: string, caller: DbClient | null): Promise<Response> {
  const note = asVideoCritique(asset.critique);
  if (!note?.change || videoCritiqueState(note, asset.output_url) !== 'current') return fail('There is no change waiting for this video.', 409);
  const change = { [note.change.field]: note.change.value };
  const res = await start(db, asset, plan, { copy: { ...cleanVideoCopy(asset.layout), ...change }, settings: { ...asset.layout, ...change } }, userId, jwt, caller);
  if (!res.ok) return res;
  const { error } = await db.from('creative_assets').update({ critique: { ...note, applied_at: new Date().toISOString() } }).eq('id', asset.id);
  if (error) console.error('[render-template-video] critique not stamped:', error.message);
  return res;
}

async function openings(db: DbClient, asset: any, plan: any, userId: string): Promise<Response> {
  if (asset.layout.shape_of) return fail('Choose the first line on the original video.', 400);
  if (plan.compliance?.verdict === 'blocked') return fail('This plan was blocked by the compliance review. Propose a corrected plan instead.', 409);
  const subject = await coachSubject(db, asset);
  if (typeof subject === 'string') return fail(subject, 409);
  if (videoOpeningAt(subject.scene) == null) return fail('This design prints no first line of its own.', 409);
  const written = await writeVideoOpenings(db, { userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, subject);
  if (!written.ok) return fail(written.error, written.outOfCredits ? 402 : 503);
  const kept = { written_at: new Date().toISOString(), lines: written.value };
  const { error } = await db.from('creative_assets').update({ openings: kept }).eq('id', asset.id);
  if (error) return fail(`The lines could not be saved: ${error.message}`, 500);
  return jsonResponse({ success: true, openings: kept, now: cleanVideoCopy(asset.layout).headline ?? null });
}

async function useOpenings(db: DbClient, asset: any, plan: any, asked: unknown, userId: string, jwt: string, caller: DbClient | null): Promise<Response> {
  if (asset.layout.shape_of) return fail('Choose the first line on the original video.', 400);
  const now = cleanVideoCopy(asset.layout).headline ?? null;
  const offered = new Set([...(asVideoOpenings(asset.openings)?.lines ?? []).map((l) => l.text), now].filter(Boolean));
  const chosen = [...new Set(Array.isArray(asked) ? asked.filter((l): l is string => offered.has(l)) : [])];
  if (!chosen.length || chosen.length > 2) return fail('Choose one or two of the offered lines.', 400);
  const own = now && chosen.includes(now) ? now : chosen[0];
  const second = chosen.find((l) => l !== own) ?? null;
  if (own === now && !second) return fail('The video already opens with this line.', 409);

  const planned = asset.status === 'planned' && plan.status === 'draft' && plan.compliance?.verdict !== 'blocked';
  if (!planned && asset.status !== 'done' && asset.status !== 'failed') return fail('Wait until this video is finished.', 409);
  const { data: rows, error } = await db.from('creative_assets').select('id, position, group_key, kind, status, layout').eq('plan_id', asset.plan_id);
  if (error) return fail(error.message, 500);
  if (second && (rows ?? []).some((r) => (r.layout as any)?.opening_of === asset.id && (r.layout as any)?.headline === second)) return fail('There is already a video that opens with this line.', 409);
  if (second && !asset.layout.photos && (rows ?? []).some((r) => r.group_key === asset.group_key && r.kind === 'image' && r.status !== 'done')) {
    return fail('The picture of this post is not made yet. Make the video first, then a second one with another first line.', 409);
  }

  if (own !== now) {
    if (planned) {
      const { data: saved, error: saveErr } = await db.from('creative_assets').update({ layout: { ...asset.layout, headline: own } }).eq('id', asset.id).eq('status', 'planned').select('id');
      if (saveErr || !saved?.length) return fail(`The line was not saved: ${saveErr?.message ?? 'the video changed'}`, 409);
    } else {
      const res = await start(db, asset, plan, { copy: { ...cleanVideoCopy(asset.layout), headline: own }, settings: asset.layout }, userId, jwt, caller);
      if (!res.ok) return res;
    }
  }
  if (!second) return jsonResponse({ success: true, started: planned ? 0 : 1, planned });

  const { clip_credits: _c, speech_credits: _v, ...layout } = asset.layout;
  const position = Math.max(...(rows ?? []).map((r) => r.position)) + 1;
  const { data: made, error: addErr } = await db.from('creative_assets').insert({
    plan_id: asset.plan_id, workspace_id: asset.workspace_id, position, group_key: `${asset.group_key.slice(0, 32)}-${position}`, kind: 'video', channel: asset.channel, prompt: asset.prompt,
    aspect_ratio: asset.aspect_ratio, layout: { ...layout, headline: planned ? second : now ?? second, opening_of: asset.id, photos: await photosOf(db, asset) }, model: asset.model, product_id: asset.product_id,
    project_id: asset.project_id, duration_seconds: asset.duration_seconds, reference_image_urls: asset.reference_image_urls, compliance: asset.compliance ?? undefined, cover_at: asset.cover_at,
    estimated_credits: planned || (layout.footage && !layout.clip_url) ? asset.estimated_credits : await estimateServiceCredits(db, VIDEO_TEMPLATE_SERVICE) ?? asset.estimated_credits,
  }).select(ASSET).single();
  if (addErr) return fail(`The second video was not added: ${addErr.message}`, 500);
  if (planned) return jsonResponse({ success: true, started: 0, planned });
  const res = await start(db, made, plan, { copy: { ...cleanVideoCopy(asset.layout), headline: second }, settings: asset.layout }, userId, jwt, caller);
  if (res.ok) return jsonResponse({ success: true, started: own === now ? 1 : 2, planned });
  const why = String((await res.json()).error);
  const { error: dropErr } = await db.from('creative_assets').delete().eq('id', made.id).eq('status', 'planned');
  if (dropErr) console.error('[render-template-video] unused second video left behind:', dropErr.message);
  return fail(own === now ? why : `The first video is being made, the second was not: ${why}`, res.status);
}

Deno.serve(withApiLogging('render-template-video', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  let body: Body;
  try { body = await req.json(); } catch { return fail('Invalid JSON', 400); }
  if (!body.asset_id || !/^[0-9a-f-]{36}$/i.test(body.asset_id)) return fail('asset_id is required.', 400);
  if (!body.action || !ACTIONS.includes(body.action)) return fail(`action must be one of ${ACTIONS.join(', ')}.`, 400);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return fail(auth.error || 'Unauthorized', authFailureStatus(auth));
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;

  const { data: asset } = await db.from('creative_assets').select(ASSET).eq('id', body.asset_id).maybeSingle();
  if (!asset || !(await userHasWorkspaceCapability(db, auth.userId, asset.workspace_id, CAPABILITY))) return fail('Not found', 404);
  const ent = await assertEntitled(db, asset.workspace_id, MODULE_SLUG);
  if (!ent.ok) return ent.response;
  if (asset.kind === 'video' && (body.action === 'cover' || body.action === 'use_on_post')) {
    const check = asVideoQuality(asset.quality);
    const held = asset.status === 'held' && body.action === 'use_on_post';
    if ((asset.status !== 'done' && !held) || !asset.output_url) return fail('This video is not finished yet.', 409);
    if (check?.verdict === 'checking') return fail('This video is still being checked. Try again in a minute.', 409);
    try {
      if (body.action === 'use_on_post') {
        const cover = asset.cover_url ? { url: asset.cover_url, at: Number(asset.cover_at ?? 0) } : null;
        const postId = await attachToPost(db, asset, asset.output_url, held ? Number(asset.credits_used ?? 0) : 0, auth.userId, cover);
        if (held) {
          const { error } = await db.from('creative_assets').update({ status: 'done', error: null, social_post_id: postId }).eq('id', asset.id).eq('status', 'held');
          if (error) throw new Error(`the video was not marked as used: ${error.message}`);
        }
        return jsonResponse({ success: true, post_id: postId });
      }
      const at = Number(body.cover_at);
      if (!Number.isFinite(at) || at < 0 || at > 60) return fail('cover_at is a second of the video.', 400);
      const cover = await makeCover(db, asset, asset.output_url, Math.round(at * 100) / 100);
      const { error } = await db.from('social_posts').update(onPost(cover)).eq('workspace_id', asset.workspace_id).eq('video_url', asset.output_url).eq('status', 'draft');
      if (error) throw new Error(`the draft post was not updated: ${error.message}`);
      return jsonResponse({ success: true, cover_url: cover.url });
    } catch (e) { return fail(`Not saved: ${(e as Error).message}.`, 502); }
  }
  if (asset.kind !== 'video' || !(asset.layout as any)?.template) return fail('Only a video made from a template is rendered here.', 400);
  if (body.action === 'status') return collect(db, asset, auth.userId);
  if ((asset.layout as any).film && ['critique', 'apply_critique', 'openings', 'use_openings'].includes(body.action)) return fail('A Premium film is checked when it is made; change its script instead.', 400);
  if (body.action === 'critique') return critique(db, asset, auth.userId);

  const { data: plan } = await db.from('creative_plans').select('id, status, compliance')
    .eq('id', asset.plan_id).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (!plan) return fail('Not found', 404);
  const jwt = req.headers.get('Authorization') ?? '';
  const caller = auth.supabaseAsUser ?? null;
  if (body.action === 'save_film') return (asset.layout as any).film ? saveFilm(db, asset, plan, body, caller) : fail('This video is not a film.', 400);
  if (body.action === 'apply_critique') return applyCritique(db, asset, plan, auth.userId, jwt, caller);
  if (body.action === 'openings') return openings(db, asset, plan, auth.userId);
  if (body.action === 'use_openings') return useOpenings(db, asset, plan, body.lines, auth.userId, jwt, caller);
  if (body.action === 'shapes') return shapes(db, asset, plan, body.ratios, auth.userId, jwt, caller);
  return start(db, asset, plan, body, auth.userId, jwt, caller);
}));
