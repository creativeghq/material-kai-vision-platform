import React from 'react';
import { Link } from 'react-router-dom';
import { Plus, ArrowUpRight, AlertTriangle, Link2, Unlink, Wallet } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { TabsContent } from '@/components/core/ui/tabs';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatMoney, financeService } from '@/modules/finance/services/financeService';
import { describeCostFinding } from '@/modules/finance/utils/orderCostAudit';
import { humanizeLabel } from '@/utils/humanize';
import { ordersService, type Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderExpensesTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    onChanged, toast, financeBase, fin, saving, setSaving, setExpenseOpen, setExpensePrefill,
    setLinkExpenseOpen, setProformaOpen, setPaymentsExpenseId, setPayInOpen, load, setReloadCovers,
    coveredBy, coverSuggestions, orderSupplierPrefill, costFindings,
  } = d;
  return (
    <TabsContent value="expenses" className="mt-3 space-y-3">
    {/*
      * Does the costing agree with what has been booked? An order records its cost twice —
      * on the lines (which is the ONLY thing the margin reads) and as expense documents
      * (which is the payable) — and until this block nothing compared them. Each half is
      * individually valid, so a disagreement produced no error anywhere: a duplicated
      * expense reads as a live debt already settled through its twin, and a cost booked
      * only as an expense leaves the margin overstated by its whole amount.
      */}
    {costFindings.length > 0 && (
      <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))]">
        <div className="flex items-center gap-1.5 border-b border-primary/40 px-3 py-1.5 text-xs font-medium text-primary">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Costs to check ({costFindings.length})
        </div>
        {costFindings.map((f, i) => (
          <div key={`${f.kind}-${i}`} className="border-t border-primary/40 px-3 py-2 text-xs first:border-t-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium">
                {f.kind === 'duplicate_expense' && 'Possible duplicate expense'}
                {f.kind === 'cost_outside_margin' && 'Cost the margin does not include'}
                {f.kind === 'line_without_cost' && 'Lines with no cost'}
              </span>
              <span className="tabular-nums shrink-0 text-primary">
                {f.kind === 'line_without_cost'
                  ? `${formatMoney(f.revenue, order.currency)} of revenue`
                  : formatMoney(f.amount, order.currency)}
              </span>
            </div>
            <p className="mt-0.5 text-muted-foreground">{describeCostFinding(f)}</p>
            {/* The bills it is talking about, openable right here — a warning naming
                documents you cannot reach is a warning nobody acts on. */}
            {f.kind !== 'line_without_cost' && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {f.billIds.map((id) => {
                  const b = fin?.supplierBills.find((x) => x.id === id);
                  return (
                    <button key={id} type="button"
                      className="font-mono text-xs underline text-muted-foreground hover:text-foreground"
                      onClick={() => setPaymentsExpenseId(id)}>
                      {b?.supplier_bill_number ?? id.slice(0, 8)}
                      {b ? ` · ${humanizeLabel(b.status)}` : ''}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    )}

    {/*
      * A purchase that looks like it bought the goods for this sale and says so nowhere.
      * The link is only ever written when the purchase is raised FROM the sale, so buying
      * first — the ordinary way round when a supplier has stock — leaves the two halves of
      * one trade on separate screens with nothing connecting them. Neither record is wrong,
      * which is why it stays that way: the sale reports no cost booked against it while the
      * money sits, paid, on the other order.
      */}
    {coverSuggestions.length > 0 && (
      <div className="rounded-md border border-hairline">
        <div className="border-b border-hairline px-3 py-1.5 text-xs font-medium text-muted-foreground">
          Bought for this sale? — purchase orders from the same suppliers, covering nothing
        </div>
        {coverSuggestions.map((po) => (
          <div key={po.id} className="flex flex-wrap items-center gap-2 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            <span className="min-w-0">
              <Link to={`${financeBase}/orders/${po.id}`} className="font-medium hover:underline">
                {po.order_number ?? po.id.slice(0, 8)}
              </Link>
              <span className="text-muted-foreground"> · {po.supplier_name} · {humanizeLabel(po.status)}</span>
              {/* The two figures side by side ARE the judgement: a purchase whose total
                  matches what this sale's lines say those goods cost is almost certainly
                  the same trade, and one that does not is almost certainly not. */}
              <span className="block text-xs text-muted-foreground">
                {formatMoney(po.total, po.currency)} bought · {formatMoney(po.line_cost, order.currency)} is what this sale says those goods cost
              </span>
            </span>
            <Button
              size="sm" variant="outline" className="ml-auto h-7 text-xs"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await ordersService.setCoveringOrder(po.id, order.id);
                  toast({
                    title: 'Linked',
                    description: `${po.order_number ?? 'That purchase order'} now covers this sale. What we owe ${po.supplier_name} is read from it.`,
                  });
                  setReloadCovers((n) => n + 1);
                  await load(order.id);
                  onChanged();
                } catch (err: unknown) {
                  toast({ title: 'Could not link', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
                } finally { setSaving(false); }
              }}
            >
              <Link2 className="h-3 w-3 mr-1" /> It Covers This Sale
            </Button>
          </div>
        ))}
      </div>
    )}

    {/* The purchase orders raised to cover this sale. It lives with the expenses because
        that is what it is — the cost side of this order, alongside the bills booked on it —
        rather than a loose block wedged between the order's own summary and its lines.
        (The purchase-side mirror, "Bought for", stays up in the header: the sale a purchase
        serves is the demand behind it, not a cost on it.) */}
    {order.order_type === 'sales' && (order.status !== 'cancelled' || coveredBy.length > 0) && (
      <div className="rounded-md border border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
          <span>Suppliers on this job — purchase orders raised for this sale</span>
          {order.status !== 'cancelled' && (
            <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setProformaOpen(true)}>
              <Plus className="h-3 w-3 mr-1" /> Add Supplier Proforma
            </Button>
          )}
        </div>
        {coveredBy.length === 0 && (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            <NoneYet>No supplier is recorded for this sale yet. Add each supplier&apos;s proforma to pay it from here or from the bank feed; its invoice attaches to it when it arrives.</NoneYet>
          </p>
        )}
        {coveredBy.map((po) => (
          <Link key={po.id} to={`${financeBase}/orders/${po.id}`}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0 hover:bg-muted/40">
            <span className="min-w-0">
              <span className="font-mono text-xs">{po.order_number ?? po.id.slice(0, 8)} · {humanizeLabel(po.status)}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {po.supplier_name ?? 'No supplier'}{po.supplier_reference ? ` · proforma ${po.supplier_reference}` : ''}
              </span>
            </span>
            {/* Settlement, not just the figure: "there is a purchase order for €2,580" and
                "that €2,580 has been paid" are different facts, and only the second one
                tells the operator whether this sale still costs them anything. */}
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {po.has_invoice === null
                ? <Badge variant="neutral">Invoice Unknown</Badge>
                : po.has_invoice
                  ? <Badge variant="success">Invoiced</Badge>
                  : <Badge variant="warning">Awaiting Invoice</Badge>}
              <span className={`text-xs ${po.outstanding > 0.005 ? 'text-primary' : 'text-foreground'}`}>
                {po.outstanding > 0.005 ? `${formatMoney(po.outstanding, po.currency)} still owed` : 'paid'}
              </span>
              <span className="tabular-nums">{formatMoney(Number(po.total), po.currency)}</span>
            </span>
          </Link>
        ))}
      </div>
    )}

    {/* Every expense attached to this order — the supplier's own bill plus any extra cost
        put on it. Many per order by design (`supplier_bills.order_id` is not unique), so
        the header carries the count and the attach action, and each row can be detached
        again (detaching NEVER deletes the expense — it stays in Payables, just on no
        order, which is also how you move one to a different order). */}
    {/* Rendered even before `fin` resolves: the tab is always offered, and a tab that opens
        onto nothing at all reads as broken. Attaching an expense does not need the rollup. */}
    {(
      <div className="rounded-md border border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
          <span>Expenses on this order{fin && fin.supplierBills.length > 0 ? ` (${fin.supplierBills.length})` : ''}</span>
          {/* An order holds MANY expenses (`supplier_bills.order_id` is not unique), so both
              stay available after the first one: "Add" books a new cost, "Attach" claims one
              already sitting in Payables — the transport invoice that landed a week late. */}
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setExpensePrefill(orderSupplierPrefill()); setExpenseOpen(true); }}>
              <ArrowUpRight className="h-3 w-3 mr-1 text-[hsl(var(--text-failed))]" /> Add {(fin?.supplierBills.length ?? 0) > 0 ? 'Another' : 'Expense'}
            </Button>
            <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setLinkExpenseOpen(true)}>
              <Link2 className="h-3 w-3 mr-1" /> Attach Existing
            </Button>
          </span>
        </div>
        {!fin || fin.supplierBills.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {/* "No cost is booked against this order" was false whenever a purchase order
                covered the sale: the cost was booked, on that order, and saying otherwise
                while the block directly above listed it made the panel argue with itself. */}
            {coveredBy.length > 0
              ? 'No cost is booked directly on this order — what it costs to fulfil sits on the purchase orders above. Anything extra (freight, customs, an installer) goes here.'
              : <NoneYet>No cost is booked against this order yet.</NoneYet>}
          </p>
        ) : fin.supplierBills.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            {/* The row opens the expense's settlement ledger — what has been paid against
                it, and the two ways to add to it. It used to be inert text, so an expense
                listed here could not be reached from the one screen that named it. */}
            <button
              type="button"
              className="font-mono text-xs text-left hover:underline"
              title="Open this expense — what's been paid against it"
              onClick={() => setPaymentsExpenseId(b.id)}
            >
              {[b.supplier_name, b.supplier_bill_number].filter(Boolean).join(' · ') || b.id.slice(0, 8)} · {humanizeLabel(b.status)}
            </button>
            <span className="flex items-center gap-2">
              <span className="tabular-nums">{formatMoney(Number(b.total), b.currency)} <span className="text-xs text-muted-foreground">due {formatMoney(Number(b.amount_due), b.currency)}</span></span>
              {/* Nothing still due means nothing to pay: absent, not inert. */}
              {Number(b.amount_due) > 0.005 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                  title="Pay this expense — bank transfer, Revolut, or just record it"
                  onClick={() => setPayInOpen({ amount: Number(b.amount_due), expenseId: b.id })}
                >
                  <Wallet className="h-3 w-3" />
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                title="Detach from this order — the expense itself is kept"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await financeService.setSupplierBillOrder(b.id, null);
                    toast({ title: 'Expense detached', description: 'It stays in Payables, on no order.' });
                    await load(order.id);
                    onChanged();
                  } catch (err: unknown) {
                    toast({ title: 'Could not detach', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
                  } finally { setSaving(false); }
                }}
              >
                <Unlink className="h-3 w-3" />
              </Button>
            </span>
          </div>
        ))}
      </div>
    )}

      </TabsContent>
  );
};
