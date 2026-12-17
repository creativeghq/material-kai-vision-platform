/** Apply ONE fix to ONE block of an article — and put it back. */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate } from '../../_shared/auth.ts';
import { resolveAndAssertSeoEntitled } from './entitlement.ts';
import { DEFAULT_CLAUDE_MODEL, generateWithClaude } from '../../_shared/ai-client.ts';
import { refundStage, reserveStage, settleStage, tokenCeiling, tokenCredits, type StageWallet } from './stage-billing.ts';
import { getGenerationPrompt, renderPromptTemplate } from '../../_shared/prompt-utils.ts';
import { normalizeContentBrief, briefList } from './content-brief.ts';
import { analyzeContent } from './analyze.ts';
import { basisOf, storedSuggestions, type ArticleSuggestion } from './suggestion-rules.ts';
import {
  loadOwnedArticle, storedArticlePlan, persistAnalysis, reconciledFaqSchema,
} from './article-access.ts';
import type { ArticlePlan, ContentAnalysisResult } from '../../_shared/seo-types.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/** One block, one model turn: the ceiling is priced on this much input. */
const APPLY_MAX_INPUT_TOKENS = 4000;

/** Claude, not the whole-article fixer's Gemini. */
const APPLY_MODEL_MAX_TOKENS = 4000;

export async function handleApplyFix(req: Request, body: any): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ success: false, error: 'Method not allowed' }, 405);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  const auth = await authenticate(req);
  if (!auth.success) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId ?? (auth.level === 'secret' ? body.user_id : null);
  if (!userId) return jsonResponse({ success: false, error: 'user_id is required' }, 400);

  let workspaceId: string | null = null;
  let reserved = 0;
  let wallet: StageWallet | null = null;

  try {
    const articleId = typeof body.article_id === 'string' ? body.article_id : null;
    const anchor = typeof body.anchor === 'string' ? body.anchor : null;
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : null;
    if (!articleId || !anchor || !instruction) {
      return jsonResponse(
        { success: false, error: 'article_id, anchor and instruction are all required.' },
        400,
      );
    }

    // 404 on a miss AND on a foreign article — never 403, which confirms the id exists
    // (invariant 1). One implementation, shared with reanalyze.
    const loaded = await loadOwnedArticle(supabase, userId, articleId);
    if ('response' in loaded) return loaded.response;
    const article = loaded.article;

    const markdown: string = article.markdown_content || '';
    const occurrences = markdown.split(anchor).length - 1;
    if (occurrences === 0) {
      return jsonResponse({
        success: false,
        error: 'That paragraph is no longer in the article — it has been edited since this '
          + 'suggestion was produced. Re-analyze to get current suggestions.',
      }, 409);
    }
    if (occurrences > 1) {
      return jsonResponse({
        success: false,
        error: 'That exact text appears more than once, so there is no single place to apply '
          + 'this. Edit it by hand rather than have the fix land in the wrong paragraph.',
      }, 409);
    }

    const { workspaceId: resolvedWs, response: entResponse } = await resolveAndAssertSeoEntitled(supabase, userId, article.workspace_id);
    workspaceId = resolvedWs ?? null;
    if (entResponse) return entResponse;

    wallet = { userId, workspaceId, opType: 'seo_apply_fix' };
    const ceiling = await tokenCeiling(supabase, DEFAULT_CLAUDE_MODEL, APPLY_MAX_INPUT_TOKENS, APPLY_MODEL_MAX_TOKENS, 20);
    const hold = await reserveStage(supabase, wallet, ceiling, `SEO fix applied: ${instruction.slice(0, 80)}`, {
      article_id: articleId, block_chars: anchor.length,
    });
    if (!hold.ok) return jsonResponse({ success: false, error: hold.error }, 402);
    reserved = ceiling;

    const brief = normalizeContentBrief(article.content_brief);
    const voice = brief
      ? `\nKeep this voice: ${briefList(brief.brandVoice.toneAttributes)}. `
        + `${brief.brandVoice.writingStyle || ''}`.trim()
      : '';

    // From the DB, never inline. An inline copy is invisible when it fires: the admin edits
    // `seo_fix_block_user` at /admin/ai-configs, the edit saves, and nothing changes —
    // exactly the failure `prompt_registry` exists to stop. No fallback either; it raises.
    const prompt = renderPromptTemplate(
      await getGenerationPrompt(supabase, 'seo_fix_block_user'),
      { instruction, voice_instructions: voice, block: anchor },
    );

    const result = await generateWithClaude(prompt, {
      task: 'seo_apply_fix',
      temperature: 0.3,
      maxTokens: APPLY_MODEL_MAX_TOKENS,
      model: DEFAULT_CLAUDE_MODEL,
      userId,
      workspaceId: workspaceId ?? undefined,
    });
    const actualCredits = await tokenCredits(supabase, result.model, result.usage);

    if (result.finishReason === 'length') {
      throw new Error('The rewrite hit the token ceiling and would have been truncated — nothing was changed.');
    }

    let revised = result.text.trim();
    if (revised.startsWith('```')) revised = revised.replace(/^```[a-z]*\n?/, '').replace(/```$/, '').trim();
    if (!revised) throw new Error('The model returned an empty block — nothing was changed.');

    const next = markdown.replace(anchor, revised);
    if (next === markdown) {
      // Nothing to save, and charging for a no-op would be charging for nothing.
      throw new Error('The rewrite came back identical — nothing was changed.');
    }

    // Preview: the paid rewrite becomes a pending suggestion; the article changes only when the user adds it.
    if (body.preview === true) {
      const { data: current } = await supabase.from('seo_articles').select('stages_data').eq('id', articleId).single();
      const stored = (current?.stages_data ?? {}) as { extra?: Record<string, unknown> };
      const suggestion: ArticleSuggestion = {
        id: crypto.randomUUID(),
        source: 'analysis',
        title: instruction.slice(0, 120),
        kind: 'replace',
        find: anchor,
        replace: revised,
        basis: basisOf({ source: 'analysis', point: instruction, anchor }),
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      const others = storedSuggestions(stored.extra?.suggestions).filter((s) => !(s.status === 'pending' && s.basis === suggestion.basis));
      const { error: saveErr } = await supabase.from('seo_articles')
        .update({ stages_data: { ...stored, extra: { ...(stored.extra ?? {}), suggestions: [...others, suggestion] } } })
        .eq('id', articleId);
      if (saveErr) throw new Error(`Could not store the preview: ${saveErr.message}`);
      const creditsUsed = await settleStage(supabase, wallet, reserved, actualCredits, { article_id: articleId, model: result.model, preview: true });
      reserved = 0;
      return jsonResponse({ success: true, data: { article_id: articleId, suggestion, credits_used: creditsUsed } });
    }

    // Re-analyse. `analyzeContent` is pure TypeScript with no model call, so this is free and
    // immediate — there is no reason to hand back a stale answer.
    const plan = storedArticlePlan(article) as ArticlePlan | null;
    let score: number | null = null;
    let readability: number | null = null;
    let reanalysed: ContentAnalysisResult | null = null;
    if (plan) {
      try {
        reanalysed = analyzeContent(next, plan, undefined, brief, undefined);
        score = reanalysed.overallScore;
        readability = reanalysed.readabilityScore;
      } catch (scoreErr) {
        // A re-score that fails must not lose the edit the user just paid for.
        console.error('[seo-apply-fix] re-score failed, saving the edit anyway:', scoreErr);
      }
    }

    const capturedAt = new Date().toISOString();
    // Snapshot BEFORE-state, written in the SAME statement as the new body so the two can never
    // disagree about which text the snapshot precedes — and, when the re-analysis succeeded, the
    // refreshed fix list goes with them for the same reason.
    const snapshot = {
      markdown_content: next,
      previous_markdown: markdown,
      previous_markdown_at: capturedAt,
      previous_markdown_label: instruction.slice(0, 200),
      updated_at: capturedAt,
    };
    const faqFix = reconciledFaqSchema(article, next);
    const writeErr = reanalysed
      ? (await persistAnalysis(supabase, article, reanalysed, snapshot, faqFix)).error
      : (await supabase.from('seo_articles').update(snapshot).eq('id', articleId)).error?.message ?? null;
    if (writeErr) throw new Error(`Could not save the revised article: ${writeErr}`);

    const creditsUsed = await settleStage(supabase, wallet, reserved, actualCredits, { article_id: articleId, model: result.model });
    reserved = 0;

    return jsonResponse({
      success: true,
      data: {
        article_id: articleId,
        markdown_content: next,
        revised_block: revised,
        seo_score: score,
        readability_score: readability,
        analysis: reanalysed,
        can_revert: true,
        reverts_to: capturedAt,
        credits_used: creditsUsed,
      },
    });
  } catch (error: any) {
    if (wallet && reserved > 0) await refundStage(supabase, wallet, reserved, String(error?.message ?? error));
    console.error('[seo-apply-fix] Error:', error);
    return jsonResponse({ success: false, error: error?.message || 'Could not apply the fix' }, 500);
  }
}

/**
 * One step back. Free — it is a column swap, not a model call.
 *
 * Swaps rather than discards: reverting stores what you reverted FROM, so a revert can
 * itself be undone. Without that, clicking Revert by mistake destroys the applied edit as
 * irrecoverably as the thing Revert exists to protect against.
 */
export async function handleRevertFix(req: Request, body: any): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ success: false, error: 'Method not allowed' }, 405);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  const auth = await authenticate(req);
  if (!auth.success) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId ?? (auth.level === 'secret' ? body.user_id : null);
  if (!userId) return jsonResponse({ success: false, error: 'user_id is required' }, 400);

  try {
    const articleId = typeof body.article_id === 'string' ? body.article_id : null;
    if (!articleId) return jsonResponse({ success: false, error: 'article_id is required' }, 400);

    const loaded = await loadOwnedArticle(supabase, userId, articleId);
    if ('response' in loaded) return loaded.response;
    const article = loaded.article;

    // `previous_markdown` is not in the shared column list — it is this handler's alone.
    const { data: prev, error: prevErr } = await supabase
      .from('seo_articles')
      .select('previous_markdown, previous_markdown_label')
      .eq('id', articleId)
      .maybeSingle();
    if (prevErr) return jsonResponse({ success: false, error: prevErr.message }, 500);
    if (!prev?.previous_markdown) {
      return jsonResponse({ success: false, error: 'There is no previous draft to revert to.' }, 409);
    }

    const restored: string = prev.previous_markdown;
    // The brief was passed as `null` here and as the real brief on the way in, so a revert used
    // to hand back a score the apply path would never have produced for the same text — the
    // provenance and firsthand-experience checks read the brief.
    const brief = normalizeContentBrief(article.content_brief);
    const plan = storedArticlePlan(article) as ArticlePlan | null;
    let score: number | null = null;
    let readability: number | null = null;
    let reanalysed: ContentAnalysisResult | null = null;
    if (plan) {
      try {
        reanalysed = analyzeContent(restored, plan, undefined, brief, undefined);
        score = reanalysed.overallScore;
        readability = reanalysed.readabilityScore;
      } catch { /* the restore matters more than the score */ }
    }

    const now = new Date().toISOString();
    // Swap, so the revert is itself undoable — and re-analyse, because the fix list describes
    // the text that is in the article, which as of this statement is the restored one.
    const snapshot = {
      markdown_content: restored,
      previous_markdown: article.markdown_content,
      previous_markdown_at: now,
      previous_markdown_label: `Undo of: ${prev.previous_markdown_label ?? 'an applied fix'}`.slice(0, 200),
      updated_at: now,
    };
    // The FAQ schema follows the body back. Adding a question wrote both; without this,
    // reverting restored only the markdown and left the schema claiming an entry the article no
    // longer shows — measured immediately after add_faq shipped: 6 headings, 8 schema entries.
    const faqFix = reconciledFaqSchema(article, restored);
    const writeErr = reanalysed
      ? (await persistAnalysis(supabase, article, reanalysed, snapshot, faqFix)).error
      : (await supabase.from('seo_articles').update(snapshot).eq('id', articleId)).error?.message ?? null;
    if (writeErr) return jsonResponse({ success: false, error: writeErr }, 500);

    return jsonResponse({
      success: true,
      data: {
        article_id: articleId,
        markdown_content: restored,
        seo_score: score,
        readability_score: readability,
        analysis: reanalysed,
        can_revert: true,
      },
    });
  } catch (error: any) {
    console.error('[seo-revert-fix] Error:', error);
    return jsonResponse({ success: false, error: error?.message || 'Could not revert' }, 500);
  }
}
