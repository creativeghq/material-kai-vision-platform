/**
 * Every received document by kind x VAT x origin. Was a modal: eight columns in `max-w-5xl` at
 * 50vh hid the four that say what reached the books, and fitted no phone at all.
 */
import React from 'react';
import { AlertTriangle, Inbox, Layers, Percent, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubFigures, HubLead, HubSection } from '@/components/core/hub';
import { FinanceSheet, countOf } from '@/modules/finance/components/FinanceSheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { formatMoney } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';
import { inboundService } from '@/modules/finance/services/inboundService';
import {
  expenseKindCopy, vatTreatmentCopy, originLabel, sortExpenseSegments, totalExpenseSegments,
  byOrigin, byVatTreatment, type ExpenseSegmentRow,
} from '@/modules/finance/expenseSegments';
import { getErrorMessage } from '@/utils/errorText';

const YEARS = 4;

export const ExpenseKindsTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const thisYear = Number(todayLocalISO().slice(0, 4));
  const [year, setYear] = React.useState(thisYear);
  const [rows, setRows] = React.useState<ExpenseSegmentRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!workspaceId) return;
    try {
      setRows(await inboundService.expenseSegments(workspaceId, `${year}-01-01`, `${year}-12-31`));
      setError(null);
    } catch (e) {
      // Kept null: an empty table under an error strip reads as "nothing arrived this year".
      setRows(null);
      setError(getErrorMessage(e));
    }
  }, [workspaceId, year]);

  React.useEffect(() => { void load(); }, [load]);

  const segments = rows ? sortExpenseSegments(rows) : [];
  const totals = rows ? totalExpenseSegments(rows) : null;
  const origins = rows ? byOrigin(rows) : [];
  const treatments = rows ? byVatTreatment(rows) : [];

  const documents = (n: number) => countOf(n, 'document');

  return (
    <div className="space-y-7">
      <HubLead
        lead={{
          label: `Received in ${year}`,
          icon: Inbox,
          value: totals && !error ? formatMoney(totals.net, 'EUR', { decimals: 0, maxDecimals: 0 }) : '—',
          note: totals && !error ? documents(totals.docs) : undefined,
        }}
        figures={totals && !error ? [
          { label: 'In the P&L', value: formatMoney(totals.inPnlNet, 'EUR'), note: 'Booked, plus your own entries' },
          {
            label: 'Waiting on You',
            value: formatMoney(totals.waitingNet, 'EUR'),
            tone: totals.waitingNet > 0 ? 'attention' : undefined,
            note: (
              <>
                {totals.waitingDocs.toLocaleString()} to book
                {totals.waitingDocs > 0 && <Badge variant="warning" className="ml-2">action</Badge>}
              </>
            ),
          },
          { label: 'Not an Expense', value: formatMoney(totals.notExpenseNet, 'EUR'), note: 'Credit notes, delivery notes, receipts' },
        ] : []}
      />

      <FinanceSheet
        note={(
          <>
            Until a document is booked it is in no report, no P&amp;L and no VAT return. Your own
            entries are the exception — they count from the document, because they can never
            become a bill.
          </>
        )}
        actions={(
          <>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger aria-label="Year" className="h-9 w-28"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Array.from({ length: YEARS }, (_, i) => thisYear - i).map((y) => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" aria-label="Reload" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      >
        {error ? (
          <p className="flex items-start gap-2 text-sm text-primary">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            The breakdown could not be read — {error}. That is not a statement that nothing arrived.
          </p>
        ) : rows && rows.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            No document was filed against your ΑΦΜ in {year}.
          </p>
        ) : null}
      </FinanceSheet>

      {!error && segments.length > 0 && (
        <div className="grid grid-cols-1 gap-x-14 gap-y-7 lg:grid-cols-2">
          <HubSection icon={Inbox} title="By Where It Came From">
            <HubFigures
              figures={[
                ...origins.map((o) => ({ label: o.label, value: formatMoney(o.net, 'EUR'), note: documents(o.docs) })),
                {
                  label: 'All Expenses',
                  value: formatMoney(origins.reduce((s, o) => s + o.net, 0), 'EUR'),
                  note: documents(origins.reduce((s, o) => s + o.docs, 0)),
                },
              ]}
            />
          </HubSection>
          <HubSection icon={Percent} title="By VAT Treatment">
            <HubFigures figures={treatments.map((t) => ({ label: t.label, value: formatMoney(t.net, 'EUR'), note: documents(t.docs) }))} />
          </HubSection>
        </div>
      )}

      {!error && segments.length > 0 && (
        <HubSection icon={Layers} title="Every Segment">
          <p className="mb-3 text-sm text-muted-foreground">
            One row per kind, VAT treatment and origin. <strong>In books</strong> is what reached
            the P&amp;L; <strong>waiting</strong> is what has not.
          </p>
            <div className="table-scroll">
              <table className="w-full text-sm">
                <thead className="bg-surface-sunken">
                  <tr className="text-left text-xs font-semibold text-muted-foreground">
                    <th className="px-3 py-2">Kind</th>
                    <th className="px-3 py-2">VAT</th>
                    <th className="px-3 py-2">From</th>
                    <th className="px-3 py-2 text-right">Net</th>
                    <th className="px-3 py-2 text-right">VAT amount</th>
                    <th className="px-3 py-2 text-right">Docs</th>
                    <th className="px-3 py-2 text-right">In Books</th>
                    <th className="px-3 py-2 text-right">Waiting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {segments.map((r) => {
                    const kind = expenseKindCopy(r.expense_kind);
                    const vat = vatTreatmentCopy(r.vat_treatment);
                    return (
                      <tr key={`${r.expense_kind}-${r.vat_treatment}-${r.origin}`}>
                        <td className="px-3 py-2">
                          <span className="block font-medium">{kind.label}</span>
                          <span className="block text-xs text-muted-foreground">{kind.detail}</span>
                        </td>
                        <td className="px-3 py-2" title={vat.detail}>{vat.label}</td>
                        <td className="px-3 py-2 text-muted-foreground">{originLabel(r.origin)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.net, 'EUR')}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {r.vat === 0 ? '—' : formatMoney(r.vat, 'EUR')}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.docs}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {!r.in_pnl ? '—' : r.expense_kind === 'entity' ? r.docs : r.booked_docs}
                        </td>
                        <td className={`px-3 py-2 text-right tabular-nums ${r.waiting_docs > 0 && r.in_pnl ? 'text-primary' : ''}`}>
                          {!r.in_pnl || r.expense_kind === 'entity' ? '—' : r.waiting_docs}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
        </HubSection>
      )}
    </div>
  );
};
