/** Social Research agent toolkit (Hermes): public Instagram / TikTok research and A/B tests, through the social-research edge function. */

// deno-lint-ignore-file no-explicit-any

// `tool` is typed non-generically on purpose: see social-tools.ts.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { moduleGate } from './module-gate.ts';
import { callerDbClient } from '../caller-client.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { EXPERIMENT_WINNER_METRICS, RESEARCH_PLATFORMS } from '../social-research/vocabulary.generated.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const MODULE_SLUG = 'social-research';

async function callResearch(jwt: string, payload: Record<string, unknown>): Promise<{ ok: boolean; data?: any; error?: string; code?: string }> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/social-research`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let parsed: any = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text }; }
    if (!resp.ok || parsed?.success === false) {
      return { ok: false, error: parsed?.error || `social-research failed (${resp.status})`, code: parsed?.code };
    }
    return { ok: true, data: parsed?.data ?? parsed };
  } catch (e) {
    return { ok: false, error: `social-research call failed: ${(e as Error).message}` };
  }
}

/** What the model and the card need of a stored post; the SQL read derived every verdict on it. */
function brief(p: any) {
  return {
    id: p.id, platform: p.platform, creator: p.author_handle, url: p.url,
    caption: typeof p.caption === 'string' ? p.caption.slice(0, 220) : null, posted_at: p.posted_at,
    views: p.views, likes: p.likes, comments: p.comments, shares: p.shares,
    engagement_rate: p.engagement_rate, is_viral: p.is_viral,
    creator_median_views: p.creator_median_views, vs_median: p.vs_median, is_outlier: p.is_outlier,
    decoded: p.decode_status === 'ok', comments_analysed: p.comment_analysis_status === 'ok', saved: p.saved,
  };
}

type Chunk = (chunk: any) => void;
type Ctx = { userId: string; workspaceId: string | undefined; jwt: string | undefined; onChunk?: Chunk };

/** Module gate + session check; returns the refusal string, or the live workspace and token. */
async function ready(c: Ctx): Promise<string | { ws: string; jwt: string }> {
  const denied = await moduleGate(c.workspaceId, MODULE_SLUG);
  if (denied) return denied;
  if (!c.workspaceId || !c.jwt) return JSON.stringify({ success: false, error: 'Social Research needs a signed-in workspace session.' });
  return { ws: c.workspaceId, jwt: c.jwt };
}

function failed(c: Ctx, r: { error?: string; code?: string }): string {
  const noKey = r.code === 'key_not_configured';
  if (noKey) c.onChunk?.({ type: 'social_research_setup', message: r.error, timestamp: Date.now() });
  return JSON.stringify({
    success: false, error: r.error, code: r.code,
    guidance: noKey
      ? 'Tell the user to connect their own ScrapeCreators key under Profile → Keys. Nothing was searched.'
      : 'This is a failure, not an empty result. Say what failed in those words.',
  });
}

/** The derived read, as the caller: the RPC guards the workspace itself. */
async function readPosts(c: Ctx, s: { ws: string; jwt: string }, filter: { platform?: string; creator_id?: string; search?: string }, ids?: string[]) {
  const { data, error } = await callerDbClient(s.jwt, c.userId, s.ws).rpc('get_social_research_posts', {
    p_workspace_id: s.ws, p_platform: filter.platform ?? null, p_source: null, p_creator_id: filter.creator_id ?? null,
    p_saved: null, p_search: filter.search ?? null, p_limit: ids ? 500 : 60,
  });
  if (error) return { ok: false as const, error: `Could not read the stored posts: ${error.message}` };
  const posts = (data?.posts ?? []).filter((p: any) => !ids || ids.includes(p.id)).map(brief);
  return { ok: true as const, data: { thresholds: data?.thresholds, posts } };
}

const fenced = (result: unknown) => wrapUntrusted('public social media posts', JSON.stringify(result));

const FIGURES_GUIDANCE = 'views null = the platform search did not report views (Instagram): say unknown, never 0. is_outlier / vs_median are null until the creator has enough stored posts; track the creator to get them.';

export const createFindViralPostsTool = (userId: string, workspaceId: string | undefined, jwt: string | undefined, onChunk?: Chunk) => {
  const c: Ctx = { userId, workspaceId, jwt, onChunk };
  return tool(
    async ({ platform, query, min_views, min_comments, since_days, stored_only }) => {
      const s = await ready(c);
      if (typeof s === 'string') return s;
      if (stored_only) {
        const listed = await readPosts(c, s, { platform, search: query });
        if (!listed.ok) return failed(c, listed);
        onChunk?.({ type: 'social_research_posts', result: listed.data, timestamp: Date.now() });
        return JSON.stringify({ success: true, result: fenced(listed.data), guidance: FIGURES_GUIDANCE });
      }
      if (!query) return JSON.stringify({ success: false, error: 'A search needs a keyword (or #hashtag on TikTok).' });
      onChunk?.({ type: 'tool_progress', status: `Searching ${platform} for "${query}"…`, timestamp: Date.now() });
      const r = await callResearch(s.jwt, { action: 'search', workspace_id: s.ws, platform, query, min_views, min_comments, since_days });
      if (!r.ok) return failed(c, r);
      const listed = await readPosts(c, s, { platform }, r.data.post_ids);
      if (!listed.ok) return failed(c, listed);
      const { post_ids: _ids, ...summary } = r.data;
      const result = { ...summary, thresholds: listed.data.thresholds, posts: listed.data.posts };
      onChunk?.({ type: 'social_research_posts', result, timestamp: Date.now() });
      return JSON.stringify({ success: true, result: fenced(result), guidance: FIGURES_GUIDANCE });
    },
    {
      name: 'find_viral_posts',
      description: [
        'Find high-performing PUBLIC TikTok or Instagram videos for a keyword, before the workspace posts on the subject.',
        'Runs on the workspace\'s own ScrapeCreators key (Profile → Keys) and costs no platform credits.',
        'Each post comes back with its engagement rate and whether it is viral or beats its creator\'s median; a null figure is unknown, never zero.',
        'Pass a returned post id to decode_social_post to break it down or read its comments.',
      ].join('\n'),
      schema: z.object({
        platform: z.enum(RESEARCH_PLATFORMS).describe('Which platform to search.'),
        query: z.string().optional().describe('The keyword. On TikTok a leading # searches a hashtag.'),
        min_views: z.number().int().min(0).optional().describe('Hide posts under this many views. Leave empty for the platform default.'),
        min_comments: z.number().int().min(0).optional().describe('Hide posts under this many comments. Leave empty for the platform default.'),
        since_days: z.number().int().min(1).max(365).optional().describe('How many days back to look. Leave empty for the platform default.'),
        stored_only: z.boolean().optional().describe('Yes = only list posts already stored for the workspace; nothing is searched and no provider credit is used.'),
      }),
    },
  );
};

export const createDecodeSocialPostTool = (userId: string, workspaceId: string | undefined, jwt: string | undefined, onChunk?: Chunk) => {
  const c: Ctx = { userId, workspaceId, jwt, onChunk };
  return tool(
    async ({ analysis, url, post_id, language }) => {
      const s = await ready(c);
      if (typeof s === 'string') return s;
      let id = post_id;
      if (!id && url) {
        const looked = await callResearch(s.jwt, { action: 'lookup', workspace_id: s.ws, url });
        if (!looked.ok) return failed(c, looked);
        id = looked.data.post_id;
      }
      if (!id) return JSON.stringify({ success: false, error: 'Give the post link, or a post id from find_viral_posts.' });
      const decode = analysis === 'hook_breakdown';
      onChunk?.({ type: 'tool_progress', status: decode ? 'Reading the post and breaking it down…' : 'Reading the comments…', timestamp: Date.now() });
      const r = await callResearch(s.jwt, { action: decode ? 'decode' : 'comments', post_id: id, language });
      if (!r.ok) return failed(c, r);
      if (decode) onChunk?.({ type: 'social_research_decode', result: r.data, timestamp: Date.now() });
      else onChunk?.({ type: 'social_research_comments', result: r.data, timestamp: Date.now() });
      return JSON.stringify({ success: true, result: wrapUntrusted(decode ? 'social post breakdown' : 'social post comments analysis', JSON.stringify(r.data)) });
    },
    {
      name: 'decode_social_post',
      description: [
        'Analyse ONE public TikTok or Instagram post, by its link or a post id from find_viral_posts. Costs platform credits.',
        '- hook_breakdown: the hook, tension, payoff, beats and a reusable template, read from the spoken transcript (or the caption when nothing is spoken; the result says which).',
        '- comments: the public comments tagged competitor / question / complaint / praise, with themes and content ideas. Counts are computed from the labels, not estimated.',
      ].join('\n'),
      schema: z.object({
        analysis: z.enum(['hook_breakdown', 'comments']).describe('What to do with the post.'),
        url: z.string().optional().describe('The public post link.'),
        post_id: z.string().uuid().optional().describe('A stored post id from find_viral_posts.'),
        language: z.string().optional().describe('The language to write the analysis in. Defaults to English.'),
      }),
    },
  );
};

export const createTrackSocialCreatorTool = (userId: string, workspaceId: string | undefined, jwt: string | undefined, onChunk?: Chunk) => {
  const c: Ctx = { userId, workspaceId, jwt, onChunk };
  return tool(
    async ({ action, platform, handle }) => {
      const s = await ready(c);
      if (typeof s === 'string') return s;
      if (action === 'track') {
        if (!platform || !handle) return JSON.stringify({ success: false, error: 'Tracking a creator needs the platform and the handle.' });
        onChunk?.({ type: 'tool_progress', status: `Reading @${handle.replace(/^@/, '')} on ${platform}…`, timestamp: Date.now() });
        const r = await callResearch(s.jwt, { action: 'track_creator', workspace_id: s.ws, platform, handle });
        if (!r.ok) return failed(c, r);
        const listed = await readPosts(c, s, { creator_id: r.data.creator_id });
        if (!listed.ok) return failed(c, listed);
        const result = { creator: r.data, thresholds: listed.data.thresholds, posts: listed.data.posts.slice(0, 15) };
        onChunk?.({ type: 'social_research_posts', result, timestamp: Date.now() });
        return JSON.stringify({ success: true, result: fenced(result), guidance: FIGURES_GUIDANCE });
      }
      const r = await callResearch(s.jwt, { action: 'list_creators', workspace_id: s.ws });
      if (!r.ok) return failed(c, r);
      const result = {
        creators: (r.data.creators ?? []).map((cr: any) => ({
          id: cr.id, platform: cr.platform, handle: cr.handle, name: cr.display_name, followers: cr.followers,
          posts: cr.posts_count, status: cr.sync_status, note: cr.sync_error, last_read_at: cr.last_synced_at,
        })),
      };
      onChunk?.({ type: 'social_research_creators', result, timestamp: Date.now() });
      return JSON.stringify({ success: true, result: fenced(result) });
    },
    {
      name: 'track_social_creator',
      description: [
        'Follow a PUBLIC TikTok or Instagram creator for research, or list the creators the workspace follows.',
        'track reads the profile and recent posts on the workspace\'s own ScrapeCreators key; that history is what makes "beats the creator\'s median" known for their posts.',
        'A creator whose last read failed is listed with status failed and the reason, never with zero followers.',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['track', 'list']),
        platform: z.enum(RESEARCH_PLATFORMS).optional().describe('track: which platform the creator is on.'),
        handle: z.string().optional().describe('track: the creator\'s handle or profile link.'),
      }),
    },
  );
};

const RESULT_GUIDANCE = 'result.state: waiting_to_publish (a variant is not live yet) · no_reading (nothing read at a shared checkpoint yet) · in_progress (leader so far, not a winner) · final (the 48-hour reading). Readings are taken when asked, at 1/6/24/48 hours after publishing; a checkpoint nobody asked at is simply absent. A collector_failed reading is unknown, not zero.';

export const createSocialAbTestTool = (userId: string, workspaceId: string | undefined, jwt: string | undefined, onChunk?: Chunk) => {
  const c: Ctx = { userId, workspaceId, jwt, onChunk };
  return tool(
    async ({ action, name, hypothesis, winner_metric, post_a_id, post_b_id, experiment_id }) => {
      const s = await ready(c);
      if (typeof s === 'string') return s;
      if (action === 'create') {
        if (!post_a_id || !post_b_id) {
          const db = callerDbClient(s.jwt, userId, s.ws);
          const { data, error } = await db.from('social_posts').select('id, platform, status, caption, scheduled_at, published_at')
            .eq('workspace_id', s.ws).order('created_at', { ascending: false }).limit(20);
          if (error) return JSON.stringify({ success: false, error: `Could not read the workspace's posts: ${error.message}` });
          return JSON.stringify({
            success: true, needs: 'post_a_id and post_b_id',
            posts: (data ?? []).map((p: any) => ({ ...p, caption: typeof p.caption === 'string' ? p.caption.slice(0, 120) : null })),
            guidance: 'Ask which two of these posts are the variants (draft them with manage_social first if there are none), then call create again with both ids.',
          });
        }
        const r = await callResearch(s.jwt, {
          action: 'experiment_create', workspace_id: s.ws, name: name || 'A/B test', hypothesis, winner_metric, post_a_id, post_b_id,
        });
        if (!r.ok) return failed(c, r);
        experiment_id = r.data.experiment_id;
      }
      if (experiment_id) {
        const read = await callResearch(s.jwt, { action: 'experiment_read', experiment_id });
        if (!read.ok) return failed(c, read);
        const result = { experiments: [read.data.experiment].filter(Boolean), readings_taken: read.data.readings_taken };
        onChunk?.({ type: 'social_experiments', result, timestamp: Date.now() });
        return JSON.stringify({
          success: true, result,
          guidance: `${RESULT_GUIDANCE} The test only pairs two posts: publishing each variant still goes through manage_social and its Approve/Decline card.`,
        });
      }
      const { data, error } = await callerDbClient(s.jwt, userId, s.ws).rpc('get_social_experiments', { p_workspace_id: s.ws, p_experiment_id: null });
      if (error) return JSON.stringify({ success: false, error: `Could not read the tests: ${error.message}` });
      const result = { experiments: data ?? [] };
      onChunk?.({ type: 'social_experiments', result, timestamp: Date.now() });
      return JSON.stringify({ success: true, result, guidance: RESULT_GUIDANCE });
    },
    {
      name: 'social_ab_test',
      description: [
        'A/B test two of the workspace\'s OWN social posts as variants A and B, and read which one is ahead.',
        '- create: pair two posts (call it with no ids to get the posts to choose from).',
        '- results: read one test\'s figures now (experiment_id), or list every test.',
        'Figures are read from the connected account at 1, 6, 24 and 48 hours after publishing, when asked. A leader before the 48-hour reading is a leader so far, not a winner.',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['create', 'results']),
        name: z.string().optional().describe('create: what the test is called.'),
        hypothesis: z.string().optional().describe('create: what the test is meant to show.'),
        winner_metric: z.string().optional().describe('create: the figure that decides the winner (default engagement_rate). One of: ' + EXPERIMENT_WINNER_METRICS.join(', ') + '.'),
        post_a_id: z.string().uuid().optional().describe('create: variant A, a social post of the workspace.'),
        post_b_id: z.string().uuid().optional().describe('create: variant B, a social post of the workspace.'),
        experiment_id: z.string().uuid().optional().describe('results: the test to read now. Omit to list every test.'),
      }),
    },
  );
};
