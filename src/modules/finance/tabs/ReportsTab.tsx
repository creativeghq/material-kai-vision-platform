import React, { useId, useEffect, useMemo, useState } from 'react';
import { Loader2, Download, AlertTriangle, BarChart3 } from 'lucide-react';
import { HubTabNav } from '@/components/core/hub';
import { useUrlTab } from '@/hooks/useUrlTab';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { financeService, formatMoney, formatPct } from '@/modules/finance/services/financeService';
import { AccountingExportCard } from '@/modules/finance/components/AccountingExportCard';
import { IntrastatObligationCard } from '@/modules/finance/components/IntrastatObligationCard';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { formatDate, toLocalISODate, todayLocalISO } from '@/utils/datetime';
import { sortVatReturnLines, vatReturnLineLabel, type VatRateRow } from '@/modules/finance/vatReturn';
type ReportKind =
  | 'cashflow_per_day' | 'pnl_per_category' | 'profit_taken' | 'owner_payments' | 'cash_out_per_category'
  | 'sales_per_day' | 'sales_per_customer' | 'sales_per_product' | 'sales_per_category'
  | 'sales_per_factory' | 'sales_per_designer'
  | 'purchases_per_product' | 'receipts_per_product'
  | 'spend_per_supplier' | 'payments_out_per_counterparty' | 'payments_in_per_counterparty'
  | 'top_customer_outstanding' | 'top_supplier_outstanding'
  | 'vat_return' | 'vat_by_code' | 'mydata_reconciliation' | 'myf'
  | 'intrastat_dispatch' | 'intrastat_arrival'
  | 'lost_revenue' | 'lost_revenue_by_reason'
  | 'open_tasks';

type Period = 'this_month' | 'last_month' | 'last_quarter' | 'ytd' | 'last_year' | 'custom';
type SortDir = 'desc' | 'asc';

type ReportGroup = 'overview' | 'sales' | 'pipeline' | 'purchases' | 'payments' | 'outstanding' | 'vat' | 'customs' | 'tasks';

const REPORTS: { value: ReportKind; label: string; group: ReportGroup; period: 'range' | 'snapshot' }[] = [
  // Overview (Oxygen Ταμείο)
  { value: 'cashflow_per_day', label: 'Daily Cash Flow',   group: 'overview', period: 'range' },
  { value: 'pnl_per_category', label: 'P&L by category',   group: 'overview', period: 'range' },
  { value: 'profit_taken',     label: 'Profit Taken',      group: 'overview', period: 'range' },
  { value: 'owner_payments',   label: 'Paid to Owners (Per Partner)', group: 'overview', period: 'range' },
  // Sales
  { value: 'sales_per_day',       label: 'Sales per Day',           group: 'sales',       period: 'range' },
  { value: 'sales_per_customer',  label: 'Sales per Customer',      group: 'sales',       period: 'range' },
  { value: 'sales_per_factory',   label: 'Sales per Brand',         group: 'sales',       period: 'range' },
  { value: 'sales_per_product',   label: 'Sales per Product',       group: 'sales',       period: 'range' },
  { value: 'sales_per_category',  label: 'Sales per Category',      group: 'sales',       period: 'range' },
  { value: 'sales_per_designer',  label: 'Sales per Designer',      group: 'sales',       period: 'range' },
  // Pipeline — quotes and deals that did not become sales
  { value: 'lost_revenue',           label: 'Lost Revenue',           group: 'pipeline', period: 'range' },
  { value: 'lost_revenue_by_reason', label: 'Lost Revenue by Reason', group: 'pipeline', period: 'range' },
  // Purchases
  { value: 'purchases_per_product', label: 'Purchases per Product', group: 'purchases',   period: 'range' },
  { value: 'receipts_per_product',  label: 'Receipts per Product',  group: 'purchases',   period: 'range' },
  { value: 'spend_per_supplier',    label: 'Spend per Supplier',    group: 'purchases',   period: 'range' },
  // Payments / cash
  { value: 'payments_out_per_counterparty', label: 'Money Sent (Per Supplier)',  group: 'payments', period: 'range' },
  { value: 'cash_out_per_category',        label: 'Money Out (By Category)',    group: 'payments', period: 'range' },
  { value: 'payments_in_per_counterparty',  label: 'Money Received (Per Customer)', group: 'payments', period: 'range' },
  // VAT / tax
  { value: 'vat_return', label: 'VAT analysis (by rate)', group: 'vat', period: 'range' },
  { value: 'vat_by_code', label: 'VAT analysis (by myDATA code)', group: 'vat', period: 'range' },
  { value: 'mydata_reconciliation', label: 'myDATA reconciliation', group: 'vat', period: 'range' },
  { value: 'myf', label: 'MYF summary (per counterparty)', group: 'vat', period: 'range' },
  // Statutory statistical return for intra-EU goods movements. Rows come out one per
  // commodity code / partner / origin, so the generic table and its CSV export carry them.
  { value: 'intrastat_dispatch', label: 'Intrastat — Dispatches (Sales)',   group: 'customs', period: 'range' },
  { value: 'intrastat_arrival',  label: 'Intrastat — Arrivals (Purchases)', group: 'customs', period: 'range' },
  // Outstanding snapshots (no period)
  { value: 'top_customer_outstanding', label: 'Top Outstanding Customers', group: 'outstanding', period: 'snapshot' },
  { value: 'top_supplier_outstanding', label: 'Top Outstanding Suppliers', group: 'outstanding', period: 'snapshot' },
  // Tasks
  { value: 'open_tasks', label: 'Open tasks / Follow-ups', group: 'tasks', period: 'snapshot' },
];

const GROUP_LABELS: Record<ReportGroup, string> = {
  overview: 'Overview (cash & P&L)',
  sales: 'Sales',
  pipeline: 'Pipeline (Lost Quotes & Deals)',
  purchases: 'Purchases',
  payments: 'Payments (cash movements)',
  vat: 'VAT / myDATA',
  customs: 'Customs (Intrastat)',
  outstanding: 'Outstanding (snapshot)',
  tasks: 'Tasks',
};

function rangeForPeriod(p: Period): { from: string; to: string } {
  const today = new Date();
  const fmt = (d: Date) => toLocalISODate(d);
  if (p === 'this_month') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from: fmt(start), to: fmt(today) };
  }
  if (p === 'last_month') {
    const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const end = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: fmt(start), to: fmt(end) };
  }
  if (p === 'last_quarter') {
    const start = new Date(today); start.setMonth(start.getMonth() - 3);
    return { from: fmt(start), to: fmt(today) };
  }
  if (p === 'ytd') {
    const start = new Date(today.getFullYear(), 0, 1);
    return { from: fmt(start), to: fmt(today) };
  }
  if (p === 'last_year') {
    const start = new Date(today.getFullYear() - 1, 0, 1);
    const end = new Date(today.getFullYear() - 1, 11, 31);
    return { from: fmt(start), to: fmt(end) };
  }
  return { from: fmt(today), to: fmt(today) };
}

interface Props { workspaceId: string }

const REPORT_VIEWS = ['reports', 'export'] as const;

export const ReportsTab: React.FC<Props> = ({ workspaceId }) => {
  const uid = useId();
  const [view, setView] = useUrlTab(REPORT_VIEWS, 'reports', 'view');
  const { toast } = useToast();
  const [report, setReport] = useState<ReportKind>('cashflow_per_day');
  const [period, setPeriod] = useState<Period>('this_month');
  const [customFrom, setCustomFrom] = useState<string>(() => rangeForPeriod('this_month').from);
  const [customTo, setCustomTo] = useState<string>(() => rangeForPeriod('this_month').to);
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [intrastatWarning, setIntrastatWarning] = useState<string | null>(null);

  const range = period === 'custom' ? { from: customFrom, to: customTo } : rangeForPeriod(period);
  const isSnapshot = REPORTS.find((r) => r.value === report)?.period === 'snapshot';

  useEffect(() => { void runReport(); }, [report, period, customFrom, customTo, workspaceId]);

  /**
   * Claimed against actually drawn, for the Profit taken report only.
   *
   * The report itself lists what was CLAIMED. On its own that reads as money taken out of the
   * business, and it is not: allocating moves nothing, the cash leaves only on a money-out payment
   * in an owner-distribution category. The two figures belong next to each other or the report
   * answers a question nobody asked.
   */
  const [drawdown, setDrawdown] = useState<Awaited<ReturnType<typeof financeService.getProfitDrawdown>> | null>(null);

  // Every report carries the currency its money is in, so there is no cross-currency total left to
  // warn about: the rows format themselves and `computeTotals` splits per currency.

  const runReport = async () => {
    try {
      setLoading(true);
      let data: any[] = [];
      switch (report) {
        case 'cashflow_per_day':
          data = await financeService.reportCashflowPerDay(workspaceId, range.from, range.to); break;
        case 'pnl_per_category':
          data = await financeService.reportPnlPerCategory(workspaceId, range.from, range.to); break;
        case 'cash_out_per_category':
          data = await financeService.reportCashOutPerCategory(workspaceId, range.from, range.to); break;
        case 'owner_payments':
          data = await financeService.reportOwnerPayments(workspaceId, range.from, range.to); break;
        case 'profit_taken':
          data = await financeService.reportProfitTaken(workspaceId, range.from, range.to);
          // A failed read leaves it null, which renders no drawdown line at all — never a
          // confident "nothing drawn", which is the answer that would let somebody double-draw.
          setDrawdown(await financeService.getProfitDrawdown(workspaceId, range.from, range.to).catch(() => null));
          break;
        case 'sales_per_day':
          data = await financeService.reportSalesPerDay(workspaceId, range.from, range.to); break;
        case 'sales_per_customer':
          data = await financeService.reportSalesPerCustomer(workspaceId, range.from, range.to); break;
        case 'sales_per_product':
          data = await financeService.reportSalesPerProduct(workspaceId, range.from, range.to); break;
        case 'sales_per_category':
          data = await financeService.reportSalesPerCategory(workspaceId, range.from, range.to); break;
        case 'sales_per_factory':
          data = await financeService.reportSalesPerFactory(workspaceId, range.from, range.to); break;
        case 'sales_per_designer':
          data = await financeService.reportSalesPerDesigner(workspaceId, range.from, range.to); break;
        case 'purchases_per_product':
          data = await financeService.reportPurchasesPerProduct(workspaceId, range.from, range.to); break;
        case 'receipts_per_product':
          data = await financeService.reportReceiptsPerProduct(workspaceId, range.from, range.to); break;
        case 'spend_per_supplier':
          data = await financeService.reportSpendPerSupplier(workspaceId, range.from, range.to); break;
        case 'payments_out_per_counterparty':
          data = await financeService.reportPaymentsOutPerCounterparty(workspaceId, range.from, range.to); break;
        case 'lost_revenue':
          data = await financeService.reportLostRevenue(workspaceId, range.from, range.to); break;
        case 'lost_revenue_by_reason':
          data = await financeService.reportLostRevenueByReason(workspaceId, range.from, range.to); break;
        case 'payments_in_per_counterparty':
          data = await financeService.reportPaymentsInPerCounterparty(workspaceId, range.from, range.to); break;
        case 'top_customer_outstanding':
          data = await financeService.reportTopCustomerOutstanding(workspaceId); break;
        case 'top_supplier_outstanding':
          data = await financeService.reportTopSupplierOutstanding(workspaceId); break;
        case 'vat_return':
          data = await financeService.getVatReport(workspaceId, range.from, range.to); break;
        case 'vat_by_code':
          data = await financeService.getVatByCode(workspaceId, range.from, range.to); break;
        case 'mydata_reconciliation':
          data = await financeService.getMyDataReconciliation(workspaceId, range.from, range.to); break;
        case 'myf':
          data = await financeService.reportMyf(workspaceId, range.from, range.to); break;
        case 'open_tasks':
          data = await financeService.reportOpenTasks(workspaceId); break;
        case 'intrastat_dispatch':
        case 'intrastat_arrival': {
          const res = await financeService.reportIntrastat(
            workspaceId, range.from, range.to,
            report === 'intrastat_dispatch' ? 'dispatch' : 'arrival',
          );
          data = res.rows;
          // Never let a short return look complete: an in-scope line with no commodity code or
          // no weight is one the declaration would silently omit.
          setIntrastatWarning(
            res.unclassified > 0 || res.unweighed > 0
              ? `${res.unclassified} line(s) in scope have no commodity code`
                + (res.unclassifiedValue > 0 ? ` (${formatMoney(res.unclassifiedValue)})` : '')
                + ` and ${res.unweighed} have no weight — they are NOT in this return.`
              : null,
          );
          break;
        }
      }
      setRows(data);
      if (!report.startsWith('intrastat')) setIntrastatWarning(null);
    } catch (err: any) {
      toast({ title: 'Report failed', description: err?.message, variant: 'destructive' });
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const sorted = useMemo(() => {
    const cmp = (a: any, b: any) => {
      const key = primarySortKey(report);
      const av = Number(a?.[key] ?? 0);
      const bv = Number(b?.[key] ?? 0);
      return sortDir === 'asc' ? av - bv : bv - av;
    };
    return [...rows].sort(cmp);
  }, [rows, report, sortDir]);

  const totals = useMemo(() => computeTotals(report, rows), [report, rows]);

  /**
   * "Profit taken" lists what was CLAIMED, which on its own reads as money that has left the
   * business. It has not: allocating margin moves nothing, and the cash goes only when a money-out
   * payment is recorded in an owner-distribution category. These two lines are the difference,
   * and they belong beside the total rather than on a screen of their own.
   */
  const totalsShown = useMemo(() => {
    if (report !== 'profit_taken' || !drawdown) return totals;
    if (drawdown.mixed_currency) {
      // Claims and withdrawals in different currencies do not subtract. Saying so beats a number.
      return [...totals, { label: 'Drawn from the Bank', value: 'mixed currencies — see payments' }];
    }
    return [
      ...totals,
      { label: 'Drawn from the Bank', value: formatMoney(drawdown.drawn, drawdown.currency) },
      drawdown.over_drawn > 0.005
        ? { label: 'Drawn Ahead of Claims', value: formatMoney(drawdown.over_drawn, drawdown.currency) }
        : { label: 'Claimed, still in the bank', value: formatMoney(drawdown.undrawn, drawdown.currency) },
    ];
  }, [report, totals, drawdown]);

  // Only the two DOCUMENT-level reports page (myDATA reconciliation lists one row per document,
  // open tasks one row per task). The rest are aggregate summaries — one row per day/customer/
  // product — and are meant to be read whole, so they stay unpaginated.
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [report, period, customFrom, customTo, sortDir]);
  useEffect(() => { setPage((p) => clampPage(p, sorted.length)); }, [sorted.length]);

  return (
    <div className="space-y-4">
      <HubTabNav
        aria-label="Report views"
        activeId={view}
        onSelect={setView}
        items={[
          { id: 'reports', label: 'Reports', icon: BarChart3 },
          { id: 'export', label: 'Accounting Export', icon: Download },
        ]}
      />
      {view === 'export' ? <AccountingExportCard workspaceId={workspaceId} /> : (<>

      {/* Filter bar */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-report`} className="text-xs">Report</Label>
            <Select value={report} onValueChange={(v) => setReport(v as ReportKind)}>
              <SelectTrigger id={`${uid}-report`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(['overview', 'sales', 'pipeline', 'purchases', 'payments', 'vat', 'customs', 'outstanding', 'tasks'] as ReportGroup[]).map((g) => {
                  const inGroup = REPORTS.filter((r) => r.group === g);
                  if (inGroup.length === 0) return null;
                  return (
                    <React.Fragment key={g}>
                      <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground">{GROUP_LABELS[g]}</div>
                      {inGroup.map((r) => (
                        <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                      ))}
                    </React.Fragment>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          {!isSnapshot && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-period`} className="text-xs">Period</Label>
              <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
                <SelectTrigger id={`${uid}-period`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="this_month">This month</SelectItem>
                  <SelectItem value="last_month">Last Month</SelectItem>
                  <SelectItem value="last_quarter">Last 3 Months</SelectItem>
                  <SelectItem value="ytd">Year to Date</SelectItem>
                  <SelectItem value="last_year">Last Year</SelectItem>
                  <SelectItem value="custom">Custom Range</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {period === 'custom' && (
            <>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-custom-from`} className="text-xs">From</Label>
                <Input id={`${uid}-custom-from`} type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-custom-to`} className="text-xs">To</Label>
                <Input id={`${uid}-custom-to`} type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
              </div>
            </>
          )}
          {period !== 'custom' && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-sort-dir`} className="text-xs">Sort</Label>
              <Select value={sortDir} onValueChange={(v) => setSortDir(v as SortDir)}>
                <SelectTrigger id={`${uid}-sort-dir`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">Descending</SelectItem>
                  <SelectItem value="asc">Ascending</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {period !== 'custom' && (
            <div className="flex items-end">
              <Button size="sm" variant="outline" onClick={runReport}>Refresh</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* #451 -- above the lines, because it changes what they mean: the same empty table reads as
          "nothing to declare" or as "nobody ever checked", and those are different facts. */}
      {report.startsWith('intrastat') && (
        <IntrastatObligationCard
          workspaceId={workspaceId}
          flow={report === 'intrastat_dispatch' ? 'dispatch' : 'arrival'}
          year={new Date(range.to || todayLocalISO()).getFullYear()}
        />
      )}

      {/* Result */}
      <Card>
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-2">
          <span className="text-sm font-medium">{REPORTS.find((r) => r.value === report)?.label}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={sorted.length === 0}
            onClick={() => downloadReportCsv(report, sorted)}>
            <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
          </Button>
        </div>
        {/* What the return would silently omit. Shown above the table, not in a toast: this is a
            property of the result, and it has to still be on screen when the CSV is exported. */}
        {intrastatWarning && !loading && (
          <p className="flex items-start gap-2 border-b border-border/60 px-4 py-2 text-xs text-amber-500">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            {intrastatWarning}
          </p>
        )}
        <CardContent className="p-0">
          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : sorted.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground">No data for this report and period.</div>
          ) : (
            renderReport(report, sorted, totalsShown, page, setPage)
          )}
        </CardContent>
      </Card>

      {/* Period label */}
      <p className="text-xs text-muted-foreground">
        {isSnapshot ? 'Snapshot — current state, no period.' : `Period: ${range.from} → ${range.to}`}
      </p>
      </>)}
    </div>
  );
};

// Generic CSV export of the raw report rows (keys = columns). Works for every report.
function downloadReportCsv(report: ReportKind, rows: any[]): void {
  if (rows.length === 0) return;
  const colSet = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) colSet.add(k);
  const cols: string[] = Array.from(colSet);
  // CSV field quoter (RFC-4180 double-quote doubling). NOT an HTML escaper — do not
  // rename to `esc` (that name is the HTML escaper; see src/utils/escapeHtml.ts).
  const csvQuote = (v: any) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvQuote(r[c])).join(','))].join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${report}-${todayLocalISO()}.csv`;
  a.click(); URL.revokeObjectURL(url);
}

function primarySortKey(report: ReportKind): string {
  switch (report) {
    case 'cashflow_per_day':
      return 'period';
    case 'pnl_per_category':
      return 'net';
    case 'profit_taken':
      return 'amount';
    case 'cash_out_per_category':
    case 'owner_payments':
      return 'total_paid';
    case 'sales_per_day':
    case 'sales_per_customer':
    case 'sales_per_product':
    case 'sales_per_category':
    case 'sales_per_factory':
    case 'sales_per_designer':
      return 'revenue_net';
    case 'purchases_per_product':
    case 'receipts_per_product':
      return 'total_cost';
    case 'spend_per_supplier':
      return 'billed_total';
    case 'payments_out_per_counterparty':
      return 'total_paid';
    case 'payments_in_per_counterparty':
      return 'total_received';
    case 'lost_revenue':
    case 'lost_revenue_by_reason':
      return 'value';
    case 'top_customer_outstanding':
    case 'top_supplier_outstanding':
      return 'outstanding';
    case 'vat_return':
    case 'vat_by_code':
      return 'vat';
    case 'myf':
      return 'gross';
    case 'mydata_reconciliation':
      return 'issued_at';
    case 'open_tasks':
      return 'scheduled_for';
  }
}

/** Sum money columns PER CURRENCY. */
function groupMoney(rows: any[], keys: string[]): Array<[string, Record<string, number>]> {
  const m = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const ccy = String(r.currency || 'EUR');
    const cur = m.get(ccy) ?? Object.fromEntries(keys.map((k) => [k, 0]));
    for (const k of keys) cur[k] = (cur[k] ?? 0) + Number(r[k] || 0);
    m.set(ccy, cur);
  }
  return [...m].sort(([a], [b]) => a.localeCompare(b));
}

/** One labelled total per currency. The currency is named only when there is more than one. */
function moneyTotals(rows: any[], key: string, label: string): { label: string; value: string }[] {
  const g = groupMoney(rows, [key]);
  if (g.length === 0) return [{ label, value: formatMoney(0) }];
  return g.map(([ccy, v]) => ({ label: g.length > 1 ? label + ' (' + ccy + ')' : label, value: formatMoney(v[key], ccy) }));
}

function computeTotals(report: ReportKind, rows: any[]): { label: string; value: string }[] {
  switch (report) {
    case 'cashflow_per_day': {
      const g = groupMoney(rows, ['receipts', 'payments']);
      const many = g.length > 1;
      return g.flatMap(([ccy, v]) => [
        { label: many ? `Receipts in (${ccy})` : 'Receipts (in)', value: formatMoney(v.receipts, ccy) },
        { label: many ? `Payments out (${ccy})` : 'Payments (out)', value: formatMoney(v.payments, ccy) },
        { label: many ? `Net (${ccy})` : 'Net movement', value: formatMoney(v.receipts - v.payments, ccy) },
      ]);
    }
    case 'cash_out_per_category': {
      let payments = 0;
      for (const r of rows) payments += Number(r.payment_count || 0);
      return [
        { label: 'Payments', value: String(payments) },
        ...moneyTotals(rows, 'total_paid', 'Money Out'),
      ];
    }
    case 'owner_payments': {
      let payments = 0;
      for (const r of rows) payments += Number(r.payment_count || 0);
      return [
        { label: 'Payments', value: String(payments) },
        ...moneyTotals(rows, 'total_paid', 'Paid to Owners'),
      ];
    }
    case 'profit_taken': {
      let orders = 0;
      for (const r of rows) orders += Number(r.order_count || 0);
      return [
        { label: 'Orders Drawn From', value: String(orders) },
        ...moneyTotals(rows, 'amount', 'Profit Taken'),
      ];
    }
    case 'pnl_per_category': {
      const g = groupMoney(rows, ['income', 'expenses', 'net']);
      const many = g.length > 1;
      return g.flatMap(([ccy, v]) => [
        { label: many ? `Income (${ccy})` : 'Income', value: formatMoney(v.income, ccy) },
        { label: many ? `Expenses (${ccy})` : 'Expenses', value: formatMoney(v.expenses, ccy) },
        { label: many ? `Net (${ccy})` : 'Net', value: formatMoney(v.net, ccy) },
      ]);
    }
    case 'sales_per_day':
    case 'sales_per_customer':
    case 'sales_per_product':
    case 'sales_per_category':
    case 'sales_per_factory':
    case 'sales_per_designer': {
      const g = groupMoney(rows, ['revenue_net', 'gross_margin']);
      const many = g.length > 1;
      // Margin % is a RATIO over one currency's revenue, so it is emitted per group too - a single
      // percentage over mixed money would be arithmetic on nothing.
      return g.flatMap(([ccy, v]) => [
        { label: many ? `Revenue net (${ccy})` : 'Revenue net', value: formatMoney(v.revenue_net, ccy) },
        { label: many ? `Margin (${ccy})` : 'Margin', value: formatMoney(v.gross_margin, ccy) },
        { label: many ? `Margin % (${ccy})` : 'Margin %', value: formatPct(v.revenue_net > 0 ? (v.gross_margin / v.revenue_net) * 100 : null) },
      ]);
    }
    case 'purchases_per_product':
    case 'receipts_per_product': {
      let qty = 0;
      for (const r of rows) qty += Number(r.total_quantity || 0);
      return [
        { label: 'Total Quantity', value: qty.toFixed(2) },
        ...moneyTotals(rows, 'total_cost', 'Total cost'),
      ];
    }
    case 'spend_per_supplier': {
      const g = groupMoney(rows, ['billed_total', 'paid_total', 'outstanding']);
      const many = g.length > 1;
      return g.flatMap(([ccy, v]) => [
        { label: many ? `Billed (${ccy})` : 'Billed', value: formatMoney(v.billed_total, ccy) },
        { label: many ? `Paid (${ccy})` : 'Paid', value: formatMoney(v.paid_total, ccy) },
        { label: many ? `Outstanding (${ccy})` : 'Outstanding', value: formatMoney(v.outstanding, ccy) },
      ]);
    }
    case 'payments_out_per_counterparty': {
      return [
        { label: 'Suppliers Paid', value: String(rows.length) },
        ...moneyTotals(rows, 'total_paid', 'Total sent'),
      ];
    }
    case 'payments_in_per_counterparty': {
      return [
        { label: 'Customers Paying', value: String(rows.length) },
        ...moneyTotals(rows, 'total_received', 'Total received'),
      ];
    }
    case 'top_customer_outstanding': {
      return [
        { label: 'Customers with Open Balance', value: String(rows.length) },
        ...moneyTotals(rows, 'outstanding', 'Total AR outstanding'),
      ];
    }
    case 'top_supplier_outstanding': {
      return [
        { label: 'Suppliers with Open Balance', value: String(rows.length) },
        ...moneyTotals(rows, 'outstanding', 'Total AP outstanding'),
      ];
    }
    case 'vat_return': {
      const sum = (pred: (r: any) => boolean, key: string) => rows.filter(pred).reduce((s, r) => s + Number(r[key] || 0), 0);
      // Reverse charge sits on BOTH sides: self-assessed as output, reclaimed as input. Leaving
      // it out of either would misstate that side even though the two cancel in the payable.
      const outputVat = sum((r) => r.section === 'output' || r.section === 'output_credit'
        || r.section === 'reverse_charge_output', 'vat');
      const inputVat = sum((r) => r.section === 'input' || r.section === 'input_credit'
        || r.section === 'reverse_charge_input', 'vat');
      const reverseCharge = sum((r) => r.section === 'reverse_charge_output', 'vat');
      const payable = Math.round((outputVat - inputVat) * 100) / 100;
      return [
        { label: 'Output VAT (Sales)', value: formatMoney(outputVat) },
        { label: 'Input VAT (Purchases)', value: formatMoney(inputVat) },
        ...(reverseCharge > 0
          // Stated in its own right, not merely folded into the two above: it is the one figure
          // on this report that is declared and reclaimed in the same breath.
          ? [{ label: 'of which reverse charge (nets to zero)', value: formatMoney(reverseCharge) }]
          : []),
        { label: payable >= 0 ? 'VAT payable' : 'VAT credit', value: formatMoney(Math.abs(payable)) },
      ];
    }
    case 'vat_by_code': {
      let net = 0, vat = 0;
      for (const r of rows) { net += Number(r.net || 0); vat += Number(r.vat || 0); }
      return [
        { label: 'Net', value: formatMoney(net) },
        { label: 'VAT', value: formatMoney(vat) },
        { label: 'Code Groups', value: String(rows.length) },
      ];
    }
    case 'mydata_reconciliation': {
      const count = (b: string) => rows.filter((r) => r.bucket === b).length;
      const attention = rows.filter((r) => r.bucket !== 'accepted').length;
      return [
        { label: 'Accepted', value: String(count('accepted')) },
        { label: 'Not transmitted', value: String(count('not_transmitted')) },
        { label: 'Needs Attention', value: String(attention) },
      ];
    }
    case 'myf': {
      const sum = (dir: string, key: string) => rows.filter((r) => r.direction === dir).reduce((s, r) => s + Number(r[key] || 0), 0);
      return [
        { label: 'Sales Net', value: formatMoney(sum('sales', 'net')) },
        { label: 'Purchases Net', value: formatMoney(sum('purchases', 'net')) },
        { label: 'Counterparties', value: String(rows.length) },
      ];
    }
    case 'open_tasks':
      return [{ label: 'Open tasks', value: String(rows.length) }];
    case 'lost_revenue':
      return [{ label: 'Lost', value: String(rows.length) }, ...moneyTotals(rows, 'value', 'Lost value')];
    case 'lost_revenue_by_reason':
      return [
        { label: 'Lost', value: String(rows.reduce((s, r) => s + Number(r.lost_count || 0), 0)) },
        ...moneyTotals(rows, 'value', 'Lost value'),
      ];
  }
}

function renderReport(
  report: ReportKind,
  rows: any[],
  totals: { label: string; value: string }[],
  page: number,
  onPageChange: (p: number) => void,
): React.ReactNode {
  if (report === 'cashflow_per_day') {
    return (
      <Table headers={['Date', 'Receipts', 'Payments', 'Difference']} totals={totals} rows={rows.map((r: any) => [
        r.period, formatMoney(Number(r.receipts || 0), r.currency || 'EUR'), formatMoney(Number(r.payments || 0), r.currency || 'EUR'), formatMoney(Number(r.difference || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'cash_out_per_category') {
    return (
      <Table headers={['Category', 'Payments', 'Money Out']} totals={totals} rows={rows.map((r: any) => [
        r.is_owner_payment
          ? <span key="n">{r.category_name} <span className="text-[10px] text-muted-foreground">· paid to owners</span></span>
          : r.category_name,
        String(r.payment_count ?? 0),
        formatMoney(Number(r.total_paid || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'owner_payments') {
    return (
      <Table headers={['Partner', 'Category', 'Payments', 'Paid']} totals={totals} rows={rows.map((r: any) => [
        r.display_name,
        r.category_name,
        String(r.payment_count ?? 0),
        formatMoney(Number(r.total_paid || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'profit_taken') {
    return (
      <Table headers={['Category', 'Orders', 'Profit Taken']} totals={totals} rows={rows.map((r: any) => [
        r.category_name,
        String(r.order_count ?? 0),
        formatMoney(Number(r.amount || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'pnl_per_category') {
    return (
      <Table headers={['Category', 'Income', 'Cust. credits', 'Expenses', 'Suppl. credits', 'Net', 'VAT in', 'VAT out']} totals={totals} rows={rows.map((r: any) => [
        r.category_name,
        formatMoney(Number(r.income || 0), r.currency || 'EUR'),
        formatMoney(Number(r.customer_credits || 0), r.currency || 'EUR'),
        formatMoney(Number(r.expenses || 0), r.currency || 'EUR'),
        formatMoney(Number(r.supplier_credits || 0), r.currency || 'EUR'),
        formatMoney(Number(r.net || 0), r.currency || 'EUR'),
        formatMoney(Number(r.vat_income || 0), r.currency || 'EUR'),
        formatMoney(Number(r.vat_expense || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_day') {
    return (
      <Table headers={['Date', 'Invoices', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.period, String(r.invoice_count ?? 0), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_customer') {
    return (
      <Table headers={['Customer', 'Type', 'Invoices', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, r.party_type, String(r.invoice_count ?? 0), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_product') {
    return (
      <Table headers={['Product', 'SKU', 'Quantity', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.product_name, r.sku ?? '—', String(Number(r.total_quantity ?? 0)), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_category') {
    return (
      <Table headers={['Category', 'Lines', 'Quantity', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.category_name, String(r.line_count ?? 0), String(Number(r.total_quantity ?? 0)), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'purchases_per_product' || report === 'receipts_per_product') {
    return (
      <Table headers={['Product', 'SKU', 'Quantity', 'Cost']} totals={totals} rows={rows.map((r: any) => [
        r.product_name, r.sku ?? '—', String(Number(r.total_quantity ?? 0)), formatMoney(Number(r.total_cost || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'vat_return') {
    const body = sortVatReturnLines(rows as VatRateRow[]).map((r) => [
      vatReturnLineLabel(r.section, r.vat_rate),
      r.net == null ? '—' : formatMoney(Number(r.net)), r.vat == null ? '—' : formatMoney(Number(r.vat)), String(r.doc_count ?? 0),
    ]);
    return <Table headers={['Line', 'Net', 'VAT', 'Docs']} totals={totals} rows={body} />;
  }
  if (report === 'vat_by_code') {
    const fmtRate = (rate: any) => rate == null ? '—' : `${Number(rate)}%`;
    return (
      <Table headers={['Side', 'VAT cat', 'Rate', 'Classification type', 'Classification category', 'Net', 'VAT', 'Lines']} totals={totals} rows={rows.map((r: any) => [
        r.side === 'expense' ? 'Expense' : 'Income',
        r.vat_category == null ? '—' : String(r.vat_category), fmtRate(r.vat_rate),
        r.classification_type ?? '—', r.classification_category ?? '—',
        formatMoney(Number(r.net || 0), r.currency || 'EUR'), formatMoney(Number(r.vat || 0), r.currency || 'EUR'), String(r.line_count ?? 0),
      ])} />
    );
  }
  if (report === 'mydata_reconciliation') {
    return <MyDataReconTable rows={rows} totals={totals} page={page} onPageChange={onPageChange} />;
  }
  if (report === 'myf') {
    return (
      <Table headers={['Flow', 'Counterparty', 'VAT no.', 'Docs', 'Net', 'VAT', 'Gross']} totals={totals} rows={rows.map((r: any) => [
        r.direction === 'sales' ? 'Sales' : 'Purchases', r.counterparty_name, r.vat_number ?? '—',
        String(r.doc_count ?? 0), formatMoney(Number(r.net || 0), r.currency || 'EUR'), formatMoney(Number(r.vat || 0), r.currency || 'EUR'), formatMoney(Number(r.gross || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'open_tasks') {
    return (
      <Table
        headers={['Quote', 'Kind', 'Scheduled For', 'In', 'Note']}
        totals={totals}
        rows={paginate(rows, page).map((r: any) => [
          r.quote_label, r.kind, r.scheduled_for ? formatDate(r.scheduled_for, { withTime: true }) : '—', `${r.days_until}d`, r.body ?? '—',
        ])}
        footer={<TablePagination page={page} total={rows.length} onPageChange={onPageChange} label="tasks" />}
      />
    );
  }
  if (report === 'lost_revenue') {
    return (
      <Table
        headers={['Quote / Deal', 'Customer', 'Reason', 'Owner', 'Lost On', 'Value']}
        totals={totals}
        rows={paginate(rows, page).map((r: any) => [
          <Link key="l" className="hover:underline" to={r.source === 'quote' ? `/quotes/manage/${r.record_id}` : `/crm/deals/${r.record_id}`}>
            {r.label} <span className="text-[10px] text-muted-foreground">· {r.source === 'quote' ? 'Quote' : 'Deal'}</span>
          </Link>,
          r.customer_name ?? '—', r.reason ?? 'No reason recorded', r.owner_name ?? '—',
          r.lost_on ? formatDate(r.lost_on) : '—', formatMoney(Number(r.value || 0), r.currency || 'EUR'),
        ])}
        footer={<TablePagination page={page} total={rows.length} onPageChange={onPageChange} label="lost items" />}
      />
    );
  }
  if (report === 'lost_revenue_by_reason') {
    return (
      <Table headers={['Reason', 'Lost', 'Value']} totals={totals} rows={rows.map((r: any) => [
        r.reason, String(r.lost_count ?? 0), formatMoney(Number(r.value || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_factory') {
    return (
      <Table headers={['Brand', 'Lines', 'Quantity', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.factory_name, String(r.line_count ?? 0), String(Number(r.total_quantity ?? 0)), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'sales_per_designer') {
    return (
      <Table headers={['Designer', 'Invoices', 'Accepted quotes', 'Revenue', 'Margin']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.invoice_count ?? 0), String(r.accepted_quote_count ?? 0), formatMoney(Number(r.revenue_net || 0), r.currency || 'EUR'), formatMoney(Number(r.gross_margin || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'spend_per_supplier') {
    return (
      <Table headers={['Supplier', 'Bills', 'Billed', 'Paid', 'Outstanding']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.bill_count ?? 0), formatMoney(Number(r.billed_total || 0), r.currency || 'EUR'), formatMoney(Number(r.paid_total || 0), r.currency || 'EUR'), formatMoney(Number(r.outstanding || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'payments_out_per_counterparty') {
    return (
      <Table headers={['Supplier', 'Payments', 'Total sent']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.payment_count ?? 0), formatMoney(Number(r.total_paid || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'payments_in_per_counterparty') {
    return (
      <Table headers={['Customer', 'Payments', 'Total received']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.payment_count ?? 0), formatMoney(Number(r.total_received || 0), r.currency || 'EUR'),
      ])} />
    );
  }
  if (report === 'top_customer_outstanding') {
    return (
      <Table headers={['Customer', 'Open invoices', 'Outstanding', 'Oldest due', 'Max overdue']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.open_invoice_count ?? 0), formatMoney(Number(r.outstanding || 0), r.currency || 'EUR'), r.oldest_due_at ?? '—', r.max_days_overdue > 0 ? `${r.max_days_overdue}d` : '—',
      ])} />
    );
  }
  if (report === 'top_supplier_outstanding') {
    return (
      <Table headers={['Supplier', 'Open bills', 'Outstanding', 'Oldest due', 'Max overdue']} totals={totals} rows={rows.map((r: any) => [
        r.display_name, String(r.open_bill_count ?? 0), formatMoney(Number(r.outstanding || 0), r.currency || 'EUR'), r.oldest_due_at ?? '—', r.max_days_overdue > 0 ? `${r.max_days_overdue}d` : '—',
      ])} />
    );
  }
  return null;
}

const BUCKET_META: Record<string, { label: string; cls: string; rank: number }> = {
  not_transmitted: { label: 'Not transmitted', cls: 'bg-destructive/15 text-destructive border-destructive/30', rank: 0 },
  rejected: { label: 'Rejected', cls: 'bg-destructive/15 text-destructive border-destructive/30', rank: 1 },
  failed: { label: 'Failed', cls: 'bg-destructive/15 text-destructive border-destructive/30', rank: 2 },
  offline_pending: { label: 'Offline — Pending MARK', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30', rank: 3 },
  accepted: { label: 'Accepted', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30', rank: 9 },
};
const DOC_KIND_LABEL: Record<string, string> = { invoice: 'Invoice', credit_note: 'Credit Note', delivery_note: 'Delivery Note' };

const MyDataReconTable: React.FC<{
  rows: any[]; totals: { label: string; value: string }[]; page: number; onPageChange: (p: number) => void;
}> = ({ rows, totals, page, onPageChange }) => {
  const ordered = [...rows].sort((a, b) => {
    const ra = BUCKET_META[a.bucket]?.rank ?? 5, rb = BUCKET_META[b.bucket]?.rank ?? 5;
    if (ra !== rb) return ra - rb;
    return String(b.issued_at ?? '').localeCompare(String(a.issued_at ?? ''));
  });
  return (
    <div>
      <div className="grid gap-2 border-b border-border/60 bg-muted/20 px-4 py-2 text-xs" style={{ gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))` }}>
        {totals.map((t) => (<div key={t.label}><span className="text-muted-foreground">{t.label}: </span><span className="font-semibold">{t.value}</span></div>))}
      </div>
      <div className="table-scroll">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border/60">
            <th className="px-4 py-2 text-left">Document</th>
            <th className="px-4 py-2 text-left">Type</th>
            <th className="px-4 py-2 text-left">Date</th>
            <th className="px-4 py-2 text-right">Total</th>
            <th className="px-4 py-2 text-left">MARK</th>
            <th className="px-4 py-2 text-left">myDATA status</th>
          </tr>
        </thead>
        <tbody>
          {paginate(ordered, page).map((r) => {
            const meta = BUCKET_META[r.bucket] ?? { label: r.bucket, cls: 'bg-muted text-muted-foreground border-border', rank: 5 };
            return (
              <tr key={`${r.doc_kind}-${r.doc_id}`} className="border-b border-border/30">
                <td className="px-4 py-2 font-mono text-xs">{r.doc_number ?? r.doc_id?.slice(0, 8)}</td>
                <td className="px-4 py-2">{DOC_KIND_LABEL[r.doc_kind] ?? r.doc_kind}</td>
                <td className="px-4 py-2">{r.issued_at ? formatDate(r.issued_at) : '—'}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.total != null ? formatMoney(Number(r.total), r.currency ?? undefined) : '—'}</td>
                <td className="px-4 py-2 font-mono text-[11px] break-all">{r.fiscal_mark ?? '—'}</td>
                <td className="px-4 py-2"><span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] ${meta.cls}`}>{meta.label}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {/* The totals strip above counts every document, not just this page. */}
      <TablePagination page={page} total={ordered.length} onPageChange={onPageChange} label="documents" />
    </div>
  );
};

const Table: React.FC<{
  /**
   * Cells are React nodes, not strings. They always were — `{cell}` is how they render — and the
   * `string[][]` declaration only held because every caller maps over `any`. A row that wants to
   * mark a value (a category that is deliberately outside the P&L, say) should not have to lie
   * about its type to do it. The CSV export reads the RAW report rows, not these, so it is
   * unaffected by anything rendered here.
   */
  headers: string[]; rows: React.ReactNode[][]; totals: { label: string; value: string }[];
  /** Pagination footer — only the document-level reports pass one. */
  footer?: React.ReactNode;
}> = ({ headers, rows, totals, footer }) => (
  <div>
    <div className="grid gap-2 border-b border-border/60 bg-muted/20 px-4 py-2 text-xs" style={{ gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))` }}>
      {totals.map((t) => (
        <div key={t.label}><span className="text-muted-foreground">{t.label}: </span><span className="font-semibold">{t.value}</span></div>
      ))}
    </div>
    <div className="table-scroll">
    <table className="w-full text-sm">
      <thead className="text-xs text-muted-foreground">
        <tr className="border-b border-border/60">
          {headers.map((h, i) => (<th key={h} className={`px-4 py-2 ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, idx) => (
          <tr key={idx} className="border-b border-border/30">
            {r.map((cell, i) => (<td key={i} className={`px-4 py-2 ${i === 0 ? '' : 'text-right tabular-nums'}`}>{cell}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
    {footer}
  </div>
);
