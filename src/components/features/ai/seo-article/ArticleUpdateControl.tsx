import React, { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { parseEdgeError } from '@/utils/edgeError';
import { Button } from '@/components/core/ui/button';
import { Loader2, RefreshCw } from 'lucide-react';
import { dueReasonText } from '@/services/seo/dueReason';

interface FreshnessRow {
  last_reviewed_at: string | null; content_dated_at: string | null; refresh_interval_days: number; age_days: number; is_due: boolean;
  due_reason: string | null; main_query: string | null; position_now: number | null; position_prev: number | null;
  clicks_now: number | null; clicks_prev: number | null;
}

export function ArticleUpdateControl({ articleId, onChanged, children }: {
  articleId: string;
  onChanged: () => Promise<void> | void;
  children?: React.ReactNode;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<FreshnessRow | null>(null);

  const loadFreshness = useCallback(async () => {
    const { data, error } = await supabase
      .from('seo_article_freshness' as never)
      .select('last_reviewed_at, content_dated_at, refresh_interval_days, age_days, is_due, due_reason, main_query, position_now, position_prev, clicks_now, clicks_prev')
      .eq('article_id', articleId)
      .maybeSingle();
    if (error) console.warn('[ArticleUpdate] freshness unreadable:', error.message);
    setFresh((data as FreshnessRow | null) ?? null);
  }, [articleId]);

  useEffect(() => { void loadFreshness(); }, [loadFreshness]);

  const run = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('seo-api', {
        body: { action: 'update_article', article_id: articleId },
      });
      if (error || !data?.success) {
        const message = error ? (await parseEdgeError(error, 'The review failed.')).message : data?.error;
        toast({ title: 'Could not update the article', description: message || 'Nothing was changed.', variant: 'destructive' });
        return;
      }
      const r = data.data?.update_report ?? {};
      toast({
        title: r.proposed ? `${r.proposed} update${r.proposed === 1 ? '' : 's'} proposed` : 'Nothing out of date',
        description: data.data?.message
          ?? `${r.checked ?? 0} statements checked, ${r.outdated ?? 0} outdated, ${data.data?.credits_used ?? 0} credits used. Review them in Article Suggestions.`,
      });
      await Promise.all([onChanged(), loadFreshness()]);
    } finally {
      setBusy(false);
    }
  };

  const stale = fresh?.is_due === true;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-surface-sunken px-3 py-2">
      <Button
        size="sm"
        variant={stale ? 'secondary' : 'outline'}
        onClick={run}
        disabled={busy}
        className="gap-1.5"
        title="Checks prices, sizes and dates against the linked pages; free when nothing is out of date."
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        {busy ? 'Reviewing' : 'Update Article'}
      </Button>
      {children}
      <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
        {stale && fresh && <Badge variant="warning">Due for refresh: {dueReasonText(fresh)}</Badge>}
        {fresh?.last_reviewed_at
          ? `Last reviewed ${formatDate(fresh.last_reviewed_at)}`
          : `Not reviewed since written${fresh?.content_dated_at ? ` (${formatDate(fresh.content_dated_at)})` : ''}`}
      </span>
    </div>
  );
}
