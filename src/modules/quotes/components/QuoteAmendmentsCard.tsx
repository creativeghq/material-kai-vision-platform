import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layers, Loader2, Lock } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import { formatMoney } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { quoteUrl } from '../routes';
import { quotesService, type QuoteFamilyMember } from '../services/QuotesService';

interface Props {
  quoteId: string;
  refreshKey?: unknown;
}

export const QuoteAmendmentsCard: React.FC<Props> = ({ quoteId, refreshKey }) => {
  const [family, setFamily] = useState<QuoteFamilyMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    quotesService.getAmendments(quoteId)
      .then((rows) => { if (live) { setFamily(rows); setError(null); } })
      .catch((e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [quoteId, refreshKey]);

  if (error) return <p className="text-sm text-destructive">Could not load the amendments — {error}</p>;
  if (!family) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;

  if (family.length <= 1) return null;

  const currencies = new Set(family.map((f) => f.currency ?? 'EUR'));
  const live = family.filter((f) => f.status !== 'superseded' && f.status !== 'rejected' && f.status !== 'expired');
  const agreed = live.filter((f) => f.status === 'accepted');
  const sum = (rows: QuoteFamilyMember[]) => rows.reduce((t, f) => t + Number(f.grand_total ?? 0), 0);
  const currency = family[0].currency;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Layers className="h-4 w-4" /> Original And Amendments</CardTitle>
        <CardDescription>
          Each part is quoted and accepted on its own. Submitted parts are locked; new items go in a new amendment.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken">
              <tr className="text-left text-[11px] font-semibold text-muted-foreground">
                <th className="px-4 py-2">Part</th>
                <th className="px-4 py-2">Quote</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Lines</th>
                <th className="px-4 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {family.map((f) => {
                const current = f.quote_id === quoteId;
                return (
                  <tr key={f.quote_id} className={current ? 'bg-primary/[0.06]' : undefined}>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {f.status !== 'draft' && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label="Locked" />}
                        {f.is_base ? 'Original' : `Amendment ${f.amendment_number}`}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {f.accepted_at ? `Accepted ${formatDate(f.accepted_at)}` : `Created ${formatDate(f.created_at)}`}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      {current ? (
                        <span className="text-muted-foreground">{f.quote_number ?? '—'} (this quote)</span>
                      ) : (
                        <Link to={quoteUrl(f.quote_id)} className="text-primary hover:underline">{f.quote_number ?? 'Open'}</Link>
                      )}
                    </td>
                    <td className="px-4 py-2.5"><QuoteStatusBadge status={f.status} /></td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{f.line_count}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {f.grand_total != null ? formatMoney(Number(f.grand_total), f.currency) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {currencies.size === 1 && (
              <tfoot className="border-t border-hairline bg-surface-sunken">
                <tr>
                  <td className="px-4 py-2 font-medium" colSpan={4}>Accepted So Far</td>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums">{formatMoney(sum(agreed), currency)}</td>
                </tr>
                {live.length !== agreed.length && (
                  <tr>
                    <td className="px-4 py-2 text-muted-foreground" colSpan={4}>Including Open Amendments</td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{formatMoney(sum(live), currency)}</td>
                  </tr>
                )}
              </tfoot>
            )}
          </table>
        </div>
      </CardContent>
    </Card>
  );
};
