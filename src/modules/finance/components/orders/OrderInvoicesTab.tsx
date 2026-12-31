import React from 'react';
import { Link } from 'react-router-dom';
import { FileText, ChevronDown } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { TabsContent } from '@/components/core/ui/tabs';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from '@/components/core/ui/dropdown-menu';
import { formatMoney } from '@/modules/finance/services/financeService';
import { humanizeLabel } from '@/utils/humanize';
import type { Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderInvoicesTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    financeBase, fin, saving, sendingBack, setActiveTab, latestMoneyIn, canIssueSalesDoc,
    sendBackToStore, salesDocumentItems,
  } = d;
  return (
    <TabsContent value="invoices" className="mt-3 space-y-3">
    {/* Attached invoices. An order with none is the ordinary state, not a fault — the
        document is issued when the goods get one — so the empty line says that plainly
        rather than leaving a blank panel that reads as a failure to load. */}
    <div className="rounded-md border border-hairline">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
        <span>Invoices{fin && fin.invoices.length > 0 ? ` (${fin.invoices.length})` : ''}</span>
        {/* Same guard as the Actions menu: an order already invoiced must not raise a second
            document from the same lines. Nothing is offered on a purchase — a purchase is
            documented by the supplier's own bill, which is an expense, and the empty state
            below sends you there rather than pretending there is an invoice to issue. */}
        {(canIssueSalesDoc || latestMoneyIn) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={saving}>
                <FileText className="h-3 w-3 mr-1" /> Create Document <ChevronDown className="h-3 w-3 ml-1" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">{salesDocumentItems}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {!fin || fin.invoices.length === 0 ? (
        <p className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-3 py-2 text-xs text-muted-foreground">
          {order.order_type === 'sales' ? (
            'Nothing has been invoiced to the customer yet.'
          ) : (
            <>
              A purchase is documented by the supplier’s own bill, not an invoice you issue.
              <button type="button" className="text-foreground underline underline-offset-2 hover:text-primary" onClick={() => setActiveTab('expenses')}>
                Book It Under Expenses
              </button>
            </>
          )}
        </p>
      ) : fin.invoices.map((iv) => (
        <div key={iv.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
          <span className="text-xs">
            <Link to={`${financeBase}/invoices/${iv.id}`} className="font-medium text-primary hover:underline">{iv.internal_number ?? 'Open Invoice'}</Link>
            <span className="text-muted-foreground"> · {humanizeLabel(iv.status)}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="tabular-nums">{formatMoney(Number(iv.total), iv.currency)} <span className="text-xs text-muted-foreground">due {formatMoney(Number(iv.amount_due), iv.currency)}</span></span>
            {order.store_order_id && iv.status !== 'draft' && (
              <Button
                size="sm" variant="ghost" className="h-6 text-xs"
                disabled={sendingBack === iv.id}
                onClick={() => sendBackToStore(iv.id)}
              >
                {sendingBack === iv.id ? 'Sending…' : 'Send to Channel'}
              </Button>
            )}
          </span>
        </div>
      ))}
    </div>

      </TabsContent>
  );
};
