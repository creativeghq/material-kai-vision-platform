import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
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

/** The 0% VAT reasons that can apply to THIS buyer. Rare but legal ones open on request; impossible ones never show. */
export const ExemptionReasonSelect: React.FC<Props> = ({ id, value, onChange, buyer, disabled, className }) => {
  const [showRare, setShowRare] = useState(false);
  const [open, setOpen] = useState(false);
  const fitOf = (code: number) => exemptionFit(code, buyer);
  const blocked = !!value && fitOf(Number(value)) === 'never';
  const usual = MYDATA_EXEMPTION_CATEGORIES.filter((c) => fitOf(c.code) === 'usual');
  const rare = MYDATA_EXEMPTION_CATEGORIES.filter((c) => fitOf(c.code) === 'rare');
  const rareShown = showRare ? rare : rare.filter((c) => String(c.code) === value);
  const item = (c: (typeof rare)[number]) => <SelectItem key={c.code} value={String(c.code)}>{c.code} · {c.label}</SelectItem>;
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <Select value={blocked ? '' : value} onValueChange={onChange} disabled={disabled} open={open} onOpenChange={setOpen}>
        <SelectTrigger id={id} className={className}><SelectValue placeholder="Pick the reason (required)" /></SelectTrigger>
        <SelectContent className="max-h-72">
          {usual.map(item)}
          {rareShown.length > 0 && <SelectGroup><SelectLabel>Rare Reasons</SelectLabel>{rareShown.map(item)}</SelectGroup>}
        </SelectContent>
      </Select>
      {blocked && <p className="text-xs text-destructive">Reason {value} cannot be used for this customer. Pick another.</p>}
      {rare.length > 0 && (
        <Button type="button" size="sm" variant="ghost" className="h-6 px-1 text-xs text-muted-foreground" disabled={disabled}
          onClick={() => { setShowRare(!showRare); setOpen(!showRare); }}>
          {showRare ? <ChevronUp className="mr-1 h-3.5 w-3.5" /> : <ChevronDown className="mr-1 h-3.5 w-3.5" />}
          {showRare ? 'Hide rare reasons' : `Show ${rare.length} rare reasons`}
        </Button>
      )}
    </div>
  );
};
