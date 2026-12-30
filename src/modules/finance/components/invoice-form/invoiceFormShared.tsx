import { Checkbox } from '@/components/core/ui/checkbox';
import { parseDecimalOr } from '@/utils/decimal';
import type { LineItem, TaxRef } from '@/modules/finance/components/invoice-form/invoiceFormTypes';

/** The only document type on which myDATA accepts a line-level `invoiceDetailType`. */
export const DETAIL_TYPE_DOC_CODES = new Set(['1.5']);

/** One on/off option: the box sits beside its label, not across the column from it. */
export const OptionCheck = ({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) => (
  <label htmlFor={id} className="flex cursor-pointer items-center gap-2 text-sm">
    <Checkbox id={id} disabled={disabled} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
    <span>{label}</span>
  </label>
);

/** Resolve a line's tax amount for one bucket. */
export const taxAmountOf = (refs: TaxRef[], code: string, manualAmount: string, lineNet: number, quantity = 1): number => {
  if (!code) return 0;
  const r = refs.find((x) => x.code === code);
  if (r && r.rate_kind === 'percent') return lineNet * (Number(r.rate) || 0) / 100;
  if (r && r.rate_kind === 'per_unit' && r.rate != null) return Number(r.rate) * quantity;
  return parseDecimalOr(manualAmount, 0);
};

/** True when the chosen category derives its own amount, so the box is read-only. */
export const isDerivedCat = (refs: TaxRef[], code: string): boolean => {
  const r = refs.find((x) => x.code === code);
  return !!r && (r.rate_kind === 'percent' || (r.rate_kind === 'per_unit' && r.rate != null));
};

export const taxOptionLabel = (r: TaxRef): string => {
  if (r.rate_kind === 'percent') return `${r.description} — ${r.rate}%`;
  if (r.rate_kind === 'per_unit' && r.rate != null) return `${r.description} — ${r.rate}/unit`;
  return `${r.description} (amount)`;
};

export const PRODUCT_SUGGEST_MIN = 3;

export const emptyLine = (g?: Partial<LineItem>): LineItem => ({
  description: '', sku: '', quantity: '1', unit_price: '0', unit_cost: '', discount: '', unit: '',
  // A stored discount is always an amount.
  discount_mode: g?.discount ? 'amount' : 'percent',
  measurement_unit_code: '', selected_attributes: {}, color: '', size: '',
  vat_category: '', vat_exemption: '',
  income_classification_type: '',
  income_classification_category: '',
  fees_category: '', stamp_duty_category: '', other_taxes_category: '',
  fees: '', stamp_duty: '', other_taxes: '', deductions: '', line_comments: '',
  invoice_detail_type: '', is_other_taxes_line: false,
  // Merge any provided fields last so globals (unit/VAT/income class) AND prefills
  // (a real-estate commission line's description + unit_price) both apply.
  ...g,
});
