import React from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import type { FinanceCategory } from '@/modules/finance/services/financeCategoriesService';

const NONE = '__none';

/** Inline category picker for a document row. `currentName` keeps a deactivated category visible. */
export const CategoryCell: React.FC<{
  value: string | null;
  options: FinanceCategory[];
  onChange: (categoryId: string | null) => void;
  currentName?: string | null;
}> = ({ value, options, onChange, currentName }) => (
  <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
    <SelectTrigger className="h-7 w-40 text-xs" aria-label="Category"><SelectValue placeholder="No category" /></SelectTrigger>
    <SelectContent>
      <SelectItem value={NONE}><span className="text-muted-foreground">— No category —</span></SelectItem>
      {value && currentName && !options.some((c) => c.id === value) && <SelectItem value={value}>{currentName} (inactive)</SelectItem>}
      {options.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
    </SelectContent>
  </Select>
);
