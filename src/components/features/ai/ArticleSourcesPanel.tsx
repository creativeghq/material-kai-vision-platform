import React, { useState } from 'react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { safeHref } from '@/utils/safeUrl';
import { SOURCE_HOST_KIND_LABELS, isCitableKind, type SourceHostKind } from '@/services/seo/citableSources';

interface LedgerSource { n: number; url: string; title: string; host: string; kind: SourceHostKind }
interface LedgerVerdict { url: string; host: string; kind: SourceHostKind; citable: boolean; reason: string }
export interface CitableSourcesLedger { sources?: LedgerSource[]; candidates?: LedgerVerdict[]; failed?: string }

const kindLabel = (k: string) => SOURCE_HOST_KIND_LABELS[k as SourceHostKind] ?? 'Unclassified';

/** What the writer was allowed to cite, and every site research found that it was not, with the reason. */
export const ArticleSourcesPanel: React.FC<{ ledger: CitableSourcesLedger | null | undefined; markdown: string }> = ({ ledger, markdown }) => {
  const [showExcluded, setShowExcluded] = useState(false);
  if (!ledger) return null;
  const sources = ledger.sources ?? [];
  const excluded = (ledger.candidates ?? []).filter((c) => !c.citable || !isCitableKind(c.kind));
  const cited = (url: string) => markdown.includes(`](${url})`);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sources</CardTitle>
        <CardDescription>
          Only informational sites may be cited: public bodies, standards, research, reference works, associations and independent publications. Never a shop, maker or competitor.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {ledger.failed && <p className="text-[hsl(var(--warning))]">Sources could not be gathered: {ledger.failed}. The article cites none.</p>}
        {!ledger.failed && sources.length === 0 && (
          <p className="text-muted-foreground">Research found no informational page on this topic, so the article cites none.</p>
        )}
        {sources.length > 0 && (
          <ul className="space-y-2">
            {sources.map((s) => (
              <li key={s.url} className="min-w-0">
                <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer" className="block truncate text-primary underline" title={s.url}>
                  {s.title || s.host}
                </a>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{s.host}</span>
                  <Badge variant="neutral">{kindLabel(s.kind)}</Badge>
                  {cited(s.url) ? <Badge variant="success">Cited</Badge> : <Badge variant="neutral">Not Cited</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {excluded.length > 0 && (
          <div>
            <Button variant="ghost" size="sm" className="px-0" onClick={() => setShowExcluded((v) => !v)}>
              {showExcluded ? 'Hide' : 'Show'} {excluded.length} excluded site{excluded.length === 1 ? '' : 's'}
            </Button>
            {showExcluded && (
              <ul className="mt-1 space-y-1.5">
                {excluded.map((c) => (
                  <li key={c.url} className="text-xs">
                    <span className="font-medium">{c.host}</span>{' '}
                    <Badge variant="neutral">{kindLabel(c.kind)}</Badge>
                    {c.reason && <span className="ml-1 text-muted-foreground">{c.reason}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
