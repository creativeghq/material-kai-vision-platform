import { useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Textarea } from '@/components/core/ui/textarea';
import { Button } from '@/components/core/ui/button';
import { Copy, Check, Pencil } from 'lucide-react';
import { formatNumber } from '@/utils/decimal';
import {
  extractLeadingH1, stripLeadingH1, extractLead, parseArticle,
} from '@/components/features/ai/seo-article/parseArticle';
import { LEAD_COMPONENTS, ArticleBlocks } from '@/components/features/ai/seo-article/ArticleMarkdown';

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

export function ArticleContent({ markdown, title, metaDescription, wordCount, readingTimeMinutes, onSaveMarkdown }: ArticleContentProps) {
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
              {saving ? 'Saving…' : 'Save and Re-Score'}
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
