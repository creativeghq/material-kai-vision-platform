import React from 'react';
import { PackageCheck, ArrowUpRight, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { TabsContent } from '@/components/core/ui/tabs';
import { formatMoney } from '@/modules/finance/services/financeService';
import type { Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';
import { MATCH_META } from '@/modules/finance/components/orders/orderShared';

export const OrderMatchTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    saving, setExpenseOpen, setExpensePrefill, match, orderSupplierPrefill, receiveWarehouse,
  } = d;
  return (
    <TabsContent value="match" className="mt-3 space-y-3">
    {/* 3-way match — purchase orders only: PO cost × goods received × supplier bill.
        `no_lines` is not "matched": there is nothing to compare, and letting that render as
        a blank tab would read like a verdict that everything agrees. */}
    {order.order_type === 'purchase' && (!match || match.match_status === 'no_lines') && (
      <div className="rounded-md border border-hairline p-3 space-y-2">
        <span className="text-xs font-semibold">3-way match</span>
        <p className="text-xs text-muted-foreground">
          Nothing to compare yet. The check needs lines on the order with a cost — then it
          weighs what you <strong>ordered</strong> against what actually <strong>arrived</strong>{' '}
          and what the supplier <strong>billed</strong>.
        </p>
        {/* The billed side is the half an operator can act on from here: without the
            supplier's own bill the match sits at "awaiting bill" indefinitely, and a
            purchase raised by hand rather than from the Inbox has no other way in. */}
        <span className="flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setExpensePrefill(orderSupplierPrefill()); setExpenseOpen(true); }}>
            <ArrowUpRight className="h-3 w-3 mr-1 text-[hsl(var(--text-failed))]" /> Record the supplier’s bill
          </Button>
          {/* Same status gate the Actions menu applies — a fulfilled or cancelled order has
              nothing left to receive, and offering it here would be a button that only ever
              reports back that it did nothing. */}
          {order.status !== 'fulfilled' && order.status !== 'cancelled' && (
            <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={saving} onClick={receiveWarehouse}>
              <PackageCheck className="h-3 w-3 mr-1" /> Receive the goods
            </Button>
          )}
        </span>
      </div>
    )}
    {order.order_type === 'purchase' && match && match.match_status !== 'no_lines' && (
      <div className="rounded-md border border-hairline p-3 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">3-way match</span>
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${MATCH_META[match.match_status].cls}`}>
            {MATCH_META[match.match_status].label}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">PO cost × goods received × supplier bill</span>
        </div>
        <p className="text-xs text-muted-foreground">
          The safety check before you pay this supplier: what you <strong>ordered</strong>, what actually{' '}
          <strong>arrived</strong>, and what they <strong>billed</strong> you should all say the same thing.
          The order is what you owe — the billed figure only differs once the supplier's own invoice
          arrives in the Expenses Inbox and is linked here, which is the whole point of comparing them.
        </p>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded bg-muted/40 p-2">
            <div className="text-muted-foreground">Ordered (PO net)</div>
            <div className="tabular-nums font-medium">{formatMoney(match.po_net, order.currency)}</div>
          </div>
          <div className="rounded bg-muted/40 p-2">
            <div className="text-muted-foreground">Received</div>
            <div className="tabular-nums font-medium">{match.received_qty} / {match.ordered_qty}</div>
          </div>
          <div className="rounded bg-muted/40 p-2">
            <div className="text-muted-foreground">Billed{match.bill_count > 0 ? ` (${match.bill_count})` : ''}</div>
            <div className="tabular-nums font-medium">{formatMoney(match.bill_net, order.currency)}</div>
          </div>
        </div>
        {match.variances.length > 0 && (
          <ul className="space-y-0.5 text-xs text-destructive">
            {match.variances.map((v, i) => (
              <li key={i} className="flex items-center gap-1">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                {v.type === 'amount'
                  ? `Bill net ${formatMoney(v.bill_net, order.currency)} vs PO ${formatMoney(v.po_net, order.currency)} (${v.delta >= 0 ? '+' : ''}${formatMoney(v.delta, order.currency)})`
                  : `Received ${v.received} vs ordered ${v.ordered} (${v.delta >= 0 ? '+' : ''}${v.delta})`}
              </li>
            ))}
          </ul>
        )}
        {/* Each state says what to DO next, not just what it is — the badge alone left the
            operator guessing which of the three documents was still missing. */}
        <p className="text-xs text-muted-foreground">
          {match.match_status === 'awaiting_receipt'
            ? 'Nothing delivered yet. Mark the lines delivered above as the goods arrive.'
            : match.match_status === 'awaiting_bill'
              ? "Goods received. Nothing more to do here unless the supplier's invoice arrives in the Expenses Inbox — link it to this order and it gets checked against these figures."
              : match.match_status === 'variance'
                ? 'These do not agree. Fix whatever is wrong above — or take it up with the supplier — before paying.'
                : 'Ordered, received and billed all agree. Safe to pay.'}
        </p>
      </div>
    )}

      </TabsContent>
  );
};
