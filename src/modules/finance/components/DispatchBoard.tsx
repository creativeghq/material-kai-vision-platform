/**
 * Daily dispatch board — the warehouse's "what ships today" program. Lists every paid,
 * shippable order (`invoices.has_shipping` + `status='paid'`) that hasn't left the door,
 * bucketed by `transport_date`. Each order matches its lines to warehouse stock (so
 * shortfalls show before picking), cuts a draft dispatch note in one click, then issues
 * it (decrementing stock + optionally myDATA 9.3). Mirrors the PlanningTab day-bucketing.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Truck, Printer, AlertTriangle, PackageCheck, ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { escapeHtml } from '@/utils/escapeHtml';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/modules/finance/services/financeService';
import { statusTone } from '@/utils/statusTone';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { deliveryNotesService, type DispatchQueueOrder } from '@/modules/finance/services/deliveryNotesService';
import { formatDate, localISODateOffset, todayLocalISO } from '@/utils/datetime';
import { Link } from 'react-router-dom';
import {
  HubCellEmpty, HubCellLink, HubEmptyState, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar,
  HUB_FILTER_ALL, useHubTable, type HubTableField,
} from '@/components/core/hub';
import { issuedToast, transmitAfterIssue } from '@/modules/finance/services/fiscalAutoSend';

type BucketKey = 'overdue' | 'today' | 'next7' | 'later' | 'undated';
const BUCKET_LABEL: Record<BucketKey, string> = {
  overdue: 'Overdue', today: 'Today', next7: 'Next 7 Days', later: 'Later', undated: 'No ship date',
};
const BUCKET_ORDER: BucketKey[] = ['overdue', 'today', 'next7', 'later', 'undated'];

const PAYMENT_LABEL: Record<string, string> = { paid: 'Paid', partially_paid: 'Part Paid', unpaid: 'Unpaid' };
const paymentKey = (o: DispatchQueueOrder) => (o.is_paid ? 'paid' : o.payment_status === 'partially_paid' ? 'partially_paid' : 'unpaid');

const FIELDS: HubTableField<DispatchQueueOrder>[] = [
  { id: 'order', sortValue: (o) => o.internal_number,
    searchText: (o) => `${o.internal_number} ${o.customer_name ?? ''} ${o.ship_to ?? ''}` },
  { id: 'customer', sortValue: (o) => o.customer_name, filterValue: (o) => o.customer_name, filterLabel: 'Customer' },
  { id: 'payment', filterValue: paymentKey, filterLabel: 'Payment', filterOptionLabel: (v) => PAYMENT_LABEL[v] ?? v },
  { id: 'stock', filterValue: (o) => (o.has_shortfall ? 'short' : 'ok'), filterLabel: 'Stock',
    filterOptionLabel: (v) => (v === 'short' ? 'Shortfall' : 'Covered') },
  { id: 'note', filterValue: (o) => (o.dispatch ? 'draft' : 'none'), filterLabel: 'Dispatch Note',
    filterOptionLabel: (v) => (v === 'draft' ? 'Draft cut' : 'Not cut yet') },
  { id: 'lines', sortValue: (o) => o.lines.length },
  { id: 'total', sortValue: (o) => o.total },
];

const orderCustomerHref = (o: DispatchQueueOrder) =>
  o.customer_company_id ? `/crm/companies/${o.customer_company_id}`
    : o.customer_contact_id ? `/crm/contacts/${o.customer_contact_id}` : undefined;

export const DispatchBoard: React.FC<{ workspaceId: string; readOnly: boolean }> = ({ workspaceId, readOnly }) => {
  const { toast } = useToast();
  const [orders, setOrders] = useState<DispatchQueueOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Each day-bucket is its own table, so each keeps its own page — paging "Later" must not
  // move the operator off the "Today" rows they're picking.
  const [pages, setPages] = useState<Record<BucketKey, number>>({ overdue: 1, today: 1, next7: 1, later: 1, undated: 1 });

  /** `refresh` keeps the board mounted; only the first load shows the spinner. */
  const load = async (refresh = false) => {
    if (!workspaceId) return;
    if (!refresh) setLoading(true);
    try {
      setOrders(await deliveryNotesService.listDispatchQueue(workspaceId));
    } catch (err: any) {
      toast({ title: 'Failed to load dispatch board', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [workspaceId]);

  const t = useHubTable(orders, FIELDS);

  const buckets = useMemo(() => {
    const b: Record<BucketKey, DispatchQueueOrder[]> = { overdue: [], today: [], next7: [], later: [], undated: [] };
    // Calendar-day strings, not millisecond maths: a DST week is not 7 x 24h.
    const today = todayLocalISO();
    const in7 = localISODateOffset(7);
    for (const o of t.rows) {
      if (!o.transport_date) { b.undated.push(o); continue; }
      const d = String(o.transport_date).slice(0, 10);
      if (d < today) b.overdue.push(o);
      else if (d === today) b.today.push(o);
      else if (d <= in7) b.next7.push(o);
      else b.later.push(o);
    }
    return b;
  }, [t.rows]);

  // Issuing/scheduling an order moves it between buckets (or off the board) — clamp so a
  // shrunken bucket never leaves its table stranded on an empty page.
  useEffect(() => {
    setPages((prev) => {
      const next = { ...prev };
      for (const k of BUCKET_ORDER) next[k] = clampPage(prev[k], buckets[k].length);
      return next;
    });
  }, [buckets]);

  const shortfallCount = orders.filter((o) => o.has_shortfall).length;

  const createNote = async (o: DispatchQueueOrder) => {
    setBusy(o.invoice_id);
    try {
      await deliveryNotesService.createDispatchFromOrder(workspaceId, o);
      toast({ title: 'Dispatch note created', description: `Draft cut for order ${o.internal_number}. Issue it to decrement stock.` });
      await load(true);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const issueNote = async (o: DispatchQueueOrder) => {
    if (!o.dispatch) return;
    const short = o.lines.filter((l) => l.shortfall);
    const ok = confirm(
      `Issue the dispatch note for order ${o.internal_number}?\n\n`
      + 'This takes the next legal number, deducts the stock and files it with myDATA. It cannot be undone.'
      + (short.length > 0
        ? `\n\n${short.length} line(s) are short on stock: ${short.map((l) => l.description).slice(0, 5).join(', ')}${short.length > 5 ? '…' : ''}.`
        : '')
      + (!o.is_paid ? '\n\nThe order is not paid in full.' : ''));
    if (!ok) return;
    setBusy(o.invoice_id);
    try {
      const res = await deliveryNotesService.issue(o.dispatch.id);
      // Report what ACTUALLY moved. A note whose lines never matched a catalog product moves no
      // stock at all, and saying "stock decremented" there is how goods go untracked.
      if (res.moved === 0) {
        toast({
          title: 'Issued — but NO stock moved',
          description: res.skipped > 0
            ? `${res.skipped} line(s) had no catalog product: ${res.skipped_lines.join(', ')}. Link them to products, then correct the stock manually.`
            : `Order ${o.internal_number} has no stock-tracked lines.`,
          variant: 'destructive',
        });
      } else if (res.skipped > 0) {
        toast({
          title: `Shipped ${res.moved} line(s) — ${res.skipped} skipped`,
          description: `Not stocked (no catalog product): ${res.skipped_lines.join(', ')}.`,
          variant: 'destructive',
        });
      } else {
        toast({ title: 'Shipped · stock decremented', description: `Order ${o.internal_number} dispatched.` });
      }
      toast(issuedToast('Dispatch note', await transmitAfterIssue('delivery_note', o.dispatch.id, workspaceId)));
      await load(true);
    } catch (err: any) {
      toast({ title: 'Failed to issue', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const printNote = async (o: DispatchQueueOrder) => {
    if (!o.dispatch) return;
    setBusy(o.invoice_id);
    try {
      const url = await deliveryNotesService.generatePdf(o.dispatch.id, true);
      if (url) window.open(url, '_blank');
    } catch (err: any) {
      toast({ title: 'PDF failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  // Planning: schedule an order into a day (buckets update on reload). Tomorrow = next day's dispatch load.
  const tomorrowISO = localISODateOffset(1);
  const schedule = async (o: DispatchQueueOrder, date: string | null) => {
    setBusy(o.invoice_id);
    try {
      await deliveryNotesService.scheduleDispatch(workspaceId, o.invoice_id, date);
      await load(true);
    } catch (err: any) {
      toast({ title: 'Failed to schedule', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  if (orders.length === 0) {
    return (
      <HubEmptyState
        icon={PackageCheck}
        title="Nothing to ship"
        description="Orders flagged for shipping show up here, bucketed by their ship date. Once a dispatch note is issued the order leaves the board."
      />
    );
  }

  const sortHead = (id: string, label: string, align?: 'right', className?: string) => (
    <th
      className={`px-2 py-2 ${align === 'right' ? 'text-right' : 'text-left'}${className ? ` ${className}` : ''}`}
      aria-sort={t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <HubSortButton
        active={t.sort?.columnId === id ? t.sort.direction : undefined}
        align={align}
        onClick={() => t.toggleSort(id)}
      >
        {label}
      </HubSortButton>
    </th>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-3 text-sm">
          <span className="font-semibold">{orders.length} order{orders.length === 1 ? '' : 's'} to ship</span>
          {shortfallCount > 0 && (
            <Badge variant="destructive" className="gap-1 text-[10px]"><AlertTriangle className="h-3 w-3" /> {shortfallCount} with stock shortfall</Badge>
          )}
        </div>
        <Button size="sm" variant="outline" onClick={() => printRunSheet(t.rows)}
          title="Prints the orders the search and filters currently show">
          <Printer className="mr-1 h-3.5 w-3.5" /> Print run sheet
        </Button>
      </div>

      {orders.length > 8 && (
        <HubToolbar
          className="rounded-md border border-hairline"
          search={t.search}
          onSearchChange={t.setSearch}
          searchPlaceholder="Search order, customer or address"
          filters={(
            <>
              <HubFilterSelect label="Customer" value={t.filters.customer ?? HUB_FILTER_ALL}
                options={t.filterOptions.customer} onChange={(v) => t.setFilter('customer', v)} />
              <HubFilterSelect label="Payment" value={t.filters.payment ?? HUB_FILTER_ALL}
                options={t.filterOptions.payment} onChange={(v) => t.setFilter('payment', v)} />
              <HubFilterSelect label="Stock" value={t.filters.stock ?? HUB_FILTER_ALL}
                options={t.filterOptions.stock} onChange={(v) => t.setFilter('stock', v)} />
              <HubFilterSelect label="Dispatch Note" value={t.filters.note ?? HUB_FILTER_ALL}
                options={t.filterOptions.note} onChange={(v) => t.setFilter('note', v)} />
              <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
            </>
          )}
        />
      )}

      {t.rows.length === 0 && (
        <HubEmptyState
          variant="filtered"
          title="No orders match"
          action={<Button size="sm" variant="outline" onClick={t.reset}>Clear filters</Button>}
        />
      )}

      {BUCKET_ORDER.filter((k) => buckets[k].length > 0).map((k) => (
        <div key={k} className="space-y-2">
          <div className="flex items-center gap-2 px-1">
            <h3 className={`text-xs font-semibold ${k === 'overdue' ? 'text-destructive' : k === 'today' ? 'text-foreground' : 'text-muted-foreground'}`}>{BUCKET_LABEL[k]}</h3>
            <Badge variant="outline" className="text-[10px]">{buckets[k].length}</Badge>
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="table-scroll">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-surface-sunken text-[11px] font-semibold text-muted-foreground">
                  <tr className="border-b border-hairline">
                    <th className="w-8 px-2 py-2"><span className="sr-only">Lines</span></th>
                    {sortHead('order', 'Order')}
                    <th className="hidden px-2 py-2 text-left md:table-cell">Ship to</th>
                    {sortHead('lines', 'Lines', undefined, 'hidden sm:table-cell')}
                    {sortHead('total', 'Total', 'right')}
                    <th className="px-2 py-2 text-right"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {paginate(buckets[k], pages[k]).map((o) => {
                    const isOpen = expanded.has(o.invoice_id);
                    return (
                      <React.Fragment key={o.invoice_id}>
                        <tr className="border-b border-hairline hover:bg-surface-hover">
                          <td className="w-8 px-2 py-2">
                            <button type="button" onClick={() => toggle(o.invoice_id)} className="text-muted-foreground hover:text-foreground"
                              aria-label={isOpen ? 'Hide lines' : 'Show lines'} aria-expanded={isOpen}>
                              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="px-2 py-2">
                            <HubCellLink to={`/finance/invoices/${o.invoice_id}`} className="font-mono text-xs">{o.internal_number}</HubCellLink>
                            <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={o.customer_name ?? undefined}>
                              {orderCustomerHref(o)
                                ? <Link to={orderCustomerHref(o)!} className="hover:text-foreground hover:underline">{o.customer_name ?? 'Customer'}</Link>
                                : (o.customer_name ?? 'Customer')}
                            </div>
                            {/* Shown rather than filtered on. The board used to require `paid`,
                                which hid every order sold on terms. Holding a delivery until the
                                money is in is a decision, and it needs the fact to hand. */}
                            {!o.is_paid && (
                              <Badge variant="warning" className="mt-1 text-[10px]">
                                {o.payment_status === 'partially_paid' ? 'Part Paid' : 'Unpaid'}
                              </Badge>
                            )}
                          </td>
                          <td className="hidden px-2 py-2 md:table-cell">
                            <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={o.ship_to ?? ''}>{o.ship_to ?? <HubCellEmpty />}</div>
                            {!readOnly && (
                              <div className="mt-1 flex items-center gap-1">
                                <input
                                  // Saved on blur: typing a year digit by digit passes through 0002, 0020, 0202.
                                  key={o.transport_date ?? 'none'}
                                  type="date" defaultValue={o.transport_date ?? ''} disabled={busy === o.invoice_id}
                                  onBlur={(e) => {
                                    const v = e.target.value;
                                    if (v === (o.transport_date ?? '')) return;
                                    if (v && Number(v.slice(0, 4)) < 2000) return;
                                    void schedule(o, v || null);
                                  }}
                                  className="h-6 rounded border border-border/60 bg-transparent px-1 text-[11px]"
                                  title="Ship date — plan which day this order goes out"
                                />
                                {o.transport_date !== tomorrowISO && (
                                  <button type="button" disabled={busy === o.invoice_id} onClick={() => schedule(o, tomorrowISO)}
                                    className="text-[11px] text-primary hover:underline whitespace-nowrap">Tomorrow</button>
                                )}
                                {o.transport_date && (
                                  <button type="button" disabled={busy === o.invoice_id} onClick={() => schedule(o, null)}
                                    className="text-[11px] text-muted-foreground hover:underline">clear</button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="hidden px-2 py-2 text-xs text-muted-foreground whitespace-nowrap sm:table-cell">
                            {o.lines.length} line{o.lines.length === 1 ? '' : 's'}
                            {o.has_shortfall && <span className="ml-2 inline-flex items-center gap-1 text-[10px] text-red-500 dark:text-red-400"><AlertTriangle className="h-3 w-3" /> short</span>}
                          </td>
                          <td className="px-2 py-2 text-right text-xs tabular-nums whitespace-nowrap">
                            {formatMoney(o.total, o.currency)}
                            {o.has_shortfall && <span className="ml-1 inline-flex text-red-500 dark:text-red-400 sm:hidden" title="Stock shortfall"><AlertTriangle className="h-3 w-3" /></span>}
                          </td>
                          <td className="px-2 py-2 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {!readOnly && !o.dispatch && (
                                <Button size="sm" disabled={busy === o.invoice_id} onClick={() => createNote(o)}>
                                  {busy === o.invoice_id ? <Loader2 className="h-3 w-3 animate-spin" /> : <><Truck className="mr-1 h-3.5 w-3.5" /> Create note</>}
                                </Button>
                              )}
                              {!readOnly && o.dispatch && (
                                <>
                                  <span className={`text-[10px] ${statusTone('draft')}`}>draft {o.dispatch.number ?? ''}</span>
                                  <Button size="sm" variant="ghost" disabled={busy === o.invoice_id} onClick={() => printNote(o)} title="Print dispatch note">
                                    <FileText className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button size="sm" disabled={busy === o.invoice_id} onClick={() => issueNote(o)}>
                                    {busy === o.invoice_id ? <Loader2 className="h-3 w-3 animate-spin" /> : <><PackageCheck className="mr-1 h-3.5 w-3.5" /> Issue & ship</>}
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="border-b border-hairline bg-surface-sunken">
                            <td />
                            <td colSpan={5} className="px-2 py-2">
                              <div className="table-scroll">
                              <table className="w-full text-xs">
                                <thead className="text-muted-foreground">
                                  <tr>
                                    <th className="py-1 text-left font-medium">Item</th>
                                    <th className="hidden py-1 text-left font-medium sm:table-cell">SKU</th>
                                    <th className="py-1 text-right font-medium">Ordered</th>
                                    <th className="py-1 text-right font-medium">On Hand</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {o.lines.map((l, i) => (
                                    <tr key={i} className={l.shortfall ? 'text-destructive' : ''}>
                                      <td className="break-words py-1 pr-2">{l.description}</td>
                                      <td className="hidden py-1 pr-2 font-mono text-muted-foreground sm:table-cell">{l.sku ?? <HubCellEmpty />}</td>
                                      <td className="py-1 text-right tabular-nums whitespace-nowrap">{l.quantity}{l.unit ? ` ${l.unit}` : ''}</td>
                                      <td className="py-1 text-right tabular-nums">{l.qty_on_hand == null ? <span className="text-muted-foreground">not stocked</span> : l.qty_on_hand}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              </div>
              <TablePagination
                page={pages[k]}
                total={buckets[k].length}
                onPageChange={(p) => setPages((prev) => ({ ...prev, [k]: p }))}
                label="orders"
              />
            </CardContent>
          </Card>
        </div>
      ))}
    </div>
  );
};

/** Open a printable run sheet (total to pick, then one block per order) in a new window. Pure client render. */
function printRunSheet(orders: DispatchQueueOrder[]) {
  const esc = escapeHtml; // was a local `& < >`-only escaper (left " ' unescaped — attribute-unsafe)
  const today = formatDate(new Date());
  const blocks = orders.map((o) => `
    <div class="order">
      <div class="ohead">
        <strong>${esc(o.internal_number)}</strong> — ${esc(o.customer_name ?? 'Customer')}
        ${o.transport_date ? `<span class="date">ship ${esc(o.transport_date)}</span>` : ''}
      </div>
      ${o.ship_to ? `<div class="ship">${esc(o.ship_to)}</div>` : ''}
      <table>
        <thead><tr><th>☐</th><th>Item</th><th>SKU</th><th class="r">Qty</th><th class="r">On Hand</th></tr></thead>
        <tbody>
          ${o.lines.map((l) => `<tr class="${l.shortfall ? 'short' : ''}"><td>☐</td><td>${esc(l.description)}</td><td>${esc(l.sku ?? '')}</td><td class="r">${esc(l.quantity)}${l.unit ? ' ' + esc(l.unit) : ''}</td><td class="r">${l.qty_on_hand == null ? '-' : esc(l.qty_on_hand)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`).join('');
  const totals = new Map<string, { description: string; sku: string | null; unit: string | null; quantity: number; orders: Set<string> }>();
  for (const o of orders) for (const l of o.lines) {
    const k = [l.product_id ?? l.sku ?? l.description.toLowerCase(), l.description.toLowerCase(), l.unit ?? ''].join('|');
    const t = totals.get(k) ?? { description: l.description, sku: l.sku, unit: l.unit, quantity: 0, orders: new Set<string>() };
    t.quantity += l.quantity;
    t.orders.add(String(o.internal_number ?? ''));
    totals.set(k, t);
  }
  const pickList = orders.length < 2 ? '' : `
    <div class="order">
      <div class="ohead"><strong>Total to pick</strong></div>
      <table>
        <thead><tr><th>☐</th><th>Item</th><th>SKU</th><th class="r">Qty</th><th>Orders</th></tr></thead>
        <tbody>
          ${[...totals.values()].sort((a, b) => a.description.localeCompare(b.description)).map((t) => `<tr><td>☐</td><td>${esc(t.description)}</td><td>${esc(t.sku ?? '')}</td><td class="r">${esc(Math.round(t.quantity * 1000) / 1000)}${t.unit ? ' ' + esc(t.unit) : ''}</td><td>${esc([...t.orders].filter(Boolean).join(', '))}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Dispatch run sheet — ${esc(today)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@300;400;600&display=swap" rel="stylesheet">
    <style>
      body{font-family:'Open Sans',Arial,Helvetica,sans-serif;margin:24px;color:#111}
      h1{font-size:18px;margin:0 0 4px} .sub{color:#666;font-size:12px;margin-bottom:16px}
      .order{border:1px solid #ccc;border-radius:6px;padding:10px 12px;margin-bottom:12px;page-break-inside:avoid}
      .ohead{font-size:14px;margin-bottom:2px} .ohead .date{float:right;color:#666;font-weight:normal}
      .ship{color:#444;font-size:12px;margin-bottom:6px}
      table{width:100%;border-collapse:collapse;font-size:12px} th,td{border-bottom:1px solid #eee;padding:4px 6px;text-align:left}
      th{color:#666;font-weight:600} .r{text-align:right} tr.short td{color:#b00}
      @media print{button{display:none}}
    </style></head>
    <body>
      <h1>Dispatch run sheet</h1>
      <div class="sub">${esc(today)} · ${orders.length} order${orders.length === 1 ? '' : 's'}</div>
      <button onclick="window.print()" style="margin-bottom:12px;padding:6px 14px">Print</button>
      ${pickList}
      ${blocks}
    </body></html>`;
  const w = window.open('', '_blank');
  if (w) { w.document.write(html); w.document.close(); }
}

export default DispatchBoard;
