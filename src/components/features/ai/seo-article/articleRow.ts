import { useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { SEOArticle } from '@/components/features/ai/seo-article/articleTypes';

/** Fold `stages_data.extra` back up to the top level. */
export function hydrateArticle<T extends Record<string, any>>(row: T): T {
  const extra = (row?.stages_data as any)?.extra;
  if (!extra || typeof extra !== 'object') return row;
  const merged: Record<string, any> = { ...row };
  for (const [key, value] of Object.entries(extra)) {
    if (value === null || value === undefined) continue;
    if (merged[key] === null || merged[key] === undefined) merged[key] = value;
  }
  return merged as T;
}

export function useAdaptivePolling(
  articleId: string,
  onData: (data: SEOArticle) => void,
  shouldPoll: boolean,
) {
  useEffect(() => {
    if (!articleId || !shouldPoll) return;

    let pollCount = 0;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let isCancelled = false;

    const getInterval = (count: number): number => {
      if (count < 5) return 1000;
      if (count < 15) return 3000;
      if (count < 30) return 5000;
      return 10000;
    };

    const poll = async () => {
      if (isCancelled) return;

      const { data, error } = await supabase
        .from('seo_articles')
        .select('*')
        .eq('id', articleId)
        .single();

      if (error) {
        console.error('SEO article poll error:', error);
        if (!isCancelled) {
          pollCount++;
          timeoutId = setTimeout(poll, getInterval(pollCount));
        }
        return;
      }

      if (data) {
        onData(hydrateArticle(data) as SEOArticle);

        if (data.status === 'completed' || data.status === 'failed') {
          return; // Stop polling
        }

        if (!isCancelled) {
          pollCount++;
          timeoutId = setTimeout(poll, getInterval(pollCount));
        }
      }
    };

    poll();

    return () => {
      isCancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [articleId, shouldPoll]);
}
