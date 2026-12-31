import { useState, useMemo } from 'react';
import type { SectionLabels } from '@/services/seo/articleSections';
import { Badge } from '@/components/core/ui/badge';
import {
  CheckCircle2, Circle, FileText, TrendingUp, TrendingDown, Minus, Globe, Sparkles, MessageSquare,
  Brain,
} from 'lucide-react';
import { formatNumber } from '@/utils/decimal';
import { safeHref } from '@/utils/safeUrl';
import type { AddResult, ResearchTabData } from '@/components/features/ai/seo-article/articleTypes';
import { AddToContentButton } from '@/components/features/ai/seo-article/AddToContentButton';
import { NoneYet } from '@/components/core/hub/NoneYet';

export function ResearchTab({ data, labels, onAddToContent }: {
  labels: SectionLabels;
  data: ResearchTabData;
  onAddToContent?: (snippet: string) => Promise<AddResult>;
}) {
  const [subTab, setSubTab] = useState<'terms' | 'competition' | 'questions' | 'stats'>('terms');

  const TrendIcon = ({ trend }: { trend: string }) => {
    if (trend === 'up') return <TrendingUp className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />;
    if (trend === 'down') return <TrendingDown className="w-3 h-3 text-red-700 dark:text-red-400" />;
    return <Minus className="w-3 h-3 text-muted-foreground" />;
  };

  // Convert importance number (1-10) to label
  const importanceLabel = (score: number): 'high' | 'medium' | 'low' => {
    if (score >= 7) return 'high';
    if (score >= 4) return 'medium';
    return 'low';
  };

  // Convert statistics object to renderable entries
  const statsEntries = useMemo(() => {
    if (!data.statistics) return [];
    const s = data.statistics;
    const entries: { label: string; value: string | number }[] = [];
    if (s.avgWordCount > 0) entries.push({ label: 'Avg Word Count', value: formatNumber(s.avgWordCount) });
    if (s.avgContentScore > 0) entries.push({ label: 'Avg Content Score', value: s.avgContentScore });
    if (s.publicationDateRange?.earliest) entries.push({ label: 'Earliest Published', value: s.publicationDateRange.earliest });
    if (s.publicationDateRange?.latest) entries.push({ label: 'Latest Published', value: s.publicationDateRange.latest });
    if (Object.keys(s.sentimentDistribution || {}).length > 0) {
      entries.push({ label: 'Sentiments', value: Object.entries(s.sentimentDistribution).map(([k, v]) => `${k}: ${v}`).join(', ') });
    }
    if (Object.keys(s.contentTypeDistribution || {}).length > 0) {
      entries.push({ label: 'Content Types', value: Object.entries(s.contentTypeDistribution).map(([k, v]) => `${k}: ${v}`).join(', ') });
    }
    // A stated reason, not a shrug. Every figure above is a real measurement of the ranked pages,
    // so an empty set means the research stage recorded none for this keyword — which is a fact
    // about the SERP, not a placeholder waiting to fill itself in.
    if (entries.length === 0) {
      entries.push({ label: 'Content Landscape', value: 'The research stage measured none of the ranked pages for this keyword.' });
    }
    return entries;
  }, [data.statistics]);

  return (
    <div className="space-y-4">
      {/* SERP Feature Badges */}
      {data.serpFeatures && (
        <div className="flex flex-wrap gap-2">
          {data.serpFeatures.hasAiOverview && (
            <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 gap-1">
              <Sparkles className="w-3 h-3" />
              AI Overview
            </Badge>
          )}
          {data.serpFeatures.hasFeaturedSnippet && (
            <Badge className="bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 gap-1">
              <FileText className="w-3 h-3" />
              Featured Snippet{data.serpFeatures.featuredSnippetType ? `: ${data.serpFeatures.featuredSnippetType}` : ''}
            </Badge>
          )}
          {data.serpFeatures.hasKnowledgeGraph && (
            <Badge className="bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300 gap-1">
              <Brain className="w-3 h-3" />
              Knowledge Graph
            </Badge>
          )}
          {data.serpFeatures.hasPeopleAlsoAsk && (
            <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 gap-1">
              <MessageSquare className="w-3 h-3" />
              People Also Ask ({data.questions?.length || 0})
            </Badge>
          )}
        </div>
      )}

      {/* AI Overview Sources (expandable) */}
      {data.serpFeatures?.hasAiOverview && data.serpFeatures.aiOverviewSources.length > 0 && (
        <details className="border rounded-lg">
          <summary className="px-3 py-2 text-xs font-medium cursor-pointer hover:bg-muted/50 flex items-center gap-2">
            <Sparkles className="w-3 h-3 text-blue-700 dark:text-blue-400" />
            AI Overview Sources ({data.serpFeatures.aiOverviewSources.length})
          </summary>
          <div className="px-3 pb-3 space-y-1">
            {data.serpFeatures.aiOverviewSources.map((src, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <Globe className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                <span className="text-muted-foreground">{src.domain}</span>
                <span className="truncate">{src.title}</span>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Sub-tab buttons */}
      <div className="flex gap-1 border-b">
        {[
          { key: 'terms', label: 'Key Terms' },
          { key: 'competition', label: 'Competition' },
          { key: 'questions', label: 'Questions' },
          { key: 'stats', label: 'Statistics' },
        ].map((tab) => (
          <button
            key={tab.key}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              subTab === tab.key
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => setSubTab(tab.key as any)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Key Terms — uses KeyTerm from seo-types */}
      {subTab === 'terms' && (
        <div className="space-y-1">
          <div className="grid grid-cols-[1fr_70px_80px_40px_70px] gap-2 text-xs font-medium text-muted-foreground px-3 py-2">
            <span>Term</span>
            <span className="text-center">Usage</span>
            <span className="text-center">Importance</span>
            <span className="text-center">Trend</span>
            <span />
          </div>
          {(data.keyTerms || []).map((term, i) => {
            const imp = importanceLabel(term.importance);
            return (
              <div key={i} className="grid grid-cols-[1fr_70px_80px_40px_70px] gap-2 items-center px-3 py-2 rounded hover:bg-muted/50">
                <span className="text-sm">{term.term}</span>
                <span className="text-xs text-center">{term.usage}x</span>
                <span className="text-center">
                  <span className={`text-xs capitalize ${
                    imp === 'high' ? 'text-red-500 dark:text-red-400' :
                    imp === 'medium' ? 'text-amber-600 dark:text-amber-400' :
                    'text-muted-foreground'
                  }`}>
                    {imp}
                  </span>
                </span>
                <span className="flex justify-center">
                  <TrendIcon trend={term.trend} />
                </span>
                <span className="flex justify-end">
                  {/* Only for a term the draft does not use yet — offering "Add" next to one
                      already written 18 times is the control contradicting the count beside it. */}
                  {term.usage === 0 && (
                    <AddToContentButton
                      snippet={`${term.term}: `}
                      onAdd={onAddToContent}
                    />
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Competition — uses CompetitorData from seo-types */}
      {subTab === 'competition' && (
        <div className="space-y-2">
          {(data.competition || []).map((comp, i) => (
            <div key={i} className="flex items-center justify-between p-3 border rounded-lg">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground font-mono">#{comp.position}</span>
                  <span className="text-sm font-medium truncate">{comp.title}</span>
                </div>
                <a
                  href={safeHref(comp.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline truncate block"
                >
                  {comp.url}
                </a>
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground ml-4">
                <span>{formatNumber(comp.wordCount)} words</span>
                {comp.contentScore != null && comp.contentScore > 0 && (
                  <Badge variant="secondary">{comp.contentScore}</Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Questions — uses QuestionData from seo-types */}
      {subTab === 'questions' && (
        <div className="space-y-2">
          {/*
            * An empty list here is a FINDING, not a blank panel.
            *
            * "πλακάκια μπάνιου θεσσαλονίκη" returns no People Also Ask box at all — a local-intent
            * query, so Google shows a local pack instead. The SERP call succeeded and reported
            * exactly that (`hasPeopleAlsoAsk: false`, features: local_pack, organic, images,
            * related_searches). The panel rendered nothing, which reads as "this is broken" and is
            * indistinguishable from a collector that failed. Say which it is.
            */}
          {(data.questions || []).length === 0 && (
            <div className="rounded-lg border border-hairline bg-surface-sunken p-3">
              <p className="text-xs font-semibold">
                {data.serpFeatures
                  ? (data.serpFeatures.hasPeopleAlsoAsk
                    ? 'The People Also Ask box was there, but no questions came back'
                    : 'Google shows no People Also Ask box for this keyword')
                  : <NoneYet>No questions were collected for this article</NoneYet>}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {data.serpFeatures && !data.serpFeatures.hasPeopleAlsoAsk
                  ? `The search results carry ${data.serpFeatures.serpFeatureTypes?.join(', ') || 'no listed features'} `
                    + 'instead — so there is nothing to answer here, rather than something missing. '
                    + 'The FAQ section in the article was written from the brief.'
                  : 'The research ran before this panel recorded which SERP features were present, so '
                    + 'whether the box was absent or the collector failed cannot be told apart from here.'}
              </p>
            </div>
          )}
          {(data.questions || []).map((q, i) => (
            <div key={i} className="flex items-start gap-3 p-3 border rounded-lg">
              <div className={`mt-0.5 ${q.answered ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground/30'}`}>
                {q.answered ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm">{q.question}</p>
                <Badge variant="outline" className="text-xs mt-1">
                  {q.source === 'paa' ? 'People Also Ask' : q.source}
                </Badge>
              </div>
              {/* An UNANSWERED question is the actionable one: it goes in as a real H2 with a
                  to-write marker, so the draft carries the gap rather than the panel remembering it. */}
              {!q.answered && (
                <AddToContentButton
                  snippet={`## ${q.question}\n\n_${labels.todo.answer}_`}
                  onAdd={onAddToContent}
                  label="Add section"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Statistics — converted from ContentStatistics object */}
      {subTab === 'stats' && (
        <div className="grid grid-cols-2 gap-3">
          {statsEntries.map((stat, i) => (
            <div key={i} className="p-3 border rounded-lg">
              <p className="text-xs text-muted-foreground">{stat.label}</p>
              <p className="text-lg font-semibold mt-1">{stat.value}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
