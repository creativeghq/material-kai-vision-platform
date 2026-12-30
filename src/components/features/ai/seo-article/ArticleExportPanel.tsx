import { useEffect, useState, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Copy, Check, Download } from 'lucide-react';
import { articleExportFilename, buildArticleExport } from '@/services/seo/articleExport';
import { PublishToWordPressButtons } from '@/components/features/ai/PublishToWordPressButtons';
import { getErrorMessage } from '@/utils/errorText';
import type { SEOArticle } from '@/components/features/ai/seo-article/articleTypes';

/** The whole article as one JSON document to publish elsewhere: copy it or download it. */
export function ArticleExportPanel({ article }: { article: SEOArticle }) {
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
      .catch((e: unknown) => { if (live) setRenderError(getErrorMessage(e)); });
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
          <CardTitle>Publish anywhere</CardTitle>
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
          {article.status === 'completed' && <PublishToWordPressButtons articleId={article.id} disabled={!markdown} score={article.seo_score} live={!!article.published_at} />}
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
