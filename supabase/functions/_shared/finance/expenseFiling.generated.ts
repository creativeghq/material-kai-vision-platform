// GENERATED MIRROR of src/modules/finance/expenseFiling.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** What a purchase from abroad is filed as with ΑΑΔΕ (14.x). SQL holds the refusals; this only fills the form. */

export type PurchaseKind = 'goods' | 'services';

/** myDATA vatCategory → rate. */
export const MYDATA_VAT_RATE: Record<number, number> = { 1: 24, 2: 13, 3: 6, 4: 17, 5: 9, 6: 4, 7: 0, 8: 0 };

export function expenseFilingType(kind: PurchaseKind, supplierInEu: boolean): '14.1' | '14.2' | '14.3' | '14.4' {
  if (kind === 'goods') return supplierInEu ? '14.1' : '14.2';
  return supplierInEu ? '14.3' : '14.4';
}

/** A supplier's credit note is one type whatever it reverses; goods or services show in its VAT return field. */
export const CREDIT_FILING_TYPE = '14.31';

export function purchaseKindOf(filed: { doc_type?: string | null; expenses_classification?: { classification_type?: string | null }[] | null } | null): PurchaseKind {
  const services = filed?.doc_type === '14.3' || filed?.doc_type === '14.4'
    || (filed?.expenses_classification ?? []).some((c) => c.classification_type === 'VAT_365' || c.classification_type === 'VAT_366');
  return services ? 'services' : 'goods';
}

/** The VAT return field the self-assessed VAT belongs to. category2_7 = fixed assets. */
export function vatReturnField(kind: PurchaseKind, supplierInEu: boolean, category: string): string {
  if (kind === 'services') return supplierInEu ? 'VAT_365' : 'VAT_366';
  if (supplierInEu) return 'VAT_364';
  return category === 'category2_7' ? 'VAT_362' : 'VAT_363';
}

/** Why a document is not offered for filing, or null when it is. */
export function filingBlockedReason(doc: {
  source?: string | null; mark?: string | null; mydata_mark?: string | null; status?: string | null; issuer_country?: string | null;
}): string | null {
  if (doc.mark || doc.mydata_mark) return 'ΑΑΔΕ already holds this document.';
  if (doc.status === 'unconfirmed') return 'Confirm the document first: it was read from a file.';
  if (doc.status === 'dismissed') return 'Dismissed. Undismiss it first.';
  const country = (doc.issuer_country ?? '').toUpperCase();
  if (country === 'GR' || country === 'EL') return 'A Greek supplier files its own invoice.';
  return null;
}

export type FilingState = 'to_confirm' | 'not_filed' | 'refused' | 'unknown';

export const FILING_STATE_LABEL: Record<FilingState, string> = {
  to_confirm: 'To Confirm First',
  not_filed: 'Not Filed',
  refused: 'Refused by ΑΑΔΕ',
  unknown: 'No Answer from ΑΑΔΕ',
};

export const daysAgo = (days: number): string => (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
