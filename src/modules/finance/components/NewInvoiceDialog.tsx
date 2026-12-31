import React from 'react';
import { Loader2, ChevronLeft, Eye, FileUp } from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { Button } from '@/components/core/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { CreditTopUpDialog } from '@/components/core/CreditTopUpDialog';
import { QuickAddCompanyDialog } from '@/components/business/crm/QuickAddCompanyDialog';
import { applyDiscountToAll } from '@/modules/finance/lib/vatMath';
import { InvoiceDocument } from '@/modules/finance/components/InvoiceDocument';
import type { NewInvoiceDialogProps } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { useInvoiceForm } from '@/modules/finance/components/invoice-form/useInvoiceForm';
import { InvoiceDetailsTab } from '@/modules/finance/components/invoice-form/InvoiceDetailsTab';
import { InvoiceItemsTab } from '@/modules/finance/components/invoice-form/InvoiceItemsTab';
import { InvoiceTaxesTab } from '@/modules/finance/components/invoice-form/InvoiceTaxesTab';
import { InvoiceOptionsTab } from '@/modules/finance/components/invoice-form/InvoiceOptionsTab';

export const NewInvoiceDialog: React.FC<NewInvoiceDialogProps> = (props) => {
  const h = useInvoiceForm(props);
  const {
    workspaceId, open, onOpenChange, editInvoiceId, topUpRequest, setTopUpRequest, busy, editing,
    identityLocked, showPreview, setShowPreview, tab, setTab, customerSearch, vatDestinationBlocked,
    creditBlocked, clientDialogOpen, setClientDialogOpen, currency, docTypes, setLines, discountForAll,
    setDiscountForAll, pdfInput, readingPdf, loadPdf, adoptCreatedClient, addressGap, buyerRisk,
    handleSave, previewSpec, previewColors, previewData, itemCount,
  } = h;

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[98vw] max-w-[1500px] h-[96vh] max-h-[96vh] overflow-hidden p-0 gap-0 flex flex-col" onOpenAutoFocus={(e) => { const search = document.getElementById('ni-customer-search'); if (search) { e.preventDefault(); search.focus(); } }}>
        <DialogHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b border-hairline py-3 pl-5 pr-14 shrink-0">
          <DialogTitle>{editing ? `Edit Invoice ${editing.number}` : 'New Invoice'}</DialogTitle><DialogDescription className="sr-only">{editing ? 'Change this invoice before it is filed with myDATA.' : 'Create a sales invoice or receipt and add its line items.'}</DialogDescription>
          {!editInvoiceId && (
            <>
              <input
                ref={pdfInput} type="file" className="hidden" aria-label="Load PDF" accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadPdf(f); }}
              />
              <Button size="sm" variant="outline" disabled={readingPdf} onClick={() => pdfInput.current?.click()} title="Copy the rows of an invoice, quote or price offer into this invoice (2 credits)">
                {readingPdf ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FileUp className="mr-1 h-3.5 w-3.5" />}
                {readingPdf ? 'Reading…' : 'Load PDF'}
              </Button>
            </>
          )}
        </DialogHeader>

        {/* ───────── Editable form (left) + live styled-template preview (right) ───────── */}
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 overflow-y-auto">
          <div className="mx-auto max-w-4xl px-5 pb-6 pt-2">
            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="w-full">
              <TabsList className="sticky top-0 z-10 grid w-full grid-cols-4 bg-card">
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="items">Items{itemCount ? ` · ${itemCount}` : ''}</TabsTrigger>
                <TabsTrigger value="taxes">Taxes</TabsTrigger>
                <TabsTrigger value="options">Options</TabsTrigger>
              </TabsList>

              <InvoiceDetailsTab h={h} />

              <InvoiceItemsTab h={h} />

              <InvoiceTaxesTab h={h} />

              <InvoiceOptionsTab h={h} />
            </Tabs>
          </div>
          </div>

          {/* Live preview — same renderer + active workspace template/colors as the real PDF. */}
          <div className="hidden lg:flex w-[560px] xl:w-[600px] shrink-0 flex-col border-l border-hairline bg-surface-sunken">
            <div className="flex items-center justify-between px-4 h-10 shrink-0 border-b border-hairline">
              <span className="text-xs font-semibold text-muted-foreground">Live Preview</span>
              <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-xs" onClick={() => setShowPreview(true)}>
                <Eye className="h-3.5 w-3.5" /> Full size
              </Button>
            </div>
            <div className="flex-1 overflow-auto p-4 no-card-hover">
              <div className="mx-auto w-fit [zoom:0.64] xl:[zoom:0.69]"><InvoiceDocument spec={previewSpec} colors={previewColors} data={previewData} /></div>
            </div>
          </div>
        </div>

        <DialogFooter className="grid grid-cols-2 border-t border-hairline px-5 py-3 shrink-0 sm:flex sm:justify-start">
          <Button variant="outline" className="sm:mr-auto" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="outline" onClick={() => setShowPreview(true)} disabled={busy}><Eye className="h-4 w-4 mr-1.5" /> Preview</Button>
          <Button variant="outline" onClick={() => handleSave(true)} disabled={busy || docTypes.length === 0 || (!!editInvoiceId && !editing)} title={identityLocked ? 'Save the changes without sending to AADE' : 'Save without a legal number — open it later to edit and issue'}>{identityLocked ? 'Save changes' : 'Save draft'}</Button>
          {/* #443: an unclassifiable delivery destination blocks the same way a buyer-risk
              hard block does. A wrong VAT rate is a valid percentage — nothing downstream can
              catch it, and it reaches AADE that way. */}
          <Button
            onClick={() => handleSave(false)}
            disabled={busy || buyerRisk.hardBlocked || vatDestinationBlocked || creditBlocked || addressGap.length > 0 || docTypes.length === 0 || (!!editInvoiceId && !editing)}
            title={
              docTypes.length === 0
                ? 'No active document type — configure one in Settings → Documents'
                : addressGap.length > 0
                  ? `The customer has no ${addressGap.join(' and ')}`
                : vatDestinationBlocked
                  ? 'The delivery destination could not be classified for VAT — give it a postcode'
                  : (buyerRisk.hardBlocked ? buyerRisk.blocks.join('; ') : undefined)
            }
          >{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : identityLocked ? 'Save & send to AADE' : editing ? 'Save & issue' : 'Create invoice'}</Button>
        </DialogFooter>

        {/* Full styled-template preview overlay (Oxygen-style "Προεπισκόπηση") */}
        {showPreview && (
          <div className="absolute inset-0 z-50 flex flex-col bg-surface-sunken">
            <div className="flex items-center justify-between border-b border-hairline bg-background px-4 h-14 shrink-0">
              <span className="text-sm font-medium">Invoice preview</span>
              <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setShowPreview(false)}><ChevronLeft className="h-4 w-4" /> Back to edit</Button>
            </div>
            <div className="flex-1 overflow-auto flex justify-center px-6 py-6 no-card-hover">
              <div className="h-fit"><InvoiceDocument spec={previewSpec} colors={previewColors} data={previewData} /></div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {/* Sibling, not a child — nesting two Radix dialogs fights over the focus trap and Esc. */}
    <QuickAddCompanyDialog
      open={clientDialogOpen}
      onOpenChange={setClientDialogOpen}
      workspaceId={workspaceId}
      initialName={customerSearch.trim()}
      role="customer"
      title="New client"
      description="Look the VAT / ΑΦΜ up to pull the registered name and address — the buyer identity that goes on the invoice and into myDATA."
      onCreated={adoptCreatedClient}
    />

    <AlertDialog open={!!discountForAll} onOpenChange={(o) => { if (!o) setDiscountForAll(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Apply to all lines?</AlertDialogTitle>
          <AlertDialogDescription>
            {discountForAll?.discount_mode === 'percent'
              ? `Every line on this invoice gets the same ${discountForAll.discount}% discount.`
              : `Every line on this invoice gets ${discountForAll?.discount} ${currency} off its own total.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>No</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (discountForAll) setLines((prev) => applyDiscountToAll(prev, discountForAll)); }}>Yes</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <CreditTopUpDialog
      open={!!topUpRequest}
      request={topUpRequest ?? undefined}
      onClose={() => setTopUpRequest(null)}
    />
    </>
  );
};
