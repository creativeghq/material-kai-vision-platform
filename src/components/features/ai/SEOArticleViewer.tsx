/**
 * SEOArticleViewer — Frase-style SEO article viewer with 5 tabs
 *
 * Embeddable in agent chat AND standalone pages.
 * Polls seo_articles table for async pipeline progress.
 *
 * Tabs: Optimize | Brief | Gaps/Gains | Research | Inter-linking
 *
 * Type interfaces match the actual data structures written by seo-pipeline/index.ts
 * and defined in _shared/seo-types.ts (ArticleOutput).
 */

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { supabase } from '@/integrations/supabase/client';
// Import-free so it can be unit-tested as a value — importing this file boots the Supabase
// client, which is why the verdict was never covered while it lived here.
import { fixListState, FIX_STATE_COPY, type FixListState } from './seoFixState';
import { ArticleSuggestionsPanel } from './ArticleSuggestionsPanel';
import { ArticleSearchPerformance } from './ArticleSearchPerformance';
import { ArticleSourcesPanel, type CitableSourcesLedger } from './ArticleSourcesPanel';
import { WriterLessonsPanel } from './WriterLessonsPanel';
import {
  findConclusionLine, findFaqSection, sectionLabelsFor, type SectionLabels,
} from '@/services/seo/articleSections';
import { Link } from 'react-router-dom';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/core/ui/accordion';
import { Badge } from '@/components/core/ui/badge';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { parseEdgeError } from '@/utils/edgeError';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/core/ui/dialog';
import { Progress } from '@/components/core/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  CheckCircle2,
  MinusCircle,
  Circle,
  Loader2,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Maximize2,
  FileText,
  BarChart3,
  Search,
  Link2,
  ListChecks,
  Copy,
  Check,
  TrendingUp,
  TrendingDown,
  Minus,
  Globe,
  Sparkles,
  MessageSquare,
  Brain,
  Zap,
  Lightbulb,
  Info,
  AlertOctagon,
  Quote,
  BookOpen,
  Undo2, Wand2, RefreshCw, Plus, Pencil, Download, FileJson,
} from 'lucide-react';
import { articleExportFilename, buildArticleExport } from '@/services/seo/articleExport';
import { dueReasonText } from '@/services/seo/dueReason';
import { PublishToWordPressButtons } from './PublishToWordPressButtons';
import { ArticleVersionHistory } from './ArticleVersionHistory';
import { BrandGapNotice } from './BrandGapNotice';
import { ArticleImageSlots } from './ArticleImageSlots';
import { ArticleRefreshControl } from './ArticleRefreshControl';
import { CALLOUT_KIND_PATTERN, type CalloutKind } from '@/services/seo/calloutKinds';

// ─── Types (matching seo-pipeline output / ArticleOutput) ───────

interface SEOArticle {
  id: string;
  title: string | null;
  slug: string | null;
  target_keyword: string;
  secondary_keywords: string[];
  content_type: string;
  markdown_content: string | null;
  photo_sizes?: Record<string, { width: number; height: number }> | null;
  /**
   * The language the article was commissioned in, folded up from `stages_data.extra`.
   *
   * Null on every row written before the pipeline started recording it — `sectionLabelsFor`
   * falls back to the document's own script, then to English.
   */
  language_code?: string | null;
  meta_title: string | null;
  meta_description: string | null;
  article_plan: any;
  content_brief: any;
  content_analysis: any;
  schema_markup: any;
  faq_schema: any;
  optimize_data: OptimizeData | null;
  brief_data: BriefData | null;
  gaps_gains_data: GapsGainsData | null;
  research_tab_data: ResearchTabData | null;
  interlinking_data: InterlinkingData | null;
  overall_score: number | null;
  seo_score: number | null;
  readability_score: number | null;
  previous_markdown_at?: string | null;
  /** Where this article actually went live. Without it nothing can be matched to Search Console. */
  published_url?: string | null;
  published_at?: string | null;
  website_id?: string | null;
  workspace_id?: string | null;
  word_count: number;
  reading_time_minutes: number;
  keyword_density: any;
  status: string;
  progress_percentage: number;
  current_stage: string | null;
  stages_data: any;
  pipeline_log: string[];
  credits_used: number;
  credits_by_stage?: Record<string, number> | null;
  site_url?: string | null;
  citable_sources?: CitableSourcesLedger | null;
  location_code?: number | null;
  processing_time_ms: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** The whole article as one JSON document to publish elsewhere: copy it or download it. */
function ArticleExportPanel({ article }: { article: SEOArticle }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const [html, setHtml] = useState<{ markdown: string; html: string } | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const markdown = article.markdown_content ?? '';
  const sizesKey = JSON.stringify(article.photo_sizes ?? {});
  useEffect(() => {
    if (!markdown) return;
    let live = true;
    setRenderError(null);
    import('@/services/seo/articleHtml')
      .then(({ renderArticleHtml }) => { if (live) setHtml({ markdown, html: renderArticleHtml(markdown, JSON.parse(sizesKey)) }); })
      .catch((e: unknown) => { if (live) setRenderError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [markdown, sizesKey]);
  const ready = !markdown || html?.markdown === markdown;
  const json = useMemo(
    () => (ready ? JSON.stringify(buildArticleExport(article, { html: html?.html ?? null }), null, 2) : ''),
    [article, html, ready],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: 'Could not copy', description: 'Use Download instead.', variant: 'destructive' });
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = articleExportFilename(article);
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-sm">Publish anywhere</CardTitle>
          <CardDescription className="text-xs">
            Title, meta, URL suggestion, content as Markdown and HTML, outline, FAQ, images, links,
            JSON-LD schema and cost in one JSON document.
          </CardDescription>
        </div>
        <div className="flex gap-1 flex-shrink-0">
          <Button variant="outline" size="sm" onClick={copy} disabled={!ready}>
            {copied ? <Check className="w-3 h-3 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
            {copied ? 'Copied' : 'Copy JSON'}
          </Button>
          <Button size="sm" onClick={download} disabled={!ready}>
            <Download className="w-3 h-3 mr-1" />
            Download .json
          </Button>
          {article.status === 'completed' && <PublishToWordPressButtons articleId={article.id} disabled={!markdown} />}
        </div>
      </CardHeader>
      <CardContent>
        {renderError ? (
          <p className="text-sm text-destructive">Could not render the article HTML: {renderError}</p>
        ) : (
          <pre className="max-h-[480px] overflow-auto rounded-sm border border-hairline bg-surface-sunken p-3 text-xs leading-relaxed">
            {ready ? json : 'Rendering HTML…'}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}

interface GEOScore {
  overall: number;
  signals: Record<string, number>;
  recommendations: string[];
}

interface SerpFeatures {
  hasAiOverview: boolean;
  aiOverviewSources: { url: string; title: string; domain: string }[];
  hasFeaturedSnippet: boolean;
  featuredSnippetType: string | null;
  featuredSnippetContent: string | null;
  hasKnowledgeGraph: boolean;
  hasPeopleAlsoAsk: boolean;
  serpFeatureTypes: string[];
}

// Matches ArticleOutput.optimize from seo-pipeline
interface OptimizeData {
  contentScore: number;
  avgCompetitorScore: number;
  topCompetitorScore: number;
  geoScore?: GEOScore;
  sectionScores: Record<string, SectionScore>;
}

// Matches ContentAnalysisResult.sectionScores[key]
interface SectionScore {
  status: 'all_good' | 'issues_found' | 'not_checked';
  issueCount: number;
  details: string[];
}

// Matches ArticleOutput.brief from seo-pipeline
interface BriefData {
  generalInstructions: {
    targetImages: string;
    targetWordCount: string;
    targetHeadings: string;
  };
  outline: ArticleSection[];
  faqQuestions: { id: string; question: string }[];
  keyTerms: string[];
}

interface ArticleSection {
  heading: string;
  headingLevel: 'h1' | 'h2' | 'h3' | 'h4';
  targetKeywords: string[];
  description: string;
  estimatedWordCount: number;
  includeFaq: boolean;
  includeTable: boolean;
  includeList: boolean;
  subsections: ArticleSection[];
}

// Matches ArticleOutput.gapsGains from seo-pipeline
interface GapsGainsData {
  all: MissingTopic[];
  gaps: MissingTopic[];
  gains: MissingTopic[];
  gapCount: number;
  gainCount: number;
}

interface MissingTopic {
  topic: string;
  type: 'gap' | 'gain';
  competitorCount: number | null;
  relevanceScore: number;
  /** Absent on rows written before gaps became topics rather than competitor page titles. */
  source?: 'keyword' | 'question' | 'competitor_heading';
  searchVolume?: number | null;
  competitorBrand?: boolean;
}

// Matches ArticleOutput.research from seo-pipeline
interface ResearchTabData {
  keyTerms: KeyTerm[];
  competition: CompetitorData[];
  questions: QuestionData[];
  statistics: ContentStatistics;
  serpFeatures?: SerpFeatures;
  detailedReport: any;
}

interface KeyTerm {
  term: string;
  searchVolume: number;
  competition: number;
  cpc: number;
  keywordDifficulty: number | null;
  importance: number;
  usage: number;
  usageRange: string;
  trend: 'up' | 'down' | 'stable';
  trendDelta: number;
  opportunityScore: number;
}

interface CompetitorData {
  url: string;
  title: string;
  domain: string;
  position: number;
  wordCount: number;
  headings: string[];
  contentScore: number | null;
  domainAuthority: number | null;
}

interface QuestionData {
  question: string;
  source: 'paa' | 'autocomplete' | 'related' | 'generated';
  volume: number | null;
  answered: boolean;
}

interface ContentStatistics {
  avgWordCount: number;
  avgContentScore: number;
  sentimentDistribution: Record<string, number>;
  publicationDateRange: { earliest: string; latest: string };
  contentTypeDistribution: Record<string, number>;
}

// Matches ArticleOutput.interlinking from seo-pipeline
interface InterlinkingData {
  suggestedLinks: { anchor: string; targetTopic: string; reason: string }[];
  existingArticles: { id: string; title: string; slug: string; relevance: number }[];
  competitorArticles?: CompetitorData[];
  siteArticles?: SiteMatch[];
}

interface SiteMatch {
  url: string;
  title: string | null;
  description: string | null;
  relevance: number;
  anchorSuggestion: string;
  alreadyLinked: boolean;
}

// ─── Constants ──────────────────────────────────────────────────

const PIPELINE_STAGES: { key: string; label: string }[] = [
  { key: 'research', label: 'Research' },
  { key: 'plan', label: 'Planning' },
  { key: 'write', label: 'Writing' },
  { key: 'analyze', label: 'Analyzing' },
  { key: 'done', label: 'Done' },
];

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

/** Fold `stages_data.extra` back up to the top level. */
function hydrateArticle<T extends Record<string, any>>(row: T): T {
  const extra = (row?.stages_data as any)?.extra;
  if (!extra || typeof extra !== 'object') return row;
  const merged: Record<string, any> = { ...row };
  for (const [key, value] of Object.entries(extra)) {
    if (value === null || value === undefined) continue;
    if (merged[key] === null || merged[key] === undefined) merged[key] = value;
  }
  return merged as T;
}

// ─── Adaptive Polling Hook ──────────────────────────────────────

function useAdaptivePolling(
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

// ─── Score Gauge Component ──────────────────────────────────────

/** Score tones, written as light/dark PAIRS and measured, not chosen. */
const SCORE_TONES = {
  good: {
    text: 'text-emerald-700 dark:text-emerald-400',
    ring: 'border-emerald-700 dark:border-emerald-400',
    tint: 'bg-emerald-500/10',
  },
  fair: {
    text: 'text-amber-800 dark:text-amber-400',
    ring: 'border-amber-800 dark:border-amber-400',
    tint: 'bg-amber-500/10',
  },
  poor: {
    text: 'text-red-700 dark:text-red-400',
    ring: 'border-red-700 dark:border-red-400',
    tint: 'bg-red-500/10',
  },
} as const;

function scoreTone(score: number) {
  return score >= 80 ? SCORE_TONES.good : score >= 60 ? SCORE_TONES.fair : SCORE_TONES.poor;
}

function ScoreGauge({ score, label, size = 'lg' }: { score: number; label: string; size?: 'sm' | 'lg' }) {
  const tone = scoreTone(score);
  const dims = size === 'lg' ? 'w-24 h-24' : 'w-16 h-16';
  const textSize = size === 'lg' ? 'text-3xl' : 'text-xl';

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`${dims} ${tone.tint} rounded-full flex items-center justify-center border-2 ${tone.ring}`}>
        <span className={`${textSize} font-bold tabular-nums ${tone.text}`}>{score}</span>
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

// ─── Applicable fixes ───────────────────────────────────────────

/** The fixes that can be applied to one paragraph, each with its own button. */
function ApplicableFixes({ state, applyingAnchor, onApply, canRevert, onRevert, onReanalyze, reanalyzing }: {
  state: FixListState;
  applyingAnchor: string | null;
  onApply: (fix: { anchor: string; suggestion: string }) => void;
  canRevert: boolean;
  onRevert: () => void;
  onReanalyze: () => void;
  reanalyzing: boolean;
}) {
  const fixes = state.kind === 'applicable' ? state.fixes : [];
  const empty = state.kind === 'applicable' ? null : FIX_STATE_COPY[state.kind];

  return (
    <div className="rounded-lg border border-hairline bg-card">
      <div className="flex items-start justify-between gap-2 border-b border-hairline px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold">
            {empty ? empty.title : 'Fixes you can apply here'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {empty
              ? empty.body
              : 'Each rewrites only the paragraph shown — the rest of the article is untouched.'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Free, and it never touches the article body — so it is safe to press at any time,
              which is what makes "your analysis is stale" an answer rather than a dead end. */}
          <Button size="sm" variant="outline" onClick={onReanalyze} disabled={reanalyzing} className="gap-1.5">
            {reanalyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {reanalyzing ? 'Analysing' : 'Re-analyse'}
          </Button>
          {canRevert && (
            <Button size="sm" variant="outline" onClick={onRevert} className="gap-1.5">
              <Undo2 className="h-3.5 w-3.5" />
              Revert last
            </Button>
          )}
        </div>
      </div>

      {fixes.length > 0 && (
        <div className="divide-y divide-hairline">
          {fixes.map((fix) => {
            const busy = applyingAnchor === fix.anchor;
            return (
              <div key={fix.anchor} className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">{fix.suggestion}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {fix.description}
                    {fix.affectedSection ? ` · under “${fix.affectedSection}”` : ''}
                  </p>
                  {/* The words at stake. */}
                  <p className="mt-1.5 line-clamp-2 rounded-sm bg-surface-sunken px-2 py-1 text-[11px] text-muted-foreground">
                    {fix.anchor}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!applyingAnchor}
                  onClick={() => onApply({ anchor: fix.anchor as string, suggestion: fix.suggestion })}
                  className="shrink-0 gap-1.5"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                  {busy ? 'Preparing' : 'Preview fix'}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Search Appearance ──────────────────────────────────────────

/** The meta title and description, ABOVE the article. */
const META_TITLE_MAX = 60;
const META_DESCRIPTION_MAX = 155;

function MetaField({ label, value, max, hint }: {
  label: string;
  value: string | null;
  max: number;
  hint: string;
}) {
  const len = value?.length ?? 0;
  const over = len > max;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {value
          ? (
            <span className={cn(
              'text-[11px] tabular-nums',
              over ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground',
            )}>
              {len}/{max}{over ? ' — will be truncated' : ''}
            </span>
          )
          : <Badge variant="warning" className="text-[10px]">Missing</Badge>}
      </div>
      {value
        ? <p className="text-sm mt-0.5">{value}</p>
        : <p className="text-sm mt-0.5 text-muted-foreground italic">{hint}</p>}
    </div>
  );
}

function SearchAppearance({ metaTitle, metaDescription, slug }: {
  metaTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
}) {
  return (
    <div className="mb-4 rounded-lg border border-hairline bg-surface-sunken p-3 space-y-2.5">
      <p className="text-xs font-semibold">Search appearance</p>
      <MetaField
        label="Meta Title"
        value={metaTitle}
        max={META_TITLE_MAX}
        hint="No meta title — search engines will invent one from the page."
      />
      <MetaField
        label="Meta Description"
        value={metaDescription}
        max={META_DESCRIPTION_MAX}
        hint="No meta description — search engines will pull an arbitrary sentence from the body instead."
      />
      {slug && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">URL</p>
          <p className="text-sm mt-0.5 font-mono text-[12px] break-all">/{slug.replace(/^\/+/, '')}</p>
        </div>
      )}
    </div>
  );
}

// ─── Pipeline Progress Component ────────────────────────────────

function PipelineProgress({ currentStage, progress, status }: { currentStage: string | null; progress: number; status: string }) {
  const currentIndex = PIPELINE_STAGES.findIndex((s) => s.key === currentStage);

  return (
    <div className="space-y-4">
      {/* Stage indicators */}
      <div className="flex items-center justify-between">
        {PIPELINE_STAGES.map((stage, i) => {
          const isCompleted = currentIndex > i || status === 'completed';
          const isCurrent = currentIndex === i && status !== 'completed' && status !== 'failed';

          return (
            <React.Fragment key={stage.key}>
              <div className="flex flex-col items-center gap-1">
                {isCompleted ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
                ) : isCurrent ? (
                  <Loader2 className="w-6 h-6 text-blue-700 dark:text-blue-400 animate-spin" />
                ) : (
                  <Circle className="w-6 h-6 text-muted-foreground/30" />
                )}
                <span className={`text-xs ${isCurrent ? 'text-blue-700 dark:text-blue-400 font-medium' : isCompleted ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground/50'}`}>
                  {stage.label}
                </span>
              </div>
              {i < PIPELINE_STAGES.length - 1 && (
                <div className={`flex-1 h-0.5 mx-2 ${isCompleted ? 'bg-green-500' : 'bg-muted-foreground/20'}`} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Progress bar */}
      <div className="space-y-1">
        <Progress value={progress} className="h-2" />
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>
            {status === 'failed' ? 'Failed' : status === 'completed' ? 'Complete' : `${progress}%`}
          </span>
          <span>
            {currentStage === 'research' && 'Researching keywords with DataForSEO...'}
            {currentStage === 'plan' && 'Planning article structure with Gemini...'}
            {currentStage === 'write' && 'Writing article with Claude Opus...'}
            {currentStage === 'analyze' && 'Analyzing content quality...'}
            {currentStage === 'finalize' && 'Finalizing report...'}
            {currentStage === 'done' && 'Complete!'}
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── Optimize Tab ───────────────────────────────────────────────

function OptimizeTab({ data, overallScore }: { data: OptimizeData; overallScore: number | null }) {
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
        {data.avgCompetitorScore > 0 && (
          <ScoreGauge score={data.avgCompetitorScore} label="Avg Score" size="sm" />
        )}
        {data.topCompetitorScore > 0 && (
          <ScoreGauge score={data.topCompetitorScore} label="Top Score" size="sm" />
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

// ─── Brief Tab ──────────────────────────────────────────────────

/** Put a new question into the article's FAQ section. */
function AddFaqControl({ onAdd }: {
  onAdd: (question: string, answer: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!question.trim() || busy) return;
    setBusy(true);
    try {
      if (await onAdd(question.trim(), answer.trim())) {
        setQuestion('');
        setAnswer('');
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" />
        Add a question
      </Button>
    );
  }

  return (
    <div className="rounded-lg border border-hairline bg-surface-sunken p-3 space-y-2">
      <Input
        autoFocus
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="The question, as someone would search it"
        className="h-9"
      />
      <Textarea
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="Answer (optional) — leave blank and it is written for you, 40-60 words, about 2-3 credits"
        rows={3}
        className="text-sm"
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          Goes into the article's FAQ section and its FAQ schema. Revertible.
        </p>
        <div className="flex shrink-0 gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={submit} disabled={busy || !question.trim()} className="gap-1.5">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {busy ? 'Adding' : answer.trim() ? 'Add' : 'Write & add'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function BriefTab({ data, onAddFaq }: {
  data: BriefData;
  onAddFaq?: (question: string, answer: string) => Promise<boolean>;
}) {
  // Flatten sections into outline items for rendering
  const outlineItems = useMemo(() => {
    const items: { level: number; text: string }[] = [];
    const headingToLevel = (h: string) => parseInt(h.replace('h', ''), 10) || 2;
    const flatten = (sections: ArticleSection[]) => {
      for (const section of sections) {
        items.push({ level: headingToLevel(section.headingLevel), text: section.heading });
        if (section.subsections?.length) {
          flatten(section.subsections);
        }
      }
    };
    if (data.outline) flatten(data.outline);
    return items;
  }, [data.outline]);

  // Convert generalInstructions object to array for rendering
  const instructions = useMemo(() => {
    if (!data.generalInstructions) return [];
    const gi = data.generalInstructions;
    return [
      { label: 'Target Images', value: gi.targetImages },
      { label: 'Target Word Count', value: gi.targetWordCount },
      { label: 'Target Headings', value: gi.targetHeadings },
    ].filter((inst) => inst.value);
  }, [data.generalInstructions]);

  return (
    <div className="space-y-6">
      {/* Instructions */}
      {instructions.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">General Instructions</h3>
          <div className="space-y-2">
            {instructions.map((inst, i) => (
              <div key={i} className="flex gap-2 text-sm">
                <span className="font-medium text-muted-foreground min-w-[140px]">{inst.label}:</span>
                <span>{inst.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Outline */}
      {outlineItems.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">Content Outline</h3>
          <div className="space-y-1 border rounded-lg p-3">
            {outlineItems.map((item, i) => (
              <div key={i} className="flex items-start gap-2" style={{ paddingLeft: `${(item.level - 1) * 16}px` }}>
                <span className="text-xs text-muted-foreground font-mono min-w-[24px]">H{item.level}</span>
                <span className="text-sm">{item.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* FAQ Questions. Rendered even when there are none: "no FAQ yet" plus the way to add
          one beats an absent section, which reads as a surface that does not exist. */}
      <div>
        <h3 className="text-sm font-semibold mb-3">FAQ Questions</h3>
        {data.faqQuestions?.length > 0 ? (
          <ul className="space-y-1">
            {data.faqQuestions.map((q, i) => (
              <li key={i} className="text-sm text-muted-foreground flex items-start gap-2">
                <span className="text-blue-700 dark:text-blue-400 mt-0.5">Q:</span>
                <span>{typeof q === 'string' ? q : q.question}</span>
              </li>
            ))}
          </ul>
        ) : (
          // Deliberately not "no FAQ entries yet": a sentence about absence with the control
          // beneath it is a dead end followed by a way out. Say what the section is for, once.
          <p className="text-sm text-muted-foreground">
            Add the questions buyers actually ask — each one goes into the article's FAQ section
            and its FAQ schema, which is what a rich result is built from.
          </p>
        )}
        {onAddFaq && <div className="mt-3"><AddFaqControl onAdd={onAddFaq} /></div>}
      </div>

      {/* Key Terms */}
      {data.keyTerms?.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">Key Terms to Include</h3>
          <div className="flex flex-wrap gap-1.5">
            {data.keyTerms.map((term, i) => (
              <Badge key={i} variant="outline" className="text-xs">
                {term}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Gaps/Gains Tab ─────────────────────────────────────────────

const GAP_SOURCE_LABEL: Record<NonNullable<MissingTopic['source']>, string> = {
  keyword: 'Searched keyword',
  question: 'People Also Ask',
  competitor_heading: 'Competitor Section',
};

/** What the article does not cover that people search for — and what it already does. */
function GapsGainsTab({ data, labels, onAddToContent, onReanalyze }: {
  labels: SectionLabels;
  data: GapsGainsData;
  onAddToContent?: (snippet: string) => Promise<'inserted' | 'exists' | 'notfound'>;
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
          <div key={`${topic.topic}-${i}`} className="flex items-start justify-between gap-3 rounded-lg border p-3">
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
                  <RefreshCw className="h-3.5 w-3.5" /> Re-analyse
                </Button>
              )
            ) : (
              <Button size="sm" variant="outline" onClick={() => setFilter('all')}>
                Show all {allTopics.length}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Research Tab ───────────────────────────────────────────────

/**
 * "Add to content" for one research row. Reports what happened on the button itself — an
 * insertion that silently does nothing is the reason people stop trusting the control.
 */
function AddToContentButton({ snippet, onAdd, label = 'Add' }: {
  snippet: string;
  onAdd?: (snippet: string) => Promise<'inserted' | 'exists' | 'notfound'>;
  label?: string;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'inserted' | 'exists' | 'notfound'>('idle');
  if (!onAdd) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 shrink-0 px-2 text-[11px]"
      disabled={state === 'busy' || state === 'inserted'}
      onClick={async () => {
        setState('busy');
        setState(await onAdd(snippet));
      }}
    >
      {state === 'busy' && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
      {state === 'inserted' && <Check className="mr-1 h-3 w-3" />}
      {state === 'inserted' ? 'Added'
        : state === 'exists' ? 'Already in'
          : state === 'notfound' ? 'Could not add'
            : label}
    </Button>
  );
}

function ResearchTab({ data, labels, onAddToContent }: {
  labels: SectionLabels;
  data: ResearchTabData;
  onAddToContent?: (snippet: string) => Promise<'inserted' | 'exists' | 'notfound'>;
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
                  : 'No questions were collected for this article'}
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

// ─── Inter-linking Tab ──────────────────────────────────────────

interface ParsedLink {
  anchor: string;
  href: string;
  kind: 'external' | 'internal' | 'relative';
}

/** Pull every [anchor](href) link out of the markdown body. */
function parseLinksFromMarkdown(markdown: string | null): ParsedLink[] {
  if (!markdown) return [];
  const matches = [...markdown.matchAll(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)];
  const seen = new Set<string>();
  const links: ParsedLink[] = [];
  for (const m of matches) {
    const anchor = m[1].trim();
    const href = m[2].trim();
    if (!href || href.startsWith('#')) continue;
    const dedupeKey = `${anchor}|${href}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    let kind: ParsedLink['kind'] = 'external';
    if (href.startsWith('/')) kind = 'relative';
    else if (!/^https?:\/\//i.test(href)) kind = 'internal';
    links.push({ anchor, href, kind });
  }
  return links;
}

function InterlinkingTab({ data, markdown, onApplyLink }: { data: InterlinkingData; markdown: string | null; onApplyLink?: (anchor: string, url: string) => Promise<'inserted' | 'exists' | 'notfound'> }) {
  const writtenLinks = useMemo(() => parseLinksFromMarkdown(markdown), [markdown]);
  const internalWritten = writtenLinks.filter((l) => l.kind !== 'external');
  const externalWritten = writtenLinks.filter((l) => l.kind === 'external');
  const siteMatches = data.siteArticles || [];
  const [copied, setCopied] = useState<string | null>(null);
  const [applied, setApplied] = useState<Record<string, 'inserted' | 'exists' | 'notfound'>>({});

  const copyMarkdownLink = async (m: SiteMatch) => {
    await navigator.clipboard.writeText(`[${m.anchorSuggestion}](${m.url})`);
    setCopied(m.url);
    setTimeout(() => setCopied(null), 1500);
  };

  const insertLink = async (m: SiteMatch) => {
    if (!onApplyLink) return;
    const result = await onApplyLink(m.anchorSuggestion, m.url);
    setApplied((prev) => ({ ...prev, [m.url]: result }));
    setTimeout(() => setApplied((prev) => { const n = { ...prev }; delete n[m.url]; return n; }), 2500);
  };

  const hasAnything =
    siteMatches.length > 0 ||
    (data.suggestedLinks || []).length > 0 ||
    (data.existingArticles || []).length > 0 ||
    (data.competitorArticles || []).length > 0 ||
    writtenLinks.length > 0;

  return (
    <div className="space-y-5">
      {/* Site-aware matches if user has connected a website */}
      {siteMatches.length > 0 ? (
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Globe className="w-4 h-4 text-primary" />
            <h4 className="text-sm font-semibold">Suggested Internal Links from Your Site</h4>
            <Badge variant="outline" className="text-[10px]">{siteMatches.length}</Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-2">
            Pages from your connected website ranked by semantic relevance to this article. Click "Copy" to grab a markdown link.
          </p>
          <div className="space-y-2">
            {siteMatches.map((m, i) => (
              <div key={i} className="p-3 border rounded-lg space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Link2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 flex-shrink-0" />
                  <span className="text-sm font-medium">{m.anchorSuggestion}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {Math.round(m.relevance * 100)}% match
                  </Badge>
                  {m.alreadyLinked && (
                    <Badge variant="secondary" className="text-[10px]">already in draft</Badge>
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    {onApplyLink && !m.alreadyLinked && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs"
                        onClick={() => insertLink(m)}
                        title="Insert this link into the article draft"
                      >
                        {applied[m.url] === 'inserted' ? <Check className="w-3 h-3 mr-1" /> : null}
                        {applied[m.url] === 'inserted' ? 'Inserted'
                          : applied[m.url] === 'exists' ? 'Already linked'
                          : applied[m.url] === 'notfound' ? 'Anchor not found'
                          : 'Insert'}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-xs"
                      onClick={() => copyMarkdownLink(m)}
                    >
                      {copied === m.url ? <Check className="w-3 h-3 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
                      {copied === m.url ? 'Copied' : 'Copy MD link'}
                    </Button>
                  </div>
                </div>
                <div className="pl-5 space-y-0.5">
                  {m.title && <p className="text-xs text-foreground truncate">{m.title}</p>}
                  {m.description && <p className="text-xs text-muted-foreground line-clamp-2">{m.description}</p>}
                  <a
                    href={safeHref(m.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary hover:underline truncate inline-flex items-center gap-1"
                  >
                    {m.url}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        // No connected site — show the CTA disclaimer
        <div className="flex items-start gap-2 p-3 rounded-lg bg-blue-500/5 border border-blue-500/20 text-xs text-muted-foreground">
          <AlertTriangle className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 mt-0.5 flex-shrink-0" />
          <div className="space-y-2 flex-1">
            <p>
              No connected website found. The suggestions below come from links written in your draft and
              articles previously generated through this tool.
            </p>
            <p>
              {/* `<Link>`, not `<a href>`: this is an in-app route, and an anchor tears the SPA
                  down and reloads it. Naming the tab matters too — /profile lands on the default
                  pane, not the websites list this sentence is sending you to. */}
              <Link to="/profile?tab=websites" className="text-primary font-medium hover:underline">
                Connect your website's sitemap →
              </Link>{' '}
              to enable site-aware inter-linking suggestions.
            </p>
          </div>
        </div>
      )}

      {/* Pipeline-suggested links (markdown markers — usually empty) */}
      {(data.suggestedLinks || []).length > 0 && (
        <div>
          <h4 className="text-sm font-semibold mb-2">Pipeline Suggestions</h4>
          <div className="space-y-2">
            {data.suggestedLinks.map((link, i) => (
              <div key={i} className="p-3 border rounded-lg space-y-1">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <span className="text-sm font-medium">{link.anchor}</span>
                </div>
                <div className="pl-6 space-y-0.5">
                  <p className="text-xs text-muted-foreground">
                    Target: <span className="text-foreground">{link.targetTopic}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{link.reason}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Internal/relative links the writer actually put in the article */}
      {internalWritten.length > 0 && (
        <div>
          <h4 className="text-sm font-semibold mb-2">
            Internal Links in Draft <span className="text-xs font-normal text-muted-foreground">({internalWritten.length})</span>
          </h4>
          <div className="space-y-1.5">
            {internalWritten.map((link, i) => (
              <div key={i} className="flex items-center justify-between gap-3 p-2 border rounded">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Link2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 flex-shrink-0" />
                  <span className="text-sm truncate">{link.anchor}</span>
                </div>
                <code className="text-xs text-muted-foreground truncate max-w-[40%]">{link.href}</code>
                <span className="text-[10px] text-muted-foreground capitalize flex-shrink-0">{link.kind}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* External links the writer cited */}
      {externalWritten.length > 0 && (
        <div>
          <h4 className="text-sm font-semibold mb-2">
            External Citations <span className="text-xs font-normal text-muted-foreground">({externalWritten.length})</span>
          </h4>
          <div className="space-y-1.5">
            {externalWritten.map((link, i) => (
              <div key={i} className="flex items-center justify-between gap-3 p-2 border rounded">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <ExternalLink className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                  <span className="text-sm truncate">{link.anchor}</span>
                </div>
                <a
                  href={safeHref(link.href)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline truncate max-w-[45%]"
                >
                  {link.href}
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Articles previously generated by this user via this tool */}
      {(data.existingArticles || []).length > 0 && (
        <div>
          <h4 className="text-sm font-semibold mb-1">Related Articles in Your Library</h4>
          <p className="text-xs text-muted-foreground mb-2">
            Other SEO articles you've generated through this tool, ranked by keyword overlap.
          </p>
          <div className="space-y-1.5">
            {data.existingArticles.map((article, i) => (
              <div key={i} className="flex items-center justify-between gap-3 p-2 border rounded">
                <span className="text-sm truncate flex-1">{article.title}</span>
                {article.slug && (
                  <code className="text-xs text-muted-foreground truncate max-w-[40%]">/{article.slug}</code>
                )}
                <Badge variant="outline" className="text-xs flex-shrink-0">
                  {Math.round(article.relevance * 100)}% match
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SERP competitor articles — for research, not linking */}
      {(data.competitorArticles || []).length > 0 && (
        <div>
          <h4 className="text-sm font-semibold mb-1">Competitor Pages (SERP)</h4>
          <p className="text-xs text-muted-foreground mb-2">
            Top-ranking pages for this keyword. Use them for research and link-building outreach, not direct linking.
          </p>
          <div className="space-y-2">
            {data.competitorArticles!.map((comp, i) => (
              <div key={i} className="flex items-center justify-between p-3 border rounded-lg">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground font-mono flex-shrink-0">#{comp.position}</span>
                    <span className="text-sm font-medium truncate">{comp.title}</span>
                  </div>
                  <a
                    href={safeHref(comp.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary hover:underline truncate block"
                  >
                    {comp.domain}
                  </a>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground ml-4 flex-shrink-0">
                  {comp.wordCount > 0 && <span>{formatNumber(comp.wordCount)} words</span>}
                  {comp.domainAuthority != null && comp.domainAuthority > 0 && (
                    <Badge variant="outline" className="text-xs">DA {comp.domainAuthority}</Badge>
                  )}
                  {comp.contentScore != null && comp.contentScore > 0 && (
                    <Badge variant="secondary" className="text-xs">{comp.contentScore}</Badge>
                  )}
                  <a href={safeHref(comp.url)} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!hasAnything && (
        <p className="text-sm text-muted-foreground text-center py-4">No inter-linking data available</p>
      )}
    </div>
  );
}

// ─── Article Content Viewer ─────────────────────────────────────

// ─── Custom Article Renderer ────────────────────────────────────
// The seo-write prompt produces markdown with a strict structure + custom callout
// blockquotes (`> [!tldr]`, `> [!key]`, `> [!definition]`, `> [!example]`,
// `> [!info]`, `> [!warning]`, `> [!quote]`). We parse the markdown into
// semantic sections + render each with first-class UI.

interface CalloutBlock {
  type: 'callout';
  kind: CalloutKind;
  title: string | null; // for [!definition] Term Name
  body: string; // markdown inside the callout
}

interface FaqEntry {
  question: string;
  answer: string; // markdown
}

interface FaqSection {
  type: 'faq';
  heading: string;
  intro: string;
  entries: FaqEntry[];
}

interface PlainSection {
  type: 'plain';
  markdown: string;
}

type ArticleBlock = CalloutBlock | FaqSection | PlainSection;

const CALLOUT_TAG_REGEX = new RegExp(`^\\[!(${CALLOUT_KIND_PATTERN})\\](?:\\s+(.+))?$`, 'i');
/**
 * WHICH H2 is the FAQ section is decided in `@/services/seo/articleSections`, shared with the
 * edge. This line was `/^##\s+(?:frequently\s+asked\s+questions|faqs?)\s*$/i` — English only,
 * and anchored, so it also rejected the keyword-bearing heading the planner asks for. The moment
 * the writer prompt stopped forcing an English label, that regex matched nothing: the accordion
 * would have vanished from every Greek article and the section rendered as flat markdown, with no
 * error anywhere.
 */

const CALLOUT_META: Record<CalloutKind, {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  /** colorClass = border + bg + text */
  borderClass: string;
  bgClass: string;
  iconClass: string;
}> = {
  tldr:       { label: 'TL;DR',         Icon: Zap,         borderClass: 'border-primary/40',     bgClass: 'bg-primary/5',         iconClass: 'text-primary' },
  key:        { label: 'Key Takeaways', Icon: ListChecks,  borderClass: 'border-emerald-500/30', bgClass: 'bg-emerald-500/5',     iconClass: 'text-emerald-700 dark:text-emerald-400' },
  definition: { label: 'Definition',    Icon: BookOpen,    borderClass: 'border-blue-500/30',    bgClass: 'bg-blue-500/5',        iconClass: 'text-blue-700 dark:text-blue-400' },
  example:    { label: 'Example',       Icon: Lightbulb,   borderClass: 'border-amber-500/30',   bgClass: 'bg-amber-500/5',       iconClass: 'text-amber-800 dark:text-amber-400' },
  info:       { label: 'Note',          Icon: Info,        borderClass: 'border-sky-500/30',     bgClass: 'bg-sky-500/5',         iconClass: 'text-sky-700 dark:text-sky-400' },
  warning:    { label: 'Heads Up',      Icon: AlertOctagon, borderClass: 'border-red-500/30',     bgClass: 'bg-red-500/5',         iconClass: 'text-red-700 dark:text-red-400' },
  quote:      { label: 'Quote',         Icon: Quote,       borderClass: 'border-muted-foreground/30', bgClass: 'bg-muted/40',     iconClass: 'text-muted-foreground' },
};

/** Pull the leading H1 out of the markdown so we can render it as the post title. */
function extractLeadingH1(markdown: string): string | null {
  const m = markdown.match(/^#\s+([^\n]+)/);
  return m ? m[1].trim() : null;
}

function stripLeadingH1(markdown: string): string {
  return markdown.replace(/^#\s+[^\n]*\n+/, '');
}

/** Extract the lead paragraph (first non-empty paragraph after the H1, before any heading or callout). */
function extractLead(markdown: string): { lead: string | null; rest: string } {
  const lines = markdown.split('\n');
  let i = 0;
  // skip leading blank lines
  while (i < lines.length && lines[i].trim() === '') i++;
  if (i >= lines.length) return { lead: null, rest: markdown };

  // first content line — bail if it's a heading/blockquote/list/code-fence
  const first = lines[i].trim();
  if (
    first.startsWith('#') ||
    first.startsWith('>') ||
    first.startsWith('-') ||
    first.startsWith('*') ||
    first.startsWith('```') ||
    first.startsWith('!') ||
    first.startsWith('|') ||
    /^\d+\./.test(first)
  ) {
    return { lead: null, rest: markdown };
  }

  // collect lines until blank line or a structural marker
  const leadLines: string[] = [];
  while (i < lines.length && lines[i].trim() !== '') {
    leadLines.push(lines[i]);
    i++;
  }
  // skip blank line(s)
  while (i < lines.length && lines[i].trim() === '') i++;

  return {
    lead: leadLines.join('\n').trim(),
    rest: lines.slice(i).join('\n'),
  };
}

/**
 * Extract FAQ entries from a contiguous slice of markdown that lives inside the article's FAQ
 * section — whatever that article calls it, in whatever language it is written in. We try several
 * question shapes since the writer model isn't always consistent:
 */
function extractFaqEntries(sectionLines: string[]): { intro: string; entries: FaqEntry[] } {
  const entries: FaqEntry[] = [];
  const introLines: string[] = [];

  const isQuestionLine = (
    line: string,
  ): { question: string } | null => {
    const t = line.trim();
    if (!t) return null;

    // ### Question / #### Question
    const headingMatch = t.match(/^#{3,4}\s+(.+?)\s*$/);
    if (headingMatch) {
      const q = headingMatch[1].trim();
      // strip trailing colon or wrapping bold/italic
      return { question: q.replace(/^\*+|\*+$/g, '').replace(/:\s*$/, '').trim() };
    }

    // **Q:** Question
    const qPrefixBold = t.match(/^\*\*\s*Q\s*[:\.\-]?\s*\*\*\s*(.+)$/i);
    if (qPrefixBold) return { question: qPrefixBold[1].trim() };

    // Q: Question
    const qPrefix = t.match(/^Q\s*[:\.\-]\s*(.+)$/i);
    if (qPrefix) return { question: qPrefix[1].trim() };

    // **Question?**  — entire line is bold and ends with ?
    const fullBold = t.match(/^\*\*([^*]+\?)\s*\*\*\s*$/);
    if (fullBold) return { question: fullBold[1].trim() };

    return null;
  };

  let i = 0;
  while (i < sectionLines.length) {
    const match = isQuestionLine(sectionLines[i]);
    if (!match) {
      if (entries.length === 0) introLines.push(sectionLines[i]);
      i++;
      continue;
    }

    const question = match.question;
    i++;

    // Collect answer lines until the next question or section end
    const answerLines: string[] = [];
    while (i < sectionLines.length && !isQuestionLine(sectionLines[i])) {
      // strip a leading "**A:**" / "A:" if present on the first content line
      const t = sectionLines[i].trim();
      if (answerLines.length === 0 && t) {
        const stripped = t
          .replace(/^\*\*\s*A\s*[:\.\-]?\s*\*\*\s*/i, '')
          .replace(/^A\s*[:\.\-]\s*/i, '');
        answerLines.push(stripped !== t ? stripped : sectionLines[i]);
      } else {
        answerLines.push(sectionLines[i]);
      }
      i++;
    }

    const answer = answerLines.join('\n').trim();
    if (question) entries.push({ question, answer });
  }

  return { intro: introLines.join('\n').trim(), entries };
}

/**
 * Walk the markdown line by line, splitting into:
 *  - callout blocks (blockquotes whose first inner line is `[!tag]`)
 *  - the FAQ section (located by `findFaqSection` → consume until the next H2)
 *  - plain markdown chunks (rendered with ReactMarkdown)
 */
function parseArticle(markdown: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  const lines = markdown.split('\n');
  const faq = findFaqSection(markdown);
  let buffer: string[] = [];

  const flushBuffer = () => {
    const text = buffer.join('\n').trim();
    if (text) blocks.push({ type: 'plain', markdown: text });
    buffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // FAQ section detection — accept multiple question shapes since
    // Claude doesn't always emit perfect H3s for FAQs:
    //   - ### What is X?
    //   - #### What is X?  (sometimes drops a level)
    //   - **What is X?**   (bold paragraph)
    //   - **Q:** What is X? / Q: What is X?
    if (faq && i === faq.headingLine) {
      flushBuffer();
      const headingText = faq.headingText;
      const sectionStart = i + 1;
      i = faq.endLine;

      const sectionLines = lines.slice(sectionStart, faq.endLine);

      const { intro, entries } = extractFaqEntries(sectionLines);

      if (entries.length > 0) {
        blocks.push({ type: 'faq', heading: headingText, intro, entries });
      } else {
        // No questions extractable — fall back to rendering the section as
        // plain markdown so the user still sees what Claude wrote, instead of
        // an empty accordion header.
        const rawSection = lines.slice(sectionStart - 1, i).join('\n').trim();
        if (rawSection) blocks.push({ type: 'plain', markdown: rawSection });
      }
      continue;
    }

    // Callout block detection
    if (trimmed.startsWith('>')) {
      // Peek the first non-empty inner line
      const firstInner = trimmed.replace(/^>\s?/, '').trim();
      const calloutMatch = firstInner.match(CALLOUT_TAG_REGEX);
      if (calloutMatch) {
        flushBuffer();
        const kind = calloutMatch[1].toLowerCase() as CalloutKind;
        const title = calloutMatch[2]?.trim() || null;

        // Collect all subsequent quoted lines
        const innerLines: string[] = [];
        i++; // skip the tag line
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          innerLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }

        blocks.push({
          type: 'callout',
          kind,
          title,
          body: innerLines.join('\n').trim(),
        });
        continue;
      }
    }

    buffer.push(line);
    i++;
  }
  flushBuffer();
  return blocks;
}

// ─── Custom Markdown Renderer ───────────────────────────────────
// We hand-roll every markdown element instead of leaning on Tailwind prose,
// so the article reads like a polished editorial post: serif body, generous
// rhythm, and section dividers that feel intentional.

import type { Components } from 'react-markdown';
import { formatNumber } from '@/utils/decimal';
import { safeHref } from '@/utils/safeUrl';

/** Slugify heading text so each heading gets a stable anchor id. */
function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

/** Convert ReactNode children (heading) to a flat string for slug + aria-labels. */
function nodeToText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(nodeToText).join('');
  if (React.isValidElement(children)) return nodeToText((children as any).props?.children);
  return '';
}

/** Build the components dictionary used in every ReactMarkdown call. */
function buildMarkdownComponents(opts: { dense?: boolean } = {}): Components {
  const { dense = false } = opts;

  return {
    h1: ({ children }) => (
      <h1 className="font-sans text-3xl md:text-4xl font-bold tracking-tight text-foreground mt-12 mb-5">
        {children}
      </h1>
    ),
    h2: ({ children }) => {
      const text = nodeToText(children);
      return (
        <h2
          id={slugify(text)}
          className="font-sans scroll-mt-24 mt-14 mb-4 pb-3 border-b border-border/40 text-2xl md:text-[1.75rem] font-semibold tracking-tight text-foreground first:mt-0"
        >
          <span className="text-primary mr-2 select-none">§</span>
          {children}
        </h2>
      );
    },
    h3: ({ children }) => {
      const text = nodeToText(children);
      return (
        <h3
          id={slugify(text)}
          className="font-sans scroll-mt-24 mt-9 mb-3 text-xl font-semibold tracking-tight text-foreground"
        >
          {children}
        </h3>
      );
    },
    h4: ({ children }) => (
      <h4 className="font-sans mt-6 mb-2 text-base font-semibold uppercase tracking-wider text-muted-foreground">
        {children}
      </h4>
    ),
    p: ({ children }) => (
      <p className={`font-serif ${dense ? 'my-2 leading-[1.7]' : 'my-5 leading-[1.8]'} text-[1.0625rem] text-foreground/95`}>
        {children}
      </p>
    ),
    a: ({ children, href }) => (
      <a
        href={safeHref(href)}
        target={href?.startsWith('http') ? '_blank' : undefined}
        rel={href?.startsWith('http') ? 'noopener noreferrer' : undefined}
        className="text-primary font-medium underline decoration-primary/30 underline-offset-[3px] hover:decoration-primary transition-colors"
      >
        {children}
      </a>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-foreground">{children}</strong>
    ),
    em: ({ children }) => <em className="italic text-foreground/90">{children}</em>,
    ul: ({ children }) => (
      <ul className={`font-serif ${dense ? 'my-2' : 'my-5'} space-y-2 pl-1 list-none`}>{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className={`font-serif ${dense ? 'my-2' : 'my-5'} space-y-2 pl-6 list-decimal marker:text-primary marker:font-semibold`}>
        {children}
      </ol>
    ),
    li: ({ children, ordered }: any) => (
      <li
        className={`text-[1.0625rem] leading-[1.75] text-foreground/95 ${ordered ? 'pl-1' : 'relative pl-6 before:absolute before:left-0 before:top-[0.7em] before:w-2 before:h-[2px] before:bg-primary'}`}
      >
        {children}
      </li>
    ),
    code: ({ children, className }) => {
      const isBlock = className?.includes('language-');
      if (isBlock) {
        return (
          <code className={`${className} font-mono text-sm`}>
            {children}
          </code>
        );
      }
      return (
        <code className="font-mono text-[0.875em] bg-muted/70 text-foreground px-1.5 py-0.5 rounded border border-border/50">
          {children}
        </code>
      );
    },
    pre: ({ children }) => (
      <pre className="my-6 p-4 rounded-lg bg-muted/50 border border-border/60 overflow-x-auto text-sm leading-relaxed">
        {children}
      </pre>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-6 px-6 py-4 border-l-4 border-l-primary/60 bg-primary/[0.03] rounded-r-lg">
        <div className="font-serif italic text-lg leading-relaxed text-foreground/85 [&_p]:my-1 [&_p]:font-serif [&_p]:italic">
          {children}
        </div>
      </blockquote>
    ),
    hr: () => (
      <div className="my-12 flex items-center justify-center gap-2 text-muted-foreground/50" aria-hidden="true">
        <span className="h-px w-12 bg-border/60" />
        <span className="text-xs">✦</span>
        <span className="h-px w-12 bg-border/60" />
      </div>
    ),
    table: ({ children }) => (
      <div className="table-scroll my-7 rounded-sm border border-hairline">
        <table className="w-full text-sm border-collapse">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className="bg-surface-sunken">{children}</thead>,
    tbody: ({ children }) => <tbody className="divide-y divide-hairline">{children}</tbody>,
    tr: ({ children }) => <tr>{children}</tr>,
    th: ({ children }) => (
      <th className="font-sans text-left px-4 py-2.5 border-b border-hairline text-[11px] font-semibold text-muted-foreground">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="font-serif px-4 py-3 text-foreground/90 align-top break-words text-[0.9375rem] leading-relaxed">{children}</td>
    ),
    img: ({ src, alt }) => (
      <figure className="my-7">
        <img src={src} alt={alt || ''} className="w-full rounded-lg border border-border/60 shadow-sm" loading="lazy" />
        {alt && <figcaption className="mt-2 text-center text-xs text-muted-foreground italic font-serif">{alt}</figcaption>}
      </figure>
    ),
  };
}

const ARTICLE_COMPONENTS = buildMarkdownComponents();
const DENSE_COMPONENTS = buildMarkdownComponents({ dense: true });
const LEAD_COMPONENTS: Components = { ...ARTICLE_COMPONENTS, p: ({ children }) => <>{children}</> };

function PlainMarkdown({ children, dense = false }: { children: string; dense?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={dense ? DENSE_COMPONENTS : ARTICLE_COMPONENTS}
    >
      {children}
    </ReactMarkdown>
  );
}

function Callout({ block }: { block: CalloutBlock }) {
  const meta = CALLOUT_META[block.kind];
  const Icon = meta.Icon;

  return (
    <aside
      className={`my-8 rounded-2xl border ${meta.borderClass} ${meta.bgClass} overflow-hidden shadow-sm`}
      role={block.kind === 'warning' ? 'alert' : 'note'}
    >
      <div className="flex items-center gap-2.5 px-6 pt-5 pb-3">
        <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full ${meta.bgClass} ${meta.iconClass} ring-1 ring-current/20`}>
          <Icon className="w-3.5 h-3.5" />
        </span>
        <span className={`text-[0.6875rem] font-bold uppercase tracking-[0.12em] ${meta.iconClass}`}>
          {meta.label}
        </span>
        {block.kind === 'definition' && block.title && (
          <span className="text-base font-sans font-semibold text-foreground ml-1">{block.title}</span>
        )}
      </div>
      <div className="px-6 pb-5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        <PlainMarkdown dense>{block.body}</PlainMarkdown>
      </div>
    </aside>
  );
}

function FaqAccordion({ block }: { block: FaqSection }) {
  if (!block.entries || block.entries.length === 0) return null;

  return (
    <section className="my-12">
      <div className="flex items-baseline gap-3 mb-6 pb-3 border-b border-border/40">
        <span className="text-primary text-xl select-none" aria-hidden="true">§</span>
        <h2 id={slugify(block.heading)} className="font-sans text-2xl md:text-[1.75rem] font-semibold tracking-tight text-foreground scroll-mt-24">
          {block.heading}
        </h2>
        <span className="ml-auto text-xs text-muted-foreground">
          {block.entries.length} question{block.entries.length === 1 ? '' : 's'}
        </span>
      </div>
      {block.intro && <ArticleBlocks blocks={parseArticle(block.intro)} />}
      <Accordion type="multiple" className="space-y-2">
        {block.entries.map((entry, i) => (
          <AccordionItem
            key={i}
            value={`faq-${i}`}
            className="border border-border/60 rounded-xl px-5 bg-card/40 data-[state=open]:bg-muted/30 data-[state=open]:border-primary/30 transition-colors"
          >
            <AccordionTrigger className="font-sans text-base font-semibold text-foreground text-left hover:no-underline py-4 [&[data-state=open]>svg]:text-primary">
              <span className="flex items-baseline gap-3 flex-1">
                <span className="text-primary/60 font-mono text-xs flex-shrink-0">{String(i + 1).padStart(2, '0')}</span>
                <span>{entry.question}</span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="pb-4 pl-9">
              <PlainMarkdown dense>{entry.answer || '_No answer provided._'}</PlainMarkdown>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

function ArticleBlocks({ blocks }: { blocks: ArticleBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.type === 'callout') return <Callout key={i} block={b} />;
        if (b.type === 'faq') return <FaqAccordion key={i} block={b} />;
        return <PlainMarkdown key={i}>{b.markdown}</PlainMarkdown>;
      })}
    </>
  );
}

// ─── Top-level Article Content ──────────────────────────────────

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

function ArticlePerformance({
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
        <CardTitle className="text-base">How it is doing in search</CardTitle>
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
              {saving ? 'Saving…' : 'Watch this page'}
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

interface FreshnessRow {
  last_reviewed_at: string | null; content_dated_at: string | null; refresh_interval_days: number; age_days: number; is_due: boolean;
  due_reason: string | null; main_query: string | null; position_now: number | null; position_prev: number | null;
  clicks_now: number | null; clicks_prev: number | null;
}

function ArticleUpdateControl({ articleId, onChanged, children }: {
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
        {busy ? 'Reviewing' : 'Update article'}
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

interface ArticleContentProps {
  markdown: string | null;
  /**
   * Save a hand-edited body. Absent in demo mode, where there is no row to write to.
   * Resolves with the SAVE's own outcome, so the toolbar never claims a save it did not get.
   */
  onSaveMarkdown?: (next: string) => Promise<{ ok: boolean; error?: string }>;
  /** Article title (article.title from DB). Used when markdown has no H1 of its own. */
  title?: string | null;
  /** Meta description — rendered as a dek under the title. */
  metaDescription?: string | null;
  wordCount?: number;
  readingTimeMinutes?: number;
}

function ArticleContent({ markdown, title, metaDescription, wordCount, readingTimeMinutes, onSaveMarkdown }: ArticleContentProps) {
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<'rendered' | 'markdown'>('rendered');
  // The draft is held here and only ever written by one call, which also re-scores — see
  // reanalyze.ts. Two calls means the body can land while the score does not, and the screen
  // then shows a confident number next to text it was never computed from.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const editing = draft !== null;

  const beginEdit = () => { setSaveError(null); setDraft(markdown ?? ''); setView('markdown'); };
  const cancelEdit = () => { setSaveError(null); setDraft(null); };
  const commitEdit = async () => {
    if (draft === null || !onSaveMarkdown) return;
    setSaving(true);
    setSaveError(null);
    const r = await onSaveMarkdown(draft);
    setSaving(false);
    // Stay in the editor on failure. Closing it would discard what the writer typed on the
    // strength of a save that did not happen.
    if (!r.ok) { setSaveError(r.error ?? 'Nothing was saved.'); return; }
    setDraft(null);
  };

  const handleCopy = async () => {
    if (markdown) {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const { headline, lead, blocks, raw } = useMemo(() => {
    const rawSource = markdown || '';
    const headlineFromMarkdown = extractLeadingH1(rawSource);
    const afterH1 = headlineFromMarkdown ? stripLeadingH1(rawSource) : rawSource;
    const { lead: leadPara, rest } = extractLead(afterH1);
    return {
      headline: headlineFromMarkdown || title || null,
      lead: leadPara,
      blocks: parseArticle(rest),
      raw: rawSource,
    };
  }, [markdown, title]);

  if (!markdown) {
    return <p className="text-sm text-muted-foreground">No content available yet</p>;
  }

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-end gap-1">
        {editing ? (
          <>
            <Button variant="ghost" size="sm" onClick={cancelEdit} disabled={saving}>Cancel</Button>
            <Button size="sm" onClick={commitEdit} disabled={saving || !draft?.trim()}>
              {saving ? 'Saving…' : 'Save and re-score'}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setView(view === 'rendered' ? 'markdown' : 'rendered')}
            >
              {view === 'rendered' ? 'View Markdown' : 'View Rendered'}
            </Button>
            {onSaveMarkdown && (
              <Button variant="ghost" size="sm" onClick={beginEdit}>
                <Pencil className="w-3 h-3 mr-1" />
                Edit
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={handleCopy}>
              {copied ? <Check className="w-3 h-3 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
              {copied ? 'Copied' : 'Copy Markdown'}
            </Button>
          </>
        )}
      </div>
      {saveError && (
        <p className="text-sm text-destructive">{saveError}</p>
      )}

      {editing ? (
        <Textarea
          value={draft ?? ''}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck
          className="min-h-[60vh] max-h-[80vh] font-mono text-xs leading-relaxed"
          aria-label="Article markdown"
        />
      ) : view === 'rendered' ? (
        <article className="rounded-2xl bg-card border border-border/60 shadow-md max-h-[80vh] overflow-y-auto">
          {/* Editorial header — kicker, title, dek, byline strip */}
          <header className="px-6 md:px-12 pt-10 md:pt-14 pb-8">
            <div className="max-w-[680px] mx-auto space-y-5">
              {/* Kicker */}
              <div className="flex items-center gap-2 text-[0.6875rem] uppercase tracking-[0.18em] font-semibold text-primary">
                <span className="h-px w-8 bg-primary/60" />
                <span>SEO Article</span>
              </div>

              {headline && (
                <h1 className="font-sans text-[2rem] md:text-[2.75rem] leading-[1.15] font-bold tracking-tight text-foreground">
                  {headline}
                </h1>
              )}

              {metaDescription && (
                <p className="font-serif text-lg md:text-xl leading-[1.55] text-muted-foreground">
                  {metaDescription}
                </p>
              )}

              {(wordCount || readingTimeMinutes) && (
                <div className="flex items-center gap-3 pt-3 mt-2 border-t border-border/40 text-xs text-muted-foreground">
                  {readingTimeMinutes ? (
                    <span className="font-sans uppercase tracking-wider font-medium">
                      {readingTimeMinutes} min read
                    </span>
                  ) : null}
                  {wordCount && readingTimeMinutes ? <span className="text-muted-foreground/50">·</span> : null}
                  {wordCount ? (
                    <span className="font-sans uppercase tracking-wider">
                      {formatNumber(wordCount)} words
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </header>

          {/* Body — narrower measure for comfortable reading */}
          <div className="px-6 md:px-12 pb-16">
            <div className="max-w-[680px] mx-auto">
              {/* Lead paragraph — drop cap, larger, serif */}
              {lead && (
                <p className="font-serif text-[1.25rem] md:text-[1.3125rem] leading-[1.65] text-foreground/95 mb-8 first-letter:font-sans first-letter:text-[3.75rem] first-letter:font-bold first-letter:text-primary first-letter:mr-2 first-letter:float-left first-letter:leading-[0.9] first-letter:mt-1.5">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={LEAD_COMPONENTS}>{lead}</ReactMarkdown>
                </p>
              )}

              {/* Sectioned blocks (callouts, FAQ, plain markdown) */}
              <ArticleBlocks blocks={blocks} />
            </div>
          </div>
        </article>
      ) : (
        <pre className="text-xs whitespace-pre-wrap font-mono border rounded-lg p-4 max-h-[80vh] overflow-y-auto bg-muted/30">
          {raw}
        </pre>
      )}
    </div>
  );
}

// ─── Main Component ─────────────────────────────────────────────

interface SEOArticleViewerProps {
  articleId?: string;
  initialArticle?: SEOArticle; // Demo / offline mode — skips Supabase fetch
}

export default function SEOArticleViewer({ articleId, initialArticle }: SEOArticleViewerProps) {
  const [article, setArticle] = useState<SEOArticle | null>(initialArticle ?? null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('content');
  const [loading, setLoading] = useState(!initialArticle && !!articleId);

  const isInProgress = article && !['completed', 'failed'].includes(article.status);

  const reloadArticle = useCallback(async () => {
    if (!articleId) return;
    const { data, error } = await supabase
      .from('seo_articles')
      .select('*')
      .eq('id', articleId)
      .single();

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

  // Insert an inter-link suggestion INTO the article (was copy-to-clipboard only). Replaces the first
  // plain occurrence of the anchor text — not already inside a link — with a markdown link, then persists.
  const applyInterlink = useCallback(async (anchor: string, url: string): Promise<'inserted' | 'exists' | 'notfound'> => {
    if (!article?.id) return 'notfound';
    const md = article.markdown_content ?? '';
    if (md.includes(`](${url})`) || md.includes(`[${anchor}](`)) return 'exists';
    // NOT `esc` — this escapes REGEX metacharacters for the RegExp below and has nothing to do
    // with HTML escaping. Invariant 11: three unrelated contracts shared that one name, and a
    // copy-paste between any two of them is a silent injection with no type error to catch it.
    const escapedAnchor = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let re: RegExp;
    try { re = new RegExp(`(?<!\\[)\\b${escapedAnchor}\\b(?!\\]|\\()`); } catch { re = new RegExp(escapedAnchor); }
    if (!re.test(md)) return 'notfound';
    const next = md.replace(re, `[${anchor}](${url})`);
    const { error } = await supabase.from('seo_articles').update({ markdown_content: next }).eq('id', article.id);
    if (error) return 'notfound';
    setArticle({ ...article, markdown_content: next });
    return 'inserted';
  }, [article]);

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

  /** Take something the Research tab found and put it IN the draft. */
  const addToContent = useCallback(async (snippet: string): Promise<'inserted' | 'exists' | 'notfound'> => {
    if (!article?.id) return 'notfound';
    const md = article.markdown_content ?? '';
    if (md.includes(snippet.trim())) return 'exists';
    // Above the closing section, not after it. Appending put every new section BELOW the
    // conclusion and its call to action, which reads as an afterthought and is where the old
    // Research → Questions button dumped things — the placement `insertFaqEntry` exists to avoid.
    const lines = md.replace(/\s+$/, '').split('\n');
    const closing = findConclusionLine(md);
    const next = closing === -1
      ? `${lines.join('\n')}\n\n${snippet.trim()}\n`
      : [...lines.slice(0, closing), snippet.trim(), '', ...lines.slice(closing)].join('\n');
    const { error } = await supabase.from('seo_articles').update({ markdown_content: next }).eq('id', article.id);
    if (error) return 'notfound';
    setArticle({ ...article, markdown_content: next });
    return 'inserted';
  }, [article]);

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

  /**
   * Re-derive the analysis from the article as it stands.
   *
   * Free and non-destructive: `analyzeContent` is pure TypeScript on the edge side, and the
   * handler is forbidden from touching `markdown_content`. That is what lets this be offered
   * unconditionally — the honest answer to "this analysis is stale" has to be cheap enough to
   * act on, or it is not an answer.
   */
  /**
   * Save a hand edit AND re-score it, in ONE call.
   *
   * `reanalyze` takes the body when it is given one, writes it with a revert snapshot and scores
   * what it wrote — all in a single statement. Saving here and re-scoring in a second request
   * would let the body land while the score did not, and the screen would then show a confident
   * number next to text it was never computed from (anti-regression rule 4).
   */
  /** Where the article went live. Stated by the operator; nothing here guesses a URL. */
  const setPublishedUrl = useCallback(async (next: string): Promise<{ ok: boolean; error?: string }> => {
    if (!article?.id) return { ok: false, error: 'This article has no id to save against.' };
    const { error } = await supabase
      .from('seo_articles')
      .update({ published_url: next, published_at: new Date().toISOString() })
      .eq('id', article.id);
    if (error) return { ok: false, error: error.message };
    setArticle((prev) => (prev ? { ...prev, published_url: next } : prev));
    return { ok: true };
  }, [article?.id]);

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

  if (loading) {
    return (
      <Card className="mt-3">
        <CardContent className="flex items-center justify-center py-4">
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
          <span className="ml-2 text-sm text-muted-foreground">Loading article...</span>
        </CardContent>
      </Card>
    );
  }

  if (!article) {
    return (
      <Card className="mt-3">
        <CardContent className="py-4">
          <p className="text-sm text-muted-foreground">Article not found</p>
        </CardContent>
      </Card>
    );
  }

  const statusVariant =
    article.status === 'completed' ? 'default' :
    article.status === 'failed' ? 'destructive' :
    'secondary';

  const scoreColor =
    article.overall_score == null ? '' : scoreTone(article.overall_score).text;

  return (
    <>
      {/* Compact inline trigger — title, subtitle, open icon */}
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="mt-3 w-full text-left group"
      >
        <Card className="transition-colors group-hover:bg-muted/40 group-hover:border-primary/40">
          <CardContent className="p-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <FileText className="w-4 h-4 text-primary" />
            </div>
            <div className="flex-1 min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium truncate">
                  {article.title || article.target_keyword}
                </p>
                <Badge variant={statusVariant} className="text-[10px] px-1.5 py-0 h-4 capitalize flex-shrink-0">
                  {article.status}
                </Badge>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                {isInProgress && article.current_stage && (
                  <span className="flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {article.current_stage} · {article.progress_percentage}%
                  </span>
                )}
                {article.status === 'completed' && (
                  <>
                    {article.overall_score != null && (
                      <span className={`font-medium ${scoreColor}`}>{article.overall_score}/100</span>
                    )}
                    {article.word_count > 0 && <span>{formatNumber(article.word_count)} words</span>}
                    {article.reading_time_minutes > 0 && <span>{article.reading_time_minutes} min read</span>}
                  </>
                )}
                {article.status === 'failed' && (
                  <span className="text-red-700 dark:text-red-400 truncate">{article.error_message || 'Generation Failed'}</span>
                )}
              </div>
            </div>
            <Maximize2 className="w-4 h-4 text-muted-foreground group-hover:text-foreground flex-shrink-0" />
          </CardContent>
        </Card>
      </button>

      {/* Modal with full article details */}
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="max-w-[1440px] w-[calc(100%-2rem)] max-h-[94vh] overflow-y-auto p-0">
          {/* sr-only because the design has no room for a visible heading. Radix logs a runtime
              warning without one and, more importantly, a screen reader announces the dialog with
              no name at all. (audit #302 finding 5) */}
          <DialogTitle className="sr-only">SEO article</DialogTitle>
          <div className="p-6 space-y-4">
            {/* Header */}
            <div className="space-y-2 pr-8">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary flex-shrink-0" />
                <h2 className="text-lg font-semibold flex-1 min-w-0 truncate">
                  {article.title || article.target_keyword}
                </h2>
                <Badge variant={statusVariant} className="capitalize flex-shrink-0">
                  {article.status}
                </Badge>
              </div>

              {article.status === 'completed' && (
                <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
                  {article.meta_title && <span>Title: {article.meta_title}</span>}
                  {article.slug && <span>/{article.slug}</span>}
                  {article.schema_markup && (
                    <Badge variant="outline" className="text-xs">
                      {article.schema_markup['@type'] || 'Schema'}
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {/* Pipeline progress (during generation) */}
            {isInProgress && (
              <PipelineProgress
                currentStage={article.current_stage}
                progress={article.progress_percentage}
                status={article.status}
              />
            )}

            {/* Error message */}
            {article.status === 'failed' && article.error_message && (
              <div className="p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400 mt-0.5" />
                  <p className="text-sm text-red-600 dark:text-red-400">{article.error_message}</p>
                </div>
              </div>
            )}

            {/* Score / word count bar (completed) */}
            {article.status === 'completed' && (
              <div className="flex items-center gap-6 text-xs text-muted-foreground border-t border-b py-3 flex-wrap">
                {article.overall_score != null && (
                  <span className="flex items-center gap-1">
                    <BarChart3 className="w-3.5 h-3.5" />
                    Score: <span className={`font-semibold ${scoreColor}`}>{article.overall_score}/100</span>
                  </span>
                )}
                <span>{formatNumber(article.word_count)} words</span>
                {article.reading_time_minutes > 0 && <span>{article.reading_time_minutes} min read</span>}
                {article.credits_used > 0 && <span>{article.credits_used} credits</span>}
                {article.processing_time_ms > 0 && <span>{(article.processing_time_ms / 1000).toFixed(1)}s</span>}
              </div>
            )}

            {/* Tabs — only show when completed or has partial data */}
            {(article.status === 'completed' || article.markdown_content) && (
              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
                  <TabsTrigger value="content" className="gap-1">
                    <FileText className="w-3.5 h-3.5" />
                    Content
                  </TabsTrigger>
                  {article.optimize_data && (
                    <TabsTrigger value="optimize" className="gap-1">
                      <BarChart3 className="w-3.5 h-3.5" />
                      Optimize
                    </TabsTrigger>
                  )}
                  {article.brief_data && (
                    <TabsTrigger value="brief" className="gap-1">
                      <ListChecks className="w-3.5 h-3.5" />
                      Brief
                    </TabsTrigger>
                  )}
                  {article.gaps_gains_data && (
                    <TabsTrigger value="gaps" className="gap-1">
                      <Search className="w-3.5 h-3.5" />
                      Gaps/Gains
                    </TabsTrigger>
                  )}
                  {article.research_tab_data && (
                    <TabsTrigger value="research" className="gap-1">
                      <Search className="w-3.5 h-3.5" />
                      Research
                    </TabsTrigger>
                  )}
                  {article.interlinking_data && (
                    <TabsTrigger value="interlink" className="gap-1">
                      <Link2 className="w-3.5 h-3.5" />
                      Inter-Linking
                    </TabsTrigger>
                  )}
                  {article.status === 'completed' && article.markdown_content && (
                    <TabsTrigger value="export" className="gap-1">
                      <FileJson className="w-3.5 h-3.5" />
                      Export
                    </TabsTrigger>
                  )}
                </TabsList>

                <TabsContent value="export" className="mt-4">
                  <ArticleExportPanel article={article} />
                </TabsContent>

                <TabsContent value="content" className="mt-4 space-y-4">
                  {!initialArticle && article.status === 'completed' && article.markdown_content && (
                    <ArticleUpdateControl articleId={article.id} onChanged={reloadArticle}>
                      <ArticleRefreshControl
                        articleId={article.id}
                        extra={article.stages_data?.extra}
                        currentTitle={article.title ?? null}
                        currentMeta={article.meta_description ?? null}
                        onChanged={reloadArticle}
                      />
                      <ArticleVersionHistory articleId={article.id} onRestored={reloadArticle} />
                    </ArticleUpdateControl>
                  )}
                  <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
                    <div className="min-w-0 space-y-4">
                      <SearchAppearance
                        metaTitle={article.meta_title}
                        metaDescription={article.meta_description}
                        slug={article.slug}
                      />
                      <ArticleContent
                        markdown={article.markdown_content}
                        onSaveMarkdown={initialArticle ? undefined : saveMarkdown}
                        title={article.title}
                        metaDescription={article.meta_description}
                        wordCount={article.word_count}
                        readingTimeMinutes={article.reading_time_minutes}
                      />
                    </div>
                    {!initialArticle && article.status === 'completed' && (
                      <aside className="min-w-0 space-y-4">
                        <ArticlePerformance
                          articleId={article.id}
                          publishedUrl={article.published_url ?? null}
                          onSetPublishedUrl={setPublishedUrl}
                        />
                        {article.markdown_content && (
                          <>
                            <ArticleSearchPerformance
                              articleId={article.id}
                              websiteId={article.website_id ?? null}
                              publishedUrl={article.published_url ?? null}
                            />
                            <ArticleSourcesPanel ledger={article.citable_sources} markdown={article.markdown_content} />
                            <ArticleImageSlots markdown={article.markdown_content} workspaceId={article.workspace_id ?? null} onSave={saveMarkdown} />
                            <ArticleSuggestionsPanel
                              articleId={article.id}
                              extra={article.stages_data?.extra}
                              onChanged={reloadArticle}
                            />
                            <WriterLessonsPanel articleId={article.id} />
                          </>
                        )}
                      </aside>
                    )}
                  </div>
                </TabsContent>

                {article.optimize_data && (
                  <TabsContent value="optimize" className="mt-4 space-y-4">
                    <BrandGapNotice analysis={article.content_analysis} websiteId={article.website_id ?? null} />
                    <ApplicableFixes
                      state={fixState}
                      applyingAnchor={applyingAnchor}
                      onApply={applyFix}
                      canRevert={!!article.previous_markdown_at}
                      onRevert={revertFix}
                      onReanalyze={reanalyze}
                      reanalyzing={reanalyzing}
                    />
                    <OptimizeTab data={article.optimize_data} overallScore={article.overall_score ?? null} />
                  </TabsContent>
                )}

                {article.brief_data && (
                  <TabsContent value="brief" className="mt-4">
                    <BriefTab data={article.brief_data} onAddFaq={addFaq} />
                  </TabsContent>
                )}

                {article.gaps_gains_data && (
                  <TabsContent value="gaps" className="mt-4">
                    <GapsGainsTab
                      data={article.gaps_gains_data}
                      labels={articleLabels}
                      onAddToContent={addToContent}
                      onReanalyze={reanalyze}
                    />
                  </TabsContent>
                )}

                {article.research_tab_data && (
                  <TabsContent value="research" className="mt-4">
                    <ResearchTab data={article.research_tab_data} labels={articleLabels} onAddToContent={addToContent} />
                  </TabsContent>
                )}

                {article.interlinking_data && (
                  <TabsContent value="interlink" className="mt-4">
                    <InterlinkingTab data={article.interlinking_data} markdown={article.markdown_content} onApplyLink={applyInterlink} />
                  </TabsContent>
                )}
              </Tabs>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
