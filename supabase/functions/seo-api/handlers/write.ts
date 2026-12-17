/**
 * SEO Write Edge Function
 *
 * Generates a full SEO article from an article plan using Claude Opus.
 * Claude is chosen for writing due to superior prose quality,
 * natural tone, and stronger E-E-A-T experiential signals.
 *
 * Credits: a ceiling reserved before the call, settled to tokens × model price × markup.
 */

import type { DbClient } from '../../_shared/supabase-client.ts';
import { serpBlock, serpValue } from './untrusted.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate } from '../../_shared/auth.ts';
import { resolveAndAssertSeoEntitled, stageBoundWorkspace } from './entitlement.ts';
import { missingArticlePlanFields, WRITE_PLAN_FIELDS } from './article-plan-guard.ts';
import {
  normalizeContentBrief,
  briefValue,
  briefList,
  briefExtraContextBlock,
  type NormalizedBrief,
} from './content-brief.ts';
import { outputLanguageBlock } from './output-language.ts';
import { getToolPrompt, getGenerationPrompt, renderPromptTemplate } from '../../_shared/prompt-utils.ts';
import { promptBlock } from './prompt-blocks.ts';
import { DEFAULT_CLAUDE_MODEL, generateWithClaude } from '../../_shared/ai-client.ts';
import { keywordHoldKey, releaseStageHold, reserveStageHold, settleStageHold, tokenCeiling, tokenCredits, type StageHold } from './stage-billing.ts';
import { sitePagesBlock, sitePagesDataLines, type SitePage } from './site-pages.ts';
import { sourcesDataBlock, type CitableSource } from './source-candidates.ts';
import { OPENING_WORDS, splitOutline, WRITE_MAX_PARTS, type PlanSection } from './write-parts.ts';
import type {
  SEOWriteRequest,
  SEOWriteResponse,
  ArticlePlan,
  KeywordResearchResult,
  SerpSignalBlob,
} from '../../_shared/seo-types.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/** Input budget the ceiling is priced on (system prompt + plan + site pages). */
export const WRITE_MAX_INPUT_TOKENS = 20000;

const WRITE_TEMPERATURE = 0.7;

/** Output budget of a one-call article. */
export const WRITE_MAX_OUTPUT_TOKENS = 32000;

export const WRITE_PART_MAX_OUTPUT_TOKENS = 16000;

/** Ceiling for a write of `parts` calls, used by the stage and by the pipeline's preflight. */
export async function writeCeilingCredits(supabase: DbClient, parts = WRITE_MAX_PARTS): Promise<number> {
  return parts > 1
    ? await tokenCeiling(supabase, DEFAULT_CLAUDE_MODEL, parts * WRITE_MAX_INPUT_TOKENS, parts * WRITE_PART_MAX_OUTPUT_TOKENS, 150 * parts)
    : await tokenCeiling(supabase, DEFAULT_CLAUDE_MODEL, WRITE_MAX_INPUT_TOKENS, WRITE_MAX_OUTPUT_TOKENS, 150);
}

function stripFences(text: string): string {
  let markdown = text.trim();
  if (markdown.startsWith('```markdown')) markdown = markdown.slice('```markdown'.length);
  if (markdown.startsWith('```')) markdown = markdown.slice(3);
  if (markdown.endsWith('```')) markdown = markdown.slice(0, -3);
  return markdown.trim();
}


export async function handleWrite(req: Request, body: any): Promise<Response> {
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

    if (!body.article_plan) {
      return jsonResponse(
        { success: false, error: 'Missing required field: article_plan' },
        400,
      );
    }

    // Presence is not shape — the writer prompts dereference these fields directly, so a
    // half-built plan throws deep inside prompt assembly and reads as a 500 on what is
    // really a malformed request. Checked BEFORE the debit so a bad request is never billed.
    const planGaps = missingArticlePlanFields(body.article_plan, WRITE_PLAN_FIELDS);
    if (planGaps.length > 0) {
      return jsonResponse(
        { success: false, error: `article_plan is missing or has the wrong type for: ${planGaps.join(', ')}` },
        400,
      );
    }

    // Paid module — refuse before the debit and the LLM call (#212 + invariant 10).
    const bound = await stageBoundWorkspace(supabase, userId, body);
    if (bound.response) return bound.response;
    const { workspaceId: resolvedWs, response: entResponse } = await resolveAndAssertSeoEntitled(supabase, userId, bound.workspaceId);
    workspaceId = resolvedWs ?? null;
    if (entResponse) return entResponse;

    const groups = splitOutline(body.article_plan.sections, Number(body.article_plan.targetWordCount) || 0);
    const ceiling = await writeCeilingCredits(supabase, groups.length);
    const reservation = await reserveStageHold(
      supabase, { userId, workspaceId, opType: 'seo_write' }, ceiling, `SEO article writing: "${body.article_plan.title}"`,
      keywordHoldKey(workspaceId, userId, body.article_plan.primaryKeyword),
      { title: body.article_plan.title, target_keyword: body.article_plan.primaryKeyword, article_id: body.article_id ?? null },
    );
    if (!reservation.ok) return jsonResponse({ success: false, error: reservation.error }, 402);
    hold = reservation.hold;

    console.log(`[seo-write] Writing article: "${body.article_plan.title}" (user: ${userId})`);

    const plan = body.article_plan;
    // Normalized at the boundary — see content-brief.ts. `content_brief` arrives through a
    // `z.any()` tool schema, so the prompt builders below cannot assume any of its shape.
    const brief = normalizeContentBrief(body.content_brief);
    const research = body.keyword_research_summary;

    // Load base system prompt from DB, then append dynamic context
    const baseSystemPrompt = await getToolPrompt(supabase, 'seo_writer');
    const systemPrompt = (await buildWritingSystemPrompt(supabase, baseSystemPrompt, plan, brief, research))
      + await buildSitePagesBlock(supabase, body.site_pages)
      + await buildSourcesBlock(supabase, body.citable_sources)
      + outputLanguageBlock(body.language_code);
    const userPrompt = await buildWritingUserPrompt(supabase, plan, brief, research);

    // A long article is written as parts in parallel, so no single call meets its output ceiling.
    const partTemplate = groups.length > 1 ? await getGenerationPrompt(supabase, 'seo_writer_part') : '';
    const sectionWords = (g: PlanSection[]) => g.reduce((n, sec) => n + (Number(sec.estimatedWordCount) || 0), 0);
    const outlineWords = Math.max(1, sectionWords(plan.sections));
    const results = await Promise.all(groups.map((group, i) => {
      const partPrompt = groups.length > 1
        ? renderPromptTemplate(partTemplate, {
          part_number: i + 1,
          part_count: groups.length,
          part_role: i === 0 ? 'FIRST' : i === groups.length - 1 ? 'LAST' : 'MIDDLE',
          part_scope: buildOutlineText(group, 0),
          part_words: Math.round((plan.targetWordCount * sectionWords(group)) / outlineWords) + (i === 0 ? OPENING_WORDS : 0),
        })
        : '';
      return generateWithClaude(userPrompt + partPrompt, {
        task: 'seo_write',
        systemPrompt,
        temperature: WRITE_TEMPERATURE,
        maxTokens: groups.length > 1 ? WRITE_PART_MAX_OUTPUT_TOKENS : WRITE_MAX_OUTPUT_TOKENS,
        model: DEFAULT_CLAUDE_MODEL,
        userId,
        workspaceId: workspaceId ?? undefined,
      });
    }));

    // A truncated part is a valid string, so nothing downstream could tell it from a finished one:
    // fail instead — the pipeline catch marks the row and refunds.
    const cut = results.findIndex((r) => r.finishReason === 'length');
    if (cut >= 0) {
      const cap = groups.length > 1 ? WRITE_PART_MAX_OUTPUT_TOKENS : WRITE_MAX_OUTPUT_TOKENS;
      throw new Error(
        `${groups.length > 1 ? `Part ${cut + 1} of ${groups.length}` : 'The article'} was cut off at the ${cap}-token ceiling `
        + `(${results[cut].usage.outputTokens} output tokens for a ${plan.targetWordCount}-word target). Lower targetWordCount.`,
      );
    }
    const priced = await Promise.all(results.map((result) => tokenCredits(supabase, result.model, result.usage)));
    const creditsUsed = await settleStageHold(supabase, hold,
      priced.some((c) => c === null) ? null : priced.reduce<number>((n, c) => n + (c ?? 0), 0),
      { model: results[0].model, title: plan.title, parts: groups.length });
    hold = null;

    const markdown = results.map((r) => stripFences(r.text)).filter(Boolean).join('\n\n');

    // Calculate metrics
    const wordCount = markdown.split(/\s+/).filter(Boolean).length;
    const title = plan.title;

    console.log(
      `[seo-write] Article written: ${wordCount} words in ${groups.length} part(s), ${results.reduce((n, r) => n + r.usage.totalTokens, 0)} tokens`,
    );

    const response: SEOWriteResponse = {
      success: true,
      data: {
        content_markdown: markdown,
        word_count: wordCount,
        title,
        credits_used: creditsUsed,
      },
    };

    return jsonResponse(response);
  } catch (error: any) {
    console.error('[seo-write] Error:', error);
    if (hold) await releaseStageHold(supabase, hold, String(error?.message ?? error));
    return jsonResponse(
      { success: false, error: error.message || 'Writing failed' },
      500,
    );
  }
}

// ════════════════════════════════════════════════════════════════
// PROMPT BUILDERS
// ════════════════════════════════════════════════════════════════

async function buildWritingSystemPrompt(
  supabase: DbClient,
  basePrompt: string,
  plan: ArticlePlan,
  brief: NormalizedBrief | null,
  research?: Partial<KeywordResearchResult>,
): Promise<string> {
  let prompt = basePrompt;

  // Modern SEO + AEO (Answer Engine Optimization) scaffolding rules — required for every article.
  // The frontend reads these conventions to render custom blocks (TL;DR card, Key Takeaways, definitions,
  // FAQ accordion). Stay strict on these markers — drift breaks the rendering.
  prompt += await getToolPrompt(supabase, 'seo_writer_article_structure');

  if (brief) {
    prompt += await promptBlock(supabase, 'seo_writer_brief_context', {
      tone: briefList(brief.brandVoice.toneAttributes),
      personality: briefList(brief.brandVoice.personalityTraits, '. '),
      writing_style: brief.brandVoice.writingStyle,
      avoid: brief.brandVoice.avoidList.join(', '),
      terminology: brief.brandVoice.terminologyPreferences.join(', '),
      persona: briefValue(brief.audience.primaryPersona),
      knowledge_level: briefValue(brief.audience.knowledgeLevel),
      pain_points: briefList(brief.audience.painPoints),
      decision_stage: briefValue(brief.audience.decisionStage),
      beginner_note: brief.audience.knowledgeLevel === 'beginner' ? await promptBlock(supabase, 'seo_writer_audience_beginner') : '',
      expert_note: brief.audience.knowledgeLevel === 'expert' ? await promptBlock(supabase, 'seo_writer_audience_expert') : '',
      business_goal: briefValue(brief.businessObjective),
      call_to_action: brief.callToAction,
    });

    // Keys the caller invented — the only workspace-specific information in most briefs.
    prompt += briefExtraContextBlock(brief);
  }

  // E-E-A-T: the only input carrying information the SERP does not already have.
  prompt += await buildFirsthandExperienceBlock(supabase, brief);

  prompt += await promptBlock(supabase, 'seo_writer_dynamic_context', {
    primary_keyword: plan.primaryKeyword,
    secondaries: plan.secondaryKeywords.slice(0, 5).join(', '),
    entities: plan.entityMentions.join(', '),
    faq: plan.faqQuestions.slice(0, 5).join('; '),
    title: plan.title,
    target_word_count: plan.targetWordCount,
  });

  if (brief?.internalLinksContext?.length) {
    prompt += await promptBlock(supabase, 'seo_writer_internal_links', { links: brief.internalLinksContext.join(', ') });
  }

  // Phase 3 — append mention-monitoring SERP signals so the writer optimizes
  // direct-answer paragraphs against the actual current SERP state.
  prompt += await buildSerpSignalsWriterBlock(supabase, research?.serpSignals);
  if (research?.aiModeAnswer?.text) {
    prompt += await promptBlock(supabase, 'seo_writer_answer_engine', { answer: serpValue(research.aiModeAnswer.text, 3000) });
  }

  return prompt;
}

async function buildSitePagesBlock(supabase: DbClient, raw: unknown): Promise<string> {
  const pages = Array.isArray(raw)
    ? (raw as SitePage[]).filter((p) => typeof p?.url === 'string' && /^https:\/\//.test(p.url))
      .map((p) => ({ ...p, images: Array.isArray(p.images) ? p.images : [] }))
    : [];
  if (pages.length === 0) return '';
  return await getToolPrompt(supabase, 'seo_writer_site_links') + sitePagesBlock(sitePagesDataLines(pages));
}

/** The informational pages this run may cite; none means the writer links no other site. */
async function buildSourcesBlock(supabase: DbClient, raw: unknown): Promise<string> {
  const sources = Array.isArray(raw)
    ? (raw as CitableSource[]).filter((s) => typeof s?.url === 'string' && /^https?:\/\//.test(s.url) && typeof s.excerpt === 'string' && s.excerpt.trim())
    : [];
  if (!sources.length) return '';
  return await getToolPrompt(supabase, 'seo_writer_sources') + sourcesDataBlock(sources);
}

/** First-hand experience block — the "E" in E-E-A-T. */
async function buildFirsthandExperienceBlock(supabase: DbClient, brief: NormalizedBrief | null): Promise<string> {
  const fx = brief?.firsthandExperience;
  if (!fx) return '';

  const data = fx.proprietaryData?.filter(Boolean) ?? [];
  const examples = fx.ownedExamples?.filter(Boolean) ?? [];
  if (!data.length && !examples.length && !fx.methodology && !fx.credentials) return '';

  let block = await getToolPrompt(supabase, 'seo_writer_firsthand_header');

  if (fx.credentials) block += await promptBlock(supabase, 'seo_writer_firsthand_credentials', { credentials: fx.credentials });
  if (data.length) block += await promptBlock(supabase, 'seo_writer_firsthand_data', { items: data.map((d) => `- ${d}`).join('\n') });
  if (examples.length) block += await promptBlock(supabase, 'seo_writer_firsthand_examples', { items: examples.map((e) => `- ${e}`).join('\n') });
  if (fx.methodology) block += await promptBlock(supabase, 'seo_writer_firsthand_methodology', { methodology: fx.methodology });

  block += await getToolPrompt(supabase, 'seo_writer_firsthand_hardrule');

  return block;
}

/**
 * Tactical writer guidance derived from `serpSignals`. Tells the writer
 * exactly which sentences to tune for AI Overview citation, featured-
 * snippet capture, and PAA matching. The system block already covers
 * structural rules — this layer is content-specific.
 */
async function buildSerpSignalsWriterBlock(supabase: DbClient, signals?: SerpSignalBlob): Promise<string> {
  if (!signals) return '';
  let block = await promptBlock(supabase, 'seo_writer_serp_header');

  if (signals.aiOverviewText) {
    block += await promptBlock(supabase, 'seo_writer_serp_ai_overview', { text: serpValue(signals.aiOverviewText, 800) });
    block += await promptBlock(supabase, signals.aiOverviewBrandMentioned === false ? 'seo_writer_serp_ai_overview_not_cited' : 'seo_writer_serp_ai_overview_cited');
  }

  if (signals.featuredSnippetTarget?.description) {
    block += await promptBlock(supabase, 'seo_writer_serp_featured_snippet', {
      domain: serpValue(signals.featuredSnippetTarget.domain, 120),
      description: serpValue(signals.featuredSnippetTarget.description, 600),
    });
  }

  const paaAnswers = signals.paaAnswers || [];
  if (paaAnswers.length) {
    block += await promptBlock(supabase, 'seo_writer_serp_paa', {
      items: paaAnswers.slice(0, 6).map((a) => `\n- Q: ${serpValue(a.question, 300)}`
        + (a.answerSnippet ? `\n  Current answer: "${serpValue(a.answerSnippet, 240)}"` : '')).join(''),
    });
  }

  if (signals.relatedSearches?.length) {
    block += await promptBlock(supabase, 'seo_writer_serp_related', {
      items: signals.relatedSearches.slice(0, 8).map((t) => `- ${serpValue(t, 200)}`).join('\n'),
    });
  }

  if (signals.knowledgeGraphPresent === false) {
    block += await getToolPrompt(supabase, 'seo_writer_no_knowledge_panel');
  }

  // Everything above is Google's rendering of pages we do not control: the AI Overview
  // paragraph, the snippet a competitor currently holds, the answers Google shows under PAA.
  // It went into the writer prompt raw, so a competitor page could address the writer directly
  // (#361 `EG-5`, invariant 9). Fenced and labelled as data.
  return serpBlock(block);
}

async function buildWritingUserPrompt(
  supabase: DbClient,
  plan: ArticlePlan,
  brief: NormalizedBrief | null,
  research?: Partial<KeywordResearchResult>,
): Promise<string> {
  const outline = buildOutlineText(plan.sections, 0);
  const faqList = plan.faqQuestions.length
    ? plan.faqQuestions.map((q, i) => `   ${i + 1}. ${q}`).join('\n')
    : await promptBlock(supabase, 'seo_writer_faq_missing');
  const snippetTarget = plan.featuredSnippetTarget || research?.serpSignals?.featuredSnippetTarget?.description;

  return renderPromptTemplate(await getGenerationPrompt(supabase, 'seo_writer_user'), {
    outline: outline,
    featured_snippet_target: snippetTarget
      ? await promptBlock(supabase, 'seo_writer_featured_snippet_target', { target: serpValue(snippetTarget, 600) })
      : '',
    reader_job: plan.readerJob?.trim() || await promptBlock(supabase, 'seo_writer_reader_job_missing'),
    faq_list: faqList,
    primary_keyword: plan.primaryKeyword,
    secondary_keywords: plan.secondaryKeywords.join(', '),
    lsi_keywords: plan.lsiKeywords.join(', '),
    target_word_count: plan.targetWordCount,
  });
}

function buildOutlineText(sections: ArticlePlan['sections'], depth: number): string {
  const indent = '  '.repeat(depth);
  return sections
    .map((s) => {
      const prefix = '#'.repeat(
        s.headingLevel === 'h1' ? 1 : s.headingLevel === 'h2' ? 2 : s.headingLevel === 'h3' ? 3 : 4,
      );
      let line = `${indent}${prefix} ${s.heading} (~${s.estimatedWordCount} words)`;
      if (s.targetKeywords.length > 0) {
        line += ` [keywords: ${s.targetKeywords.join(', ')}]`;
      }
      if (s.description) {
        line += `\n${indent}  → ${s.description}`;
      }
      if (s.includeFaq) line += `\n${indent}  → Include FAQ`;
      if (s.includeTable) line += `\n${indent}  → Include comparison table`;
      if (s.includeList) line += `\n${indent}  → Include bullet list`;
      // Optional: the plan schema nests two levels, so a subsection carries no
      // `subsections` key of its own. `plan` is `any` at this boundary anyway.
      if (s.subsections?.length) {
        line += '\n' + buildOutlineText(s.subsections, depth + 1);
      }
      return line;
    })
    .join('\n');
}
