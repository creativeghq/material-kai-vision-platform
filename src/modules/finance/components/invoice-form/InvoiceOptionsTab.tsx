import React from 'react';
import { ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { TabsContent } from '@/components/core/ui/tabs';
import { OptionCheck } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import type { InvoiceForm } from '@/modules/finance/components/invoice-form/useInvoiceForm';

/** What is printed, what happens on issue, and public-sector fields. */
export const InvoiceOptionsTab: React.FC<{ h: InvoiceForm }> = ({ h }) => {
  const {
    editInvoiceId, documentType, notes, setNotes, printTerms, setPrintTerms, includeInMyf,
    setIncludeInMyf, excludeFromPnl, setExcludeFromPnl, printOnlineCode, setPrintOnlineCode, infoBox,
    setInfoBox, logoMode, setLogoMode, submitNow, setSubmitNow, sendEmail, setSendEmail, moveStock,
    setMoveStock, isB2g, setIsB2g, b2gContractRef, setB2gContractRef, b2gBuyerRef, setB2gBuyerRef,
    b2gBuyerReg, setB2gBuyerReg, b2gBuyerIdentifier, setB2gBuyerIdentifier, b2gBudgetIdentifier,
    setB2gBudgetIdentifier, b2gDueDate, setB2gDueDate, b2gCpv, setB2gCpv, b2gPoRef, setB2gPoRef,
    serviceDoc, newCustomFields,
  } = h;
  return (
    <TabsContent value="options" tabIndex={-1} className="mt-5 space-y-5">
    <FormSection title="Printed on the Document">
      <FormField label="Notes" htmlFor="ni-notes" optional>
        <Textarea id="ni-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes shown on the invoice" />
      </FormField>
      <FormField label="Info Box" htmlFor="ni-info-box" optional hint="Up to 250 characters.">
        <Input id="ni-info-box" className="h-9" maxLength={250} value={infoBox} onChange={(e) => setInfoBox(e.target.value)} placeholder="e.g. warranty or delivery terms" />
      </FormField>
      <FormGrid>
        <FormField label="Logo" htmlFor="newinvoice-logo-mode">
          <Select value={logoMode} onValueChange={(v: any) => setLogoMode(v)}>
            <SelectTrigger id="newinvoice-logo-mode" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="auto">Business Logo</SelectItem><SelectItem value="none">No Logo</SelectItem></SelectContent>
          </Select>
        </FormField>
        <div className="space-y-2 sm:pt-6">
          <OptionCheck id="newinvoice-print-qr" label="Print Online Code / QR" checked={printOnlineCode} onChange={setPrintOnlineCode} />
          <div className="flex items-center gap-1.5">
            <OptionCheck id="newinvoice-print-terms" label="Print Terms & Comments" checked={printTerms} onChange={setPrintTerms} />
            <Link to="/finance?tab=settings&section=documents&focus=terms" target="_blank" rel="noreferrer" title="Open your terms and comments" aria-label="Open your terms and comments in a new tab" className="text-muted-foreground hover:text-foreground">
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </FormGrid>
    </FormSection>

    <FormSection title="When Issued" className="border-t border-hairline pt-4">
      <div className="grid gap-x-3 gap-y-2.5 sm:grid-cols-2">
        <OptionCheck id="newinvoice-submit-mydata" label="Send to AADE on Issue" checked={submitNow} onChange={setSubmitNow} />
        <OptionCheck id="newinvoice-send-email" label="Send by Email on Create" checked={sendEmail} onChange={setSendEmail} />
        <OptionCheck id="newinvoice-include-myf" label="Include in MYF Report" checked={includeInMyf} onChange={setIncludeInMyf} />
        {!serviceDoc && <OptionCheck id="newinvoice-move-stock" label="Move Stock on Issue" checked={moveStock} onChange={setMoveStock} />}
        <OptionCheck id="newinvoice-exclude-pnl" label="Exclude from P&L" checked={excludeFromPnl} onChange={setExcludeFromPnl} />
      </div>
    </FormSection>

    {/* Hidden for retail (11.x) documents. */}
    {!documentType.startsWith('11') && (
      <FormSection title="Public Sector (B2G)" className="border-t border-hairline pt-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <label htmlFor="newinvoice-b2g" className="cursor-pointer text-sm font-medium">Public-Sector Invoice</label>
            <p className="text-xs text-muted-foreground">Sent on the same myDATA envelope, with the references from the contracting authority.</p>
          </div>
          <Switch id="newinvoice-b2g" checked={isB2g} onCheckedChange={setIsB2g} />
        </div>
        {isB2g && (
          <FormGrid>
              <FormField label="Contract Reference (ΑΔΑΜ)" htmlFor="ni-b2g-contract"><Input id="ni-b2g-contract" className="h-9" value={b2gContractRef} onChange={(e) => setB2gContractRef(e.target.value)} placeholder="e.g. 20SYMV006467658" /></FormField>
              <FormField label="Buyer Reference" htmlFor="ni-b2g-buyer-ref"><Input id="ni-b2g-buyer-ref" className="h-9" value={b2gBuyerRef} onChange={(e) => setB2gBuyerRef(e.target.value)} placeholder="contracting authority" /></FormField>
              <FormField label="Buyer Legal Registration Id" htmlFor="ni-b2g-buyer-reg" optional hint="Defaults to the buyer's VAT number."><Input id="ni-b2g-buyer-reg" className="h-9" value={b2gBuyerReg} onChange={(e) => setB2gBuyerReg(e.target.value)} /></FormField>
              <FormField label="Buyer Identifier (ΚΗΜΔΗΣ/KAE)" htmlFor="ni-b2g-buyer-id"><Input id="ni-b2g-buyer-id" className="h-9" value={b2gBuyerIdentifier} onChange={(e) => setB2gBuyerIdentifier(e.target.value)} placeholder="e.g. 1007.909.0001" /></FormField>
              <FormField label="Budget Identifier" htmlFor="ni-b2g-budget"><Input id="ni-b2g-budget" className="h-9" value={b2gBudgetIdentifier} onChange={(e) => setB2gBudgetIdentifier(e.target.value)} placeholder="ΚΑΕ / budget code" /></FormField>
              <FormField label="Payment Due Date" htmlFor="ni-b2g-due"><Input id="ni-b2g-due" type="date" className="h-9" value={b2gDueDate} onChange={(e) => setB2gDueDate(e.target.value)} /></FormField>
              <FormField label="CPV code" htmlFor="ni-b2g-cpv" hint="Used on lines whose product has none."><Input id="ni-b2g-cpv" className="h-9" value={b2gCpv} onChange={(e) => setB2gCpv(e.target.value)} placeholder="e.g. 44111000-4" /></FormField>
              <FormField label="Purchase Order Reference" htmlFor="ni-b2g-po" optional><Input id="ni-b2g-po" className="h-9" value={b2gPoRef} onChange={(e) => setB2gPoRef(e.target.value)} /></FormField>
          </FormGrid>
        )}
      </FormSection>
    )}
        {!editInvoiceId && newCustomFields.section}
      </TabsContent>
  );
};
