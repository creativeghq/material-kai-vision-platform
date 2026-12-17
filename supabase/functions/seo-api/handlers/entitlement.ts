// seo-api entitlement gate (#212). The SEO toolkit is a paid module; every handler refuses
// BEFORE debiting credits or hitting DataForSEO/MIVAA when the caller's workspace doesn't own
// `seo-toolkit`. Handlers with no workspace of their own use resolveAndAssertSeoEntitled.
import { assertEntitled, isWorkspaceEntitled } from '../../_shared/entitlement.ts';
import { userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { keyWorkspaceFence } from '../../_shared/request-context.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { loadOwnedArticle } from './article-access.ts';

export const SEO_MODULE = 'seo-toolkit';
const SEO_CAPABILITY = 'marketing.seo';

export async function resolveSeoWorkspace(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
): Promise<string | null> {
  const fenced = keyWorkspaceFence();
  if (fenced) return (await userHasWorkspaceCapability(supabase, userId, fenced, SEO_CAPABILITY)) ? fenced : null;
  const { data } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('joined_at', { ascending: false });
  const capable: string[] = [];
  for (const { workspace_id: id } of (data ?? []) as { workspace_id: string }[]) {
    if (id && await userHasWorkspaceCapability(supabase, userId, id, SEO_CAPABILITY)) capable.push(id);
  }
  for (const id of capable) {
    if (await isWorkspaceEntitled(supabase, id, SEO_MODULE)) return id;
  }
  return capable[0] ?? null;
}

const notFound = () => new Response(JSON.stringify({ success: false, error: 'Not found' }), {
  status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

/** `{ workspaceId, response: null }` when allowed; otherwise a ready 404 (no SEO capability) or 402 (not entitled). */
export async function resolveAndAssertSeoEntitled(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
  boundWorkspaceId?: string | null,
): Promise<{ workspaceId: string | null; response: Response | null }> {
  const workspaceId = boundWorkspaceId
    ? ((await userHasWorkspaceCapability(supabase, userId, boundWorkspaceId, SEO_CAPABILITY)) ? boundWorkspaceId : null)
    : await resolveSeoWorkspace(supabase, userId);
  if (!workspaceId) return { workspaceId: null, response: notFound() };
  const ent = await assertEntitled(supabase, workspaceId, SEO_MODULE);
  return { workspaceId, response: ent.ok ? null : ent.response };
}

/** The workspace a stage request binds to: its article's (a foreign article is a 404), else a named workspace_id, else none. */
export async function stageBoundWorkspace(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
  body: { article_id?: unknown; workspace_id?: unknown },
): Promise<{ workspaceId: string | null; response: Response | null }> {
  if (typeof body.article_id === 'string' && body.article_id) {
    const loaded = await loadOwnedArticle(supabase, userId, body.article_id);
    if ('response' in loaded) return { workspaceId: null, response: loaded.response };
    return { workspaceId: loaded.article.workspace_id, response: null };
  }
  return { workspaceId: typeof body.workspace_id === 'string' && body.workspace_id ? body.workspace_id : null, response: null };
}

/** The workspace a named website bills to: `undefined` when none was named, `null` when the caller may not use it. */
export async function websiteWorkspaceFor(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  userId: string,
  websiteId: unknown,
): Promise<string | null | undefined> {
  if (typeof websiteId !== 'string' || !websiteId) return undefined;
  const { data, error } = await supabase.from('user_websites').select('workspace_id').eq('id', websiteId).maybeSingle();
  if (error) throw new Error(`Could not read the website: ${error.message}`);
  const ws = (data as { workspace_id?: string | null } | null)?.workspace_id ?? null;
  if (!ws) return null;
  return (await userHasWorkspaceCapability(supabase, userId, ws, SEO_CAPABILITY)) ? ws : null;
}
