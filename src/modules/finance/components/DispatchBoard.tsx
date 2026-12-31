import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Truck, Printer, AlertTriangle, PackageCheck, CalendarPlus, ChevronDown, ChevronRight, FileText, RotateCw, X } from 'lucide-react';
import { escapeHtml } from '@/utils/escapeHtml';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { formatMoney } from '@/modules/finance/services/financeService';
import { statusTone } from '@/utils/statusTone';
import { deliveryNotesService, type DispatchQueueOrder } from '@/modules/finance/services/deliveryNotesService';
import { formatDate, localISODateOffset, todayLocalISO } from '@/utils/datetime';
import { Link } from 'react-router-dom';
import { HubCellEmpty, HubCellLink, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { StockList } from '@/modules/stock/components/StockList';
import { figure } from '@/modules/stock/figure';
import { issuedToast, transmitAfterIssue } from '@/modules/finance/services/fiscalAutoSend';

type BucketKey = 'overdue' | 'today' | 'next7' | 'later' | 'undated';
const BUCKET_LABEL: Record<BucketKey, string> = {
  overdue: 'Overdue', today: 'Today', next7: 'Next 7 Days', later: 'Later', undated: 'No Ship Date',
};

/** Calendar-day strings, not millisecond maths: a DST week is not 7 x 24h. */
const bucketOf = (o: DispatchQueueOrder): BucketKey => {
  if (!o.transport_date) return 'undated';
  const d = String(o.transport_date).slice(0, 10);
  const today = todayLocalISO();
  return d < today ? 'overdue' : d === today ? 'today' : d <= localISODateOffset(7) ? 'next7' : 'later';
};

const PAYMENT_LABEL: Record<string, string> = { paid: 'Paid', partially_paid: 'Part Paid', unpaid: 'Unpaid' };
const paymentKey = (o: DispatchQueueOrder) => (o.is_paid ? 'paid' : o.payment_status === 'partially_paid' ? 'partially_paid' : 'unpaid');

const FIELDS: HubTableField<DispatchQueueOrder>[] = [
  { id: 'order', sortValue: (o) => o.internal_number,
    searchText: (o) => `${o.internal_number} ${o.customer_name ?? ''} ${o.ship_to ?? ''}` },
  { id: 'date', sortValue: (o) => o.transport_date, filterValue: bucketOf, filterLabel: 'Ship Date', filterOptionLabel: (v) => BUCKET_LABEL[v as BucketKey] ?? v },
  { id: 'customer', sortValue: (o) => o.customer_name, filterValue: (o) => o.customer_name, filterLabel: 'Customer' },
  { id: 'payment', filterValue: paymentKey, filterLabel: 'Payment', filterOptionLabel: (v) => PAYMENT_LABEL[v] ?? v },
  { id: 'stock', filterValue: (o) => (o.has_shortfall ? 'short' : 'ok'), filterLabel: 'Stock',
    filterOptionLabel: (v) => (v === 'short' ? 'Shortfall' : 'Covered') },
  { id: 'note', filterValue: (o) => (o.dispatch ? 'draft' : 'none'), filterLabel: 'Dispatch Note',
    filterOptionLabel: (v) => (v === 'draft' ? 'Draft Cut' : 'Not Cut Yet') },
  { id: 'lines', sortValue: (o) => o.lines.length },
  { id: 'total', sortValue: (o) => o.total },
];

const orderCustomerHref = (o: DispatchQueueOrder) =>
  o.customer_company_id ? `/crm/companies/${o.customer_company_id}`
    : o.customer_contact_id ? `/crm/contacts/${o.customer_contact_id}` : undefined;

export const DispatchBoard: React.FC<{ workspaceId: string; readOnly: boolean }> = ({ workspaceId, readOnly }) => {
  const { toast } = useToast();
  const { can } = usePermissions();
  const [orders, setOrders] = useState<DispatchQueueOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<string | null>(null);
  /** What the search and filters leave, for the run sheet. */
  const [shown, setShown] = useState<DispatchQueueOrder[]>([]);
  const onShown = useCallback((_: DispatchQueueOrder[], all: DispatchQueueOrder[]) => setShown(all), []);

  /** `refresh` keeps the board mounted; only the first load shows the spinner. */
  const load = async (refresh = false) => {
    if (!workspaceId) return;
    if (!refresh) setLoading(true);
    try {
      setOrders(await deliveryNotesService.listDispatchQueue(workspaceId));
      setFailed(null);
    } catch (err: any) {
      setFailed(err?.message ?? 'The read failed');
      toast({ title: 'Failed to load dispatch board', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [workspaceId]);

  const byBucket = useMemo(() => {
    const n: Record<BucketKey, number> = { overdue: 0, today: 0, next7: 0, later: 0, undated: 0 };
    for (const o of orders) n[bucketOf(o)] += 1;
    return n;
  }, [orders]);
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
        ? `\n\n${countOf(short.length, 'line is', 'lines are')} short on stock: ${short.map((l) => l.description).slice(0, 5).join(', ')}${short.length > 5 ? '…' : ''}.`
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
            ? `${countOf(res.skipped, 'line')} had no catalog product: ${res.skipped_lines.join(', ')}. Link them to products, then correct the stock manually.`
            : `Order ${o.internal_number} has no stock-tracked lines.`,
          variant: 'destructive',
        });
      } else if (res.skipped > 0) {
        toast({
          title: `Shipped ${countOf(res.moved, 'line')} — ${res.skipped} skipped`,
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
      await deliveryNotesService.scheduleDispatch(o.invoice_id, date);
      await load(true);
    } catch (err: any) {
      toast({ title: 'Failed to schedule', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const columns: HubColumn<DispatchQueueOrder>[] = [
    { id: 'order', header: 'Order', cell: (o) => {
      const isOpen = expanded.has(o.invoice_id);
      return (
        <div className="min-w-[15rem]">
          <div className="flex items-start gap-2">
            <button type="button" onClick={() => toggle(o.invoice_id)} className="mt-0.5 text-muted-foreground hover:text-foreground"
              aria-label={isOpen ? 'Hide lines' : 'Show lines'} aria-expanded={isOpen}>
              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            <div className="min-w-0">
              {can('finance.manage')
                ? <HubCellLink to={`/finance/invoices/${o.invoice_id}`} className="font-mono text-xs">{o.internal_number}</HubCellLink>
                : <span className="font-mono text-xs">{o.internal_number}</span>}
              <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={o.customer_name ?? undefined}>
                {can('crm.view') && orderCustomerHref(o)
                  ? <Link to={orderCustomerHref(o)!} className="hover:text-foreground hover:underline">{o.customer_name ?? 'Customer'}</Link>
                  : (o.customer_name ?? 'Customer')}
              </div>
            </div>
          </div>
          {isOpen && (
            <ul className="ml-6 mt-2 divide-y divide-hairline border-t border-hairline text-xs">
              {o.lines.map((l, i) => (
                <li key={i} className={`py-1.5 ${l.shortfall ? 'text-destructive' : ''}`}>
                  <span className="block">{l.description}{l.sku && <span className="ml-2 font-mono text-muted-foreground">{l.sku}</span>}</span>
                  <span className="tabular-nums">Ordered {l.quantity}{l.unit ? ` ${l.unit}` : ''} · {l.qty_on_hand == null ? 'not stocked' : `on hand ${l.qty_on_hand}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    } },
    { id: 'date', header: 'Ship Date', cell: (o) => {
      const bucket = bucketOf(o);
      return (
        <div>
          <span className={bucket === 'overdue' ? 'text-destructive' : bucket === 'undated' ? 'text-muted-foreground' : ''}>
            {BUCKET_LABEL[bucket]}{readOnly && o.transport_date ? `, ${formatDate(o.transport_date)}` : ''}
          </span>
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
                className="h-8 rounded-sm border border-hairline bg-transparent px-2 text-xs"
                aria-label={`Ship date of order ${o.internal_number}`} title="Ship date — plan which day this order goes out"
              />
              {o.transport_date !== tomorrowISO && (
                <Button size="sm" variant="ghost" disabled={busy === o.invoice_id} onClick={() => schedule(o, tomorrowISO)}><CalendarPlus className="h-4 w-4" />Tomorrow</Button>
              )}
              {o.transport_date && (
                <Button size="sm" variant="ghost" title="Clear the ship date" aria-label="Clear the ship date" disabled={busy === o.invoice_id} onClick={() => schedule(o, null)}><X className="h-4 w-4" /></Button>
              )}
            </div>
          )}
        </div>
      );
    } },
    { id: 'shipto', header: 'Ship To', cell: (o) => <span className="block max-w-[14rem] truncate" title={o.ship_to ?? ''}>{o.ship_to ?? <HubCellEmpty />}</span> },
    { id: 'payment', header: 'Payment', cell: (o) => <Badge variant={o.is_paid ? 'success' : 'warning'}>{PAYMENT_LABEL[paymentKey(o)]}</Badge> },
    { id: 'lines', header: 'Lines', align: 'right', cell: (o) => (
      <span className="tabular-nums">
        {o.lines.length}
        {o.has_shortfall && <span className="ml-2 inline-flex items-center gap-1 text-xs text-[hsl(var(--text-failed))]"><AlertTriangle className="h-3 w-3" />short</span>}
      </span>
    ) },
    { id: 'total', header: 'Total', align: 'right', cell: (o) => <span className="tabular-nums">{o.total == null ? <HubCellEmpty /> : formatMoney(o.total, o.currency)}</span> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (o) => (readOnly ? (
      o.dispatch ? <span className={`text-xs ${statusTone('draft')}`}>draft {o.dispatch.number ?? ''}</span> : null
    ) : !o.dispatch ? (
      <Button size="sm" variant="outline" disabled={busy === o.invoice_id} onClick={() => createNote(o)}>
        {busy === o.invoice_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}Create note
      </Button>
    ) : (
      <div className="flex items-center justify-end gap-1">
        <span className={`text-xs ${statusTone('draft')}`}>draft {o.dispatch.number ?? ''}</span>
        <Button size="sm" variant="ghost" disabled={busy === o.invoice_id} onClick={() => printNote(o)} title="Print dispatch note" aria-label="Print dispatch note"><FileText className="h-4 w-4" /></Button>
        <Button size="sm" variant="outline" disabled={busy === o.invoice_id} onClick={() => issueNote(o)}>
          {busy === o.invoice_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}Issue & ship
        </Button>
      </div>
    )) },
  ];

  const known = !loading && !failed;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{ label: 'Orders to Ship', icon: Truck, value: figure(orders.length, known), note: 'An order leaves this list when its dispatch note is issued.' }}
        figures={[
          { label: 'Overdue', value: figure(byBucket.overdue, known), tone: known && byBucket.overdue > 0 ? 'bad' : 'default' },
          { label: 'Today', value: figure(byBucket.today, known) },
          { label: 'Next 7 Days', value: figure(byBucket.next7, known) },
          { label: 'Stock Shortfall', value: figure(shortfallCount, known), tone: known && shortfallCount > 0 ? 'attention' : 'default' },
        ]}
      />
      <StockList
        rows={orders} rowId={(o) => o.invoice_id} columns={columns} fields={FIELDS} noun="orders" loading={loading}
        sort={{ columnId: 'date', direction: 'asc' }}
        failed={failed ? `${failed}. This is not a statement that nothing has to ship.` : null}
        onRetry={() => void load()} onShown={onShown}
        searchPlaceholder="Order, customer or address"
        actions={orders.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => printRunSheet(shown)} title="Prints the orders the search and filters currently show">
            <Printer className="h-4 w-4" /> Print run sheet
          </Button>
        )}
        empty={{
          icon: PackageCheck, title: 'Nothing to ship',
          description: 'Orders flagged for shipping show up here with their ship date.',
          action: <Button size="sm" variant="outline" onClick={() => void load()}><RotateCw className="h-4 w-4" />Check again</Button>,
        }}
      />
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
