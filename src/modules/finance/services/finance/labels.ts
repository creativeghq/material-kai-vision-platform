import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';
import type { BankAccountKind } from './types/payment';
import type { AgeBucket } from './types/report';

/** Human display labels for payment methods (Title Case). */
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Payment on Hands',
  card: 'Card',
  iris: 'IRIS',
  bank_transfer: 'Bank Payment',
  check: 'Check Payment',
  other: 'Other',
};

/** Title-case a payment method for display; falls back gracefully for unknown values. */
export const paymentMethodLabel = (m: string | null | undefined): string =>
  (m && PAYMENT_METHOD_LABEL[m as PaymentMethod]) ||
  (m ? m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '');

/**
 * Which payment methods are meaningful for a given account kind.
 *
 * The account already says HOW the money moved for every kind except `bank` (a transfer and a
 * cheque both clear through the same bank account) and `other`. So the UI only asks for a
 * method in those two cases — everywhere else it is derived, not typed.
 */
export const methodsForAccountKind = (kind: BankAccountKind | null | undefined): PaymentMethod[] => {
  switch (kind) {
    case 'cash': return ['cash'];
    case 'card': return ['card'];
    case 'online': return ['other'];
    // Bank accounts clear three ways the operator cares about: a transfer (Bank Payment), a cheque
    // (Check Payment), or cash handed over (Payment on Hands). 'other'/'card' stay valid enum values
    // for legacy rows but aren't offered here.
    case 'bank': return ['bank_transfer', 'check', 'cash'];
    default: return ['bank_transfer', 'cash', 'check'];
  }
};

/** The method implied by an account kind — used when the UI doesn't ask. */
export const defaultMethodForAccountKind = (kind: BankAccountKind | null | undefined): PaymentMethod =>
  methodsForAccountKind(kind)[0];

/** Group headings for the "Paid from" picker, in display order. */
export const ACCOUNT_KIND_LABEL: Record<BankAccountKind, string> = {
  bank: 'Banks',
  cash: 'Cash',
  card: 'Cards',
  online: 'Online',
  other: 'Other',
};

export const ACCOUNT_KIND_ORDER: BankAccountKind[] = ['bank', 'cash', 'card', 'online', 'other'];

export const SETTLED_OUTSIDE_LABEL = 'Settled Outside Our Accounts';

export function formatPct(value: number | null | undefined): string {
  if (value == null) return '—';
  return `${value.toFixed(1)}%`;
}

export function ageBucketLabel(b: AgeBucket): string {
  switch (b) {
    case 'current': return 'Current';
    case '0-30': return '0–30 days';
    case '31-60': return '31–60 days';
    case '61-90': return '61–90 days';
    case '90+': return '90+ days';
    case 'paid': return 'Paid';
    case 'no_due_date': return 'No due date';
    default: return b;
  }
}
