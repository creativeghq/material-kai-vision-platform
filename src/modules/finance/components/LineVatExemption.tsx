import React from 'react';
import { Label } from '@/components/core/ui/label';
import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { MYDATA_EXEMPTION_CATEGORIES, mydataExemptionLabel } from '@/lib/mydataExemptionCategories';
import type { ExemptionSuggestion } from '@/modules/finance/utils/vatExemptionRules';

interface Props {
  id: string;
  value: string;
  onChange: (code: string) => void;
  suggestion: ExemptionSuggestion | null;
  /** The buyer's standing cause, used when the line states none. */
  inherited: string | null;
}

/** Why a 0% line carries no VAT. AADE refuses the line without it, so it sits on the row, not in its details. */
export const LineVatExemption: React.FC<Props> = ({ id, value, onChange, suggestion, inherited }) => {
  const suggested = suggestion?.code != null && String(suggestion.code) !== value ? suggestion : null;
  return (
    <div className="space-y-1 border-t border-hairline px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id} className="text-xs">Reason for 0% VAT</Label>
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger id={id} className="h-8 min-w-0 flex-1 text-xs"><SelectValue placeholder="Pick the reason (required)" /></SelectTrigger>
          <SelectContent className="max-h-72">
            {MYDATA_EXEMPTION_CATEGORIES.map((c) => (
              <SelectItem key={c.code} value={String(c.code)}>{c.code} · {c.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {suggested && (
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => onChange(String(suggested.code))}>
            Use {suggested.code}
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
