/** social-research — public Instagram research through the workspace's own connected account, plus A/B tests (#555). */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { creditsForUnit, debitOrRefuse, getServicePricing } from '../_shared/credit-utils.ts';
import { refundCredits } from '../_shared/credit-reserve.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { generateStructuredWithClaude, transcribeAudioWithGemini, z } from '../_shared/ai-client.ts';
import { fetchBinaryGuarded } from '../_shared/fetch-image.ts';
import { ensureZernioSecrets, zernioApi, zernioKey } from '../_shared/zernio.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import {
  cleanHandle, cleanTag, creatorRead, hashtagPosts, ReadError, videoUrlOf, type ResearchPost,
} from '../_shared/social-research/instagram.ts';
import {
  EXPERIMENT_CHECKPOINT_HOURS, EXPERIMENT_WINNER_METRICS,
} from '../_shared/social-research/vocabulary.generated.ts';

const MODULES = ['social-media', 'social-research'] as const;
const WRITE_CAPABILITY = 'marketing.seo';
const DECODE_SERVICE = 'social-research-decode';
const DECODE_OP = 'social_research_decode';
const TRANSCRIPT_OP = 'social_research_transcript';
/** Gemini takes at most 20 MB inline. */
const MAX_VIDEO_BYTES = 18 * 1024 * 1024;
const ANALYSIS_MODEL = 'claude-haiku-5-5';
const CHECKPOINTS = EXPERIMENT_CHECKPOINT_HOURS;
const WINNER_METRICS: readonly string[] = EXPERIMENT_WINNER_METRICS;

type Caller = { userId: string; workspaceId: string; userDb: DbClient };
// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;

const DECODE_SCHEMA = z.object({
  hook: z.object({ text: z.string(), technique: z.string() }),
  tension: z.string(),
  payoff: z.string(),
  beats: z.array(z.string()).max(12),
  why_it_works: z.array(z.string()).max(6),
  reusable_template: z.string(),
  call_to_action: z.string().nullable(),
  limits: z.string().nullable(),
});

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => jsonResponse({ success: false, error, ...extra }, status);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** The workspace an action runs in comes from the records it names; every named record must sit in that one workspace. */
async function workspaceOf(db: DbClient, body: Body): Promise<string | null> {
  const named: [string, unknown][] = [
    ['social_research_posts', body.post_id], ['social_tracked_creators', body.creator_id], ['social_post_experiments', body.experiment_id],
  ];
  const found = new Set<string>();
  for (const [table, id] of named) {
    if (id === undefined || id === null) continue;
    if (typeof id !== 'string') return null;
    const { data } = await db.from(table).select('workspace_id').eq('id', id).maybeSingle();
    if (!data?.workspace_id) return null;
    found.add(data.workspace_id as string);
  }
  if (found.size > 1) return null;
  if (found.size === 1) return [...found][0];
  return typeof body.workspace_id === 'string' ? body.workspace_id : null;
}

async function config(db: DbClient): Promise<Record<string, number>> {
  const { data, error } = await db.from('social_research_config').select('key, value');
  if (error) throw new Error(`Could not read the research settings: ${error.message}`);
  return Object.fromEntries((data ?? []).map((r: { key: string; value: number }) => [r.key, Number(r.value)]));
}

/** The workspace's connected Instagram accounts; the reads run on one of them. */
async function instagramAccounts(db: DbClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await db.from('social_accounts').select('zernio_account_id')
    .eq('workspace_id', workspaceId).eq('platform', 'instagram').eq('is_active', true).order('connected_at');
  if (error) throw new Error(`Could not read the connected accounts: ${error.message}`);
  return (data ?? []).map((r: { zernio_account_id: string | null }) => r.zernio_account_id).filter((id): id is string => !!id);
}

async function reader(db: DbClient, workspaceId: string): Promise<string[] | Response> {
  const accounts = await instagramAccounts(db, workspaceId);
  if (!accounts.length) return fail('Connect an Instagram business account first, with the Facebook option.', 409, { code: 'instagram_not_connected' });
  await ensureZernioSecrets(db);
  if (!zernioKey()) return fail('Social accounts are not set up on this platform.', 503);
  return accounts;
}

function readFailed(e: unknown): Response {
  if (!(e instanceof ReadError)) throw e;
  const status = { facebook_login_needed: 409, hashtag_limit: 429, not_found: 404, upstream: 502 }[e.kind];
  return fail(e.message, status, { code: e.kind, status: 'collector_failed' });
}

async function refund(db: DbClient, c: Caller, service: string, op: string, reason: string): Promise<void> {
  const pricing = await getServicePricing(db, service);
  const credits = pricing ? creditsForUnit(pricing as Parameters<typeof creditsForUnit>[0], 1) : 0;
  await refundCredits(db, c.userId, c.workspaceId, credits, op, { reason, service });
}

async function storePosts(
  db: DbClient, workspaceId: string, posts: ResearchPost[], source: 'search' | 'creator', query: string | null, creatorId: string | null,
): Promise<string[]> {
  const { data, error } = await db.rpc('upsert_social_research_posts', {
    p_workspace_id: workspaceId, p_rows: posts, p_source: source, p_query: query, p_creator_id: creatorId,
  });
  if (error) throw new Error(`Could not store the posts: ${error.message}`);
  return ((data ?? []) as unknown[]).map(String);
}

async function handleSearch(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const tag = typeof body.query === 'string' ? cleanTag(body.query) : null;
  if (!tag) return fail('query must be one hashtag: letters, numbers or _', 400);
  const accounts = await reader(db, c.workspaceId);
  if (accounts instanceof Response) return accounts;
  try {
    const found = await hashtagPosts(accounts, tag);
    const ids = await storePosts(db, c.workspaceId, found.posts, 'search', tag, null);
    return jsonResponse({
      success: true,
      data: { status: 'ok', hashtag: tag, found: found.posts.length, post_ids: ids, hashtags_used_7_days: found.tags_used, hashtags_limit_7_days: found.tags_limit },
    });
  } catch (e) {
    return readFailed(e);
  }
}

async function syncCreator(db: DbClient, c: Caller, creatorId: string, handle: string): Promise<Response> {
  const accounts = await reader(db, c.workspaceId);
  if (accounts instanceof Response) return accounts;
  const cfg = await config(db);
  try {
    const { profile, posts } = await creatorRead(accounts, handle, Math.max(5, Math.min(cfg.creator_posts ?? 25, 25)));
    const ids = await storePosts(db, c.workspaceId, posts, 'creator', null, creatorId);
    const { error } = await db.from('social_tracked_creators').update({
      handle: profile.handle, display_name: profile.display_name, followers: profile.followers, following: profile.following,
      posts_count: profile.posts_count, avatar_url: profile.avatar_url, bio: profile.bio,
      sync_status: 'ok', sync_error: null, last_synced_at: new Date().toISOString(),
    }).eq('id', creatorId).eq('workspace_id', c.workspaceId);
    if (error) throw new Error(`Could not record the creator: ${error.message}`);
    return jsonResponse({ success: true, data: { status: 'ok', creator_id: creatorId, handle: profile.handle, followers: profile.followers, posts_read: ids.length } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from('social_tracked_creators').update({ sync_status: 'failed', sync_error: message.slice(0, 300) }).eq('id', creatorId).eq('workspace_id', c.workspaceId);
    return readFailed(e);
  }
}

async function handleTrackCreator(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const handle = typeof body.handle === 'string' ? cleanHandle(body.handle) : null;
  if (!handle) return fail('An Instagram handle is required', 400);
  const accounts = await reader(db, c.workspaceId);
  if (accounts instanceof Response) return accounts;
  const { data: existing } = await db.from('social_tracked_creators').select('id')
    .eq('workspace_id', c.workspaceId).eq('platform', 'instagram').ilike('handle', handle).maybeSingle();
  let creatorId = existing?.id as string | undefined;
  if (!creatorId) {
    const { data, error } = await db.from('social_tracked_creators')
      .insert({ workspace_id: c.workspaceId, platform: 'instagram', handle, created_by: c.userId }).select('id').single();
    if (error) throw new Error(`Could not track the creator: ${error.message}`);
    creatorId = data.id as string;
  }
  return syncCreator(db, c, creatorId, handle);
}

async function handleRefreshCreator(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data } = await db.from('social_tracked_creators').select('id, handle').eq('id', body.creator_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!data) return fail('Creator not found', 404);
  return syncCreator(db, c, data.id, data.handle);
}

type StoredPost = { external_id: string; author_handle: string | null; search_query: string | null; caption: string | null; transcript: string | null; transcript_method: string | null };

/** The spoken words when the video can be had, else the written caption; the method is recorded. */
async function transcriptFor(db: DbClient, c: Caller, accounts: string[], post: StoredPost): Promise<{ transcript: string | null; method: 'ai' | 'caption_fallback' | 'failed' }> {
  if (post.transcript && post.transcript_method === 'ai') return { transcript: post.transcript, method: 'ai' };
  const systemPrompt = await loadPrompt(db, 'tool', TRANSCRIPT_OP);
  try {
    const url = await videoUrlOf(accounts, post);
    if (url) {
      const { bytes, mimeType } = await fetchBinaryGuarded(url, { maxBytes: MAX_VIDEO_BYTES, contentTypePrefix: 'video/', timeoutMs: 45_000 });
      const { output } = await transcribeAudioWithGemini(bytes, mimeType || 'video/mp4', {
        systemPrompt, instruction: 'Transcribe what is said in this video.', task: TRANSCRIPT_OP, userId: c.userId, workspaceId: c.workspaceId, maxTokens: 6000,
      });
      const spoken = output.trim();
      if (spoken && !/^\[no speech\]$/i.test(spoken)) return { transcript: spoken.slice(0, 20_000), method: 'ai' };
    }
  } catch (e) {
    console.warn('[social-research] spoken words not read:', e instanceof Error ? e.message : String(e));
  }
  return { transcript: null, method: post.caption ? 'caption_fallback' : 'failed' };
}

async function handleDecode(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data: post } = await db.from('social_research_posts')
    .select('id, platform, external_id, url, caption, author_handle, search_query, views, likes, comments, transcript, transcript_method')
    .eq('id', body.post_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!post) return fail('Post not found', 404);
  const accounts = await reader(db, c.workspaceId);
  if (accounts instanceof Response) return accounts;
  const system = await loadPrompt(db, 'tool', 'social_research_decode');

  const refusal = await debitOrRefuse(db, c.userId, DECODE_SERVICE, DECODE_OP, 1, { post_id: post.id }, c.workspaceId);
  if (refusal) return new Response(refusal, { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  const failed = async (reason: string, status: number, extra: Record<string, unknown> = {}) => {
    await refund(db, c, DECODE_SERVICE, DECODE_OP, reason);
    await db.from('social_research_posts').update({ decode_status: 'failed', decode_error: reason.slice(0, 300), ...extra }).eq('id', post.id).eq('workspace_id', c.workspaceId);
    return fail(reason, status, { status: 'failed' });
  };

  let spoken: Awaited<ReturnType<typeof transcriptFor>>;
  try {
    spoken = await transcriptFor(db, c, accounts, post as StoredPost);
  } catch (e) {
    await refund(db, c, DECODE_SERVICE, DECODE_OP, 'transcript_failed');
    throw e;
  }
  if (spoken.method === 'failed') {
    return failed('This post has no caption, and its spoken words could not be read.', 422, { transcript_method: 'failed' });
  }

  const language = text(body.language, 40) ?? 'English';
  const prompt = [
    `Write in ${language}.`,
    spoken.transcript ? 'A spoken transcript is available.' : 'No spoken transcript exists for this post; only its written caption.',
    '<post_data>',
    JSON.stringify({
      platform: post.platform, creator: post.author_handle, views: post.views, likes: post.likes, comments: post.comments,
      caption: post.caption, transcript: spoken.transcript,
    }),
    '</post_data>',
  ].join('\n');
  try {
    const { output } = await generateStructuredWithClaude(prompt, DECODE_SCHEMA, {
      model: ANALYSIS_MODEL, systemPrompt: system, maxTokens: 2500, task: DECODE_OP, userId: c.userId, workspaceId: c.workspaceId,
    });
    const { error } = await db.from('social_research_posts').update({
      transcript: spoken.transcript, transcript_method: spoken.method,
      decode: output, decode_status: 'ok', decode_error: null, decoded_at: new Date().toISOString(),
    }).eq('id', post.id).eq('workspace_id', c.workspaceId);
    if (error) throw new Error(`Could not store the decode: ${error.message}`);
    return jsonResponse({ success: true, data: { status: 'ok', post_id: post.id, url: post.url, transcript_method: spoken.method, decode: output } });
  } catch (e) {
    return failed(`The post could not be decoded: ${e instanceof Error ? e.message : String(e)}`, 502, { transcript_method: spoken.method });
  }
}

async function handleExperimentCreate(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const name = text(body.name, 120);
  const metric = typeof body.winner_metric === 'string' ? body.winner_metric : 'engagement_rate';
  if (!name || typeof body.post_a_id !== 'string' || typeof body.post_b_id !== 'string' || body.post_a_id === body.post_b_id) {
    return fail('name and two different posts (post_a_id, post_b_id) are required', 400);
  }
  if (!WINNER_METRICS.includes(metric)) return fail(`winner_metric must be one of: ${WINNER_METRICS.join(', ')}`, 400);
  const { data: posts } = await db.from('social_posts').select('id').eq('workspace_id', c.workspaceId).in('id', [body.post_a_id, body.post_b_id]);
  if ((posts ?? []).length !== 2) return fail('Both posts must be social posts of this workspace.', 404);
  const { data, error } = await db.from('social_post_experiments').insert({
    workspace_id: c.workspaceId, name, hypothesis: text(body.hypothesis, 500), winner_metric: metric,
    post_a_id: body.post_a_id, post_b_id: body.post_b_id, created_by: c.userId,
  }).select('id').single();
  if (error) throw new Error(`Could not create the test: ${error.message}`);
  return jsonResponse({ success: true, data: { experiment_id: data.id } });
}

/** Takes the reading each variant is due: the latest checkpoint it has passed and not yet recorded. */
async function handleExperimentRead(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data: ex } = await db.from('social_post_experiments').select('id, post_a_id, post_b_id, status').eq('id', body.experiment_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!ex) return fail('Test not found', 404);
  const { data: posts } = await db.from('social_posts').select('id, zernio_post_id, status, published_at').eq('workspace_id', c.workspaceId).in('id', [ex.post_a_id, ex.post_b_id]);
  const { data: done } = await db.from('social_experiment_readings').select('variant, checkpoint_hours, status').eq('experiment_id', ex.id);
  const taken: { variant: string; checkpoint_hours: number; status: string; note?: string }[] = [];
  if (ex.status === 'open') await ensureZernioSecrets(db);

  for (const variant of ['a', 'b'] as const) {
    const post = (posts ?? []).find((p: { id: string }) => p.id === (variant === 'a' ? ex.post_a_id : ex.post_b_id));
    if (ex.status !== 'open' || !post?.published_at || !post.zernio_post_id) continue;
    const hours = (Date.now() - Date.parse(post.published_at)) / 3_600_000;
    const read = new Set((done ?? []).filter((r: { variant: string; status: string }) => r.variant === variant && r.status === 'ok')
      .map((r: { checkpoint_hours: number }) => r.checkpoint_hours));
    const due = [...CHECKPOINTS].reverse().find((cp) => hours >= cp && !read.has(cp));
    if (!due) continue;
    const row: Record<string, unknown> = {
      experiment_id: ex.id, workspace_id: c.workspaceId, variant, checkpoint_hours: due,
      hours_since_publish: Math.round(hours * 10) / 10, captured_at: new Date().toISOString(),
    };
    try {
      const resp = await zernioApi('GET', `/analytics?postId=${encodeURIComponent(post.zernio_post_id)}`);
      const a = resp?.analytics;
      if (!a || typeof a !== 'object') throw new Error('Zernio returned no analytics for this post yet.');
      // A metric the channel did not report stays null: unknown, not zero.
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      Object.assign(row, {
        status: 'ok', error: null, impressions: n(a.impressions), reach: n(a.reach), likes: n(a.likes), comments: n(a.comments),
        shares: n(a.shares), saves: n(a.saves), clicks: n(a.clicks), engagement_rate: n(a.engagementRate),
      });
    } catch (e) {
      Object.assign(row, { status: 'collector_failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
    }
    const { error } = await db.from('social_experiment_readings').upsert(row, { onConflict: 'experiment_id,variant,checkpoint_hours' });
    if (error) throw new Error(`Could not record the reading: ${error.message}`);
    taken.push({ variant, checkpoint_hours: due, status: String(row.status), note: row.error ? String(row.error) : undefined });
  }
  const { data: results, error } = await c.userDb.rpc('get_social_experiments', { p_workspace_id: c.workspaceId, p_experiment_id: ex.id });
  if (error) throw new Error(`Could not read the results: ${error.message}`);
  return jsonResponse({ success: true, data: { readings_taken: taken, experiment: Array.isArray(results) ? results[0] ?? null : null } });
}

Deno.serve(withApiLogging('social-research', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  let body: Body;
  try { body = await req.json(); } catch { return fail('Invalid JSON', 400); }
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return fail(auth.error || 'Unauthorized', 401);
  const workspaceId = await workspaceOf(db, body);
  if (!workspaceId || !(await userHasWorkspaceCapability(db, auth.userId, workspaceId, WRITE_CAPABILITY))) {
    return fail('Not found', 404);
  }
  for (const slug of MODULES) {
    const ent = await assertEntitled(db, workspaceId, slug);
    if (!ent.ok) return ent.response;
  }
  const userDb = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  }) as DbClient;
  const c: Caller = { userId: auth.userId, workspaceId, userDb };

  switch (body.action) {
    case 'status': return jsonResponse({ success: true, data: { connected: (await instagramAccounts(db, workspaceId)).length > 0 } });
    case 'search': return handleSearch(db, c, body);
    case 'track_creator': return handleTrackCreator(db, c, body);
    case 'refresh_creator': return handleRefreshCreator(db, c, body);
    case 'decode': return handleDecode(db, c, body);
    case 'save': {
      const { error } = await db.from('social_research_posts').update({ saved: body.saved !== false }).eq('id', body.post_id).eq('workspace_id', workspaceId);
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data: { post_id: body.post_id, saved: body.saved !== false } });
    }
    case 'list_posts': {
      const { data, error } = await userDb.rpc('get_social_research_posts', {
        p_workspace_id: workspaceId, p_platform: null,
        p_source: null, p_creator_id: typeof body.creator_id === 'string' ? body.creator_id : null,
        p_saved: body.saved === true ? true : null, p_search: text(body.search, 80), p_limit: 500,
      });
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data });
    }
    case 'list_creators': {
      const { data, error } = await userDb.from('social_tracked_creators').select('*').eq('workspace_id', workspaceId).order('followers', { ascending: false, nullsFirst: false });
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data: { creators: data ?? [] } });
    }
    case 'experiment_create': return handleExperimentCreate(db, c, body);
    case 'experiment_read': return handleExperimentRead(db, c, body);
    case 'experiment_close': {
      const { error } = await db.from('social_post_experiments').update({ status: 'closed', closed_at: new Date().toISOString() }).eq('id', body.experiment_id).eq('workspace_id', workspaceId);
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data: { experiment_id: body.experiment_id, status: 'closed' } });
    }
    case 'list_experiments': {
      const { data, error } = await userDb.rpc('get_social_experiments', { p_workspace_id: workspaceId, p_experiment_id: null });
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data: { experiments: data ?? [] } });
    }
    default:
      return fail('Unknown action. Available: status, search, track_creator, refresh_creator, decode, save, list_posts, list_creators, experiment_create, experiment_read, experiment_close, list_experiments', 400);
  }
}));
