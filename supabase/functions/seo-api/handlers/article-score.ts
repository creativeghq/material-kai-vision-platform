/** Scoring a stored article. Every re-score reads the same inputs, so an edit cannot score lower for missing them. */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ArticlePlan, ContentAnalysisResult, KeywordResearchResult } from '../../_shared/seo-types.ts';
import { normalizeContentBrief } from './content-brief.ts';
import { analyzeContent } from './analyze.ts';
import type { OwnedArticle } from './article-access.ts';

export async function scoreStoredArticle(
  supabase: SupabaseClient,
  article: Pick<OwnedArticle, 'stages_data' | 'content_brief' | 'citable_sources'>,
  markdown: string,
  plan: ArticlePlan,
): Promise<ContentAnalysisResult> {
  const extra = (article.stages_data as { extra?: { site_url?: string; protected_terms?: string[]; keyword_research_id?: string } } | null)?.extra;
  const { data: researchRow } = extra?.keyword_research_id
    ? await supabase.from('seo_keyword_research').select('research_data').eq('id', extra.keyword_research_id).maybeSingle()
    : { data: null };
  return analyzeContent(
    markdown,
    plan,
    undefined,
    normalizeContentBrief(article.content_brief),
    undefined,
    extra?.site_url ?? null,
    extra?.protected_terms ?? null,
    (researchRow?.research_data as KeywordResearchResult | null)?.rankingContent?.guidelines ?? null,
    article.citable_sources ? (article.citable_sources.sources ?? []).length : null,
  );
}
