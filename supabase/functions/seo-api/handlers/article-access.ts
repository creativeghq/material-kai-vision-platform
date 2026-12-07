/** Loading an article the caller is allowed to touch, and writing an analysis back to it. */

import type { SupabaseClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { userHasWorkspaceCapability } from '../../_shared/auth.ts';
import type { ContentAnalysisResult } from '../../_shared/seo-types.ts';
import { faqPairsPresentIn, type FaqPair } from './faq-insert.ts';

export interface OwnedArticle {
  id: string;
  workspace_id: string | null;
  user_id: string | null;
  markdown_content: string | null;
  content_brief: unknown;
  stages_data: Record<string, unknown> | null;
  /** The run's source ledger; null for articles written before sources existed. */
  citable_sources: { sources?: { url: string }[] } | null;
}

/** The columns every caller here needs. Kept in one place so the two handlers agree. */
export const ARTICLE_COLUMNS = 'id, workspace_id, user_id, markdown_content, content_brief, stages_data, citable_sources';

/**
 * The article, or the Response to return instead. Never a 403: a foreign id and an absent id
 * are indistinguishable from the outside, which is what stops id enumeration.
 */
export async function loadOwnedArticle(
  supabase: SupabaseClient,
  userId: string,
  articleId: string,
): Promise<{ article: OwnedArticle } | { response: Response }> {
  const { data, error } = await supabase
    .from('seo_articles')
    .select(ARTICLE_COLUMNS)
    .eq('id', articleId)
    .maybeSingle();

  if (error) return { response: jsonResponse({ success: false, error: error.message }, 500) };
  if (!data) return { response: jsonResponse({ success: false, error: 'Not found' }, 404) };

  const article = data as OwnedArticle;
  if (article.workspace_id) {
    const ok = await userHasWorkspaceCapability(supabase, userId, article.workspace_id, 'marketing.seo');
    if (!ok) return { response: jsonResponse({ success: false, error: 'Not found' }, 404) };
  } else if (article.user_id !== userId) {
    return { response: jsonResponse({ success: false, error: 'Not found' }, 404) };
  }
  return { article };
}

/** The stored plan, which lives in `stages_data.extra` like everything else the pipeline derives. */
export function storedArticlePlan(article: Pick<OwnedArticle, 'stages_data'>): unknown | null {
  const extra = (article.stages_data as { extra?: Record<string, unknown> } | null)?.extra;
  return extra && typeof extra === 'object' ? (extra.article_plan ?? null) : null;
}

/**
 * Persist a fresh analysis: the `content_analysis` the viewer reads its applicable fixes from,
 * the `overall_score` beside it, and the two real columns.
 *
 * All four together, in ONE statement. They are four views of one computation, and the stored
 * analysis disagreeing with the stored score is the shape that made the analysis look fine
 * while the fix list described an article that no longer existed.
 */
export async function persistAnalysis(
  supabase: SupabaseClient,
  article: Pick<OwnedArticle, 'id' | 'stages_data'>,
  analysis: ContentAnalysisResult,
  /** Real columns to set in the same statement (the revert snapshot, say). */
  columns: Record<string, unknown> = {},
  /** Further `stages_data.extra` keys to merge — gaps/gains, when they were re-derived. */
  extraKeys: Record<string, unknown> = {},
): Promise<{ error: string | null }> {
  const stages = (article.stages_data ?? {}) as Record<string, unknown>;
  const extra = (stages.extra ?? {}) as Record<string, unknown>;

  const { error } = await supabase
    .from('seo_articles')
    .update({
      stages_data: {
        ...stages,
        extra: {
          ...extra, ...extraKeys, content_analysis: analysis, overall_score: analysis.overallScore,
        },
      },
      seo_score: analysis.overallScore,
      // The analysis counted the body it just scored, so the stored count cannot drift from the
      // text. It did: nothing on the apply-fix or reanalyse path touched it, so the viewer
      // printed the pipeline's original figure over a body that had been rewritten since.
      word_count: analysis.wordCount,
      ...(analysis.readabilityScore !== null ? { readability_score: analysis.readabilityScore } : {}),
      updated_at: new Date().toISOString(),
      ...columns,
    })
    .eq('id', article.id);

  return { error: error?.message ?? null };
}

/** The stored FAQ pairs. `faq_schema` is a bare array of {question, answer} in `stages_data.extra`. */
export function storedFaqPairs(article: Pick<OwnedArticle, 'stages_data'>): FaqPair[] {
  const raw = (article.stages_data as { extra?: { faq_schema?: unknown } } | null)?.extra?.faq_schema;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is FaqPair =>
    !!e && typeof (e as { question?: unknown }).question === 'string'
    && typeof (e as { answer?: unknown }).answer === 'string');
}

/**
 * `{ faq_schema }` to merge, when the body no longer matches what the schema claims — and `{}`
 * when it does, so an untouched article is not rewritten on every save.
 *
 * Called from every path that changes `markdown_content`. The body is the source of truth and the
 * schema is its projection; letting the projection outlive it is how a page ends up claiming an
 * FAQ it does not show.
 */
export function reconciledFaqSchema(
  article: Pick<OwnedArticle, 'stages_data'>,
  markdown: string,
): Record<string, unknown> {
  const pairs = storedFaqPairs(article);
  if (pairs.length === 0) return {};
  const present = faqPairsPresentIn(markdown, pairs);
  return present.length === pairs.length ? {} : { faq_schema: present };
}
