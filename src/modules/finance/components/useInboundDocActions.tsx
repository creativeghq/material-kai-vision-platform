/** Everything a received (myDATA) document can HAVE DONE TO IT, in one place. */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { inboundService, type InboundDocument } from '@/modules/finance/services/inboundService';
import { InboundDocActionsMenu } from '@/modules/finance/components/InboundDocActionsMenu';
import { InboundDocPreviewDialog } from '@/modules/finance/components/InboundDocPreviewDialog';
import { CompleteLinesDialog } from '@/modules/finance/components/CompleteLinesDialog';
import { FileExpenseDialog } from '@/modules/finance/components/FileExpenseDialog';
import { ExpensePaymentsDialog } from '@/modules/finance/components/ExpensePaymentsDialog';
import { ReceiveToWarehouseDialog } from '@/modules/finance/components/ReceiveToWarehouseDialog';
import { ReturnToSupplierDialog } from '@/modules/finance/components/ReturnToSupplierDialog';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { SettleExpenseDialog } from '@/modules/finance/components/SettleExpenseDialog';
import { NewOrderModal } from '@/modules/finance/components/orders/NewOrderModal';
import { BillToExistingOrderDialog } from '@/modules/finance/components/BillToExistingOrderDialog';
import { NewInvoiceDialog } from '@/modules/finance/components/NewInvoiceDialog';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { orderLinesFromDoc, docsWithOrders, salesInvoiceLinesFromDetail, type SalesInvoicePrefillLine } from '@/modules/finance/utils/inboundToOrder';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';

export interface InboundDocActionsOptions {
  workspaceId: string | null | undefined;
  /** The rows on screen — used to resolve which already produced an order. */
  rows: InboundDocument[];
  /** Re-read the host's rows. Called after anything writes. */
  onChanged: () => void;
  /** The issuer's CRM company, when the host knows it. Suppresses the duplicate-creating "add". */
  crmCompanyIdFor?: (doc: InboundDocument) => string | undefined;
  /**
   * Open the payments ledger somewhere the HOST owns. Absent → this hook hosts the dialog itself.
   * The Expenses inbox delegates because Finance already has one mounted at page level.
   */
  onOpenExpense?: (billId: string) => void;
  /** Categories for the order form. Fetched here when the host has not already loaded them. */
  categories?: FinanceCategory[];
}

export interface InboundDocActions {
  /** Id of the row with a write in flight, for the row's own spinner. */
  busyId: string | null;
  /** Documents that already produced an order — read via their expense's `order_id`. */
  ordered: Set<string>;
  /** The row's 3-dots menu, fully wired. Render this; never construct the menu directly. */
  renderActions: (doc: InboundDocument) => React.ReactNode;
  /** Open the read-only AADE preview — for hosts whose rows are clickable. */
  openPreview: (doc: InboundDocument) => void;
  /** Every dialog the menu can open. Render once, anywhere inside the host. */
  dialogs: React.ReactNode;
}

export function useInboundDocActions({
  workspaceId, rows, onChanged, crmCompanyIdFor, onOpenExpense, categories,
}: InboundDocActionsOptions): InboundDocActions {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [receiveDoc, setReceiveDoc] = useState<InboundDocument | null>(null);
  const [returnDoc, setReturnDoc] = useState<InboundDocument | null>(null);
  /** Value-only lines being completed (issue #377, Phase 1b). */
  const [detailDoc, setDetailDoc] = useState<InboundDocument | null>(null);
  /** Being paid before it is an expense — the conversion happens when that form saves. */
  const [payIntent, setPayIntent] = useState<'record' | 'send'>('record');
  const [payDoc, setPayDoc] = useState<InboundDocument | null>(null);
  /** Being turned into the purchase order it was always for. */
  const [orderDoc, setOrderDoc] = useState<InboundDocument | null>(null);
  const [invoiceLines, setInvoiceLines] = useState<SalesInvoicePrefillLine[] | null>(null);
  /** Being booked against a purchase order that already exists. */
  const [billOrderDoc, setBillOrderDoc] = useState<InboundDocument | null>(null);
  const [previewDoc, setPreviewDoc] = useState<InboundDocument | null>(null);
  const [filingDoc, setFilingDoc] = useState<InboundDocument | null>(null);
  const [settleDoc, setSettleDoc] = useState<InboundDocument | null>(null);
  /** The bill whose ledger is open, when the host did not claim that job. */
  const [paymentsBillId, setPaymentsBillId] = useState<string | null>(null);
  const [ordered, setOrdered] = useState<Set<string>>(new Set());
  const [ownCategories, setOwnCategories] = useState<FinanceCategory[]>([]);

  useEffect(() => {
    let live = true;
    docsWithOrders(rows).then((s) => { if (live) setOrdered(s); }).catch(() => { /* the menu just offers the action again */ });
    return () => { live = false; };
  }, [rows]);

  // Only when the host has not already got them — the order form opens instantly either way.
  useEffect(() => {
    if (!workspaceId || categories) return;
    let live = true;
    financeCategoriesService.list(workspaceId)
      .then((c) => { if (live) setOwnCategories(c); })
      .catch(() => { if (live) setOwnCategories([]); });
    return () => { live = false; };
  }, [workspaceId, categories]);

  const dismiss = useCallback(async (id: string) => {
    setBusyId(id);
    try { await inboundService.dismiss(id); onChanged(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  }, [onChanged, toast]);

  /** List rows carry no lines, so the full document is read before the order form is seeded. */
  const openOrder = useCallback(async (doc: InboundDocument) => {
    setBusyId(doc.id);
    try {
      const full = await inboundService.getFull(doc.id);
      if (!full) throw new Error('This document could not be read.');
      setOrderDoc(full);
    } catch (err: any) {
      toast({ title: 'Could not open the document', description: err?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  }, [toast]);

  const openCustomerInvoice = useCallback(async (doc: InboundDocument) => {
    setBusyId(doc.id);
    try {
      const detail = await inboundService.documentDetail(doc.id);
      if (!detail) throw new Error('This document could not be read.');
      const lines = salesInvoiceLinesFromDetail(detail);
      if (lines.length === 0) {
        toast({ title: 'No items to invoice', description: 'This document lists no items. Use Add line detail first.', variant: 'destructive' });
        return;
      }
      setPreviewDoc(null);
      setInvoiceLines(lines);
    } catch (err: any) {
      toast({ title: 'Could not open the document', description: err?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  }, [toast]);

  const unsettle = useCallback(async (id: string) => {
    setBusyId(id);
    try {
      const changed = await inboundService.unsettleDocument(id);
      // The RPC returns whether a row actually moved. Saying "back in the P&L" either way is a
      // claim about the books that may not be true.
      toast(changed
        ? { title: 'Counted again', description: 'It is back in the queue and back in the P&L.' }
        : { title: 'Nothing changed', description: 'This document was not marked settled outside.' });
      onChanged();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  }, [onChanged, toast]);

  const openPayments = useCallback((billId: string) => {
    if (onOpenExpense) onOpenExpense(billId);
    else setPaymentsBillId(billId);
  }, [onOpenExpense]);

  /**
   * THE single construction of this menu. Every gated handler is passed here, so a new host
   * cannot omit one — which is the whole reason this function exists rather than each table
   * spelling the props out.
   */
  const renderActions = useCallback((doc: InboundDocument) => (
    <InboundDocActionsMenu
      doc={doc}
      workspaceId={workspaceId as string}
      busy={busyId === doc.id}
      crmCompanyId={crmCompanyIdFor?.(doc)}
      onPreview={() => setPreviewDoc(doc)}
      // Opening the payment form never writes.
      onRecordPayment={() => { setPayIntent('record'); setPayDoc(doc); }}
      onSendPayment={() => { setPayIntent('send'); setPayDoc(doc); }}
      onCreateOrder={() => void openOrder(doc)}
      hasOrder={ordered.has(doc.id)}
      onBillExistingOrder={() => setBillOrderDoc(doc)}
      onInvoiceCustomer={() => void openCustomerInvoice(doc)}
      // The balance behind the bronze Gross column: a settled document still shows its whole
      // amount there, so this is the only way to reach what is actually outstanding.
      onOpenPayments={doc.created_supplier_bill_id ? () => openPayments(doc.created_supplier_bill_id!) : undefined}
      onReceiveStock={() => setReceiveDoc(doc)}
      onReturnToSupplier={() => setReturnDoc(doc)}
      onAddLineDetail={() => setDetailDoc(doc)}
      onDismiss={() => dismiss(doc.id)}
      onFileWithAade={() => setFilingDoc(doc)}
      onSettle={() => setSettleDoc(doc)}
      onUnsettle={() => void unsettle(doc.id)}
      onChanged={onChanged}
    />
  ), [workspaceId, busyId, crmCompanyIdFor, ordered, openPayments, openOrder, openCustomerInvoice, dismiss, unsettle, onChanged]);

  const orderCategories = categories ?? ownCategories;

  const dialogs = (
    <>
      {workspaceId && settleDoc && (
        <SettleExpenseDialog
          workspaceId={workspaceId}
          doc={settleDoc}
          open
          onOpenChange={(v) => { if (!v) setSettleDoc(null); }}
          onSettled={onChanged}
        />
      )}
      {workspaceId && filingDoc && (
        <FileExpenseDialog
          workspaceId={workspaceId}
          documentId={filingDoc.id}
          onOpenChange={(v) => { if (!v) setFilingDoc(null); }}
          onFiled={onChanged}
        />
      )}
      {previewDoc && (
        <InboundDocPreviewDialog
          doc={previewDoc}
          open
          onOpenChange={(v) => { if (!v) setPreviewDoc(null); }}
          actions={renderActions(previewDoc)}
        />
      )}
      {billOrderDoc && (
        <BillToExistingOrderDialog
          doc={billOrderDoc}
          open
          onOpenChange={(v) => { if (!v) setBillOrderDoc(null); }}
          onBooked={() => { setBillOrderDoc(null); onChanged(); }}
        />
      )}
      {detailDoc && (
        <CompleteLinesDialog
          doc={detailDoc}
          onOpenChange={(v) => { if (!v) setDetailDoc(null); }}
          onDone={() => { setDetailDoc(null); onChanged(); }}
        />
      )}
      {receiveDoc && workspaceId && (
        <ReceiveToWarehouseDialog
          doc={receiveDoc}
          workspaceId={workspaceId}
          onOpenChange={(v) => { if (!v) setReceiveDoc(null); }}
          onDone={() => { setReceiveDoc(null); onChanged(); }}
        />
      )}
      {returnDoc && workspaceId && (
        <ReturnToSupplierDialog
          doc={returnDoc}
          workspaceId={workspaceId}
          onOpenChange={(v) => { if (!v) setReturnDoc(null); }}
          onDone={() => { setReturnDoc(null); onChanged(); }}
        />
      )}
      {orderDoc && workspaceId && (
        // The platform's ONE order form, seeded from the document. Everything stays editable, so
        // the order can be corrected before saving — the whole point of keeping them separate.
        // The party is LOCKED only when the issuer is in CRM; otherwise the form asks.
        <NewOrderModal
          workspaceId={workspaceId}
          lockedCompanyId={crmCompanyIdFor?.(orderDoc)}
          preset={{ orderType: 'purchase', draft: false }}
          prefill={{
            currency: orderDoc.currency,
            notes: `From ${orderDoc.mark ? 'myDATA' : 'supplier document'} ${orderDoc.series ?? ''}${orderDoc.aa ? ` ${orderDoc.aa}` : ''}${orderDoc.mark ? ` · MARK ${orderDoc.mark}` : ''}`.trim(),
            lines: orderLinesFromDoc(orderDoc),
            fromDocument: true,
            inboundDocumentId: orderDoc.id,
          }}
          categories={orderCategories}
          open
          onOpenChange={(v) => { if (!v) setOrderDoc(null); }}
          onCreated={() => { setOrderDoc(null); onChanged(); }}
        />
      )}
      {invoiceLines && workspaceId && (
        <NewInvoiceDialog
          workspaceId={workspaceId}
          open
          onOpenChange={(v) => { if (!v) setInvoiceLines(null); }}
          initialItems={invoiceLines}
          onCreated={(invoiceId) => { setInvoiceLines(null); navigate(`${FINANCE_BASE}/invoices/${invoiceId}`); }}
        />
      )}
      {payDoc && workspaceId && (
        <RecordPaymentDialog
          workspaceId={workspaceId}
          presetExpenseId={payDoc.created_supplier_bill_id ?? undefined}
          initialIntent={payIntent}
          open
          onOpenChange={(v) => { if (!v) setPayDoc(null); }}
          onSaved={() => { setPayDoc(null); onChanged(); }}
        />
      )}
      {/* Only mounted when the host did not claim the job — see `onOpenExpense`. */}
      {!onOpenExpense && workspaceId && (
        <ExpensePaymentsDialog
          workspaceId={workspaceId}
          expenseId={paymentsBillId}
          open={!!paymentsBillId}
          onOpenChange={(v) => { if (!v) setPaymentsBillId(null); }}
          onChanged={onChanged}
        />
      )}
    </>
  );

  return { busyId, ordered, renderActions, openPreview: setPreviewDoc, dialogs };
}
