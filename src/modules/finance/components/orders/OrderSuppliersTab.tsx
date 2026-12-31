import React from 'react';
import { Link } from 'react-router-dom';
import { Banknote, Building2, ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { TabsContent } from '@/components/core/ui/tabs';
import { formatMoney } from '@/modules/finance/services/financeService';
import type { Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderSuppliersTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    financeBase, items, setExpenseOpen, setExpensePrefill, supExposure, supExposureFailed,
    supplierOwedAfterCover, orderSupplierPrefill, openPaySupplier,
  } = d;
  return (
    <TabsContent value="suppliers" className="mt-3 space-y-3">
    {/* What we owe suppliers on this order — line costs grouped by the line's supplier,
        minus money-out already paid to them. "Pay" pre-fills a money-out for the balance.
        Empty means one of two different things, so it says which: a line with no cost owes
        nobody anything, while a line with a cost and no supplier is a payable we cannot
        attribute — and that one is fixable right there on the line. */}
    {order.order_type === 'sales' && (
      <div className="rounded-md border border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
          <span>Suppliers on this order — what we owe</span>
          {/* The rollup is derived from the LINES, so there is nothing to add here directly.
              What an operator actually wants at this point is to book the cost — the same
              expense form the per-supplier Pay button opens, with nothing pre-filled. */}
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setExpensePrefill(orderSupplierPrefill()); setExpenseOpen(true); }}>
            <ArrowUpRight className="h-3 w-3 mr-1 text-[hsl(var(--text-failed))]" /> Add Supplier Cost
          </Button>
        </div>
        {supExposureFailed && (
          <p className="px-3 py-2 text-xs text-destructive">
            What we owe suppliers on this order could not be read. This is not a statement that nothing is owed.
          </p>
        )}
        {!supExposureFailed && supExposure.length === 0 && (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {items.some((it) => it.unit_cost != null && Number(it.unit_cost) > 0 && !it.supplier_company_id)
              ? 'No supplier is set on the lines that carry a cost, so what we owe cannot be attributed. Set one from the line above.'
              : 'No line on this order carries a cost, so there is nothing owed to a supplier.'}
          </p>
        )}
        {supExposure.map((s) => {
          // Deferred to the covering purchase order when there is one — see
          // `supplierOwedAfterCover`. The Pay button goes with it: it books a supplier
          // bill, and pressing it for goods a paid purchase order already covers is a
          // second payable for one delivery.
          const { po } = supplierOwedAfterCover(s);
          return (
          <div key={s.supplier_company_id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            <span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-muted-foreground" /> {s.name}</span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              <span className="text-xs text-muted-foreground">
                {s.has_vat
                  ? `cost ${formatMoney(s.cost_net, order.currency)} + ${formatMoney(s.cost - s.cost_net, order.currency)} VAT = ${formatMoney(s.cost, order.currency)} · paid ${formatMoney(s.paid, order.currency)}`
                  : `cost ${formatMoney(s.cost, order.currency)} · paid ${formatMoney(s.paid, order.currency)}`}
              </span>
              {po ? (
                <Link to={`${financeBase}/orders/${po.id}`} className="text-xs hover:underline">
                  <span className={po.outstanding > 0.005 ? 'text-primary' : 'text-foreground'}>
                    {po.outstanding > 0.005
                      ? `${formatMoney(po.outstanding, po.currency)} owed on ${po.order_number ?? 'the purchase order'}`
                      : `paid on ${po.order_number ?? 'the purchase order'}`}
                  </span>
                </Link>
              ) : (
                <>
                  <span className={s.owed > 0.005 ? 'text-primary font-medium' : 'text-foreground'}>
                    {s.owed > 0.005 ? `owe ${formatMoney(s.owed, order.currency)}` : s.owed < -0.005 ? `overpaid ${formatMoney(-s.owed, order.currency)}` : 'settled'}
                  </span>
                  {s.owed > 0.005 && (
                    <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => openPaySupplier(s)}>
                      <Banknote className="h-3.5 w-3.5 mr-1" /> Pay
                    </Button>
                  )}
                </>
              )}
            </span>
          </div>
          );
        })}
      </div>
    )}

      </TabsContent>
  );
};
