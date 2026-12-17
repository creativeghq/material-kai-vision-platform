/** social-research — public Instagram / TikTok research on the workspace's own ScrapeCreators key, plus A/B tests (#555). */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { creditsForUnit, debitOrRefuse, getServicePricing } from '../_shared/credit-utils.ts';
import { refundCredits } from '../_shared/credit-reserve.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { generateStructuredWithClaude, z } from '../_shared/ai-client.ts';
import { ensureZernioSecrets, zernioApi } from '../_shared/zernio.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import {
  cleanHandle, creatorPosts, creatorProfile, creditBalance, platformOfUrl, postComments, postDetail, postTranscript,
  ProviderError, searchPosts, type Platform, type ResearchPost,
} from '../_shared/social-research/provider.ts';
import {
  COMMENT_TAGS, EXPERIMENT_CHECKPOINT_HOURS, EXPERIMENT_WINNER_METRICS, RESEARCH_PLATFORMS,
} from '../_shared/social-research/vocabulary.generated.ts';

const MODULES = ['social-media', 'social-research'] as const;
const WRITE_CAPABILITY = 'marketing.seo';
const DECODE_SERVICE = 'social-research-decode';
const DECODE_OP = 'social_research_decode';
const COMMENTS_SERVICE = 'social-research-comments';
const COMMENTS_OP = 'social_research_comments';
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

const COMMENTS_SCHEMA = z.object({
  labels: z.array(z.object({ i: z.number().int(), tags: z.array(z.enum(COMMENT_TAGS)).min(1) })),
  themes: z.array(z.object({ tag: z.enum(COMMENT_TAGS), label: z.string(), quote_index: z.number().int() })).max(12),
  ideas: z.array(z.string()).max(5),
});

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => jsonResponse({ success: false, error, ...extra }, status);
const isPlatform = (v: unknown): v is Platform => (RESEARCH_PLATFORMS as readonly unknown[]).includes(v);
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

/** The workspace's own key. There is no platform key to fall back to. */
async function providerKey(db: DbClient, workspaceId: string): Promise<string | Response> {
  const { data, error } = await db.rpc('social_research_credentials', { p_workspace_id: workspaceId });
  if (error) throw new Error(`Could not read the workspace key: ${error.message}`);
  if (typeof data === 'string' && data) return data;
  return fail('Social Research needs your own ScrapeCreators key. Connect it under Profile → Keys.', 409, { code: 'key_not_configured' });
}

async function providerFailure(db: DbClient, workspaceId: string, e: unknown): Promise<Response> {
  if (!(e instanceof ProviderError)) throw e;
  if (e.kind === 'bad_key' || e.kind === 'no_credits') {
    await db.from('workspace_social_research_credentials').update({ last_error: e.message.slice(0, 300) }).eq('workspace_id', workspaceId);
  }
  return fail(e.message, e.kind === 'not_found' ? 404 : 502, { code: e.kind, status: 'collector_failed' });
}

async function refund(db: DbClient, c: Caller, service: string, op: string, reason: string): Promise<void> {
  const pricing = await getServicePricing(db, service);
  const credits = pricing ? creditsForUnit(pricing as Parameters<typeof creditsForUnit>[0], 1) : 0;
  await refundCredits(db, c.userId, c.workspaceId, credits, op, { reason, service });
}

async function storePosts(
  db: DbClient, workspaceId: string, posts: ResearchPost[], source: 'search' | 'creator' | 'lookup', query: string | null, creatorId: string | null,
): Promise<string[]> {
  const { data, error } = await db.rpc('upsert_social_research_posts', {
    p_workspace_id: workspaceId, p_rows: posts, p_source: source, p_query: query, p_creator_id: creatorId,
  });
  if (error) throw new Error(`Could not store the posts: ${error.message}`);
  return ((data ?? []) as unknown[]).map(String);
}

async function handleCredentials(db: DbClient, c: Caller, body: Body): Promise<Response> {
  if (!(await userHasWorkspaceCapability(db, c.userId, c.workspaceId, 'workspace.manage'))) {
    return fail('Only a workspace owner or admin can change the ScrapeCreators key.', 403);
  }
  if (body.disconnect === true) {
    const { error } = await db.from('workspace_social_research_credentials').update({ enabled: false, updated_by: c.userId }).eq('workspace_id', c.workspaceId);
    if (error) throw new Error(`Could not disconnect: ${error.message}`);
    return jsonResponse({ success: true, data: { connected: false } });
  }
  const apiKey = String(body.api_key ?? '').trim();
  if (apiKey.length < 16) return fail('Paste the full ScrapeCreators API key.', 400);
  let credits: number | null;
  try {
    credits = await creditBalance(apiKey);
  } catch (e) {
    if (e instanceof ProviderError) return fail(e.message, 400, { code: e.kind });
    throw e;
  }
  const { error } = await db.rpc('social_research_store_credentials', {
    p_workspace_id: c.workspaceId, p_api_key: apiKey, p_user: c.userId, p_credits: credits,
  });
  if (error) throw new Error(`Could not save the key: ${error.message}`);
  return jsonResponse({ success: true, data: { connected: true, credits_remaining: credits } });
}

async function handleSearch(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const query = text(body.query, 120);
  if (!isPlatform(body.platform) || !query) return fail('platform (tiktok | instagram) and query are required', 400);
  const cfg = await config(db);
  const asNumber = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);
  const minViews = asNumber(body.min_views, cfg.default_min_views ?? 0);
  const minComments = asNumber(body.min_comments, cfg.default_min_comments ?? 0);
  const sinceDays = Math.max(1, Math.min(asNumber(body.since_days, cfg.default_since_days ?? 30), 365));
  const key = await providerKey(db, c.workspaceId);
  if (key instanceof Response) return key;

  let found: ResearchPost[];
  let pagesRead: number;
  try {
    ({ posts: found, pagesRead } = await searchPosts(key, body.platform, query, { sinceDays, pages: Math.max(1, Math.min(cfg.search_pages ?? 1, 5)) }));
  } catch (e) {
    return providerFailure(db, c.workspaceId, e);
  }
  const since = Date.now() - sinceDays * 86_400_000;
  // An unknown figure is not "under the minimum": Instagram's search returns no view count at all.
  const kept = found.filter((p) =>
    (p.views === null || p.views >= minViews)
    && (p.comments === null || p.comments >= minComments)
    && (p.posted_at === null || Date.parse(p.posted_at) >= since));
  const ids = await storePosts(db, c.workspaceId, kept, 'search', query, null);
  return jsonResponse({
    success: true,
    data: {
      status: 'ok', platform: body.platform, query, found: found.length, kept: kept.length, post_ids: ids,
      views_unknown: kept.filter((p) => p.views === null).length, provider_credits_used: pagesRead,
      filters: { min_views: minViews, min_comments: minComments, since_days: sinceDays },
    },
  });
}

async function syncCreator(db: DbClient, c: Caller, creatorId: string, platform: Platform, handle: string): Promise<Response> {
  const key = await providerKey(db, c.workspaceId);
  if (key instanceof Response) return key;
  const cfg = await config(db);
  try {
    const profile = await creatorProfile(key, platform, handle);
    const posts = await creatorPosts(key, platform, profile.handle, Math.max(5, Math.min(cfg.creator_posts ?? 30, 60)));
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
    return providerFailure(db, c.workspaceId, e);
  }
}

async function handleTrackCreator(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const handle = typeof body.handle === 'string' ? cleanHandle(body.handle) : null;
  if (!isPlatform(body.platform) || !handle) return fail('platform (tiktok | instagram) and a creator handle are required', 400);
  const { data: existing } = await db.from('social_tracked_creators').select('id')
    .eq('workspace_id', c.workspaceId).eq('platform', body.platform).ilike('handle', handle).maybeSingle();
  let creatorId = existing?.id as string | undefined;
  if (!creatorId) {
    const { data, error } = await db.from('social_tracked_creators')
      .insert({ workspace_id: c.workspaceId, platform: body.platform, handle, created_by: c.userId }).select('id').single();
    if (error) throw new Error(`Could not track the creator: ${error.message}`);
    creatorId = data.id as string;
  }
  return syncCreator(db, c, creatorId, body.platform, handle);
}

async function handleRefreshCreator(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data } = await db.from('social_tracked_creators').select('id, platform, handle').eq('id', body.creator_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!data) return fail('Creator not found', 404);
  return syncCreator(db, c, data.id, data.platform as Platform, data.handle);
}

async function handleLookup(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const url = text(body.url, 500);
  const platform = url ? platformOfUrl(url) : null;
  if (!url || !platform) return fail('url must be a public TikTok or Instagram post link', 400);
  const key = await providerKey(db, c.workspaceId);
  if (key instanceof Response) return key;
  try {
    const { post, transcript } = await postDetail(key, platform, url);
    if (!post) return fail('The provider returned that post in a shape we could not read.', 502, { status: 'collector_failed' });
    const [id] = await storePosts(db, c.workspaceId, [post], 'lookup', null, null);
    if (transcript) {
      const { error } = await db.from('social_research_posts').update({ transcript, transcript_method: 'captions' }).eq('id', id).eq('workspace_id', c.workspaceId);
      if (error) throw new Error(`Could not store the transcript: ${error.message}`);
    }
    return jsonResponse({ success: true, data: { status: 'ok', post_id: id } });
  } catch (e) {
    return providerFailure(db, c.workspaceId, e);
  }
}

/** Captions first, the provider's transcript next, the written caption last; the method is recorded. */
async function transcriptFor(
  key: string, post: { platform: Platform; url: string; caption: string | null; transcript: string | null; transcript_method: string | null },
): Promise<{ transcript: string | null; method: 'captions' | 'ai' | 'caption_fallback' | 'failed' }> {
  if (post.transcript && (post.transcript_method === 'captions' || post.transcript_method === 'ai')) {
    return { transcript: post.transcript, method: post.transcript_method };
  }
  if (post.platform === 'tiktok') {
    const native = await postDetail(key, 'tiktok', post.url).then((d) => d.transcript).catch(() => null);
    if (native) return { transcript: native, method: 'captions' };
  }
  const spoken = await postTranscript(key, post.platform, post.url).catch((e) => {
    if (e instanceof ProviderError && (e.kind === 'bad_key' || e.kind === 'no_credits')) throw e;
    return null;
  });
  if (spoken) return { transcript: spoken, method: 'ai' };
  return post.caption ? { transcript: null, method: 'caption_fallback' } : { transcript: null, method: 'failed' };
}

async function handleDecode(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data: post } = await db.from('social_research_posts')
    .select('id, platform, url, caption, author_handle, views, likes, comments, shares, duration_seconds, transcript, transcript_method')
    .eq('id', body.post_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!post) return fail('Post not found', 404);
  const key = await providerKey(db, c.workspaceId);
  if (key instanceof Response) return key;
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
    spoken = await transcriptFor(key, post as Parameters<typeof transcriptFor>[1]);
  } catch (e) {
    await refund(db, c, DECODE_SERVICE, DECODE_OP, 'provider_failed');
    return providerFailure(db, c.workspaceId, e);
  }
  if (spoken.method === 'failed') {
    return failed('This post has no spoken transcript and no caption to decode.', 422, { transcript_method: 'failed' });
  }

  const language = text(body.language, 40) ?? 'English';
  const prompt = [
    `Write in ${language}.`,
    spoken.transcript ? 'A spoken transcript is available.' : 'No spoken transcript exists for this post; only its written caption.',
    '<post_data>',
    JSON.stringify({
      platform: post.platform, creator: post.author_handle, duration_seconds: post.duration_seconds,
      views: post.views, likes: post.likes, comments: post.comments, shares: post.shares,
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

async function handleComments(db: DbClient, c: Caller, body: Body): Promise<Response> {
  const { data: post } = await db.from('social_research_posts').select('id, platform, url, caption').eq('id', body.post_id).eq('workspace_id', c.workspaceId).maybeSingle();
  if (!post) return fail('Post not found', 404);
  const key = await providerKey(db, c.workspaceId);
  if (key instanceof Response) return key;
  const cfg = await config(db);
  const system = await loadPrompt(db, 'tool', 'social_research_comments');

  const refusal = await debitOrRefuse(db, c.userId, COMMENTS_SERVICE, COMMENTS_OP, 1, { post_id: post.id }, c.workspaceId);
  if (refusal) return new Response(refusal, { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  let comments: Awaited<ReturnType<typeof postComments>>;
  try {
    comments = await postComments(key, post.platform as Platform, post.url, Math.max(20, Math.min(cfg.comments_sample ?? 200, 400)));
  } catch (e) {
    await refund(db, c, COMMENTS_SERVICE, COMMENTS_OP, 'provider_failed');
    return providerFailure(db, c.workspaceId, e);
  }
  if (!comments.length) {
    await refund(db, c, COMMENTS_SERVICE, COMMENTS_OP, 'no_comments');
    const { error } = await db.from('social_research_posts').update({
      comment_analysis: null, comment_analysis_status: 'no_comments', comment_analysis_error: null,
      comments_sampled: 0, comments_analyzed_at: new Date().toISOString(),
    }).eq('id', post.id).eq('workspace_id', c.workspaceId);
    if (error) throw new Error(`Could not record the result: ${error.message}`);
    return jsonResponse({ success: true, data: { status: 'no_comments', post_id: post.id, note: 'The provider returned no comments for this post.' } });
  }

  const language = text(body.language, 40) ?? 'English';
  const prompt = [
    `Write themes and ideas in ${language}.`,
    `Post caption (context only): ${JSON.stringify(post.caption ?? '')}`,
    '<comments_data>',
    ...comments.map((cm, i) => `${i} | ${cm.likes ?? 0} | ${cm.text.replace(/\s+/g, ' ')}`),
    '</comments_data>',
  ].join('\n');
  try {
    const { output } = await generateStructuredWithClaude(prompt, COMMENTS_SCHEMA, {
      model: ANALYSIS_MODEL, systemPrompt: system, maxTokens: 9000, task: COMMENTS_OP, userId: c.userId, workspaceId: c.workspaceId,
    });
    // Counted here from the labels: the model classifies, it never counts.
    const counts: Record<string, number> = Object.fromEntries(COMMENT_TAGS.map((t) => [t, 0]));
    const labelled = new Set<number>();
    for (const l of output.labels) {
      if (l.i < 0 || l.i >= comments.length || labelled.has(l.i)) continue;
      labelled.add(l.i);
      for (const t of new Set(l.tags)) counts[t] += 1;
    }
    const analysis = {
      sampled: comments.length,
      labelled: labelled.size,
      unlabelled: comments.length - labelled.size,
      tags: Object.fromEntries(COMMENT_TAGS.map((t) => [t, {
        count: counts[t],
        themes: t === 'other' ? [] : output.themes.filter((th) => th.tag === t && comments[th.quote_index]).slice(0, 3)
          .map((th) => ({ label: th.label, quote: comments[th.quote_index].text.slice(0, 240) })),
      }])),
      ideas: output.ideas,
    };
    const { error } = await db.from('social_research_posts').update({
      comment_analysis: analysis, comment_analysis_status: 'ok', comment_analysis_error: null,
      comments_sampled: comments.length, comments_analyzed_at: new Date().toISOString(),
    }).eq('id', post.id).eq('workspace_id', c.workspaceId);
    if (error) throw new Error(`Could not store the analysis: ${error.message}`);
    return jsonResponse({ success: true, data: { status: 'ok', post_id: post.id, url: post.url, analysis } });
  } catch (e) {
    const reason = `The comments could not be analysed: ${e instanceof Error ? e.message : String(e)}`;
    await refund(db, c, COMMENTS_SERVICE, COMMENTS_OP, 'analysis_failed');
    await db.from('social_research_posts').update({ comment_analysis_status: 'failed', comment_analysis_error: reason.slice(0, 300) }).eq('id', post.id).eq('workspace_id', c.workspaceId);
    return fail(reason, 502, { status: 'failed' });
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
    case 'credentials': return handleCredentials(db, c, body);
    case 'search': return handleSearch(db, c, body);
    case 'track_creator': return handleTrackCreator(db, c, body);
    case 'refresh_creator': return handleRefreshCreator(db, c, body);
    case 'lookup': return handleLookup(db, c, body);
    case 'decode': return handleDecode(db, c, body);
    case 'comments': return handleComments(db, c, body);
    case 'save': {
      const { error } = await db.from('social_research_posts').update({ saved: body.saved !== false }).eq('id', body.post_id).eq('workspace_id', workspaceId);
      if (error) throw new Error(error.message);
      return jsonResponse({ success: true, data: { post_id: body.post_id, saved: body.saved !== false } });
    }
    case 'list_posts': {
      const { data, error } = await userDb.rpc('get_social_research_posts', {
        p_workspace_id: workspaceId, p_platform: isPlatform(body.platform) ? body.platform : null,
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
      return fail('Unknown action. Available: credentials, search, track_creator, refresh_creator, lookup, decode, comments, save, list_posts, list_creators, experiment_create, experiment_read, experiment_close, list_experiments', 400);
  }
}));
