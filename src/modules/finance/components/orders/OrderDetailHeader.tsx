import React from 'react';
import { Link } from 'react-router-dom';
import { FINANCE_BASE } from '@/modules/finance/routes';
import {
  ShoppingCart, Truck, FileText, PackageCheck, ChevronDown, MoreHorizontal, CheckCircle2, Pencil,
  Package, ArrowDownLeft, ArrowUpRight, Send, RotateCcw, PackagePlus, Link2, Layers, Eye, EyeOff,
} from 'lucide-react';
import { customerLinkMenuActions } from '@/modules/finance/components/customerLinkActions';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { DialogHeader, DialogTitle, DialogDescription } from '@/components/core/ui/dialog';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/core/ui/dropdown-menu';
import { formatMoney } from '@/modules/finance/services/financeService';
import { OrderLinkPicker } from '@/modules/finance/components/OrderLinkPicker';
import { formatDate } from '@/utils/datetime';
import { ORDER_STATUS_LABEL, ORDER_PAYMENT_LABEL, type OrderStatus } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';
import { MenuGroup, type OrderFilingKind } from '@/modules/finance/components/orders/orderShared';

/** A heading inside the order's Actions menu. That menu spans four kinds of work — money, fiscal
 *  documents, fulfilment, editing — and read as one flat list of thirteen verbs it was scanned end
 *  to end every time. Headings ONLY: no entry carries a second explanatory line, because a menu is
 *  a list of verbs and what an action means belongs in the panel it opens (or its tooltip). */
const HeaderFact: React.FC<{ label: string; htmlFor?: string; children: React.ReactNode }> = ({ label, htmlFor, children }) => (
  <div className="min-w-0 space-y-1 border-l border-hairline pl-3">
    <dt className="text-xs text-muted-foreground">{htmlFor ? <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">{label}</Label> : label}</dt>
    <dd className="break-words text-sm text-foreground">{children}</dd>
  </div>
);

export const OrderDetailHeader: React.FC<{ d: OrderDetail }> = ({ d }) => {
  const {
    uid, toast, realEstate, navigate, financeBase, loading, order, fin, saving, setExpenseOpen,
    setExpensePrefill, setLinkExpenseOpen, setPayInOpen, editing, handoff, partyName,
    DERIVED_ORDER_STATUSES, changeStatus, filedUnder, filingKind, filingValue, fileOrderUnder,
    changeFilingKind, sourceQuoteNumber, coversValue, linkToCustomer, orderSupplierPrefill, editable,
    pnlExcluded, togglePnlExclusion, draftInvoice, cancellable, markAllDelivered, startEdit,
    createSalesDocument, receiveWarehouse, setSaveTemplateOpen, startReorder, coverShortfall,
    sendToSupplierInApp, sendToSupplier, outstanding, salesDocKind, canIssueSalesDoc, salesDocumentItems,
    canSendInApp, canEmailSupplier, canReceiveIntoWarehouse, canCoverShortfall, canOpenDispatch,
    setReceiving, creditableInvoiceId, canMarkCompleted, hasFulfilmentActions, party, payStatus,
  } = d;
  return (
    <DialogHeader className="space-y-0 pr-8 text-left">
      <div className="flex items-start gap-x-4 pb-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          {/* The direction of the trade, said once more in a glyph: a sale goes out of the
              basket, a purchase arrives as goods. */}
          {order?.order_type === 'purchase' ? <Package className="h-5 w-5" /> : <ShoppingCart className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
          <DialogTitle>Order {order?.order_number ?? order?.id.slice(0, 8)}</DialogTitle>
          {order && (
            <Badge variant={payStatus === 'paid' ? 'success' : payStatus === 'partial' ? 'warning' : 'neutral'}>{ORDER_PAYMENT_LABEL[payStatus]}</Badge>
          )}
          {pnlExcluded && <Badge variant="neutral" title="Left out of P&L, cash, receivable and payable totals">Excluded from P&amp;L</Badge>}
          {order && !loading && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {order.order_type === 'sales' && draftInvoice ? (
              <Button asChild size="sm"><Link to={`${financeBase}/invoices/${draftInvoice.id}`}><FileText className="h-4 w-4" /> Review and issue invoice</Link></Button>
            ) : canIssueSalesDoc && (
              <Button size="sm" disabled={saving} onClick={() => void createSalesDocument()}><FileText className="h-4 w-4" /> Create {salesDocKind === 'receipt' ? 'receipt' : 'invoice'}</Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={saving}>
                  <MoreHorizontal className="h-3.5 w-3.5 mr-1" /> Actions <ChevronDown className="h-3.5 w-3.5 ml-1" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {/* Grouped by the KIND of work, in the order an order moves through them:
                    money → the documents it produces → getting the goods there → editing and
                    reuse. One line per item, no explanatory second line: a menu is a list of
                    verbs. What the action means belongs in the panel it opens, or in its
                    tooltip — the direction here, for instance, is already carried by the arrow
                    and its colour. */}
                <MenuGroup>Money</MenuGroup>
                {/* The order's own settlement: a sale is settled by the customer paying us, a
                    purchase by us paying the supplier. Same action, opposite direction — the
                    label followed the sales case on both and so read as a lie on a purchase. */}
                <DropdownMenuItem onClick={() => setPayInOpen({ amount: outstanding > 0.005 ? outstanding : undefined })}>
                  {order.order_type === 'purchase'
                    ? <ArrowUpRight className="h-3.5 w-3.5 mr-2 text-[hsl(var(--text-failed))]" />
                    : <ArrowDownLeft className="h-3.5 w-3.5 mr-2 text-foreground" />}
                  Record payment
                </DropdownMenuItem>
                {/*
                  * A cost booked against this order. On a sales order that is the cost side of
                  * the sale (goods bought in, transport); on a purchase order it is the
                  * supplier's own bill and every extra that rides along with the goods —
                  * freight, customs, an installer, a second supplier on the same job. An order
                  * holds MANY expenses (`supplier_bills.order_id` is not unique), so this stays
                  * available after the first one exists — hence the label counts.
                  */}
                <DropdownMenuItem onClick={() => { setExpensePrefill(orderSupplierPrefill()); setExpenseOpen(true); }}>
                  <ArrowUpRight className="h-3.5 w-3.5 mr-2 text-[hsl(var(--text-failed))]" />
                  Add {(fin?.supplierBills.length ?? 0) > 0 ? 'another expense' : 'expense'}
                </DropdownMenuItem>
                {/* The same link, for a cost that is ALREADY booked — the transport invoice that
                    landed a week after the goods, or anything sitting in the Inbox that was
                    added to Expenses on its own. Without this the link could only ever be
                    written at the moment the expense was created. */}
                <DropdownMenuItem onClick={() => setLinkExpenseOpen(true)}>
                  <Link2 className="h-3.5 w-3.5 mr-2 text-muted-foreground" /> Attach an existing expense
                </DropdownMenuItem>
                {/* "Pay from account credit" was here. Money received now lands on what is owed
                    by itself, so an order with the customer's cash available against it is
                    already settled by the time this menu opens — and asking the operator to
                    apply it by hand was the whole complication we removed. */}
                {salesDocumentItems}
                {hasFulfilmentActions && (
                  <>
                    <DropdownMenuSeparator />
                    <MenuGroup>Fulfilment</MenuGroup>
                    {/* In-app first when the supplier is on the platform (claimed identity); the
                        email PDF stays as the universal fallback. Once handed off, neither shows —
                        the round-trip status in the header is the record. */}
                    {canSendInApp && (
                      <DropdownMenuItem onClick={sendToSupplierInApp}>
                        <Send className="h-3.5 w-3.5 mr-2 text-primary" />
                        Send in-app{handoff?.supplierWorkspaceName ? ` to ${handoff.supplierWorkspaceName}` : ''}
                      </DropdownMenuItem>
                    )}
                    {canEmailSupplier && (
                      <DropdownMenuItem onClick={sendToSupplier}>
                        <Send className="h-3.5 w-3.5 mr-2" /> {handoff?.available ? 'Email to supplier (PDF)' : 'Send to supplier'}
                      </DropdownMenuItem>
                    )}
                    {/* Part of a delivery. Without this the only stock-moving action was
                        all-or-nothing, so a half delivery was recorded with the "Delivered"
                        editor — which moves nothing and made the three-way match read as
                        received. */}
                    {canReceiveIntoWarehouse && (
                      <DropdownMenuItem onClick={() => setReceiving(true)}>
                        <PackageCheck className="h-3.5 w-3.5 mr-2" /> Receive goods (part or all)…
                      </DropdownMenuItem>
                    )}
                    {canReceiveIntoWarehouse && (
                      <DropdownMenuItem onClick={receiveWarehouse}>
                        <PackageCheck className="h-3.5 w-3.5 mr-2" /> Receive everything outstanding
                      </DropdownMenuItem>
                    )}
                    {canCoverShortfall && (
                      <DropdownMenuItem onClick={coverShortfall}>
                        <PackagePlus className="h-3.5 w-3.5 mr-2 text-primary" /> Cover shortfall from suppliers
                      </DropdownMenuItem>
                    )}
                    {canOpenDispatch && (
                      <DropdownMenuItem onClick={() => navigate('/warehouse?tab=dispatch')}>
                        <Truck className="h-3.5 w-3.5 mr-2" /> Dispatch board
                      </DropdownMenuItem>
                    )}
                    {/* A return had no entry point from the order at all: `createCreditNote`
                        requires an invoiceId, and the only way in was the invoice screen or
                        the global Credit Notes tab. This opens the order's own issued invoice,
                        where the dialog (and the goods-back step) already live. */}
                    {creditableInvoiceId && (
                      <DropdownMenuItem onClick={() => navigate(`${FINANCE_BASE}/invoices/${creditableInvoiceId}?action=credit_note`)}>
                        <RotateCcw className="h-3.5 w-3.5 mr-2" /> Credit note / return
                      </DropdownMenuItem>
                    )}
                    {/* Derived from the delivered quantities; setting it here is reverted by
                        the next delivery edit. Marks every line delivered instead, which is
                        what 'completed' actually means and what the derivation reads. */}
                    {canMarkCompleted && (
                      <DropdownMenuItem onClick={() => void markAllDelivered()}>
                        <CheckCircle2 className="h-3.5 w-3.5 mr-2" /> Mark completed
                      </DropdownMenuItem>
                    )}
                  </>
                )}
                {order.status !== 'draft' && (
                  <>
                    <DropdownMenuSeparator />
                    <MenuGroup>Share</MenuGroup>
                    {customerLinkMenuActions('order', order.id, `${order.order_type === 'purchase' ? 'Purchase Order' : 'Order'} ${order.order_number ?? ''}`.trim(), toast,
                      order.order_type === 'purchase' ? 'supplier' : 'customer').map((a) => (
                      <DropdownMenuItem key={a.label} onClick={a.onSelect}>
                        {a.icon && <a.icon className="h-3.5 w-3.5 mr-2" />}{a.label}
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
                <DropdownMenuSeparator />
                <MenuGroup>Edit &amp; reuse</MenuGroup>
                {editable && !editing && (
                  <DropdownMenuItem onClick={startEdit}>
                    <Pencil className="h-3.5 w-3.5 mr-2" /> Edit items
                  </DropdownMenuItem>
                )}
                {/* One action, not two. "Re-order" and "Duplicate order" differed only in which
                    prices the copy carried — same items, same party, same everything else — so
                    the choice belongs inside the form as a toggle, not as two menu entries the
                    operator has to tell apart. It also no longer writes a draft just to show
                    you one: nothing is saved until you save. */}
                <DropdownMenuItem onClick={startReorder}>
                  <RotateCcw className="h-3.5 w-3.5 mr-2" /> Order again
                </DropdownMenuItem>
                {/* The named, reusable version of the same idea (#322): the basket without the
                    party, kept in the template library for any future order. */}
                <DropdownMenuItem onClick={() => setSaveTemplateOpen(true)}>
                  <Layers className="h-3.5 w-3.5 mr-2" /> Save as template
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void togglePnlExclusion()}>
                  {pnlExcluded ? <Eye className="h-3.5 w-3.5 mr-2" /> : <EyeOff className="h-3.5 w-3.5 mr-2" />}
                  {pnlExcluded ? 'Include in P&L' : 'Exclude from P&L'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          )}
          </div>
          <DialogDescription className="sr-only">Order form.</DialogDescription>
          <p className="text-sm text-muted-foreground">
            {order?.order_type === 'purchase' ? 'Purchase Order' : 'Sales Order'}
            {order && ` · ${formatDate(order.created_at)}`}
          </p>
        </div>
      </div>
      {order && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-6 gap-y-4 border-b border-hairline py-4">
          {party && (
            <HeaderFact label={party.role === 'customer' ? 'Customer' : 'Supplier'}>
              <Link to={`/crm/${party.kind === 'company' ? 'companies' : 'contacts'}/${party.id}`}
                className="font-medium text-primary hover:underline">
                {partyName ?? 'Open CRM record'}
              </Link>
            </HeaderFact>
          )}
          <HeaderFact label="Order Total">
            <span className="font-semibold tabular-nums">{formatMoney(Number(order.total), order.currency)}</span>
          </HeaderFact>
          {fin && order.status !== 'cancelled' && (
            <HeaderFact label={outstanding < -0.005 ? 'Overpaid' : order.order_type === 'sales' ? 'Still to Collect' : 'Still to Pay'}>
              <span className={`font-semibold tabular-nums ${outstanding > 0.005 && order.order_type === 'purchase' ? 'text-[hsl(var(--text-failed))]' : Math.abs(outstanding) > 0.005 ? 'text-primary' : ''}`}>
                {formatMoney(Math.abs(outstanding), order.currency)}
              </span>
            </HeaderFact>
          )}
          {order.source_quote_id && (
            <HeaderFact label="Quote">
              <Link to={`/quotes/manage/${order.source_quote_id}`} className="font-medium text-primary hover:underline">
                {sourceQuoteNumber ?? 'Open quote'}
              </Link>
            </HeaderFact>
          )}
          {order.order_type === 'purchase' && (order.paired_order_id || order.supplier_status) && (
            <HeaderFact label="Supplier Status">
              {order.supplier_status === 'shipped' ? 'Shipped'
                : order.supplier_status === 'acknowledged' ? `Acknowledged${order.supplier_eta ? ` · ETA ${order.supplier_eta}` : ''}`
                  : 'Sent in-app, awaiting acknowledgement'}
            </HeaderFact>
          )}
          <HeaderFact label="Status" htmlFor={`${uid}-status`}>
            {/* Only the statuses a person owns: the fulfilled ones are derived from delivered quantities. */}
            <Select value={order.status} onValueChange={(v: any) => changeStatus(v)}>
              <SelectTrigger id={`${uid}-status`} className="h-8 text-xs" disabled={saving || loading}><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[])
                  .filter((st) => st === order.status || !DERIVED_ORDER_STATUSES.has(st))
                  .filter((st) => st !== 'cancelled' || cancellable)
                  .map((st) => <SelectItem key={st} value={st}>{ORDER_STATUS_LABEL[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </HeaderFact>
          <HeaderFact label="Order For" htmlFor={`${uid}-filing-kind`}>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={filingKind} onValueChange={(v) => changeFilingKind(v as OrderFilingKind)}>
                <SelectTrigger id={`${uid}-filing-kind`} className="h-8 text-xs" disabled={saving || loading}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">General</SelectItem>
                  <SelectItem value="project">Project</SelectItem>
                  <SelectItem value="trip">Trip</SelectItem>
                  {(realEstate || filedUnder === 'property') && <SelectItem value="property">Property</SelectItem>}
                </SelectContent>
              </Select>
              {filingKind !== 'general' && (
                <OrderLinkPicker key={filingKind}
                  workspaceId={order.workspace_id}
                  value={filingValue}
                  onChange={(v) => void fileOrderUnder(v)}
                  currency={order.currency}
                  allowProject={filingKind === 'project'}
                  allowTrip={filingKind === 'trip'}
                  allowProperty={filingKind === 'property'}
                  allowCustomer={false}
                  allowMerge={false}
                  allowCostOf={false}
                  compact
                  disabled={saving}
                />
              )}
            </div>
          </HeaderFact>
          {/* Who this purchase was bought FOR. A sale IS the customer's order, so purchases only. */}
          {order.order_type === 'purchase' && (
            <HeaderFact label="For Customer" htmlFor={`${uid}-covers-value`}>
              <OrderLinkPicker id={`${uid}-covers-value`}
                workspaceId={order.workspace_id}
                value={coversValue}
                onChange={(v) => void linkToCustomer(v)}
                currency={order.currency}
                allowProject={false}
                allowCustomer
                allowRaiseCustomerOrder
                allowMerge={false}
                allowCostOf={false}
                compact
                disabled={saving}
              />
            </HeaderFact>
          )}
        </dl>
      )}
    </DialogHeader>
  );
};
