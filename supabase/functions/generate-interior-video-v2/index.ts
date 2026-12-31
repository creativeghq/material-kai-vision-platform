/** generate-interior-video-v2 */

import type { DbClient } from '../_shared/supabase-client.ts';
import { createClient } from '@supabase/supabase-js';
import { replicateToken } from '../_shared/replicate-token.ts';
import { probeReplicateAccount } from '../_shared/replicate-account.ts';
import { corsHeaders } from '../_shared/cors.ts';
import {
  generateVideoWithGeminiOmni,
  generateVideoWithWan,
  generateVideoWithSeedance,
  generateVideoWithH3Max,
  generateVideoWithRay,
  readFalVideo,
  H3MAX_ENDPOINT,
} from '../_shared/ai-client.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { resolveOutputPath, isPlatformGeneratedImage, type SessionPathCtx } from '../_shared/storage-paths.ts';
import { getServicePricing } from '../_shared/credit-utils.ts';
import { authenticate, isCronAuthorized, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { fetchBinaryGuarded } from '../_shared/fetch-image.ts';
import { assertSafeUrl, SSRFError } from '../_shared/ssrf-guard.ts';
import { captureException } from '../_shared/sentry.ts';
import { assertEditableSource } from '../_shared/image-edit-gate.ts';
import {
  CREDIT_COSTS, MAX_DURATION_SECONDS, MODEL_PROVIDER, TYPE_MODEL_PREFERENCE,
  type VideoModel, type VideoType,
} from '../_shared/video-models.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

// The budget tier stays VACANT until a replacement is verified against a funded account
// (issue #4 Phase 5): the last occupant 404'd upstream and hard-failed every call.
type AspectRatio = '16:9' | '9:16' | '1:1';



// Resolution tier per Wan model id. The id carries the tier because the RATE differs
// 4x across them, so the tier has to be part of what gets priced, not a free parameter.
const WAN_RESOLUTION: Partial<Record<VideoModel, '480P' | '720P' | '1080P'>> = {
  'wan-3.0-480p':  '480P',
  'wan-3.0-720p':  '720P',
  'wan-3.0-1080p': '1080P',
};

/** Same shape, same reason: the tier IS the rate, so it cannot be a free parameter. */
const SEEDANCE_RESOLUTION: Partial<Record<VideoModel, '480P' | '720P'>> = {
  'seedance-2.5-480p': '480P',
  'seedance-2.5-720p': '720P',
};

/**
 * And again for H3 Max. Unlike `@ai-sdk/minimax`, whose one-value `resolution` enum made
 * 768P unreachable and forced every call to 2K, fal takes the tier as a real parameter —
 * so it has to be priced rather than left free.
 */
const H3MAX_RESOLUTION: Partial<Record<VideoModel, '480P' | '768P'>> = {
  'h3-max-768p': '768P',
  'h3-max-480p': '480P',
};

/** And again for Ray, where 720p -> 1080p is a 4x jump in rate. */
const RAY_RESOLUTION: Partial<Record<VideoModel, '720p' | '1080p'>> = {
  'ray-3.2-720p':  '720p',
  'ray-3.2-1080p': '1080p',
};



const TYPE_MODEL_MAP: Record<VideoType, VideoModel> = Object.fromEntries(
  Object.entries(TYPE_MODEL_PREFERENCE).map(([type, models]) => [type, models[0]]),
) as Record<VideoType, VideoModel>;

/** Verdicts that mean a call cannot succeed. A timeout or a provider 5xx is not one: that call is tried and refunded. */
const BLOCKING_PROBE_STATUS = new Set(['not_configured', 'auth_failed', 'credit_exhausted', 'not_found']);

/** Providers whose credential is deployed, read from the registry the health agent already stamps.
 *  On a read failure every provider is treated as usable: the registry must never become a
 *  second way for video to stop working. */
async function usableVideoProviders(db: DbClient): Promise<Set<string> | null> {
  try {
    const { data, error } = await db
      .from('generation_models')
      .select('provider, last_probe_status')
      .eq('capability', 'video')
      .eq('enabled', true);
    if (error || !data?.length) return null;
    const usable = new Set<string>();
    const rows = data as Array<{ provider: string; last_probe_status: string | null }>;
    for (const row of rows) {
      if (row.last_probe_status && !BLOCKING_PROBE_STATUS.has(row.last_probe_status)) usable.add(row.provider);
    }
    // The stored verdict is up to an hour old, and an account topped up since is not exhausted: ask again.
    if (!usable.has('replicate') && rows.some((r) => r.provider === 'replicate' && r.last_probe_status === 'credit_exhausted')) {
      const verdict = await probeReplicateAccount(await replicateToken());
      if (!verdict || !BLOCKING_PROBE_STATUS.has(verdict.status)) usable.add('replicate');
      if (verdict?.status === 'ok') {
        const { error: healErr } = await db.from('generation_models')
          .update({ last_probe_at: new Date().toISOString(), last_probe_status: 'ok', last_probe_error: null })
          .eq('provider', 'replicate').eq('last_probe_status', 'credit_exhausted');
        if (healErr) console.warn('[generate-interior-video-v2] could not clear the stale credit verdict:', healErr.message);
      }
    }
    return usable;
  } catch {
    return null;
  }
}

const REPLICATE_MODELS: Record<string, string> = {
  'kling-v4.0': 'kwaivgi/kling-v4.0',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function uploadVideoToStorage(
  supabase: DbClient,
  videoData: string | ArrayBuffer | Uint8Array,
  jobId: string,
  isBase64 = false,
  ctx: Partial<SessionPathCtx> = {},
): Promise<string> {
  const path = resolveOutputPath(ctx, 'videos/v2', `${jobId}.mp4`);
  let bytes: Uint8Array;

  if (isBase64 && typeof videoData === 'string') {
    bytes = Uint8Array.from(atob(videoData), c => c.charCodeAt(0));
  } else if (typeof videoData === 'string') {
    // Download the provider's output through the shared guard (#364 EX-7). This was a bare
    // `fetch(videoData)` with no SSRF guard, no `res.ok` check and no size cap: a redirect or an
    // error page came back as bytes, went into the bucket as `video/mp4`, and was handed to the
    // user as their finished video. 200 MB ceiling — a 10s clip is single-digit MB.
    bytes = (await fetchBinaryGuarded(videoData, {
      maxBytes: 200 * 1024 * 1024,
      contentTypePrefix: 'video/',
      timeoutMs: 45_000,
    })).bytes;
  } else {
    bytes = new Uint8Array(videoData);
  }

  const { error } = await supabase.storage
    .from('generation-images')
    .upload(path, bytes, { contentType: 'video/mp4', upsert: true });

  if (error) throw new Error(`Storage upload failed: ${error.message}`);

  const { data } = supabase.storage.from('generation-images').getPublicUrl(path);
  return data.publicUrl;
}

async function createReplicatePrediction(
  model: string,
  input: Record<string, unknown>,
): Promise<{ id: string }> {
  const token = await replicateToken();
  const res = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: 'POST',
    headers: {
      'Authorization': `Token ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ input }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Replicate ${model} error ${res.status}: ${text}`);
  }
  return await res.json();
}

async function pollReplicate(
  predictionId: string,
  // Edge function hard limit is ~60s. We leave ~15s margin for setup/teardown.
  // If the prediction isn't done in time we return 'processing' and the client
  // polls generation_videos.replicate_prediction_id (already persisted).
  timeoutMs = 45_000,
): Promise<{ status: string; output?: string | string[]; error?: string }> {
  const start = Date.now();
  const url = `https://api.replicate.com/v1/predictions/${predictionId}`;

  const token = await replicateToken();
  while (Date.now() - start < timeoutMs) {
    await new Promise(r => setTimeout(r, 5000));
    const res = await fetch(url, { headers: { 'Authorization': `Token ${token}` } });
    const data = await res.json() as { status: string; output?: string | string[]; error?: string };
    if (data.status === 'succeeded' || data.status === 'failed') return data;
  }

  return { status: 'processing' };
}


/** The inline poll owns a job for its first minute; collecting earlier finishes it twice. */
const COLLECT_AFTER_MS = 2 * 60_000;

/**
 * The failed status is the claim and the refund follows it, so a job is refunded at most once
 * whichever path (inline catch, collector) reaches it first.
 */
async function failAndRefund(
  db: DbClient,
  job: { id: string; user_id: string; workspace_id: string | null; model: string; credits_used: number | null; video_type?: string | null },
  failure: string,
  actionUrl: string,
): Promise<boolean> {
  const { data: marked, error } = await db.from('generation_videos')
    .update({ status: 'failed', error_message: failure, completed_at: new Date().toISOString() })
    .eq('id', job.id).eq('status', 'processing').select('id');
  if (error) {
    console.error(`[generate-interior-video-v2] job ${job.id} could not be marked failed; not refunded yet`, error);
    return false;
  }
  if (!marked?.length) return false;
  const { error: refundErr } = await db.rpc('refund_credits', {
    p_user_id: job.user_id, p_amount: job.credits_used ?? 0,
    p_operation_type: 'interior_video_generation_v2_refund',
    p_description: `Refund: ${job.model} generation failed`, p_workspace_id: job.workspace_id ?? null,
  });
  if (refundErr) {
    await captureException(new Error(`video job ${job.id} failed but its refund did not land: ${refundErr.message}`), {
      tags: { area: 'billing', operation: 'interior_video_generation_v2_refund' },
      extra: { job_id: job.id, workspace_id: job.workspace_id, credits: job.credits_used },
    });
  }
  emitFlowEvent('video_generation_failed', {
    user_id: job.user_id, workspace_id: job.workspace_id, type: 'video_failed', action_url: actionUrl,
    title: 'Video generation failed',
    body: refundErr
      ? 'Something went wrong generating your video. The refund could not be applied automatically; support has been alerted.'
      : 'Something went wrong generating your video. Any credits used have been refunded.',
    job_id: job.id, video_type: job.video_type,
  }).catch(() => {});
  return true;
}

interface ProviderJob { status: 'pending' | 'missing' | 'done'; url?: string | null; failure?: string | null }

async function readProviderJob(job: Record<string, any>): Promise<ProviderJob> {
  if (job.fal_request_id) {
    const state = await readFalVideo(H3MAX_ENDPOINT, job.fal_request_id);
    if (state.status === 'succeeded') return { status: 'done', url: state.url };
    if (state.status === 'failed') return { status: 'done', failure: state.error };
    return { status: state.status === 'missing' ? 'missing' : 'pending' };
  }
  const res = await fetch(`https://api.replicate.com/v1/predictions/${job.replicate_prediction_id}`, {
    headers: { 'Authorization': `Token ${await replicateToken()}` },
  });
  if (!res.ok) {
    await res.body?.cancel();
    return { status: res.status === 404 ? 'missing' : 'pending' };
  }
  const pred = await res.json() as { status: string; output?: string | string[]; error?: string };
  if (pred.status === 'succeeded') return { status: 'done', url: Array.isArray(pred.output) ? pred.output[0] : pred.output };
  if (pred.status === 'failed' || pred.status === 'canceled') return { status: 'done', failure: pred.error || `Provider reported ${pred.status}` };
  return { status: 'pending' };
}

/** Finish jobs that outran the inline poll. Runs from pg_cron; the claim makes it single-shot per job. */
async function collectVideoJobs(db: DbClient): Promise<Record<string, number>> {
  const counts = { checked: 0, completed: 0, failed: 0, pending: 0 };

  const { data: jobs, error } = await db.from('generation_videos')
    .select('id, user_id, workspace_id, model, video_type, duration_s, credits_used, replicate_prediction_id, fal_request_id, social_post_id, collect_claimed_at')
    .eq('status', 'processing')
    .or('replicate_prediction_id.not.is.null,fal_request_id.not.is.null')
    .in('model', [...Object.keys(REPLICATE_MODELS), ...Object.keys(H3MAX_RESOLUTION)])
    .lt('created_at', new Date(Date.now() - COLLECT_AFTER_MS).toISOString())
    .limit(20);
  if (error) throw error;
  for (const job of (jobs ?? []) as Array<Record<string, any>>) {
    counts.checked++;
    const found = await readProviderJob(job);
    // The provider no longer knows the job: it will never finish, so waiting holds the credits forever.
    if (found.status === 'missing') {
      if (await failAndRefund(db, job as any, 'The provider no longer has this generation.', '/agent-hub')) counts.failed++;
      continue;
    }
    if (found.status === 'pending') { counts.pending++; continue; }

    // Claim: a second collector running at the same time finds the lease taken and moves on.
    const lease = new Date(Date.now() - 5 * 60_000).toISOString();
    const { data: claimed } = await db.from('generation_videos')
      .update({ collect_claimed_at: new Date().toISOString() })
      .eq('id', job.id).eq('status', 'processing')
      .or(`collect_claimed_at.is.null,collect_claimed_at.lt.${lease}`)
      .select('id');
    if (!claimed?.length) continue;

    const rawUrl = found.url;
    let videoUrl: string | null = null;
    let failure = found.failure ?? null;
    if (rawUrl) {
      try {
        videoUrl = await uploadVideoToStorage(db, rawUrl, job.id, false, { userId: job.user_id });
      } catch (e) {
        failure = `The finished video could not be stored: ${e instanceof Error ? e.message : String(e)}`;
      }
    } else if (!failure) {
      failure = 'The model returned no usable video';
    }

    if (!videoUrl) {
      if (await failAndRefund(db, job as any, failure ?? 'The model returned no usable video', '/agent-hub')) counts.failed++;
      continue;
    }

    try {
      const pricing = await getServicePricing(db, job.model);
      const units = pricing?.unit === 'second' ? (job.duration_s || 1) : 1;
      const rawCostUsd = pricing ? pricing.cost_per_unit * units : null;
      const { error: usageErr } = await db.from('ai_usage_logs').insert({
        user_id: job.user_id, workspace_id: job.workspace_id ?? null,
        operation_type: 'interior_video_generation_v2', model_name: job.model, api_provider: MODEL_PROVIDER[job.model as VideoModel],
        credits_debited: job.credits_used ?? 0, raw_cost_usd: rawCostUsd,
        billed_cost_usd: rawCostUsd === null ? null : rawCostUsd * pricing!.markup_multiplier,
        markup_multiplier: pricing?.markup_multiplier ?? null,
        metadata: { success: true, model: job.model, video_type: job.video_type, billing_type: 'per_unit', units, unit: pricing?.unit ?? null, collected_by: 'cron' },
      });
      if (usageErr) throw usageErr;
    } catch (usageErr) {
      console.error('[generate-interior-video-v2] collect: ai_usage_logs insert FAILED', usageErr);
      await captureException(usageErr instanceof Error ? usageErr : new Error(String((usageErr as { message?: string })?.message ?? usageErr)), {
        tags: { area: 'billing', operation: 'interior_video_generation_v2' },
        extra: { job_id: job.id, workspace_id: job.workspace_id ?? null },
        fingerprint: ['ai-usage-log-write-failed', 'interior_video_generation_v2'],
      });
    }

    const { data: done, error: doneErr } = await db.from('generation_videos')
      .update({ status: 'completed', video_url: videoUrl, completed_at: new Date().toISOString() })
      .eq('id', job.id).eq('status', 'processing').select('id');
    if (doneErr || !done?.length) {
      if (doneErr) console.error(`[generate-interior-video-v2] collect: job ${job.id} stored but not marked completed`, doneErr);
      continue;
    }

    if (job.social_post_id) {
      const { data: post } = await db.from('social_posts').select('credits_used, credits_breakdown').eq('id', job.social_post_id).maybeSingle();
      if (post) {
        const { error: attachErr } = await db.from('social_posts').update({
          video_url: videoUrl,
          credits_used: (post.credits_used || 0) + (job.credits_used || 0),
          credits_breakdown: { ...(post.credits_breakdown || {}), video: job.credits_used || 0 },
        }).eq('id', job.social_post_id);
        if (attachErr) console.error(`[generate-interior-video-v2] collect: job ${job.id} not attached to its post`, attachErr);
      }
    }

    emitFlowEvent('video_generation_completed', {
      user_id: job.user_id, workspace_id: job.workspace_id, type: 'video_ready', action_url: videoUrl,
      title: 'Your video is ready!', body: `Your ${String(job.video_type ?? 'interior').replace(/_/g, ' ')} video has been generated successfully.`,
      job_id: job.id, video_type: job.video_type,
    }).catch(() => {});
    counts.completed++;
  }
  return counts;
}

Deno.serve(withApiLogging('generate-interior-video-v2', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ success: false, error: 'Method not allowed' }, 405);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Auth: accept service role key (internal agent-chat call) OR user JWT
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  const body = await req.json();

  if (body?.action === 'collect') {
    if (!isCronAuthorized(req)) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);
    return jsonResponse({ success: true, ...(await collectVideoJobs(supabase)) });
  }

  let userId: string;
  let keyWorkspaceId: string | null | undefined;
  const isServiceCall = token === supabaseServiceKey && !!body.user_id;

  if (isServiceCall) {
    // Internal server-to-server call (from agent-chat edge function)
    userId = body.user_id;
  } else {
    const auth = await authenticate(req, { requireUser: true });
    if (!auth.success || !auth.userId) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
    userId = auth.userId;
    keyWorkspaceId = auth.apiKey ? auth.apiKey.workspace_id : undefined;
  }

  const {
    source_image_url,
    video_type = 'walkthrough' as VideoType,
    model: requestedModel,
    prompt,
    aspect_ratio = '16:9' as AspectRatio,
    duration_seconds = 8,
    workspace_id,
    conversation_id,
    before_image_url,
    // Extra images held CONSISTENT across the clip — the product itself, its finish,
    // the room it goes in — which is the whole reason a generated interior is usable
    // as a sales asset rather than a plausible lookalike. Wan and Seedance take them;
    // Omni, Ray and H3 Max do not.
    reference_image_urls,
    last_frame_url,
    generate_audio,
  } = body;

  // Invariant 1 (#364 EX-1). `workspace_id` comes from the body and then routes the debit,
  // stamps `generation_videos` and stamps the `ai_usage_logs` row that this tenant's admins
  // read through `is_workspace_admin(workspace_id)`. 404, not 403 — no id enumeration.
  if (!isServiceCall && workspace_id && (
    (keyWorkspaceId !== undefined && workspace_id !== keyWorkspaceId)
    || !(await userHasWorkspaceCapability(supabase, userId, workspace_id, ['agent.use', 'moodboards.use', 'projects.use'])))) {
    return jsonResponse({ success: false, error: 'Not found' }, 404);
  }

  // Only the FAILED notification uses this: a finished run links the file, because the chat
  // holds the clip only if the browser stayed open to persist the message.
  const conversationUrl = conversation_id ? `/agent-hub?conversation=${conversation_id}` : '/agent-hub';

  if (!source_image_url) {
    return jsonResponse({ success: false, error: 'source_image_url is required' }, 400);
  }

  // Capped at 19 so the first frame plus the references cannot exceed Wan's 20-reference
  // ceiling. Truncating here rather than at the provider keeps the SSRF loop bounded too.
  const referenceUrls: string[] = Array.isArray(reference_image_urls)
    ? reference_image_urls.filter((u: unknown): u is string => typeof u === 'string' && !!u).slice(0, 19)
    : [];

  // Invariant 7 (#364 EX-7). These URLs are handed to Replicate / Omni / Kling, which fetch them
  // from THEIR network — and the Omni and Kling branches also make us fetch them ourselves. A
  // provider fetching an internal address on our behalf is the same primitive as fetching it
  // here, so validate before either happens rather than at whichever call site fetches first.
  try {
    await assertSafeUrl(source_image_url, { allowSchemes: ['https:'] });
    if (before_image_url) await assertSafeUrl(before_image_url, { allowSchemes: ['https:'] });
    if (last_frame_url) await assertSafeUrl(last_frame_url, { allowSchemes: ['https:'] });
    // Every reference is a URL a caller chose and a provider will fetch, so each one
    // needs the guard — the loop is the point, not a formality (invariant 7).
    for (const refUrl of referenceUrls) {
      await assertSafeUrl(refUrl, { allowSchemes: ['https:'] });
    }
  } catch (e) {
    // Do not echo the URL or the upstream status — that makes the error a response oracle.
    return jsonResponse(
      { success: false, error: e instanceof SSRFError ? `Rejected image URL: ${e.message}` : 'Invalid image URL' },
      400,
    );
  }

  // The clip's LAST frame, and the one place `before_image_url` becomes real.
  const endFrameUrl: string | undefined =
    last_frame_url || (video_type === 'before_after' ? before_image_url : undefined) || undefined;

  // Resolve model. `requestedModel` is client-supplied, so reject an unknown key
  // here rather than letting it flow on: CREDIT_COSTS[unknown] is undefined, which
  // debits `undefined` credits, writes credits_used=undefined onto generation_videos,
  // and only fails much later at the provider switch — refunding undefined.
  const requestedOrDefault: VideoModel = requestedModel || TYPE_MODEL_MAP[video_type as VideoType] || 'gemini-omni-1.2-flash-1080p';
  if (typeof CREDIT_COSTS[requestedOrDefault] !== 'number') {
    return jsonResponse({
      success: false,
      error: `Unknown model '${requestedOrDefault}'. Supported: ${Object.keys(CREDIT_COSTS).join(', ')}`,
    }, 400);
  }

  // BEFORE the debit: this used to surface at the provider call, minutes and one debit later.
  const usableProviders = await usableVideoProviders(supabase);
  const canRun = (m: VideoModel) => !usableProviders || usableProviders.has(MODEL_PROVIDER[m]);

  let resolvedModel: VideoModel = requestedOrDefault;
  let substitutedFrom: VideoModel | null = null;

  if (!canRun(resolvedModel)) {
    if (requestedModel) {
      // An explicit pick is never swapped: a different clip is not what they asked for.
      return jsonResponse({
        success: false,
        code: 'model_not_configured',
        error: `'${resolvedModel}' is unavailable: no credential is deployed for ${MODEL_PROVIDER[resolvedModel]}. `
          + `Available now: ${Object.keys(CREDIT_COSTS).filter((m) => canRun(m as VideoModel)).join(', ') || 'none'}.`,
      }, 503);
    }
    const alternative = (TYPE_MODEL_PREFERENCE[video_type as VideoType] ?? []).find(canRun);
    if (!alternative) {
      return jsonResponse({
        success: false,
        code: 'no_video_provider_configured',
        error: `No provider for ${video_type.replace(/_/g, ' ')} videos can run right now. No credits have been charged.`,
      }, 503);
    }
    substitutedFrom = resolvedModel;
    resolvedModel = alternative;
    console.warn(`[generate-interior-video-v2] ${substitutedFrom} unavailable -> ${resolvedModel} for ${video_type}`);
  }

  // Invariant 9b: animating a document forges it as surely as editing it, so every supplied frame is checked before the debit.
  const suppliedImages = [...new Set([source_image_url, endFrameUrl, ...referenceUrls])].filter((u): u is string => !!u);
  const verdicts = await Promise.all(suppliedImages.map((url) => assertEditableSource(
    supabase, url, prompt ?? '', isPlatformGeneratedImage(url), userId, workspace_id ?? null,
  )));
  const refused = verdicts.find((v) => !v.allowed);
  if (refused) {
    console.warn(`[generate-interior-video-v2] refused (${refused.documentKind ?? 'unknown'}) user=${userId}`);
    return jsonResponse({ success: false, error: refused.message, refused: true }, 422);
  }

  const creditCost = CREDIT_COSTS[resolvedModel];

  // Clamped to the model's ceiling, and defended against a non-numeric or negative body value
  // (`Number('abc')` is NaN, and NaN silently defeats a bare Math.min). Everything downstream —
  // the provider call, the usage log, the stored record — uses this, never the raw body field.
  const requestedDuration = Number(duration_seconds);
  const clampedDuration = Number.isFinite(requestedDuration) && requestedDuration > 0
    ? Math.min(Math.round(requestedDuration), MAX_DURATION_SECONDS[resolvedModel])
    : Math.min(8, MAX_DURATION_SECONDS[resolvedModel]);

  // Ray takes Luma's two priced durations only. Snapped HERE so `generation_videos.duration_s`
  // and `ai_usage_logs` record the clip actually made, not the requested 8.
  const durationSeconds = RAY_RESOLUTION[resolvedModel]
    ? (clampedDuration > 7 ? 10 : 5)
    : H3MAX_RESOLUTION[resolvedModel] ? Math.max(5, clampedDuration)
    : (resolvedModel === 'gemini-omni-1.2-flash-1080p' || resolvedModel === 'kling-v4.0') ? Math.max(3, clampedDuration) : clampedDuration;

  // This function debited credits per video but wrote NO ai_usage_logs row at all, so
  // interior video generation was absent from usage and cost reporting entirely — not a
  // null cost, no row. Kling/Wan rows are priced per SECOND, so units = actual duration.
  const logVideoUsage = async (actualSeconds: number) => {
    const key = resolvedModel;
    const pricing = await getServicePricing(supabase, key);
    if (!pricing) {
      console.warn(`[generate-interior-video-v2] no ai_model_pricing row for "${key}" — cost logged as null`);
    }
    const units = pricing?.unit === 'second' ? actualSeconds : 1;
    const rawCostUsd = pricing ? pricing.cost_per_unit * units : null;
    // Billing row: never throw (the credits are debited and the paid call already happened),
    // but never silent either. `.then(() => {}, () => {})` discarded the outcome — the
    // `stamp_job_refresh_cost` shape, where spend is charged to a tenant and reported against
    // nobody while every health signal stays green (#364 EX-14). try/catch covers both failure
    // modes: supabase-js RESOLVES with `{ error }` on an RLS denial and REJECTS on transport.
    try {
      const { error: usageErr } = await supabase.from('ai_usage_logs').insert({
        user_id: userId,
        workspace_id: workspace_id ?? null,
        operation_type: 'interior_video_generation_v2',
        model_name: key,
        credits_debited: creditCost,
        raw_cost_usd: rawCostUsd,
        billed_cost_usd: rawCostUsd === null ? null : rawCostUsd * pricing!.markup_multiplier,
        markup_multiplier: pricing?.markup_multiplier ?? null,
        metadata: {
          success: true, model: resolvedModel, video_type, billing_type: 'per_unit',
          units, unit: pricing?.unit ?? null,
        },
      });
      if (usageErr) throw usageErr;
    } catch (usageErr) {
      console.error('[generate-interior-video-v2] ai_usage_logs insert FAILED — spend is unattributed', usageErr);
      await captureException(
        usageErr instanceof Error ? usageErr : new Error(String((usageErr as { message?: string })?.message ?? usageErr)),
        {
          tags: { area: 'billing', operation: 'interior_video_generation_v2' },
          extra: { user_id: userId, workspace_id: workspace_id ?? null, credits: creditCost },
          fingerprint: ['ai-usage-log-write-failed', 'interior_video_generation_v2'],
        },
      );
    }
  };

  // ① Debit credits upfront
  const { data: debitData, error: debitError } = await supabase.rpc('debit_credits', {
    p_user_id: userId,
    p_amount: creditCost,
    p_operation_type: 'interior_video_generation_v2',
    p_description: `Interior video v2 (${resolvedModel}, ${video_type})`,
    p_metadata: { model: resolvedModel, video_type, duration_seconds: durationSeconds, aspect_ratio, workspace_id },
    p_workspace_id: workspace_id ?? null,
  });

  const debit = Array.isArray(debitData) ? debitData[0] : debitData;
  if (debitError || !debit?.success) {
    return jsonResponse({ success: false, error: debit?.error_message || 'Insufficient credits' }, 402);
  }

  // ② Create generation_videos record
  const { data: videoRecord, error: recordErr } = await supabase
    .from('generation_videos')
    .insert({
      user_id: userId,
      workspace_id,
      source_image_url,
      prompt,
      status: 'processing',
      model: resolvedModel,
      aspect_ratio,
      duration_s: durationSeconds,
      credits_used: creditCost,
      video_type,
      model_version: REPLICATE_MODELS[resolvedModel] || resolvedModel,
    })
    .select('id')
    .single();

  if (recordErr || !videoRecord) {
    await supabase.rpc('refund_credits', {
      p_user_id: userId,
      p_amount: creditCost,
      p_operation_type: 'interior_video_generation_v2_refund',
      p_description: 'Refund: failed to create generation record',
      p_workspace_id: workspace_id ?? null,
    });
    return jsonResponse({ success: false, error: 'Failed to create generation record' }, 500);
  }

  const jobId = videoRecord.id;
  const uploadCtx: Partial<SessionPathCtx> = { userId, conversationId: body.conversation_id };

  try {
    // ③ Generate video
    if (resolvedModel === 'gemini-omni-1.2-flash-1080p') {
      // Gemini Omni — 3-15s with native audio, so a prompt can describe what is heard.
      const omniResult = await generateVideoWithGeminiOmni(
        prompt || 'Professional interior design showcase video, smooth camera movement',
        {
          imageUrl: source_image_url,
          aspectRatio: aspect_ratio as '16:9' | '9:16' | '1:1',
          durationSeconds,
          task: 'interior_video_generation_v2',
          userId,
          workspaceId: workspace_id ?? undefined,
          // `logVideoUsage` below owns this call's ai_usage_logs row.
          logUsage: false,
        },
      );

      const videoUrl = await uploadVideoToStorage(supabase, omniResult.bytes, jobId, false, uploadCtx);
      await logVideoUsage(omniResult.durationSeconds);

      // This write is the ONLY record that the job finished, and the "your video is ready"
      // notification fires immediately after it. Discarding the result meant an RLS denial or a
      // transport blip left the row stuck on `processing` with a null video_url while the user
      // was told it was ready — they click through to nothing, and the job never resolves.
      // Throwing hands it to the catch below, which refunds and records a terminal `failed`:
      // less pleasant, but true, and recoverable (#347 audit).
      const { error: completeErr } = await supabase.from('generation_videos').update({
        status: 'completed',
        video_url: videoUrl,
        completed_at: new Date().toISOString(),
      }).eq('id', jobId);
      if (completeErr) throw completeErr;

      emitFlowEvent('video_generation_completed', {
        user_id: userId,
        workspace_id,
        type: 'video_ready',
        action_url: videoUrl,
        title: 'Your video is ready!',
        body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
        job_id: jobId,
        video_type,
      }).catch(() => {});

      return jsonResponse({
        success: true,
        job_id: jobId,
        video_url: videoUrl,
        model_used: resolvedModel,
        ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
        credits_used: creditCost,
        video_type,
        status: 'completed',
      });

    } else if (WAN_RESOLUTION[resolvedModel]) {
      // Wan3.0 — 30 seconds, scored in the same pass. `reference_urls` hold a specific
      // product in frame instead of a plausible lookalike, but wan3 will not accept them
      // ALONGSIDE a source frame, so the shared client drops them and says how many:
      // `references_dropped` below is that count, not a silence.
      const wanPrompt = prompt
        || 'Professional cinematic interior walkthrough, smooth continuous camera movement';

      const wanResult = await generateVideoWithWan(wanPrompt, {
        imageUrl: source_image_url,
        lastFrameUrl: endFrameUrl,
        references: referenceUrls.map((url) => ({ kind: 'image' as const, url })),
        durationSeconds,
        resolution: WAN_RESOLUTION[resolvedModel],
        aspectRatio: aspect_ratio as '16:9' | '9:16' | '1:1',
        generateAudio: generate_audio !== false,
        task: 'interior_video_generation_v2',
        userId,
        workspaceId: workspace_id ?? undefined,
        // `logVideoUsage` below owns this call's ai_usage_logs row. Before the move to
        // the provider both wrote one, so every Wan clip was counted twice in cost.
        logUsage: false,
      });

      const videoUrl = await uploadVideoToStorage(supabase, wanResult.bytes, jobId, false, uploadCtx);
      await logVideoUsage(wanResult.durationSeconds);

      const { error: completeErr } = await supabase.from('generation_videos').update({
        status: 'completed',
        video_url: videoUrl,
        completed_at: new Date().toISOString(),
      }).eq('id', jobId);
      if (completeErr) throw completeErr;

      emitFlowEvent('video_generation_completed', {
        user_id: userId,
        workspace_id,
        type: 'video_ready',
        action_url: videoUrl,
        title: 'Your video is ready!',
        body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
        job_id: jobId,
        video_type,
      }).catch(() => {});

      return jsonResponse({
        success: true,
        job_id: jobId,
        video_url: videoUrl,
        model_used: resolvedModel,
        ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
        credits_used: creditCost,
        video_type,
        duration_seconds: wanResult.durationSeconds,
        has_audio: wanResult.hasAudio,
        references_dropped: wanResult.referencesDropped,
        status: 'completed',
      });

    } else if (SEEDANCE_RESOLUTION[resolvedModel]) {
      // Seedance 2.5 (ByteDance) — 30 seconds in one pass, scored, with role-tagged
      // references. `last_frame_url` and `reference_urls` are the same inputs Wan takes;
      // the difference is that Ark receives them TAGGED (first_frame / last_frame /
      // reference_image) instead of as one undifferentiated list.
      const seedancePrompt = prompt
        || 'Professional cinematic interior walkthrough, smooth continuous camera movement';

      const seedanceResult = await generateVideoWithSeedance(seedancePrompt, {
        imageUrl: source_image_url,
        lastFrameUrl: endFrameUrl,
        referenceUrls: referenceUrls,
        durationSeconds,
        resolution: SEEDANCE_RESOLUTION[resolvedModel],
        aspectRatio: aspect_ratio as '16:9' | '9:16' | '1:1',
        generateAudio: generate_audio !== false,
        task: 'interior_video_generation_v2',
        userId,
        workspaceId: workspace_id ?? undefined,
        // `logVideoUsage` below writes the row for this call, with `credits_debited` and
        // `video_type` attached. Letting the shared client write one too would put TWO
        // rows in `ai_usage_logs` for one clip and double every cost view.
        logUsage: false,
      });

      // Bytes, not base64: a 30-second 720p clip is ~20 MB and base64 carries a third
      // more through an edge function that then has to decode it again.
      const videoUrl = await uploadVideoToStorage(supabase, seedanceResult.bytes, jobId, false, uploadCtx);
      await logVideoUsage(seedanceResult.durationSeconds);

      const { error: completeErr } = await supabase.from('generation_videos').update({
        status: 'completed',
        video_url: videoUrl,
        completed_at: new Date().toISOString(),
      }).eq('id', jobId);
      if (completeErr) throw completeErr;

      emitFlowEvent('video_generation_completed', {
        user_id: userId,
        workspace_id,
        type: 'video_ready',
        action_url: videoUrl,
        title: 'Your video is ready!',
        body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
        job_id: jobId,
        video_type,
      }).catch(() => {});

      return jsonResponse({
        success: true,
        job_id: jobId,
        video_url: videoUrl,
        model_used: resolvedModel,
        ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
        credits_used: creditCost,
        video_type,
        duration_seconds: seedanceResult.durationSeconds,
        has_audio: seedanceResult.hasAudio,
        status: 'completed',
      });

    } else if (RAY_RESOLUTION[resolvedModel]) {
      // Luma Ray3.2 — first/last frame interpolation and per-frame direction. Hands
      // back a presigned URL that expires in about an hour, so it goes straight into
      // `uploadVideoToStorage`, which is the one guarded download path.
      const rayPrompt = prompt
        || 'Professional cinematic interior walkthrough, smooth continuous camera movement';

      const rayResult = await generateVideoWithRay(rayPrompt, {
        imageUrl: source_image_url,
        lastFrameUrl: endFrameUrl,
        durationSeconds,
        resolution: RAY_RESOLUTION[resolvedModel],
        aspectRatio: aspect_ratio as '16:9' | '9:16' | '1:1',
        task: 'interior_video_generation_v2',
        userId,
        workspaceId: workspace_id ?? undefined,
        // `logVideoUsage` below owns this call's ai_usage_logs row.
        logUsage: false,
      });

      const videoUrl = await uploadVideoToStorage(supabase, rayResult.url, jobId, false, uploadCtx);
      await logVideoUsage(rayResult.durationSeconds);

      const { error: completeErr } = await supabase.from('generation_videos').update({
        status: 'completed',
        video_url: videoUrl,
        completed_at: new Date().toISOString(),
      }).eq('id', jobId);
      if (completeErr) throw completeErr;

      emitFlowEvent('video_generation_completed', {
        user_id: userId,
        workspace_id,
        type: 'video_ready',
        action_url: videoUrl,
        title: 'Your video is ready!',
        body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
        job_id: jobId,
        video_type,
      }).catch(() => {});

      return jsonResponse({
        success: true,
        job_id: jobId,
        video_url: videoUrl,
        model_used: resolvedModel,
        ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
        credits_used: creditCost,
        video_type,
        duration_seconds: rayResult.durationSeconds,
        status: 'completed',
      });

    } else if (resolvedModel === 'h3-max-768p' || resolvedModel === 'h3-max-480p') {
      // H3 Max — the reel model: 5-15s with stereo audio, rendered in seconds.
      //
      // It has no reference-image input at all (standard H3 took nine and dropped them
      // whenever a frame was present), so the client is told what was ignored rather
      // than left to wonder: `references_dropped` in the response is the count the
      // model never saw. Same for the ratio — this endpoint has no `aspect_ratio`
      // field, the frame decides, so a vertical reel needs a vertical source.
      const h3maxPrompt = prompt
        || 'Professional cinematic interior reel, smooth continuous camera movement';

      const h3maxResult = await generateVideoWithH3Max(h3maxPrompt, {
        imageUrl: source_image_url,
        lastFrameUrl: endFrameUrl,
        referenceUrls: referenceUrls,
        durationSeconds,
        resolution: H3MAX_RESOLUTION[resolvedModel],
        // Short enough that this request is done with the job before the collector may touch it.
        pollTimeoutMs: 60_000,
        onQueued: async (requestId) => {
          const { error: idErr } = await supabase.from('generation_videos').update({ fal_request_id: requestId }).eq('id', jobId);
          if (idErr) console.error(`[generate-interior-video-v2] job ${jobId}: fal request ${requestId} not saved`, idErr);
        },
        task: 'interior_video_generation_v2',
        userId,
        workspaceId: workspace_id ?? undefined,
        // `logVideoUsage` below owns this call's ai_usage_logs row.
        logUsage: false,
      });

      if (!h3maxResult.url) {
        return jsonResponse({
          success: true,
          job_id: jobId,
          async_job: true,
          model_used: resolvedModel,
          ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
          credits_used: creditCost,
          video_type,
          duration_seconds: h3maxResult.durationSeconds,
          references_dropped: h3maxResult.referencesDropped,
          status: 'processing',
          message: 'Video generation in progress. It is collected automatically and you are notified when it is ready.',
        });
      }

      const videoUrl = await uploadVideoToStorage(supabase, h3maxResult.url, jobId, false, uploadCtx);
      await logVideoUsage(h3maxResult.durationSeconds);

      const { error: completeErr } = await supabase.from('generation_videos').update({
        status: 'completed',
        video_url: videoUrl,
        completed_at: new Date().toISOString(),
      }).eq('id', jobId);
      if (completeErr) throw completeErr;

      emitFlowEvent('video_generation_completed', {
        user_id: userId,
        workspace_id,
        type: 'video_ready',
        action_url: videoUrl,
        title: 'Your video is ready!',
        body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
        job_id: jobId,
        video_type,
      }).catch(() => {});

      return jsonResponse({
        success: true,
        job_id: jobId,
        video_url: videoUrl,
        model_used: resolvedModel,
        ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
        credits_used: creditCost,
        video_type,
        duration_seconds: h3maxResult.durationSeconds,
        has_audio: h3maxResult.hasAudio,
        references_dropped: h3maxResult.referencesDropped,
        status: 'completed',
      });

    } else {
      // Replicate (Kling 4.0). It keeps the photo's own framing, so aspect_ratio is not sent.
      const replicateModel = REPLICATE_MODELS[resolvedModel];
      if (!replicateModel) throw new Error(`Unknown model: ${resolvedModel}`);
      const replicateInput: Record<string, unknown> = {
        start_image: source_image_url,
        prompt: prompt || 'Professional cinematic interior design video, smooth camera movement',
        duration: durationSeconds,
        resolution: '1080p',
        ...(endFrameUrl ? { end_image: endFrameUrl } : {}),
      };

      const prediction = await createReplicatePrediction(replicateModel, replicateInput);

      // Update record with prediction ID
      await supabase.from('generation_videos').update({
        replicate_prediction_id: prediction.id,
      }).eq('id', jobId);

      // Poll (50s budget — leave 10s for edge function overhead)
      const pollResult = await pollReplicate(prediction.id, 50_000);

      if (pollResult.status === 'succeeded') {
        const rawUrl = Array.isArray(pollResult.output) ? pollResult.output[0] : pollResult.output as string;
        const videoUrl = await uploadVideoToStorage(supabase, rawUrl, jobId, false, uploadCtx);
        await logVideoUsage(durationSeconds);

        // Same as the two branches above: the completion write is the only record the job
        // finished, and the "ready" notification fires straight after it.
        const { error: completeErr } = await supabase.from('generation_videos').update({
          status: 'completed',
          video_url: videoUrl,
          completed_at: new Date().toISOString(),
        }).eq('id', jobId);
        if (completeErr) throw completeErr;

        emitFlowEvent('video_generation_completed', {
          user_id: userId,
          workspace_id,
          type: 'video_ready',
          action_url: videoUrl,
          title: 'Your video is ready!',
          body: `Your ${video_type.replace(/_/g, ' ')} video has been generated successfully.`,
          job_id: jobId,
          video_type,
        }).catch(() => {});

        return jsonResponse({
          success: true,
          job_id: jobId,
          video_url: videoUrl,
          model_used: resolvedModel,
          ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
          credits_used: creditCost,
          video_type,
          status: 'completed',
        });

      } else if (pollResult.status === 'processing') {
        // Return async job for frontend polling
        return jsonResponse({
          success: true,
          job_id: jobId,
          async_job: true,
          prediction_id: prediction.id,
          model_used: resolvedModel,
          ...(substitutedFrom ? { substituted_from: substitutedFrom } : {}),
          credits_used: creditCost,
          video_type,
          status: 'processing',
          message: 'Video generation in progress. It is collected automatically and you are notified when it is ready.',
        });

      } else {
        throw new Error(pollResult.error || 'Replicate generation failed');
      }
    }

  } catch (err) {
    // An unmarked row stays `processing`; reconcile_stuck_generation_videos fails and refunds it later, once.
    await failAndRefund(supabase, {
      id: jobId, user_id: userId, workspace_id: workspace_id ?? null, model: resolvedModel,
      credits_used: creditCost, video_type,
    }, String(err), conversationUrl);

    console.error('[generate-interior-video-v2] Error:', err);
    return jsonResponse({ success: false, error: String(err) }, 500);
  }
}));
