import React from 'react';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { MYDATA_EXEMPTION_CATEGORIES, exemptionFit, type ExemptionBuyer } from '@/lib/mydataExemptionCategories';

interface Props {
  id: string;
  value: string;
  onChange: (code: string) => void;
  buyer: ExemptionBuyer;
  disabled?: boolean;
  className?: string;
}

/** The 0% VAT reasons that can apply to THIS buyer. Rare but legal ones sit last, under their own heading; impossible ones never show. */
export const ExemptionReasonSelect: React.FC<Props> = ({ id, value, onChange, buyer, disabled, className }) => {
  const fitOf = (code: number) => exemptionFit(code, buyer);
  const blocked = !!value && fitOf(Number(value)) === 'never';
  const usual = MYDATA_EXEMPTION_CATEGORIES.filter((c) => fitOf(c.code) === 'usual');
  const rare = MYDATA_EXEMPTION_CATEGORIES.filter((c) => fitOf(c.code) === 'rare');
  const item = (c: (typeof rare)[number]) => <SelectItem key={c.code} value={String(c.code)}>{c.code} · {c.label}</SelectItem>;
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <Select value={blocked ? '' : value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className={className}><SelectValue placeholder="Pick the reason (required)" /></SelectTrigger>
        <SelectContent className="max-h-72">
          {usual.map(item)}
          {rare.length > 0 && <SelectGroup><SelectLabel>Rare Reasons</SelectLabel>{rare.map(item)}</SelectGroup>}
        </SelectContent>
      </Select>
      {blocked && <p className="text-xs text-destructive">Reason {value} cannot be used for this customer. Pick another.</p>}
    </div>
  );
};
