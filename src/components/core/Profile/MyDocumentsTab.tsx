import React, { useEffect, useState } from 'react';
import { Loader2, AlertTriangle, Download, FileText, FileCheck, Receipt, Package, Wallet, ChevronDown, ChevronRight, Repeat, FileSignature, Undo2, Truck, ExternalLink, CreditCard, Store } from 'lucide-react';
import { Card } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { TablePagination, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import { statusTone } from '@/utils/statusTone';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { CustomerWarrantiesSection } from '@/components/core/Profile/CustomerWarrantiesSection';
import { TradeAccountView } from '@/modules/crm/components/TradeAccountView';
import { useToast } from '@/hooks/use-toast';
import {
  customerDocumentsService,
  type CustomerInvoiceDoc,
  type CustomerReceiptDoc,
  type CustomerOrder,
  type CustomerAccountSummary,
  type CustomerSupplierAccount,
  type CustomerQuote,
  type CustomerCreditNote,
  type CustomerDeliveryNote,
  type CustomerOrderItem,
  type ReorderPreview,
} from '@/services/customerDocumentsService';

import { formatMoney as money } from '@/utils/decimal';
import { formatDate as fmtDate } from '@/utils/datetime';
import { InfoHint } from '@/components/core/ui/info-hint';
import { quoteProgressStage, deliveryLabel, PAYMENT_STATUS_LABEL } from '@/modules/quotes/utils/quoteProgress';

const ORDER_STATUS_LABEL: Record<CustomerOrder['status'], string> = {
  draft: 'Pre-order', confirmed: 'Confirmed', partially_fulfilled: 'Partially Delivered',
  fulfilled: 'Completed', cancelled: 'Cancelled',
};
const PAYMENT_LABEL: Record<CustomerOrder['payment_status'], string> = {
  unpaid: 'Unpaid', partial: 'Partially paid', paid: 'Paid',
};
const QUOTE_STATUS_LABEL: Record<CustomerQuote['status'], string> = {
  submitted: 'Requested', quoted: 'Awaiting Your Answer', accepted: 'Accepted', rejected: 'Declined',
  expired: 'Expired', superseded: 'Replaced by a Newer Version',
};
const ALL = 'all';

/**
 * Client Portal — the signed-in customer's own account: a spend/outstanding summary,
 * their sales orders (with drill-in line items), issued invoices / retail receipts,
 * and payment receipts. Data comes from the finance-customer-documents edge function
 * (finance tables are workspace-member RLS-gated, so customers can't read them directly).
 * Empty simply means nothing is addressed to this account yet.
 */
export const MyDocumentsTab: React.FC<{ initialWorkspaceId?: string | null }> = ({ initialWorkspaceId = null }) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [accounts, setAccounts] = useState<CustomerSupplierAccount[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(initialWorkspaceId);
  const [quotes, setQuotes] = useState<CustomerQuote[]>([]);
  const [creditNotes, setCreditNotes] = useState<CustomerCreditNote[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState<CustomerDeliveryNote[]>([]);
  const [quotePage, setQuotePage] = useState(1);
  const [creditPage, setCreditPage] = useState(1);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [summary, setSummary] = useState<CustomerAccountSummary[]>([]);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [invoices, setInvoices] = useState<CustomerInvoiceDoc[]>([]);
  const [receipts, setReceipts] = useState<CustomerReceiptDoc[]>([]);
  // Each of the three lists grows independently, so each keeps its own page — and each page is
  // fetched from the server. Client-side slicing used to page over a 200-row ceiling, so anything
  // past row 200 was simply unreachable.
  const [orderPage, setOrderPage] = useState(1);
  const [invoicePage, setInvoicePage] = useState(1);
  const [receiptPage, setReceiptPage] = useState(1);
  // Server-reported totals — the page count comes from these, not from the rows on screen.
  const [totals, setTotals] = useState({ orders: 0, invoices: 0, receipts: 0, quotes: 0, creditNotes: 0, deliveryNotes: 0 });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await customerDocumentsService.listMyDocuments({
          limit: TABLE_PAGE_SIZE,
          ordersOffset: (orderPage - 1) * TABLE_PAGE_SIZE,
          invoicesOffset: (invoicePage - 1) * TABLE_PAGE_SIZE,
          receiptsOffset: (receiptPage - 1) * TABLE_PAGE_SIZE,
          quotesOffset: (quotePage - 1) * TABLE_PAGE_SIZE,
          creditNotesOffset: (creditPage - 1) * TABLE_PAGE_SIZE,
          deliveryNotesOffset: (deliveryPage - 1) * TABLE_PAGE_SIZE,
          workspaceId,
        });
        if (cancelled) return;
        setLoadError(null);
        setAccounts(data.accounts);
        setQuotes(data.quotes); setCreditNotes(data.creditNotes); setDeliveryNotes(data.deliveryNotes);
        setSummary(data.summary);
        setOrders(data.orders); setInvoices(data.invoices); setReceipts(data.receipts);
        setTotals({
          orders: data.paging?.orders.total ?? data.orders.length,
          invoices: data.paging?.invoices.total ?? data.invoices.length,
          receipts: data.paging?.receipts.total ?? data.receipts.length,
          quotes: data.paging?.quotes?.total ?? data.quotes.length,
          creditNotes: data.paging?.credit_notes?.total ?? data.creditNotes.length,
          deliveryNotes: data.paging?.delivery_notes?.total ?? data.deliveryNotes.length,
        });
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unknown error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [orderPage, invoicePage, receiptPage, quotePage, creditPage, deliveryPage, workspaceId, reloadKey]);

  const chooseSupplier = (v: string) => {
    setWorkspaceId(v === ALL ? null : v);
    setOrderPage(1); setInvoicePage(1); setReceiptPage(1);
    setQuotePage(1); setCreditPage(1); setDeliveryPage(1);
  };
  const selectedAccount = accounts.find((a) => a.workspace_id === workspaceId)
    ?? (accounts.length === 1 ? accounts[0] : null);
  const supplierName = (ws: string | undefined) => accounts.find((a) => a.workspace_id === ws)?.supplier_name ?? null;
  const showSupplier = accounts.length > 1 && !workspaceId;

  const open = (url: string | null) => {
    if (url) window.open(url, '_blank');
    else toast({ title: 'Not available yet', description: 'This document is still being prepared.', variant: 'destructive' });
  };

  if (loading) {
    return (
      <Card className="dashboard-card p-12 flex items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card className="dashboard-card p-12 text-center space-y-3">
        <AlertTriangle className="h-10 w-10 text-destructive mx-auto" />
        <p className="text-sm font-medium">Your account could not be loaded</p>
        <p className="text-xs text-muted-foreground">{loadError} — this is not a statement that you have no documents.</p>
        <Button size="sm" variant="outline" onClick={() => { setLoading(true); setReloadKey((k) => k + 1); }}>Retry</Button>
      </Card>
    );
  }

  const isEmpty = accounts.length === 0 && summary.length === 0 && totals.orders === 0 && totals.invoices === 0
    && totals.receipts === 0 && totals.quotes === 0;
  if (isEmpty) {
    return (
      <div className="space-y-6">
        <Card className="dashboard-card p-12 text-center space-y-3">
          <FileText className="h-10 w-10 text-muted-foreground/40 mx-auto" />
          <p className="text-sm text-muted-foreground">Nothing here yet.</p>
          <p className="text-xs text-muted-foreground">
            Your quotes, orders, invoices and receipts appear here as soon as a business sends them to
            the email you signed in with. If they use another address of yours, sign in with that one.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">

      {accounts.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Store className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Supplier</span>
          <Select value={workspaceId ?? ALL} onValueChange={chooseSupplier}>
            <SelectTrigger className="h-9 w-64"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Suppliers</SelectItem>
              {accounts.map((a) => <SelectItem key={a.workspace_id} value={a.workspace_id}>{a.supplier_name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {accounts.length === 1 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Store className="h-4 w-4" /> Your account with <span className="font-medium text-foreground">{accounts[0].supplier_name}</span>
        </p>
      )}

      {/* ── Account summary (per currency) ── */}
      {summary.map((s) => (
        <div key={`${s.workspace_id ?? ''}-${s.currency}`} className="space-y-1.5">
        {showSupplier && <div className="text-xs font-medium text-muted-foreground">{supplierName(s.workspace_id)}</div>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard label="Total Spent" help="What you have paid against the issued invoices and receipts this business has addressed to you, all time, in this currency. Credit notes reduce what you owe; they are not counted as spent." value={money(s.paid, s.currency)} icon={Wallet} />
          <SummaryCard label="Outstanding" help="What is still owed on the issued invoices and receipts this business has addressed to you, in this currency." value={money(s.outstanding, s.currency)} icon={Wallet} danger={s.outstanding > 0} />
          <SummaryCard label="Orders" help="Sales orders this business has recorded for you, all time, in this currency." value={String(s.order_count)} icon={Package} />
          <SummaryCard label="Documents" help="Issued invoices and retail receipts addressed to you, all time, in this currency. Drafts and voided documents are not counted." value={String(s.doc_count)} icon={FileText} />
        </div>
        </div>
      ))}

      {selectedAccount?.trade_account_id && (
        <TradeAccountView key={selectedAccount.trade_account_id} identity={{ accountId: selectedAccount.trade_account_id }} embedded />
      )}

      {totals.quotes > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Quotes</h3>
          <div className="space-y-2">
            {quotes.map((q) => (
              <Card key={q.id} className="dashboard-card p-3 flex items-center gap-3">
                <FileSignature className="h-4 w-4 text-primary shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">
                    {q.name || 'Quote'}{q.number ? ` · ${q.number}` : ''}{q.revision_number && q.revision_number > 1 ? ` (rev. ${q.revision_number})` : ''}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {fmtDate(q.created_at)}{q.total != null ? ` · ${money(q.total, q.currency)}` : ''}
                    {q.expires_at && q.status === 'quoted' ? ` · valid until ${fmtDate(q.expires_at)}` : ''}
                    {showSupplier && supplierName(q.workspace_id) ? ` · ${supplierName(q.workspace_id)}` : ''}
                  </div>
                  {q.progress && (
                    <div className="text-[11px] text-muted-foreground">
                      Order {q.progress.order_number ?? ''} · {deliveryLabel(q.progress)}
                      {q.progress.payment_status ? ` · ${PAYMENT_STATUS_LABEL[q.progress.payment_status]?.label ?? ''}` : ''}
                    </div>
                  )}
                </div>
                {q.progress
                  ? <span className={`shrink-0 text-[10px] ${statusTone(q.progress.stage)}`}>{quoteProgressStage(q.progress.stage).customerLabel}</span>
                  : <span className={`shrink-0 text-[10px] ${statusTone(q.status)}`}>{QUOTE_STATUS_LABEL[q.status] ?? q.status}</span>}
                {q.view_url && (
                  <Button size="sm" variant={q.status === 'quoted' ? 'secondary' : 'ghost'} className="h-7 gap-1 shrink-0" asChild>
                    <a href={q.view_url} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-3.5 w-3.5" /> <span className="text-xs">{q.status === 'quoted' ? 'Review & accept' : 'Open'}</span>
                    </a>
                  </Button>
                )}
                {q.pdf_url && (
                  <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0" onClick={() => open(q.pdf_url)}>
                    <Download className="h-3.5 w-3.5" /> <span className="text-xs">PDF</span>
                  </Button>
                )}
              </Card>
            ))}
          </div>
          <TablePagination page={quotePage} total={totals.quotes} onPageChange={setQuotePage} label="quotes" />
        </div>
      )}

      {/* ── Orders ── */}
      {totals.orders > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Orders</h3>
          <div className="space-y-2">
            {orders.map((o) => <OrderRow key={o.id} order={o} />)}
          </div>
          <TablePagination page={orderPage} total={totals.orders} onPageChange={setOrderPage} label="orders" />
        </div>
      )}

      <CustomerWarrantiesSection key={workspaceId ?? ALL} workspaceId={workspaceId} supplierName={(ws) => (showSupplier ? supplierName(ws) : null)} />

      {totals.invoices > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Invoices &amp; Receipts</h3>
          <div className="space-y-2">
            {invoices.map((d) => (
              <Card key={d.id} className="dashboard-card p-3 flex items-center gap-3">
                {d.kind === 'receipt' ? <FileCheck className="h-4 w-4 text-primary shrink-0" /> : <FileText className="h-4 w-4 text-primary shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">
                    {d.kind === 'receipt' ? 'Receipt' : 'Invoice'} {d.number}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {fmtDate(d.issued_at)} · {money(d.total, d.currency)}
                    {d.amount_due > 0 && d.status !== 'paid' ? ` · ${money(d.amount_due, d.currency)} due` : ''}
                  </div>
                </div>
                <span className={`shrink-0 text-[10px] uppercase ${statusTone(d.status)}`}>
                  {d.status.replace('_', ' ')}
                </span>
                {d.pay_url && (
                  <Button size="sm" variant="secondary" className="h-7 gap-1 shrink-0" asChild>
                    <a href={d.pay_url} target="_blank" rel="noreferrer">
                      <CreditCard className="h-3.5 w-3.5" /> <span className="text-xs">Pay</span>
                    </a>
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0" onClick={() => open(d.pdf_url)}>
                  <Download className="h-3.5 w-3.5" /> <span className="text-xs">PDF</span>
                </Button>
              </Card>
            ))}
          </div>
          <TablePagination page={invoicePage} total={totals.invoices} onPageChange={setInvoicePage} label="documents" />
        </div>
      )}

      {/* ── Payment receipts ── */}
      {totals.receipts > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Payment Receipts</h3>
          <div className="space-y-2">
            {receipts.map((r) => (
              <Card key={r.id} className="dashboard-card p-3 flex items-center gap-3">
                <Receipt className="h-4 w-4 text-primary shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">Receipt {r.number}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {fmtDate(r.paid_at)} · {money(r.amount, r.currency)}{r.method ? ` · ${r.method.replace('_', ' ')}` : ''}
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0" onClick={() => open(r.pdf_url)}>
                  <Download className="h-3.5 w-3.5" /> <span className="text-xs">PDF</span>
                </Button>
              </Card>
            ))}
          </div>
          <TablePagination page={receiptPage} total={totals.receipts} onPageChange={setReceiptPage} label="receipts" />
        </div>
      )}

      {totals.creditNotes > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Credit Notes</h3>
          <div className="space-y-2">
            {creditNotes.map((c) => (
              <Card key={c.id} className="dashboard-card p-3 flex items-center gap-3">
                <Undo2 className="h-4 w-4 text-primary shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">Credit Note {c.number}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {fmtDate(c.issued_at)} · {money(c.total, c.currency)}{c.invoice_number ? ` · for invoice ${c.invoice_number}` : ''}
                  </div>
                </div>
                <DocActions viewUrl={c.view_url} pdfUrl={c.pdf_url} onPdf={open} />
              </Card>
            ))}
          </div>
          <TablePagination page={creditPage} total={totals.creditNotes} onPageChange={setCreditPage} label="credit notes" />
        </div>
      )}

      {totals.deliveryNotes > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold">Delivery Notes</h3>
          <div className="space-y-2">
            {deliveryNotes.map((d) => (
              <Card key={d.id} className="dashboard-card p-3 flex items-center gap-3">
                <Truck className="h-4 w-4 text-primary shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">Delivery Note {d.number}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {fmtDate(d.issued_at)}{d.transport_date ? ` · delivered ${fmtDate(d.transport_date)}` : ''}
                  </div>
                </div>
                <DocActions viewUrl={d.view_url} pdfUrl={d.pdf_url} onPdf={open} />
              </Card>
            ))}
          </div>
          <TablePagination page={deliveryPage} total={totals.deliveryNotes} onPageChange={setDeliveryPage} label="delivery notes" />
        </div>
      )}
    </div>
  );
};

const DocActions: React.FC<{ viewUrl: string | null; pdfUrl: string | null; onPdf: (url: string | null) => void }> = ({ viewUrl, pdfUrl, onPdf }) => (
  <>
    {viewUrl && (
      <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0" asChild>
        <a href={viewUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" /> <span className="text-xs">Open</span></a>
      </Button>
    )}
    <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0" onClick={() => onPdf(pdfUrl)}>
      <Download className="h-3.5 w-3.5" /> <span className="text-xs">PDF</span>
    </Button>
  </>
);

const SummaryCard: React.FC<{ label: string; help: string; value: string; icon: React.ComponentType<{ className?: string }>; danger?: boolean }> = ({ label, help, value, icon: Icon, danger }) => (
  <Card className={`dashboard-card p-3 ${danger ? 'ring-1 ring-destructive/40' : ''}`}>
    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground"><Icon className="h-3.5 w-3.5" /> {label}<InfoHint text={help} label={label} /></div>
    <div className={`mt-1 text-xl font-semibold ${danger ? 'text-destructive' : ''}`}>{value}</div>
  </Card>
);

/** A single order row that expands to show its line items on demand. */
const OrderRow: React.FC<{ order: CustomerOrder }> = ({ order }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CustomerOrderItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [preview, setPreview] = useState<ReorderPreview | null>(null);

  const submitReorder = async () => {
    setReordering(true);
    try {
      const res = await customerDocumentsService.reorder(order.id);
      toast({
        title: 'Reorder sent',
        description: `We sent your request to the business${res.order_number ? ` (draft order ${res.order_number})` : ''}. They'll confirm the price and availability.`,
      });
      setPreview(null);
    } catch (err) {
      toast({ title: 'Could not reorder', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setReordering(false);
    }
  };

  const orderAgain = async () => {
    setReordering(true);
    try {
      // Check current prices first — if anything changed, let the customer review before committing.
      const pv = await customerDocumentsService.reorderPreview(order.id);
      if (pv.changed > 0) { setPreview(pv); setReordering(false); }
      else { await submitReorder(); }
    } catch (err) {
      toast({ title: 'Could not reorder', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
      setReordering(false);
    }
  };

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && items === null) {
      setLoading(true);
      try {
        const detail = await customerDocumentsService.getOrderDetail(order.id);
        setItems(detail.items);
      } catch (err) {
        toast({ title: 'Could not load order', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
        setOpen(false);
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <Card className="dashboard-card overflow-hidden">
      <button type="button" onClick={toggle} className="flex w-full items-center gap-3 p-3 text-left hover:bg-muted/20 transition-colors">
        {open ? <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />}
        <Package className="h-4 w-4 text-primary shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium truncate">Order {order.order_number ?? order.id.slice(0, 8)}</div>
          <div className="text-[11px] text-muted-foreground">{fmtDate(order.created_at)} · {money(order.total, order.currency)}</div>
        </div>
        <span className={`shrink-0 text-[10px] capitalize ${statusTone(order.status)}`}>{ORDER_STATUS_LABEL[order.status]}</span>
        <span className={`shrink-0 text-[10px] capitalize ${statusTone(order.payment_status)}`}>{PAYMENT_LABEL[order.payment_status]}</span>
      </button>
      {open && (
        <div className="border-t border-border/50 px-3 py-2">
          {loading ? (
            <div className="py-4 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
          ) : !items || items.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">No line items recorded for this order.</p>
          ) : (
            <div className="table-scroll">
            <table className="w-full text-sm">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-1.5 text-left font-medium">Item</th>
                  <th className="py-1.5 text-right font-medium">Qty</th>
                  <th className="py-1.5 text-right font-medium">Unit</th>
                  <th className="py-1.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} className="border-t border-border/30">
                    <td className="py-1.5 pr-2">
                      <div className="truncate">{it.description || 'Item'}</div>
                      {it.quantity_delivered > 0 && it.quantity_delivered < it.quantity && (
                        <div className="text-[10px] text-amber-400">{it.quantity_delivered} of {it.quantity} delivered</div>
                      )}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{it.quantity}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(it.unit_price, order.currency)}</td>
                    <td className="py-1.5 text-right tabular-nums font-medium">{money(it.line_total, order.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {preview ? (
            <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs space-y-1">
              <div className="font-medium">Some prices changed since your last order:</div>
              {preview.lines.filter((l) => l.changed).map((l, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span className="truncate">{l.description || 'Item'}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className="line-through text-muted-foreground">{money(l.old_unit_price, order.currency)}</span>
                    {' → '}<span className="font-medium">{money(l.new_unit_price, order.currency)}</span>
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between gap-2 pt-1.5">
                <span className="text-muted-foreground">New total {money(preview.total, order.currency)}</span>
                <span className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" className="h-7" disabled={reordering} onClick={() => setPreview(null)}>Cancel</Button>
                  <Button size="sm" className="h-7" disabled={reordering} onClick={submitReorder}>
                    {reordering ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : null}Confirm reorder
                  </Button>
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex justify-end">
              <Button size="sm" variant="outline" disabled={reordering} onClick={orderAgain}>
                {reordering ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Repeat className="h-3.5 w-3.5 mr-1" />}
                Order again
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
