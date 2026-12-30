import React from 'react';
import { Check } from 'lucide-react';
import { Label } from '@/components/core/ui/label';
import { Button } from '@/components/core/ui/button';
import { ExemptionReasonSelect } from '@/modules/finance/components/ExemptionReasonSelect';
import { exemptionFit, mydataExemptionLabel, type ExemptionBuyer } from '@/lib/mydataExemptionCategories';
import type { ExemptionSuggestion } from '@/modules/finance/utils/vatExemptionRules';

interface Props {
  id: string;
  value: string;
  onChange: (code: string) => void;
  buyer: ExemptionBuyer;
  suggestion: ExemptionSuggestion | null;
  /** The buyer's standing cause, used when the line states none. */
  inherited: string | null;
}

/** Why a 0% line carries no VAT. AADE refuses the line without it, so it sits on the row, not in its details. */
export const LineVatExemption: React.FC<Props> = ({ id, value, onChange, buyer, suggestion, inherited }) => {
  const suggested = suggestion?.code != null && String(suggestion.code) !== value
    && exemptionFit(suggestion.code, buyer) !== 'never' ? suggestion : null;
  return (
    <div className="space-y-1 border-t border-hairline px-3 py-2">
      <div className="flex flex-wrap items-start gap-2">
        <Label htmlFor={id} className="pt-2 text-xs">Reason for 0% VAT</Label>
        <ExemptionReasonSelect id={id} value={value} onChange={onChange} buyer={buyer} className="h-8 text-xs" />
        {suggested && (
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => onChange(String(suggested.code))}>
            <Check className="mr-1 h-3.5 w-3.5" /> Use {suggested.code}
          </Button>
        )}
      </div>
      {suggested && (
        <p className="text-xs text-muted-foreground">
          Suggested: {suggested.code} · {suggested.label}. {suggested.rationale}{suggested.caveat ? ` ${suggested.caveat}` : ''}
        </p>
      )}
      {!value && inherited && (
        <p className="text-xs text-muted-foreground">Left empty, it uses the customer&apos;s own reason: {inherited} · {mydataExemptionLabel(inherited)}.</p>
      )}
    </div>
  );
};
