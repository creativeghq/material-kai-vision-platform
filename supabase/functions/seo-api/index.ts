// Unified SEO API — single function, action routing.
// Body: { action: 'research' | 'plan' | 'write' | 'analyze' | 'pipeline'
//                | 'toolkit_audit' | 'toolkit_research', ...params }

import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { handleAnalyze } from './handlers/analyze.ts';
import { handlePlan } from './handlers/plan.ts';
import { handleResearch } from './handlers/research.ts';
import { handleWrite } from './handlers/write.ts';
import { handlePipeline } from './handlers/pipeline.ts';
import { handleToolkitAudit } from './handlers/toolkit-audit.ts';
import { handleToolkitResearch } from './handlers/toolkit-research.ts';
import { handleApplyFix, handleRevertFix } from './handlers/apply-fix.ts';
import { handleReanalyze } from './handlers/reanalyze.ts';
import { handleAddFaq } from './handlers/faq.ts';
import { handlePageIdeas } from './handlers/page-ideas.ts';
import { handleScoreUrl } from './handlers/score-url.ts';
import { handlePageReview } from './handlers/page-review.ts';
import { handleQueryIntents } from './handlers/query-intents.ts';
import { handlePresencePlan } from './handlers/presence-plan.ts';
import { handleCollectorEstimates } from './handlers/collector-estimates.ts';
import { handleCitability } from './handlers/citability.ts';
import { handleLlmMentions } from './handlers/llm-mentions.ts';
import { handleAiKeywordVolume } from './handlers/ai-keyword-volume.ts';
import { handleAnswerCheck } from './handlers/answer-check.ts';
import { handleLessons } from './handlers/lessons.ts';
import { handleSuggestionApply, handleSuggestionDismiss, handleSuggestions } from './handlers/suggestions.ts';
import { handleUpdateArticle } from './handlers/update-article.ts';
import { handleRefresh } from './handlers/refresh.ts';
import { handleIndexNow } from './handlers/indexnow.ts';
import { handleLinkProspectDraft, handleLinkProspects } from './handlers/link-prospects.ts';
import { handleInternalLinks } from './handlers/internal-links.ts';
import { handleMapGrid, handleMapPlaces } from './handlers/map-grid.ts';
import { handleSourceKinds } from './handlers/source-kinds.ts';
import { handleWriterBench } from './handlers/writer-bench.ts';

const ROUTES: Record<string, (req: Request, body: any) => Promise<Response>> = {
  research: handleResearch,
  plan: handlePlan,
  write: handleWrite,
  analyze: handleAnalyze,
  pipeline: handlePipeline,
  toolkit_audit: handleToolkitAudit,
  toolkit_research: handleToolkitResearch,
  page_ideas: handlePageIdeas,
  apply_fix: handleApplyFix,
  revert_fix: handleRevertFix,
  reanalyze: handleReanalyze,
  add_faq: handleAddFaq,
  score_url: handleScoreUrl,
  page_review: handlePageReview,
  query_intents: handleQueryIntents,
  presence_plan: handlePresencePlan,
  collector_estimates: handleCollectorEstimates,
  citability: handleCitability,
  llm_mentions: handleLlmMentions,
  ai_keyword_volume: handleAiKeywordVolume,
  answer_check: handleAnswerCheck,
  lessons: handleLessons,
  suggestions: handleSuggestions,
  suggestion_apply: handleSuggestionApply,
  suggestion_dismiss: handleSuggestionDismiss,
  update_article: handleUpdateArticle,
  refresh: handleRefresh,
  indexnow: handleIndexNow,
  writer_bench: handleWriterBench,
  link_prospects: handleLinkProspects,
  link_prospect_draft: handleLinkProspectDraft,
  map_places: handleMapPlaces,
  map_grid: handleMapGrid,
  source_kinds: handleSourceKinds,
  internal_links: handleInternalLinks,
};

Deno.serve(withApiLogging('seo-api', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ success: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ success: false, error: 'Invalid JSON' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const handler = ROUTES[body?.action];
  if (!handler) {
    return new Response(JSON.stringify({
      success: false,
      error: `Unknown action '${body?.action}'. Available: ${Object.keys(ROUTES).join(', ')}`,
    }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return handler(req, body);
}));
