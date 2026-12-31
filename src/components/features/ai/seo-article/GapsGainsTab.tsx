import { useState, useMemo } from 'react';
import type { SectionLabels } from '@/services/seo/articleSections';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { RefreshCw } from 'lucide-react';
import type { AddResult, GapsGainsData, MissingTopic } from '@/components/features/ai/seo-article/articleTypes';
import { AddToContentButton } from '@/components/features/ai/seo-article/AddToContentButton';

const GAP_SOURCE_LABEL: Record<NonNullable<MissingTopic['source']>, string> = {
  keyword: 'Searched keyword',
  question: 'People Also Ask',
  competitor_heading: 'Competitor Section',
};

/** What the article does not cover that people search for — and what it already does. */
export function GapsGainsTab({ data, labels, onAddToContent, onReanalyze }: {
  labels: SectionLabels;
  data: GapsGainsData;
  onAddToContent?: (snippet: string) => Promise<AddResult>;
  onReanalyze?: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'gap' | 'gain'>('all');

  const allTopics = useMemo(() => data.all || [], [data.all]);
  const filtered = useMemo(() => {
    if (filter === 'all') return allTopics;
    if (filter === 'gap') return data.gaps || [];
    return data.gains || [];
  }, [allTopics, data.gaps, data.gains, filter]);

  const gapCount = data.gapCount ?? (data.gaps?.length || 0);
  const gainCount = data.gainCount ?? (data.gains?.length || 0);
  const legacy = allTopics.length > 0 && allTopics.every((t) => !t.source);

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Topics people search for around this keyword. A <span className="text-foreground">gap</span> is
        one the article does not cover; a <span className="text-foreground">gain</span> is one it already
        does. Volume is monthly searches.
      </p>

      {legacy && (
        <div className="rounded-lg border border-hairline bg-surface-sunken p-3">
          <p className="text-xs font-semibold">These rows are competitor page titles, not topics</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            They were produced before this panel measured anything: the two figures on each row were
            the same constants for every article. Press <span className="text-foreground">Re-analyse</span> on
            the Optimize tab to rebuild them from the keyword research — it is free.
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant={filter === 'all' ? 'default' : 'outline'} size="sm" onClick={() => setFilter('all')}>
          All ({allTopics.length})
        </Button>
        <Button variant={filter === 'gap' ? 'default' : 'outline'} size="sm" onClick={() => setFilter('gap')}>
          Gaps ({gapCount})
        </Button>
        <Button variant={filter === 'gain' ? 'default' : 'outline'} size="sm" onClick={() => setFilter('gain')}>
          Gains ({gainCount})
        </Button>
      </div>

      <div className="space-y-2">
        {filtered.map((topic, i) => (
          <div key={`${topic.topic}-${i}`} className="flex items-start justify-between gap-3 border-b border-hairline pb-2.5 pt-0.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={topic.type === 'gap' ? 'warning' : 'success'} className="capitalize">
                  {topic.type}
                </Badge>
                <span className="text-sm">{topic.topic}</span>
                {/* Naming it beats hiding it: this is where the demand is, and it is also the one
                    row you should probably not write about. */}
                {topic.competitorBrand && (
                  <Badge variant="neutral" title="This query names a competitor's brand">
                    Competitor Brand
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {topic.source ? GAP_SOURCE_LABEL[topic.source] : 'Competitor page title (unmeasured)'}
                {/* Null means we could not look, which is a different sentence from zero. The SERP
                    client declares competitor headings and never collects them, so today it is
                    always null — saying so beats a column of confident zeroes. */}
                {topic.source && topic.competitorCount != null
                  && ` · ${topic.competitorCount} of the ranked pages cover it`}
                {topic.source && topic.competitorCount == null
                  && ' · competitor coverage not measured'}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <div className="text-right">
                <p className="text-sm tabular-nums">
                  {/* Upstream writes 0 when the API returns nothing, so 0 and "unknown" are the
                      same value. Neither is a number to rank decisions by — say so. */}
                  {topic.searchVolume != null ? topic.searchVolume.toLocaleString() : '—'}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {topic.searchVolume != null ? 'searches/mo' : 'no volume data'}
                </p>
              </div>
              {topic.type === 'gap' && topic.source && onAddToContent && (
                <AddToContentButton
                  /* The note goes INTO the customer's article, under a heading that is already in
                     their language — so an English sentence here is the same defect one button
                     along from the one we just fixed. */
                  snippet={topic.source === 'question'
                    ? `## ${topic.topic}\n\n_${labels.todo.answer}_`
                    : `## ${topic.topic}\n\n_${labels.todo.cover}_`}
                  onAdd={onAddToContent}
                  label="Add section"
                />
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-sm text-muted-foreground">
              {allTopics.length === 0
                ? 'The research behind this article listed no topics to compare it against.'
                : filter === 'gap'
                  ? 'Every researched topic is covered by the article.'
                  : 'None of the researched topics appear in the article yet.'}
            </p>
            {/* An empty surface offers the way out of being empty. Filtered → drop the filter;
                genuinely empty → the free re-analysis, which is what rebuilds this list. */}
            {allTopics.length === 0 ? (
              onReanalyze && (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={onReanalyze}>
                  <RefreshCw className="h-3.5 w-3.5" /> Re-Analyse
                </Button>
              )
            ) : (
              <Button size="sm" variant="outline" onClick={() => setFilter('all')}>
                Show All {allTopics.length}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
