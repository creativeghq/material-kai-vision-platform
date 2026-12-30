import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent } from '@/components/core/ui/card';
import { Loader2, Maximize2, FileText } from 'lucide-react';
import { formatNumber } from '@/utils/decimal';
import type { SEOArticle } from '@/components/features/ai/seo-article/articleTypes';
import { statusVariantOf, scoreColorOf } from '@/components/features/ai/seo-article/ArticleWindow';

/** The article as one line in a chat, opening its window. */
export function ArticleCard({ article, isInProgress, onOpen }: { article: SEOArticle; isInProgress: boolean; onOpen: () => void }) {
  const statusVariant = statusVariantOf(article.status);
  const scoreColor = scoreColorOf(article.overall_score);

  return (
    <button
      type="button"
      onClick={onOpen}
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
  );
}
