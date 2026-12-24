// GENERATED MIRROR of src/modules/finance/taxObligations.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

// What a business owes the state, by kind. Enforced by planned_payments_obligation_kind_check.
export const TAX_OBLIGATION_KINDS = ['vat', 'withheld_income_tax', 'efka', 'income_tax', 'enfia', 'other_tax'] as const;
export type TaxObligationKind = (typeof TAX_OBLIGATION_KINDS)[number];

export type TaxAuthority = 'aade' | 'efka';

export const TAX_OBLIGATION_META: Record<TaxObligationKind, { label: string; greek: string; authority: TaxAuthority | null; category: 'tax' | 'social_security' }> = {
  vat: { label: 'VAT', greek: 'ΦΠΑ', authority: 'aade', category: 'tax' },
  withheld_income_tax: { label: 'Payroll Income Tax', greek: 'ΦΜΥ', authority: 'aade', category: 'tax' },
  efka: { label: 'EFKA Contributions', greek: 'ΕΦΚΑ', authority: 'efka', category: 'social_security' },
  income_tax: { label: 'Income Tax', greek: 'Φόρος Εισοδήματος', authority: 'aade', category: 'tax' },
  enfia: { label: 'ENFIA', greek: 'ΕΝΦΙΑ', authority: 'aade', category: 'tax' },
  other_tax: { label: 'Other Tax', greek: 'Λοιποί Φόροι', authority: null, category: 'tax' },
};

export const TAX_AUTHORITY_LABEL: Record<TaxAuthority, string> = { aade: 'AADE', efka: 'e-EFKA' };

export function isTaxObligationKind(v: unknown): v is TaxObligationKind {
  return typeof v === 'string' && (TAX_OBLIGATION_KINDS as readonly string[]).includes(v);
}
