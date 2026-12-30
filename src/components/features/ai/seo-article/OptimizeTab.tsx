import { useState, useMemo } from 'react';
import { Badge } from '@/components/core/ui/badge';
import { CheckCircle2, MinusCircle, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import type { OptimizeData } from '@/components/features/ai/seo-article/articleTypes';
import { ScoreGauge } from '@/components/features/ai/seo-article/ArticleScore';

// Human-readable names for section score keys
const SECTION_NAMES: Record<string, string> = {
  promptCoverage: 'Prompt Coverage',
  schemaMarkup: 'Schema Markup',
  keyTerms: 'Key Terms',
  metaTags: 'Meta Tags',
  url: 'URL Structure',
  featuredSnippet: 'Featured Snippet',
  h1Heading: 'H1 Heading',
  links: 'Links',
  h2h6Headings: 'H2-H6 Headings',
  contentDepth: 'Content Depth',
  keywordDensity: 'Keyword Density',
  helpfulContent: 'Helpful Content (E-E-A-T)',
};

const GEO_SIGNAL_NAMES: Record<string, string> = {
  statisticsWithAttribution: 'Statistics w/ Attribution',
  namedEntities: 'Named Entities',
  structuredDefinitions: 'Structured Definitions',
  expertQuotes: 'Expert Quotes',
  faqCoverage: 'FAQ Coverage',
  schemaCoverage: 'Schema Coverage',
  sourceCitations: 'Source Citations',
  directAnswers: 'Direct Answers',
  // `authorityTone` is retained for articles generated before 2026-08-10 — the signal
  // was replaced by `claimAttribution`, but their stored geoScore blobs still carry it.
  authorityTone: 'Authority Tone',
  claimAttribution: 'Claim Attribution',
  selfContainedParagraphs: 'Self-Contained Paragraphs',
  freshness: 'Freshness',
};

export function OptimizeTab({ data, overallScore }: { data: OptimizeData; overallScore: number | null }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Convert sectionScores dict to array for rendering
  const sections = useMemo(() => {
    if (!data.sectionScores) return [];
    return Object.entries(data.sectionScores).map(([key, score]) => ({
      key,
      name: SECTION_NAMES[key] || key,
      ...score,
    }));
  }, [data.sectionScores]);

  return (
    <div className="space-y-6">
      {/* Score header */}
      <div className="flex items-center gap-8 flex-wrap">
        {overallScore != null
          ? <ScoreGauge score={overallScore} label="SEO Score" size="lg" />
          : <p className="text-xs text-muted-foreground">Not scored yet.</p>}
        {data.geoScore && (
          <ScoreGauge score={data.geoScore.overall} label="GEO Score" size="lg" />
        )}
        {(data.avgCompetitorScore ?? 0) > 0 && (
          <ScoreGauge score={data.avgCompetitorScore ?? 0} label="Avg Score" size="sm" />
        )}
        {(data.topCompetitorScore ?? 0) > 0 && (
          <ScoreGauge score={data.topCompetitorScore ?? 0} label="Top Score" size="sm" />
        )}
      </div>

      {/* GEO Signal Breakdown */}
      {data.geoScore && (
        <div className="border rounded-lg p-4 space-y-3">
          <h3 className="text-sm font-semibold">GEO Signals (AI Citation Readiness)</h3>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(data.geoScore.signals).map(([key, value]) => (
              <div key={key} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{GEO_SIGNAL_NAMES[key] || key}</span>
                <span className={value > 0 ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}>{value}pts</span>
              </div>
            ))}
          </div>
          {data.geoScore.recommendations.length > 0 && (
            /*
             * Recommendations are the only actionable thing on this tab, and they were five
             * lines of 12px `text-muted-foreground` run together under a grey heading —
             * lighter and smaller than the signal names above them, so the one part of the
             * panel you are meant to DO something about read as a footnote. Each is now its
             * own row: numbered, at body contrast, with the parenthetical example split off
             * as a dimmer example line so the instruction is readable on its own.
             */
            <div className="mt-3 pt-3 border-t space-y-1.5">
              <h4 className="text-xs font-semibold">
                Recommendations
                <span className="ml-1.5 font-normal text-muted-foreground">
                  {data.geoScore.recommendations.length} to raise the GEO score
                </span>
              </h4>
              <ol className="space-y-1.5">
                {data.geoScore.recommendations.map((rec, i) => {
                  // "Add X (e.g. "…")" — the instruction is the part before the example.
                  const split = rec.match(/^(.*?)\s*\((e\.g\.|for|to)\s(.*)\)\s*$/i);
                  const instruction = split ? split[1] : rec;
                  const example = split ? `${split[2]} ${split[3]}` : null;
                  return (
                    <li key={i} className="flex gap-2 text-xs">
                      <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-[10px] font-semibold tabular-nums text-primary">
                        {i + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="text-foreground">{instruction}</span>
                        {example && (
                          <span className="block text-[11px] text-muted-foreground">{example}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      )}

      {/* Section scores */}
      <div className="space-y-2">
        {sections.map((section) => (
          <div key={section.key} className="border rounded-lg">
            <button
              className="w-full flex items-center justify-between p-3 hover:bg-muted/50 transition-colors"
              onClick={() => setExpanded((prev) => ({ ...prev, [section.key]: !prev[section.key] }))}
            >
              <div className="flex items-center gap-2">
                {section.status === 'all_good' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                ) : section.status === 'not_checked' ? (
                  <MinusCircle className="w-4 h-4 text-muted-foreground" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-800 dark:text-amber-400" />
                )}
                <span className="text-sm font-medium">{section.name}</span>
              </div>
              <div className="flex items-center gap-2">
                {section.status === 'not_checked' ? (
                  <span className="text-xs text-muted-foreground">Not checked</span>
                ) : section.issueCount > 0 ? (
                  <Badge variant="secondary" className="text-xs">
                    {section.issueCount} issue{section.issueCount > 1 ? 's' : ''}
                  </Badge>
                ) : (
                  <span className="text-xs text-emerald-700 dark:text-emerald-400">All good</span>
                )}
                {expanded[section.key] ? (
                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-muted-foreground" />
                )}
              </div>
            </button>
            {expanded[section.key] && section.details?.length > 0 && (
              <div className="px-3 pb-3 space-y-1">
                {section.details.map((detail, i) => (
                  <p key={i} className="text-xs text-muted-foreground pl-6">
                    {detail}
                  </p>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
