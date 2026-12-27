/** SEO analysis: the checks, the scores and the fix list. It reports; it never rewrites the article. */

import { countOf } from '../../_shared/countOf.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { resolveAndAssertSeoEntitled, stageBoundWorkspace } from './entitlement.ts';
import { missingArticlePlanFields, ANALYZE_PLAN_FIELDS } from './article-plan-guard.ts';
import { readingEase } from './readability.ts';
import {
  findFaqSection, isQuestionHeading,
} from '../../_shared/seo/articleSections.generated.ts';
import { normalizeContentBrief, type NormalizedBrief } from './content-brief.ts';
import { countSiteLinks, hostOf } from './site-assets.ts';
import { unsourcedStatistics } from './unsourced-stats.ts';
import { ruleHostKind } from '../../_shared/seo/citableSources.generated.ts';
import { textDefects, type TextDefectKind } from './text-defects.ts';
import { ALLOWED_FOREIGN_WORDS, foreignWords, latinTerms, unaccentedKeywordUses } from './foreign-words.ts';
import type {
  SEOAnalyzeRequest,
  SEOAnalyzeResponse,
  ArticlePlan,
  ContentAnalysisResult,
  ContentFix,
  SectionScore,
  GEOScore,
  SerpGuidelines,
  SerpSignalBlob,
} from '../../_shared/seo-types.ts';
import { MIN_ARTICLE_SCORE } from '../../_shared/seo/articleQuality.generated.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const ANALYSIS_CREDIT_COST = 2;

/**
 * How many individually-applicable fixes one check may raise.
 *
 * A check that finds twelve long paragraphs should not put twelve Apply buttons on the
 * screen — past a handful the article wants an editing pass, not a click each. Whatever is
 * over the cap is still REPORTED, as a document-scoped summary naming the real count, so
 * the number is never quietly short (anti-regression rule 3).
 */
const MAX_ANCHORED_FIXES_PER_CHECK = 4;
const TEXT_DEFECT_LABEL: Record<TextDefectKind, (t: string) => string> = {
  doubled_punctuation: (t) => `Doubled punctuation «${t}»`,
  repeated_phrase: (t) => `Repeated words «${t}»`,
  repeated_opener: (t) => `Two sentences in a row open with «${t}»`,
};

/**
 * Which `## Heading` a block sits under, for labelling only.
 *
 * The apply path keys off `anchor` (the verbatim block), never this — a heading name is not
 * unique and these articles are in Greek. This exists so the card can say "under 'Πόσο
 * κοστίζει;'" instead of showing a naked paragraph.
 */
function headingAbove(markdown: string, block: string): string | null {
  const at = markdown.indexOf(block);
  if (at < 0) return null;
  const before = markdown.slice(0, at);
  const headings = before.match(/^#{1,6}\s+.*$/gm);
  if (!headings || headings.length === 0) return null;
  return headings[headings.length - 1].replace(/^#+\s+/, '').trim() || null;
}

/**
 * Fixes that no rewrite of the prose can close.
 *
 * `config` ones are answered somewhere else entirely — meta tags come from the plan,
 * provenance and firsthand experience from the content brief — which is exactly why they
 * sit in the score forever while the fixer runs and runs. Offering an Apply button on them
 * would be offering to fix something the button cannot reach.
 */
const FIX_SCOPE_BY_CATEGORY: Record<string, 'document' | 'config'> = {
  meta_tags: 'config',
  provenance: 'config',
  firsthand_experience: 'config',
  intent_alignment: 'config',
  keyword_density: 'document',
  secondary_keywords: 'document',
  content_depth: 'document',
  geo_entities: 'document',
  entity_authority: 'document',
  links: 'document',
  ai_overview_alignment: 'document',
  related_search_coverage: 'document',
  serp_guidelines: 'document',
};


export async function handleAnalyze(req: Request, body: any): Promise<Response> {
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
  // Only a secret-level caller may specify user_id in the body — a JWT caller is
  // pinned to their own verified id (can't act on behalf of another user).
  const userId = auth.userId ?? (auth.level === 'secret' ? body.user_id : null);
  if (!userId) {
    return jsonResponse({ success: false, error: 'user_id is required' }, 400);
  }

  // Outside the try: the refund lives in the catch and has to know which wallet was charged.
  let workspaceId: string | null = null;
  let debited = 0;

  try {

    if (!body.content_markdown || !body.article_plan) {
      return jsonResponse(
        { success: false, error: 'Missing required fields: content_markdown, article_plan' },
        400,
      );
    }

    // Presence is not shape. `analyzeContent` dereferences the plan's fields directly, so a
    // half-built plan used to reach it and throw — surfacing as a 500 on a request that was
    // simply malformed. Checked BEFORE the debit so a bad request is never billed for.
    const planGaps = missingArticlePlanFields(body.article_plan, ANALYZE_PLAN_FIELDS);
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

    // Debit credits for initial analysis
    const { data: debitResult, error: debitError } = await supabase.rpc(
      'debit_credits',
      {
        p_user_id: userId,
        p_amount: ANALYSIS_CREDIT_COST,
        p_operation_type: 'seo_analyze',
        p_description: `SEO content analysis: "${body.article_plan.title}"`,
        p_metadata: { target_keyword: body.article_plan.primaryKeyword },
        p_workspace_id: workspaceId,
      },
    );

    if (debitError || !debitResult?.[0]?.success) {
      const msg = debitResult?.[0]?.error_message || debitError?.message || 'Insufficient credits';
      return jsonResponse({ success: false, error: msg }, 402);
    }
    debited = ANALYSIS_CREDIT_COST;

    // Freshness needs a DATE, and the authoritative one is on the article row. A
    // client-supplied `content_dated_at` stays supported for content that is not a
    // stored article (an existing page somebody pasted in), but when we know which
    // article this is, the row wins — otherwise the signal grades itself.
    const contentDatedAt = await resolveContentDate(supabase, userId, body);

    const content = body.content_markdown;
    // Normalized at the boundary - see content-brief.ts. Reaches analyzeContent (which
    // reports provenance / firsthand-experience gaps off it).
    const brief = normalizeContentBrief(body.content_brief);

    console.log(`[seo-analyze] Analyzing "${body.article_plan.title}"`);

    // Run analysis
    const siteUrl = typeof body.site_url === 'string' ? body.site_url : null;
    const protectedTerms = Array.isArray(body.protected_terms) ? body.protected_terms.map(String) : null;
    const citableCount = Number.isInteger(body.citable_source_count) ? Number(body.citable_source_count) : null;
    const analysis = analyzeContent(
      content, body.article_plan, body.serp_signals, brief, contentDatedAt, siteUrl, protectedTerms,
      body.serp_guidelines ?? null, citableCount,
    );

    console.log(`[seo-analyze] Initial score: ${analysis.overallScore}/100, ${analysis.fixes.length} issues`);

    const wordCount = content.split(/\s+/).filter(Boolean).length;

    const response: SEOAnalyzeResponse = {
      success: true,
      data: {
        content_markdown: content,
        word_count: wordCount,
        analysis,
        meets_threshold: analysis.overallScore >= MIN_ARTICLE_SCORE,
        credits_used: ANALYSIS_CREDIT_COST,
      },
    };

    return jsonResponse(response);
  } catch (error: any) {
    console.error('[seo-analyze] Error:', error);
    if (debited > 0) try {
      await supabase.rpc('refund_credits', {
        p_user_id: userId,
        p_amount: debited,
        p_operation_type: 'seo_analyze_refund',
        p_description: 'Refund: SEO analysis failed',
        p_metadata: { error: error.message },
        p_workspace_id: workspaceId,
      });
    } catch (refundErr) {
      console.error('[seo-analyze] Refund failed:', refundErr);
    }
    return jsonResponse(
      { success: false, error: error.message || 'Analysis failed' },
      500,
    );
  }
}

// ════════════════════════════════════════════════════════════════
// CONTENT ANALYSIS ENGINE (15+ checks)
// ════════════════════════════════════════════════════════════════

/** Penalty each severity subtracts from the 100-point base. Single source — the
 *  score loop must never drift from it. */
const SEVERITY_PENALTY: Record<ContentFix['severity'], number> = {
  critical: 15,
  high: 10,
  medium: 5,
  low: 2,
};

/**
 * What a set of fixes costs the score, counting each FINDING once.
 *
 * The score used to be `100 - sum(every fix's penalty)`, which made it a function of how
 * many rows the analyzer chose to emit rather than of the article. Anchoring the long
 * paragraphs individually — four applicable fixes plus an overflow summary where there had
 * been one row — dropped a finished article from 66 to 48 without a word of it changing.
 * Fixes carrying the same `penaltyGroup` are facets of one problem and are charged once.
 */
function totalPenalty(fixes: ContentFix[]): number {
  const chargedGroups = new Set<string>();
  let penalty = 0;
  for (const fix of fixes) {
    if (fix.penaltyGroup) {
      if (chargedGroups.has(fix.penaltyGroup)) continue;
      chargedGroups.add(fix.penaltyGroup);
    }
    penalty += SEVERITY_PENALTY[fix.severity] ?? 0;
  }
  return penalty;
}

/** When was this content last written or reviewed? */
async function resolveContentDate(
  supabase: any, userId: string, body: any,
): Promise<string | undefined> {
  const articleId = typeof body?.article_id === 'string' ? body.article_id : '';
  if (!articleId) return typeof body?.content_dated_at === 'string' ? body.content_dated_at : undefined;
  try {
    const { data } = await supabase
      .from('seo_article_freshness')
      .select('user_id, workspace_id, content_dated_at')
      .eq('article_id', articleId)
      .maybeSingle();
    if (!data) return undefined;
    const owns = data.user_id === userId
      || (data.workspace_id && await userHasWorkspaceCapability(supabase, userId, data.workspace_id, 'marketing.seo'));
    if (!owns) return undefined;
    return data.content_dated_at || undefined;
  } catch (e) {
    console.warn('[seo-analyze] freshness lookup failed:', e instanceof Error ? e.message : e);
    return undefined;
  }
}

export function analyzeContent(
  markdown: string,
  plan: ArticlePlan,
  serpSignals?: SerpSignalBlob,
  brief?: NormalizedBrief | null,
  contentDatedAt?: string,
  siteUrl?: string | null,
  /** Our slug, category and searched terms: never flagged as foreign. */
  protectedTerms?: Iterable<string> | null,
  /** Ranges from the pages that rank for the keyword; absent when they were not read. */
  guidelines?: SerpGuidelines | null,
  /** How many informational sources the run offered the writer; null when unknown (not a pipeline run). */
  citableSourceCount?: number | null,
): ContentAnalysisResult {
  const fixes: ContentFix[] = [];
  const content = markdown.toLowerCase();
  const ownTerms = new Set([...ALLOWED_FOREIGN_WORDS, ...(protectedTerms ?? [])]);
  const words = markdown.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const primaryKw = plan.primaryKeyword.toLowerCase();

  // Does the article have an FAQ section, and what does it CALL it?
  const faqSection = findFaqSection(markdown);

  // Extract headings
  const headingMatches = [...markdown.matchAll(/^(#{1,6})\s+(.+)$/gm)];
  const headings = headingMatches.map((m) => ({
    level: m[1].length,
    text: m[2].trim(),
  }));

  // Count keyword occurrences
  const primaryCount = countPhrase(content, primaryKw);
  const primaryDensity = wordCount > 0 ? (primaryCount / wordCount) * 100 : 0;

  const keywordDensity: Record<string, number> = {
    [plan.primaryKeyword]: Math.round(primaryDensity * 100) / 100,
  };
  for (const sec of plan.secondaryKeywords) {
    const count = countPhrase(content, sec.toLowerCase());
    keywordDensity[sec] = wordCount > 0 ? Math.round((count / wordCount) * 100 * 100) / 100 : 0;
  }

  // ── Check 1: Primary keyword density ──
  // ASYMMETRIC ON PURPOSE. Keyword density has not been a positive ranking signal
  // for many years, but stuffing is still a penalty, so the two directions are not
  // mirror images:
  //   - too LOW  → informational only (`low`, NOT auto-fixable).
  if (primaryDensity < 0.4) {
    fixes.push({
      category: 'keyword_density',
      severity: 'low',
      description: `Primary keyword "${plan.primaryKeyword}" appears ${primaryCount}× (${primaryDensity.toFixed(2)}% density) — low enough that topical relevance may be unclear`,
      suggestion: `Check that "${plan.primaryKeyword}" (or a close variation) reads naturally in the intro, at least one H2, and the conclusion. Do NOT pad the body with repetitions to raise this number — density is not a ranking factor.`,
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  } else if (primaryDensity > 2.5) {
    fixes.push({
      category: 'keyword_density',
      severity: 'medium',
      description: `Primary keyword "${plan.primaryKeyword}" density is ${primaryDensity.toFixed(2)}% — possible keyword stuffing`,
      suggestion: `Reduce mentions of "${plan.primaryKeyword}" and use variations instead`,
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 2: Secondary keyword presence ──
  // Accent-folded: a search query is typed without accents, and the article must not be.
  const folded = foldAccents(content);
  const missingSecs = plan.secondaryKeywords
    .slice(0, 5)
    .filter((kw) => countPhrase(folded, foldAccents(kw.toLowerCase())) === 0);
  if (missingSecs.length > 0) {
    fixes.push({
      category: 'secondary_keywords',
      severity: 'medium',
      description: `Missing secondary keywords: ${missingSecs.join(', ')}`,
      suggestion: 'Cover these topics in correctly spelled, accented, grammatical wording. Never paste a search query verbatim, and skip any that names another retailer or brand we do not carry.',
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 3: Primary keyword in first 100 words ──
  const first100 = words.slice(0, 100).join(' ').toLowerCase();
  if (!first100.includes(primaryKw)) {
    fixes.push({
      category: 'keyword_placement',
      severity: 'high',
      description: `Primary keyword "${plan.primaryKeyword}" not found in first 100 words`,
      suggestion: `Add the primary keyword to the introduction paragraph`,
      affectedSection: 'Introduction',
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 4: H1 count and content ──
  const h1s = headings.filter((h) => h.level === 1);
  if (h1s.length === 0) {
    fixes.push({
      category: 'h1_heading',
      severity: 'critical',
      description: 'No H1 heading found',
      suggestion: `Add an H1 heading: "# ${plan.title}"`,
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  } else if (h1s.length > 1) {
    fixes.push({
      category: 'h1_heading',
      severity: 'critical',
      description: `${h1s.length} H1 headings found (should be exactly 1)`,
      suggestion: 'Change extra H1s to H2',
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  } else if (!h1s[0].text.toLowerCase().includes(primaryKw)) {
    fixes.push({
      category: 'h1_heading',
      severity: 'high',
      description: `H1 "${h1s[0].text}" doesn't contain primary keyword "${plan.primaryKeyword}"`,
      suggestion: `Revise H1 to include "${plan.primaryKeyword}"`,
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 5: H2 keyword placement ──
  const h2s = headings.filter((h) => h.level === 2);
  const h2WithKeyword = h2s.some((h) => h.text.toLowerCase().includes(primaryKw));
  if (!h2WithKeyword && h2s.length > 0) {
    fixes.push({
      category: 'h2_keyword',
      severity: 'medium',
      description: `No H2 heading contains the primary keyword "${plan.primaryKeyword}"`,
      suggestion: `Revise at least one H2 to include "${plan.primaryKeyword}" or a variation`,
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 6: Heading hierarchy (no skipped levels) ──
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level > headings[i - 1].level + 1) {
      fixes.push({
        category: 'heading_hierarchy',
        severity: 'medium',
        description: `Skipped heading level: H${headings[i - 1].level} → H${headings[i].level} at "${headings[i].text}"`,
        suggestion: `Change "${headings[i].text}" to H${headings[i - 1].level + 1}`,
        affectedSection: headings[i].text,
        autoFixable: true,
        applied: false,
      });
      break; // Report first occurrence only
    }
  }

  // ── Check 7: Content length ──
  const targetMin = plan.targetWordCount * 0.85;
  const targetMax = plan.targetWordCount * 1.15;
  if (wordCount < targetMin) {
    fixes.push({
      category: 'content_depth',
      severity: 'high',
      description: `Article is ${wordCount} words (target: ${plan.targetWordCount}±15%)`,
      suggestion: `Expand sections to reach at least ${Math.round(targetMin)} words`,
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  } else if (wordCount > targetMax) {
    fixes.push({
      category: 'content_depth',
      severity: 'low',
      description: `Article is ${wordCount} words, ${Math.round(wordCount - targetMax)} over target`,
      suggestion: 'Consider trimming less essential sections',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  // ── Check 7b: Against the pages that rank ──
  if (guidelines && guidelines.pagesRead > 0) {
    const wc = guidelines.wordCount;
    if (wc && wordCount < wc.min) {
      fixes.push({
        category: 'serp_guidelines',
        severity: 'medium',
        description: `Article is ${wordCount} words; every ranking page read is longer (${wc.min}–${wc.max}, median ${wc.median}).`,
        suggestion: `Reach at least ${wc.min} words by answering what the ranking pages answer, not by padding.`,
        affectedSection: null,
        autoFixable: false,
        applied: false,
      });
    }
    const majority = Math.max(2, Math.ceil(guidelines.pagesRead / 2));
    const missingTerms = guidelines.terms
      .filter((t) => t.pagesUsing >= majority && !content.includes(t.term))
      .slice(0, 8)
      .map((t) => t.term);
    if (missingTerms.length >= 3) {
      fixes.push({
        category: 'serp_guidelines',
        severity: 'medium',
        description: `${missingTerms.length} terms most ranking pages use do not appear: ${missingTerms.join(', ')}.`,
        suggestion: 'Cover what these terms stand for where they fit the reader; a term list stuffed in is worse than a gap.',
        affectedSection: null,
        autoFixable: false,
        applied: false,
      });
    }
    const imgs = guidelines.images;
    const ownImages = (markdown.match(/!\[[^\]]*\]\([^)]+\)/g) ?? []).length;
    if (imgs && imgs.min > 0 && ownImages < imgs.min) {
      fixes.push({
        category: 'serp_guidelines',
        severity: 'low',
        description: `Article has ${countOf(ownImages, 'image')}; every ranking page read has at least ${imgs.min} (median ${imgs.median}).`,
        suggestion: 'Add photos of the products or work the article describes.',
        affectedSection: null,
        autoFixable: false,
        applied: false,
      });
    }
  }

  // ── Check 8: Meta title length ──
  if (plan.metaTitle.length > 60) {
    fixes.push({
      category: 'meta_tags',
      severity: 'medium',
      description: `Meta title is ${plan.metaTitle.length} characters (max: 60)`,
      suggestion: 'Shorten meta title to 60 characters or less',
      affectedSection: null,
      autoFixable: false, // Plan-level fix
      applied: false,
    });
  }

  // ── Check 9: Meta description length ──
  if (plan.metaDescription.length > 155) {
    fixes.push({
      category: 'meta_tags',
      severity: 'medium',
      description: `Meta description is ${plan.metaDescription.length} characters (max: 155)`,
      suggestion: 'Shorten meta description to 155 characters or less',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  } else if (plan.metaDescription.length < 120) {
    fixes.push({
      category: 'meta_tags',
      severity: 'low',
      description: `Meta description is ${plan.metaDescription.length} characters (min: 120)`,
      suggestion: 'Extend the meta description to 120-155 characters with what the reader will find',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  const altless = [...markdown.matchAll(/!\[\s*\]\([^)]+\)/g)].length;
  if (altless > 0) {
    fixes.push({
      category: 'meta_tags',
      severity: 'medium',
      description: `${countOf(altless, 'image')} with no description (alt text)`,
      suggestion: 'Describe what each photo shows in the article language',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  // ── Check 10: FAQ section presence ──
  if (plan.faqQuestions.length > 0) {
    if (!faqSection) {
      fixes.push({
        category: 'faq_section',
        severity: 'high',
        description: 'FAQ section not found but planned',
        suggestion: `Add an FAQ section with questions: ${plan.faqQuestions.slice(0, 3).join('; ')}`,
        affectedSection: null,
        autoFixable: true,
        applied: false,
      });
    }
  }

  // ── Check 11: Internal links — real links to this article's own site, or placeholders ──
  const internalLinks = (markdown.match(/\[INTERNAL:/g) || []).length + countSiteLinks(markdown, siteUrl);
  if (internalLinks < 3) {
    fixes.push({
      category: 'links',
      severity: 'medium',
      description: `Only ${internalLinks} internal links (need 3+)`,
      suggestion: siteUrl
        ? "Link 3+ of this site's own pages where the reader would want to go next"
        : 'Add more [INTERNAL: anchor text](topic) placeholders',
      affectedSection: null,
      // A fixer cannot know which of our URLs exist, so it must not be asked to invent one.
      autoFixable: !siteUrl,
      applied: false,
    });
  }

  // ── Check 12: External source citations ──
  // A run that found no informational source had nothing to cite; that is not the writer's gap.
  const externalCitations = sourceCitationCount(markdown, siteUrl);
  const citationsWanted = citableSourceCount == null ? 3 : Math.min(3, citableSourceCount);
  if (externalCitations < citationsWanted) {
    fixes.push({
      category: 'links',
      severity: 'medium',
      description: `Only ${externalCitations} source citation${externalCitations === 1 ? '' : 's'} (${citableSourceCount == null ? 'need 3+' : `${citableSourceCount} informational sources were available`})`,
      suggestion: 'Link the statements a source supports to that source, using only sources an editor has actually read',
      affectedSection: null,
      // A model asked for sources it never read invents them.
      autoFixable: false,
      applied: false,
    });
  }

  // ── Check 12c: Market statistics with no source ──
  const unsourced = unsourcedStatistics(markdown);
  for (const u of unsourced.slice(0, MAX_ANCHORED_FIXES_PER_CHECK)) {
    fixes.push({
      category: 'accuracy',
      severity: 'medium',
      description: `A statistic with no source: «${u.sentence.slice(0, 220)}»`,
      suggestion: 'Link the informational source that states this figure, or remove the figure. Never estimate one.',
      affectedSection: headingAbove(markdown, u.block),
      autoFixable: false,
      applied: false,
      penaltyGroup: 'accuracy:unsourced-statistics',
    });
  }
  if (unsourced.length > MAX_ANCHORED_FIXES_PER_CHECK) {
    fixes.push({
      category: 'accuracy',
      severity: 'medium',
      description: `${unsourced.length} statistics have no source — ${MAX_ANCHORED_FIXES_PER_CHECK} listed individually above`,
      suggestion: 'Source or remove every market statistic',
      affectedSection: null,
      autoFixable: false,
      applied: false,
      penaltyGroup: 'accuracy:unsourced-statistics',
    });
  }

  // ── Check 12b: English left in a non-English article ──
  const foreign = foreignWords(markdown, ownTerms);
  if (foreign.length > 0) {
    fixes.push({
      category: 'language',
      severity: foreign.length > 5 ? 'high' : 'medium',
      description: `${countOf(foreign.length, 'foreign word')} left in the article: ${foreign.slice(0, 15).join(', ')}`,
      suggestion: "Use the article language's own term; keep a foreign word only for a brand, product or colour name, or a term searchers type that way",
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  const metaForeign = foreignWords(`${plan.metaTitle}\n${plan.metaDescription}`, ownTerms);
  if (metaForeign.length > 0) {
    fixes.push({
      category: 'meta_tags',
      severity: 'high',
      description: `Foreign word(s) in the meta title or description: ${metaForeign.slice(0, 10).join(', ')}`,
      suggestion: "The search snippet is the first thing a searcher reads: use the article language's own term",
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  for (const d of textDefects(markdown).slice(0, MAX_ANCHORED_FIXES_PER_CHECK)) {
    const para = markdown.split(d.source).length === 2 ? d.source : null;
    fixes.push({
      category: 'language',
      severity: d.kind === 'doubled_punctuation' ? 'low' : 'medium',
      description: TEXT_DEFECT_LABEL[d.kind](d.text),
      suggestion: 'Correct the slip and change nothing else.',
      affectedSection: para ? headingAbove(markdown, para) : null,
      autoFixable: !!para,
      applied: false,
      ...(para ? { scope: 'section' as const, anchor: para } : {}),
      penaltyGroup: 'language:slips',
    });
  }

  // ── Check 12c: the unaccented spelling belongs in keywords, never in reader-facing text ──
  const unaccented = unaccentedKeywordUses(`${plan.metaTitle}\n${plan.metaDescription}\n${markdown}`, plan.primaryKeyword);
  if (unaccented > 0) {
    fixes.push({
      category: 'language',
      severity: 'medium',
      description: `"${plan.primaryKeyword}" is written without its accents ${countOf(unaccented, 'time')} in the title, description or text`,
      suggestion: 'Write the keyword with its accents wherever a reader sees it; the unaccented form is only for search keywords',
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ── Check 13: Paragraph length ──
  const paragraphs = markdown.split(/\n\n+/).filter((p) => !p.startsWith('#') && p.trim().length > 0);
  const longParagraphs = paragraphs.filter(
    (p) => p.split(/\s+/).length > 80,
  );
  // One fix PER paragraph, each carrying the paragraph verbatim.
  //
  // This used to be a single "N paragraphs exceed 80 words" with `affectedSection: null` —
  // the check had already isolated the offending paragraphs and then discarded them, so the
  // only way to act on it was to rewrite the whole article. Capped: past a handful the
  // article needs an editing pass, not five buttons, and the cap is stated in the summary
  // fix below so the count is never silently short.
  for (const para of longParagraphs.slice(0, MAX_ANCHORED_FIXES_PER_CHECK)) {
    fixes.push({
      category: 'readability',
      severity: 'medium',
      description: `A paragraph runs to ${para.split(/\s+/).length} words`,
      suggestion: 'Break this paragraph into two or three shorter ones. Keep every fact and figure.',
      affectedSection: headingAbove(markdown, para),
      autoFixable: true,
      applied: false,
      scope: 'section',
      anchor: para,
      penaltyGroup: 'readability:long-paragraphs',
    });
  }
  if (longParagraphs.length > MAX_ANCHORED_FIXES_PER_CHECK) {
    fixes.push({
      category: 'readability',
      severity: 'medium',
      description: `${longParagraphs.length} paragraphs exceed 80 words — ${MAX_ANCHORED_FIXES_PER_CHECK} listed individually above`,
      suggestion: 'Break long paragraphs into shorter ones for readability',
      affectedSection: null,
      autoFixable: true,
      applied: false,
      scope: 'document',
      penaltyGroup: 'readability:long-paragraphs',
    });
  }

  // ── Check 14: Sentence length ──
  // Greek uses `;` as its question mark and `·` as a semicolon, so an English-only
  // `[.!?]` split runs whole questions together and under-counts the sentences it is
  // meant to be measuring.
  const sentences = markdown.split(/[.!?;·;]+/).filter((s) => s.trim().length > 0);
  const longSentences = sentences.filter((s) => s.split(/\s+/).length > 35);
  if (longSentences.length > 3) {
    // The PARAGRAPH is the anchor, not the sentence: a sentence has no unique position in
    // the document, and rewriting one in isolation loses the flow either side of it.
    const anchored = new Set<string>();
    for (const sentence of longSentences) {
      if (anchored.size >= MAX_ANCHORED_FIXES_PER_CHECK) break;
      const para = paragraphs.find((p) => p.includes(sentence.trim().slice(0, 60)));
      if (!para || anchored.has(para)) continue;
      anchored.add(para);
      fixes.push({
        category: 'readability',
        severity: 'low',
        description: 'A sentence here runs past 35 words',
        suggestion: 'Split the long sentence. Keep every fact and figure, and keep the language as written.',
        affectedSection: headingAbove(markdown, para),
        autoFixable: true,
        applied: false,
        scope: 'section',
        anchor: para,
        penaltyGroup: 'readability:long-sentences',
      });
    }
    if (anchored.size === 0) {
      fixes.push({
        category: 'readability',
        severity: 'low',
        description: `${longSentences.length} sentences exceed 35 words`,
        suggestion: 'Break long sentences for better readability',
        affectedSection: null,
        autoFixable: true,
        applied: false,
        scope: 'document',
        penaltyGroup: 'readability:long-sentences',
      });
    }
  }

  // ── Check 15: GEO entity coverage ──
  const missingEntities = plan.entityMentions.filter(
    (e) => !content.includes(e.toLowerCase()) && !namesSomeoneElse(e, ownTerms),
  );
  if (missingEntities.length > 0 && plan.entityMentions.length > 0) {
    fixes.push({
      category: 'geo_entities',
      severity: 'medium',
      description: `Missing GEO entities: ${missingEntities.join(', ')}`,
      suggestion: 'Add mentions of these entities in relevant sections',
      affectedSection: null,
      autoFixable: true,
      applied: false,
    });
  }

  // ════════════════════════════════════════════════════════════════
  // Phase 4 — SERP-AWARE GAP CHECKS (6 rules from mention-monitoring)
  // ════════════════════════════════════════════════════════════════
  // Each rule scores the article against the live SERP state captured by
  // the mention-monitoring opportunities call. Skipped silently when
  // signals are absent (Phase 1 enrichment didn't run).
  if (serpSignals) {
    // ── Check 16: Featured-snippet alignment ──
    // If a featured snippet exists, the article needs a 40-60 word direct
    // answer paragraph. Use the existing TL;DR block ([!tldr]) heuristic.
    const fsTarget = serpSignals.featuredSnippetTarget;
    if (fsTarget?.description) {
      const hasTldrBlock = /^\s*>\s*\[!tldr\]/m.test(markdown);
      const hasShortAnswer = paragraphs.some((p) => {
        const wc = p.split(/\s+/).filter(Boolean).length;
        return wc >= 30 && wc <= 80 && p.includes(primaryKw);
      });
      if (!hasTldrBlock && !hasShortAnswer) {
        fixes.push({
          category: 'featured_snippet_target',
          severity: 'high',
          description: `No featured-snippet candidate paragraph found. Currently held by ${fsTarget.domain || 'unknown'}: "${(fsTarget.description || '').slice(0, 120)}"`,
          suggestion: 'Add a [!tldr] block or a 40-60 word paragraph immediately after the H1/lead that directly answers the primary query.',
          affectedSection: 'Lead / TL;DR',
          autoFixable: true,
          applied: false,
        });
      }
    }

    // ── Check 17: AI Overview cited-source coverage ──
    // Only the informational ones count: a shop the AI Overview cites is never ours to link.
    const aiRefs = serpSignals.aiOverviewReferences || [];
    if (aiRefs.length > 0 && serpSignals.aiOverviewBrandMentioned === false) {
      const cited = [...new Set(aiRefs
        .map((r) => (r.domain || (r.url ? hostOf(r.url) : '') || '').toLowerCase().replace(/^www\./, ''))
        .filter((d) => d && ruleHostKind(d) !== null))];
      const matched = cited.some((d) => content.includes(d));
      if (cited.length && !matched) {
        fixes.push({
          category: 'ai_overview_alignment',
          severity: 'medium',
          description: `Article doesn't cite any of the informational sources Google's AI Overview cites: ${cited.slice(0, 5).join(', ')}`,
          suggestion: 'Link the statements these sources support to the page the AI Overview cites, where the article makes them.',
          affectedSection: null,
          autoFixable: false,
          applied: false,
        });
      }
    }

    // ── Check 18: PAA coverage ──
    // Each PAA question Google shows is a search query the article should
    // answer. Compare against H3s + FAQ headings.
    const paaAnswers = serpSignals.paaAnswers || [];
    if (paaAnswers.length > 0) {
      const headingsLower = headings.map((h) => h.text.toLowerCase());
      const missing = paaAnswers
        .map((a) => a.question)
        .filter((q) => {
          const qLower = q.toLowerCase().replace(/[?.]+$/g, '').trim();
          // Loose match: any heading shares ≥3 distinctive words with the question
          const qWords = qLower.split(/\s+/).filter((w) => w.length > 3);
          if (qWords.length === 0) return false;
          return !headingsLower.some((h) => {
            const overlap = qWords.filter((w) => h.includes(w)).length;
            return overlap >= Math.min(3, qWords.length);
          });
        });
      if (missing.length > 0) {
        fixes.push({
          category: 'paa_coverage',
          severity: missing.length >= 3 ? 'high' : 'medium',
          description: `${missing.length} PAA questions not addressed in any heading: ${missing.slice(0, 3).join('; ')}`,
          suggestion: 'Add an H3 (under FAQ) for each missing PAA question with a self-contained 40-80 word answer.',
          // The article's own heading, not the English label. Display-only (the apply path keys
          // off `anchor`), but a fix that says "under Frequently Asked Questions" about a Greek
          // article is pointing at a section the reader cannot find.
          affectedSection: faqSection?.headingText ?? null,
          autoFixable: true,
          applied: false,
        });
      }
    }

    // ── Check 19: Related-search coverage ──
    // Google's "Searches related to" block shows queries that share intent
    // with the primary keyword. Article should mention at least 30% of
    // those terms naturally somewhere in the body (not necessarily as
    // headings — natural cross-references count).
    const related = (serpSignals.relatedSearches || []).filter((t) => !namesSomeoneElse(t, ownTerms));
    if (related.length >= 5) {
      const lowerContent = content;
      const covered = related.filter((t) => {
        const tLower = t.toLowerCase().trim();
        return tLower.length > 0 && lowerContent.includes(tLower);
      });
      const coverageRatio = covered.length / related.length;
      if (coverageRatio < 0.3) {
        const missingRelated = related.filter((t) => !covered.includes(t)).slice(0, 5);
        fixes.push({
          category: 'related_search_coverage',
          severity: 'medium',
          description: `Only ${covered.length}/${related.length} of Google's related searches appear in the article (${Math.round(coverageRatio * 100)}% coverage). Missing: ${missingRelated.join(', ')}`,
          suggestion: 'Mention these related-search terms naturally in body paragraphs or as cross-reference H3s — they share search intent with your primary keyword.',
          affectedSection: null,
          autoFixable: true,
          applied: false,
        });
      }
    }

    // ── Check 20: Entity authority (no Knowledge Panel) ──
    // When Google has no Knowledge Panel for the primary subject, the
    // article needs Wikipedia-style structured definitions to help build
    // entity authority. Look for a definition pattern within the first
    // 300 words referring to the primary keyword.
    if (serpSignals.knowledgeGraphPresent === false) {
      const firstChunk = words.slice(0, 300).join(' ').toLowerCase();
      // Generic structured-definition pattern: "<X> is [a/an/the] <Y>"
      const defNearKw = new RegExp(
        `\\b${escapeRe(primaryKw)}\\b[^.]*\\bis\\s+(an?|the)\\s+\\w+`,
        'i',
      ).test(firstChunk);
      if (!defNearKw) {
        fixes.push({
          category: 'entity_authority',
          severity: 'medium',
          description: `Subject has no Google Knowledge Panel — article needs a structured "<primary keyword> is [a/an/the] [category]" definition in the first 300 words.`,
          suggestion: `Add a Wikipedia-style sentence like "${plan.primaryKeyword} is [a/an] [category] that [function]." early in the article. Pair with [!definition] callouts for adjacent jargon.`,
          affectedSection: 'Lead / Introduction',
          autoFixable: true,
          applied: false,
        });
      }
    }

    // ── Check 21: Intent alignment ──
    // The plan declares searchIntent. If the keyword-intent map disagrees
    // (e.g. plan says "informational" but Google's intent for this exact
    // primary keyword is "commercial"), flag a strategic mismatch.
    const intents = serpSignals.keywordIntents || {};
    const primaryIntent = intents[plan.primaryKeyword] || intents[plan.primaryKeyword.toLowerCase()];
    if (primaryIntent && plan.searchIntent && primaryIntent.toLowerCase() !== plan.searchIntent.toLowerCase()) {
      fixes.push({
        category: 'intent_alignment',
        severity: 'medium',
        description: `Plan declares search intent "${plan.searchIntent}" but Google classifies "${plan.primaryKeyword}" as "${primaryIntent}".`,
        suggestion: primaryIntent.toLowerCase() === 'transactional'
          ? 'Restructure as a product/category page with conversion CTAs, not a blog post.'
          : primaryIntent.toLowerCase() === 'commercial'
            ? 'Add a comparison table or buyer\'s-guide section — commercial-investigation queries need vendor comparison.'
            : primaryIntent.toLowerCase() === 'navigational'
              ? 'This is a brand-search query — consider redirecting traffic to a branded landing page instead of generic content.'
              : 'Simplify to a deep how-to / explainer / FAQ — informational queries reward depth and clarity over conversion.',
        affectedSection: null,
        autoFixable: false, // Strategic — needs human re-plan
        applied: false,
      });
    }
  }

  // HELPFUL-CONTENT CHECKS (Google "Who / How / Why" self-assessment)
  // Neither is auto-fixable: both are answered by configuring the content brief,
  // not by rewriting the draft.

  // ── Check 22: Provenance — who wrote this, and is the automation disclosed ──
  const prov = brief?.provenance;
  const hasAuthor = !!(prov?.authorName || prov?.authorTitle);
  if (!hasAuthor || !prov?.aiDisclosure) {
    const missing: string[] = [];
    if (!hasAuthor) missing.push('no author byline');
    if (!prov?.aiDisclosure) missing.push('no AI-usage disclosure');
    fixes.push({
      category: 'provenance',
      severity: 'medium',
      description: `Article has ${missing.join(' and ')}. Google's helpful-content self-assessment asks who wrote it, how it was produced, and why.`,
      suggestion: 'Set the author, publisher and AI disclosure once in the Brand settings of the website; every article written after that carries them, as schema.org author/publisher and a visible byline. Leaving it unset is better than inventing an author: this is a configuration gap, not a writing one.',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  // ── Check 23: First-hand experience — is there anything here the SERP lacks ──
  // The research, the plan and the SERP signals are all derived from the pages this
  // article is trying to outrank. With no proprietary input the output is, by
  // construction, a restatement of what already ranks.
  const fx = brief?.firsthandExperience;
  const hasFirsthand = !!(
    fx && (fx.proprietaryData?.length || fx.ownedExamples?.length || fx.methodology || fx.credentials)
  );
  if (!hasFirsthand) {
    fixes.push({
      category: 'firsthand_experience',
      severity: 'medium',
      description: 'No first-hand experience supplied — every input to this article was derived from the pages it is competing against.',
      suggestion: 'Add your first-hand facts once in the Brand settings of the website: your own measurements, your own products or projects as examples, how you know it, and what qualifies you. This is the "Experience" in E-E-A-T, and the only input that carries information Google cannot already get from the pages that rank.',
      affectedSection: null,
      autoFixable: false,
      applied: false,
    });
  }

  // ── Calculate overall score ──
  const score = Math.max(0, Math.min(100, 100 - totalPenalty(fixes)));

  // ── Build section scores ──
  // Classify anything that did not classify itself. A fix that carries an `anchor` IS
  // section-scoped by construction; everything else falls to the category map, and an
  // unmapped category lands on `document` — which offers no targeted apply, so a new check
  // that forgets to declare a scope degrades to "cannot be applied surgically" rather than
  // to "applied to the wrong paragraph".
  for (const fix of fixes) {
    if (fix.scope) continue;
    fix.scope = fix.anchor ? 'section' : (FIX_SCOPE_BY_CATEGORY[fix.category] ?? 'document');
  }

  const sectionScores = buildSectionScores(fixes, plan, headings, wordCount, markdown);

  // ── GEO Score (AI-citation-friendliness) ──
  const geoScore = analyzeGEO(markdown, plan, contentDatedAt, siteUrl);

  return {
    overallScore: score,
    wordCount,
    readabilityScore: readingEase(markdown),
    sentimentPolarity: null,
    keywordDensity,
    topEntities: plan.entityMentions.filter((e) => content.includes(e.toLowerCase())),
    fixes,
    geoScore,
    sectionScores,
  };
}

function buildSectionScores(
  fixes: ContentFix[],
  plan: ArticlePlan,
  headings: { level: number; text: string }[],
  wordCount: number,
  markdown: string,
): ContentAnalysisResult['sectionScores'] {
  const makeScore = (categories: string[]): SectionScore => {
    const relevant = fixes.filter((f) => categories.includes(f.category));
    return {
      status: relevant.length === 0 ? 'all_good' : 'issues_found',
      issueCount: relevant.length,
      details: relevant.map((f) => f.description),
    };
  };

  return {
    promptCoverage: makeScore(['section_coverage', 'paa_coverage', 'related_search_coverage']),
    schemaMarkup: { status: 'not_checked', issueCount: 0, details: ['Schema markup is generated after analysis, so it is not scored here.'] },
    keyTerms: makeScore(['secondary_keywords', 'geo_entities', 'entity_authority', 'intent_alignment']),
    metaTags: makeScore(['meta_tags']),
    url: { status: plan.slug.length <= 75 ? 'all_good' : 'issues_found', issueCount: plan.slug.length > 75 ? 1 : 0, details: plan.slug.length > 75 ? ['URL slug exceeds 75 characters'] : [] },
    featuredSnippet: makeScore(['featured_snippet_target']),
    h1Heading: makeScore(['h1_heading']),
    links: makeScore(['links', 'ai_overview_alignment']),
    h2h6Headings: makeScore(['h2_keyword', 'heading_hierarchy']),
    contentDepth: makeScore(['content_depth', 'serp_guidelines']),
    keywordDensity: makeScore(['keyword_density', 'keyword_placement']),
    helpfulContent: makeScore(['provenance', 'firsthand_experience']),
  };
}

/** Links to other sites (legacy `[SOURCE:` markers included): what the article cites. */
export function sourceCitationCount(markdown: string, siteUrl?: string | null): number {
  const own = siteUrl ? hostOf(siteUrl) : null;
  const links = [...markdown.matchAll(/(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)];
  return links.filter((m) => /^\s*SOURCE:/i.test(m[1]) || hostOf(m[2]) !== own).length;
}

// ════════════════════════════════════════════════════════════════
// GEO SCORE — AI Citation Friendliness (10 signals, 0-100)
// ════════════════════════════════════════════════════════════════

// The 11 signals sum to exactly 100. `freshness` was funded by taking 5 points from
// statistics-with-attribution (15 → 10, still tied for the largest bucket) and 5 from
// self-contained-paragraphs (10 → 5, the most mechanical of the writing signals).
// Adding it on top instead would have been silent: `overall` is clamped at 100, so a
// stale article with strong writing signals would have kept a perfect score and the new
// signal would only ever have bitten pages that were already scoring badly.
function analyzeGEO(markdown: string, plan: ArticlePlan, contentDatedAt?: string, siteUrl?: string | null): GEOScore {
  const headingTexts = [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => m[1].trim());
  const content = markdown.toLowerCase();
  const recommendations: string[] = [];

  // 1. Statistics with attribution (10 pts) — "According to [Source]", "data from [Source]"
  const attrPatterns = /according to|data from|research (from|by)|study (from|by)|report (from|by)|survey (from|by)/gi;
  const attrCount = (markdown.match(attrPatterns) || []).length;
  const statisticsWithAttribution = Math.min(10, attrCount * 4);
  if (attrCount < 3) recommendations.push('Add statistics with source attribution (e.g., "According to [Source], 73% of...")');

  // 2. Named entities (10 pts) — proper nouns, company/person names from plan
  const entityCount = plan.entityMentions.filter((e) => content.includes(e.toLowerCase())).length;
  const entityTotal = Math.max(1, plan.entityMentions.length);
  const namedEntities = Math.min(10, Math.round((entityCount / entityTotal) * 10));
  if (entityCount < entityTotal * 0.7) recommendations.push('Include more named entities (companies, people, institutions) for AI citation');

  // 3. Structured definitions (10 pts) — "X is a Y that", "refers to", "defined as"
  const defPatterns = /\b\w+ is (a|an|the) \w+|\brefers to\b|\bdefined as\b|\bknown as\b/gi;
  const defCount = (markdown.match(defPatterns) || []).length;
  const structuredDefinitions = Math.min(10, defCount * 3);
  if (defCount < 2) recommendations.push('Add structured definitions (e.g., "X is a Y that Z") for AI snippet extraction');

  // 4. Expert quotes (10 pts) — "[Name] says", "[Role] at [Company]"
  const quotePatterns = /\b\w+ says\b|\b\w+ explains\b|\b\w+ notes\b|\b\w+ recommends\b|"\s*says \w+|according to \w+ \w+,/gi;
  const quoteCount = (markdown.match(quotePatterns) || []).length;
  const expertQuotes = Math.min(10, quoteCount * 4);
  if (quoteCount < 2) recommendations.push('Add expert quotes or attributed statements for authority signals');

  // 5. FAQ Q&A pairs (10 pts)
  const faqPresent = findFaqSection(markdown) !== null;
  const questionCount = headingTexts.filter(isQuestionHeading).length;
  const faqCoverage = faqPresent
    ? Math.min(10, 5 + Math.min(5, questionCount))
    : Math.min(5, questionCount);
  if (!faqPresent) recommendations.push('Add a clear FAQ section with structured Q&A pairs');

  // 6. Schema markup coverage (10 pts) — check plan.recommendedSchema
  const schemaCount = plan.recommendedSchema?.length || 0;
  const schemaCoverage = Math.min(10, schemaCount * 5);
  if (schemaCount < 2) recommendations.push('Ensure multiple schema types are generated (Article, FAQPage)');

  // 7. Source citations (10 pts) — links to other sites, or [1], [2] style
  const sourceCitations = sourceCitationCount(markdown, siteUrl);
  const bracketCitations = (markdown.match(/\[\d+\]/g) || []).length;
  const totalCitations = sourceCitations + bracketCitations;
  const sourceCitationScore = Math.min(10, totalCitations * 3);
  if (totalCitations < 3) recommendations.push('Cite informational sources (public bodies, standards, universities, independent publications) for the statements they support');

  // 8. Direct answer blocks (10 pts) — 40-60 word paragraphs after a question
  const paragraphs = markdown.split(/\n\n+/);
  let directAnswerCount = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i].trim();
    if (p.endsWith('?') && i + 1 < paragraphs.length) {
      const nextWords = paragraphs[i + 1].split(/\s+/).length;
      if (nextWords >= 30 && nextWords <= 80) directAnswerCount++;
    }
  }
  const directAnswers = Math.min(10, directAnswerCount * 4);
  if (directAnswerCount < 2) recommendations.push('Add concise 40-60 word answer paragraphs after questions for featured snippet targeting');

  // 9. Claim attribution (5 pts) — penalize confident claims with nobody behind them.
  const vagueAuthorityPatterns =
    /\bstudies show\b|\bresearch shows\b|\bexperts (say|agree|recommend)\b|\bit is (widely )?(believed|known|considered)\b|\bmany (believe|say|argue)\b|\bsome (say|argue|believe)\b|\bit'?s no secret\b|\bstatistics show\b/gi;
  const vagueCount = (markdown.match(vagueAuthorityPatterns) || []).length;
  const claimAttribution = Math.max(0, 5 - vagueCount * 2);
  if (vagueCount > 0) {
    recommendations.push(
      `${countOf(vagueCount, 'appeal')} to an unnamed authority ("studies show", "experts agree") — name the source or drop the claim. An unattributed statistic is a liability, not an authority signal.`,
    );
  }

  // 10. Self-contained paragraphs (10 pts) — each paragraph makes a complete claim
  const contentParagraphs = paragraphs.filter((p) => !p.startsWith('#') && p.trim().length > 20);
  const goodParagraphs = contentParagraphs.filter((p) => {
    const words = p.split(/\s+/).length;
    return words >= 20 && words <= 100; // Not too short, not too long
  });
  const selfContainedParagraphs = contentParagraphs.length > 0
    ? Math.min(5, Math.round((goodParagraphs.length / contentParagraphs.length) * 5))
    : 0;
  if (goodParagraphs.length < contentParagraphs.length * 0.6) recommendations.push('Ensure each paragraph is self-contained (20-100 words) with a complete claim');

  // 11. Freshness (10 pts) — how long since this content was last written or reviewed.
  const freshness = scoreFreshness(contentDatedAt, recommendations);

  const overall = statisticsWithAttribution + namedEntities + structuredDefinitions +
    expertQuotes + faqCoverage + schemaCoverage + sourceCitationScore +
    directAnswers + claimAttribution + selfContainedParagraphs + freshness;

  return {
    overall: Math.min(100, overall),
    signals: {
      statisticsWithAttribution,
      namedEntities,
      structuredDefinitions,
      expertQuotes,
      faqCoverage,
      schemaCoverage,
      sourceCitations: sourceCitationScore,
      directAnswers,
      claimAttribution,
      selfContainedParagraphs,
      freshness,
    },
    recommendations: recommendations.slice(0, 5), // Top 5 recommendations
  };
}

/**
 * Content age → 0-10, with the band boundaries the citation research actually measures.
 *
 * Deliberately a step function rather than a smooth decay: the useful output is an
 * instruction ("this needs a refresh"), and a continuous curve turns that into a number
 * that drifts a fraction every week and never crosses a line anybody acts on.
 */
function scoreFreshness(contentDatedAt: string | undefined, recommendations: string[]): number {
  if (!contentDatedAt) return 10; // unpublished draft — see the note at the call site
  const dated = new Date(contentDatedAt);
  if (Number.isNaN(dated.getTime())) return 10;
  const ageDays = Math.max(0, (Date.now() - dated.getTime()) / 86400000);

  if (ageDays <= 90) return 10;   // inside the window where citation rates are measurably higher
  if (ageDays <= 180) {
    recommendations.push(
      `Content is ${Math.round(ageDays)} days old — past the 3-month window where updated pages are cited noticeably more often. Refresh the statistics and examples.`,
    );
    return 7;
  }
  if (ageDays <= 365) {
    recommendations.push(
      `Content is ${Math.round(ageDays / 30)} months old. Re-check every figure and every cited source, then update the review date.`,
    );
    return 4;
  }
  recommendations.push(
    `Content is over a year old (${Math.round(ageDays / 365 * 10) / 10} years). Treat this as a rewrite, not a touch-up — cited sources this old are frequently dead.`,
  );
  return 0;
}

// ════════════════════════════════════════════════════════════════
// UTILITY
// ════════════════════════════════════════════════════════════════

/** A Latin-script name we do not carry (another brand, a retailer): never something the article "misses". */
function namesSomeoneElse(term: string, ownTerms: Set<string>): boolean {
  return latinTerms(term).some((w) => !ownTerms.has(w));
}

function foldAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

function countPhrase(text: string, phrase: string): number {
  if (!phrase) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = text.indexOf(phrase, pos)) !== -1) {
    count++;
    pos += phrase.length;
  }
  return count;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
