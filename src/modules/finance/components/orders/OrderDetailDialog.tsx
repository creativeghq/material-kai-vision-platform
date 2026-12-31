import React from 'react';
import { Loader2, AlertTriangle, RotateCcw } from 'lucide-react';
import { CustomFieldTabContents, CustomFieldTabTriggers } from '@/components/business/custom-fields/CustomFieldsPanel';
import { RelatedPartyFields } from '@/components/business/custom-fields/RelatedPartyFields';
import { Button } from '@/components/core/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Dialog, DialogContent, DialogFooter } from '@/components/core/ui/dialog';
import { ContractsSection } from '@/components/features/contracts/ContractsSection';
import { formatMoney } from '@/modules/finance/services/financeService';
import { HubLoadFailed } from '@/components/core/hub';
import { CustomFieldsGateNotice } from '@/components/business/custom-fields/CustomFieldsGateNotice';
import { useOrderDetail, type OrderDetailProps } from '@/modules/finance/components/orders/useOrderDetail';
import { OrderDetailHeader } from '@/modules/finance/components/orders/OrderDetailHeader';
import { OrderDetailsTab } from '@/modules/finance/components/orders/OrderDetailsTab';
import { OrderSuppliersTab } from '@/modules/finance/components/orders/OrderSuppliersTab';
import { OrderInvoicesTab } from '@/modules/finance/components/orders/OrderInvoicesTab';
import { OrderExpensesTab } from '@/modules/finance/components/orders/OrderExpensesTab';
import { OrderPaymentsTab } from '@/modules/finance/components/orders/OrderPaymentsTab';
import { OrderMatchTab } from '@/modules/finance/components/orders/OrderMatchTab';
import { OrderCustomsTab } from '@/modules/finance/components/orders/OrderCustomsTab';
import { OrderShippingTab } from '@/modules/finance/components/orders/OrderShippingTab';
import { OrderLineDialogs } from '@/modules/finance/components/orders/OrderLineDialogs';
import { OrderRecordDialogs } from '@/modules/finance/components/orders/OrderRecordDialogs';

export const OrderDetailDialog: React.FC<OrderDetailProps> = (props) => {
  const d = useOrderDetail(props);
  const { orderId, open, onClose, loading, loadFailed, order, saving, partyName, load, orderTabs, setActiveTab, currentTab, draftInvoice, draftDiffers, draftIsFree, updateDraftFromOrder } = d;
  return (
    <>
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[1400px] w-[95vw] min-h-[70vh] max-h-[92vh] grid-rows-[auto_1fr_auto] overflow-y-auto">
        <OrderDetailHeader d={d} />
        {!loading && !order && loadFailed && orderId ? (
          <HubLoadFailed what="This order" onRetry={() => void load(orderId)} />
        ) : loading || !order ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            {order.pre_invoice_error && (
              <div role="alert" className="flex items-start gap-2 rounded-sm border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <span className="font-medium">The draft pre-invoice was not created.</span>{' '}
                  {order.pre_invoice_error}
                </span>
              </div>
            )}
            {draftDiffers && draftInvoice && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs">
                <span>The draft invoice says {formatMoney(Number(draftInvoice.total), draftInvoice.currency)} and this order says {formatMoney(Number(order.total), order.currency)}.</span>
                {draftIsFree && <Button size="sm" variant="outline" disabled={saving} onClick={() => void updateDraftFromOrder()}><RotateCcw className="h-4 w-4" /> Update the Draft from This Order</Button>}
              </div>
            )}
            <CustomFieldsGateNotice recordType="order" recordId={order.id} watch={order.status} />
            <RelatedPartyFields companyId={order.customer_company_id ?? order.supplier_company_id}
              contactId={order.customer_contact_id ?? order.supplier_contact_id} />

            <Tabs value={currentTab} onValueChange={setActiveTab} className="w-full">
              {/* gap-1: the shared TabsList packs its triggers flush, so with this many the active
                  one's fill runs straight into its neighbours' labels and the strip reads as one
                  block rather than a row of choices. */}
              <TabsList className="gap-1">
                <TabsTrigger value="details">Details</TabsTrigger>
                {orderTabs.includes('suppliers') && <TabsTrigger value="suppliers">Suppliers</TabsTrigger>}
                <TabsTrigger value="invoices">Invoices</TabsTrigger>
                <TabsTrigger value="expenses">Expenses</TabsTrigger>
                <TabsTrigger value="payments">Payments</TabsTrigger>
                {orderTabs.includes('match') && <TabsTrigger value="match">3-Way Match</TabsTrigger>}
                <TabsTrigger value="customs">Customs</TabsTrigger>
                <TabsTrigger value="shipping">Shipping</TabsTrigger>
                <TabsTrigger value="contracts">Contracts</TabsTrigger>
                <CustomFieldTabTriggers recordType="order" />
              </TabsList>

              <OrderDetailsTab d={d} order={order} />

              <OrderSuppliersTab d={d} order={order} />

              <OrderInvoicesTab d={d} order={order} />

              <OrderExpensesTab d={d} order={order} />

              <OrderPaymentsTab d={d} order={order} />

              {/* A verdict on everything else in this dialog, so it reads last. */}
              <OrderMatchTab d={d} order={order} />

              {/* What this order costs at the border. A tab of its own now rather than a card
                  wedged above the strip: it is one more thing the order is, and it says so itself
                  when the order carries nothing declarable. */}
              <OrderCustomsTab d={d} order={order} />

              <OrderShippingTab d={d} order={order} />

              {/* The paper behind the order (#378 L4). Counterparty prefilled from the order's own
                  party, so the signing email has a recipient without anyone retyping the name. */}
              <TabsContent value="contracts" className="mt-3">
                <ContractsSection
                  workspaceId={order.workspace_id}
                  context="finance"
                  subject={{ order_id: order.id }}
                  heading="Contracts on this order"
                  defaultCounterparty={{ name: partyName }}
                />
              </TabsContent>

              <CustomFieldTabContents recordType="order" recordId={order.id} record={order as unknown as Record<string, unknown>} contentClassName="mt-3" />
            </Tabs>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>

      <OrderLineDialogs d={d} />
    </Dialog>

      <OrderRecordDialogs d={d} />
    </>
  );
};
