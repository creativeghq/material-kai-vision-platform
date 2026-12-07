/** Does the site already have a page for this keyword? Search Console first, then the closest crawled page. */

import type { DbClient } from '../../_shared/supabase-client.ts';
import { generateStandardEmbedding } from '../../_shared/embedding-utils.ts';
import type { ExistingPage } from '../../_shared/seo-types.ts';

const SIMILAR_PAGE_THRESHOLD = 0.72;

export async function findExistingPage(
  supabase: DbClient,
  opts: { userId: string; workspaceId: string | null; websiteId: string | null; keyword: string; searchConsoleOnly?: boolean },
): Promise<ExistingPage | null> {
  if (!opts.websiteId || !opts.keyword.trim()) return null;
  const { data: ranked, error: rankErr } = await supabase.rpc('gsc_pages_for_keyword', {
    p_website_id: opts.websiteId, p_keyword: opts.keyword.trim(), p_days: 90,
  });
  if (rankErr) console.warn('[seo-existing-page] Search Console check failed:', rankErr.message);
  // A page ranking only for longer queries is about a narrower topic, not this keyword.
  const holder = ((ranked ?? []) as Array<{
    page: string; impressions: number; clicks: number; avg_position: number | null; match_kind: string; queries: string[];
  }>).find((r) => r.match_kind === 'exact' || r.match_kind === 'variant');
  if (holder) {
    return {
      url: holder.page,
      source: 'search_console',
      position: holder.avg_position == null ? null : Number(holder.avg_position),
      impressions: Number(holder.impressions),
      clicks: Number(holder.clicks),
      similarity: null,
      title: null,
      matchKind: holder.match_kind as 'exact' | 'variant',
      queries: holder.queries ?? [],
    };
  }

  if (opts.searchConsoleOnly) return null;
  try {
    const embedding = await generateStandardEmbedding(opts.keyword, 'query', {
      operationType: 'seo_existing_page_check', userId: opts.userId, workspaceId: opts.workspaceId,
    });
    const { data: matches, error } = await supabase.rpc('match_user_website_pages', {
      p_user_id: opts.userId,
      p_query_embedding: embedding,
      p_match_threshold: SIMILAR_PAGE_THRESHOLD,
      p_limit: 1,
      p_website_id: opts.websiteId,
    });
    const top = (matches as Array<{ url: string; title: string | null; similarity: number }> | null)?.[0];
    if (error || !top) return null;
    return {
      url: top.url,
      source: 'similar_page',
      position: null,
      impressions: null,
      clicks: null,
      similarity: Math.round(Number(top.similarity) * 100) / 100,
      title: top.title ?? null,
    };
  } catch (e) {
    console.warn('[seo-existing-page] similar-page check failed:', e instanceof Error ? e.message : String(e));
    return null;
  }
}
