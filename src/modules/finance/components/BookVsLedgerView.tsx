import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Scale } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { HubLead } from '@/components/core/hub';
import { FinanceSheet } from '@/modules/finance/components/FinanceSheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { formatMoney } from '@/utils/decimal';
import { mydataBookService, type BookVsLedgerRow } from '@/modules/finance/services/mydataBookService';
import { BookMonthDifferences } from '@/modules/finance/components/BookMonthDifferences';

const VERDICT: Record<string, { label: string; variant: 'success' | 'warning' | 'error' | 'info' | 'neutral' }> = {
  matches: { label: 'Matches', variant: 'success' },
  differs: { label: 'Differs', variant: 'error' },
  outside_ledger: { label: 'Issued Elsewhere', variant: 'info' },
  not_classified: { label: 'Not Classified Yet', variant: 'info' },
  not_collected: { label: 'Not read yet', variant: 'neutral' },
  not_connected: { label: 'Not connected', variant: 'neutral' },
  collector_failed: { label: 'Read Failed', variant: 'warning' },
};

const EXPLORABLE = new Set(['differs', 'outside_ledger', 'not_classified']);

const monthLabel = (iso: string) => new Date(`${iso.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

/** AADE's book against the platform's ledger, month by month; a month opens into its documents. */
export const BookVsLedgerView: React.FC<{ workspaceId: string; from: string; to: string }> = ({ workspaceId, from, to }) => {
  const [rows, setRows] = useState<BookVsLedgerRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setFailed(false);
    mydataBookService.getBookVsLedger(workspaceId, from, to)
      .then((r) => { if (!cancelled) setRows(r); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [workspaceId, from, to]);

  const differs = (rows ?? []).filter((r) => r.verdict === 'differs').length;

  return (
    <div className="space-y-6">
      {rows && rows.length > 0 && (
        <HubLead
          lead={{
            label: 'Months That Differ',
            icon: Scale,
            value: differs.toLocaleString(),
            note: 'Each side of a month counts once. A month matches when the two net figures are within €1.',
          }}
        />
      )}
      <FinanceSheet
        title="AADE’s Book Against Our Ledger"
        note="Each month as AADE books it, beside what the platform holds under a MARK. Open a month to see the documents behind it."
      >
        {failed ? (
          <p className="px-4 py-3 text-sm text-primary">The comparison could not be loaded. It is unknown, not matching.</p>
        ) : rows === null ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-6" />
                <TableHead>Month</TableHead>
                <TableHead>Book</TableHead>
                <TableHead className="text-right">AADE Net</TableHead>
                <TableHead className="text-right">Our Net</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>Verdict</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const v = VERDICT[r.verdict] ?? { label: 'Unknown', variant: 'neutral' as const };
                const key = `${r.month}-${r.direction}`;
                const explorable = EXPLORABLE.has(r.verdict);
                const isOpen = expanded === key;
                return (
                  <React.Fragment key={key}>
                    <TableRow
                      className={explorable ? 'cursor-pointer' : undefined}
                      onClick={explorable ? () => setExpanded(isOpen ? null : key) : undefined}
                    >
                      <TableCell className="pr-0">
                        {explorable && (isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{monthLabel(r.month)}</TableCell>
                      <TableCell className="capitalize">{r.direction}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.aade_net === null ? '—' : formatMoney(r.aade_net, 'EUR')}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(r.ledger_net, 'EUR')}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.net_difference === null ? '—' : formatMoney(r.net_difference, 'EUR')}</TableCell>
                      <TableCell><Badge variant={v.variant}>{v.label}</Badge></TableCell>
                    </TableRow>
                    {isOpen && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <BookMonthDifferences workspaceId={workspaceId} month={r.month} direction={r.direction} difference={r.net_difference} />
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </FinanceSheet>
    </div>
  );
};
