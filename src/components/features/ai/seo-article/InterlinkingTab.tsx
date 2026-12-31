import { useState, useMemo } from 'react';
import { findAnchor } from '@/components/features/ai/seo-article/articleLinks';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { AlertTriangle, ExternalLink, Link2, Copy, Check, Globe } from 'lucide-react';
import { formatNumber } from '@/utils/decimal';
import { safeHref } from '@/utils/safeUrl';
import type { AddResult, InterlinkingData, SiteMatch } from '@/components/features/ai/seo-article/articleTypes';
import { NoneYet } from '@/components/core/hub/NoneYet';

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

export function InterlinkingTab({ data, markdown, onApplyLink }: { data: InterlinkingData; markdown: string | null; onApplyLink?: (anchor: string, url: string) => Promise<AddResult> }) {
  const writtenLinks = useMemo(() => parseLinksFromMarkdown(markdown), [markdown]);
  const internalWritten = writtenLinks.filter((l) => l.kind !== 'external');
  const externalWritten = writtenLinks.filter((l) => l.kind === 'external');
  const siteMatches = data.siteArticles || [];
  const [copied, setCopied] = useState<string | null>(null);
  const [applied, setApplied] = useState<Record<string, AddResult>>({});

  const copyMarkdownLink = async (m: SiteMatch) => {
    await navigator.clipboard.writeText(`[${m.anchorSuggestion}](${m.url})`);
    setCopied(m.url);
    setTimeout(() => setCopied(null), 1500);
  };

  const canInsert = (m: SiteMatch) => applied[m.url] !== undefined || findAnchor(markdown ?? '', m.anchorSuggestion) !== null;
  const [inserting, setInserting] = useState<string | null>(null);

  const insertLink = async (m: SiteMatch) => {
    if (!onApplyLink || inserting) return;
    setInserting(m.url);
    const result = await onApplyLink(m.anchorSuggestion, m.url);
    setInserting(null);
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
            Pages from your connected website ranked by semantic relevance to this article. Insert links the words where the article already mentions them; for the rest, Copy gives you the link to place yourself.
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
                    {onApplyLink && !m.alreadyLinked && canInsert(m) && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs"
                        disabled={inserting !== null}
                        onClick={() => insertLink(m)}
                        title="Insert this link into the article draft"
                      >
                        {applied[m.url] === 'inserted' ? <Check className="w-3 h-3 mr-1" /> : null}
                        {applied[m.url] === 'inserted' ? 'Inserted'
                          : applied[m.url] === 'exists' ? 'Already Linked'
                          : applied[m.url] === 'failed' ? 'Not Saved'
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
                      {copied === m.url ? 'Copied' : 'Copy MD Link'}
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
              <NoneYet>No connected website found. The suggestions below come from links written in your draft and
              articles previously generated through this tool.</NoneYet>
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
        <p className="text-sm text-muted-foreground text-center py-4"><NoneYet>No inter-linking data available</NoneYet></p>
      )}
    </div>
  );
}
