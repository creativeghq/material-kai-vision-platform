import { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { formatNumber } from '@/utils/decimal';

/**
 * Did the article work — and, when we cannot say, why not.
 *
 * `get_article_decay` derives all of it: the query the page actually ranks for, clicks and
 * impression-weighted position against the previous window, and a verdict. Every absence is its
 * own answer, and the panel SETS the published URL, because a reason with no way to fix it is
 * half a message.
 */
interface DecayRow {
  status: string;
  note: string | null;
  main_query: string | null;
  clicks_now: number | null;
  clicks_prev: number | null;
  position_now: number | null;
  position_prev: number | null;
  position_delta: number | null;
  verdict: string | null;
}

const VERDICT_TONE: Record<string, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  improving: 'success', stable: 'neutral', slipping: 'warning', dropped_out: 'error', new: 'info',
};

const VERDICT_LABEL: Record<string, string> = {
  improving: 'Improving', stable: 'Holding', slipping: 'Slipping',
  dropped_out: 'Dropped Out', new: 'Too new to compare',
};

export function ArticlePerformance({
  articleId, publishedUrl, onSetPublishedUrl,
}: {
  articleId: string;
  publishedUrl: string | null;
  onSetPublishedUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [row, setRow] = useState<DecayRow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [url, setUrl] = useState(publishedUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const { data, error } = await supabase.rpc('get_article_decay', { p_article_id: articleId });
    if (error) { setLoadError(error.message); return; }
    setRow(((data ?? []) as DecayRow[])[0] ?? null);
  }, [articleId]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    const next = url.trim();
    if (!/^https:\/\//i.test(next)) { setSaveError('Give the full https:// URL, exactly as Search Console reports it.'); return; }
    setSaving(true);
    setSaveError(null);
    const r = await onSetPublishedUrl(next);
    setSaving(false);
    if (!r.ok) { setSaveError(r.error ?? 'Nothing was saved.'); return; }
    await load();
  };

  // A read that failed is UNKNOWN, not a page that is doing fine.
  if (loadError) {
    return (
      <Card className="dashboard-card">
        <CardContent className="p-4 text-sm text-muted-foreground">
          Could not read this article&apos;s performance: {loadError}
        </CardContent>
      </Card>
    );
  }
  if (!row) return null;

  const needsUrl = row.status === 'not_collected';

  return (
    <Card className="dashboard-card">
      <CardHeader className="pb-3">
        <CardTitle>How it is doing in search</CardTitle>
        {row.status !== 'ok' && <CardDescription>{row.note}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">
        {needsUrl && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/the-article"
              className="max-w-md flex-1"
              aria-label="Published URL"
            />
            <Button size="sm" onClick={save} disabled={saving || !url.trim()}>
              {saving ? 'Saving…' : 'Watch This Page'}
            </Button>
          </div>
        )}
        {saveError && <p className="text-sm text-destructive">{saveError}</p>}

        {row.status === 'ok' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={VERDICT_TONE[row.verdict ?? ''] ?? 'neutral'}>
                {VERDICT_LABEL[row.verdict ?? ''] ?? 'Unknown'}
              </Badge>
              <span className="text-sm text-muted-foreground">
                on <span className="font-medium text-foreground">{row.main_query}</span> — the query it
                actually ranks for
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <div className="text-xs font-semibold text-muted-foreground">Clicks</div>
                <div className="text-sm tabular-nums">
                  {formatNumber(row.clicks_now ?? 0)}
                  <span className="text-muted-foreground"> from {formatNumber(row.clicks_prev ?? 0)}</span>
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-muted-foreground">Position</div>
                <div className="text-sm tabular-nums">
                  {row.position_now ?? '—'}
                  <span className="text-muted-foreground"> from {row.position_prev ?? '—'}</span>
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-muted-foreground">Change</div>
                <div className="text-sm tabular-nums">
                  {row.position_delta === null
                    ? '—'
                    : `${row.position_delta > 0 ? '+' : ''}${row.position_delta} places`}
                </div>
              </div>
            </div>
            {publishedUrl && (
              <p className="text-xs text-muted-foreground break-all">Watching {publishedUrl}</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
