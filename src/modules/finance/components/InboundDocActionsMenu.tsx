/**
 * per-row 3-dots action menu for the Expenses (myDATA inbound) inbox. Folds the
 * loose row buttons (Create bill / Receive stock / Dismiss) into one menu and adds two
 * "turn this received document into platform data" actions:
 *   • Add issuer → CRM supplier (with optional registry + business research when the issuer is
 *     Greek and myDATA returned only a VAT number / no name), deduped by VAT within the workspace.
 *   • Add products → warehouse (reuses the existing ReceiveToWarehouseDialog via callback).
 */
import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MoreVertical, Building2, ListPlus, PackagePlus, PackageMinus, Trash2, Loader2, Eye, Wallet, ShoppingCart, Receipt, Link2, BadgeCheck, Undo2, Send, FileUp, FileText, FileOutput, CheckCircle2, EyeOff, Landmark } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { inboundService } from '@/modules/finance/services/inboundService';
import { financeService } from '@/modules/finance/services/financeService';
import { supabase } from '@/integrations/supabase/client';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { usePermissions } from '@/hooks/usePermissions';
import { AddIssuerToCrmDialog } from '@/modules/finance/components/AddIssuerToCrmDialog';
import type { InboundDocument } from '@/modules/finance/services/inboundService';
import { filingBlockedReason } from '@/modules/finance/expenseFiling';
import { docFamily, isCancelledDocument, isDuplicateTransmission, isPayrollDocument, needsLineDetail } from '@/modules/finance/utils/inboundProvenance';

interface Props {
  doc: InboundDocument;
  workspaceId: string;
  busy?: boolean;
  /** Set when the issuer's ΑΦΜ already matches a CRM company — the row resolved it, so the
   *  "add" action is offered as already-done rather than letting a duplicate be started. */
  crmCompanyId?: string;
  /** Open the read-only AADE preview — hosted by the hook, so it can carry this same menu. */
  onPreview: () => void;
  /**
   * Open the Record Payment form preset to this document. Opening must never WRITE — in
   * particular it must not convert the document into an expense; that happens when the form
   * saves. (For the read-only "what has been paid" view, see `onOpenPayments`.)
   */
  onRecordPayment: () => void;
  /** Instruct the transfer on Revolut/Viva. Same dialog, opened on the send half. */
  onSendPayment?: () => void;
  /** Open the order form seeded from this document's lines — where "what is this for?" decides
   *  between raising the purchase and booking it onto one that already exists (freight, customs,
   *  an installer). Absent → the entry isn't offered. */
  onCreateOrder?: () => void;
  /** This document already produced an order — offered as done rather than repeated. */
  hasOrder?: boolean;
  /** Open the "mark as paid" form. Absent → the host does not offer settling. */
  onSettle?: () => void;
  /** Put an excluded cost back into the P&L. */
  onUnsettle?: () => void;
  /** Book this document against a purchase order that ALREADY exists. Absent → not offered. */
  onBillExistingOrder?: () => void;
  /** Open the invoice form seeded with these items, to sell them on without an order. */
  onInvoiceCustomer?: () => void;
  /**
   * Open the payments/balance ledger for the expense this document became. Read-only: it shows
   * what has settled and what is still owed, and never converts the document.
   *
   * The other half of "Record payment". The Gross column is a BRONZE myDATA fact that never
   * moves, so a fully-settled document still shows its whole amount there — what is actually
   * outstanding lives on the bill's derived `amount_due`, and this is the only way to reach it
   * from the inbox. Absent → the entry isn't offered.
   */
  onOpenPayments?: () => void;
  onReceiveStock: () => void;
  /** Draft a return note to the issuer. Absent → not offered. */
  onReturnToSupplier?: () => void;
  /** Opens the complete-the-document editor. Absent where the surface cannot host a dialog. */
  onAddLineDetail?: () => void;
  onDismiss: () => void;
  /** Review and file a foreign purchase ourselves. Absent → not offered. */
  onFileWithAade?: () => void;
  onChanged?: () => void;
}

export const InboundDocActionsMenu: React.FC<Props> = ({ doc, workspaceId, busy, crmCompanyId, onPreview, onRecordPayment, onSendPayment, onCreateOrder, hasOrder, onBillExistingOrder, onInvoiceCustomer, onOpenPayments, onReceiveStock, onReturnToSupplier, onAddLineDetail, onDismiss, onFileWithAade, onSettle, onUnsettle, onChanged }) => {
  const settledOutside = !!(doc as { settled_outside_at?: string | null }).settled_outside_at;
  const navigate = useNavigate();
  const filingBlocked = filingBlockedReason(doc);
  const { isAccountant } = usePermissions();

  // ONE goods receipt per purchase. Receiving the document and receiving the purchase order it
  // became are the same arrival counted from two rows — nothing links them, so doing both added
  // the stock twice. Once the order exists it owns the receipt (it knows the catalog products,
  // the per-line delivered quantities and the customer allocations waiting on them).
  // Payroll (17.x) rides in on the same RequestTransmittedDocs call as the foreign purchases —
  // it is here to be VISIBLE, not to be actioned.
  const isPayroll = isPayrollDocument(doc.doc_type);
  // AADE voided it. Nothing arrived, nothing is owed, and nothing may be itemised — the only
  // thing left to do with it is dismiss it.
  const isDuplicate = isDuplicateTransmission(doc);
  const isCancelled = isCancelledDocument(doc) || isDuplicate;
  const voidLabel = isDuplicate ? 'Duplicate at AADE' : 'Cancelled at AADE';
  const voidWhy = isDuplicate
    ? `Duplicate at AADE — the same document as MARK ${doc.duplicate_of_mark}; act on that one.`
    : 'Cancelled at AADE — a void document cannot become an expense.';
  // And nothing was delivered, so there is nothing to receive either.
  const canReceive = (doc.status === 'new' || doc.status === 'classified') && !hasOrder && !isPayroll && !isCancelled;
  const canDismiss = doc.status === 'new';
  const invoiceBlockedReason = isCancelled
    ? voidWhy
    : isPayroll || docFamily(doc.doc_type) === '5'
      ? 'Only received goods or services can be invoiced on.'
      : null;
  /** Value-only lines: the money is known, what was bought is not. Blocks warehouse receive. */
  const needsDetail = needsLineDetail(doc);
  // Offered on `lines_source='none'` and nowhere else — a document whose lines arrived under the
  // supplier's own MARK must not be rewritten, or our records diverge from the tax record. Rent
  // and payroll have nothing to itemise, so they are not asked to.
  const canAddDetail = needsDetail && !isPayroll && !isCancelled && docFamily(doc.doc_type) !== '16'
    && doc.status !== 'dismissed' && !!onAddLineDetail && (doc.total_net ?? 0) > 0;
  // Paying settles an expense that EXISTS. A document that hasn't been booked yet is settled by
  // booking it — "Add to Expenses" carries a "Mark as paid" tick — so there is one way in and it
  // always leaves an order behind the money. This item used to convert the document itself on
  // save, which produced a paid bill with no order to match it against: the exact shape the
  // Money section was reorganised to prevent.
  const canPay = doc.status !== 'dismissed' && !isCancelled && !!doc.created_supplier_bill_id;
  /**
   * What `settle_inbound_document` will actually accept. Offered wider than that, the item was a
   * dialog that always ends in the server refusing — payroll, credit notes and value-less
   * delivery notes all reach it.
   */
  const settleBlockedReason = isCancelled
    ? (isDuplicate ? voidWhy : 'Cancelled at AADE — a void document was never payable.')
    : doc.status === 'dismissed'
      ? 'Dismissed. Undismiss it first.'
      : isPayroll
        ? 'Payroll is recorded in HR, never as a supplier bill.'
        : docFamily(doc.doc_type) === '5'
          ? 'A credit note reduces an expense — it is not paid.'
          : (doc.total_gross ?? 0) <= 0
            ? 'This document states no money, so there is nothing to pay.'
            : null;
  const canSettle = settleBlockedReason === null;
  const hasIssuer = !!(doc.issuer_vat || doc.issuer_name);
  /** Already a CRM company — adding again would only make a duplicate to merge later. */
  const inCrm = !!crmCompanyId;
  const returnBlockedReason = isCancelled
    ? 'Void at AADE — nothing was delivered.'
    : doc.status === 'dismissed'
      ? 'Dismissed — undismiss it first.'
      : doc.status === 'unconfirmed'
        ? 'Confirm the document first.'
        : isPayroll || docFamily(doc.doc_type) === '5'
          ? 'Only a purchase can be returned.'
          : needsDetail
            ? 'No itemised lines — add the detail first.'
            : !inCrm
              ? 'Add the issuer to CRM first.'
              : null;

  // ---- Add issuer → CRM supplier ----
  // The dedupe probe, the research chain and the write all live in the shared dialog, so this row
  // and the Expenses-by-Supplier list offer the same act rather than two spellings of it.
  const [crmOpen, setCrmOpen] = useState(false);

  const { toast } = useToast();
  /** Whether the document is left out of the P&L — read when the menu opens, so the item says
   *  what pressing it does («Exclude from P&L» / «Include in P&L») instead of naming both. */
  const [pnlExcluded, setPnlExcluded] = useState<boolean | null>(
    typeof (doc as { exclude_from_pnl?: boolean | null }).exclude_from_pnl === 'boolean'
      ? (doc as { exclude_from_pnl?: boolean }).exclude_from_pnl! : null,
  );
  const loadPnlExclusion = async () => {
    const { data } = await supabase.from('inbound_documents').select('exclude_from_pnl').eq('id', doc.id).maybeSingle();
    setPnlExcluded((data as any)?.exclude_from_pnl === true);
  };
  const togglePnl = async () => {
    if (pnlExcluded === null) return;
    try {
      const next = !pnlExcluded;
      await financeService.setDocumentPnlExclusion('inbound_document', doc.id, next);
      setPnlExcluded(next);
      toast({ title: next ? 'Excluded from P&L' : 'Included in P&L', description: doc.created_supplier_bill_id ? 'The expense it was booked as follows.' : undefined });
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const [docBusy, setDocBusy] = useState(false);
  const unconfirmed = doc.status === 'unconfirmed';
  const canAttachDocument = !isCancelled && !isPayroll && doc.status !== 'dismissed';

  const attachDocument = async (file: File) => {
    setDocBusy(true);
    try {
      const r = await inboundService.ingestSupplierDocument({ docId: doc.id, file });
      if (r.lines_written) {
        toast({ title: 'Supplier document attached', description: 'Its lines foot to the document total and were added.' });
      } else if (r.foots === false) {
        toast({
          title: 'Attached, but the lines do not foot',
          description: `The lines read from the PDF total ${formatMoney(r.lines_total ?? 0, doc.currency)}, the document says ${formatMoney(r.document_total_net ?? 0, doc.currency)}. Add the detail by hand.`,
        });
      } else {
        toast({ title: 'Supplier document attached' });
      }
      onChanged?.();
    } catch (err) {
      toast({ title: 'Could not attach the document', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally {
      setDocBusy(false);
    }
  };

  const viewDocument = async () => {
    try { window.open(await inboundService.signSupplierDocument(doc.id), '_blank', 'noopener'); }
    catch (err) { toast({ title: 'Could not open the document', description: err instanceof Error ? err.message : undefined, variant: 'destructive' }); }
  };

  const confirm = async () => {
    setDocBusy(true);
    try { await inboundService.confirmDocument(doc.id); toast({ title: 'Confirmed', description: 'It is now in the queue like any other document.' }); onChanged?.(); }
    catch (err) { toast({ title: 'Could not confirm', description: err instanceof Error ? err.message : undefined, variant: 'destructive' }); }
    finally { setDocBusy(false); }
  };

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void attachDocument(f); }}
      />
      <DropdownMenu onOpenChange={(o) => { if (o) void loadPnlExclusion(); }}>
        <DropdownMenuTrigger asChild>
          <button aria-label="More actions" type="button" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={(e) => e.stopPropagation()}>
            {busy || docBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreVertical className="h-4 w-4" />}
          </button>
        </DropdownMenuTrigger>
        {/* Always opens downward; when the row sits low, the menu scrolls inside the space left
            rather than flipping up over the rows above. */}
        <DropdownMenuContent
          align="end"
          side="bottom"
          avoidCollisions={false}
          collisionPadding={8}
          className="w-56 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <DropdownMenuItem onClick={onPreview}>
            <Eye className="h-4 w-4 mr-2" /> Preview
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pnlExcluded === null} onClick={() => void togglePnl()}>
            {pnlExcluded ? <Eye className="h-4 w-4 mr-2" /> : <EyeOff className="h-4 w-4 mr-2" />}
            {pnlExcluded ? 'Include in P&L' : 'Exclude from P&L'}
          </DropdownMenuItem>
          {doc.document_path && (
            <DropdownMenuItem onClick={() => void viewDocument()}>
              <FileText className="h-4 w-4 mr-2" /> Supplier&apos;s Document
            </DropdownMenuItem>
          )}
          {unconfirmed && (
            <DropdownMenuItem onClick={() => void confirm()} disabled={docBusy}>
              <CheckCircle2 className="h-4 w-4 mr-2" /> Confirm Document
            </DropdownMenuItem>
          )}

          {onFileWithAade && filingBlocked !== 'ΑΑΔΕ already holds this document.' && (
            <DropdownMenuItem onClick={onFileWithAade} disabled={filingBlocked !== null} title={filingBlocked ?? undefined}>
              <Landmark className="h-4 w-4 mr-2" /> File with ΑΑΔΕ&hellip;
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs uppercase text-muted-foreground">Add to platform</DropdownMenuLabel>
          {inCrm ? (
            // State, not an action. This menu is "things you can do to this document"; opening a
            // CRM record is neither, and navigating away mid-triage loses the operator's place.
            // The issuer name in the row is already the link into CRM.
            <DropdownMenuItem disabled>
              <Building2 className="h-4 w-4 mr-2" /> Issuer in CRM
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => setCrmOpen(true)} disabled={!hasIssuer}>
              <Building2 className="h-4 w-4 mr-2" /> Add Issuer to CRM
            </DropdownMenuItem>
          )}
          {/* Before receiving is possible at all, the document has to NAME something. This is the
              one thing standing between a 14.x (or any thin 2.x) and the entire existing intake
              chain, so it sits directly above it and only appears when it is the blocker. */}
          {canAttachDocument && (
            <DropdownMenuItem onClick={() => fileInput.current?.click()} disabled={docBusy}>
              <FileUp className="h-4 w-4 mr-2" /> {doc.document_path ? 'Replace Supplier PDF' : 'Attach Supplier PDF'}
            </DropdownMenuItem>
          )}
          {canAddDetail && (
            <DropdownMenuItem onClick={onAddLineDetail}>
              <ListPlus className="h-4 w-4 mr-2" /> Add Line Detail
            </DropdownMenuItem>
          )}
          {/* Same act as the order menu's entry — one name for it, the goods-receipt term. Once an
              order exists it owns the receipt, so this is disabled rather than explained. */}
          <DropdownMenuItem
            onClick={onReceiveStock}
            disabled={!canReceive || needsDetail}
            title={needsDetail ? 'This document has no itemised lines yet — add the detail first.' : undefined}
          >
            <PackagePlus className="h-4 w-4 mr-2" /> Receive into Warehouse
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={onReturnToSupplier}
            disabled={!onReturnToSupplier || returnBlockedReason !== null}
          >
            <PackageMinus className="h-4 w-4 mr-2" /> Return to Supplier&hellip;
          </DropdownMenuItem>

          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs uppercase text-muted-foreground">Money</DropdownMenuLabel>
          {/* ONE way in. You cannot buy from a supplier and hold only an expense — the purchase
              happened, so the order is the record of it and the expense hangs off that. This used
              to be two items ("Add to Expenses — not paid" wrote a bare bill; "Create the order
              for this" wrote order + bill), and the bill-only one produced a payable with nothing
              to match it against, which is precisely what 3-way match exists to prevent. */}
          <DropdownMenuItem
            onClick={onCreateOrder}
            disabled={hasOrder || isPayroll || isCancelled || unconfirmed || doc.status === 'dismissed' || !onCreateOrder}
            title={unconfirmed ? 'Confirm the document first — it was read from a file, not filed with AADE.' : isCancelled
              ? voidWhy
              : isPayroll ? 'Payroll is recorded in HR, never as a supplier bill — this document is here for visibility.' : undefined}
          >
            <ShoppingCart className="h-4 w-4 mr-2" />
            {isCancelled ? voidLabel : isPayroll ? 'Payroll — Recorded in HR' : hasOrder ? 'Already in Expenses' : 'Add to Expenses'}
          </DropdownMenuItem>
          {/* The other half of the same question. "Add to Expenses" raises a new order, which is
              right when the purchase was never recorded; when the PO exists it made a SECOND one
              and left the real order's three-way match reading `awaiting_bill` for good. */}
          <DropdownMenuItem
            onClick={onBillExistingOrder}
            disabled={!onBillExistingOrder || hasOrder || isPayroll || isCancelled || doc.status === 'dismissed'}
          >
            <Link2 className="h-4 w-4 mr-2" /> Bill an Existing Order&hellip;
          </DropdownMenuItem>
          {!isAccountant && (
            <DropdownMenuItem
              onClick={onInvoiceCustomer}
              disabled={!onInvoiceCustomer || busy || invoiceBlockedReason !== null}
              title={invoiceBlockedReason ?? 'Sell these items on: opens a new invoice with them filled in.'}
            >
              <FileOutput className="h-4 w-4 mr-2" /> Invoice a Customer&hellip;
            </DropdownMenuItem>
          )}
          {/* Both need a bill to pay AGAINST, so the title says why rather than greying out
              two rows with no explanation. */}
          <DropdownMenuItem
            onClick={onSendPayment}
            disabled={!onSendPayment || !canPay}
            title={!canPay && !doc.created_supplier_bill_id ? 'Add it to Expenses first — a payment needs a bill to settle.' : undefined}
          >
            <Send className="h-4 w-4 mr-2" /> Pay It Now&hellip;
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onRecordPayment} disabled={!canPay}>
            <Wallet className="h-4 w-4 mr-2" /> Record Payment
          </DropdownMenuItem>
          {/* Viewing is read-only, so it stays available even for a dismissed document — the
              money that moved is still a fact worth reading back. */}
          <DropdownMenuItem onClick={onOpenPayments} disabled={!onOpenPayments || !doc.created_supplier_bill_id}>
            <Receipt className="h-4 w-4 mr-2" /> View Payments
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onDismiss} disabled={!canDismiss}>
            <Trash2 className="h-4 w-4 mr-2" /> Dismiss
          </DropdownMenuItem>
          {/* The other way a document leaves the queue without becoming a cost of this period. */}
          {settledOutside ? (
            <DropdownMenuItem onClick={onUnsettle} disabled={!onUnsettle}>
              <Undo2 className="h-4 w-4 mr-2" /> Count It Again
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              onClick={onSettle}
              disabled={!onSettle || !canSettle}
              title={settleBlockedReason ?? undefined}
            >
              <BadgeCheck className="h-4 w-4 mr-2" /> Mark as Paid&hellip;
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Add issuer → CRM supplier. Navigates on success, as it always has: this menu acts on
          ONE document, so landing on the record just created is the end of the errand. */}
      <AddIssuerToCrmDialog
        workspaceId={workspaceId}
        issuerVat={doc.issuer_vat}
        issuerName={doc.issuer_name}
        open={crmOpen}
        onOpenChange={setCrmOpen}
        onCreated={(id) => { onChanged?.(); if (id) navigate(`/crm/companies/${id}`); }}
      />
    </>
  );
};
