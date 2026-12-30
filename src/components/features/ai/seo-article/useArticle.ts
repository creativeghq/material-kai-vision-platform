import { useEffect, useState, useMemo, useCallback } from 'react';
import { linkAnchor } from '@/components/features/ai/seo-article/articleLinks';
import { supabase } from '@/integrations/supabase/client';
import { fixListState } from '@/components/features/ai/seoFixState';
import { findConclusionLine, sectionLabelsFor } from '@/services/seo/articleSections';
import { useToast } from '@/hooks/use-toast';
import type { AddResult, SEOArticle } from '@/components/features/ai/seo-article/articleTypes';
import { hydrateArticle, useAdaptivePolling } from '@/components/features/ai/seo-article/articleRow';

export interface SEOArticleViewerProps {
  articleId?: string;
  initialArticle?: SEOArticle; // Demo / offline mode — skips Supabase fetch
}

/** One article: loading it, following it while it is written, and every change made to it. */
export function useArticle({ articleId, initialArticle }: SEOArticleViewerProps) {
  const [article, setArticle] = useState<SEOArticle | null>(initialArticle ?? null);
  const [loading, setLoading] = useState(!initialArticle && !!articleId);

  const isInProgress = !!article && !['completed', 'failed'].includes(article.status);

  const [loadError, setLoadError] = useState<string | null>(null);
  const reloadArticle = useCallback(async () => {
    if (!articleId) return;
    const { data, error } = await supabase
      .from('seo_articles')
      .select('*')
      .eq('id', articleId)
      .single();

    setLoadError(error && error.code !== 'PGRST116' ? error.message : null);
    if (!error && data) {
      setArticle(hydrateArticle(data) as SEOArticle);
    }
  }, [articleId]);

  // Initial fetch — skipped when initialArticle is provided (demo mode)
  useEffect(() => {
    if (initialArticle || !articleId) return;
    void reloadArticle().finally(() => setLoading(false));
  }, [articleId, initialArticle, reloadArticle]);

  // Adaptive polling while in progress — disabled in demo mode
  useAdaptivePolling(
    articleId ?? '',
    (data) => setArticle(data),
    !initialArticle && !!isInProgress,
  );

  /**
   * How to name a section, and what to write under one, in THIS article's language.
   *
   * The two "Add section" buttons write straight into the customer's markdown, so anything they
   * paste is part of the document — not UI chrome that gets to stay English.
   */
  const articleLabels = useMemo(
    () => sectionLabelsFor(article?.language_code, article?.markdown_content),
    [article?.language_code, article?.markdown_content],
  );

  /**
   * Apply ONE fix to ONE paragraph.
   *
   * Goes through `seo-api` rather than writing markdown from here: the rewrite is a model
   * call that has to be billed, refunded on failure, and snapshotted for Revert — none of
   * which a client-side `.update()` can do. The whole revised article comes back, so the
   * viewer never re-derives what the splice did.
   */
  const { toast } = useToast();
  const [applyingAnchor, setApplyingAnchor] = useState<string | null>(null);
  const [reanalyzing, setReanalyzing] = useState(false);
  const applyFix = useCallback(async (fix: { anchor: string; suggestion: string }) => {
    if (!article?.id || applyingAnchor) return;
    setApplyingAnchor(fix.anchor);
    try {
      const { data, error } = await supabase.functions.invoke('seo-api', {
        body: {
          action: 'apply_fix',
          article_id: article.id,
          anchor: fix.anchor,
          instruction: fix.suggestion,
          preview: true,
        },
      });
      if (error || !data?.success) {
        toast({
          title: 'Could not apply that fix',
          // The edge function's own words: it distinguishes "the paragraph moved on" from
          // "it appears twice" from "out of credits", and each needs a different response.
          description: data?.error || error?.message || 'Nothing was changed.',
          variant: 'destructive',
        });
        return;
      }
      await reloadArticle();
      toast({
        title: 'Preview ready',
        description: 'Nothing changed yet: see it under Article Suggestions on the Content tab, then add or dismiss it.',
      });
    } finally {
      setApplyingAnchor(null);
    }
  }, [article, applyingAnchor, toast, reloadArticle]);

  const revertFix = useCallback(async () => {
    if (!article?.id) return;
    const { data, error } = await supabase.functions.invoke('seo-api', {
      body: { action: 'revert_fix', article_id: article.id },
    });
    if (error || !data?.success) {
      toast({ title: 'Could not revert', description: data?.error || error?.message, variant: 'destructive' });
      return;
    }
    setArticle((prev) => (prev ? {
      ...prev,
      markdown_content: data.data.markdown_content,
      seo_score: data.data.seo_score ?? prev.seo_score,
      overall_score: data.data.seo_score ?? prev.overall_score,
      readability_score: data.data.readability_score ?? prev.readability_score,
      content_analysis: data.data.analysis ?? prev.content_analysis,
    } : prev));
    toast({ title: 'Reverted', description: 'The previous draft is back.' });
  }, [article, toast]);

  /**
   * Add a question (and an answer) to the article's FAQ section.
   *
   * Returns whether it landed, so the form can stay open with the text still in it when it did
   * not — retyping a question you just wrote because a request failed is its own small insult.
   */
  const addFaq = useCallback(async (question: string, answer: string): Promise<boolean> => {
    if (!article?.id) return false;
    const { data, error } = await supabase.functions.invoke('seo-api', {
      body: { action: 'add_faq', article_id: article.id, question, ...(answer ? { answer } : {}) },
    });
    if (error || !data?.success) {
      toast({
        title: 'Could not add that question',
        description: data?.error || error?.message || 'Nothing was changed.',
        variant: 'destructive',
      });
      return false;
    }
    setArticle((prev) => (prev ? {
      ...prev,
      markdown_content: data.data.markdown_content,
      content_analysis: data.data.analysis ?? prev.content_analysis,
      gaps_gains_data: data.data.gaps_gains ?? prev.gaps_gains_data,
      brief_data: prev.brief_data
        ? {
          ...prev.brief_data,
          faqQuestions: [...(prev.brief_data.faqQuestions ?? []), { id: data.data.question, question: data.data.question }],
        }
        : prev.brief_data,
      previous_markdown_at: data.data.reverts_to,
    } : prev));
    toast({
      title: 'Added to the FAQ',
      description: data.data.created_section
        ? 'The article had no FAQ section, so one was created before the conclusion.'
        : `Added under “${data.data.heading}”. You can revert this.`,
    });
    return true;
  }, [article, toast]);

  /** Where the article went live. Stated by the operator; nothing here guesses a URL. */
  const setPublishedUrl = useCallback(async (next: string): Promise<{ ok: boolean; error?: string }> => {
    if (!article?.id) return { ok: false, error: 'This article has no id to save against.' };
    const { data, error } = await supabase
      .from('seo_articles')
      .update({ published_url: next, published_at: new Date().toISOString() })
      .eq('id', article.id)
      .select('id');
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: 'Only the person who created this article can set where it is published.' };
    setArticle((prev) => (prev ? { ...prev, published_url: next } : prev));
    return { ok: true };
  }, [article?.id]);

  /** Every change to the text goes through here: saved with a way back, and scored, in one call. */
  const saveMarkdown = useCallback(async (next: string): Promise<{ ok: boolean; error?: string }> => {
    if (!article?.id) return { ok: false, error: 'This article has no id to save against.' };
    const { data, error } = await supabase.functions.invoke('seo-api', {
      body: { action: 'reanalyze', article_id: article.id, markdown_content: next },
    });
    if (error || !data?.success) {
      return { ok: false, error: data?.error || error?.message || 'Nothing was saved.' };
    }
    setArticle((prev) => (prev ? {
      ...prev,
      markdown_content: data.data.markdown_content ?? next,
      word_count: data.data.word_count ?? prev.word_count,
      content_analysis: data.data.analysis ?? prev.content_analysis,
      seo_score: data.data.seo_score ?? prev.seo_score,
      overall_score: data.data.seo_score ?? prev.overall_score,
      readability_score: data.data.readability_score ?? prev.readability_score,
      previous_markdown_at: data.data.reverts_to ?? prev.previous_markdown_at,
    } : prev));
    toast({
      title: data.data.scored === false ? 'Saved, not scored' : `Saved — score ${data.data.seo_score}/100`,
      // A score we could not compute is stated, never left as the old number beside new text.
      description: data.data.scored === false
        ? data.data.score_unavailable
        : `${data.data.word_count ?? '?'} words.`,
    });
    return { ok: true };
  }, [article?.id, toast]);

  /** Link a suggested page where the article mentions it. */
  const applyInterlink = useCallback(async (anchor: string, url: string): Promise<AddResult> => {
    const md = article?.markdown_content ?? '';
    if (md.includes(`](${url})`)) return 'exists';
    const next = linkAnchor(md, anchor, url);
    return next && (await saveMarkdown(next)).ok ? 'inserted' : 'failed';
  }, [article?.markdown_content, saveMarkdown]);

  /** Take something the Research tab found and put it in the draft, above the closing section. */
  const addToContent = useCallback(async (snippet: string): Promise<AddResult> => {
    const md = article?.markdown_content ?? '';
    if (md.includes(snippet.trim())) return 'exists';
    const lines = md.replace(/\s+$/, '').split('\n');
    const closing = findConclusionLine(md);
    const next = closing === -1
      ? `${lines.join('\n')}\n\n${snippet.trim()}\n`
      : [...lines.slice(0, closing), snippet.trim(), '', ...lines.slice(closing)].join('\n');
    return (await saveMarkdown(next)).ok ? 'inserted' : 'failed';
  }, [article?.markdown_content, saveMarkdown]);

  const reanalyze = useCallback(async () => {
    if (!article?.id || reanalyzing) return;
    setReanalyzing(true);
    try {
      const { data, error } = await supabase.functions.invoke('seo-api', {
        body: { action: 'reanalyze', article_id: article.id },
      });
      if (error || !data?.success) {
        toast({
          title: 'Could not re-analyse',
          description: data?.error || error?.message || 'Nothing was changed.',
          variant: 'destructive',
        });
        return;
      }
      setArticle((prev) => (prev ? {
        ...prev,
        content_analysis: data.data.analysis,
        seo_score: data.data.seo_score ?? prev.seo_score,
        overall_score: data.data.seo_score ?? prev.overall_score,
        readability_score: data.data.readability_score ?? prev.readability_score,
      } : prev));
      const n = data.data.applicable_fixes ?? 0;
      toast({
        title: `Score ${data.data.seo_score}/100`,
        // Say how many can be ACTED on, not just how many were found: "9 issues" next to zero
        // buttons is the confusion this whole card exists to remove.
        description: n > 0
          ? `${n} ${n === 1 ? 'fix can' : 'fixes can'} be applied to a single paragraph.`
          : 'No issue here can be fixed by rewriting one paragraph.',
      });
    } finally {
      setReanalyzing(false);
    }
  }, [article, reanalyzing, toast]);

  /**
   * What the Apply card should say. `fixListState` is exported and unit-tested: the branch that
   * matters (an analysis older than anchoring) is invisible from the types, since a fix with no
   * `scope` is a perfectly valid fix.
   */
  const fixState = useMemo(() => fixListState(article?.content_analysis), [article?.content_analysis]);

  return {
    article, loading, loadError, isInProgress, reloadArticle, articleLabels, applyInterlink, addToContent, applyingAnchor,
    applyFix, revertFix, addFaq, setPublishedUrl, saveMarkdown, reanalyzing, reanalyze, fixState,
  };
}
