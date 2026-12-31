import React, { useState } from 'react';
import { exemptionFit, type ExemptionBuyer } from '@/lib/mydataExemptionCategories';
import { ExemptionReasonSelect } from '@/modules/finance/components/ExemptionReasonSelect';
import type { ExemptionSuggestion } from '@/modules/finance/utils/vatExemptionRules';
import { Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { FormField } from '@/components/core/ui/form-layout';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';

// Pick (or clear) the supplier we buy a product from — searches CRM companies flagged as suppliers.
/**
 * What a line IS, as far as the warehouse is concerned. Two answers, and the operator has to give
 * one of them — nothing in the data can infer it:
 */
/**
 * WHY a line is 0% VAT.
 *
 * An order may carry 0% for as long as it stays an order — it declares nothing. The cause becomes
 * mandatory at the moment the rate turns into a fiscal claim, so `generate_invoice_from_order`
 * refuses without one and this is where that refusal is answered. Codes are the ΑΑΔΕ catalog, not
 * free text: the number is what myDATA receives, and a wrong one is rejected at submission.
 */
export const VatExemptionDialog: React.FC<{
  label: string;
  current: number | null;
  /** The customer's standing cause, which this line inherits when it states none. */
  inheritedFromParty: number | null;
  busy?: boolean;
  onClose: () => void;
  onApply: (code: number | null) => void;
  /** What the rules infer from the buyer + the line. A DEFAULT, never an auto-apply. */
  suggestion?: ExemptionSuggestion;
  buyer: ExemptionBuyer;
}> = ({ label, current, inheritedFromParty, suggestion, buyer, busy, onClose, onApply }) => {
  // Pre-select the suggestion only when nothing is set yet and it is confident. A low-confidence
  // guess sitting pre-filled in the box is the same as deciding for the operator, which is the one
  // thing neither Novus nor AADE will do for us either — the cause is the issuer's own claim.
  const [code, setCode] = useState<string>(
    current != null ? String(current)
      : suggestion?.code != null && suggestion.confidence === 'high' ? String(suggestion.code)
      : '',
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Why is “{label}” 0% VAT?</DialogTitle>
          <DialogDescription>
            myDATA requires an exemption cause on every 0% line. The order is fine without one —
            this is only needed before it can become an invoice.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {suggestion && (
            <div className={`rounded-md border px-3 py-2 text-xs ${
              suggestion.confidence === 'high'
                ? 'border-hairline bg-muted/20'
                : 'border-primary/40 bg-[hsl(var(--accent-soft))]'}`}>
              <div className="flex items-center gap-1.5 font-medium">
                {suggestion.confidence === 'high'
                  ? <CheckCircle2 className="h-3 w-3 text-foreground" />
                  : <AlertTriangle className="h-3 w-3 text-primary" />}
                {suggestion.code != null
                  ? <span>Suggested: cause {suggestion.code}</span>
                  : <span>No exemption suggested</span>}
                {suggestion.confidence === 'low' && (
                  <span className="text-muted-foreground">· check before accepting</span>
                )}
              </div>
              {suggestion.label && <p className="mt-0.5 text-muted-foreground">{suggestion.label}</p>}
              <p className="mt-1 text-muted-foreground">{suggestion.rationale}</p>
              {suggestion.caveat && <p className="mt-1 text-primary">{suggestion.caveat}</p>}
              {suggestion.code != null && String(suggestion.code) !== code && (
                <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" disabled={busy}
                  onClick={() => setCode(String(suggestion.code))}>
                  Use Cause {suggestion.code}
                </Button>
              )}
            </div>
          )}
          {inheritedFromParty != null && current == null && (
            <p className="rounded-md border border-hairline bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              This line already inherits <span className="font-medium text-foreground">cause {inheritedFromParty}</span> from
              the customer’s record. Set one here only to override it for this line.
            </p>
          )}
          <FormField label="Exemption Cause" htmlFor="vat-exemption-cause">
            <ExemptionReasonSelect id="vat-exemption-cause" className="w-full" value={code} onChange={setCode} buyer={buyer} disabled={busy} />
          </FormField>
        </div>
        <DialogFooter>
          {current != null && (
            <Button variant="ghost" disabled={busy} onClick={() => onApply(null)}>Clear</Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button disabled={busy || !code || exemptionFit(Number(code), buyer) === 'never'} onClick={() => onApply(parseInt(code, 10))}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null} Set Reason
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
