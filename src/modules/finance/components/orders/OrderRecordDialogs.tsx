import React from 'react';
import { AllocateProfitDialog } from '@/modules/finance/components/AllocateProfitDialog';
import { SupplierProformaDialog } from '@/modules/finance/components/SupplierProformaDialog';
import { ReceiveOrderLinesDialog } from '@/modules/finance/components/ReceiveOrderLinesDialog';
import { NewDeliveryNoteDialog } from '@/modules/finance/components/NewDeliveryNoteDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { ExpensePaymentsDialog } from '@/modules/finance/components/ExpensePaymentsDialog';
import { LinkExpenseToOrderDialog } from '@/modules/finance/components/LinkExpenseToOrderDialog';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';
import { NewOrderModal } from '@/modules/finance/components/orders/NewOrderModal';

export const OrderRecordDialogs: React.FC<{ d: OrderDetail }> = ({ d }) => {
  const {
    categories, onClose, onChanged, onOpenOrder, connectEmailGate, order, items, fin, expenseOpen,
    setExpenseOpen, expensePrefill, linkExpenseOpen, setLinkExpenseOpen, proformaOpen, setProformaOpen,
    proformaLines, paymentsExpenseId, setPaymentsExpenseId, payInOpen, setPayInOpen, profitPos,
    allocateOpen, setAllocateOpen, load, loadProfit, setReloadCovers, reorder, setReorder,
    saveTemplateOpen, setSaveTemplateOpen, receiving, setReceiving, shipping, setShipping, linesToShip, navigate, financeBase,
  } = d;
  return (
    <>
      {order && (
        <SaveAsTemplateDialog
          entityType="order"
          sourceId={order.id}
          open={saveTemplateOpen}
          onOpenChange={setSaveTemplateOpen}
          defaultTitle={order.order_number ? `Order ${order.order_number}` : undefined}
        />
      )}
      {/* Re-order → the ordinary New order form, pre-filled and re-priced. Saving here runs the
          normal create path, which is what makes numbering, reservation, three-way match and the
          order-created notification fire — an insert behind the scenes fires none of them. */}
      {reorder && order && (
        <NewOrderModal
          workspaceId={order.workspace_id}
          lockedCompanyId={reorder.lockedCompanyId}
          lockedContactId={reorder.lockedContactId}
          preset={{ orderType: reorder.orderType, draft: false }}
          prefill={{ currency: reorder.currency, notes: reorder.notes, lines: reorder.lines }}
          categories={categories}
          open
          onOpenChange={(v) => { if (!v) setReorder(null); }}
          onCreated={(newId) => {
            setReorder(null);
            onChanged();
            if (onOpenOrder) onOpenOrder(newId); else onClose();
          }}
        />
      )}
      {/* All money-OUT on the order — supplier payment / cost — is a supplier bill (Payables & P&L),
          linked to this order + defaulted to the "Order" category. Opened blank (Add expense) or
          pre-filled from a line ("Mark as paid") / the what-we-owe rollup ("Pay"). */}
      {order && (
        <NewExpenseDialog
          workspaceId={order.workspace_id}
          open={expenseOpen}
          onOpenChange={setExpenseOpen}
          orderId={order.id}
          prefill={expensePrefill ?? undefined}
          onCreated={async () => {
            setExpenseOpen(false);
            // Recording the expense writes a payment, and every payment runs the settlement sweep —
            // which is what draws the customer's held balance down onto this order. It used to be a
            // second, narrower re-homing bolted on here, capped at the supplier amount rather than
            // the order's outstanding.
            await load(order.id);
            onChanged();
          }}
        />
      )}
      {/* One expense's settlement ledger. The SAME dialog Payables and the Parties tab open — opened
          here from either side of the link: the Expenses row, or a payment that settled it. */}
      {order && (
        <ExpensePaymentsDialog
          workspaceId={order.workspace_id}
          expenseId={paymentsExpenseId}
          open={!!paymentsExpenseId}
          onOpenChange={(v) => { if (!v) setPaymentsExpenseId(null); }}
          onChanged={async () => { await load(order.id); onChanged(); }}
        />
      )}
      {/* Taking the order's margin as profit. Mounted for any sales order — the button that opens it
          is what decides whether there is anything to take, from the shared derivation. */}
      {order && order.order_type === 'sales' && (
        <AllocateProfitDialog
          workspaceId={order.workspace_id}
          open={allocateOpen}
          onOpenChange={setAllocateOpen}
          orderId={order.id}
          orderNumber={order.order_number}
          position={profitPos}
          onDone={() => { void loadProfit(order.id, order.order_type, order.workspace_id); onChanged(); }}
        />
      )}
      {order && (
        <ReceiveOrderLinesDialog
          orderId={order.id}
          orderNumber={order.order_number ?? null}
          items={items}
          open={receiving}
          onOpenChange={setReceiving}
          onReceived={() => { void load(order.id); onChanged(); }}
        />
      )}

      {order && order.order_type === 'sales' && (
        <NewDeliveryNoteDialog
          workspaceId={order.workspace_id}
          order={{
            id: order.id, customer_company_id: order.customer_company_id ?? null,
            customer_contact_id: order.customer_contact_id ?? null, lines: linesToShip,
          }}
          open={shipping}
          onOpenChange={setShipping}
          onCreated={(id) => { onChanged(); navigate(`${financeBase}/delivery-notes/${id}`); }}
        />
      )}

      {order && order.order_type === 'sales' && (
        <SupplierProformaDialog
          workspaceId={order.workspace_id}
          salesOrder={{ id: order.id, order_number: order.order_number, currency: order.currency }}
          salesLines={proformaLines}
          open={proformaOpen}
          onOpenChange={setProformaOpen}
          onSaved={() => { setReloadCovers((n) => n + 1); void load(order.id); onChanged(); }}
        />
      )}

      {/* The same link written against an expense that already exists, instead of a new one. */}
      {order && (
        <LinkExpenseToOrderDialog
          workspaceId={order.workspace_id}
          orderId={order.id}
          orderLabel={`order ${order.order_number ?? order.id.slice(0, 8)}`}
          supplierCompanyId={order.supplier_company_id}
          open={linkExpenseOpen}
          onOpenChange={setLinkExpenseOpen}
          onLinked={() => { void load(order.id); onChanged(); }}
        />
      )}
      {/* Recording money ON the order. Which side depends on what KIND of order it is: a sales order
          is settled by the customer paying us, a purchase order by us paying the supplier. The dialog
          used to be hard-wired to the customer side, so "Record payment" on a purchase order offered
          "Received from Customer" — the opposite side of the trade. */}
      {/* No `issueDoc` prop any more (#378 F1). Whether this order can still produce a sales
          document — and which one — is a property of the ORDER, so the dialog derives it from
          whichever order is selected, including one picked inside the dialog on a screen that never
          had an order to hand. That is what makes "take the money and file the document in one step"
          reachable from more than this panel. */}
      {order && (
        <RecordPaymentDialog
          workspaceId={order.workspace_id}
          open={!!payInOpen}
          onOpenChange={(o) => { if (!o) setPayInOpen(null); }}
          {...(payInOpen?.purchase ? {
              orderId: payInOpen.purchase.id,
              orderLabel: payInOpen.purchase.order_number ?? undefined,
              side: 'supplier' as const,
              initialCounterparty: { companyId: payInOpen.purchase.supplier_company_id, contactId: null },
              orderCurrency: payInOpen.purchase.currency,
              defaultAmount: payInOpen.amount,
            }
            : payInOpen?.expenseId
            /**
             * The expense flow refuses to be order-scoped — `allowExpense` is
             * `payingExpense && !orderId && !presetInvoiceId` — so passing both loaded NO expenses
             * and Save bounced on "Pick the expense" with nothing to pick. The bill keeps its own
             * `order_id`; the party comes from it, not from this order's customer.
             */
            ? {
              presetExpenseId: payInOpen.expenseId,
              defaultAmount: payInOpen.amount,
              initialCounterparty: null,
            }
            : {
              orderId: order.id,
              orderLabel: order.order_number ?? undefined,
              side: order.order_type === 'purchase' ? ('supplier' as const) : ('customer' as const),
              initialCounterparty: order.order_type === 'purchase'
                ? { companyId: order.supplier_company_id, contactId: order.supplier_contact_id }
                : { companyId: order.customer_company_id, contactId: order.customer_contact_id },
              // The ORDER's currency. Without this the dialog reset to EUR and record_payment_fx
              // silently refused to allocate the remainder onto a non-EUR order.
              orderCurrency: order.currency,
              payableBills: (fin?.supplierBills ?? []).filter((b) => Number(b.amount_due) > 0),
              defaultAmount: payInOpen?.amount,
              presetInvoiceId: order.order_type === 'sales'
                ? (fin?.invoices ?? []).find((iv) => Number(iv.amount_due) > 0)?.id
                : undefined,
            })}
          onSaved={() => { setPayInOpen(null); setReloadCovers((n) => n + 1); void load(order.id); onChanged(); }}
        />
      )}
      {connectEmailGate}
    </>
  );
};
