import { useState } from 'react';
import { ArticleSuggestionsPanel } from '@/components/features/ai/ArticleSuggestionsPanel';
import { ArticleSearchPerformance } from '@/components/features/ai/ArticleSearchPerformance';
import { ArticleSourcesPanel } from '@/components/features/ai/ArticleSourcesPanel';
import { WriterLessonsPanel } from '@/components/features/ai/WriterLessonsPanel';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/core/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  Loader2, AlertTriangle, FileText, BarChart3, Search, Link2, ListChecks, RefreshCw, FileJson,
} from 'lucide-react';
import { ArticleVersionHistory } from '@/components/features/ai/ArticleVersionHistory';
import { BrandGapNotice } from '@/components/features/ai/BrandGapNotice';
import { ArticleImageSlots } from '@/components/features/ai/ArticleImageSlots';
import { ArticleRefreshControl } from '@/components/features/ai/ArticleRefreshControl';
import { formatNumber } from '@/utils/decimal';
import { ArticleExportPanel } from '@/components/features/ai/seo-article/ArticleExportPanel';
import { scoreTone } from '@/components/features/ai/seo-article/ArticleScore';
import { ApplicableFixes } from '@/components/features/ai/seo-article/ApplicableFixes';
import { SearchAppearance } from '@/components/features/ai/seo-article/SearchAppearance';
import { PipelineProgress } from '@/components/features/ai/seo-article/PipelineProgress';
import { OptimizeTab } from '@/components/features/ai/seo-article/OptimizeTab';
import { BriefTab } from '@/components/features/ai/seo-article/BriefTab';
import { GapsGainsTab } from '@/components/features/ai/seo-article/GapsGainsTab';
import { ResearchTab } from '@/components/features/ai/seo-article/ResearchTab';
import { InterlinkingTab } from '@/components/features/ai/seo-article/InterlinkingTab';
import { ArticlePerformance } from '@/components/features/ai/seo-article/ArticlePerformance';
import { ArticleUpdateControl } from '@/components/features/ai/seo-article/ArticleUpdateControl';
import { ArticleContent } from '@/components/features/ai/seo-article/ArticleContent';
import { useArticle } from '@/components/features/ai/seo-article/useArticle';
import type { SEOArticle } from '@/components/features/ai/seo-article/articleTypes';

type ArticleState = ReturnType<typeof useArticle>;

/** Loading, unreadable or gone. */
export function ArticleNotice({ h }: { h: ArticleState }) {
  if (h.loading) {
    return (
      <div className="flex items-center justify-center py-4">
        <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
        <span className="ml-2 text-sm text-muted-foreground">Loading article...</span>
      </div>
    );
  }
  return (
    <div className="py-2">
      <p className="text-sm text-muted-foreground">{h.loadError ? `The article could not be read: ${h.loadError}` : 'Article not found'}</p>
      {h.loadError && (
        <Button variant="outline" size="sm" className="mt-2" onClick={() => void h.reloadArticle()}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />Try again
        </Button>
      )}
    </div>
  );
}

export const statusVariantOf = (status: SEOArticle['status']) =>
  status === 'completed' ? 'default' : status === 'failed' ? 'destructive' : 'secondary';

export const scoreColorOf = (score: number | null | undefined) => (score == null ? '' : scoreTone(score).text);

/** The article and everything that can be done to it. */
function ArticleBody({ h, article, offline }: { h: ArticleState; article: SEOArticle; offline: boolean }) {
  const [activeTab, setActiveTab] = useState('content');
  const {
    isInProgress, reloadArticle, articleLabels, applyInterlink, addToContent, applyingAnchor, applyFix, revertFix,
    addFaq, setPublishedUrl, saveMarkdown, reanalyzing, reanalyze, fixState,
  } = h;
  const statusVariant = statusVariantOf(article.status);
  const scoreColor = scoreColorOf(article.overall_score);

  return (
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
            {!offline && article.status === 'completed' && article.markdown_content && (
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
                  onSaveMarkdown={offline ? undefined : saveMarkdown}
                  title={article.title}
                  metaDescription={article.meta_description}
                  wordCount={article.word_count}
                  readingTimeMinutes={article.reading_time_minutes}
                />
              </div>
              {!offline && article.status === 'completed' && (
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
  );
}

export function ArticleWindow({ h, offline, open, onOpenChange }: {
  h: ArticleState;
  offline: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[1440px] w-[calc(100%-2rem)] max-h-[94vh] overflow-y-auto p-0">
        {/* Named for screen readers; the design has no room for a visible heading. */}
        <DialogTitle className="sr-only">SEO article</DialogTitle>
        {h.article ? <ArticleBody h={h} article={h.article} offline={offline} /> : <div className="p-6"><ArticleNotice h={h} /></div>}
      </DialogContent>
    </Dialog>
  );
}
