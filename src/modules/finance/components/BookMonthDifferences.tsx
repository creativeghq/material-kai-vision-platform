import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { formatMoney } from '@/utils/decimal';
import {
  mydataBookService, type BookDocumentDifference, type BookDocumentFinding,
} from '@/modules/finance/services/mydataBookService';

const FINDING: Record<BookDocumentFinding, { label: string; variant: 'error' | 'warning' | 'info' | 'neutral' }> = {
  missing_from_ledger: { label: 'Not in Ledger', variant: 'error' },
  not_in_aade: { label: 'Not in AADE Book', variant: 'error' },
  amount_differs: { label: 'Amount Differs', variant: 'warning' },
  dated_differently: { label: 'Different Month', variant: 'info' },
  cancelled_at_aade: { label: 'Cancelled at AADE', variant: 'warning' },
  month_not_classified: { label: 'Month Not Classified', variant: 'info' },
  partially_classified: { label: 'Partly Classified', variant: 'info' },
};

const LINK: Record<string, (id: string) => string> = {
  invoice: (id) => `/finance/invoices/${id}`,
  credit_note: (id) => `/finance/credit-notes/${id}`,
};

const money = (v: number | null) => (v === null ? '—' : formatMoney(v, 'EUR'));

/** The documents behind one month's difference, and what the documents do NOT explain. */
export const BookMonthDifferences: React.FC<{
  workspaceId: string; month: string; direction: 'income' | 'expense'; difference: number | null;
}> = ({ workspaceId, month, direction, difference }) => {
  const [rows, setRows] = useState<BookDocumentDifference[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    mydataBookService.getMonthDifferences(workspaceId, month, direction)
      .then((r) => { if (!cancelled) setRows(r); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [workspaceId, month, direction]);

  if (failed) return <p className="px-3 py-2 text-xs text-amber-800 dark:text-amber-300">The documents could not be loaded. The cause is unknown, not absent.</p>;
  if (rows === null) return <div className="flex justify-center py-3"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  const explained = rows.reduce((s, r) => s + (r.effect ?? 0), 0);
  const unclassified = rows.some((r) => r.finding === 'month_not_classified');
  const residual = difference === null || unclassified ? null : Math.round((difference - explained) * 100) / 100;

  return (
    <div className="space-y-2 bg-surface-sunken px-3 py-3">
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Every document matches by MARK; no single document explains this month.</p>
      ) : (
        <div className="table-scroll">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3 font-semibold">Finding</th>
                <th className="py-1 pr-3 font-semibold">Document</th>
                <th className="py-1 pr-3 font-semibold">Party</th>
                <th className="py-1 pr-3 text-right font-semibold">AADE Net</th>
                <th className="py-1 pr-3 text-right font-semibold">Our Net</th>
                <th className="py-1 pr-3 text-right font-semibold">Effect</th>
                <th className="py-1 font-semibold">What To Do</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const f = FINDING[r.finding] ?? { label: 'Unknown', variant: 'neutral' as const };
                const href = r.ledger_kind && r.ledger_id ? LINK[r.ledger_kind]?.(r.ledger_id) : undefined;
                const label = [r.doc_type, r.doc_number].filter(Boolean).join(' ') || '—';
                return (
                  <tr key={`${r.mark ?? 'none'}-${i}`} className="border-t border-hairline align-top">
                    <td className="py-1.5 pr-3"><Badge variant={f.variant}>{f.label}</Badge></td>
                    <td className="whitespace-nowrap py-1.5 pr-3">
                      {href ? <Link to={href} className="text-primary hover:underline">{label}</Link> : label}
                      {r.mark && <div className="tabular-nums text-muted-foreground">MARK {r.mark}</div>}
                    </td>
                    <td className="py-1.5 pr-3 font-sans">{r.party ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.aade_net)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.ledger_net)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(r.effect)}</td>
                    <td className="py-1.5 text-muted-foreground">{r.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {residual !== null && Math.abs(residual) > 1 && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          {formatMoney(residual, 'EUR')} of the difference is not explained by any single document. AADE books some
          amounts differently from the document itself (non-deductible VAT, classification splits).
        </p>
      )}
    </div>
  );
};
