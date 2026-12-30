import { useState } from 'react';
import { Card, CardContent } from '@/components/core/ui/card';
import { type SEOArticleViewerProps, useArticle } from '@/components/features/ai/seo-article/useArticle';
import { ArticleNotice, ArticleWindow } from '@/components/features/ai/seo-article/ArticleWindow';
import { ArticleCard } from '@/components/features/ai/seo-article/ArticleCard';

/** One article opened from a list. */
export function OpenArticle({ articleId, onClose }: { articleId: string; onClose: () => void }) {
  const h = useArticle({ articleId });
  return <ArticleWindow h={h} offline={false} open onOpenChange={(next) => { if (!next) onClose(); }} />;
}

export default function SEOArticleViewer({ articleId, initialArticle }: SEOArticleViewerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const h = useArticle({ articleId, initialArticle });
  if (!h.article) return <Card className="mt-3"><CardContent className="p-3"><ArticleNotice h={h} /></CardContent></Card>;
  return (
    <>
      <ArticleCard article={h.article} isInProgress={h.isInProgress} onOpen={() => setIsOpen(true)} />
      <ArticleWindow h={h} offline={!!initialArticle} open={isOpen} onOpenChange={setIsOpen} />
    </>
  );
}
