/**
 * SEO Plan Edge Function
 *
 * Generates an article plan from keyword research data using Gemini.
 * Produces: title, meta tags, slug, section outline, FAQ questions,
 * entity mentions, citation sources, schema recommendations.
 *
 * Credit cost: 2 credits
 */

import { createClient } from '@supabase/supabase-js';
import { serpBlock, serpValue } from './untrusted.ts';
import { sitePagesBlock } from './site-pages.ts';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate } from '../../_shared/auth.ts';
import { resolveAndAssertSeoEntitled, stageBoundWorkspace } from './entitlement.ts';
import { promptBlock } from './prompt-blocks.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { getToolPrompt } from '../../_shared/prompt-utils.ts';
import {
  generateStructuredWithGemini,
  z,
} from '../../_shared/ai-client.ts';
import type {
  SEOPlanResponse,
  ArticlePlan,
  KeywordResearchResult,
  MetricRange,
  SerpGuidelines,
} from '../../_shared/seo-types.ts';
import {
  resolveBriefWithProfile,
  briefValue,
  briefList,
  briefExtraContextBlock,
  type NormalizedBrief,
} from './content-brief.ts';
import { outputLanguageBlock } from './output-language.ts';
import { keywordHoldKey, releaseStageHold, reserveStageHold, settleStageHold, tokenCeiling, tokenCredits, type StageHold } from './stage-billing.ts';
import { DEFAULT_GEMINI_MODEL } from '../../_shared/ai-client.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/** Input budget the ceiling is priced on (system + research context). */
const PLAN_MAX_INPUT_TOKENS = 20000;


/** Article plan structure budget. */
const PLAN_MAX_OUTPUT_TOKENS = 16384;

// Zod schema for structured Gemini output.
const ArticleSubsectionSchema = z.object({
  heading: z.string(),
  headingLevel: z.enum(['h1', 'h2', 'h3', 'h4']),
  targetKeywords: z.array(z.string()),
  description: z.string(),
  estimatedWordCount: z.number(),
  includeFaq: z.boolean(),
  includeTable: z.boolean(),
  includeList: z.boolean(),
});

const ArticleSectionSchema = ArticleSubsectionSchema.extend({
  subsections: z.array(ArticleSubsectionSchema).default([]),
});

const ArticlePlanSchema = z.object({
  title: z.string(),
  metaTitle: z.string(),
  metaDescription: z.string(),
  slug: z.string(),
  primaryKeyword: z.string(),
  secondaryKeywords: z.array(z.string()),
  lsiKeywords: z.array(z.string()),
  sections: z.array(ArticleSectionSchema),
  targetWordCount: z.number(),
  searchIntent: z.enum(['informational', 'navigational', 'commercial', 'transactional']),
  readerJob: z.string().describe('One sentence in the article language: "When [situation], I want [what they look for], so I can [outcome]". The opening must let this reader recognise their situation.'),
  recommendedSchema: z.array(z.enum(['Article', 'FAQPage', 'HowTo', 'Review', 'Product', 'ItemList'])),
  featuredSnippetTarget: z.string().nullable(),
  faqQuestions: z.array(z.string()),
  entityMentions: z.array(z.string()),
  citationSources: z.array(z.string()),
  statisticalClaims: z.array(z.string()),
});

export async function handlePlan(req: Request, body: any): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  const auth = await authenticate(req);
  if (!auth.success) {
    return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  }

  // Secret/service callers (agent-chat) auth at 'secret' level (userId null) + pass user_id in body.
  const userId = auth.userId ?? body.user_id;
  if (!userId) {
    return jsonResponse({ success: false, error: 'user_id is required' }, 400);
  }

  // Outside the try: the refund lives in the catch and has to know which wallet was charged.
  let workspaceId: string | null = null;
  let hold: StageHold | null = null;

  try {

    if (!body.topic || !body.target_keyword || !body.keyword_research) {
      return jsonResponse(
        { success: false, error: 'Missing required fields: topic, target_keyword, keyword_research' },
        400,
      );
    }

    // Presence is not shape — the same lesson analyze.ts and write.ts already carry, and this
    // handler was the one that had not learned it. `buildPlanningUserPrompt` dereferences
    // `research.contentGapOpportunities.slice(...
    const research = body.keyword_research;
    if (typeof research !== 'object' || research === null || Array.isArray(research)) {
      return jsonResponse(
        {
          success: false,
          error: 'keyword_research must be the object returned by seo_keyword_research — run that '
            + 'tool first and pass its result through, not a keyword string.',
        },
        400,
      );
    }
    // `serpInsights` belongs here for the same reason as the rest: buildPlanningUserPrompt
    // dereferences it with no guard, so a research object missing it is a 500 with a TypeError
    // rather than the 400 that tells the caller what to pass.
    const REQUIRED_ARRAYS = ['clusters', 'contentGapOpportunities', 'paaQuestions', 'recommendedSecondaries', 'serpInsights'];
    const missing = REQUIRED_ARRAYS.filter((f) => !Array.isArray((research as Record<string, unknown>)[f]));
    if (missing.length > 0) {
      return jsonResponse(
        {
          success: false,
          error: `keyword_research is missing or has the wrong type for: ${missing.join(', ')}. `
            + 'Pass the whole result of seo_keyword_research rather than a subset.',
        },
        400,
      );
    }

    // Paid module — refuse before the debit and the LLM call (#212 + invariant 10).
    const bound = await stageBoundWorkspace(supabase, userId, body);
    if (bound.response) return bound.response;
    const { workspaceId: resolvedWs, response: entResponse } = await resolveAndAssertSeoEntitled(supabase, userId, bound.workspaceId);
    workspaceId = resolvedWs ?? null;
    if (entResponse) return entResponse;

    const ceiling = await tokenCeiling(supabase, DEFAULT_GEMINI_MODEL, PLAN_MAX_INPUT_TOKENS, PLAN_MAX_OUTPUT_TOKENS, 40);
    const reservation = await reserveStageHold(
      supabase, { userId, workspaceId, opType: 'seo_plan' }, ceiling, `SEO article planning: "${body.target_keyword}"`,
      keywordHoldKey(workspaceId, userId, body.target_keyword),
      { topic: body.topic, target_keyword: body.target_keyword, article_id: body.article_id ?? null },
    );
    if (!reservation.ok) return jsonResponse({ success: false, error: reservation.error }, 402);
    hold = reservation.hold;

    console.log(`[seo-plan] Planning article for "${body.target_keyword}" (user: ${userId})`);

    // Normalized at the boundary, never dereferenced raw — `content_brief` arrives through a
    // `z.any()` tool schema, so `brief.audience.painPoints.join()` was a TypeError waiting for
    // the first caller that shaped a brief its own way. See content-brief.ts.
    // Fills brandVoice / provenance / firsthandExperience from the workspace profile where the
    // caller left them absent. Without it those three are null on every run and the E-E-A-T
    // checks fail as a writing problem rather than a missing input.
    const brief = await resolveBriefWithProfile(supabase, workspaceId, body.content_brief, typeof body.website_id === 'string' ? body.website_id : null);

    // Load base system prompt from DB, then append dynamic context
    const baseSystemPrompt = await getToolPrompt(supabase, 'seo_planner');
    const systemPrompt = (await buildPlanningSystemPrompt(supabase, baseSystemPrompt, brief, research))
      + outputLanguageBlock(body.language_code);
    const userPrompt = await buildPlanningUserPrompt(supabase, body.topic, body.target_keyword, research);

    // Call Gemini with structured output (auto-tracked)
    const result = await generateStructuredWithGemini(userPrompt, ArticlePlanSchema, {
      task: 'seo_plan',
      systemPrompt,
      temperature: 0.4,
      maxTokens: PLAN_MAX_OUTPUT_TOKENS,
      thinkingLevel: 'high',
      model: DEFAULT_GEMINI_MODEL,
      userId,
      workspaceId: workspaceId ?? undefined,
    });
    const creditsUsed = await settleStageHold(supabase, hold,
      await tokenCredits(supabase, result.model, result.usage), { model: result.model, target_keyword: body.target_keyword });
    hold = null;

    const plan = result.output as ArticlePlan;

    // Validate constraints
    if (plan.metaTitle.length > 65) {
      plan.metaTitle = plan.metaTitle.substring(0, 60);
    }
    if (plan.metaDescription.length > 160) {
      plan.metaDescription = plan.metaDescription.substring(0, 155);
    }

    console.log(
      `[seo-plan] Plan complete: "${plan.title}" — ${plan.sections.length} sections, ` +
      `${plan.targetWordCount} target words, ${result.usage.totalTokens} tokens`,
    );

    const response: SEOPlanResponse = {
      success: true,
      data: { plan, credits_used: creditsUsed },
    };

    return jsonResponse(response);
  } catch (error: any) {
    console.error('[seo-plan] Error:', error);
    if (hold) await releaseStageHold(supabase, hold, String(error?.message ?? error));
    return jsonResponse(
      { success: false, error: error.message || 'Planning failed' },
      500,
    );
  }
}

// ════════════════════════════════════════════════════════════════
// PROMPT BUILDERS
// ════════════════════════════════════════════════════════════════

async function buildPlanningSystemPrompt(
  supabase: DbClient,
  basePrompt: string,
  brief: NormalizedBrief | null,
  research?: KeywordResearchResult,
): Promise<string> {
  let prompt = basePrompt;

  if (research?.serpFeatures?.hasAiOverview) {
    // `hasAiOverview` being true does not guarantee the sources array came with it — the flag and
    // the list are separate fields from the SERP payload, and the guard above only checks the flag.
    const citedDomains = (research.serpFeatures.aiOverviewSources || [])
      .map((s) => serpValue(s.domain, 120)).filter(Boolean).slice(0, 10).join(', ');
    prompt += await promptBlock(supabase, 'seo_planner_ai_overview', {
      cited: citedDomains ? serpBlock(await promptBlock(supabase, 'seo_planner_ai_overview_cited', { domains: citedDomains })) : '',
    });
  }

  prompt += await buildSerpSignalsSystemBlock(supabase, research?.serpSignals);

  if (brief) {
    prompt += await promptBlock(supabase, 'seo_planner_business_context', {
      objective: briefValue(brief.businessObjective),
      persona: briefValue(brief.audience.primaryPersona),
      knowledge_level: briefValue(brief.audience.knowledgeLevel),
      decision_stage: briefValue(brief.audience.decisionStage),
      pain_points: briefList(brief.audience.painPoints),
      content_type: briefValue(brief.contentType),
    });

    if (brief.clusterContext) {
      prompt += await promptBlock(supabase, 'seo_planner_cluster_context', {
        pillar: brief.clusterContext.pillarTopic,
        published: sitePagesBlock(brief.clusterContext.relatedArticles.map((a) => `- ${serpValue(a, 400)}`).join('\n')),
        angle: brief.clusterContext.differentiationNote,
      });
    }

    if (brief.requiredPoints.length > 0) {
      const points: string[] = [];
      for (const p of brief.requiredPoints) points.push(await promptBlock(supabase, 'seo_planner_required_point', { point: p }));
      prompt += await promptBlock(supabase, 'seo_planner_required_coverage', { points: points.join('\n') });
    }

    if (brief.performanceFeedback) {
      prompt += await promptBlock(supabase, 'seo_planner_performance', {
        issues: briefList(brief.performanceFeedback.previousArticleScores.map((a) => a.topIssue)),
        feedback: brief.performanceFeedback.audienceFeedbackNotes,
      });
    }

    // Keys the caller invented. Usually the only workspace-specific information in the whole
    // request — dropping it silently is how a brief can be filled in and change nothing.
    prompt += briefExtraContextBlock(brief);
  }

  return prompt;
}

async function buildPlanningUserPrompt(
  supabase: DbClient,
  topic: string,
  targetKeyword: string,
  research: KeywordResearchResult,
): Promise<string> {
  const secondaries = research.recommendedSecondaries
    .slice(0, 10)
    .map((k) => `${serpValue(k.term, 120)} (vol: ${k.searchVolume}, KD: ${k.keywordDifficulty ?? '?'})`)
    .join('\n  ');

  const competitorHeadings = research.serpInsights
    .slice(0, 5)
    .map((c) => `- #${c.position} "${serpValue(c.title, 300)}" (${serpValue(c.domain, 120)})`)
    .join('\n');

  const gaps = research.contentGapOpportunities.slice(0, 10).map((g) => serpValue(g, 300)).join('\n  - ');

  const paaList = research.paaQuestions.slice(0, 10).map((q) => serpValue(q, 300)).join('\n  - ');

  const lsiTerms = research.clusters
    .flatMap((c) => c.lsiKeywords)
    .slice(0, 20)
    .map((t) => serpValue(t, 120))
    .join(', ');

  const signals = research.serpSignals;
  const aiOverviewSection = signals?.aiOverviewText
    ? await promptBlock(supabase, 'seo_planner_user_ai_overview', {
      text: serpValue(signals.aiOverviewText, 2000),
      sources: (signals.aiOverviewReferences || []).map((r) => serpValue(r.domain || r.url, 120)).filter(Boolean).slice(0, 8).join(', '),
      brand_mentioned: signals.aiOverviewBrandMentioned ? 'YES' : 'NO',
    })
    : '';

  const featuredSnippetSection = signals?.featuredSnippetTarget?.description
    ? await promptBlock(supabase, 'seo_planner_user_featured_snippet', {
      domain: serpValue(signals.featuredSnippetTarget.domain, 120),
      snippet: serpValue(signals.featuredSnippetTarget.description, 600),
    })
    : '';

  const relatedSection = signals?.relatedSearches?.length
    ? await promptBlock(supabase, 'seo_planner_user_related', {
      items: signals.relatedSearches.slice(0, 10).map((t) => serpValue(t, 200)).join('\n  - '),
    })
    : '';

  const paaAnswers = signals?.paaAnswers || [];
  const paaSection = paaAnswers.length
    ? await promptBlock(supabase, 'seo_planner_user_paa', {
      items: paaAnswers
        .slice(0, 8)
        .map((a) => `- Q: ${serpValue(a.question, 300)}${a.answerSnippet ? `\n  Current top answer: "${serpValue(a.answerSnippet, 600)}"` : ''}`)
        .join('\n'),
    })
    : '';

  // What the ranking pages actually SAY, read rather than described from the SERP. The section
  // states how many pages it is derived from: three pages read out of ten is a different claim
  // from ten, and a planner given a bare list cannot tell them apart.
  const rc = research.rankingContent;
  const range = (label: string, r: MetricRange | null | undefined, unit = '') =>
    r ? `\n${label}: ${r.min}–${r.max}${unit} (median ${r.median}${unit})` : '';
  const guidelineLines = (g: SerpGuidelines | undefined) => !g ? '' : [
    range('Length range of the pages read', g.wordCount, ' words'),
    range('Headings per page', g.headings),
    range('Images per page', g.images),
    range('Tables per page', g.tables),
    g.terms.length ? `\nTerms most of them use (term — pages using it — times per page):\n  - ${g.terms.slice(0, 20).map((t) => `${serpValue(t.term, 80)} — ${t.pagesUsing} of ${g.pagesRead} — ${t.min}–${t.max}`).join('\n  - ')}` : '',
    g.questions.length ? `\nQuestions they answer as headings:\n  - ${g.questions.slice(0, 12).map((q) => serpValue(q, 200)).join('\n  - ')}` : '',
  ].join('');
  const rankingSection = rc && rc.read > 0
    ? await promptBlock(supabase, 'seo_planner_user_ranking', {
      read: rc.read,
      note: rc.note,
      median: rc.medianWordCount,
      guidelines: guidelineLines(rc.guidelines),
      common: rc.common.slice(0, 15).map((c) => `${serpValue(c.label, 200)} — on ${c.pages} of ${rc.read}`).join('\n  - '),
      distinctive: rc.distinctive.slice(0, 10).map((c) => serpValue(c.label, 200)).join('\n  - '),
    })
    : rc
      ? await promptBlock(supabase, 'seo_planner_user_ranking_unread', { note: rc.note })
      : '';

  const aiModeSection = research.aiModeAnswer?.text
    ? await promptBlock(supabase, 'seo_planner_user_ai_mode', { text: serpValue(research.aiModeAnswer.text, 3000) })
    : '';

  const questionsSection = research.readerQuestions?.length
    ? await promptBlock(supabase, 'seo_planner_user_questions', {
      items: research.readerQuestions.slice(0, 15).map((q) => serpValue(q, 200)).join('\n  - '),
    })
    : '';

  const gc = research.guideContent;
  const guideSection = gc && gc.read > 0
    ? await promptBlock(supabase, 'seo_planner_user_guides', {
      read: gc.read,
      query: serpValue(gc.query, 200),
      common: gc.common.slice(0, 15).map((c) => `${serpValue(c.label, 200)} — on ${c.pages} of ${gc.read}`).join('\n  - '),
      distinctive: gc.distinctive.slice(0, 10).map((c) => serpValue(c.label, 200)).join('\n  - '),
    })
    : '';

  const intentSection = signals?.keywordIntents && Object.keys(signals.keywordIntents).length
    ? await promptBlock(supabase, 'seo_planner_user_intent', {
      items: Object.entries(signals.keywordIntents)
        .slice(0, 10)
        .map(([k, v]) => `- ${serpValue(k, 120)}: ${serpValue(v, 60)}`)
        .join('\n'),
    })
    : '';

  const serpData = serpBlock(await promptBlock(supabase, 'seo_planner_user_serp_sections', {
    secondaries,
    lsi: lsiTerms,
    competitor_headings: competitorHeadings,
    gaps,
    paa: paaList,
    ranking_section: rankingSection,
    guide_section: guideSection,
    ai_overview_section: aiOverviewSection,
    ai_mode_section: aiModeSection,
    questions_section: questionsSection,
    featured_snippet_section: featuredSnippetSection,
    related_section: relatedSection,
    paa_section: paaSection,
    intent_section: intentSection,
  }));

  return await promptBlock(supabase, 'seo_planner_user_frame', {
    topic,
    target_keyword: targetKeyword,
    volume: research.recommendedPrimary.searchVolume,
    kd: research.recommendedPrimary.keywordDifficulty,
    serp_data: serpData,
    total_volume: research.totalAddressableVolume,
  });
}

/**
 * Append the SerpSignalBlob's structural insights to the system prompt.
 * Tells the planner WHAT to optimize for at a strategy level (intent
 * matching, entity authority, video/news carousel competition) — the
 * tactical "here's the AI Overview text" content goes in the user prompt.
 */
async function buildSerpSignalsSystemBlock(
  supabase: DbClient,
  signals: KeywordResearchResult['serpSignals'],
): Promise<string> {
  if (!signals) return '';
  let block = await promptBlock(supabase, 'seo_planner_signals_header');
  if (signals.aiOverviewText) {
    block += await promptBlock(supabase, 'seo_planner_signal_ai_overview');
    if (signals.aiOverviewBrandMentioned === false) {
      block += await promptBlock(supabase, 'seo_planner_signal_ai_overview_not_cited');
    }
  }
  if (signals.featuredSnippetTarget?.description) {
    block += await promptBlock(supabase, 'seo_planner_signal_featured_snippet');
  }
  if (signals.knowledgeGraphPresent === false) {
    block += await promptBlock(supabase, 'seo_planner_signal_no_knowledge_panel');
  }
  if (signals.videoCarouselPresent === false && signals.videoCarouselPlatforms) {
    const top = Object.entries(signals.videoCarouselPlatforms).sort((a, b) => b[1] - a[1])[0];
    if (top) block += await promptBlock(supabase, 'seo_planner_signal_video', { platform: top[0] });
  }
  if (signals.paidCompetitors?.length) {
    const advertisers = signals.paidCompetitors.slice(0, 3).map((p) => serpValue(p.domain, 120)).filter(Boolean).join(', ');
    block += await promptBlock(supabase, 'seo_planner_signal_paid', { count: signals.paidCompetitors.length })
      + (advertisers ? serpBlock(await promptBlock(supabase, 'seo_planner_signal_advertisers', { advertisers })) : '');
  }
  if (signals.shoppingListings?.length) {
    block += await promptBlock(supabase, 'seo_planner_signal_shopping');
  }
  return block;
}
