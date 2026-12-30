import React from 'react';
import { Link } from 'react-router-dom';
import { mydataExemptionLabel } from '@/lib/mydataExemptionCategories';
import {
  FileCheck2, Loader2, Plus, Trash2, FileText, Receipt, PackageCheck, ChevronDown, MoreVertical,
  Pencil, Package, Building2, AlertTriangle, MessageSquare, ShieldCheck, Percent, TrendingUp, Wallet,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { LineIdentityPicker } from '@/components/business/lines/LineIdentityPicker';
import { PriceLookupDrawer } from '@/components/features/pricing/PriceLookupDrawer';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { TabsContent } from '@/components/core/ui/tabs';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/core/ui/dropdown-menu';
import { formatMoney, VAT_CATEGORIES } from '@/modules/finance/services/financeService';
import { MoneyInput } from '@/components/core/ui/money-input';
import { unitSuffix } from '@/lib/units';
import { formatDate } from '@/utils/datetime';
import { ordersService, type Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';
import { UNIT_OPTIONS, variantUnitCode, blankLine } from '@/modules/finance/components/orders/orderShared';

export const OrderDetailsTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    categories, uid, toast, navigate, financeBase, items, fin, saving, setPayInOpen, editing, setEditing,
    addingLines, editItems, setEditItems, priceLookupLine, setPriceLookupLine, supplierNames,
    setSupplierPick, setStockPick, setLineEdit, linePurchases, setDeliveredEdit, deliveredValue,
    setVatExemptPick, partyVatExemption, lineAssets, lineAssetsFailed, setCertificateAsset,
    setWarrantyPick, productNames, supExposure, supExposureFailed, profitPos, profitAllocs,
    setAllocateOpen, undoAllocation, saveMeta, coveredBy, setActiveTab, covers, supplierOwedAfterCover,
    setLineDelivered, openLinePayment, editable, soldLockedReason, linesEditable, draftInvoice,
    canAddLines, startAddLines, startEdit, setEditItem, saveItems, isSalesOrder, lineWarranty,
    deliveryLocked, costFindings, orderMargin, discountTotal, orderDiscountAmount, outstanding,
    supplierOwedById, coverPaid, coverSettlementUnknown,
  } = d;
  return (
    <TabsContent value="details" className="mt-3 space-y-4">

    {/* Realised cash on the order — money actually received minus money actually paid out.
        (Distinct from the order's Profit-margin above, which is revenue − cost on the lines.) */}
    {fin && (
      // A purchase order has ONE cash fact: what we have paid the supplier so far. There is
      // no money-in half to show and therefore nothing to net it against — "Received" and
      // "Net cash (in − out)" were two more permanent zeros restating the same figure.
      // The money-in card still appears if cash in somehow exists on the order, because a
      // figure that is really there must not be hidden by a label decision.
      <div className={`grid gap-2 ${isSalesOrder ? 'grid-cols-3' : fin.received > 0.005 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {(isSalesOrder || fin.received > 0.005) && (
          <div className="rounded-md border border-border/60 p-2">
            <div className="text-xs text-muted-foreground">{isSalesOrder ? 'Received' : 'Money Back'}</div>
            <div className="text-sm font-semibold text-foreground">{formatMoney(fin.received, order.currency)}</div>
          </div>
        )}
        <div className="rounded-md border border-border/60 p-2">
          <div className="text-xs text-muted-foreground">{isSalesOrder ? 'Paid to Suppliers' : 'Paid to Supplier'}</div>
          <div className="text-sm font-semibold text-[hsl(var(--text-failed))]">{formatMoney(fin.paid_out + coverPaid, order.currency)}</div>
          {/* Named, not folded in silently: the cash left on a different order and the
              operator has to be able to find it. */}
          {coverPaid > 0.005 && (
            <div className="text-[10px] text-muted-foreground">
              {fin.paid_out > 0.005 ? `${formatMoney(coverPaid, order.currency)} of it on ` : 'on '}
              {coveredBy.length === 1 ? (coveredBy[0].order_number ?? 'the covering purchase order') : `${coveredBy.length} covering purchase orders`}
            </div>
          )}
        </div>
        {isSalesOrder && (
          <div className="rounded-md border border-border/60 p-2">
            <div className="text-xs text-muted-foreground flex items-center gap-1">
              Net cash (in − out)
              <span title="What this order has left in the bank: money in less money out. Not profit — it still contains VAT you owe the tax office, and any of the customer's money that is not settled against anything.">ⓘ</span>
            </div>
            {/* Netting the two figures SHOWN here keeps the row internally consistent — a
                net cash that disagrees with the two halves printed next to it is how the
                last settlement bug read. (The service used to expose a ready-made
                `profit: received - paid_out` that missed the covering order's cash; it has
                been deleted rather than renamed, so there is nothing left to render.) */}
            <div className={`text-sm font-semibold ${fin.received - fin.paid_out - coverPaid >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatMoney(fin.received - fin.paid_out - coverPaid, order.currency)}</div>
          </div>
        )}
      </div>
    )}

    {/* The "apply this customer's credit" banner used to live here. Money received now lands
        on what is owed by itself (`auto_allocate_workspace`), so there is nothing left for
        an operator to notice and apply — an order with cash available against it is simply
        already settled by the time this panel renders. */}
    {/* Classification + expected payment — settable before the order is invoiced so it shows
        a category and ages in Receivables/Payables (both carry onto the invoice/bill). */}
    <div className="flex flex-wrap items-end gap-4 rounded-md border border-hairline bg-muted/20 px-3 py-2">
      <div className="space-y-1">
        <Label htmlFor={`${uid}-category-id`} className="text-xs text-muted-foreground">Category</Label>
        <Select value={order.category_id ?? 'none'} onValueChange={(v) => void saveMeta({ categoryId: v === 'none' ? null : v })} disabled={saving}>
          <SelectTrigger id={`${uid}-category-id`} className="h-8 w-52 text-xs"><SelectValue placeholder="No category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No category</SelectItem>
            {/* Keep a since-deactivated category selectable so its value doesn't render blank. */}
            {order.category_id && !categories.some((c) => c.id === order.category_id) && (
              <SelectItem value={order.category_id}>Current Category (Inactive)</SelectItem>
            )}
            {categories.filter((c) => c.kind === (order.order_type === 'sales' ? 'income' : 'expense') || c.kind === 'both').map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${uid}-expected-payment-date`} className="text-xs text-muted-foreground">Expected Payment Date</Label>
        <Input id={`${uid}-expected-payment-date`} type="date" className="h-8 w-44 text-xs" value={order.expected_payment_date ?? ''} disabled={saving}
          onChange={(e) => void saveMeta({ expectedPaymentDate: e.target.value || null })} />
      </div>
      {/* A pre-order (draft) only surfaces in Receivables/Payables once real cash has moved on
          it — so an expected date on a deposit-less pre-order won't age yet. Say so. */}
      {order.status === 'draft' && (fin?.received ?? 0) === 0 && (fin?.paid_out ?? 0) === 0 ? (
        <p className="text-xs text-primary max-w-xs">This pre-order appears in Receivables/Payables once a deposit is recorded — until then the expected date won’t age.</p>
      ) : (
        <p className="text-xs text-muted-foreground max-w-xs">Un-invoiced orders age in Receivables/Payables against the expected payment date.</p>
      )}
    </div>

    {/* Where this order came from. `create_order_from_thread_intake` has stamped the
        conversation on every order it raised and nothing ever showed it, so the customer
        exchange that produced the order was unreachable from the order itself — the same
        write-only-link shape as "Covered by". */}
    {order.source_thread_id && (
      <div className="rounded-md border border-hairline bg-muted/20 px-3 py-2">
        <span className="text-xs text-muted-foreground">Raised From</span>
        <div className="mt-1">
          <Link to={`/inbox?thread=${order.source_thread_id}`} className="text-xs hover:underline">
            <MessageSquare className="mr-1 inline h-3 w-3 text-muted-foreground" />
            <span className="font-medium">the customer conversation</span>
          </Link>
        </div>
      </div>
    )}

    {/* The forward view, from the purchase side: the customer order this was bought to
        serve. The header picker SETS it; this states it as a link, because "which sale is
        this for" is only useful if you can open that sale. Mirrors "Covered by" below. */}
    {order.order_type === 'purchase' && covers && (
      <div className="rounded-md border border-hairline bg-muted/20 px-3 py-2">
        <span className="text-xs text-muted-foreground">Bought For</span>
        <div className="mt-1">
          <Link to={`${financeBase}/orders/${covers.id}`} className="text-xs hover:underline">
            <span className="font-medium">{covers.order_number ?? covers.id.slice(0, 8)}</span>
            <span className="text-muted-foreground"> · {covers.status} · {formatMoney(Number(covers.total), covers.currency)}</span>
          </Link>
        </div>
      </div>
    )}

    {order.order_type === 'purchase' && (order.supplier_reference || order.supplier_document_path) && (
      <div className="rounded-md border border-hairline bg-muted/20 px-3 py-2">
        <span className="text-xs text-muted-foreground">Supplier&apos;s Document</span>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          {order.supplier_reference && <span className="font-medium">Proforma {order.supplier_reference}</span>}
          {order.supplier_document_date && <span className="text-muted-foreground">{formatDate(order.supplier_document_date)}</span>}
          {order.supplier_document_path && (
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={async () => {
                try {
                  const url = await ordersService.supplierDocumentUrl(order);
                  if (url) window.open(url, '_blank', 'noopener');
                } catch (err) {
                  toast({ title: 'Could not open the document', description: (err as Error).message, variant: 'destructive' });
                }
              }}
            >
              <FileText className="mr-1 inline h-3 w-3" />{order.supplier_document_name ?? 'Open document'}
            </button>
          )}
        </div>
      </div>
    )}

    {!editing ? (
      <>
        {linesEditable && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {soldLockedReason ?? 'Open the three dots on a line to change its details, price or cost.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {canAddLines && <Button size="sm" variant="outline" onClick={startAddLines} disabled={saving}><Plus className="h-3.5 w-3.5" /> Add lines</Button>}
              {editable && (
                <Button size="sm" variant="outline" onClick={startEdit} disabled={saving}>
                  <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit items
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="rounded-md border border-hairline overflow-x-auto">
          {/* On a PURCHASE order the price paid IS the cost, so Cost and Cost total repeat
              Price and Net verbatim and Profit is 0 by construction — three columns that
              can only ever restate the two beside them. Margin belongs to a sale. */}
          <div className={`grid ${isSalesOrder ? 'grid-cols-[minmax(240px,1.7fr)_44px_52px_150px_82px_92px_84px_94px_88px_84px_96px]' : 'grid-cols-[minmax(240px,1.7fr)_44px_52px_150px_82px_92px_84px_96px]'} gap-2 bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground ${isSalesOrder ? 'min-w-[1080px]' : 'min-w-[800px]'}`}>
            <span>Item</span><span className="text-right">Qty</span><span>Unit</span><span className="text-right">Delivered</span><span className="text-right" title={isSalesOrder ? 'Sell price per unit (excl. VAT)' : 'Cost per unit — what we pay the supplier (excl. VAT)'}>{isSalesOrder ? 'Price' : 'Cost/unit'}</span><span className="text-right" title="Net = price × qty (excl. VAT)">Net</span>{isSalesOrder && <><span className="text-right" title="Cost per unit — what this costs us">Cost</span><span className="text-right" title="Cost total = cost/unit × qty">Cost total</span><span className="text-right" title="Profit = net − cost total (excl. VAT)">Profit</span></>}<span className="text-right" title="VAT amount on this line">VAT</span><span className="text-right" title="Total = net + VAT">Total</span>
          </div>
          {items.map((it) => {
            const gross = Number(it.net_value) + Number(it.vat_amount);
            const unitLabel = it.measurement_unit_code ? unitSuffix(it.measurement_unit_code) : '—';
            const supName = it.supplier_company_id ? supplierNames.get(it.supplier_company_id) : undefined;
            const lineCost = it.unit_cost != null ? Number(it.unit_cost) * Number(it.quantity) : null;
            const lineProfit = lineCost != null ? Number(it.net_value) - lineCost : null;
            const del = Number(it.quantity_delivered); const q = Number(it.quantity);
            const delTone = del >= q && q > 0 ? 'text-foreground' : del > 0 ? 'text-primary' : 'text-muted-foreground';
            // What this line's supplier is still owed, AFTER a covering purchase order is
            // taken into account. `?? 1` keeps the button for a supplier the rollup does not
            // know about — an unknown is not a settlement.
            const lineSupplierOwed = it.supplier_company_id ? (supplierOwedById.get(it.supplier_company_id) ?? 1) : 1;
            // Settled BY that purchase order rather than by cash on this sale. Worth naming
            // on the line: this order's own ledger shows nothing, so saying nothing here
            // reads as "the supplier has not been paid".
            const linePaidOnPo = lineSupplierOwed <= 0.005
              ? coveredBy.find((c) => c.supplier_company_id === it.supplier_company_id) ?? null
              : null;
            // What this line still needs from an operator. Every per-line control now lives
            // behind the row's ⋮ menu, so the ONE thing the collapsed row still has to say
            // is "there is something wrong in here" — otherwise a blocking gap (a 0% line
            // with no myDATA exemption cause refuses to invoice; a stock line with no
            // product is skipped by receive_order_into_warehouse) is discovered as a red
            // toast long after the operator moved on.
            const supplierPurchases = isSalesOrder && it.supplier_company_id
              ? coveredBy.filter((c) => c.supplier_company_id === it.supplier_company_id) : [];
            const bought = linePurchases.get(it.id);
            const worth = del > 0 ? deliveredValue?.get(it.id) : undefined;
            const needsCatalogLink = !!it.update_warehouse && !it.product_id;
            const needsVatReason = isSalesOrder && Number(it.vat_percent ?? 0) === 0
              && it.vat_exemption_category == null && partyVatExemption == null;
            const lineNeedsAttention = needsCatalogLink || needsVatReason || (isSalesOrder && lineAssetsFailed);
            const warranty = isSalesOrder && !lineAssetsFailed ? lineWarranty(it) : null;
            const hasVatCause = it.vat_exemption_category != null || partyVatExemption != null;
            /**
             * What is TRUE about this line, as opposed to what can be DONE to it. These
             * used to be menu items, which made every fact look like a button and buried
             * the four real actions among eight rows of state. They render as plain text
             * under a heading instead — nothing to click, and the ones that need attention
             * carry the same amber the trigger's dot does.
             */
            const lineDetails: Array<{ text: string; warn?: boolean }> = [];
            if (needsCatalogLink) {
              lineDetails.push({ text: 'Not in the catalog — this line will not be stocked when the order is received.', warn: true });
            } else if (!it.update_warehouse) {
              lineDetails.push({ text: 'Off-warehouse — this line does not move stock.' });
            } else if (it.product_id) {
              lineDetails.push({ text: `In the catalog as ${productNames.get(it.product_id) ?? 'a linked product'}.` });
            }
            if (isSalesOrder && Number(it.vat_percent ?? 0) === 0) {
              if (it.vat_exemption_category != null) {
                lineDetails.push({ text: `0% VAT · myDATA cause ${it.vat_exemption_category}${mydataExemptionLabel(it.vat_exemption_category) ? ` — ${mydataExemptionLabel(it.vat_exemption_category)}` : ''}.` });
              } else if (partyVatExemption != null) {
                lineDetails.push({ text: `0% VAT · myDATA cause ${partyVatExemption}, inherited from the customer's record.` });
              } else {
                lineDetails.push({ text: '0% VAT with no exemption cause — myDATA requires one, so this order cannot be invoiced yet.', warn: true });
              }
            }
            if (isSalesOrder && lineAssetsFailed) {
              lineDetails.push({ text: 'Warranty unknown — the installed-base read failed. Reload the order.', warn: true });
            } else if (warranty) {
              lineDetails.push({ text: `Under warranty until ${formatDate(warranty.ends_on)}.` });
            } else if (isSalesOrder && lineAssets.has(it.id)) {
              lineDetails.push({ text: 'Registered in the customer\u2019s installed base, with no warranty cover.' });
            }
            if (linePaidOnPo) {
              lineDetails.push({ text: `Supplier cost settled on ${linePaidOnPo.order_number ?? 'the covering purchase order'}.` });
            }
            return (
            <div key={it.id} className={`grid ${isSalesOrder ? 'grid-cols-[minmax(240px,1.7fr)_44px_52px_150px_82px_92px_84px_94px_88px_84px_96px]' : 'grid-cols-[minmax(240px,1.7fr)_44px_52px_150px_82px_92px_84px_96px]'} gap-2 border-t border-hairline px-3 py-1.5 text-sm items-center ${isSalesOrder ? 'min-w-[1080px]' : 'min-w-[800px]'}`}>
              <span className="min-w-0 flex items-start gap-1.5">
                {/*
                  * Everything the line used to say in a strip of chips under its
                  * description. Five of them rendered at once (catalog, supplier, VAT
                  * cause, warranty, supplier payment) turned a one-line row into a
                  * three-line paragraph and made the table unreadable at any real line
                  * count.
                  */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" title="Line actions"
                      className="relative mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                      <MoreVertical className="h-3.5 w-3.5" />
                      {lineNeedsAttention && (
                        <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-[hsl(var(--accent-text))]" />
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-72">
                    {/* ACTIONS — verbs only, and always the same four rows in the same
                        order regardless of the line's state. The label changes with the
                        state ("Link a catalog product" vs "Stock handling"); the row does
                        not move, so the menu is navigable by muscle memory. */}
                    {linesEditable && (
                      <DropdownMenuItem disabled={saving} onClick={() => setLineEdit(it)}>
                        <Pencil className="h-3.5 w-3.5 mr-2" /> Edit this line
                      </DropdownMenuItem>
                    )}
                    {!deliveryLocked && (
                      <DropdownMenuItem disabled={saving} onClick={() => setDeliveredEdit(it)}>
                        <PackageCheck className="h-3.5 w-3.5 mr-2" /> Enter delivered quantity
                      </DropdownMenuItem>
                    )}
                    {isSalesOrder && outstanding > 0.005 && (
                      <DropdownMenuItem disabled={saving} onClick={() => setPayInOpen({ amount: Math.min(gross, outstanding) })}>
                        <Wallet className="h-3.5 w-3.5 mr-2" /> Record customer payment for this line
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem disabled={saving} onClick={() => setStockPick(it)}>
                      <Package className="h-3.5 w-3.5 mr-2" />
                      {needsCatalogLink ? 'Link a catalog product' : 'Stock handling'}
                    </DropdownMenuItem>
                    {/* myDATA requires an exemption cause on every vatCategory 7/8 line and
                        generate_invoice_from_order refuses without one, so the fix sits
                        beside the fact rather than surfacing as a rejected document. */}
                    {isSalesOrder && Number(it.vat_percent ?? 0) === 0 && (
                      <DropdownMenuItem disabled={saving} onClick={() => setVatExemptPick(it)}>
                        <Percent className="h-3.5 w-3.5 mr-2" />
                        {hasVatCause ? 'Change the VAT exemption cause' : 'Set the VAT exemption cause'}
                      </DropdownMenuItem>
                    )}
                    {/* A sold unit the customer still owns is the installed base's whole
                        subject, and THIS is where an operator knows it. Purchases are
                        excluded — a purchase has no customer to register against. */}
                    {isSalesOrder && !lineAssetsFailed && (
                      <DropdownMenuItem disabled={saving} onClick={() => setWarrantyPick(it)}>
                        <ShieldCheck className="h-3.5 w-3.5 mr-2" />
                        {warranty ? 'Edit the warranty' : 'Register a warranty'}
                      </DropdownMenuItem>
                    )}
                    {isSalesOrder && lineAssets.has(it.id) && (
                      <DropdownMenuItem disabled={saving} onClick={() => setCertificateAsset(lineAssets.get(it.id)!.id)}>
                        <FileCheck2 className="h-3.5 w-3.5 mr-2" /> Issue the warranty certificate
                      </DropdownMenuItem>
                    )}
                    {/* Records a supplier bill + payment on the order. Offered only while
                        this line's supplier is actually owed — once settled, WHERE it was
                        settled is a detail below, not an action to repeat. */}
                    {/* Bought on its own purchase order → pay THAT one; a new expense would book the cost twice. */}
                    {supplierPurchases.filter((c) => (c.outstanding ?? 0) > 0.005).map((c) => (
                      <DropdownMenuItem key={c.id} disabled={saving} onClick={() => {
                        if (c.has_invoice === false) setPayInOpen({ amount: c.outstanding ?? undefined, purchase: c });
                        else navigate(`${financeBase}/orders/${c.id}`);
                      }}>
                        <Receipt className="h-3.5 w-3.5 mr-2" />
                        Mark the supplier paid · {c.order_number} · {formatMoney(c.outstanding ?? 0, c.currency)} due
                      </DropdownMenuItem>
                    ))}
                    {lineCost != null && lineCost > 0.005 && order.order_type === 'sales'
                      && supplierPurchases.length === 0 && lineSupplierOwed > 0.005 && (
                      <DropdownMenuItem disabled={saving} onClick={() => openLinePayment(it)}>
                        <Receipt className="h-3.5 w-3.5 mr-2" /> Mark the supplier paid
                      </DropdownMenuItem>
                    )}
                    {/* DETAILS — read-only. Amber heading because this is where the line
                        says what is wrong with it; the trigger's dot is the same signal
                        collapsed to one pixel. */}
                    {lineDetails.length > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel className="text-xs text-primary">
                          Details
                        </DropdownMenuLabel>
                        <div className="px-2 pb-1.5 space-y-1">
                          {lineDetails.map((d, di) => (
                            <p key={di} className={`text-xs leading-snug ${d.warn ? 'text-primary' : 'text-muted-foreground'}`}>
                              {d.text}
                            </p>
                          ))}
                        </div>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
                <span className="min-w-0">
                  <span className="block truncate">{it.description}</span>
                  {/* #6/#7 — who supplies this line (and therefore who we owe). The one
                      per-line control that stays on the row: it is a standing FACT about
                      the line that the profit and "mark paid" figures beside it depend on,
                      read far more often than it is changed. Only a SALES order mixes
                      suppliers across lines; on a PURCHASE order every line comes from the
                      order's own supplier, already chosen when the order was raised. */}
                  {order.order_type === 'sales' && (
                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5" onClick={() => setSupplierPick({ itemId: it.id, productId: it.product_id ?? null, label: it.description, currentId: it.supplier_company_id ?? null })}>
                      {supName ? <><Building2 className="h-2.5 w-2.5" /> {supName}</> : <><Plus className="h-2.5 w-2.5" /> supplier</>}
                    </button>
                  )}
                </span>
              </span>
              <span className="text-right tabular-nums">{Number(it.quantity)}</span>
              <span className="text-muted-foreground text-xs">{unitLabel}</span>
              {/* Delivered: inline-editable (reads like text, box on hover/focus) + quick menu.
                  Tone: green = fully delivered, amber = partial. Status auto-advances. */}
              {/* #320: this is a PICKING marker and nothing else. It writes
                  quantity_delivered and drives recompute_order_fulfilment; it does not
                  move warehouse stock, because goods may only leave against a fiscal
                  accompanying document (τιμολόγιο / Δελτίο Αποστολής). Saying so on hover
                  matters — this control used to move stock, and an operator who still
                  believes it does will think the warehouse is wrong. */}
              {/* Still disabled on draft/cancelled: deliver_order_line skips status
                  recomputation there, so the cell turned green "3 / 3" with no status
                  change. Reason on hover. */}
              <div className="flex items-center justify-end gap-0.5"
                title={deliveryLocked
                  ? `Deliveries are recorded once the order leaves ${order.status}. Confirm it first.`
                  : 'Picking progress only — this does not move warehouse stock. Stock moves when the goods get their document: issue the invoice, or a Δελτίο Αποστολής from the Dispatch board.'}>
                <Input key={`${it.id}-${it.quantity_delivered}`}
                  className={`h-6 w-16 text-right text-xs px-0.5 tabular-nums border-0 shadow-none bg-transparent rounded hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-1 ${delTone} ${deliveryLocked ? 'opacity-50' : ''}`}
                  type="number" step="any" min="0" max={q} defaultValue={del} disabled={saving || deliveryLocked}
                  onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== del) void setLineDelivered(it.id, v); }} />
                <span className="text-xs text-muted-foreground">/ {q}</span>
                {!deliveryLocked && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button aria-label="Set picked quantity" type="button" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronDown className="h-3 w-3" /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setDeliveredEdit(it)}>Enter delivered quantity…</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void setLineDelivered(it.id, q)}>Mark fully picked</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void setLineDelivered(it.id, Math.ceil(q / 2))}>Mark half picked</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void setLineDelivered(it.id, 0)}>Mark not picked</DropdownMenuItem>
                    {/* The menu says "picked", the column says "Delivered": the column name
                        is the order's fulfilment vocabulary and drives its status, while
                        the verbs are what the click actually does. Naming the action
                        "delivered" is what made operators read it as a dispatch. */}
                  </DropdownMenuContent>
                </DropdownMenu>
                )}
              </div>
              <span className="text-right tabular-nums" title={Number(it.discount_pct) > 0 ? `List ${formatMoney(Number(it.unit_price), order.currency)} · ${Number(it.discount_pct)}% off` : 'Sell price per unit (excl. VAT)'}>
                {Number(it.discount_pct) > 0 && Number(it.quantity) > 0
                  ? formatMoney(Number(it.net_value) / Number(it.quantity), order.currency)
                  : formatMoney(Number(it.unit_price), order.currency)}
              </span>
              <span className="text-right tabular-nums" title="Net = price × qty (excl. VAT, after discount)">{formatMoney(Number(it.net_value), order.currency)}</span>
              {isSalesOrder && (
                <>
                  <span className="text-right tabular-nums text-muted-foreground" title={bought ? `Supplier price on ${bought.order_number ?? 'the purchase order'}` : 'Cost per Unit'}>{bought ? formatMoney(bought.unit_price, order.currency) : it.unit_cost != null ? formatMoney(Number(it.unit_cost), order.currency) : '—'}</span>
                  <span className="text-right tabular-nums text-muted-foreground" title="Cost total — what this line costs us, excl. VAT">
                    {bought ? formatMoney(bought.net, order.currency) : lineCost != null ? formatMoney(lineCost, order.currency) : '—'}
                  </span>
                  <span className={`text-right tabular-nums ${lineProfit == null ? 'text-muted-foreground' : lineProfit >= 0 ? 'text-foreground' : 'text-destructive'}`} title="Profit on this line (excl. VAT) + margin % of net">
                    {lineProfit != null ? formatMoney(lineProfit, order.currency) : '—'}
                    {lineProfit != null && Number(it.net_value) > 0 && (
                      <span className="block text-xs text-muted-foreground">{Math.round((lineProfit / Number(it.net_value)) * 100)}%</span>
                    )}
                  </span>
                </>
              )}
              <span className="text-right tabular-nums text-muted-foreground" title={`VAT ${Number(it.vat_percent ?? 0)}%`}>{formatMoney(Number(it.vat_amount), order.currency)}</span>
              <span className="text-right tabular-nums font-medium" title="Line total incl. VAT (price × qty + VAT)">{formatMoney(gross, order.currency)}</span>
              {bought && (
                <span className="col-span-full pl-6 text-xs tabular-nums text-muted-foreground">
                  Bought {bought.quantity}{it.measurement_unit_code ? ` ${unitLabel}` : ''} × {formatMoney(bought.unit_price, order.currency)} = {formatMoney(bought.net, order.currency)}
                  {bought.vat > 0.005 && <> + {formatMoney(bought.vat, order.currency)} VAT</>}
                  {' · '}supplier total <span className="text-foreground">{formatMoney(bought.net + bought.vat, order.currency)}</span>
                  {bought.order_number && ` · ${bought.order_number}`}
                </span>
              )}
              {worth && (
                <span className="col-span-full pl-6 text-xs tabular-nums text-muted-foreground">
                  Delivered {del}{it.measurement_unit_code ? ` ${unitLabel}` : ''} of {q} · worth <span className="text-foreground">{formatMoney(worth.value, order.currency)}</span>
                  {' · '}{isSalesOrder ? 'customer paid' : 'we paid'} <span className="text-foreground">{formatMoney(worth.paid, order.currency)}</span>
                  {worth.due > 0.005 && <> · <span className="text-primary">{formatMoney(worth.due, order.currency)} still due for it</span></>}
                </span>
              )}
            </div>
            );
          })}
        </div>
        {/* Totals — order-document style, below the table. Discount is summarised here
            (once), not as a per-line column. */}
        <div className="flex flex-col items-end gap-0.5 text-sm">
          {discountTotal > 0 && (
            <div className="flex justify-between gap-6 w-64"><span className="text-muted-foreground">Discount (off list)</span><span className="tabular-nums text-foreground">−{formatMoney(discountTotal, order.currency)}</span></div>
          )}
          {orderDiscountAmount > 0.005 && (
            <div className="flex justify-between gap-6 w-64"><span className="text-muted-foreground">Discount{order.discount_type === 'percent' ? ` (${Number(order.discount_value)}%)` : ''}</span><span className="tabular-nums text-foreground">−{formatMoney(orderDiscountAmount, order.currency)}</span></div>
          )}
          <div className="flex justify-between gap-6 w-64"><span className="text-muted-foreground">Net (excl. VAT)</span><span className="tabular-nums">{formatMoney(Number(order.subtotal_net), order.currency)}</span></div>
          <div className="flex justify-between gap-6 w-64"><span className="text-muted-foreground">VAT</span><span className="tabular-nums">{formatMoney(Number(order.vat_amount), order.currency)}</span></div>
          <div className="flex justify-between gap-6 w-64 font-semibold border-t border-hairline pt-0.5"><span>Total (incl. VAT)</span><span className="tabular-nums">{formatMoney(Number(order.total), order.currency)}</span></div>
          {isSalesOrder && orderMargin != null && (
            <div className="flex justify-between gap-6 w-64 font-medium"><span className="text-muted-foreground">Profit (excl. VAT)</span><span className={`tabular-nums ${orderMargin >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatMoney(orderMargin, order.currency)}{Number(order.subtotal_net) > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{Math.round((orderMargin / Number(order.subtotal_net)) * 100)}%</span>}</span></div>
          )}
        </div>

      </>
    ) : (
      <div className="rounded-md border border-hairline">
        {addingLines && <p className="border-b border-hairline px-2 py-2 text-xs text-muted-foreground">New lines for this order. The lines already on it stay as they are{draftInvoice ? ', and the draft invoice gets the new ones too' : ''}.</p>}
        {/* A PURCHASE order's price IS its cost — the two are the same figure, and saving
            writes unit_price into both. Showing a separate editable Cost column here meant
            typing into a box whose value was silently overwritten on save. Sales orders
            keep both, because there the sell price and what we paid genuinely differ. */}
        <div className={`grid ${order.order_type === 'sales' ? 'grid-cols-[1fr_52px_60px_80px_80px_84px_24px]' : 'grid-cols-[1fr_52px_60px_80px_84px_24px]'} gap-2 bg-muted/40 px-2 py-1.5 text-xs font-medium text-muted-foreground`}>
          <span>Product</span><span className="text-right">Qty</span><span>Unit</span><span className="text-right">{order.order_type === 'sales' ? 'Price' : 'Cost/unit'}</span>{order.order_type === 'sales' && <span className="text-right">Cost</span>}<span className="text-right">VAT</span><span />
        </div>
        {editItems.map((l, i) => {
          const short = order.order_type === 'sales' && l.product_id && l.available != null && (Number(l.quantity) || 0) > l.available;
          return (
          <React.Fragment key={i}>
          <div className={`grid ${order.order_type === 'sales' ? 'grid-cols-[1fr_52px_60px_80px_80px_84px_24px]' : 'grid-cols-[1fr_52px_60px_80px_84px_24px]'} items-center gap-2 border-t border-hairline px-2 py-1.5`}>
            {/* Same rule as the new-order form: editing the wording renames the line, it
                does not unlink the catalog product. A line with no product_id cannot be
                received or dispatched, and losing it to a keystroke was invisible. */}
            <div>
              <Input className="h-8 text-sm" value={l.description} onChange={(e) => setEditItem(i, { description: e.target.value })} placeholder="Product…" />
              {l.product_id && (
                <button type="button" className="mt-0.5 text-xs text-foreground hover:underline"
                  onClick={() => setEditItem(i, { product_id: null, available: null })}>
                  → {productNames.get(l.product_id) ?? 'linked to catalog'} · unlink
                </button>
              )}
              {/* #347 phase 5.2 — which variant leaves the warehouse. Renders nothing
                  when the product offers no real choice, so an ordinary line is
                  unchanged. */}
              <LineIdentityPicker
                productId={l.product_id}
                value={l.selected_attributes ?? {}}
                onChange={(next) => {
                  setEditItem(i, next);
                  void variantUnitCode(l.product_id, next.selected_attributes, order.workspace_id)
                    .then((code) => { if (code != null) setEditItem(i, { unit_code: code }); });
                }}
              />
              {/* Sales only: the KB price chain answers "what do we SELL this for",
                  folding in the customer's standing discount. On a purchase order the
                  figure is what the supplier charges us, which this cannot know. */}
              {order.order_type === 'sales' && (
                <button type="button" className="mt-0.5 ml-2 text-xs text-primary hover:underline"
                  onClick={() => setPriceLookupLine(i)}>
                  price from KB
                </button>
              )}
            </div>
            <MoneyInput className="h-8 text-right text-sm px-1" displayDecimals={null} value={l.quantity} onValueChange={(v) => setEditItem(i, { quantity: v ?? 0 })} />
            <Select value={l.unit_code} onValueChange={(v) => setEditItem(i, { unit_code: v })}>
              <SelectTrigger className="h-8 text-xs px-1.5"><SelectValue /></SelectTrigger>
              <SelectContent>{UNIT_OPTIONS.map((u) => <SelectItem key={u.code} value={u.code}>{u.label}</SelectItem>)}{l.unit_code && !UNIT_OPTIONS.some((u) => u.code === l.unit_code) && <SelectItem value={l.unit_code}>{l.unit_code}</SelectItem>}</SelectContent>
            </Select>
            <MoneyInput className="h-8 text-right text-sm px-1" value={l.unit_price} onValueChange={(v) => setEditItem(i, { unit_price: v ?? 0 })} />
            {order.order_type === 'sales' && (
              <MoneyInput className="h-8 text-right text-sm px-1" placeholder="—" value={l.unit_cost} onValueChange={(v) => setEditItem(i, { unit_cost: v })} />
            )}
            <Select value={l.vat_code} onValueChange={(v) => setEditItem(i, { vat_code: v })}>
              <SelectTrigger className="h-8 text-xs px-1.5"><SelectValue /></SelectTrigger>
              <SelectContent>{VAT_CATEGORIES.map((v) => <SelectItem key={v.code} value={v.code}>{v.label}</SelectItem>)}</SelectContent>
            </Select>
            <button aria-label="Delete" type="button" className="text-muted-foreground hover:text-destructive" onClick={() => setEditItems((ls) => ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls)}><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
          {short && (
            <div className="px-2 pb-1.5 -mt-0.5 text-xs text-primary flex items-center gap-1">
              <PackageCheck className="h-3 w-3" /> Only {l.available} in stock — ordering {Number(l.quantity)}.
            </div>
          )}
          </React.Fragment>
          );
        })}
        <div className="flex items-center justify-between px-2 py-1.5 border-t border-hairline">
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditItems((ls) => [...ls, blankLine()])}><Plus className="h-3.5 w-3.5 mr-1" /> New product</Button>
          {/* #347 phase 5.3 / defect 11 — the SAME drawer the quote line uses, with the
              same explicit human confirm. The KB price chain never auto-fills: it
              proposes with its reasoning and sources, and a person accepts it. An order
              line could not reach it at all before, so the operator either retyped a
              figure from the quote or guessed. */}
          {priceLookupLine !== null && editItems[priceLookupLine] && (
            <PriceLookupDrawer
              open
              purpose={order.order_type === 'purchase' ? 'cost' : 'sale'}
              onOpenChange={(o) => { if (!o) setPriceLookupLine(null); }}
              productId={editItems[priceLookupLine].product_id ?? undefined}
              productName={editItems[priceLookupLine].description || 'Order line'}
              quantity={Number(editItems[priceLookupLine].quantity) || 1}
              unit={editItems[priceLookupLine].unit_code}
              customerCompanyId={order.customer_company_id}
              customerContactId={order.customer_contact_id}
              onConfirm={(payload) => {
                const i = priceLookupLine;
                // A confirmed KB price is a HUMAN's figure, so price_auto goes false —
                // otherwise the quantity-break repricer would overwrite the number the
                // operator just accepted, which is the conflict price_auto exists for.
                setEditItem(i, {
                  // `payload.unit_price` IS the confirmed effective price. This used to
                  // prefer `payload.discount_price`, a second derivation of the same
                  // quantity from the proposal's list — so an operator who edited the
                  // price got the recomputed one instead, and `order_items.unit_price`
                  // is unconstrained `numeric`, which stored its float tail verbatim.
                  unit_price: payload.unit_price,
                  price_auto: false,
                  price_source: 'kb_confirmed',
                });
                setPriceLookupLine(null);
              }}
            />
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
            <Button size="sm" onClick={saveItems} disabled={saving}>{saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : addingLines ? 'Add to the order' : 'Save items'}</Button>
          </div>
        </div>
      </div>
    )}

    {/*
      * The customer's on-account credit is DELIBERATELY not offered here. An order
      * allocates the order: what its goods sold for, less what they cost. Cash of theirs
      * we are holding is a PARTY fact — it may be bank charges, or money sent ahead for
      * the next order, and it is settled across every order they have, not this one. So
      * the release lives on their finance record, and `customer_credit_releasable`
      * deep-links the bell notification straight there.
      */}

    {/* The order's margin, as a DECISION rather than an observation.
        Shown for any sales order that made something, whether or not it has been invoiced —
        plenty of sales here never become an invoice, and the margin is earned either way.
        The figures come from `get_order_profit_positions`, the same derivation the RPC caps
        against, so what is offered here and what is allowed cannot drift apart. */}
    {isSalesOrder && profitPos && (profitPos.available > 0.005 || profitAllocs.length > 0) && (
      <div className="rounded-md border border-hairline bg-tile px-3 py-2 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <TrendingUp className="h-4 w-4 text-foreground shrink-0" />
          <span className="text-xs">
            This order made{' '}
            <span className="font-semibold text-foreground">
              {formatMoney(profitPos.margin, order.currency)}
            </span>
            {/* The derivation, inline. Without it the figure is an assertion, and the
                reader has no way to tell it apart from the other money on this screen —
                which is how it started reading as a pot that the credit banner above had
                taken a bite out of. Sold minus cost is unmistakably about GOODS. */}
            {' '}<span className="text-muted-foreground">
              — {formatMoney(profitPos.revenue_net, order.currency)} sold, {formatMoney(profitPos.cogs, order.currency)} cost
            </span>
            {profitPos.allocated > 0.005 && (
              <> · <span className="text-muted-foreground">{formatMoney(profitPos.allocated, order.currency)} taken</span></>
            )}
            {/* "left" only makes sense once something has been taken; before that the
                available figure IS the margin and printing it twice invites the reader to
                look for the difference between two identical numbers. */}
            {profitPos.available > 0.005 && profitPos.allocated > 0.005 && (
              <> · <span className="font-medium">{formatMoney(profitPos.available, order.currency)} left</span></>
            )}
          </span>
          {profitPos.available > 0.005 && (
            <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" onClick={() => setAllocateOpen(true)}>
              Allocate as profit
            </Button>
          )}
        </div>
        {/* The margin figure is only as good as the costing behind it, and this is the one
            screen where the money actually gets taken — so a disagreement between the two
            records of cost has to be visible HERE, not only on the tab where it is fixed.
            Says the figure may be wrong; never blocks the take, because the operator may
            well know the costing is right. */}
        {costFindings.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveTab('expenses')}
            className="flex w-full items-center gap-1.5 rounded-sm border border-primary/40 bg-[hsl(var(--accent-soft))] px-2 py-1 text-left text-xs text-primary hover:bg-primary/15"
          >
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>
              {costFindings.length === 1 ? 'One cost on this order does not add up' : `${costFindings.length} costs on this order do not add up`}
              {' '}— this figure may be too high. Check them.
            </span>
          </button>
        )}
        {/* The trail, with the undo beside it. Without this an allocation is a number that
            changed for reasons the next person cannot see. */}
        {profitAllocs.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums font-medium text-foreground">{formatMoney(Number(a.amount), a.currency)}</span>
            <span>taken {formatDate(a.allocated_on)}</span>
            {a.notes && <span className="truncate">· {a.notes}</span>}
            <button
              type="button"
              className="ml-auto shrink-0 underline hover:text-foreground disabled:opacity-40"
              disabled={saving}
              onClick={() => void undoAllocation(a.id)}
            >
              Undo
            </button>
          </div>
        ))}
      </div>
    )}

    {/* The ladder — the middle rung between "profit earned" and "cash in bank". Makes the
        gap self-explaining (profit is earned on the sale; cash is only what's landed), so
        a profitable-but-uncollected order never reads as lost money. Sales only — payables
        already have the "Suppliers on this order" block below. */}
    {fin && order.order_type === 'sales' && orderMargin != null && (() => {
      const supplierOwed = supExposure.reduce((a, s) => a + supplierOwedAfterCover(s).owed, 0);
      const hasGap = outstanding > 0.005 || supplierOwed > 0.005 || supExposureFailed;
      if (!hasGap) return null;
      return (
        <div className="rounded-md border border-hairline bg-muted/20 p-3 text-xs space-y-1">
          <div className="font-medium text-muted-foreground mb-1.5">Earned vs Collected</div>
          <div className="flex justify-between"><span className="text-muted-foreground">Margin earned (net)</span><span className={`tabular-nums ${orderMargin >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatMoney(orderMargin, order.currency)}</span></div>
          {outstanding > 0.005 && (
            <div className="flex justify-between"><span className="text-muted-foreground">— customer still to pay</span><span className="tabular-nums text-primary">{formatMoney(outstanding, order.currency)}</span></div>
          )}
          {supExposureFailed && (
            <div className="flex justify-between"><span className="text-muted-foreground">— you still owe suppliers</span><span className="tabular-nums text-muted-foreground">—</span></div>
          )}
          {!supExposureFailed && supplierOwed > 0.005 && (
            <div className="flex justify-between"><span className="text-muted-foreground">— you still owe suppliers</span><span className="tabular-nums text-[hsl(var(--text-failed))]">{formatMoney(supplierOwed, order.currency)}</span></div>
          )}
          {/* THE SAME NETTING AS THE TILE ABOVE (#351 A4). The tile beside it nets
              `coverPaid` and so does this. Rendering the un-netted figure here once put
              "Paid to suppliers 600 / Net cash 400" a few centimetres above "Cash in bank
              now 1,000" on one screen. One derivation, or the screen argues with itself. */}
          {coverSettlementUnknown && (
            /* Say it (#351 A3). A covering order whose settlement could not be read is
               excluded from `coverPaid`, so this figure is a best case — and a best case
               presented as a fact is how the last settlement bug read. */
            <div className="text-xs text-primary">
              One covering purchase order&apos;s settlement could not be read — the figure below may be higher than the real one.
            </div>
          )}
          <div className="flex justify-between border-t border-hairline pt-1 font-medium"><span>Cash in bank now</span><span className={`tabular-nums ${fin.received - fin.paid_out - coverPaid >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatMoney(fin.received - fin.paid_out - coverPaid, order.currency)}</span></div>
          <p className="text-xs text-muted-foreground pt-0.5">Profit is earned when you sell; cash is what's actually landed. The difference is unpaid balances plus VAT you're holding for the tax office — not lost money.</p>
        </div>
      );
    })()}

    {/* The order's own note, on the order's own tab. It used to sit below the strip and
        outside every panel, so it repeated itself under Invoices, Payments and everything
        else — a field belonging to the record reading as one belonging to whichever tab you
        were on. Captured when the order is placed; prints on the invoice and the receipt. */}
    <div className="space-y-1 rounded-md border border-hairline bg-muted/20 px-3 py-2">
      <Label htmlFor={`${uid}-notes`} className="text-xs text-muted-foreground">Order Note</Label>
      <Textarea id={`${uid}-notes`}
        key={order.id}
        rows={2}
        defaultValue={order.notes ?? ''}
        disabled={saving}
        placeholder="Note from whoever placed the order — e.g. pickup / delivery instructions. Prints on the invoice & receipt."
        className="text-sm"
        onBlur={(e) => {
          const v = e.target.value.trim() || null;
          if (v !== (order.notes ?? null)) void saveMeta({ notes: v });
        }}
      />
    </div>

      </TabsContent>
  );
};
