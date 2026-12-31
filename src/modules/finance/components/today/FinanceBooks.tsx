import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownCircle, ArrowRight, ArrowUpCircle, Banknote, Bell, Check, Clock, CreditCard, ExternalLink, FileText, Files, Landmark, Scale, Send,
} from 'lucide-react';

import { HubEmptyState, HubIconTile, HubListRow, HubSection, HubSegmented, HubSplitBar } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { summarizeAging } from '@/modules/finance/services/agingLedger';
import { financeService, formatMoney, type AgingRow, type MyDataReconRow } from '@/modules/finance/services/financeService';
import type { PlannedPayment } from '@/modules/finance/services/finance/types/planning';
import type { TaxObligations } from '@/modules/finance/services/taxObligationsService';
import { formatDate, localISODateOffset, todayLocalISO } from '@/utils/datetime';
import { docOf, hrefOf, lateText, openRows, whole, whoOf, type OpenRow, type Side } from './openRows';
import { dayLabel } from './weeks';
import { useReadFailed } from '@/integrations/supabase/readFailures';

const Waiting: React.FC<{ rows: OpenRow[]; planned: PlannedPayment[]; quotes: number; canWrite: boolean; onPay: (id: string) => void; onQuotes: () => void }> = ({ rows, planned, quotes, canWrite, onPay, onQuotes }) => {
  const readFailed = useReadFailed();
  const soon = localISODateOffset(7);
  const list = React.useMemo(
    () => rows
      .filter((o) => o.late || (o.side === 'out' && !!o.due && o.due <= soon))
      .sort((a, b) => (b.r.days_overdue || 0) - (a.r.days_overdue || 0)),
    [rows, soon],
  );
  const due = planned.filter((p) => p.direction === 'out' && !p.supplier_bill_id && p.scheduled_for <= soon);
  const latePlanned = due.filter((p) => p.scheduled_for < todayLocalISO()).length;
  const [first, setFirst] = React.useState<string | null>(null);
  const id = (o: OpenRow) => `${o.side}-${o.r.entry_kind}-${o.r.id}`;
  const at = Math.max(list.findIndex((o) => id(o) === first), 0);
  const current = list[at];
  const next = [...list.slice(at + 1), ...list.slice(0, at)].slice(0, 2);
  const when = (o: OpenRow) => (o.r.days_overdue > 0 ? lateText(o.r.days_overdue) : `Due ${o.due ? dayLabel(o.due) : '—'}`);
  const say = (o: OpenRow) => `${o.side === 'in' ? 'Remind' : 'Pay'} ${whoOf(o)}`;
  const payable = !!current && canWrite && current.side === 'out' && current.r.entry_kind !== 'order';

  return (
    <HubSection icon={Clock} title={current || quotes > 0 || due.length > 0 ? 'Waiting for you' : readFailed ? 'This did not load' : 'Nothing is waiting for you'}>
      <div className="space-y-2">
        {current && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-[1.625rem]">
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="flex items-center gap-2.5"><HubIconTile icon={current.side === 'in' ? Bell : Banknote} tone="attention" />{current.side === 'in' ? 'Customer' : 'Supplier'}</span>
              <span className="flex items-center gap-1.5"><Clock aria-hidden="true" className="h-4 w-4" />{when(current)}</span>
            </div>
            <p className="mt-4 text-2xl font-medium leading-[1.2] tracking-tight">{say(current)}{current.side === 'in' ? ' about' : ''} {whole(current.r.amount_due, current.r.currency)}</p>
            <ul className="mt-4 space-y-2 text-base">
              {[docOf(current), current.r.amount_paid > 0 ? `${whole(current.r.amount_paid, current.r.currency)} of ${whole(current.r.total, current.r.currency)} already paid` : 'Nothing paid yet'].map((f) => (
                <li key={f} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[2px] bg-[hsl(var(--accent-soft))] text-primary"><Check className="h-3 w-3" /></span>{f}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              {payable
                ? <Button onClick={() => onPay(current.r.id)}><CreditCard className="h-4 w-4" />Record Payment</Button>
                : <Button asChild><Link to={hrefOf(current)}><ExternalLink className="h-4 w-4" />{current.side === 'out' && current.r.entry_kind !== 'order' ? 'Open Payables' : current.r.entry_kind === 'order' ? 'Open Order' : current.r.entry_kind === 'opening_balance' ? 'Open Ledger' : 'Open Invoice'}</Link></Button>}
              {next[0] && <Button variant="outline" onClick={() => setFirst(id(next[0]))}><Clock className="h-4 w-4" />Show the Next One</Button>}
            </div>
          </div>
        )}
        {next.map((o) => (
          <button key={id(o)} type="button" onClick={() => setFirst(id(o))} className="flex min-h-[3.25rem] w-full items-center gap-3.5 rounded-2xl bg-card py-2 pl-2.5 pr-4 text-left text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <HubIconTile icon={o.side === 'in' ? Bell : Banknote} />
            <span className="min-w-0 flex-1 truncate">{say(o)}, {whole(o.r.amount_due, o.r.currency)}</span>
            <span className="shrink-0 text-muted-foreground">{when(o)}</span>
          </button>
        ))}
        {due.length > 0 && (
          <Link to={financeTabUrl(FINANCE_TAB.planning)} className="flex min-h-[3.25rem] w-full items-center gap-3.5 rounded-2xl bg-card py-2 pl-2.5 pr-4 text-left text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <HubIconTile icon={Banknote} tone={latePlanned > 0 ? 'attention' : undefined} />
            <span className="min-w-0 flex-1 truncate">
              {due.length === 1 ? `${due[0].title}, ${whole(Number(due[0].amount), due[0].currency)}` : `${due.length} planned payments to make`}
            </span>
            <span className="shrink-0 text-muted-foreground">{latePlanned > 0 ? `${latePlanned} late` : 'This week'}</span>
          </Link>
        )}
        {quotes > 0 && (
          <button type="button" onClick={onQuotes} className="flex min-h-[3.25rem] w-full items-center gap-3.5 rounded-2xl bg-card py-2 pl-2.5 pr-4 text-left text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <HubIconTile icon={FileText} />
            <span className="min-w-0 flex-1 truncate">{quotes} {quotes === 1 ? 'quote needs' : 'quotes need'} a follow-up</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
          </button>
        )}
        {!current && quotes === 0 && due.length === 0 && <p className="text-sm text-muted-foreground"><NoneYet>No late invoice, and no bill due in the next seven days.</NoneYet></p>}
      </div>
    </HubSection>
  );
};

const Owed: React.FC<{ side: Side; rows: OpenRow[]; source: AgingRow[]; incomplete?: boolean }> = ({ side, rows, source, incomplete }) => {
  const s = summarizeAging(source);
  const month = localISODateOffset(30);
  const add = (test: (o: OpenRow) => boolean) => rows.filter((o) => o.side === side && test(o)).reduce((n, o) => n + Number(o.r.amount_due), 0);
  const soon = add((o) => !o.late && !!o.due && o.due <= month);
  const later = add((o) => !o.late && (!o.due || o.due > month));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex items-center gap-2.5 text-base"><HubIconTile icon={side === 'in' ? ArrowDownCircle : ArrowUpCircle} />{side === 'in' ? 'Customers owe you' : 'You owe suppliers'}</span>
        <span className="text-[1.75rem] font-medium leading-none tracking-tight tabular-nums">{whole(s.outstanding, s.currency)}</span>
      </div>
      <HubSplitBar parts={[
        { label: 'late', value: s.overdueTotal, display: whole(s.overdueTotal, s.currency), tone: 'accent' },
        { label: 'in 30 days', value: soon, display: whole(soon, s.currency), tone: 'strong' },
        { label: 'later', value: later, display: whole(later, s.currency), tone: 'soft' },
      ]} />
      {s.mixed && <p className="text-sm text-muted-foreground">More than one currency, added without converting.</p>}
      {rows.some((o) => o.side === side && !o.due) && <p className="text-sm text-muted-foreground">Later includes documents with no due date.</p>}
      {incomplete && <p className="text-sm text-primary">Orders without a bill could not be loaded, so the real figure is higher.</p>}
    </div>
  );
};

const TaxAndMydata: React.FC<{ workspaceId: string; tax: TaxObligations | null; taxFailed: boolean }> = ({ workspaceId, tax, taxFailed }) => {
  const [docs, setDocs] = React.useState<MyDataReconRow[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    setFailed(false);
    financeService.getMyDataReconciliation(workspaceId, localISODateOffset(-90), todayLocalISO())
      .then((d) => { if (live) setDocs(d); })
      .catch(() => { if (live) { setDocs(null); setFailed(true); } });
    return () => { live = false; };
  }, [workspaceId]);
  const next = tax?.summary.next ?? null;
  const accepted = docs?.filter((d) => d.bucket === 'accepted').length ?? 0;
  const refused = docs?.filter((d) => d.bucket === 'rejected' || d.bucket === 'failed').length ?? 0;
  const waiting = (docs?.length ?? 0) - accepted - refused;
  return (
    <HubSection icon={Landmark} title="Tax and myDATA">
      <Link to={`${financeTabUrl(FINANCE_TAB.planning)}&pane=taxes`} className="panel-interactive block rounded-xs border border-hairline bg-card bg-[repeating-linear-gradient(135deg,hsl(var(--track)/0.4)_0_1px,transparent_1px_9px)] px-[1.375rem] py-5">
        <span className="flex items-center gap-2 text-sm"><Scale aria-hidden="true" className="h-4 w-4" />{next ? next.title : 'Next tax payment'}</span>
        <span className="mt-1 block text-[2.125rem] font-medium leading-tight tracking-tight tabular-nums">
          {taxFailed ? 'Unknown' : !tax ? '…' : next ? formatMoney(next.amount, next.currency) : 'Nothing due'}
        </span>
        <span className="mt-1.5 block text-base">
          {taxFailed ? 'The tax payments could not be read.'
            : next ? `${next.status === 'overdue' ? 'Late since' : 'To pay by'} ${formatDate(next.due_on)}.`
              : tax && tax.summary.not_recorded_count > 0 ? `${tax.summary.not_recorded_count} VAT ${tax.summary.not_recorded_count === 1 ? 'return' : 'returns'} not recorded.` : 'Every recorded payment is settled.'}
        </span>
      </Link>
      <HubListRow
        icon={Files}
        attention={refused > 0}
        className="border-b-0 pt-4"
        title={failed ? 'myDATA could not be read' : !docs ? 'Checking myDATA…' : docs.length === 0 ? 'No documents in the last 90 days' : `${accepted} of ${docs.length} accepted`}
        detail={!docs || docs.length === 0 ? undefined : refused > 0 ? `${refused} refused, last 90 days` : waiting > 0 ? `${waiting} not sent or waiting, last 90 days` : 'Last 90 days'}
        end={<Button asChild variant="outline" size="sm"><Link to={financeTabUrl(FINANCE_TAB.transmissions)}><Send className="h-4 w-4" />Open</Link></Button>}
      />
    </HubSection>
  );
};

const PER_PAGE = 8;
type Filter = 'all' | Side;

const OpenDocuments: React.FC<{ rows: OpenRow[]; ar: AgingRow[]; ap: AgingRow[] }> = ({ rows, ar, ap }) => {
  const [filter, setFilter] = React.useState<Filter>('all');
  const [page, setPage] = React.useState(1);
  const list = filter === 'all' ? rows : rows.filter((o) => o.side === filter);
  const at = clampPage(page, list.length, PER_PAGE);
  const today = todayLocalISO();
  const totals = ([['in', 'Customers owe you', summarizeAging(ar)], ['out', 'You owe suppliers', summarizeAging(ap)]] as const).filter(([side]) => filter === 'all' || filter === side);
  return (
    <HubSection
      icon={Files}
      title="Open documents"
      actions={
        <HubSegmented<Filter>
          aria-label="Which open documents"
          value={filter}
          onChange={(v) => { setFilter(v); setPage(1); }}
          options={[{ value: 'all', label: 'All' }, { value: 'in', label: 'Receivables' }, { value: 'out', label: 'Payables' }]}
        />
      }
    >
      <div className="overflow-hidden rounded-[1.25rem] border border-hairline bg-card">
        {list.length === 0 ? (
          <HubEmptyState icon={Check} title="Nothing is open" description="Invoices, bills and orders that still have money to settle show here on their own." />
        ) : (
          <>
            <div className="table-scroll">
              <table className="w-full min-w-[680px] text-base">
                <thead>
                  <tr>
                    <th className="px-4 py-3 text-left">Who</th>
                    <th className="px-4 py-3 text-left">Document</th>
                    <th className="px-4 py-3 text-left">Due</th>
                    <th className="px-4 py-3 text-left">Where It Stands</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {paginate(list, at, PER_PAGE).map((o) => {
                    const Icon = o.side === 'in' ? ArrowDownCircle : ArrowUpCircle;
                    return (
                      <tr key={`${o.side}-${o.r.entry_kind}-${o.r.id}`} className="border-t border-hairline hover:bg-surface-hover">
                        <td className="px-4 py-3 font-medium"><span className="flex items-center gap-2.5"><Icon aria-label={o.side === 'in' ? 'Coming in' : 'Going out'} className="h-[18px] w-[18px] shrink-0 text-muted-foreground" /><span className="truncate">{whoOf(o)}</span></span></td>
                        <td className="whitespace-nowrap px-4 py-3"><Link to={hrefOf(o)} className="text-muted-foreground hover:text-primary hover:underline">{docOf(o)}</Link></td>
                        <td className="whitespace-nowrap px-4 py-3">{formatDate(o.due)}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge variant={o.late || o.due === today ? 'warning' : 'neutral'}>
                            {o.r.days_overdue > 0 ? lateText(o.r.days_overdue) : o.due === today ? 'Due today' : o.r.entry_kind === 'order' ? 'Not invoiced yet' : o.r.amount_paid > 0 ? 'Part paid' : 'On time'}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{o.side === 'in' ? '+' : '−'}{formatMoney(o.r.amount_due, o.r.currency)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {totals.map(([side, label, s]) => (
                    <tr key={side} className="border-t border-hairline bg-[hsl(var(--table-head))]">
                      <td colSpan={4} className="px-4 py-3 font-medium">{label}{s.mixed ? ', more than one currency added without converting' : ''}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-[1.0625rem] font-semibold tabular-nums">{side === 'in' ? '+' : '−'}{formatMoney(s.outstanding, s.currency)}</td>
                    </tr>
                  ))}
                </tfoot>
              </table>
            </div>
            <TablePagination page={at} pageSize={PER_PAGE} total={list.length} onPageChange={setPage} label="open documents" />
          </>
        )}
      </div>
    </HubSection>
  );
};

/** Under the chart: what needs a decision, who owes whom, tax, and every open document. */
export const FinanceBooks: React.FC<{
  workspaceId: string;
  ar: AgingRow[];
  ap: AgingRow[];
  apIncomplete: boolean;
  tax: TaxObligations | null;
  taxFailed: boolean;
  planned: PlannedPayment[];
  quotesToChase: number;
  canWrite: boolean;
  onPayBill: (billId: string) => void;
  onTab: (tab: string) => void;
}> = ({ workspaceId, ar, ap, apIncomplete, tax, taxFailed, planned, quotesToChase, canWrite, onPayBill, onTab }) => {
  const rows = React.useMemo(() => openRows(ar, ap), [ar, ap]);
  return (
    <div className="space-y-10">
      <div className="columns-ruled lg:grid-cols-2 xl:grid-cols-3">
        <Waiting rows={rows} planned={planned} quotes={quotesToChase} canWrite={canWrite} onPay={onPayBill} onQuotes={() => onTab(FINANCE_TAB.followUps)} />
        <HubSection icon={Scale} title="Who owes whom">
          <div className="space-y-[1.875rem]">
            <Owed side="in" rows={rows} source={ar} />
            <Owed side="out" rows={rows} source={ap} incomplete={apIncomplete} />
          </div>
        </HubSection>
        <TaxAndMydata workspaceId={workspaceId} tax={tax} taxFailed={taxFailed} />
      </div>
      <OpenDocuments rows={rows} ar={ar} ap={ap} />
    </div>
  );
};
