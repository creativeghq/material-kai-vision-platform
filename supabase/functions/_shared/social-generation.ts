/** What the social generators (caption, image, video) share: whose post this is, and writing the result onto it. */
import type { DbClient } from './supabase-client.ts';
import { userHasWorkspaceCapability } from './auth.ts';
import { jsonResponse } from './http.ts';

export interface SocialPostTarget {
  workspace_id: string;
  social_account_id: string | null;
  credits_used: number | null;
  credits_breakdown: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  image_urls: string[] | null;
}

export type SocialTarget =
  | { ok: true; workspaceId: string | null; post: SocialPostTarget | null }
  | { ok: false; response: Response };

const refuse = (error: string, status: number): SocialTarget => ({ ok: false, response: jsonResponse({ success: false, error }, status) });

/**
 * Both ids arrive in the request body and run on the service role, so each is checked against the
 * caller, and against each other: a workspace that pays for another workspace's post is refused.
 * A post pins the workspace. 404, never 403, so an id cannot be probed.
 */
export async function resolveSocialTarget(
  db: DbClient, userId: string, workspaceId: string | null | undefined, postId: string | null | undefined,
): Promise<SocialTarget> {
  if (workspaceId && !(await userHasWorkspaceCapability(db, userId, workspaceId, 'marketing.seo'))) return refuse('Not found', 404);
  if (!postId) return { ok: true, workspaceId: workspaceId ?? null, post: null };

  const { data, error } = await db.from('social_posts')
    .select('workspace_id, social_account_id, credits_used, credits_breakdown, metadata, image_urls').eq('id', postId).maybeSingle();
  if (error) return refuse('Could not verify post', 500);
  const post = data as SocialPostTarget | null;
  if (!post || !(await userHasWorkspaceCapability(db, userId, post.workspace_id, 'marketing.seo'))) return refuse('Not found', 404);
  if (workspaceId && workspaceId !== post.workspace_id) return refuse('workspace_id does not match the post’s workspace', 400);
  return { ok: true, workspaceId: post.workspace_id, post };
}

/**
 * Puts a finished generation on its post and adds what it cost. Re-reads the post first: the
 * generation took minutes and another one may have landed meanwhile. Returns what went wrong, or null.
 */
export async function attachToPost(
  db: DbClient, postId: string, part: 'image' | 'video', credits: number,
  patch: (post: SocialPostTarget) => Record<string, unknown>,
): Promise<string | null> {
  const { data, error } = await db.from('social_posts')
    .select('workspace_id, social_account_id, credits_used, credits_breakdown, metadata, image_urls').eq('id', postId).maybeSingle();
  if (error) return error.message;
  if (!data) return 'That post does not exist.';
  const post = data as SocialPostTarget;
  const spentBefore = Number(post.credits_breakdown?.[part]) || 0;
  const { error: updateErr } = await db.from('social_posts').update({
    ...patch(post),
    credits_used: (post.credits_used || 0) + credits,
    credits_breakdown: { ...(post.credits_breakdown || {}), [part]: spentBefore + credits },
  }).eq('id', postId);
  return updateErr?.message ?? null;
}
