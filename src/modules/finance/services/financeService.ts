// Sales/Finance module — single service surface.
// Owns everything finance-related: invoices, payments, allocations,
// purchase orders, supplier bills, credit notes, quote activities,
// and report aggregations (AR/AP aging, P&L, cash flow, follow-up queue).

import type { TaxObligationKind } from '@/modules/finance/taxObligations';
import { supabase } from '@/integrations/supabase/client';
import { edgeError, edgeErrorMessage } from '@/utils/edgeError';
import type { ReadDocument } from '@/modules/finance/utils/documentRowsToInvoice';
import { isValidIban, normalizeIban } from '@/utils/iban';
import { fileToBase64 } from '@/services/receiptScanService';
import { round2, extractNet, vatCategory } from '@/modules/finance/lib/vatMath';
import { flowEventService } from '@/services/flows/flowEventService';
import { EmailSendError } from '@/modules/email/services/emailService';
import { unwrapEmailSendError } from '@/modules/email/lib/emailSenderGate';
import type { BuyerIdentity, SalesDocumentKind } from '@/modules/finance/utils/salesDocumentKind';
import { salesDocumentKindFor, salesDocumentKindReason } from '@/modules/finance/utils/salesDocumentKind';
import { toLocalISODate } from '@/utils/datetime';
import { compareInvoicesNewestFirst } from '@/modules/finance/lib/invoiceOrder';

// ─── Finance flow events (fire-and-forget) ───────────────────────────────────
// Emitted when a document is issued or a payment is received, so seeded
// system-default flows can notify the workspace + email the customer. Never
// throws — a flow failure must not break issuance/payment recording.

/** Resolve a party's display name + email + linked app user (for bell + email). */
async function resolvePartyContactInfo(
  companyId: string | null | undefined,
  contactId: string | null | undefined,
): Promise<{ name: string | null; email: string | null; userId: string | null }> {
  try {
    if (companyId) {
      const { data } = await supabase.from('crm_companies').select('name, email').eq('id', companyId).maybeSingle();
      return { name: (data?.name as string) ?? null, email: (data?.email as string) ?? null, userId: null };
    }
    if (contactId) {
      const { data } = await supabase.from('crm_contacts').select('name, first_name, last_name, email, user_id').eq('id', contactId).maybeSingle();
      const name = (data?.name as string) || [data?.first_name, data?.last_name].filter(Boolean).join(' ') || null;
      return { name, email: (data?.email as string) ?? null, userId: (data?.user_id as string) ?? null };
    }
  } catch { /* non-fatal */ }
  return { name: null, email: null, userId: null };
}

/**
 * Fire the invoice_issued / receipt_issued flow (notify workspace + email customer) for a
 * freshly-issued document. These are SERVER_ONLY_EVENTS in flow-engine — the browser is
 * forbidden from emitting them (a client emit 403s and is silently dropped), so we relay through
 * the finance-issue-invoice edge function, which emits from trusted server code. Fire-and-forget:
 * a flow hiccup must never break issuance.
 */
async function emitDocumentIssuedEvent(invoiceId: string): Promise<void> {
  try {
    await supabase.functions.invoke('finance-issue-invoice', {
      body: { emit_issued: { invoice_id: invoiceId } },
    });
  } catch { /* flow emit is best-effort */ }
}

// Types

export type InvoiceStatus =
  | 'draft'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'credit_noted'
  | 'void';

export interface Invoice {
  id: string;
  workspace_id: string;
  internal_number: string;
  display_number?: string | null;
  quote_id: string | null;
  customer_contact_id: string | null;
  customer_company_id: string | null;
  status: InvoiceStatus;
  currency: string;
  subtotal_net: number;
  vat_rate: number;
  vat_amount: number;
  total: number;
  /** CASH only. Credit-note settlement is `amount_credited` — see the note there. */
  amount_paid: number;
  /**
   * Settled by credit note rather than by cash.
   *
   * `_recompute_invoice_status_after_allocation` splits the two on purpose: it sums allocations
   * carrying a `credit_note_id` into this column and leaves `amount_paid` as money that actually
   * arrived, so `paid_at` never claims a date for an invoice nobody paid. Both reduce `amount_due`.
   * The column was maintained correctly from the day it shipped and read by nothing — this type
   * did not even declare it — so a credited invoice and a paid one rendered identically.
   */
  amount_credited: number;
  amount_due: number;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  payment_terms_days: number | null;
  category_id: string | null;
  notes: string | null;
  /** Invoice design template snapshot (set at creation; nullable for legacy rows). */
  template_id: string | null;
  template_colors: Record<string, string> | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  product_id: string | null;
  source_quote_item_id: string | null;
  description: string | null;
  sku: string | null;
  unit: string | null;
  quantity: number;
  unit_price: number;
  discounted_price: number | null;
  unit_cost_snapshot: number | null;
  line_total: number;
  /** Null while the unit cost is unknown. */
  line_cost: number | null;
  line_margin: number | null;
  added_at: string;
  net_value?: number | null;
  vat_amount?: number | null;
  vat_category?: number | null;
  vat_exemption_category?: number | null;
  selected_size?: string | null;
  selected_color?: string | null;
  line_comments?: string | null;
  income_classification_type?: string | null;
  income_classification_category?: string | null;
  fees_amount?: number | null;
  stamp_duty_amount?: number | null;
  other_taxes_amount?: number | null;
  withheld_amount?: number | null;
  deductions_amount?: number | null;
}

export interface InvoiceWithItems extends Invoice {
  items: InvoiceItem[];
  payments?: PaymentWithAllocation[];
  credit_notes?: CreditNote[];
}

/**
 * The rungs of the markup ladder, in the order `_pricing_markup_ladder` tries them:
 * product → brand → supplier → category → the workspace default.
 */
export type PricingRuleScope = 'category' | 'product' | 'brand' | 'supplier';

export type PaymentDirection = 'in' | 'out';
/**
 * Mirrors `payments_method_check`. `iris` was added 2026-07-31: the POS offers
 * cash / card / IRIS and stamps the right AADE code (3 / 7 / 8) on the fiscal document, but
 * the ledger had no IRIS member, so the register recorded it as `card` — making the ledger
 * disagree with the filed document and collapsing IRIS into card in the Z-report breakdown.
 */
// One source (#391). Re-exported so existing imports from this service keep working.
export { PAYMENT_METHODS, isPaymentMethod } from '../paymentVocabulary';
export type { PaymentMethod } from '../paymentVocabulary';

// Also imported: a re-export does not bind the name locally.
import type { PaymentMethod } from '../paymentVocabulary';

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

export interface Payment {
  id: string;
  workspace_id: string;
  direction: PaymentDirection;
  amount: number;
  currency: string;
  method: PaymentMethod | null;
  paid_at: string;
  counterparty_contact_id: string | null;
  counterparty_company_id: string | null;
  bank_account_id: string | null;
  settled_outside?: boolean;
  reference: string | null;
  notes: string | null;
  created_at: string;
}

export const SETTLED_OUTSIDE_LABEL = 'Settled Outside Our Accounts';

export type BankAccountKind = 'bank' | 'cash' | 'card' | 'online' | 'other';

export interface BankAccount {
  id: string;
  workspace_id: string;
  name: string;
  kind: BankAccountKind;
  currency: string;
  iban: string | null;
  bic: string | null;
  account_ref: string | null;
  opening_balance: number;
  is_default: boolean;
  is_active: boolean;
  show_on_invoice: boolean;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface BankAccountBalance {
  bank_account_id: string;
  workspace_id: string;
  name: string;
  kind: BankAccountKind;
  currency: string;
  iban: string | null;
  bic: string | null;
  account_ref: string | null;
  is_active: boolean;
  is_default: boolean;
  sort_order: number;
  opening_balance: number;
  show_on_invoice: boolean;
  total_in: number;
  total_out: number;
  current_balance: number;
  payment_count: number;
  /**
   * The rail this account can SEND money on, derived by `vw_bank_account_balances` — never
   * re-decided here from provider columns, or a picker starts offering accounts the server
   * refuses. NULL means the account can record a payment but cannot instruct one.
   */
  payout_provider: 'revolut' | 'viva' | null;
}

export interface PaymentAllocation {
  id: string;
  payment_id: string;
  invoice_id: string | null;
  supplier_bill_id: string | null;
  amount: number;
  created_at: string;
}

export interface PaymentWithAllocation extends Payment {
  allocations: PaymentAllocation[];
  credit_number?: string | null;
  // Enriched by listPayments for the Payments list (party label + order number for the row).
  party_name?: string | null;
  order_number?: string | null;
  /** Cash on this payment not settled against anything — DERIVED by `get_payment_remainders`.
   *  Present only on rows from `listPayments`; never recompute it from `allocations`. */
  unallocated?: number;
  /** Which account the money moved through — what the lists print instead of `method`. */
  bank_account_name?: string | null;
  /** What this payment settled, one entry per allocation — so the money ledger says which
   *  invoice / expense / order it went against, not just how much was allocated. Credit-note
   *  allocations never appear here: they are sourced from a credit note, not a payment. */
  settled?: Array<{
    kind: 'invoice' | 'expense' | 'order';
    id: string;
    label: string;
    amount: number;
  }>;
}

/** What an order made, and how much of it has already been taken as profit. */
export interface OrderProfitPosition {
  order_id: string;
  currency: string;
  revenue_net: number;
  cogs: number;
  margin: number;
  /** Already taken (non-reversed). */
  allocated: number;
  /** margin − allocated, never negative. */
  available: number;
}

/**
 * What is takeable across one party's sales orders. `available` is the sum of the per-order
 * `available` figures — the same derivation, aggregated — so the party button and the order
 * button can never offer different amounts for the same margin.
 */
export interface PartyProfitPosition {
  currency: string;
  margin: number;
  allocated: number;
  /** margin − allocated across the party, never negative. The cap the RPC re-reads and enforces. */
  available: number;
  /** How many orders still carry something. 0 with `available` 0 means there is nothing to take. */
  order_count: number;
  /** Where it sits, oldest first — the order the spread will fill in. */
  orders: Array<{ order_id: string; order_number: string | null; available: number }>;
}

/** Margin taken off an order as profit (see `allocateOrderProfit`). */
export interface ProfitAllocation {
  id: string;
  workspace_id: string;
  order_id: string;
  amount: number;
  currency: string;
  category_id: string | null;
  allocated_on: string;
  notes: string | null;
  created_at: string;
  reversed_at: string | null;
}

/** One row of the "Profit taken" report — allocations grouped by category. */
export interface ProfitTakenRow {
  category_id: string | null;
  category_name: string;
  order_count: number;
  amount: number;
  currency: string;
}

/** Customer credit we stopped holding and booked as income (see `releaseCustomerCredit`). */
export interface CreditRelease {
  id: string;
  workspace_id: string;
  counterparty_company_id: string | null;
  counterparty_contact_id: string | null;
  amount: number;
  currency: string;
  released_at: string;
  category_id: string | null;
  notes: string | null;
  created_at: string;
}

export type SupplierBillStatus =
  | 'received'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'disputed'
  | 'void';

export interface SupplierBill {
  id: string;
  workspace_id: string;
  supplier_bill_number: string | null;
  supplier_company_id: string | null;
  supplier_contact_id: string | null;
  status: SupplierBillStatus;
  currency: string;
  subtotal_net: number;
  vat_amount: number;
  total: number;
  amount_paid: number;
  amount_due: number;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * An open expense offered as a payment target, annotated with where it came from.
 *
 * An expense IS a `supplier_bills` row. When it was created from a myDATA received document
 * (the Expenses Inbox), `inbox` carries the originating document. That link lives ONLY on
 * `inbound_documents.created_supplier_bill_id` — there is deliberately no back-pointer column
 * on the bill, so there is nothing to drift out of sync.
 */
export type PnlExclusionKind = 'invoice' | 'supplier_bill' | 'supplier_credit_note' | 'inbound_document' | 'order' | 'quote'
  | 'credit_release' | 'trip_expense_item' | 'time_entry' | 'recurring_expense';

export interface PayableExpense {
  id: string;
  supplier_bill_number: string | null;
  supplier_company_id: string | null;
  supplier_contact_id: string | null;
  supplier_name: string | null;
  /** Resolved display name — CRM company/contact, else the one-off `supplier_name`. */
  party_name: string | null;
  currency: string;
  total: number;
  amount_paid: number;
  amount_due: number;
  issued_at: string | null;
  due_at: string | null;
  status: SupplierBillStatus;
  category_id: string | null;
  notes: string | null;
  /** The order this expense is matched against, if any. One order holds MANY expenses. */
  order_id: string | null;
  /** Non-null when this expense came from the Inbox (a myDATA received document). */
  inbox: {
    document_id: string;
    mark: string;
    issuer_name: string | null;
    issuer_vat: string | null;
    series: string | null;
    aa: string | null;
    issue_date: string | null;
  } | null;
}

/**
 * One thing that settled an expense — a `payment_allocations` row resolved through its SOURCE.
 * An expense is relieved either by cash (a money-out payment) or by a supplier credit note, and
 * BOTH count toward `amount_paid`. Listing only the cash would make "paid so far" disagree with
 * the rows underneath it.
 */
export interface ExpenseSettlement {
  allocation_id: string;
  source: 'payment' | 'supplier_credit_note';
  /** Settled against the expense, in the expense's currency. */
  amount: number;
  /** Payment date, or the credit note's issue date. */
  occurred_at: string;
  /** Payment id when cash; supplier credit note id when credited. */
  source_id: string;
  /** Credit-note number when credited; null for cash. */
  document_number: string | null;
  method: PaymentMethod | null;
  currency: string;
  reference: string | null;
  notes: string | null;
  bank_account_id: string | null;
  /** The account the cash moved through — what the UI shows instead of the derived method. */
  bank_account_name: string | null;
}

/**
 * What `get_payment_remainders` returns for one payment. `unallocated` is the canonical
 * "how much of this cash is still free" — never recompute it from an embedded allocations array.
 */
export interface PaymentRemainder {
  payment_id: string;
  amount: number;
  allocated: number;
  unallocated: number;
  currency: string;
}

/** An already-recorded money-out payment that still has room to be attached to an expense. */
export interface AttachablePayment {
  id: string;
  amount: number;
  allocated: number;
  unallocated: number;
  currency: string;
  paid_at: string;
  method: PaymentMethod | null;
  reference: string | null;
  party_name: string | null;
  counterparty_company_id: string | null;
  counterparty_contact_id: string | null;
}

export type { BuyerIdentity, SalesDocumentKind } from '@/modules/finance/utils/salesDocumentKind';

export type RecurringCadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

/**
 * What a due run produces. `plan` writes a planned_payments reminder — no bill, no payment,
 * nothing in the P&L until it is settled. `bill` writes a supplier bill (and with `auto_pay` a
 * payment too) with no human in it, which is why it is never the default.
 */
export type RecurringCreates = 'plan' | 'bill';

export interface RecurringExpense {
  id: string;
  workspace_id: string;
  category_id: string;
  creates: RecurringCreates;
  /** Which Planning bucket a generated plan lands in. Ignored when `creates` is 'bill'. */
  plan_category: PlannedPaymentCategory;
  supplier_company_id: string | null;
  supplier_contact_id: string | null;
  description: string | null;
  reference_prefix: string | null;
  currency: string;
  subtotal_net: number;
  vat_amount: number;
  cadence: RecurringCadence;
  interval_count: number;
  due_days: number;
  next_run_at: string;
  last_run_at: string | null;
  auto_pay: boolean;
  bank_account_id: string | null;
  payment_method: string | null;
  is_active: boolean;
  notes: string | null;
  /**
   * Defaults stamped onto each generated supplier_bill by `run_due_recurring_expenses`.
   * The BILL carries the real link — job costing reads the bill, never this template — so these
   * are a convenience, not a second place the project/order association lives.
   */
  project_id: string | null;
  order_id: string | null;
  trip_report_id: string | null;
  property_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreditNote {
  id: string;
  workspace_id: string;
  credit_note_number: string;
  invoice_id: string;
  amount: number;
  currency: string;
  reason: string;
  issued_at: string;
  created_at: string;
  /**
   * When the credited goods were physically received back. NULL is the NORMAL case — most credit
   * notes correct money and return nothing, so this must never be read as "the return is pending".
   */
  goods_returned_at?: string | null;
  goods_returned_by?: string | null;
}

export interface SupplierCreditNote {
  id: string;
  workspace_id: string;
  supplier_credit_note_number: string;
  supplier_bill_id: string | null;
  supplier_company_id: string | null;
  supplier_contact_id: string | null;
  currency: string;
  subtotal_net: number;
  vat_amount: number;
  total: number;
  reason: string | null;
  external_mark: string | null;
  status: 'recorded' | 'void';
  issued_at: string;
  created_at: string;
  /** Resolved by `listSupplierCreditNotes`. */
  supplier_name?: string | null;
  supplier_bill_number?: string | null;
}

export type QuoteActivityKind =
  | 'note'
  | 'call'
  | 'email'
  | 'sms'
  | 'meeting'
  | 'follow_up_scheduled'
  | 'status_change'
  | 'viewed'
  | 'sent'
  | 'reminder_dispatched';

export interface QuoteActivity {
  id: string;
  quote_id: string;
  user_id: string | null;
  kind: QuoteActivityKind;
  body: string | null;
  scheduled_for: string | null;
  completed_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type AgeBucket = 'current' | '0-30' | '31-60' | '61-90' | '90+' | 'paid' | 'no_due_date';

export interface AgingRow {
  id: string;
  workspace_id: string;
  customer_contact_id?: string | null;
  customer_company_id?: string | null;
  supplier_contact_id?: string | null;
  supplier_company_id?: string | null;
  internal_number?: string;
  supplier_bill_number?: string | null;
  total: number;
  amount_paid: number;
  amount_due: number;
  /**
   * The document's own currency, from vw_ar_aging / vw_ap_aging.
   *
   * Absent, every AR/AP figure falls through to formatMoney's EUR
   * default: a USD invoice's 1,000 rendered as €1,000 AND was summed into the € bucket totals,
   * the DSO base and the AR-outstanding KPI. Synthesised rows (orders, credits) must set it from
   * their own source row, never assume the workspace base.
   */
  currency: string;
  due_at: string | null;
  issued_at: string | null;
  status: string;
  age_bucket: AgeBucket;
  days_overdue: number;
  /** The date the row actually ages against. Same as `due_at` for invoices/bills; for an
   *  un-invoiced order it falls back to order date + the workspace's default payment terms, so
   *  real overdue money can't hide in the "no due date" bucket. */
  effective_due_at?: string | null;
  /** True when `effective_due_at` came from payment terms rather than an operator-set date. */
  due_from_terms?: boolean;
  /** 'invoice' = invoice/supplier bill; 'order' = confirmed, not invoiced; 'opening_balance' =
   *  carried-over balance; 'credit' = money we HOLD for a customer, positive and never in "owed" sums. */
  entry_kind?: 'invoice' | 'manual' | 'order' | 'credit' | 'opening_balance';
  /** The party the row belongs to (receivables rows from `get_receivables_aging`). */
  party_type?: 'company' | 'contact' | null;
  party_id?: string | null;
  /** Free-text label for manual entries (null for invoices/bills). */
  description?: string | null;
  /** Resolved counterparty (supplier/customer) display name, for search + display. */
  party_name?: string | null;
  /** Internal finance category on the document (nullable). */
  category_id?: string | null;
  category_name?: string | null;
  /** Linked order (for 'order' and 'credit' rows) — lets the row open the specific order. */
  order_id?: string | null;
  order_number?: string | null;
  /** Credit document number (for 'credit' rows). */
  credit_number?: string | null;
}

/**
 * Per-customer AR aging roll-up (from vw_customer_aging_buckets).
 * Exclusive buckets by days past due — an outstanding amount lands in exactly one.
 */
export interface CustomerAgingBuckets {
  workspace_id: string;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  party_name: string | null;
  open_doc_count: number;
  total_outstanding: number;
  /** Not yet due / no due date. */
  not_due: number;
  /** 1..30 days past due — "last 30 days". */
  due_0_30: number;
  /** 31..90 days past due — "more than 30 days". */
  due_31_90: number;
  /** >90 days past due — "more than 90 days". */
  due_90_plus: number;
  max_days_overdue: number;
  /**
   * Identity key = COALESCE(company_id, contact_id). A company IS the customer when present.
   * Group and join on this rather than re-deriving the COALESCE per call site — the view used to
   * group on (company_id, contact_id) and split one customer across several rows whenever some of
   * their invoices carried only a company. (audit #287 T3-14)
   */
  customer_id: string | null;
  /**
   * Rows are per (customer, CURRENCY). Amounts are never summed across currencies — a customer
   * with a EUR and a USD invoice previously reported their total as one currency-less number.
   * Anything rendering these MUST show the currency, or two honest rows read as a duplicate bug.
   * (audit #287 T2-8)
   */
  currency: string | null;
}


export interface FollowUpRow {
  id: string;
  workspace_id: string;
  owner_user_id: string;
  quote_number: string | null;
  name: string | null;
  status: string;
  customer_contact_id: string | null;
  customer_company_id: string | null;
  grand_total: number | null;
  currency: string | null;
  submitted_at: string | null;
  last_activity_at: string | null;
  created_at: string;
  days_since_activity: number | null;
  last_activity_logged_at: string | null;
  next_scheduled_follow_up: string | null;
}

export interface PnlRow {
  workspace_id: string;
  period_month: string;
  invoice_count: number;
  revenue_net: number | null;
  cogs: number | null;
  gross_margin: number | null;
  gross_margin_pct: number | null;
}

// The two status vocabularies and the copy that explains them live in the import-free
// `@/modules/finance/pnlStatus`, so a card can read the verdict without pulling this service.
export type { PnlAadeStatus, PnlBooksStatus } from '@/modules/finance/pnlStatus';
import type { PnlAadeStatus, PnlBooksStatus } from '@/modules/finance/pnlStatus';
import type { VatFilingFrequency } from '@/modules/finance/vatReturn';
import { getErrorMessage } from '@/utils/errorText';

/**
 * The period P&L. Three facts that are never merged: what OUR documents say, what AADE holds
 * against our VAT number, and how many received documents nobody has booked as an expense yet —
 * which is what explains any gap between the first two.
 */
export interface PnlOverview {
  period_from: string;
  period_to: string;
  currency: string;
  books_status: PnlBooksStatus;
  books_income: number | null;
  books_expenses: number | null;
  books_net: number | null;
  books_vat_income: number | null;
  books_vat_expense: number | null;
  books_vat_payable: number | null;
  aade_status: PnlAadeStatus;
  aade_income_net: number | null;
  aade_expense_net: number | null;
  aade_net: number | null;
  aade_income_vat: number | null;
  aade_expense_vat: number | null;
  aade_income_docs: number | null;
  aade_expense_docs: number | null;
  aade_months_total: number;
  aade_months_with_figures: number;
  expense_gap_net: number | null;
  income_gap_net: number | null;
  unbooked_docs: number;
  unbooked_net: number;
  unbooked_vat: number;
  unbooked_total: number;
  /** Costs marked settled outside the books: kept OUT of the figures above, counted here. */
  excluded_docs: number;
  excluded_net: number;
  excluded_total: number;
  /** Covers the five settlement figures below: they share one currency or none is summable. */
  settlement_status: PnlBooksStatus;
  settlement_currency: string;
  bills_issued: number;
  billed_total: number | null;
  paid_total: number | null;
  still_owed: number | null;
  ap_outstanding_now: number | null;
  ap_overdue_now: number | null;
  ap_bills_open: number;
  /** The owner categories' share of `books_expenses` — already inside it, never added again. */
  owner_payments: number | null;
  /** `books_net` with the owner payments added back: profit before anything was paid to owners. */
  net_before_owner_payments: number | null;
}

export interface PnlMonthRow {
  period_month: string;
  books_status: PnlBooksStatus;
  books_currency: string | null;
  books_income: number | null;
  books_expenses: number | null;
  books_net: number | null;
  books_vat_income: number | null;
  books_vat_expense: number | null;
  aade_income_net: number | null;
  aade_expense_net: number | null;
  aade_net: number | null;
  aade_income_vat: number | null;
  aade_expense_vat: number | null;
  aade_income_docs: number | null;
  aade_expense_docs: number | null;
  aade_income_status: PnlAadeStatus;
  aade_expense_status: PnlAadeStatus;
  unbooked_docs: number;
  unbooked_net: number;
  unbooked_vat: number;
}

export interface PnlDayRow {
  bucket_start: string;
  bucket_end: string;
  books_status: PnlBooksStatus;
  books_currency: string | null;
  books_income: number | null;
  books_expenses: number | null;
  /** Documents received at ΑΑΔΕ, net, by issue date. ΑΑΔΕ has no per-day income. */
  received_net: number;
  received_docs: number;
  received_status: PnlAadeStatus | null;
}

export interface CashFlowRow {
  workspace_id: string;
  expected_date: string;
  direction: 'in' | 'out';
  amount: number;
}

// Invoices

/**
 * Every `invoice_items` column the browser may select. `unit_cost_snapshot`, `line_cost` and
 * `line_margin` are NOT among them — not selectable by `authenticated` at all since #358, so
 * `select('*')` fails outright rather than over-sharing. Cost arrives via `invoiceItemCosts()`.
 */
const INVOICE_ITEM_SELECT = [
  'id', 'invoice_id', 'product_id', 'source_quote_item_id', 'description', 'sku', 'unit',
  'quantity', 'unit_price', 'discounted_price', 'line_total', 'added_at', 'vat_category',
  'net_value', 'vat_amount', 'income_classification_type', 'income_classification_category',
  'measurement_unit_code', 'selected_attributes', 'selected_color', 'selected_size',
  'withheld_amount', 'withheld_category', 'fees_amount', 'fees_category', 'stamp_duty_amount',
  'stamp_duty_category', 'other_taxes_amount', 'other_taxes_category', 'deductions_amount',
  'line_comments', 'vat_exemption_category', 'taric_code', 'country_of_origin', 'net_mass_kg',
  'invoice_detail_type',
].join(', ');

/** The cost half of an invoice line, as `get_invoice_item_costs` returns it. */
export interface InvoiceLineCost {
  unit_cost_snapshot: number | null;
  line_cost: number | null;
  line_margin: number | null;
}

const _financeServiceCore = {
  // -------- Invoices --------

  async listInvoices(opts: {
    workspaceId?: string;
    status?: InvoiceStatus[];
    customerContactId?: string;
    customerCompanyId?: string;
    limit?: number;
  } = {}): Promise<Invoice[]> {
    let q = supabase.from('invoices').select('*').order('issued_at', { ascending: false, nullsFirst: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.status && opts.status.length > 0) q = q.in('status', opts.status);
    if (opts.customerContactId) q = q.eq('customer_contact_id', opts.customerContactId);
    if (opts.customerCompanyId) q = q.eq('customer_company_id', opts.customerCompanyId);
    if (opts.limit) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) throw error;
    return ((data ?? []) as Invoice[]).sort(compareInvoicesNewestFirst);
  },

  /** "Send email" — email the invoice summary + MARK/QR to the customer. */
  async sendInvoiceEmail(invoiceId: string, to?: string): Promise<{ data: any; error: any }> {
    const { data, error } = await supabase.functions.invoke('finance-send-invoice-email', { body: { invoice_id: invoiceId, to } });
    // Surface a typed error so UI can open the Connect-email gate on `workspace_sender_required`.
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    return { data, error };
  },

  async sendInvoiceReminder(invoiceId: string): Promise<{ sent_to: string }> {
    const { data, error } = await supabase.functions.invoke('finance-send-invoice-email', { body: { invoice_id: invoiceId, mode: 'reminder' } });
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    if (data?.ok === false) throw new Error(data.error ?? 'Reminder not sent');
    return { sent_to: data?.sent_to };
  },

  async sendDocumentEmail(kind: 'credit_note' | 'delivery_note', id: string, to?: string): Promise<{ sent_to: string }> {
    const { data, error } = await supabase.functions.invoke('finance-send-document-email', { body: { [`${kind}_id`]: id, to } });
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    if (data?.ok === false) throw new Error(data.error ?? 'Email not sent');
    return { sent_to: data?.sent_to };
  },

  /** Render (or fetch cached) the customer-facing invoice PDF. Returns a 7-day signed URL. */
  async generateInvoicePdf(invoiceId: string, regenerate = false): Promise<{ pdf_url: string | null; pdf_storage_path: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { invoice_id: invoiceId, regenerate } });
    if (error) throw error;
    if (data && data.ok === false) throw new Error(data.error || 'PDF generation failed');
    return { pdf_url: data?.pdf_url ?? null, pdf_storage_path: data?.pdf_storage_path ?? null };
  },

  /** The EN 16931 UBL file for an invoice or credit note, built from the same derivation as the myDATA envelope. */
  async fetchInvoiceEn16931(id: string, kind: 'invoice' | 'credit_note' = 'invoice'): Promise<{ file_name: string; xml: string; warnings: string[] }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', {
      body: { ...(kind === 'invoice' ? { invoice_id: id } : { credit_note_id: id }), format: 'en16931' },
    });
    if (error) throw error;
    if (!data?.xml) throw new Error(data?.error || 'EN 16931 file not available');
    return { file_name: data.file_name, xml: data.xml, warnings: data.warnings ?? [] };
  },

  /** Render (or fetch cached) the credit-note PDF (5.1/5.2). */
  async generateCreditNotePdf(creditNoteId: string, regenerate = false): Promise<{ pdf_url: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { credit_note_id: creditNoteId, regenerate } });
    if (error) throw error;
    if (data && data.ok === false) throw new Error(data.error || 'PDF generation failed');
    return { pdf_url: data?.pdf_url ?? null };
  },

  /** Payment receipt (απόδειξη είσπραξης) PDF for a recorded payment. */
  async generatePaymentReceiptPdf(paymentId: string, regenerate = false): Promise<{ pdf_url: string | null; pdf_storage_path: string | null; receipt_number: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { payment_id: paymentId, regenerate } });
    if (error) throw error;
    if (data && data.ok === false) throw new Error(data.error || 'Receipt generation failed');
    return { pdf_url: data?.pdf_url ?? null, pdf_storage_path: data?.pdf_storage_path ?? null, receipt_number: data?.receipt_number ?? null };
  },

  /**
   * (Re)send the payment voucher to the counterparty by email — direction-aware, via Flows (never a
   * hardcoded email-api call). Money IN → the customer's receipt (απόδειξη είσπραξης) through the
   * seeded `payment_received` flow. Money OUT → the supplier's payment voucher (απόδειξη πληρωμής)
   * through the seeded `payment_sent` flow. Returns whether an email was on file for that party (the
   * flow no-ops its email step when there isn't one).
   */
  async emailPaymentReceipt(paymentId: string): Promise<{ emailed: boolean; email: string | null }> {
    const { data: p, error } = await supabase.from('payments')
      .select('id, workspace_id, amount, currency, direction, counterparty_company_id, counterparty_contact_id')
      .eq('id', paymentId).single();
    if (error) throw error;
    const out = (p as any).direction === 'out';
    const party = await resolvePartyContactInfo((p as any).counterparty_company_id, (p as any).counterparty_contact_id);
    const currency = (p as any).currency ?? 'EUR';
    const amount = `${Number((p as any).amount).toFixed(2)} ${currency}`;
    let receiptUrl: string | null = null;
    try { receiptUrl = (await financeService.generatePaymentReceiptPdf(paymentId)).pdf_url; } catch { /* voucher optional */ }
    if (out) {
      // Supplier payment voucher — the "Paid to" acknowledgment, via the payment_sent flow.
      const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download the payment voucher</a></p>` : '';
      flowEventService.emit('payment_sent', {
        type: 'payment_sent',
        user_id: party.userId ?? undefined,
        supplier_email: party.email ?? undefined,
        supplier_name: party.name ?? undefined,
        payment_id: paymentId,
        amount,
        currency,
        workspace_id: (p as any).workspace_id,
        receipt_url: receiptUrl ?? undefined,
        receipt_line: receiptLine,
        title: `Payment voucher — ${amount}`,
        body: `A payment of ${amount} to ${party.name ?? 'this supplier'} has been recorded. ${receiptUrl ? 'The voucher is attached below.' : ''}`.trim(),
        action_url: '/finance?tab=doc_payments',
      });
      return { emailed: !!party.email, email: party.email ?? null };
    }
    const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download your receipt</a></p>` : '';
    flowEventService.emit('payment_received', {
      type: 'payment_received',
      user_id: party.userId ?? undefined,
      customer_email: party.email ?? undefined,
      customer_name: party.name ?? undefined,
      payment_id: paymentId,
      amount,
      currency,
      workspace_id: (p as any).workspace_id,
      receipt_url: receiptUrl ?? undefined,
      receipt_line: receiptLine,
      title: `Payment receipt — ${amount}`,
      body: `Your payment of ${amount} has been recorded. ${receiptUrl ? 'Your receipt is attached below.' : ''}`.trim(),
      action_url: '/finance?tab=parties',
    });
    return { emailed: !!party.email, email: party.email ?? null };
  },

  async deleteDraftInvoice(invoiceId: string): Promise<void> {
    const { error } = await supabase.rpc('delete_draft_invoice', { p_invoice_id: invoiceId });
    if (error) throw error;
  },

  /** "Use as template" — clone an invoice into a fresh DRAFT (no fiscal/MARK). */
  async duplicateInvoice(invoiceId: string): Promise<string> {
    const src = await this.getInvoice(invoiceId);
    // Derived draft number only — the gapless myDATA series/aa is allocated at issue by
    // mark_invoice_issued, never when a draft (or template clone) is created.
    const { data: draftNumber, error: numErr } = await supabase.rpc('next_invoice_number', {
      p_workspace_id: src.workspace_id,
    });
    if (numErr) throw numErr;
    const { data: inv, error: insErr } = await supabase
      .from('invoices')
      .insert({
        workspace_id: src.workspace_id,
        internal_number: draftNumber as string,
        series: null,
        series_number: null,
        status: 'draft',
        customer_contact_id: src.customer_contact_id,
        customer_company_id: src.customer_company_id,
        currency: src.currency,
        vat_rate: src.vat_rate,
        document_type: (src as any).document_type ?? null,
        branch_code: (src as any).branch_code ?? 0,
        subtotal_net: src.subtotal_net,
        vat_amount: src.vat_amount,
        total: src.total,
        notes: src.notes,
        custom_fields: (src as { custom_fields?: unknown }).custom_fields ?? {},
      } as any)
      .select()
      .single();
    if (insErr) throw insErr;
    // Clone the full financially-meaningful line — NOT just price/qty. Dropping unit_cost_snapshot
    // makes the copy show 100% margin (line_cost/line_margin are generated from it); dropping the
    // per-line tax/withholding/discount fields silently changes the document's tax breakdown.
    // (line_cost / line_margin are GENERATED columns — never inserted.)
    const items = (src.items ?? []).map((it: any) => ({
      invoice_id: inv.id,
      product_id: it.product_id ?? null,
      description: it.description,
      sku: it.sku ?? null,
      quantity: it.quantity,
      unit_price: it.unit_price,
      discounted_price: it.discounted_price ?? null,
      unit_cost_snapshot: it.unit_cost_snapshot ?? null,
      net_value: it.net_value ?? null,
      vat_amount: it.vat_amount ?? null,
      line_total: it.line_total,
      vat_category: it.vat_category ?? null,
      measurement_unit_code: it.measurement_unit_code ?? null,
      income_classification_type: it.income_classification_type ?? null,
      income_classification_category: it.income_classification_category ?? null,
      selected_attributes: it.selected_attributes ?? null,
      selected_color: it.selected_color ?? null,
      selected_size: it.selected_size ?? null,
      withheld_amount: it.withheld_amount ?? null,
      withheld_category: it.withheld_category ?? null,
      fees_amount: it.fees_amount ?? null,
      fees_category: it.fees_category ?? null,
      stamp_duty_amount: it.stamp_duty_amount ?? null,
      stamp_duty_category: it.stamp_duty_category ?? null,
      other_taxes_amount: it.other_taxes_amount ?? null,
      other_taxes_category: it.other_taxes_category ?? null,
      deductions_amount: it.deductions_amount ?? null,
      vat_exemption_category: it.vat_exemption_category ?? null,
      line_comments: it.line_comments ?? null,
    }));
    if (items.length) {
      const { error: itErr } = await supabase.from('invoice_items').insert(items);
      if (itErr) throw itErr;
    }
    return inv.id as string;
  },

  async getInvoice(invoiceId: string): Promise<InvoiceWithItems> {
    const { data: invoice, error: invErr } = await supabase
      .from('invoices')
      .select('*')
      .eq('id', invoiceId)
      .single();
    if (invErr) throw invErr;

    // Listed, not starred: `unit_cost_snapshot`, `line_cost` and `line_margin` are not selectable
    // by the browser (#358), so `select('*')` fails outright. The cost comes back through the
    // gated RPC below and is merged in — dropping it would make a duplicated invoice read as 100%
    // margin, which is the failure the clone comment already warns about.
    const { data: items, error: itemsErr } = await supabase
      .from('invoice_items')
      .select(INVOICE_ITEM_SELECT)
      .eq('invoice_id', invoiceId)
      .order('added_at', { ascending: true });
    if (itemsErr) throw itemsErr;
    const lineCosts = await financeService.invoiceItemCosts([invoiceId]);
    const itemsWithCost = (items ?? []).map((it: any) => {
      const cost = lineCosts.get(it.id);
      return {
        ...it,
        unit_cost_snapshot: cost?.unit_cost_snapshot ?? null,
        // SQL counts an unknown cost as 0, which would read as 100% profit.
        line_cost: cost?.unit_cost_snapshot == null ? null : cost.line_cost,
        line_margin: cost?.unit_cost_snapshot == null ? null : cost.line_margin,
      };
    });

    const { data: allocs } = await supabase
      .from('payment_allocations')
      .select('*, payment:payments(*, bank_account:finance_bank_accounts(name))')
      .eq('invoice_id', invoiceId);

    const payments: PaymentWithAllocation[] = [];
    if (allocs) {
      const byPayment = new Map<string, PaymentWithAllocation>();
      for (const a of allocs as Array<PaymentAllocation & { payment: Payment & { bank_account?: { name: string } | null } }>) {
        if (!a.payment) continue;
        const existing = byPayment.get(a.payment.id);
        if (existing) {
          existing.allocations.push({ ...a, payment: undefined } as unknown as PaymentAllocation);
        } else {
          byPayment.set(a.payment.id, {
            ...a.payment,
            bank_account_name: a.payment.settled_outside ? SETTLED_OUTSIDE_LABEL : (a.payment.bank_account?.name ?? null),
            allocations: [{ ...a, payment: undefined } as unknown as PaymentAllocation],
          });
        }
      }
      payments.push(...byPayment.values());
    }

    const { data: creditNotes } = await supabase
      .from('credit_notes')
      .select('*')
      .eq('invoice_id', invoiceId)
      .order('issued_at', { ascending: false });

    return {
      ...(invoice as Invoice),
      items: itemsWithCost as InvoiceItem[],
      payments,
      credit_notes: (creditNotes ?? []) as CreditNote[],
    };
  },

  /** Our cost of one unit on an invoice line; null clears it. Internal, so allowed after issue too. */
  async setInvoiceLineCost(itemId: string, unitCost: number | null): Promise<InvoiceLineCost> {
    const { data, error } = await (supabase as any).rpc('set_invoice_line_cost', { p_item_id: itemId, p_unit_cost: unitCost });
    if (error) throw error;
    const r = (data as InvoiceLineCost[] | null)?.[0];
    if (!r) throw new Error('The line was not found.');
    return r.unit_cost_snapshot == null
      ? { unit_cost_snapshot: null, line_cost: null, line_margin: null }
      : { unit_cost_snapshot: Number(r.unit_cost_snapshot), line_cost: Number(r.line_cost), line_margin: Number(r.line_margin) };
  },

  /** Per-line COGS for a set of invoices, keyed by invoice_item id. */
  async invoiceItemCosts(invoiceIds: string[]): Promise<Map<string, InvoiceLineCost>> {
    const ids = [...new Set(invoiceIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const { data, error } = await (supabase as any).rpc('get_invoice_item_costs', { p_invoice_ids: ids });
    if (error) {
      console.error('[financeService] get_invoice_item_costs failed - cost is unknown, not zero:', error);
      return new Map();
    }
    const out = new Map<string, InvoiceLineCost>();
    for (const r of (data ?? []) as Array<InvoiceLineCost & { invoice_item_id: string }>) {
      out.set(r.invoice_item_id, {
        unit_cost_snapshot: r.unit_cost_snapshot != null ? Number(r.unit_cost_snapshot) : null,
        line_cost: r.line_cost != null ? Number(r.line_cost) : null,
        line_margin: r.line_margin != null ? Number(r.line_margin) : null,
      });
    }
    return out;
  },

  async issueInvoiceFromQuote(
    quoteId: string,
    opts: { issueNow?: boolean } = {},
  ): Promise<{ invoice_id: string; invoice: Invoice | null }> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: {
        quote_id: quoteId,
        issue_now: opts.issueNow === true,
      },
    });
    if (error) throw await edgeError(error);
    return data as { invoice_id: string; invoice: Invoice | null };
  },

  /** Issue a draft invoice, on the date the operator chose (#351 B3). */
  async markInvoiceIssued(invoiceId: string, issuedOn?: string | null): Promise<void> {
    let issuedAt: string | null = null;
    if (issuedOn && /^\d{4}-\d{2}-\d{2}$/.test(issuedOn)) {
      const [y, m, d] = issuedOn.split('-').map(Number);
      issuedAt = new Date(y, m - 1, d, 12, 0, 0).toISOString();
    }
    const { error } = await supabase.rpc('mark_invoice_issued', {
      p_invoice_id: invoiceId,
      p_issued_at: issuedAt,
    });
    if (error?.hint === 'buyer_address_missing') {
      throw Object.assign(new Error(error.message), { body: { buyer: JSON.parse(error.details) } });
    }
    if (error) throw error;
    // Notify the workspace + email the customer via the seeded flow (fire-and-forget).
    void emitDocumentIssuedEvent(invoiceId);
  },

  async updateInvoice(invoiceId: string, patch: Partial<Invoice>): Promise<Invoice> {
    const allowed: Record<string, any> = {
      due_at: patch.due_at,
      payment_terms_days: patch.payment_terms_days ?? undefined,
      notes: patch.notes,
    };
    // Tools → Change category. Only set when explicitly provided (incl. null to clear),
    // so a generic patch never accidentally nulls the category. (Financial fields stay
    // locked by the DB immutability guard regardless.)
    if ('category_id' in patch) allowed.category_id = (patch as any).category_id;
    /**
     * Which job this invoice is revenue for (#378 L2). `get_project_pnl` reads billed revenue off
     * exactly this column, so an invoice that never gets one leaves the job showing cost and no
     * income. It was writable only from inside the project until now, and an invoice raised from a
     * project-linked order arrives with it already set (#378 Phase 1) — this is how it gets
     * CORRECTED, and how an invoice that predates its project joins one.
     */
    if ('project_id' in patch) allowed.project_id = (patch as any).project_id;
    const { data, error } = await supabase
      .from('invoices')
      .update(allowed)
      .eq('id', invoiceId)
      .select()
      .single();
    if (error) throw error;
    return data as Invoice;
  },

  // -------- Payments --------

  async recordPayment(input: {
    workspaceId: string;
    direction: PaymentDirection;
    amount: number;
    currency?: string;
    method?: PaymentMethod;
    paidAt?: string;
    counterpartyContactId?: string | null;
    counterpartyCompanyId?: string | null;
    /** Free-text payee name when the counterparty is NOT a saved CRM company/contact (one-off). */
    counterpartyName?: string | null;
    reference?: string | null;
    notes?: string | null;
    /** Payment currency → workspace base currency, at paid_at. Defaults to 1. */
    fxRateToBase?: number;
    /** Optional finance category. */
    categoryId?: string | null;
    /** Which bank/cash account the money moved through (in → deposited to / out → paid from). */
    bankAccountId?: string | null;
    /** The counterparty's OWN bank (crm_bank_accounts) this money moved to/from — recorded on a
     *  Bank Payment for traceability. Distinct from bankAccountId (your treasury account). */
    counterpartyBankAccountId?: string | null;
    /** Money-in only: generate + email the receipt to the customer (default true). When
     *  false, the payment is recorded silently — no receipt, no customer notification. */
    sendReceipt?: boolean;
    /** Link the payment to an order (drives orders.payment_status). Optional — also back-filled
     *  by the DB when the payment is allocated to that order's invoice/bill. */
    orderId?: string | null;
    /** Settles the documents but never passed through an account tracked here: not counted as cash, no receipt sent. */
    settledOutside?: boolean;
    /**
     * Allocations may sum to LESS than the payment (remainder = customer credit) but not
     * more. `amount` is the value applied to the target in the TARGET's currency; for a
     * cross-currency payment also pass `amount_doc` (payment currency) + `fx_rate`
     * (payment→target). When omitted they default to `amount` / 1 (same-currency).
     */
    allocations: Array<{
      target_id: string; target_type: 'invoice' | 'supplier_bill';
      amount: number; amount_doc?: number; fx_rate?: number;
    }>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('record_payment_fx', {
      p_workspace_id: input.workspaceId,
      p_direction: input.direction,
      p_amount: input.amount,
      p_currency: input.currency ?? 'EUR',
      p_fx_rate_to_base: input.fxRateToBase ?? 1,
      p_method: input.method ?? null,
      p_paid_at: input.paidAt ?? new Date().toISOString(),
      p_counterparty_contact_id: input.counterpartyContactId ?? null,
      p_counterparty_company_id: input.counterpartyCompanyId ?? null,
      p_reference: input.reference ?? null,
      p_notes: input.notes ?? null,
      p_allocations: input.allocations.map((a) => ({
        target_type: a.target_type,
        target_id: a.target_id,
        amount_doc: a.amount_doc ?? a.amount,
        fx_rate: a.fx_rate ?? 1,
      })),
      p_category_id: input.categoryId ?? null,
      p_bank_account_id: input.bankAccountId ?? null,
      p_order_id: input.orderId ?? null,
      p_settled_outside: input.settledOutside ?? false,
    });
    if (error) throw error;
    // The RPC doesn't carry the counterparty bank / ad-hoc payee name — stamp them on the created row.
    const postInsert: Record<string, unknown> = {};
    if (input.counterpartyBankAccountId) postInsert.counterparty_bank_account_id = input.counterpartyBankAccountId;
    if (input.counterpartyName && !input.counterpartyCompanyId && !input.counterpartyContactId) postInsert.counterparty_name = input.counterpartyName;
    if (Object.keys(postInsert).length > 0 && data) {
      // `error` is checked here like every other write in this file. Discarding it dropped the
      // counterparty bank account and the one-off payee name silently — the payment then showed
      // a blank party while recordPayment reported success. Not fatal (the payment itself is
      // committed by the RPC above, and rolling it back would be worse), so it throws only after
      // the money is safely recorded, which is what makes the omission visible instead of silent.
      const { error: postErr } = await supabase.from('payments').update(postInsert).eq('id', data as string);
      if (postErr) {
        throw new Error(
          `Payment ${data} was recorded, but its counterparty details could not be saved: ${postErr.message}. `
          + 'Edit the payment to add them — do NOT record it again.',
        );
      }
    }
    // Payment received → generate the receipt + notify/email the customer via the seeded
    // flow (fire-and-forget). Only for inbound money, and only when sendReceipt isn't
    // opted out — when false the payment is recorded silently.
    if (input.direction === 'in' && input.sendReceipt !== false && !input.settledOutside) {
      const paymentId = data as string;
      void (async () => {
        try {
          const party = await resolvePartyContactInfo(input.counterpartyCompanyId, input.counterpartyContactId);
          const amount = `${Number(input.amount).toFixed(2)} ${input.currency ?? 'EUR'}`;
          // Generate the payment receipt (απόδειξη είσπραξης) so the customer email can link it.
          let receiptUrl: string | null = null;
          try { receiptUrl = (await financeService.generatePaymentReceiptPdf(paymentId)).pdf_url; } catch { /* receipt optional */ }
          const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download your receipt</a></p>` : '';
          flowEventService.emit('payment_received', {
            type: 'payment_received',
            user_id: party.userId ?? undefined,
            customer_email: party.email ?? undefined,
            customer_name: party.name ?? undefined,
            payment_id: paymentId,
            amount,
            currency: input.currency ?? 'EUR',
            workspace_id: input.workspaceId,
            receipt_url: receiptUrl ?? undefined,
            receipt_line: receiptLine,
            title: `Payment received — ${amount}`,
            body: `A payment of ${amount}${party.name ? ` from ${party.name}` : ''} has been recorded.`,
            action_url: '/finance?tab=parties',
          });
        } catch { /* best-effort */ }
      })();
    }
    // Place whatever this payment did NOT settle explicitly onto what is still owed. Without this
    // call the sweep existed but nothing invoked it, so cash recorded against no document sat as
    // on-account credit forever next to the very order it had paid for (ORD-2026-0002: €2,854
    // received, €0 allocated, until a migration and a since-removed button placed it by hand).
    await financeService.sweepUnallocated(input.workspaceId);
    return data as string;
  },

  /** How much of each payment is still unallocated — the ONE derivation, read from SQL. */
  async paymentRemainders(paymentIds?: string[]): Promise<Map<string, PaymentRemainder>> {
    if (paymentIds && paymentIds.length === 0) return new Map();
    const { data, error } = await supabase.rpc('get_payment_remainders', {
      p_payment_ids: paymentIds ?? null,
    });
    if (error) throw error;
    return new Map((data ?? []).map((r) => [r.payment_id, {
      payment_id: r.payment_id,
      amount: Number(r.amount),
      allocated: Number(r.allocated),
      unallocated: Number(r.unallocated),
      currency: r.currency,
    }]));
  },

  /**
   * Settle every unallocated payment remainder in the workspace against what is open — invoices
   * first (a formal debt outranks an un-invoiced order), then same-currency orders, oldest first.
   * Idempotent, and best-effort by design: the money is already committed by the time this runs,
   * so a failure here must not surface as "the payment failed". It leaves the remainder visible as
   * on-account credit, which is the honest fallback.
   */
  async sweepUnallocated(workspaceId: string): Promise<number> {
    try {
      const { data, error } = await supabase.rpc('auto_allocate_workspace', { p_workspace_id: workspaceId });
      if (error) throw error;
      return Number((data as any)?.placed) || 0;
    } catch (err) {
      console.error('auto-allocation sweep failed; remainder stays on account', err);
      return 0;
    }
  },

  // -------- Manual (un-invoiced) receivables / payables --------

  // -------- Pricing rules (markup overrides) --------

  // Ordered category tree (parents + subcategories) for pricing pickers; children
  // get an indented label so the hierarchy is visible in a flat <Select>.
  async listMaterialCategoryTree(workspaceId: string): Promise<Array<{ key: string; label: string; level: number }>> {
    const { data, error } = await supabase.rpc('finance_list_category_tree', { p_workspace_id: workspaceId });
    if (error) throw error;
    return ((data ?? []) as Array<{ category_key: string; label: string; level: number }>)
      .filter((r) => r.category_key)
      .map((r) => ({
        key: r.category_key,
        label: (r.level > 0 ? '  '.repeat(r.level) + '↳ ' : '') + (r.label || r.category_key),
        level: r.level ?? 0,
      }));
  },

  async listPricingRules(workspaceId: string): Promise<Array<{
    id: string; scope: PricingRuleScope; target_id: string;
    markup_pct: number | null; sell_price: number | null; currency: string;
  }>> {
    const { data, error } = await supabase
      .from('pricing_rules')
      .select('id, scope, target_id, markup_pct, sell_price, currency')
      .eq('workspace_id', workspaceId)
      .order('scope', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertPricingRule(input: {
    workspaceId: string; scope: PricingRuleScope; targetId: string;
    markupPct?: number | null; sellPrice?: number | null; currency?: string;
  }): Promise<void> {
    const { error } = await supabase.from('pricing_rules').upsert({
      workspace_id: input.workspaceId,
      scope: input.scope,
      target_id: input.targetId,
      markup_pct: input.markupPct ?? null,
      sell_price: input.sellPrice ?? null,
      currency: input.currency ?? 'EUR',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'workspace_id,scope,target_id' });
    if (error) throw error;
  },

  async deletePricingRule(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_rules').delete().eq('id', id);
    if (error) throw error;
  },

  // ── Pricing pyramid: customer levels + level×category discounts ──
  async listUserLevels(workspaceId: string): Promise<Array<{
    id: string; level_key: string; label: string; default_discount_pct: number;
    is_default: boolean; sort_order: number; is_active: boolean;
  }>> {
    const { data, error } = await supabase
      .from('workspace_user_levels')
      .select('id, level_key, label, default_discount_pct, is_default, sort_order, is_active')
      .eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertUserLevel(input: {
    id?: string; workspaceId: string; levelKey: string; label: string;
    defaultDiscountPct: number; isDefault?: boolean; sortOrder?: number; isActive?: boolean;
  }): Promise<void> {
    const row: any = {
      workspace_id: input.workspaceId,
      level_key: input.levelKey,
      label: input.label,
      default_discount_pct: input.defaultDiscountPct,
    };
    if (input.id) row.id = input.id;
    if (input.isDefault !== undefined) row.is_default = input.isDefault;
    if (input.sortOrder !== undefined) row.sort_order = input.sortOrder;
    if (input.isActive !== undefined) row.is_active = input.isActive;
    const { error } = await supabase.from('workspace_user_levels')
      .upsert(row, { onConflict: 'workspace_id,level_key' });
    if (error) throw error;
  },

  async deleteUserLevel(id: string): Promise<void> {
    const { error } = await supabase.from('workspace_user_levels').delete().eq('id', id);
    if (error) throw error;
  },

  // Exactly one default level per workspace.
  async setDefaultUserLevel(workspaceId: string, levelId: string): Promise<void> {
    const clear = await supabase.from('workspace_user_levels')
      .update({ is_default: false }).eq('workspace_id', workspaceId);
    if (clear.error) throw clear.error;
    const set = await supabase.from('workspace_user_levels')
      .update({ is_default: true }).eq('id', levelId);
    if (set.error) throw set.error;
  },

  async listLevelDiscounts(workspaceId: string): Promise<Array<{
    id: string; level_key: string; category_key: string | null; discount_pct: number;
  }>> {
    const { data, error } = await supabase
      .from('pricing_level_discounts')
      .select('id, level_key, category_key, discount_pct')
      .eq('workspace_id', workspaceId);
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertLevelDiscount(input: {
    workspaceId: string; levelKey: string; categoryKey: string | null; discountPct: number;
  }): Promise<void> {
    // The unique slot is (workspace, level, coalesce(category,'__ALL__')); find an existing row to update.
    let q = supabase.from('pricing_level_discounts')
      .select('id')
      .eq('workspace_id', input.workspaceId)
      .eq('level_key', input.levelKey);
    q = input.categoryKey === null ? q.is('category_key', null) : q.eq('category_key', input.categoryKey);
    const existing = await q.limit(1);
    if (existing.error) throw existing.error;
    const row: any = {
      workspace_id: input.workspaceId,
      level_key: input.levelKey,
      category_key: input.categoryKey,
      discount_pct: input.discountPct,
    };
    if (existing.data && existing.data[0]) row.id = existing.data[0].id;
    const { error } = await supabase.from('pricing_level_discounts').upsert(row);
    if (error) throw error;
  },

  async deleteLevelDiscount(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_level_discounts').delete().eq('id', id);
    if (error) throw error;
  },

  // Layer B custom pricing rules (volume_category / category_extra / cash_payment).
  async listCustomRules(workspaceId: string): Promise<Array<{
    id: string; rule_type: string; category_key: string | null; params: any;
    discount_pct: number; label: string | null; is_active: boolean; sort_order: number;
  }>> {
    const { data, error } = await supabase
      .from('pricing_custom_rules')
      .select('id, rule_type, category_key, params, discount_pct, label, is_active, sort_order')
      .eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertCustomRule(input: {
    id?: string; workspaceId: string; ruleType: string; categoryKey: string | null;
    params?: any; discountPct: number; label?: string | null; isActive?: boolean; sortOrder?: number;
  }): Promise<void> {
    const row: any = {
      workspace_id: input.workspaceId,
      rule_type: input.ruleType,
      category_key: input.categoryKey,
      params: input.params ?? {},
      discount_pct: input.discountPct,
    };
    if (input.id) row.id = input.id;
    if (input.label !== undefined) row.label = input.label;
    if (input.isActive !== undefined) row.is_active = input.isActive;
    if (input.sortOrder !== undefined) row.sort_order = input.sortOrder;
    const { error } = await supabase.from('pricing_custom_rules').upsert(row);
    if (error) throw error;
  },

  async deleteCustomRule(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_custom_rules').delete().eq('id', id);
    if (error) throw error;
  },

  // The workspace's active paid-upfront (cash) discount %, applied at the order level.
  /**
   * The workspace's paid-upfront (cash) discount %, or 0.
   *
   * DOCUMENT-level: it reduces the subtotal before VAT, it is not a line price — which is why it
   * is the one custom rule NOT folded into `get_product_price_for_workspace` (#347 phase 1.1).
   * Discounting the lines AND the total would apply it twice.
   *
   * The query used to live here and again, hand-copied, inside `quote-tools.ts`. Both now call
   * the one SQL source. Do not re-query `pricing_custom_rules` for this.
   */
  async getActiveCashDiscountPct(workspaceId: string): Promise<number> {
    const { data, error } = await supabase.rpc('get_workspace_cash_discount_pct', {
      p_workspace_id: workspaceId,
    });
    if (error) throw error;
    return Number(data) || 0;
  },

  /** The other three DOCUMENT-level discounts (#347 phase 8). */
  async getPaymentTermsDiscountPct(workspaceId: string, terms: string): Promise<number> {
    const { data, error } = await supabase.rpc('get_payment_terms_discount_pct', {
      p_workspace_id: workspaceId, p_terms: terms,
    });
    if (error) throw error;
    return Number(data) || 0;
  },

  /**
   * Whether this customer has ever bought before is derived IN SQL from their order history —
   * never passed in. A caller-supplied "this is their first order" flag is a caller-supplied
   * discount.
   */
  async getFirstOrderDiscountPct(
    workspaceId: string, companyId?: string | null, contactId?: string | null,
  ): Promise<number> {
    const { data, error } = await supabase.rpc('get_first_order_discount_pct', {
      p_workspace_id: workspaceId,
      p_company_id: companyId ?? null,
      p_contact_id: contactId ?? null,
    });
    if (error) throw error;
    return Number(data) || 0;
  },

  /**
   * Bundle discounts need the WHOLE basket, which is why they cannot live in the per-line
   * resolver: it sees one product at a time. Pass every category present on the order.
   */
  async getBundleDiscountPct(workspaceId: string, categoryKeys: string[]): Promise<number> {
    const { data, error } = await supabase.rpc('get_bundle_discount_pct', {
      p_workspace_id: workspaceId,
      p_category_keys: categoryKeys,
    });
    if (error) throw error;
    return Number(data) || 0;
  },

  // Customer discount/level change: applied directly for finance/admin, or routed to
  // a pending approval request for the 'sales' persona (enforced server-side in the RPC).
  async proposeOrApplyCustomerPricing(input: {
    subjectType: 'company' | 'contact'; subjectId: string;
    userLevelKey: string | null; discountPercent: number | null;
  }): Promise<{ status: 'applied' | 'pending' | 'unchanged'; request_id?: string }> {
    const { data, error } = await supabase.rpc('propose_or_apply_customer_pricing', {
      p_subject_type: input.subjectType,
      p_subject_id: input.subjectId,
      p_user_level_key: input.userLevelKey,
      p_discount_percent: input.discountPercent,
    });
    if (error) throw error;
    return (data ?? { status: 'unchanged' }) as any;
  },

  // Finance approvers (owner/admin) of a workspace, for fanning out approval notifications.
  async listWorkspaceApproverIds(workspaceId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId)
      .in('role', ['owner', 'admin']);
    if (error) throw error;
    return (data ?? []).map((r: any) => r.user_id).filter(Boolean);
  },

  async listPendingDiscountRequests(workspaceId: string): Promise<Array<{
    id: string; target_id: string; before: any; after: any; requested_by: string | null; created_at: string;
  }>> {
    const { data, error } = await supabase
      .from('pricing_change_requests')
      .select('id, target_id, before, after, requested_by, created_at')
      .eq('workspace_id', workspaceId)
      .eq('target_type', 'customer_discount')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async decidePricingRequest(requestId: string, approve: boolean, note?: string): Promise<{ subject_type?: string; subject_id?: string }> {
    const { data, error } = await supabase.rpc('decide_customer_pricing_request', {
      p_request_id: requestId, p_approve: approve, p_note: note ?? null,
    });
    if (error) throw error;
    return (data ?? {}) as any;
  },

  /** Customer open balance: sum of open-invoice amount_due − sum of unallocated inbound payments. */
  async getCustomerBalance(workspaceId: string, party: { companyId?: string | null; contactId?: string | null; excludeInvoiceId?: string | null }): Promise<{
    open_invoices_due: number; customer_credit: number; net_balance: number; currency: string;
  }> {
    const { data, error } = await supabase.rpc('get_customer_open_balance', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_exclude_invoice_id: party.excludeInvoiceId ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  /**
   * One party's credit position — read straight off `vw_finance_parties`, so the order panel,
   * the Parties list and the nightly sweep all answer "is there money to release here?" the same
   * way. Returns null when the party has no row (nothing invoiced, nothing paid).
   */
  async getPartyCreditPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<{
    party_type: 'company' | 'contact'; party_id: string; display_name: string;
    on_account_credit: number; credit_releasable: boolean; receivable_outstanding: number;
  } | null> {
    const partyType = party.companyId ? 'company' : 'contact';
    const partyId = party.companyId ?? party.contactId;
    if (!partyId) return null;
    const { data, error } = await supabase.from('vw_finance_parties')
      .select('party_type, party_id, display_name, on_account_credit, credit_releasable, receivable_outstanding')
      .eq('workspace_id', workspaceId)
      .eq('party_type', partyType)
      .eq('party_id', partyId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as any;
    return {
      party_type: r.party_type, party_id: r.party_id, display_name: r.display_name,
      on_account_credit: Number(r.on_account_credit ?? 0),
      credit_releasable: !!r.credit_releasable,
      receivable_outstanding: Number(r.receivable_outstanding ?? 0),
    };
  },

  /**
   * Claim the right to nudge somebody about this party's leftover credit.
   *
   * TRUE at most once per party per cooldown window, shared with the nightly sweep — closing four
   * orders for the same customer in one afternoon must not produce four notifications about one
   * €400. The RPC stamps the claim itself, so a caller that forgets to check cannot double-fire.
   */
  async claimCreditPrompt(workspaceId: string, party: { partyType: 'company' | 'contact'; partyId: string }, amount: number, cooldownDays = 30): Promise<boolean> {
    const { data, error } = await supabase.rpc('finance_claim_credit_prompt', {
      p_workspace_id: workspaceId,
      p_party_type: party.partyType,
      p_party_id: party.partyId,
      p_amount: amount,
      p_cooldown_days: cooldownDays,
    });
    if (error) throw error;
    return data === true;
  },

  /** Stop holding a party's leftover on-account money: release it to income. */
  async releaseCustomerCredit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    currency?: string;
    notes?: string | null;
  }): Promise<{ released: number; release_id: string | null }> {
    const { data, error } = await supabase.rpc('release_customer_credit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? undefined,
      p_contact_id: input.contactId ?? undefined,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_currency: input.currency ?? 'EUR',
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { released?: number; release_id?: string | null };
    return { released: Number(r.released ?? 0), release_id: r.release_id ?? null };
  },

  /** Undo a release — the allocations cascade away and the credit reappears on the party's account. */
  async reverseCreditRelease(releaseId: string): Promise<number> {
    const { data, error } = await supabase.rpc('reverse_credit_release', { p_release_id: releaseId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /** Credit already released to income for a party (newest first) — the audit trail + undo list. */
  async listCreditReleases(workspaceId: string, party: { companyId?: string | null; contactId?: string | null } = {}): Promise<CreditRelease[]> {
    let q = supabase.from('finance_credit_releases').select('*')
      .eq('workspace_id', workspaceId)
      .order('released_at', { ascending: false });
    if (party.companyId) q = q.eq('counterparty_company_id', party.companyId);
    else if (party.contactId) q = q.eq('counterparty_contact_id', party.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditRelease[];
  },

  /**
   * What an order made and how much of it has been taken as profit.
   *
   * `get_order_profit_positions` is the ONE derivation — the dialog's cap, the button's
   * visibility, the panel's figures and the allocate RPC's own guard all read it, so the number
   * offered and the number enforced cannot drift apart. Never recompute margin beside it.
   */
  async orderProfitPositions(orderIds: string[]): Promise<Map<string, OrderProfitPosition>> {
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const { data, error } = await (supabase as any).rpc('get_order_profit_positions', { p_order_ids: ids });
    if (error) throw error;
    const out = new Map<string, OrderProfitPosition>();
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      out.set(String(r.order_id), {
        order_id: String(r.order_id),
        currency: String(r.currency ?? 'EUR'),
        revenue_net: Number(r.revenue_net ?? 0),
        cogs: Number(r.cogs ?? 0),
        margin: Number(r.margin ?? 0),
        allocated: Number(r.allocated ?? 0),
        available: Number(r.available ?? 0),
      });
    }
    return out;
  },

  /**
   * Take an order's margin (or part of it) as profit. The cash does not move — this records that
   * the money the order made has been claimed, with a date, a category and an undo.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC: the DB session is UTC,
   * so a server-stamped date would read yesterday for a Greek operator before 03:00.
   */
  async allocateOrderProfit(input: {
    orderId: string;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; allocation_id: string | null }> {
    const { data, error } = await (supabase as any).rpc('allocate_order_profit', {
      p_order_id: input.orderId,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { allocated?: number; available?: number; allocation_id?: string | null };
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      allocation_id: r.allocation_id ?? null,
    };
  },

  /**
   * What is takeable across ALL of one party's sales orders — the party-screen counterpart of
   * `orderProfitPositions`, and an aggregation of the very same per-order derivation rather than
   * a second answer to "how much may be taken". Refuses (22000) when the party's orders span more
   * than one currency: a cross-currency sum is a confident number in no currency at all.
   */
  async getPartyProfitPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<PartyProfitPosition> {
    const { data, error } = await (supabase as any).rpc('get_party_profit_position', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.companyId ? null : (party.contactId ?? null),
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      currency: String(r.currency ?? 'EUR'),
      margin: Number(r.margin ?? 0),
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      order_count: Number(r.order_count ?? 0),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        available: Number(o.available ?? 0),
      })),
    };
  },

  /**
   * Take margin across a party's orders in one go — spread oldest-first, capped per order by the
   * same derivation, one `finance_profit_allocations` row per order. Never a party-level row: each
   * order has to keep telling the truth about itself, and each take stays separately reversible.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC — same reason as
   * `allocateOrderProfit`.
   */
  async allocatePartyProfit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; currency: string; orders: Array<{ order_id: string; order_number: string | null; amount: number }> }> {
    const { data, error } = await (supabase as any).rpc('allocate_party_profit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? null,
      p_contact_id: input.companyId ? null : (input.contactId ?? null),
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      currency: String(r.currency ?? 'EUR'),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        amount: Number(o.amount ?? 0),
      })),
    };
  },

  /** Undo one profit allocation. Soft — the row stays, marked reversed, so the trail survives. */
  async reverseProfitAllocation(allocationId: string): Promise<number> {
    const { data, error } = await (supabase as any).rpc('reverse_profit_allocation', { p_allocation_id: allocationId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /**
   * "Profit taken" — allocations grouped by category, by the day they were TAKEN.
   *
   * Deliberately a different date basis from the per-party `profit_allocated` figure, which is
   * scoped by the order's date so that "earned" and "of which taken" describe the same orders.
   * This one answers a different question: what was drawn out of the business this period.
   */
  async reportProfitTaken(workspaceId: string, from: string, to: string): Promise<ProfitTakenRow[]> {
    const { data, error } = await (supabase as any).rpc('report_profit_taken', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as ProfitTakenRow[];
  },

  /**
   * Claimed against actually drawn — the two halves of taking profit, side by side.
   *
   * Allocating margin is a RECORD and moves nothing; the cash leaves only on a money-out payment.
   * Both facts existed and nothing compared them, so the one question an operator has at this point
   * — how much of what I have claimed is still sitting in the bank — had no answer anywhere.
   *
   * `drawn` counts money-out payments in the owner-distribution categories. A bill in one
   * category with no payment against it is an intention, not a drawing.
   */
  async getProfitDrawdown(workspaceId: string, from?: string | null, to?: string | null): Promise<{
    category_id: string | null; claimed: number; drawn: number; undrawn: number;
    /** Drawn beyond what has been claimed — an advance against future margin, not a negative balance. */
    over_drawn: number;
    currency: string;
    /** Claims and withdrawals in more than one currency: the comparison is not meaningful, say so. */
    mixed_currency: boolean;
  }> {
    const { data, error } = await (supabase as any).rpc('get_profit_drawdown', {
      p_workspace_id: workspaceId, p_from: from ?? null, p_to: to ?? null,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      category_id: (r.category_id as string | null) ?? null,
      claimed: Number(r.claimed ?? 0),
      drawn: Number(r.drawn ?? 0),
      undrawn: Number(r.undrawn ?? 0),
      over_drawn: Number(r.over_drawn ?? 0),
      currency: String(r.currency ?? 'EUR'),
      mixed_currency: !!r.mixed_currency,
    };
  },

  /** Profit already taken off an order (newest first) — the audit trail + undo list. */
  async listProfitAllocations(workspaceId: string, opts: { orderId?: string | null } = {}): Promise<ProfitAllocation[]> {
    let q = supabase.from('finance_profit_allocations').select('*')
      .eq('workspace_id', workspaceId)
      .order('allocated_on', { ascending: false });
    if (opts.orderId) q = q.eq('order_id', opts.orderId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as unknown as ProfitAllocation[];
  },

  /**
   * Gross margin earned on a customer, from the invoice lines' cost snapshots.
   *
   * `cost_coverage_pct` is the share of revenue whose line actually carries a cost — read the
   * margin against it, because lines with no cost snapshot look like 100% margin.
   */
  async getCustomerProfitability(workspaceId: string, party: {
    companyId?: string | null; contactId?: string | null; from?: string | null; to?: string | null;
  }): Promise<{
    revenue_net: number; cogs: number; gross_margin: number;
    gross_margin_pct: number | null; cost_coverage_pct: number | null;
    line_count: number; currency: string;
    /** Of that margin, how much has been taken as profit (non-reversed allocations). */
    profit_allocated: number;
    /** What is left to take. `gross_margin − profit_allocated`, never negative. */
    profit_unallocated: number;
  }> {
    const { data, error } = await supabase.rpc('report_customer_profitability', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_from: party.from ?? null,
      p_to: party.to ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  async listPayments(opts: {
    workspaceId?: string;
    direction?: PaymentDirection;
    counterpartyContactId?: string;
    counterpartyCompanyId?: string;
    limit?: number;
  } = {}): Promise<PaymentWithAllocation[]> {
    let q = supabase
      .from('payments')
      // Join the order (provenance) so the list can show its number, and the allocations so the
      // row can show what's settled vs still on-account. The allocation targets come along so
      // the row can name WHAT was settled. Party name is resolved in a 2nd batch.
      // `bank_account` comes along because the ACCOUNT is what the lists show — the method is
      // derived from it (see PaidFromSelect) and printing both said the same thing twice.
      .select('*, allocations:payment_allocations(*, invoice:invoices(internal_number), supplier_bill:supplier_bills(supplier_bill_number, supplier_name), allocated_order:orders(order_number)), order:orders(order_number), bank_account:finance_bank_accounts(name, kind)')
      .order('paid_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.direction) q = q.eq('direction', opts.direction);
    if (opts.counterpartyContactId) q = q.eq('counterparty_contact_id', opts.counterpartyContactId);
    if (opts.counterpartyCompanyId) q = q.eq('counterparty_company_id', opts.counterpartyCompanyId);
    if (opts.limit) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) throw error;
    const rows = (data ?? []) as any[];

    // Batch-resolve counterparty names (companies + bare contacts) in two queries, not N.
    const companyIds = [...new Set(rows.map((r) => r.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(rows.map((r) => r.counterparty_contact_id).filter(Boolean))] as string[];
    const [companies, contacts] = await Promise.all([
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const companyName = new Map<string, string>((companies.data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>((contacts.data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));
    // Carry the DERIVED remainder so the list formats it instead of re-summing the embedded
    // allocations itself — DocumentsPage did, with its own third variant of the arithmetic.
    const remainders = await financeService.paymentRemainders(rows.map((r) => r.id));

    return rows.map((r) => ({
      ...r,
      unallocated: remainders.get(r.id)?.unallocated ?? 0,
      order_number: r.order?.order_number ?? null,
      bank_account_name: r.settled_outside ? SETTLED_OUTSIDE_LABEL : (r.bank_account?.name ?? null),
      party_name: r.counterparty_company_id
        ? (companyName.get(r.counterparty_company_id) ?? null)
        : (r.counterparty_contact_id ? (contactName.get(r.counterparty_contact_id) ?? null) : null),
      settled: (r.allocations ?? []).map((a: any) => {
        if (a.invoice_id) {
          return { kind: 'invoice' as const, id: a.invoice_id, amount: Number(a.amount ?? 0), label: a.invoice?.internal_number ?? 'Invoice' };
        }
        if (a.supplier_bill_id) {
          return {
            kind: 'expense' as const, id: a.supplier_bill_id, amount: Number(a.amount ?? 0),
            label: a.supplier_bill?.supplier_bill_number || a.supplier_bill?.supplier_name || 'Expense',
          };
        }
        if (a.order_id) {
          return { kind: 'order' as const, id: a.order_id, amount: Number(a.amount ?? 0), label: a.allocated_order?.order_number ?? 'Order' };
        }
        return null;
      }).filter(Boolean) as PaymentWithAllocation['settled'],
    })) as PaymentWithAllocation[];
  },

  async deletePayment(paymentId: string): Promise<void> {
    // Allocations cascade automatically; status-keeper trigger fires on each delete.
    const { error } = await supabase.from('payments').delete().eq('id', paymentId);
    if (error) throw error;
  },

  /** Correct a payment's METADATA only — bank account, method, date, reference, notes.
   *  Amount / direction / allocations are immutable here: they drive invoice settlement
   *  and treasury balances, so a value change goes through delete/return + re-record. */
  async updatePayment(paymentId: string, patch: {
    bankAccountId?: string | null; method?: PaymentMethod | null;
    paidAt?: string; reference?: string | null; notes?: string | null;
  }): Promise<void> {
    const upd: Record<string, any> = {};
    if (patch.bankAccountId !== undefined) upd.bank_account_id = patch.bankAccountId;
    if (patch.method !== undefined) upd.method = patch.method;
    if (patch.paidAt !== undefined) upd.paid_at = patch.paidAt;
    if (patch.reference !== undefined) upd.reference = patch.reference;
    if (patch.notes !== undefined) upd.notes = patch.notes;
    if (Object.keys(upd).length === 0) return;
    const { error } = await supabase.from('payments').update(upd).eq('id', paymentId);
    if (error) throw error;
  },

  /** The invoices a payment is allocated to, with their myDATA transmission state.
   *  A non-null `fiscal_mark` means the invoice is transmitted → it can't be deleted,
   *  only reversed with a credit note (return). Drives the delete-vs-return branch. */
  async getPaymentInvoiceAllocations(paymentId: string): Promise<Array<{
    amount: number; invoice_id: string; internal_number: string | null;
    currency: string | null; total: number | null; fiscal_mark: string | null; status: string | null;
  }>> {
    // payment_allocations has no `target_type` column — the target is whichever *_id FK is set.
    // Invoice allocations are the rows with a non-null invoice_id (the embed resolves via that FK).
    const { data, error } = await supabase
      .from('payment_allocations')
      .select('amount, invoice_id, invoice:invoices(id, internal_number, currency, total, fiscal_mark, status)')
      .eq('payment_id', paymentId)
      .not('invoice_id', 'is', null);
    if (error) throw error;
    return (data ?? [])
      .filter((r: any) => r.invoice)
      .map((r: any) => ({
        amount: Number(r.amount), invoice_id: r.invoice.id, internal_number: r.invoice.internal_number,
        currency: r.invoice.currency, total: r.invoice.total, fiscal_mark: r.invoice.fiscal_mark, status: r.invoice.status,
      }));
  },

  // -------- Bank / cash accounts (where money sits) --------

  /** Active (and optionally inactive) bank/cash accounts for a workspace. */
  async listBankAccounts(workspaceId: string, opts: { includeInactive?: boolean } = {}): Promise<BankAccount[]> {
    let q = supabase.from('finance_bank_accounts').select('*').eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true }).order('created_at', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccount[];
  },

  /** Treasury accounts flagged "Show on invoice" — the single source of the bank details
   *  printed on invoices / statements / the on-screen preview. Ordered as configured. */
  async listInvoiceBankAccounts(workspaceId: string): Promise<Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>> {
    const { data, error } = await supabase.from('finance_bank_accounts')
      .select('name, kind, iban, account_ref')
      .eq('workspace_id', workspaceId).eq('is_active', true).eq('show_on_invoice', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>;
  },

  async invoicePaymentPolicy(invoiceId: string): Promise<{ providers: string[] | null; bank_transfer: boolean } | null> {
    const { data, error } = await supabase.rpc('invoice_payment_policy', { p_invoice_id: invoiceId });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { providers: row.providers ?? null, bank_transfer: row.bank_transfer !== false } : null;
  },

  /** Per-account running balances (opening + Σ in − Σ out). */
  async getBankAccountBalances(
    workspaceId: string,
    opts: { includeInactive?: boolean } = {},
  ): Promise<BankAccountBalance[]> {
    let q = supabase.from('vw_bank_account_balances').select('*')
      .eq('workspace_id', workspaceId).order('sort_order', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccountBalance[];
  },

  async createBankAccount(input: {
    workspaceId: string; name: string; kind?: BankAccountKind; currency?: string;
    iban?: string | null; bic?: string | null; accountRef?: string | null; openingBalance?: number;
    isDefault?: boolean; notes?: string | null; showOnInvoice?: boolean;
  }): Promise<BankAccount> {
    if (!input.name?.trim()) throw new Error('Account name is required');
    // First account in a workspace becomes the default automatically.
    const existing = await this.listBankAccounts(input.workspaceId, { includeInactive: true });
    const makeDefault = input.isDefault ?? existing.length === 0;
    if (makeDefault && existing.some((a) => a.is_default)) {
      // supabase-js resolves on an RLS denial rather than throwing, so an unbound write
      // is silent (#389). If this half fails and the insert below
      // succeeds, the workspace has TWO default accounts — and the IBAN printed on an
      // invoice as "pay here" becomes whichever one a query happens to return first.
      const { error: clearDefaultError } = await supabase
        .from('finance_bank_accounts')
        .update({ is_default: false })
        .eq('workspace_id', input.workspaceId);
      if (clearDefaultError) throw clearDefaultError;
    }
    // mod-97 on the write path (#366 BU-9). A treasury account's IBAN is printed on invoices as
    // "pay here", so a typo misroutes money in the other direction from the CRM one.
    if (!isValidIban(input.iban)) throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    const { data, error } = await supabase.from('finance_bank_accounts').insert({
      workspace_id: input.workspaceId,
      name: input.name.trim(),
      kind: input.kind ?? 'bank',
      currency: input.currency ?? 'EUR',
      iban: normalizeIban(input.iban) || null,
      bic: input.bic?.trim().toUpperCase() || null,
      account_ref: input.accountRef ?? null,
      opening_balance: input.openingBalance ?? 0,
      is_default: makeDefault,
      show_on_invoice: input.showOnInvoice ?? false,
      sort_order: existing.length,
    }).select('*').single();
    if (error) throw error;
    return data as BankAccount;
  },

  async updateBankAccount(id: string, patch: Partial<Pick<BankAccount,
    'name' | 'kind' | 'currency' | 'iban' | 'bic' | 'account_ref' | 'opening_balance' | 'is_active' | 'show_on_invoice' | 'sort_order' | 'notes'>>): Promise<void> {
    if (patch.iban !== undefined && !isValidIban(patch.iban)) {
      throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    }
    const { error } = await supabase.from('finance_bank_accounts')
      .update({
        ...patch,
        ...(patch.iban !== undefined ? { iban: normalizeIban(patch.iban) || null } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', id);
    if (error) throw error;
  },

  /** Exactly one default account per workspace. */
  async setDefaultBankAccount(workspaceId: string, accountId: string): Promise<void> {
    const clear = await supabase.from('finance_bank_accounts').update({ is_default: false }).eq('workspace_id', workspaceId);
    if (clear.error) throw clear.error;
    const set = await supabase.from('finance_bank_accounts').update({ is_default: true }).eq('id', accountId);
    if (set.error) throw set.error;
  },

  /** Delete an account. Payments keep their history (bank_account_id → NULL via FK). */
  async deleteBankAccount(id: string): Promise<void> {
    const { error } = await supabase.from('finance_bank_accounts').delete().eq('id', id);
    if (error) throw error;
  },

  // -------- Supplier bills --------

  async createSupplierBill(input: {
    workspaceId: string;
    supplierBillNumber?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off supplier name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    total: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** Optional finance category (expense side) — required for the bill to appear in P&L per category. */
    categoryId?: string | null;
    /** Optional purchase order this bill is matched against (drives 3-way match). */
    orderId?: string;
    /** Optional project this cost belongs to. */
    projectId?: string | null;
    /**
     * Optional SALES order this cost was incurred FOR. Deliberately not `orderId`: that one is the
     * PURCHASE order this bill invoices and `compute_three_way_match` joins on it, so pointing it at
     * a customer's order would corrupt the match.
     */
    coversOrderId?: string | null;
    /** The expense card this cost is filed against. Reporting only — moves no money. */
    tripReportId?: string | null;
    /** The building this cost is for. Independent of `projectId`. */
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<SupplierBill> {
    const { data, error } = await supabase
      .from('supplier_bills')
      .insert({
        workspace_id: input.workspaceId,
        supplier_bill_number: input.supplierBillNumber ?? null,
        supplier_company_id: input.supplierCompanyId ?? null,
        supplier_contact_id: input.supplierContactId ?? null,
        supplier_name: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName?.trim() || null),
        currency: input.currency ?? 'EUR',
        subtotal_net: input.subtotalNet,
        vat_amount: input.vatAmount,
        total: input.total,
        issued_at: input.issuedAt ?? null,
        due_at: input.dueAt ?? null,
        notes: input.notes ?? null,
        category_id: input.categoryId ?? null,
        order_id: input.orderId ?? null,
        project_id: input.projectId ?? null,
        covers_order_id: input.coversOrderId ?? null,
        trip_report_id: input.tripReportId ?? null,
        property_id: input.propertyId ?? null,
        exclude_from_pnl: input.excludeFromPnl === true,
      })
      .select()
      .single();
    if (error) throw error;
    return data as SupplierBill;
  },

  async setDocumentPnlExclusion(kind: PnlExclusionKind, id: string, exclude: boolean): Promise<void> {
    const { error } = await supabase.rpc('set_document_pnl_exclusion', { p_kind: kind, p_id: id, p_exclude: exclude });
    if (error) throw error;
  },

  /**
   * Edit a bill's DOCUMENT metadata after creation — the fields the supplier's paper/PDF
   * invoice supplies (bill #, issue/due dates) plus category and notes. Bills recorded
   * manually from an order usually lack the supplier's own invoice number (myDATA-created
   * ones get `IN-<MARK>` stamped automatically); this is the backfill path.
   */
  async updateSupplierBillMeta(supplierBillId: string, patch: {
    supplierBillNumber?: string | null;
    issuedAt?: string | null;
    dueAt?: string | null;
    /**
     * The day the document arrived on our desk (#444). From 1 July 2030 that date starts a
     * five-day statutory clock under ViDA's new art. 263, and it is NOT the issue date -- a
     * supplier's invoice dated the 1st that reaches us on the 20th has two different facts on it.
     */
    receivedOn?: string | null;
    categoryId?: string | null;
    /**
     * Cost code — how this cost is classified in the job's own breakdown. Separate from
     * `categoryId`, which is the accounting category: a plumber's invoice is category
     * "Subcontractors" for the books and code "05.2 Plumbing & drainage" for the job, and a
     * cost report built on either one alone answers a different question.
     */
    costCodeId?: string | null;
    notes?: string | null;
    excludeFromPnl?: boolean;
    /**
     * "What is this cost for?" — re-answered after the fact (#378 L1). Until this existed the
     * link could only be written at the moment the expense was born, so a transport invoice that
     * landed a week after the goods, customs, or a second supplier on the same job had no route
     * onto the order or the project it belonged to except from the order's own side.
     */
    link?: {
      projectId: string | null;
      /** The PURCHASE order this bill invoices, or rides along with as a cost of. */
      orderId: string | null;
      /** The SALES order this cost was incurred FOR — never `orderId`, which three-way match joins on. */
      coversOrderId: string | null;
      tripReportId: string | null;
      propertyId: string | null;
    };
  }): Promise<void> {
    const row: Record<string, string | boolean | null> = {};
    if ('supplierBillNumber' in patch) row.supplier_bill_number = patch.supplierBillNumber?.trim() || null;
    if ('issuedAt' in patch) row.issued_at = patch.issuedAt || null;
    if ('dueAt' in patch) row.due_at = patch.dueAt || null;
    if ('receivedOn' in patch) row.received_on = patch.receivedOn || null;
    if ('categoryId' in patch) row.category_id = patch.categoryId || null;
    if ('costCodeId' in patch) row.cost_code_id = patch.costCodeId || null;
    if ('notes' in patch) row.notes = patch.notes?.trim() || null;
    if (patch.excludeFromPnl !== undefined) row.exclude_from_pnl = patch.excludeFromPnl;
    if (patch.link) {
      row.project_id = patch.link.projectId;
      row.order_id = patch.link.orderId;
      row.covers_order_id = patch.link.coversOrderId;
      row.trip_report_id = patch.link.tripReportId;
      row.property_id = patch.link.propertyId;
    }
    if (Object.keys(row).length === 0) return;
    const { error } = await supabase.from('supplier_bills').update(row).eq('id', supplierBillId);
    if (error) throw error;
  },


  /**
   * Record a business operating expense (rent, utilities, fees, …). An expense IS a supplier
   * bill — the canonical spend record that feeds Payables (AP aging) and the P&L per category.
   * Party is optional (many operating costs have no CRM supplier). When `paidNow` is set, the
   * matching money-out payment is booked and allocated to the bill in the same step, so it
   * settles immediately (drops out of AP) and hits cash-out; otherwise it stays an open payable.
   */
  async createExpense(input: {
    workspaceId: string;
    categoryId: string;
    description?: string;
    reference?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off payee name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** When true, also record the outgoing payment now (bill is created as paid). */
    paidNow?: boolean;
    paidFromBankAccountId?: string | null;
    paymentMethod?: PaymentMethod;
    paidAt?: string;
    /** The supplier's own bank (crm_bank_accounts) the money was paid to, on a Bank Payment. */
    counterpartyBankAccountId?: string | null;
    /** Paid by this bank-feed line: the payment carries its provider_ref, so it is booked once. */
    paidFromBankLineId?: string | null;
    /** Link this expense (the cost of goods) to the order it belongs to, so it shows on the order. */
    orderId?: string | null;
    /** What the cost is FOR — a project, and/or the customer's sales order it was incurred against. */
    projectId?: string | null;
    coversOrderId?: string | null;
    /** …or an expense card, or a building. Filing links: neither changes a single figure. */
    tripReportId?: string | null;
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<{ billId: string; paymentId: string | null; paymentError: string | null }> {
    // A supplier bill needs a payee — a saved CRM supplier OR a one-off free-text name.
    if (!input.supplierCompanyId && !input.supplierContactId && !input.supplierName?.trim()) {
      throw new Error('An expense needs a supplier / payee.');
    }
    const currency = input.currency ?? 'EUR';
    const subtotalNet = Number((input.subtotalNet || 0).toFixed(2));
    const vatAmount = Number((input.vatAmount || 0).toFixed(2));
    const total = Number((subtotalNet + vatAmount).toFixed(2));

    const bill = await this.createSupplierBill({
      workspaceId: input.workspaceId,
      supplierBillNumber: input.reference || undefined,
      supplierCompanyId: input.supplierCompanyId,
      supplierContactId: input.supplierContactId,
      supplierName: input.supplierName,
      currency,
      subtotalNet,
      vatAmount,
      total,
      issuedAt: input.issuedAt,
      dueAt: input.dueAt,
      // `supplier_bills` has no description column, so Description has to ride in notes. The old
      // `notes ?? description` DISCARDED Description whenever Notes was also filled — the expense
      // then showed nothing about what it was actually for. Both are kept, Description first
      // because it is the shorter "what was this" line.
      notes: [input.description?.trim(), input.notes?.trim()].filter(Boolean).join('\n\n') || undefined,
      categoryId: input.categoryId,
      orderId: input.orderId ?? undefined,
      projectId: input.projectId ?? null,
      coversOrderId: input.coversOrderId ?? null,
      tripReportId: input.tripReportId ?? null,
      propertyId: input.propertyId ?? null,
      excludeFromPnl: input.excludeFromPnl,
    });

    /** The bill above is COMMITTED (#351 C3). */
    let paymentId: string | null = null;
    let paymentError: string | null = null;
    if (input.paidNow && total > 0 && input.paidFromBankLineId) {
      const { data, error } = await supabase.rpc('attach_payment_to_supplier_bill', {
        p_bill_id: bill.id, p_feed_row_id: input.paidFromBankLineId,
      });
      if (error) paymentError = error.message;
      else paymentId = (data as { payment_id?: string } | null)?.payment_id ?? null;
    } else if (input.paidNow && total > 0) {
      try {
      paymentId = await this.recordPayment({
        workspaceId: input.workspaceId,
        direction: 'out',
        amount: total,
        currency,
        method: input.paymentMethod ?? 'bank_transfer',
        paidAt: input.paidAt ?? new Date().toISOString(),
        counterpartyCompanyId: input.supplierCompanyId ?? null,
        counterpartyContactId: input.supplierContactId ?? null,
        counterpartyName: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName ?? null),
        reference: input.reference || null,
        notes: input.description ?? null,
        categoryId: input.categoryId,
        orderId: input.orderId ?? null,
        bankAccountId: input.paidFromBankAccountId ?? null,
        counterpartyBankAccountId: input.paymentMethod === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
        allocations: [{ target_id: bill.id, target_type: 'supplier_bill', amount: total }],
      });
      } catch (payErr) {
        paymentError = getErrorMessage(payErr);
        console.error('[finance] expense bill created but the payment was not recorded', payErr);
      }
    }
    return { billId: bill.id, paymentId, paymentError };
  },

  /**
   * Settle an EXISTING open supplier bill — books a money-out payment allocated to the bill so it
   * drops out of Payables. This is the money-out mirror of settling an invoice with the "For" picker
   * in RecordPaymentDialog. DISTINCT from `createExpense` (which creates a NEW bill and pays it): use
   * this to pay a bill that already exists (an unpaid expense, the
   * recurring-expense cron, or the agent), so paying it never duplicates the payable.
   */
  /**
   * Match an expense to the order it belongs to (or clear it). `supplier_bills.order_id` is what
   * 3-way match already reads, so this is the ONLY place the link is written — a document that
   * became an order gets linked through its bill, not through a second column. An order holds
   * MANY expenses (no uniqueness on the FK): the supplier's own bill plus every extra cost —
   * transport, customs, an installer — that belongs to the same purchase.
   */
  async setSupplierBillOrder(supplierBillId: string, orderId: string | null): Promise<void> {
    if (orderId) {
      const [bill, order] = await Promise.all([
        supabase.from('supplier_bills').select('workspace_id').eq('id', supplierBillId).maybeSingle(),
        supabase.from('orders').select('workspace_id').eq('id', orderId).maybeSingle(),
      ]);
      const billWs = (bill.data as { workspace_id: string } | null)?.workspace_id;
      const orderWs = (order.data as { workspace_id: string } | null)?.workspace_id;
      if (!billWs || !orderWs || billWs !== orderWs) throw new Error('Expense and order are not in the same workspace.');
    }
    const { error } = await supabase.from('supplier_bills').update(orderId ? { order_id: orderId } : { order_id: null, covers_order_id: null }).eq('id', supplierBillId);
    if (error) throw error;
  },

  async paySupplierBill(input: {
    workspaceId: string;
    supplierBillId: string;
    amount: number;
    method?: PaymentMethod;
    paidAt?: string;
    bankAccountId?: string | null;
    counterpartyBankAccountId?: string | null;
    reference?: string | null;
    notes?: string | null;
    categoryId?: string | null;
  }): Promise<string> {
    const { data: bill, error } = await supabase
      .from('supplier_bills')
      .select('supplier_company_id, supplier_contact_id, currency, category_id')
      .eq('id', input.supplierBillId)
      .single();
    if (error) throw error;
    const b = bill as { supplier_company_id: string | null; supplier_contact_id: string | null; currency: string | null; category_id: string | null };
    return this.recordPayment({
      workspaceId: input.workspaceId,
      direction: 'out',
      amount: input.amount,
      currency: b.currency ?? 'EUR',
      method: input.method ?? 'bank_transfer',
      paidAt: input.paidAt ?? new Date().toISOString(),
      counterpartyCompanyId: b.supplier_company_id,
      counterpartyContactId: b.supplier_contact_id,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      // Inherit the bill's P&L category so the cash-out lands in the same bucket as the cost.
      categoryId: input.categoryId ?? b.category_id ?? null,
      bankAccountId: input.bankAccountId ?? null,
      counterpartyBankAccountId: input.method === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
      allocations: [{ target_id: input.supplierBillId, target_type: 'supplier_bill', amount: input.amount }],
      sendReceipt: false,
    });
  },

  // -------- Payment ↔ expense, both directions --------
  // An expense IS a supplier bill, and `payment_allocations.supplier_bill_id` is the ONE
  // settlement ledger for it: a BEFORE trigger guards over-allocation and an AFTER trigger
  // derives the bill's amount_paid / status / paid_at from the allocation rows. So every
  // method here either writes an allocation or reads one — none of them re-derives "what is
  // still owed" independently.

  /** Expenses annotated with their Inbox origin (and a resolved payee name), newest first. */
  async listPayableExpenses(
    workspaceId: string,
    opts: { inboxOnly?: boolean; unlinkedOnly?: boolean; ids?: string[]; includeSettled?: boolean } = {},
  ): Promise<PayableExpense[]> {
    if (opts.ids && opts.ids.length === 0) return [];
    let q = supabase
      .from('supplier_bills')
      .select('id, supplier_bill_number, supplier_company_id, supplier_contact_id, supplier_name, currency, total, amount_paid, amount_due, issued_at, due_at, status, category_id, notes, order_id')
      .eq('workspace_id', workspaceId)
      .order('issued_at', { ascending: false, nullsFirst: false });
    if (opts.ids) q = q.in('id', opts.ids);
    // BOTH order links, not one of them (#351 C2). An expense reaches an order two ways —
    // `order_id` (the purchase it is part of) and `covers_order_id` (the sales order whose cost it
    // is) — and this filter only ever looked at the first, while the comment above promised "an
    // already-attached cost can never be double-counted onto a second order". A bill attached via
    // `covers_order_id` read as unlinked and could take an `order_id` too, so one cost landed on
    // two orders' roll-ups.
    if (opts.unlinkedOnly) q = q.is('order_id', null).is('covers_order_id', null);
    if (!opts.includeSettled) q = q.not('status', 'in', '("void","paid")').gt('amount_due', 0);
    const { data, error } = await q;
    if (error) throw error;
    const rows = (data ?? []) as any[];
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    // The Inbox link is held on the document side only — this is the reverse lookup
    // (indexed by idx_inbound_documents_created_supplier_bill).
    const companyIds = [...new Set(rows.map((r) => r.supplier_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(rows.map((r) => r.supplier_contact_id).filter(Boolean))] as string[];
    const [inbound, companies, contacts] = await Promise.all([
      supabase
        .from('inbound_documents')
        .select('id, mark, issuer_name, issuer_vat, series, aa, issue_date, created_supplier_bill_id')
        .eq('workspace_id', workspaceId)
        .in('created_supplier_bill_id', ids),
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);

    const inboxByBill = new Map<string, PayableExpense['inbox']>();
    for (const d of ((inbound as any).data ?? []) as any[]) {
      inboxByBill.set(d.created_supplier_bill_id, {
        document_id: d.id, mark: d.mark, issuer_name: d.issuer_name ?? null, issuer_vat: d.issuer_vat ?? null,
        series: d.series ?? null, aa: d.aa ?? null, issue_date: d.issue_date ?? null,
      });
    }
    const companyName = new Map<string, string>(((companies as any).data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>(((contacts as any).data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));

    const out: PayableExpense[] = rows.map((r) => ({
      ...r,
      party_name: r.supplier_company_id
        ? (companyName.get(r.supplier_company_id) ?? null)
        : r.supplier_contact_id
          ? (contactName.get(r.supplier_contact_id) ?? null)
          : (r.supplier_name ?? null),
      inbox: inboxByBill.get(r.id) ?? null,
    }));
    return opts.inboxOnly ? out.filter((e) => e.inbox) : out;
  },

  /**
   * Resolve a buyer's VAT identity so `salesDocumentKindFor` can classify them. The single fetch
   * behind that rule — surfaces exist that hold only `customer_company_id` / `customer_contact_id`
   * (an order row), which is exactly why the order flow used to guess from the company link alone.
   */
  async getBuyerIdentity(ref: { companyId?: string | null; contactId?: string | null }): Promise<BuyerIdentity | null> {
    if (ref.companyId) {
      const { data } = await supabase.from('crm_companies').select('vat_number').eq('id', ref.companyId).maybeSingle();
      return { isCompany: true, vatNumber: (data as any)?.vat_number ?? null, contactType: null };
    }
    if (ref.contactId) {
      const { data } = await supabase.from('crm_contacts').select('vat_number, contact_type').eq('id', ref.contactId).maybeSingle();
      if (!data) return null;
      return { isCompany: false, vatNumber: (data as any).vat_number ?? null, contactType: (data as any).contact_type ?? null };
    }
    return null;
  },

  /** Can this order still produce a sales document, and which one? (#378 F1) */
  async resolveOrderIssueOffer(orderId: string): Promise<{ kind: SalesDocumentKind; reason: string } | null> {
    const { data: order } = await supabase
      .from('orders')
      .select('id, order_type, customer_company_id, customer_contact_id')
      .eq('id', orderId)
      .maybeSingle();
    if (!order || (order as any).order_type !== 'sales') return null;

    const { data: existing } = await supabase
      .from('invoices')
      .select('id')
      .eq('order_id', orderId)
      .neq('status', 'void')
      .limit(1);
    if ((existing ?? []).length > 0) return null;

    const buyer = await this.getBuyerIdentity({
      companyId: (order as any).customer_company_id,
      contactId: (order as any).customer_contact_id,
    });
    return { kind: salesDocumentKindFor(buyer), reason: salesDocumentKindReason(buyer) };
  },

  /** Read a PDF's rows for review. Nothing is stored. */
  async readDocumentRows(workspaceId: string, file: File): Promise<ReadDocument> {
    const { data, error } = await supabase.functions.invoke('scan-receipt', {
      body: { action: 'read_rows', workspace_id: workspaceId, content_type: file.type, data_base64: await fileToBase64(file) },
    });
    if (error) throw new Error(await edgeErrorMessage(error, 'The document could not be read.'));
    if (!data?.success) throw new Error(data?.error || 'The document could not be read.');
    return data.document as ReadDocument;
  },

  /** Issue the sales document this order should produce, and return its id. */
  async issueSalesDocumentForOrder(orderId: string, kind?: SalesDocumentKind): Promise<string | null> {
    const { data, error } = await supabase.rpc('generate_invoice_from_order', {
      p_order: orderId,
      p_doc_kind: kind ?? null,
    });
    if (error) throw error;
    return (data as string | null) ?? null;
  },

  /** One expense in the same enriched shape, settled or not. */
  async getPayableExpense(expenseId: string): Promise<PayableExpense | null> {
    const { data, error } = await supabase
      .from('supplier_bills').select('workspace_id').eq('id', expenseId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const rows = await this.listPayableExpenses((data as any).workspace_id, { ids: [expenseId], includeSettled: true });
    return rows[0] ?? null;
  },

  /**
   * Everything that settled an expense — the reverse view of the allocation ledger. Includes
   * BOTH sources: cash payments and supplier credit notes. They both reduce `amount_due`, so
   * both belong here; returning only the cash is what makes a part-credited bill look like it
   * has money missing.
   */
  async listExpenseSettlements(supplierBillId: string): Promise<ExpenseSettlement[]> {
    const { data, error } = await supabase
      .from('payment_allocations')
      .select(`id, amount,
        payment:payments(id, paid_at, method, currency, reference, notes, bank_account_id, bank_account:finance_bank_accounts(name)),
        supplier_credit_note:supplier_credit_notes(id, supplier_credit_note_number, issued_at, currency, reason)`)
      .eq('supplier_bill_id', supplierBillId);
    if (error) throw error;
    return ((data ?? []) as any[])
      .map((a): ExpenseSettlement | null => {
        if (a.payment) {
          return {
            allocation_id: a.id, source: 'payment', source_id: a.payment.id,
            amount: Number(a.amount), occurred_at: a.payment.paid_at,
            document_number: null, method: a.payment.method ?? null,
            currency: a.payment.currency, reference: a.payment.reference ?? null,
            notes: a.payment.notes ?? null, bank_account_id: a.payment.bank_account_id ?? null,
            bank_account_name: a.payment.bank_account?.name ?? null,
          };
        }
        if (a.supplier_credit_note) {
          return {
            allocation_id: a.id, source: 'supplier_credit_note', source_id: a.supplier_credit_note.id,
            amount: Number(a.amount), occurred_at: a.supplier_credit_note.issued_at,
            document_number: a.supplier_credit_note.supplier_credit_note_number ?? null,
            method: null, currency: a.supplier_credit_note.currency,
            reference: a.supplier_credit_note.reason ?? null, notes: null, bank_account_id: null,
            bank_account_name: null,
          };
        }
        return null;
      })
      .filter((r): r is ExpenseSettlement => r !== null)
      .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  },

  /**
   * Money-out payments already recorded that still have an unallocated remainder — the
   * candidates for "I paid this earlier, attach it to this expense". Filtered to the
   * expense's currency because a cross-currency attach would need a rate we'd be guessing.
   */
  async listAttachablePayments(workspaceId: string, opts: { currency?: string; companyId?: string | null; contactId?: string | null; limit?: number } = {}): Promise<AttachablePayment[]> {
    let q = supabase
      .from('payments')
      .select('id, amount, currency, paid_at, method, reference, counterparty_company_id, counterparty_contact_id')
      .eq('workspace_id', workspaceId)
      .eq('direction', 'out')
      .order('paid_at', { ascending: false })
      .limit(opts.limit ?? 200);
    if (opts.currency) q = q.eq('currency', opts.currency);
    const { data, error } = await q;
    if (error) throw error;

    const rows = (data ?? []) as any[];
    if (rows.length === 0) return [];
    // The remainder comes from the one SQL derivation, not from re-summing an embedded
    // allocations array — this site and getDepositsOnAccount disagreed on the fallback.
    const remainders = await financeService.paymentRemainders(rows.map((p) => p.id));
    const withRoom = rows
      .map((p) => {
        const r = remainders.get(p.id);
        return { p, allocated: r?.allocated ?? 0, unallocated: r?.unallocated ?? 0 };
      })
      .filter((r) => r.unallocated > 0.005);
    if (withRoom.length === 0) return [];

    const companyIds = [...new Set(withRoom.map((r) => r.p.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(withRoom.map((r) => r.p.counterparty_contact_id).filter(Boolean))] as string[];
    const [companies, contacts] = await Promise.all([
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const companyName = new Map<string, string>(((companies as any).data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>(((contacts as any).data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));

    const named = withRoom.map(({ p, allocated, unallocated }) => ({
      id: p.id,
      amount: Number(p.amount),
      allocated,
      unallocated,
      currency: p.currency,
      paid_at: p.paid_at,
      method: p.method ?? null,
      reference: p.reference ?? null,
      counterparty_company_id: p.counterparty_company_id ?? null,
      counterparty_contact_id: p.counterparty_contact_id ?? null,
      party_name: p.counterparty_company_id
        ? (companyName.get(p.counterparty_company_id) ?? null)
        : p.counterparty_contact_id ? (contactName.get(p.counterparty_contact_id) ?? null) : null,
    }));

    // HARD-FILTER to the expense's own supplier, not merely sort them first.
    // Sorting left every unallocated money-out payment in the workspace selectable, so attaching
    // the wrong row settled this supplier's bill with ANOTHER supplier's cash — the exact
    // cross-party reattribution that RecordPaymentDialog hard-scopes against on the customer
    // side. Payments with no counterparty at all are kept: they belong to nobody yet, so
    // attaching one here is how they get attributed.
    if (!opts.companyId && !opts.contactId) return named;
    const isSameParty = (p: AttachablePayment) =>
      (opts.companyId && p.counterparty_company_id === opts.companyId) ||
      (opts.contactId && p.counterparty_contact_id === opts.contactId);
    const isUnattributed = (p: AttachablePayment) =>
      !p.counterparty_company_id && !p.counterparty_contact_id;
    return [...named.filter(isSameParty), ...named.filter(isUnattributed)];
  },

  /**
   * Attach an ALREADY-RECORDED money-out payment to an expense. Server-side RPC because the
   * source side needs guarding — the over-allocation trigger only protects the target, so a
   * raw insert could spread more of a payment than it holds. Omit `amount` to settle as much
   * as both sides allow. Returns the allocation id.
   */
  async attachPaymentToExpense(input: { paymentId: string; supplierBillId: string; amount?: number }): Promise<string> {
    const { data, error } = await supabase.rpc('allocate_payment_to_supplier_bill', {
      p_payment_id: input.paymentId,
      p_supplier_bill_id: input.supplierBillId,
      p_amount: input.amount ?? null,
    });
    if (error) throw error;
    return data as string;
  },

  /** Detach a payment from an expense. The bill's settled state re-derives from the ledger. */
  async detachPaymentFromExpense(allocationId: string): Promise<void> {
    const { error } = await supabase.rpc('deallocate_payment_from_supplier_bill', { p_allocation_id: allocationId });
    if (error) throw error;
  },

  // -------- Recurring expenses (auto-generate a bill each period) --------

  /** Compute the first future run date one cadence-step after an anchor date. */
  nextRecurrenceDate(anchorISO: string, cadence: RecurringCadence, interval = 1): string {
    const d = new Date(anchorISO + 'T00:00:00Z');
    if (cadence === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * interval);
    else if (cadence === 'monthly') d.setUTCMonth(d.getUTCMonth() + interval);
    else if (cadence === 'quarterly') d.setUTCMonth(d.getUTCMonth() + 3 * interval);
    else d.setUTCFullYear(d.getUTCFullYear() + interval);
    return d.toISOString().slice(0, 10);
  },

  async createRecurringExpense(input: {
    workspaceId: string;
    categoryId: string;
    supplierCompanyId?: string | null;
    supplierContactId?: string | null;
    description?: string | null;
    referencePrefix?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    cadence: RecurringCadence;
    intervalCount?: number;
    dueDays?: number;
    nextRunAt: string;
    autoPay?: boolean;
    bankAccountId?: string | null;
    paymentMethod?: string | null;
    notes?: string | null;
    /** Stamped onto every generated bill — see RecurringExpense.project_id. */
    projectId?: string | null;
    orderId?: string | null;
    tripReportId?: string | null;
    propertyId?: string | null;
    creates?: RecurringCreates;
    planCategory?: PlannedPaymentCategory;
    excludeFromPnl?: boolean;
  }): Promise<RecurringExpense> {
    const creates = input.creates ?? 'plan';
    // A BILL is a document owed to somebody, so it needs a payee. A plan is a note to yourself
    // about money leaving on a date, and "the electricity bill" needs no CRM record to be useful.
    if (creates === 'bill' && !input.supplierCompanyId && !input.supplierContactId) {
      throw new Error('A recurring expense needs a supplier / payee.');
    }
    if (creates === 'plan' && input.autoPay) {
      throw new Error('A recurring plan cannot pay itself — it is a reminder, not a payment.');
    }
    const { data, error } = await supabase.from('finance_recurring_expenses').insert({
      workspace_id: input.workspaceId,
      category_id: input.categoryId,
      supplier_company_id: input.supplierCompanyId ?? null,
      supplier_contact_id: input.supplierContactId ?? null,
      description: input.description ?? null,
      reference_prefix: input.referencePrefix ?? null,
      currency: input.currency ?? 'EUR',
      subtotal_net: Number((input.subtotalNet || 0).toFixed(2)),
      vat_amount: Number((input.vatAmount || 0).toFixed(2)),
      cadence: input.cadence,
      interval_count: input.intervalCount ?? 1,
      due_days: input.dueDays ?? 0,
      next_run_at: input.nextRunAt,
      creates,
      plan_category: input.planCategory ?? 'expense',
      auto_pay: input.autoPay ?? false,
      bank_account_id: input.bankAccountId ?? null,
      payment_method: input.paymentMethod ?? null,
      notes: input.notes ?? null,
      project_id: input.projectId ?? null,
      order_id: input.orderId ?? null,
      trip_report_id: input.tripReportId ?? null,
      property_id: input.propertyId ?? null,
      exclude_from_pnl: input.excludeFromPnl === true,
    } as any).select().single();
    if (error) throw error;
    return data as RecurringExpense;
  },

  async listRecurringExpenses(workspaceId: string): Promise<RecurringExpense[]> {
    const { data, error } = await supabase.from('finance_recurring_expenses')
      .select('*').eq('workspace_id', workspaceId).order('next_run_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as RecurringExpense[];
  },

  async setRecurringExpenseActive(id: string, isActive: boolean): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses')
      .update({ is_active: isActive } as any).eq('id', id);
    if (error) throw error;
  },

  async deleteRecurringExpense(id: string): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses').delete().eq('id', id);
    if (error) throw error;
  },

  async listSupplierBills(opts: { workspaceId?: string; supplierCompanyId?: string; status?: SupplierBillStatus[] } = {}): Promise<SupplierBill[]> {
    let q = supabase.from('supplier_bills').select('*').order('issued_at', { ascending: false, nullsFirst: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.supplierCompanyId) q = q.eq('supplier_company_id', opts.supplierCompanyId);
    if (opts.status?.length) q = q.in('status', opts.status);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as SupplierBill[];
  },

  // -------- Credit notes --------

  /**
   * Issue a standalone correlated credit note (myDATA 5.1). Splits the gross amount into
   * net+VAT using the invoice's VAT rate, then calls issue_credit_note, which creates the
   * note + line + a netting allocation that reduces the invoice's amount_due (and flips it
   * to credit_noted when fully covered). The original invoice stays immutable.
   * Pass submitFiscal to immediately transmit it to the workspace's legal connector.
   */
  async createCreditNote(input: {
    workspaceId?: string;
    invoiceId: string;
    amount: number;          // gross (net + VAT) — used only when `lines` is omitted
    currency?: string;
    reason: string;
    correlated?: boolean;    // 5.1 (correlated, default) vs 5.2
    submitFiscal?: boolean;
    /** Explicit per-line credit (preferred — credits specific invoice lines/quantities).
     *  When omitted, a single synthetic line is derived from `amount` at the invoice VAT rate. */
    lines?: Array<{
      source_invoice_item_id?: string | null; product_id?: string | null; description: string;
      sku?: string | null; unit?: string | null; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      income_classification_type?: string | null; income_classification_category?: string | null;
    }>;
  }): Promise<{ credit_note_id: string; fiscal_submitted: boolean; fiscal_error?: string }> {
    if (input.lines && input.lines.length > 0) {
      const { data: cnId, error } = await supabase.rpc('issue_credit_note', {
        p_invoice_id: input.invoiceId,
        p_lines: input.lines,
        p_reason: input.reason,
        p_correlated: input.correlated ?? true,
      });
      if (error) throw error;
      let fiscalSubmitted = false;
      let fiscalError: string | undefined;
      if (input.submitFiscal) {
        try { await this.submitCreditNoteFiscal(cnId as string); fiscalSubmitted = true; }
        catch (e: any) { fiscalError = e?.message ?? 'myDATA transmission failed'; }
      }
      return { credit_note_id: cnId as string, fiscal_submitted: fiscalSubmitted, fiscal_error: fiscalError };
    }

    const lines = await this.creditLinesForAmount(input.invoiceId, input.amount, input.reason);

    const { data: cnId, error } = await supabase.rpc('issue_credit_note', {
      p_invoice_id: input.invoiceId,
      p_lines: lines,
      p_reason: input.reason,
      p_correlated: input.correlated ?? true,
    });
    if (error) throw error;

    let fiscalSubmitted = false;
    let fiscalError: string | undefined;
    if (input.submitFiscal) {
      // The note already exists + nets the invoice regardless, but DON'T silently
      // swallow a myDATA transmission failure — surface it so the caller can warn
      // the operator instead of reporting a clean success on an untransmitted note.
      try { await this.submitCreditNoteFiscal(cnId as string); fiscalSubmitted = true; }
      catch (e: any) { fiscalError = e?.message ?? 'myDATA transmission failed'; }
    }
    return { credit_note_id: cnId as string, fiscal_submitted: fiscalSubmitted, fiscal_error: fiscalError };
  },

  /** The single whole-amount line for an invoice with no stored lines, at the invoice's VAT rate. */
  async creditLinesForAmount(invoiceId: string, amount: number, reason: string) {
    const { data: inv, error } = await supabase
      .from('invoices')
      .select('vat_rate')
      .eq('id', invoiceId)
      .single();
    if (error) throw error;
    const rate = Number((inv as any)?.vat_rate ?? 24);
    const net = round2(extractNet(amount, rate));
    const vat = round2(amount - net);
    // myDATA VAT category — EXACT rate→category map via the shared vatMath helper
    // (matches supabase/functions/_shared/fiscal/invoice-builder.ts). A `>=` ladder
    // here mislabelled the reduced-island rates 17/9/4.
    const vatCat = vatCategory(rate);
    return [{
      description: reason || 'Credit',
      quantity: 1,
      unit_price: net,
      net_value: net,
      vat_percent: rate,
      vat_category: vatCat,
      vat_amount: vat,
    }];
  },

  /** Transmit an existing credit note to the workspace's legal connector (myDATA 5.1). */
  async submitCreditNoteFiscal(creditNoteId: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: { credit_note_id: creditNoteId, submit_fiscal: true },
    });
    if (error) throw await edgeError(error);
    return data;
  },

  async listCreditNotes(opts: { workspaceId?: string; invoiceId?: string } = {}): Promise<CreditNote[]> {
    let q = supabase.from('credit_notes').select('*').order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.invoiceId) q = q.eq('invoice_id', opts.invoiceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditNote[];
  },

  /**
   * Record a SUPPLIER credit note (πιστωτικό προμηθευτή) against a supplier bill.
   * The supplier issues + transmits these to myDATA; we only record them to relieve our
   * payable. `issue_supplier_credit_note` writes the note + a netting allocation, so the
   * bill's amount_due drops via the shared recompute trigger. `externalMark` captures the
   * supplier's own myDATA MARK for reconciliation.
   */
  async issueSupplierCreditNote(input: {
    workspaceId: string;
    /** Link to a recorded supplier bill (nets its payable) OR omit for a standalone note. */
    supplierBillId?: string | null;
    /** Required when no bill is linked — the supplier the note is from. */
    supplier?: { type: 'company' | 'contact'; id: string } | null;
    currency?: string | null;
    issuedAt?: string | null;
    categoryId?: string | null;
    markPaid?: boolean;
    reason?: string;
    externalMark?: string;
    lines: Array<{
      product_id?: string | null; description: string; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      unit?: string | null; sku?: string | null;
    }>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('issue_supplier_credit_note', {
      p_supplier_bill_id: input.supplierBillId ?? null,
      p_lines: input.lines,
      p_reason: input.reason ?? null,
      p_external_mark: input.externalMark ?? null,
      p_workspace_id: input.workspaceId,
      p_supplier_company_id: input.supplier?.type === 'company' ? input.supplier.id : null,
      p_supplier_contact_id: input.supplier?.type === 'contact' ? input.supplier.id : null,
      p_currency: input.currency ?? 'EUR',
      p_issued_at: input.issuedAt ?? null,
      p_category_id: input.categoryId ?? null,
      p_mark_paid: input.markPaid ?? false,
    });
    if (error) throw error;
    return data as string;
  },

  async listSupplierCreditNotes(opts: { workspaceId?: string; supplierBillId?: string } = {}): Promise<SupplierCreditNote[]> {
    let q = supabase.from('supplier_credit_notes')
      .select('*, crm_companies!supplier_credit_notes_supplier_company_id_fkey(name), crm_contacts!supplier_credit_notes_supplier_contact_id_fkey(name), supplier_bills!supplier_credit_notes_supplier_bill_id_fkey(supplier_bill_number)')
      .order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.supplierBillId) q = q.eq('supplier_bill_id', opts.supplierBillId);
    const { data, error } = await q;
    if (error) throw error;
    return ((data ?? []) as any[]).map(({ crm_companies, crm_contacts, supplier_bills, ...cn }) => ({
      ...cn,
      supplier_name: crm_companies?.name ?? crm_contacts?.name ?? null,
      supplier_bill_number: supplier_bills?.supplier_bill_number ?? null,
    })) as SupplierCreditNote[];
  },

  // -------- Quote activities --------

  async listQuoteActivities(quoteId: string): Promise<QuoteActivity[]> {
    const { data, error } = await supabase
      .from('quote_activities')
      .select('*')
      .eq('quote_id', quoteId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as QuoteActivity[];
  },

  async createQuoteActivity(input: {
    quoteId: string;
    kind: QuoteActivityKind;
    body?: string;
    scheduledFor?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<QuoteActivity> {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('quote_activities')
      .insert({
        quote_id: input.quoteId,
        user_id: user?.id ?? null,
        kind: input.kind,
        body: input.body ?? null,
        scheduled_for: input.scheduledFor ?? null,
        metadata: input.metadata ?? {},
      })
      .select()
      .single();
    if (error) throw error;
    return data as QuoteActivity;
  },

  async completeQuoteActivity(activityId: string): Promise<void> {
    const { error } = await supabase
      .from('quote_activities')
      .update({ completed_at: new Date().toISOString() })
      .eq('id', activityId);
    if (error) throw error;
  },

  // -------- Aggregated reports --------

  /** Open customer items + credit held, derived in SQL from the party ledger (Parties reads the same). */
  async getReceivablesAging(workspaceId: string): Promise<AgingRow[]> {
    const { data, error } = await supabase.rpc('get_receivables_aging', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r): AgingRow => ({
      id: r.id,
      workspace_id: workspaceId,
      entry_kind: r.entry_kind as AgingRow['entry_kind'],
      party_type: r.party_type as AgingRow['party_type'],
      party_id: r.party_id,
      party_name: r.party_name,
      internal_number: r.doc_number ?? undefined,
      description: r.doc_number,
      currency: r.currency,
      total: Number(r.total),
      amount_paid: Number(r.amount_paid),
      amount_due: Number(r.amount_due),
      due_at: r.due_at,
      effective_due_at: r.effective_due_at,
      due_from_terms: r.due_from_terms,
      issued_at: r.issued_at,
      status: r.status,
      age_bucket: r.age_bucket as AgeBucket,
      days_overdue: r.days_overdue,
      category_id: r.category_id,
      category_name: r.category_name,
    }));
  },

  /** Money in / out across every payment, one row per currency — never summed across them. */
  async getCashTotals(workspaceId: string): Promise<Array<{ currency: string; money_in: number; money_out: number; net: number }>> {
    const { data, error } = await supabase.rpc('get_cash_totals', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r) => ({ currency: r.currency, money_in: Number(r.money_in), money_out: Number(r.money_out), net: Number(r.net) }));
  },

  async getApAging(workspaceId?: string): Promise<AgingRow[]> {
    let q = supabase.from('vw_ap_aging').select('*').order('days_overdue', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as AgingRow[];
  },

  /**
   * Per-customer AR aging buckets (0-30 / 31-90 / 90+ days past due, plus not-due).
   * One row per customer with an open balance; lets staff see how aged each
   * customer's debt is at a glance. Optionally scope to a single party.
   */
  async getCustomerAgingBuckets(opts?: {
    workspaceId?: string;
    companyId?: string;
    contactId?: string;
  }): Promise<CustomerAgingBuckets[]> {
    let q = supabase
      .from('vw_customer_aging_buckets')
      .select('*')
      .order('total_outstanding', { ascending: false });
    if (opts?.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts?.companyId) q = q.eq('customer_company_id', opts.companyId);
    if (opts?.contactId) q = q.eq('customer_contact_id', opts.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CustomerAgingBuckets[];
  },

  async getFollowUpQueue(workspaceId?: string): Promise<FollowUpRow[]> {
    let q = supabase.from('vw_quote_followup_queue').select('*').order('days_since_activity', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as FollowUpRow[];
  },

  /**
   * `vw_monthly_pnl` reads `invoice_items.line_cost` and `order_items.unit_cost`, neither of which
   * the browser can select since #358, so the view is no longer granted to `authenticated` — it is
   * unchanged and still served to `service_role` (finance-digest-aggregate). The RPC is the
   * browser's path and gates on `is_workspace_sell_side`.
   */
  async getMonthlyPnl(workspaceId: string, monthsBack = 12): Promise<PnlRow[]> {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);
    const { data, error } = await (supabase as any).rpc('get_monthly_pnl', {
      p_workspace_id: workspaceId,
      p_from: toLocalISODate(cutoff),
    });
    if (error) throw error;
    return (data ?? []) as PnlRow[];
  },

  /**
   * The P&L proper. `get_monthly_pnl` above is a different question — revenue minus COGS, i.e.
   * gross margin on what was sold — and has no operating expense in it at all.
   */
  async getPnlOverview(workspaceId: string, from: string, to: string): Promise<PnlOverview | null> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_overview', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return ((data ?? [])[0] ?? null) as PnlOverview | null;
  },

  async getPnlMonthly(workspaceId: string, from: string, to: string): Promise<PnlMonthRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_monthly', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PnlMonthRow[];
  },

  async getPnlDaily(workspaceId: string, from: string, to: string, bucketDays: number): Promise<PnlDayRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_daily', {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_bucket_days: bucketDays,
    });
    if (error) throw error;
    return (data ?? []) as PnlDayRow[];
  },

  async getCashFlowForecast(workspaceId: string, daysAhead = 90): Promise<CashFlowRow[]> {
    const limit = new Date();
    limit.setDate(limit.getDate() + daysAhead);
    const { data, error } = await supabase
      .from('vw_cash_flow_forecast')
      .select('*')
      .eq('workspace_id', workspaceId)
      .lte('expected_date', toLocalISODate(limit))
      .order('expected_date', { ascending: true });
    if (error) throw error;
    return (data ?? []) as CashFlowRow[];
  },

  /**
   * Money received but NOT yet turned into a document — customer deposits / on-account credit.
   * = inbound payments whose allocated-to-invoices amount is less than the payment, i.e. the
   * unallocated remainder. This is cash held as a liability (revenue isn't recognised until a
   * receipt/invoice is issued), so it never shows in P&L/AR — this surfaces it + lets you reconcile.
   */
  async getDepositsOnAccount(workspaceId: string): Promise<{
    /** Largest single-currency bucket — NOT a cross-currency sum. Prefer `totals`. */
    total: number; currency: string;
    /** One entry per currency present, largest first. Never sum across these. */
    totals: Array<{ currency: string; total: number }>;
    rows: Array<{ payment_id: string; paid_at: string; amount: number; unallocated: number; currency: string; reference: string | null; credit_number: string | null; order_id: string | null; order_number: string | null; party_name: string | null }>;
  }> {
    type Pay = { id: string; amount: number; currency: string; paid_at: string; reference: string | null; credit_number: string | null; order_id: string | null; counterparty_company_id: string | null; counterparty_contact_id: string | null };
    // Every inbound payment, paged: a cap here silently dropped an old unmatched deposit.
    const PAGE = 1000;
    const payments: Pay[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data: pays, error } = await supabase.from('payments')
        .select('id, amount, currency, paid_at, reference, credit_number, order_id, counterparty_company_id, counterparty_contact_id')
        .eq('workspace_id', workspaceId).eq('direction', 'in')
        .order('paid_at', { ascending: false }).order('id')
        .range(from, from + PAGE - 1);
      if (error) throw error;
      payments.push(...((pays ?? []) as Pay[]));
      if ((pays ?? []).length < PAGE) break;
    }
    if (payments.length === 0) return { total: 0, currency: 'EUR', totals: [], rows: [] };
    const ids = payments.map((p) => p.id);

    const remainders = new Map<string, PaymentRemainder>();
    for (let i = 0; i < ids.length; i += 500) {
      for (const [k, v] of await financeService.paymentRemainders(ids.slice(i, i + 500))) remainders.set(k, v);
    }

    // Order numbers + party names in batch.
    const orderIds = [...new Set(payments.map((p) => p.order_id).filter(Boolean))] as string[];
    const compIds = [...new Set(payments.map((p) => p.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(payments.map((p) => p.counterparty_contact_id).filter(Boolean))] as string[];
    const [ords, comps, conts] = await Promise.all([
      orderIds.length ? supabase.from('orders').select('id, order_number').in('id', orderIds) : Promise.resolve({ data: [] as any[] }),
      compIds.length ? supabase.from('crm_companies').select('id, name').in('id', compIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const omap = new Map<string, string | null>((ords.data ?? []).map((o: any) => [o.id, o.order_number]));
    const cmap = new Map<string, string>((comps.data ?? []).map((c: any) => [c.id, c.name]));
    const ctmap = new Map<string, string>((conts.data ?? []).map((c: any) => [c.id, c.name]));

    const rows = payments.map((p) => {
      const unallocated = remainders.get(p.id)?.unallocated ?? 0;
      return {
        payment_id: p.id, paid_at: p.paid_at, amount: Number(p.amount), unallocated, currency: p.currency,
        reference: p.reference, credit_number: p.credit_number, order_id: p.order_id, order_number: p.order_id ? (omap.get(p.order_id) ?? null) : null,
        party_name: p.counterparty_company_id ? (cmap.get(p.counterparty_company_id) ?? null) : (p.counterparty_contact_id ? (ctmap.get(p.counterparty_contact_id) ?? null) : null),
      };
    }).filter((r) => r.unallocated > 0.005);

    // Per-currency totals. `total` used to sum EVERY unallocated remainder regardless of currency
    // and label the result with `rows[0].currency` — whichever the NEWEST deposit happened to be —
    // so the "Received, not yet invoiced" card and the AR credit netting presented a mixed sum
    // under one symbol, and the resulting credit rows netted against euro receivables.
    // `total`/`currency` are kept for callers that have not been updated, but they now describe
    // only the LARGEST single-currency bucket rather than a meaningless cross-currency sum.
    const byCurrency = new Map<string, number>();
    for (const r of rows) {
      byCurrency.set(r.currency, Math.round(((byCurrency.get(r.currency) ?? 0) + r.unallocated) * 100) / 100);
    }
    const totals = [...byCurrency.entries()]
      .map(([currency, total]) => ({ currency, total }))
      .sort((a, b) => b.total - a.total);
    return {
      total: totals[0]?.total ?? 0,
      currency: totals[0]?.currency ?? 'EUR',
      totals,
      rows,
    };
  },

  async getCustomerAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    quoteCount: number;
    quotedTotal: number;
    acceptedTotal: number;
    invoicedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_customer_account_summary').select('*');
    if (opts.contactId) q = q.eq('customer_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('customer_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      quoteCount: row.quote_count ?? 0,
      quotedTotal: row.quoted_total ?? 0,
      acceptedTotal: row.accepted_total ?? 0,
      invoicedTotal: row.invoiced_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },

  /** Effective order/credit limits for a buyer (per-customer override → workspace default). */
  async getBuyerFinanceLimits(opts: { workspaceId: string; companyId?: string; contactId?: string }): Promise<{
    credit_limit: number | null;
    min_order_value: number | null;
    payment_terms_days: number | null;
    warn_over_credit_limit: boolean;
    block_over_credit_limit: boolean;
    block_min_order: boolean;
    block_unpaid_invoice: boolean;
  }> {
    const { data, error } = await supabase.rpc('get_buyer_finance_limits', {
      p_workspace_id: opts.workspaceId,
      p_company_id: opts.companyId ?? null,
      p_contact_id: opts.contactId ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  async getSupplierAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    poCount: number;
    orderedTotal: number;
    billedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_supplier_account_summary').select('*');
    if (opts.contactId) q = q.eq('supplier_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('supplier_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      poCount: row.po_count ?? 0,
      orderedTotal: row.ordered_total ?? 0,
      billedTotal: row.billed_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },
};

// Planned payments + reports + parties + settings (v2)

export type PlannedPaymentDirection = 'in' | 'out';
export type PlannedPaymentStatus = 'planned' | 'paid' | 'cancelled' | 'overdue';
export type PlannedPaymentCategory =
  | 'supplier_bill'
  | 'rent'
  | 'utility'
  | 'tax'
  | 'salary'
  | 'social_security'
  | 'expected_receipt'
  | 'loan'
  | 'expense'
  | 'other';

export interface PlannedPayment {
  id: string;
  workspace_id: string;
  direction: PlannedPaymentDirection;
  amount: number;
  currency: string;
  scheduled_for: string;
  category: PlannedPaymentCategory;
  title: string;
  notes: string | null;
  counterparty_company_id: string | null;
  counterparty_contact_id: string | null;
  supplier_bill_id: string | null;
  invoice_id: string | null;
  status: PlannedPaymentStatus;
  paid_payment_id: string | null;
  reminder_at: string | null;
  reminder_sent_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  payroll_run_id: string | null;
  obligation_kind: TaxObligationKind | null;
  obligation_period_start: string | null;
  obligation_period_end: string | null;
  payment_code: string | null;
  vat_period_id: string | null;
  instalment_no: 1 | 2 | null;
}

export interface PartyRow {
  party_type: 'company' | 'contact';
  party_id: string;
  display_name: string;
  email: string | null;
  is_customer: boolean;
  is_supplier: boolean;
  workspace_id: string;
  invoiced_total: number;
  receivable_paid_total: number;
  receivable_outstanding: number;
  billed_total: number;
  payable_paid_total: number;
  payable_outstanding: number;
  net_position: number;
  credit_limit: number | null;
  over_credit_limit: boolean;
  contact_group: string | null;
  /** Unallocated money-in we are holding for this party — cash of theirs settled against nothing. */
  on_account_credit: number;
  /**
   * Derived in `vw_finance_parties`, not here: there is money on account AND they owe nothing.
   * While an invoice is still open that leftover belongs against THAT invoice, so offering to
   * book it as income would turn a receivable into profit nobody earned. Every consumer — the
   * Parties list, the order panel's prompt, the nightly sweep — reads this one boolean.
   */
  credit_releasable: boolean;
}

export interface ExpenseOverview {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  total: { net: number; vat: number; docs: number; suppliers: number };
  previous: { net: number; docs: number };
  /** Null when there is no earlier period to compare against — never rendered as 0%. */
  delta_pct: number | null;
  /** The share of the money under a real category rather than the inlet it arrived through. */
  filed: { net: number; docs: number; share: number };
  categories: Array<{
    name: string; is_inlet: boolean; net: number; docs: number;
    prev_net: number; share: number; delta_pct: number | null;
  }>;
  kinds: Array<{ kind: string; net: number; docs: number; share: number }>;
  origins: Array<{ origin: string; net: number; docs: number; share: number }>;
  concentration: {
    supplier_count: number; top5_net: number; top5_share: number;
    largest_name: string | null; largest_share: number | null;
  };
}

export interface ExpenseCategoryProposal {
  issuer_key: string;
  scope_doc_type: string | null;
  issuer_name: string | null;
  category_key: string;
  category_name: string;
  confidence: number;
  rationale: string;
  decided_by: 'ai' | 'fiscal_code' | 'kad';
  docs: number;
  net: number;
  low_confidence: boolean;
}

export interface ExpenseCategoryDecision {
  issuer_key: string;
  scope_doc_type: string | null;
  issuer_name: string | null;
  category_name: string;
  decided_by: 'ai' | 'manual' | 'fiscal_code' | 'kad';
  confidence: number | null;
  rationale: string | null;
  docs: number;
  net: number;
}

export interface ExpenseCategorySuggestions {
  proposals: ExpenseCategoryProposal[];
  /** Rules already in force, so a wrong one can be corrected instead of being invisible. */
  decided: ExpenseCategoryDecision[];
  /** Suppliers with no verdict — reported, never defaulted. */
  unresolved: Array<{ issuer_key: string; issuer_name: string | null; reason: string }>;
  pending_issuers: number;
  pending_docs: number;
  pending_net: number;
  /** How many of the pending suppliers carry a registered ΚΑΔ we could read. */
  pending_with_kad: number;
  decided_issuers: number;
  examined: number;
}

export interface FinanceFinding {
  check_key: string;
  title: string;
  severity: 'info' | 'warning' | 'critical';
  entity_table: string | null;
  entity_id: string | null;
  detail: Record<string, unknown> | null;
  first_seen_at: string;
  last_seen_at: string;
}

export interface FinanceSettings {
  workspace_id: string;
  statements_enabled: boolean;
  statement_email_subject: string | null;
  statement_email_body: string | null;
  statement_template_cover_path: string | null;
  statement_template_footer_path: string | null;
  default_payment_terms_days: number;
  default_vat_rate: number;
  quote_prices_include_vat: boolean;
  /** Blanket sell uplift on catalog products this workspace resells. */
  default_markup_pct: number;
  digest_enabled: boolean;
  digest_frequency: 'daily' | 'weekly' | 'monthly';
  digest_day_of_week: number | null;
  digest_hour_utc: number;
  digest_recipients: string[];
  digest_last_sent_at: string | null;
  /** Automatic per-customer statement (Καρτέλα) schedule. Off by default. */
  auto_statement_enabled: boolean;
  auto_statement_frequency: 'every_n_days' | 'weekly' | 'monthly';
  auto_statement_interval_days: number | null;
  auto_statement_day_of_week: number | null;
  auto_statement_day_of_month: number;
  auto_statement_hour_utc: number;
  auto_statement_only_outstanding: boolean;
  auto_statement_min_balance: number;
  auto_statement_side: 'customer' | 'supplier' | 'both';
  auto_statement_last_run_at: string | null;
  /** Buyer risk-gate rules enforced at invoice issuance (ΑΑΔΕ status + credit limit + order rules). */
  risk_block_inactive_vat: boolean;
  risk_block_unvalidated_vat: boolean;
  risk_warn_over_credit_limit: boolean;
  risk_block_over_credit_limit: boolean;
  /**
   * Quote governance. Both are enforced by QuoteDetailAdminPage but had no writer anywhere,
   * so every workspace sat on the DB defaults ('warn' / true) with no way to change them.
   *
   */
  negative_margin_policy: 'warn' | 'block';
  sales_can_see_cost: boolean;
  /** Order rules: workspace defaults (overridable per-customer in CRM). */
  min_order_value: number | null;
  default_credit_limit: number | null;
  risk_block_min_order: boolean;
  risk_block_unpaid_invoice: boolean;
  /** Invoice design template selected for this workspace + per-role color overrides. */
  invoice_template_id: string;
  invoice_template_colors: Record<string, string>;
  /** Default footer notes prefilled onto every new invoice (editable per-invoice). */
  default_invoice_notes: string | null;
  /** Terms & Conditions stamped onto every new quote (quotes.terms), editable per quote. */
  default_quote_terms: string | null;
  /** Days a new quote stays valid; null = platform default. */
  quote_validity_days: number | null;
  quote_pay_providers: string[] | null;
  quote_pay_bank_transfer: boolean;
  /** Print a "Pay / view online" link + QR (→ /pay/{token}) on payable invoices. */
  invoice_show_pay_link: boolean;
  /** Print the customer's carry-forward (previous balance / credit) below the total. */
  invoice_show_previous_balance: boolean;
  /** How an approved trip card posts to the ledger: planned_payment (auto-reimburse) | none. */
  trip_expense_reimbursement_mode: 'planned_payment' | 'none';
  vat_filing_frequency: VatFilingFrequency;
  updated_at: string;
}

/**
 * Report rows carry the CURRENCY their money is in, and the reports group by it.
 *
 * They used to sum across currencies and return one number, which the formatter then labelled with
 * its default of euro. Nothing was wrong in a single-currency workspace and everything was wrong the
 * day it was not — silently, because a mislabelled sum is still a valid number. Grouping splits the
 * rows instead, so a total in no currency at all cannot be produced.
 */
export interface SalesPerDayRow { period: string; invoice_count: number; revenue_net: number; gross_margin: number; currency: string }
/** Daily cash movements (Oxygen "Εισπράξεις/Πληρωμές"): settled cash in vs out per day. */
export interface CashflowPerDayRow { period: string; receipts: number; payments: number; difference: number; payment_count: number; currency: string }
/** P&L per finance category (Oxygen "Αναφορά ανά Επ. Κατηγορία"). */
export interface PnlPerCategoryRow { category_id: string | null; category_name: string; income: number; customer_credits: number; expenses: number; supplier_credits: number; net: number; vat_income: number; vat_expense: number; currency: string }
/**
 * `reverse_charge_*` are the two legs of an intra-EU acquisition (myDATA 13.x/14.x): the VAT we
 * self-assess and the identical amount we reclaim in the same filing. They net to zero, and BOTH
 * are compulsory on the return — omitting them is not conservative, it is an incomplete filing.
 * `net` is carried on the output leg only, so it is stated once.
 */
export interface VatReportRow {
  section: 'output' | 'output_credit' | 'input' | 'input_credit'
    | 'reverse_charge_output' | 'reverse_charge_input' | 'unconverted';
  vat_rate: number | null; net: number | null; vat: number | null; doc_count: number;
}
export interface VatByCodeRow { side: 'income' | 'expense'; vat_category: number | null; vat_rate: number | null; classification_type: string; classification_category: string; net: number; vat: number; line_count: number }
export interface PartyLedgerRow {
  entry_date: string | null; doc_kind: string; doc_number: string | null;
  debit: number; credit: number; currency: string | null;
  /** The row's own record id — every ledger line IS a document that exists somewhere. */
  doc_id: string | null;
  /** What it settles/credits: a credit note's invoice, a supplier credit note's bill. */
  related_id: string | null;
  /** False when the entry is dated on or before the party's opening balance, which already includes it. */
  counted: boolean;
  /** Debts only: what is still open after explicit allocations, then oldest-first. */
  open_amount: number | null;
  note: string | null;
}
export type MyDataBucket = 'accepted' | 'offline_pending' | 'rejected' | 'failed' | 'not_transmitted';
export interface MyDataReconRow { doc_kind: 'invoice' | 'credit_note' | 'delivery_note'; doc_id: string; doc_number: string | null; issued_at: string | null; total: number | null; currency: string | null; fiscal_status: string | null; fiscal_mark: string | null; bucket: MyDataBucket }
export interface SalesPerCustomerRow { party_type: 'company'|'contact'; party_id: string; display_name: string; invoice_count: number; revenue_net: number; gross_margin: number; currency: string }
/** One Intrastat declaration line: commodity code x partner country x country of origin. */
export interface IntrastatRow {
  cn8: string;
  description: string | null;
  partner_country: string;
  country_of_origin: string | null;
  net_mass_kg: number | null;
  invoiced_value: number | null;
  currency: string | null;
  lines: number;
}

export interface MyfRow { direction: 'sales' | 'purchases'; counterparty_name: string; vat_number: string | null; doc_count: number; net: number; vat: number; gross: number; currency: string }
export interface SalesPerProductRow { product_id: string | null; product_name: string; sku: string | null; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface CustomerTopProductRow { product_id: string; description: string; sku: string | null; total_quantity: number; revenue_net: number; order_count: number; last_ordered: string | null; on_hand: number; currency: string }
export interface SalesPerCategoryRow { category_id: string | null; category_name: string; line_count: number; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface PurchasesPerProductRow { product_id: string | null; product_name: string; sku: string | null; total_quantity: number; total_cost: number; currency: string }
/** Sales opportunities in play, derived by `get_revenue_pipeline`. A quoted deal is counted once, through its quote. */
export interface RevenuePipeline {
  status: 'ok'; currency: string; period_from: string; period_to: string;
  open_count: number; open_value: number;
  open_quote_count: number; open_quote_value: number; open_quote_profit: number | null;
  open_deal_count: number; open_deal_value: number;
  draft_count: number; draft_value: number;
  won_count: number; won_value: number;
  lost_count: number; lost_value: number;
  win_rate_value_pct: number | null; decided_count: number;
  win_rate_status: 'ok' | 'not_enough_history';
  expected_value: number | null;
  other_currency_count: number;
}
export interface LostRevenueRow { source: 'quote' | 'deal'; record_id: string; label: string; customer_name: string | null; owner_name: string | null; reason: string | null; lost_on: string; value: number; currency: string }
export interface LostRevenueByReasonRow { reason: string; lost_count: number; value: number; currency: string }
export interface OpenTaskRow { quote_id: string; quote_label: string; kind: string; scheduled_for: string; days_until: number; body: string | null; owner_user_id: string | null }

export interface SalesPerFactoryRow { factory_name: string; line_count: number; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface SpendPerSupplierRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; bill_count: number; billed_total: number; paid_total: number; outstanding: number; currency: string }
export interface CashOutPerCategoryRow {
  category_id: string | null;
  /** 'Uncategorised' when the payment named none — a row, never an omission. */
  category_name: string;
  /** Set for the built-ins, so the reader can tell the built-ins apart. */
  system_key: string | null;
  currency: string;
  payment_count: number;
  total_paid: number;
  is_owner_payment: boolean;
}
export interface OwnerPaymentRow {
  party_type: 'company' | 'contact' | null;
  party_id: string | null;
  display_name: string;
  category_name: string;
  system_key: string;
  currency: string;
  payment_count: number;
  total_paid: number;
}

export interface PaymentsPerCounterpartyOutRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; payment_count: number; total_paid: number; currency: string }
export interface PaymentsPerCounterpartyInRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; payment_count: number; total_received: number; currency: string }
export interface SalesPerDesignerRow { user_id: string; display_name: string; invoice_count: number; revenue_net: number; gross_margin: number; accepted_quote_count: number; currency: string }
export interface TopOutstandingRow {
  party_type: 'company'|'contact';
  party_id: string | null;
  display_name: string;
  open_invoice_count?: number;
  open_bill_count?: number;
  outstanding: number;
  oldest_due_at: string | null;
  max_days_overdue: number;
  /** The currency this party's open balance is denominated in. */
  currency: string;

}

// v2 method bundle — merged into financeService below so callers see one symbol.
const _financeServiceV2 = {
  // -------- Planned payments --------

  async listPlannedPayments(opts: {
    workspaceId: string;
    direction?: PlannedPaymentDirection;
    status?: PlannedPaymentStatus[];
    from?: string;
    to?: string;
  }): Promise<PlannedPayment[]> {
    let q = supabase.from('planned_payments').select('*')
      .eq('workspace_id', opts.workspaceId)
      .order('scheduled_for', { ascending: true });
    if (opts.direction) q = q.eq('direction', opts.direction);
    if (opts.status?.length) q = q.in('status', opts.status);
    if (opts.from) q = q.gte('scheduled_for', opts.from);
    if (opts.to) q = q.lte('scheduled_for', opts.to);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as PlannedPayment[];
  },

  async createPlannedPayment(input: {
    workspaceId: string;
    direction: PlannedPaymentDirection;
    title: string;
    amount: number;
    currency?: string;
    scheduledFor: string;
    category: PlannedPaymentCategory;
    counterpartyCompanyId?: string | null;
    counterpartyContactId?: string | null;
    supplierBillId?: string | null;
    invoiceId?: string | null;
    notes?: string;
    reminderAt?: string | null;
    obligationKind?: TaxObligationKind | null;
    obligationPeriodStart?: string | null;
    obligationPeriodEnd?: string | null;
    paymentCode?: string | null;
  }): Promise<PlannedPayment> {
    const { data, error } = await supabase.from('planned_payments').insert({
      workspace_id: input.workspaceId,
      direction: input.direction,
      title: input.title,
      amount: input.amount,
      currency: input.currency ?? 'EUR',
      scheduled_for: input.scheduledFor,
      category: input.category,
      counterparty_company_id: input.counterpartyCompanyId ?? null,
      counterparty_contact_id: input.counterpartyContactId ?? null,
      supplier_bill_id: input.supplierBillId ?? null,
      invoice_id: input.invoiceId ?? null,
      notes: input.notes ?? null,
      reminder_at: input.reminderAt ?? null,
      obligation_kind: input.obligationKind ?? null,
      obligation_period_start: input.obligationPeriodStart ?? null,
      obligation_period_end: input.obligationPeriodEnd ?? null,
      payment_code: input.paymentCode?.trim() || null,
    }).select().single();
    if (error) throw error;
    return data as PlannedPayment;
  },

  async updatePlannedPayment(id: string, patch: Partial<PlannedPayment>): Promise<void> {
    const allowed: Record<string, unknown> = {};
    for (const k of ['title','amount','scheduled_for','category','notes','status','reminder_at','counterparty_company_id','counterparty_contact_id','obligation_kind','obligation_period_start','obligation_period_end','payment_code'] as const) {
      if (patch[k] !== undefined) allowed[k] = patch[k];
    }
    // Moving the date asks a NEW question, so the old answer stops counting. Without this a plan
    // reminded about once is silent for every date it is ever moved to.
    if (patch.scheduled_for !== undefined || patch.reminder_at !== undefined) {
      allowed.reminder_sent_at = null;
    }
    const { error } = await supabase.from('planned_payments').update(allowed).eq('id', id);
    if (error) throw error;
  },

  // Customer discount/level change: applied directly for finance/admin, or routed to
  // a pending approval request for the 'sales' persona (enforced server-side in the RPC).
  async proposeOrApplyCustomerPricing(input: {
    subjectType: 'company' | 'contact'; subjectId: string;
    userLevelKey: string | null; discountPercent: number | null;
  }): Promise<{ status: 'applied' | 'pending' | 'unchanged'; request_id?: string }> {
    const { data, error } = await supabase.rpc('propose_or_apply_customer_pricing', {
      p_subject_type: input.subjectType,
      p_subject_id: input.subjectId,
      p_user_level_key: input.userLevelKey,
      p_discount_percent: input.discountPercent,
    });
    if (error) throw error;
    return (data ?? { status: 'unchanged' }) as any;
  },

  // Finance approvers (owner/admin) of a workspace, for fanning out approval notifications.
  async listWorkspaceApproverIds(workspaceId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId)
      .in('role', ['owner', 'admin']);
    if (error) throw error;
    return (data ?? []).map((r: any) => r.user_id).filter(Boolean);
  },

  async listPendingDiscountRequests(workspaceId: string): Promise<Array<{
    id: string; target_id: string; before: any; after: any; requested_by: string | null; created_at: string;
  }>> {
    const { data, error } = await supabase
      .from('pricing_change_requests')
      .select('id, target_id, before, after, requested_by, created_at')
      .eq('workspace_id', workspaceId)
      .eq('target_type', 'customer_discount')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async decidePricingRequest(requestId: string, approve: boolean, note?: string): Promise<{ subject_type?: string; subject_id?: string }> {
    const { data, error } = await supabase.rpc('decide_customer_pricing_request', {
      p_request_id: requestId, p_approve: approve, p_note: note ?? null,
    });
    if (error) throw error;
    return (data ?? {}) as any;
  },

  /** Customer open balance: sum of open-invoice amount_due − sum of unallocated inbound payments. */
  async getCustomerBalance(workspaceId: string, party: { companyId?: string | null; contactId?: string | null; excludeInvoiceId?: string | null }): Promise<{
    open_invoices_due: number; customer_credit: number; net_balance: number; currency: string;
  }> {
    const { data, error } = await supabase.rpc('get_customer_open_balance', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_exclude_invoice_id: party.excludeInvoiceId ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  /**
   * One party's credit position — read straight off `vw_finance_parties`, so the order panel,
   * the Parties list and the nightly sweep all answer "is there money to release here?" the same
   * way. Returns null when the party has no row (nothing invoiced, nothing paid).
   */
  async getPartyCreditPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<{
    party_type: 'company' | 'contact'; party_id: string; display_name: string;
    on_account_credit: number; credit_releasable: boolean; receivable_outstanding: number;
  } | null> {
    const partyType = party.companyId ? 'company' : 'contact';
    const partyId = party.companyId ?? party.contactId;
    if (!partyId) return null;
    const { data, error } = await supabase.from('vw_finance_parties')
      .select('party_type, party_id, display_name, on_account_credit, credit_releasable, receivable_outstanding')
      .eq('workspace_id', workspaceId)
      .eq('party_type', partyType)
      .eq('party_id', partyId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as any;
    return {
      party_type: r.party_type, party_id: r.party_id, display_name: r.display_name,
      on_account_credit: Number(r.on_account_credit ?? 0),
      credit_releasable: !!r.credit_releasable,
      receivable_outstanding: Number(r.receivable_outstanding ?? 0),
    };
  },

  /**
   * Claim the right to nudge somebody about this party's leftover credit.
   *
   * TRUE at most once per party per cooldown window, shared with the nightly sweep — closing four
   * orders for the same customer in one afternoon must not produce four notifications about one
   * €400. The RPC stamps the claim itself, so a caller that forgets to check cannot double-fire.
   */
  async claimCreditPrompt(workspaceId: string, party: { partyType: 'company' | 'contact'; partyId: string }, amount: number, cooldownDays = 30): Promise<boolean> {
    const { data, error } = await supabase.rpc('finance_claim_credit_prompt', {
      p_workspace_id: workspaceId,
      p_party_type: party.partyType,
      p_party_id: party.partyId,
      p_amount: amount,
      p_cooldown_days: cooldownDays,
    });
    if (error) throw error;
    return data === true;
  },

  /** Stop holding a party's leftover on-account money: release it to income. */
  async releaseCustomerCredit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    currency?: string;
    notes?: string | null;
  }): Promise<{ released: number; release_id: string | null }> {
    const { data, error } = await supabase.rpc('release_customer_credit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? undefined,
      p_contact_id: input.contactId ?? undefined,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_currency: input.currency ?? 'EUR',
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { released?: number; release_id?: string | null };
    return { released: Number(r.released ?? 0), release_id: r.release_id ?? null };
  },

  /** Undo a release — the allocations cascade away and the credit reappears on the party's account. */
  async reverseCreditRelease(releaseId: string): Promise<number> {
    const { data, error } = await supabase.rpc('reverse_credit_release', { p_release_id: releaseId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /** Credit already released to income for a party (newest first) — the audit trail + undo list. */
  async listCreditReleases(workspaceId: string, party: { companyId?: string | null; contactId?: string | null } = {}): Promise<CreditRelease[]> {
    let q = supabase.from('finance_credit_releases').select('*')
      .eq('workspace_id', workspaceId)
      .order('released_at', { ascending: false });
    if (party.companyId) q = q.eq('counterparty_company_id', party.companyId);
    else if (party.contactId) q = q.eq('counterparty_contact_id', party.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditRelease[];
  },

  /**
   * What an order made and how much of it has been taken as profit.
   *
   * `get_order_profit_positions` is the ONE derivation — the dialog's cap, the button's
   * visibility, the panel's figures and the allocate RPC's own guard all read it, so the number
   * offered and the number enforced cannot drift apart. Never recompute margin beside it.
   */
  async orderProfitPositions(orderIds: string[]): Promise<Map<string, OrderProfitPosition>> {
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const { data, error } = await (supabase as any).rpc('get_order_profit_positions', { p_order_ids: ids });
    if (error) throw error;
    const out = new Map<string, OrderProfitPosition>();
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      out.set(String(r.order_id), {
        order_id: String(r.order_id),
        currency: String(r.currency ?? 'EUR'),
        revenue_net: Number(r.revenue_net ?? 0),
        cogs: Number(r.cogs ?? 0),
        margin: Number(r.margin ?? 0),
        allocated: Number(r.allocated ?? 0),
        available: Number(r.available ?? 0),
      });
    }
    return out;
  },

  /**
   * Take an order's margin (or part of it) as profit. The cash does not move — this records that
   * the money the order made has been claimed, with a date, a category and an undo.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC: the DB session is UTC,
   * so a server-stamped date would read yesterday for a Greek operator before 03:00.
   */
  async allocateOrderProfit(input: {
    orderId: string;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; allocation_id: string | null }> {
    const { data, error } = await (supabase as any).rpc('allocate_order_profit', {
      p_order_id: input.orderId,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { allocated?: number; available?: number; allocation_id?: string | null };
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      allocation_id: r.allocation_id ?? null,
    };
  },

  /**
   * What is takeable across ALL of one party's sales orders — the party-screen counterpart of
   * `orderProfitPositions`, and an aggregation of the very same per-order derivation rather than
   * a second answer to "how much may be taken". Refuses (22000) when the party's orders span more
   * than one currency: a cross-currency sum is a confident number in no currency at all.
   */
  async getPartyProfitPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<PartyProfitPosition> {
    const { data, error } = await (supabase as any).rpc('get_party_profit_position', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.companyId ? null : (party.contactId ?? null),
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      currency: String(r.currency ?? 'EUR'),
      margin: Number(r.margin ?? 0),
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      order_count: Number(r.order_count ?? 0),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        available: Number(o.available ?? 0),
      })),
    };
  },

  /**
   * Take margin across a party's orders in one go — spread oldest-first, capped per order by the
   * same derivation, one `finance_profit_allocations` row per order. Never a party-level row: each
   * order has to keep telling the truth about itself, and each take stays separately reversible.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC — same reason as
   * `allocateOrderProfit`.
   */
  async allocatePartyProfit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; currency: string; orders: Array<{ order_id: string; order_number: string | null; amount: number }> }> {
    const { data, error } = await (supabase as any).rpc('allocate_party_profit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? null,
      p_contact_id: input.companyId ? null : (input.contactId ?? null),
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      currency: String(r.currency ?? 'EUR'),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        amount: Number(o.amount ?? 0),
      })),
    };
  },

  /** Undo one profit allocation. Soft — the row stays, marked reversed, so the trail survives. */
  async reverseProfitAllocation(allocationId: string): Promise<number> {
    const { data, error } = await (supabase as any).rpc('reverse_profit_allocation', { p_allocation_id: allocationId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /**
   * "Profit taken" — allocations grouped by category, by the day they were TAKEN.
   *
   * Deliberately a different date basis from the per-party `profit_allocated` figure, which is
   * scoped by the order's date so that "earned" and "of which taken" describe the same orders.
   * This one answers a different question: what was drawn out of the business this period.
   */
  async reportProfitTaken(workspaceId: string, from: string, to: string): Promise<ProfitTakenRow[]> {
    const { data, error } = await (supabase as any).rpc('report_profit_taken', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as ProfitTakenRow[];
  },

  /**
   * Claimed against actually drawn — the two halves of taking profit, side by side.
   *
   * Allocating margin is a RECORD and moves nothing; the cash leaves only on a money-out payment.
   * Both facts existed and nothing compared them, so the one question an operator has at this point
   * — how much of what I have claimed is still sitting in the bank — had no answer anywhere.
   *
   * `drawn` counts money-out payments in the owner-distribution categories. A bill in one
   * category with no payment against it is an intention, not a drawing.
   */
  async getProfitDrawdown(workspaceId: string, from?: string | null, to?: string | null): Promise<{
    category_id: string | null; claimed: number; drawn: number; undrawn: number;
    /** Drawn beyond what has been claimed — an advance against future margin, not a negative balance. */
    over_drawn: number;
    currency: string;
    /** Claims and withdrawals in more than one currency: the comparison is not meaningful, say so. */
    mixed_currency: boolean;
  }> {
    const { data, error } = await (supabase as any).rpc('get_profit_drawdown', {
      p_workspace_id: workspaceId, p_from: from ?? null, p_to: to ?? null,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      category_id: (r.category_id as string | null) ?? null,
      claimed: Number(r.claimed ?? 0),
      drawn: Number(r.drawn ?? 0),
      undrawn: Number(r.undrawn ?? 0),
      over_drawn: Number(r.over_drawn ?? 0),
      currency: String(r.currency ?? 'EUR'),
      mixed_currency: !!r.mixed_currency,
    };
  },

  /** Profit already taken off an order (newest first) — the audit trail + undo list. */
  async listProfitAllocations(workspaceId: string, opts: { orderId?: string | null } = {}): Promise<ProfitAllocation[]> {
    let q = supabase.from('finance_profit_allocations').select('*')
      .eq('workspace_id', workspaceId)
      .order('allocated_on', { ascending: false });
    if (opts.orderId) q = q.eq('order_id', opts.orderId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as unknown as ProfitAllocation[];
  },

  /**
   * Gross margin earned on a customer, from the invoice lines' cost snapshots.
   *
   * `cost_coverage_pct` is the share of revenue whose line actually carries a cost — read the
   * margin against it, because lines with no cost snapshot look like 100% margin.
   */
  async getCustomerProfitability(workspaceId: string, party: {
    companyId?: string | null; contactId?: string | null; from?: string | null; to?: string | null;
  }): Promise<{
    revenue_net: number; cogs: number; gross_margin: number;
    gross_margin_pct: number | null; cost_coverage_pct: number | null;
    line_count: number; currency: string;
    /** Of that margin, how much has been taken as profit (non-reversed allocations). */
    profit_allocated: number;
    /** What is left to take. `gross_margin − profit_allocated`, never negative. */
    profit_unallocated: number;
  }> {
    const { data, error } = await supabase.rpc('report_customer_profitability', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_from: party.from ?? null,
      p_to: party.to ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  async listPayments(opts: {
    workspaceId?: string;
    direction?: PaymentDirection;
    counterpartyContactId?: string;
    counterpartyCompanyId?: string;
    limit?: number;
  } = {}): Promise<PaymentWithAllocation[]> {
    let q = supabase
      .from('payments')
      // Join the order (provenance) so the list can show its number, and the allocations so the
      // row can show what's settled vs still on-account. The allocation targets come along so
      // the row can name WHAT was settled. Party name is resolved in a 2nd batch.
      // `bank_account` comes along because the ACCOUNT is what the lists show — the method is
      // derived from it (see PaidFromSelect) and printing both said the same thing twice.
      .select('*, allocations:payment_allocations(*, invoice:invoices(internal_number), supplier_bill:supplier_bills(supplier_bill_number, supplier_name), allocated_order:orders(order_number)), order:orders(order_number), bank_account:finance_bank_accounts(name, kind)')
      .order('paid_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.direction) q = q.eq('direction', opts.direction);
    if (opts.counterpartyContactId) q = q.eq('counterparty_contact_id', opts.counterpartyContactId);
    if (opts.counterpartyCompanyId) q = q.eq('counterparty_company_id', opts.counterpartyCompanyId);
    if (opts.limit) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) throw error;
    const rows = (data ?? []) as any[];

    // Batch-resolve counterparty names (companies + bare contacts) in two queries, not N.
    const companyIds = [...new Set(rows.map((r) => r.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(rows.map((r) => r.counterparty_contact_id).filter(Boolean))] as string[];
    const [companies, contacts] = await Promise.all([
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const companyName = new Map<string, string>((companies.data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>((contacts.data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));
    // Carry the DERIVED remainder so the list formats it instead of re-summing the embedded
    // allocations itself — DocumentsPage did, with its own third variant of the arithmetic.
    const remainders = await financeService.paymentRemainders(rows.map((r) => r.id));

    return rows.map((r) => ({
      ...r,
      unallocated: remainders.get(r.id)?.unallocated ?? 0,
      order_number: r.order?.order_number ?? null,
      bank_account_name: r.settled_outside ? SETTLED_OUTSIDE_LABEL : (r.bank_account?.name ?? null),
      party_name: r.counterparty_company_id
        ? (companyName.get(r.counterparty_company_id) ?? null)
        : (r.counterparty_contact_id ? (contactName.get(r.counterparty_contact_id) ?? null) : null),
      settled: (r.allocations ?? []).map((a: any) => {
        if (a.invoice_id) {
          return { kind: 'invoice' as const, id: a.invoice_id, amount: Number(a.amount ?? 0), label: a.invoice?.internal_number ?? 'Invoice' };
        }
        if (a.supplier_bill_id) {
          return {
            kind: 'expense' as const, id: a.supplier_bill_id, amount: Number(a.amount ?? 0),
            label: a.supplier_bill?.supplier_bill_number || a.supplier_bill?.supplier_name || 'Expense',
          };
        }
        if (a.order_id) {
          return { kind: 'order' as const, id: a.order_id, amount: Number(a.amount ?? 0), label: a.allocated_order?.order_number ?? 'Order' };
        }
        return null;
      }).filter(Boolean) as PaymentWithAllocation['settled'],
    })) as PaymentWithAllocation[];
  },

  async deletePayment(paymentId: string): Promise<void> {
    // Allocations cascade automatically; status-keeper trigger fires on each delete.
    const { error } = await supabase.from('payments').delete().eq('id', paymentId);
    if (error) throw error;
  },

  /** Correct a payment's METADATA only — bank account, method, date, reference, notes.
   *  Amount / direction / allocations are immutable here: they drive invoice settlement
   *  and treasury balances, so a value change goes through delete/return + re-record. */
  async updatePayment(paymentId: string, patch: {
    bankAccountId?: string | null; method?: PaymentMethod | null;
    paidAt?: string; reference?: string | null; notes?: string | null;
  }): Promise<void> {
    const upd: Record<string, any> = {};
    if (patch.bankAccountId !== undefined) upd.bank_account_id = patch.bankAccountId;
    if (patch.method !== undefined) upd.method = patch.method;
    if (patch.paidAt !== undefined) upd.paid_at = patch.paidAt;
    if (patch.reference !== undefined) upd.reference = patch.reference;
    if (patch.notes !== undefined) upd.notes = patch.notes;
    if (Object.keys(upd).length === 0) return;
    const { error } = await supabase.from('payments').update(upd).eq('id', paymentId);
    if (error) throw error;
  },

  /** The invoices a payment is allocated to, with their myDATA transmission state.
   *  A non-null `fiscal_mark` means the invoice is transmitted → it can't be deleted,
   *  only reversed with a credit note (return). Drives the delete-vs-return branch. */
  async getPaymentInvoiceAllocations(paymentId: string): Promise<Array<{
    amount: number; invoice_id: string; internal_number: string | null;
    currency: string | null; total: number | null; fiscal_mark: string | null; status: string | null;
  }>> {
    // payment_allocations has no `target_type` column — the target is whichever *_id FK is set.
    // Invoice allocations are the rows with a non-null invoice_id (the embed resolves via that FK).
    const { data, error } = await supabase
      .from('payment_allocations')
      .select('amount, invoice_id, invoice:invoices(id, internal_number, currency, total, fiscal_mark, status)')
      .eq('payment_id', paymentId)
      .not('invoice_id', 'is', null);
    if (error) throw error;
    return (data ?? [])
      .filter((r: any) => r.invoice)
      .map((r: any) => ({
        amount: Number(r.amount), invoice_id: r.invoice.id, internal_number: r.invoice.internal_number,
        currency: r.invoice.currency, total: r.invoice.total, fiscal_mark: r.invoice.fiscal_mark, status: r.invoice.status,
      }));
  },

  // -------- Bank / cash accounts (where money sits) --------

  /** Active (and optionally inactive) bank/cash accounts for a workspace. */
  async listBankAccounts(workspaceId: string, opts: { includeInactive?: boolean } = {}): Promise<BankAccount[]> {
    let q = supabase.from('finance_bank_accounts').select('*').eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true }).order('created_at', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccount[];
  },

  /** Treasury accounts flagged "Show on invoice" — the single source of the bank details
   *  printed on invoices / statements / the on-screen preview. Ordered as configured. */
  async listInvoiceBankAccounts(workspaceId: string): Promise<Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>> {
    const { data, error } = await supabase.from('finance_bank_accounts')
      .select('name, kind, iban, account_ref')
      .eq('workspace_id', workspaceId).eq('is_active', true).eq('show_on_invoice', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>;
  },

  async invoicePaymentPolicy(invoiceId: string): Promise<{ providers: string[] | null; bank_transfer: boolean } | null> {
    const { data, error } = await supabase.rpc('invoice_payment_policy', { p_invoice_id: invoiceId });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { providers: row.providers ?? null, bank_transfer: row.bank_transfer !== false } : null;
  },

  /** Per-account running balances (opening + Σ in − Σ out). */
  async getBankAccountBalances(
    workspaceId: string,
    opts: { includeInactive?: boolean } = {},
  ): Promise<BankAccountBalance[]> {
    let q = supabase.from('vw_bank_account_balances').select('*')
      .eq('workspace_id', workspaceId).order('sort_order', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccountBalance[];
  },

  async createBankAccount(input: {
    workspaceId: string; name: string; kind?: BankAccountKind; currency?: string;
    iban?: string | null; bic?: string | null; accountRef?: string | null; openingBalance?: number;
    isDefault?: boolean; notes?: string | null; showOnInvoice?: boolean;
  }): Promise<BankAccount> {
    if (!input.name?.trim()) throw new Error('Account name is required');
    // First account in a workspace becomes the default automatically.
    const existing = await this.listBankAccounts(input.workspaceId, { includeInactive: true });
    const makeDefault = input.isDefault ?? existing.length === 0;
    if (makeDefault && existing.some((a) => a.is_default)) {
      // supabase-js resolves on an RLS denial rather than throwing, so an unbound write
      // is silent (#389). If this half fails and the insert below
      // succeeds, the workspace has TWO default accounts — and the IBAN printed on an
      // invoice as "pay here" becomes whichever one a query happens to return first.
      const { error: clearDefaultError } = await supabase
        .from('finance_bank_accounts')
        .update({ is_default: false })
        .eq('workspace_id', input.workspaceId);
      if (clearDefaultError) throw clearDefaultError;
    }
    // mod-97 on the write path (#366 BU-9). A treasury account's IBAN is printed on invoices as
    // "pay here", so a typo misroutes money in the other direction from the CRM one.
    if (!isValidIban(input.iban)) throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    const { data, error } = await supabase.from('finance_bank_accounts').insert({
      workspace_id: input.workspaceId,
      name: input.name.trim(),
      kind: input.kind ?? 'bank',
      currency: input.currency ?? 'EUR',
      iban: normalizeIban(input.iban) || null,
      bic: input.bic?.trim().toUpperCase() || null,
      account_ref: input.accountRef ?? null,
      opening_balance: input.openingBalance ?? 0,
      is_default: makeDefault,
      show_on_invoice: input.showOnInvoice ?? false,
      sort_order: existing.length,
    }).select('*').single();
    if (error) throw error;
    return data as BankAccount;
  },

  async updateBankAccount(id: string, patch: Partial<Pick<BankAccount,
    'name' | 'kind' | 'currency' | 'iban' | 'bic' | 'account_ref' | 'opening_balance' | 'is_active' | 'show_on_invoice' | 'sort_order' | 'notes'>>): Promise<void> {
    if (patch.iban !== undefined && !isValidIban(patch.iban)) {
      throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    }
    const { error } = await supabase.from('finance_bank_accounts')
      .update({
        ...patch,
        ...(patch.iban !== undefined ? { iban: normalizeIban(patch.iban) || null } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', id);
    if (error) throw error;
  },

  /** Exactly one default account per workspace. */
  async setDefaultBankAccount(workspaceId: string, accountId: string): Promise<void> {
    const clear = await supabase.from('finance_bank_accounts').update({ is_default: false }).eq('workspace_id', workspaceId);
    if (clear.error) throw clear.error;
    const set = await supabase.from('finance_bank_accounts').update({ is_default: true }).eq('id', accountId);
    if (set.error) throw set.error;
  },

  /** Delete an account. Payments keep their history (bank_account_id → NULL via FK). */
  async deleteBankAccount(id: string): Promise<void> {
    const { error } = await supabase.from('finance_bank_accounts').delete().eq('id', id);
    if (error) throw error;
  },

  // -------- Supplier bills --------

  async createSupplierBill(input: {
    workspaceId: string;
    supplierBillNumber?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off supplier name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    total: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** Optional finance category (expense side) — required for the bill to appear in P&L per category. */
    categoryId?: string | null;
    /** Optional purchase order this bill is matched against (drives 3-way match). */
    orderId?: string;
    /** Optional project this cost belongs to. */
    projectId?: string | null;
    /**
     * Optional SALES order this cost was incurred FOR. Deliberately not `orderId`: that one is the
     * PURCHASE order this bill invoices and `compute_three_way_match` joins on it, so pointing it at
     * a customer's order would corrupt the match.
     */
    coversOrderId?: string | null;
    /** The expense card this cost is filed against. Reporting only — moves no money. */
    tripReportId?: string | null;
    /** The building this cost is for. Independent of `projectId`. */
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<SupplierBill> {
    const { data, error } = await supabase
      .from('supplier_bills')
      .insert({
        workspace_id: input.workspaceId,
        supplier_bill_number: input.supplierBillNumber ?? null,
        supplier_company_id: input.supplierCompanyId ?? null,
        supplier_contact_id: input.supplierContactId ?? null,
        supplier_name: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName?.trim() || null),
        currency: input.currency ?? 'EUR',
        subtotal_net: input.subtotalNet,
        vat_amount: input.vatAmount,
        total: input.total,
        issued_at: input.issuedAt ?? null,
        due_at: input.dueAt ?? null,
        notes: input.notes ?? null,
        category_id: input.categoryId ?? null,
        order_id: input.orderId ?? null,
        project_id: input.projectId ?? null,
        covers_order_id: input.coversOrderId ?? null,
        trip_report_id: input.tripReportId ?? null,
        property_id: input.propertyId ?? null,
        exclude_from_pnl: input.excludeFromPnl === true,
      })
      .select()
      .single();
    if (error) throw error;
    return data as SupplierBill;
  },

  async setDocumentPnlExclusion(kind: PnlExclusionKind, id: string, exclude: boolean): Promise<void> {
    const { error } = await supabase.rpc('set_document_pnl_exclusion', { p_kind: kind, p_id: id, p_exclude: exclude });
    if (error) throw error;
  },

  /**
   * Edit a bill's DOCUMENT metadata after creation — the fields the supplier's paper/PDF
   * invoice supplies (bill #, issue/due dates) plus category and notes. Bills recorded
   * manually from an order usually lack the supplier's own invoice number (myDATA-created
   * ones get `IN-<MARK>` stamped automatically); this is the backfill path.
   */
  async updateSupplierBillMeta(supplierBillId: string, patch: {
    supplierBillNumber?: string | null;
    issuedAt?: string | null;
    dueAt?: string | null;
    /**
     * The day the document arrived on our desk (#444). From 1 July 2030 that date starts a
     * five-day statutory clock under ViDA's new art. 263, and it is NOT the issue date -- a
     * supplier's invoice dated the 1st that reaches us on the 20th has two different facts on it.
     */
    receivedOn?: string | null;
    categoryId?: string | null;
    /**
     * Cost code — how this cost is classified in the job's own breakdown. Separate from
     * `categoryId`, which is the accounting category: a plumber's invoice is category
     * "Subcontractors" for the books and code "05.2 Plumbing & drainage" for the job, and a
     * cost report built on either one alone answers a different question.
     */
    costCodeId?: string | null;
    notes?: string | null;
    excludeFromPnl?: boolean;
    /**
     * "What is this cost for?" — re-answered after the fact (#378 L1). Until this existed the
     * link could only be written at the moment the expense was born, so a transport invoice that
     * landed a week after the goods, customs, or a second supplier on the same job had no route
     * onto the order or the project it belonged to except from the order's own side.
     */
    link?: {
      projectId: string | null;
      /** The PURCHASE order this bill invoices, or rides along with as a cost of. */
      orderId: string | null;
      /** The SALES order this cost was incurred FOR — never `orderId`, which three-way match joins on. */
      coversOrderId: string | null;
      tripReportId: string | null;
      propertyId: string | null;
    };
  }): Promise<void> {
    const row: Record<string, string | boolean | null> = {};
    if ('supplierBillNumber' in patch) row.supplier_bill_number = patch.supplierBillNumber?.trim() || null;
    if ('issuedAt' in patch) row.issued_at = patch.issuedAt || null;
    if ('dueAt' in patch) row.due_at = patch.dueAt || null;
    if ('receivedOn' in patch) row.received_on = patch.receivedOn || null;
    if ('categoryId' in patch) row.category_id = patch.categoryId || null;
    if ('costCodeId' in patch) row.cost_code_id = patch.costCodeId || null;
    if ('notes' in patch) row.notes = patch.notes?.trim() || null;
    if (patch.excludeFromPnl !== undefined) row.exclude_from_pnl = patch.excludeFromPnl;
    if (patch.link) {
      row.project_id = patch.link.projectId;
      row.order_id = patch.link.orderId;
      row.covers_order_id = patch.link.coversOrderId;
      row.trip_report_id = patch.link.tripReportId;
      row.property_id = patch.link.propertyId;
    }
    if (Object.keys(row).length === 0) return;
    const { error } = await supabase.from('supplier_bills').update(row).eq('id', supplierBillId);
    if (error) throw error;
  },


  /**
   * Record a business operating expense (rent, utilities, fees, …). An expense IS a supplier
   * bill — the canonical spend record that feeds Payables (AP aging) and the P&L per category.
   * Party is optional (many operating costs have no CRM supplier). When `paidNow` is set, the
   * matching money-out payment is booked and allocated to the bill in the same step, so it
   * settles immediately (drops out of AP) and hits cash-out; otherwise it stays an open payable.
   */
  async createExpense(input: {
    workspaceId: string;
    categoryId: string;
    description?: string;
    reference?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off payee name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** When true, also record the outgoing payment now (bill is created as paid). */
    paidNow?: boolean;
    paidFromBankAccountId?: string | null;
    paymentMethod?: PaymentMethod;
    paidAt?: string;
    /** The supplier's own bank (crm_bank_accounts) the money was paid to, on a Bank Payment. */
    counterpartyBankAccountId?: string | null;
    /** Paid by this bank-feed line: the payment carries its provider_ref, so it is booked once. */
    paidFromBankLineId?: string | null;
    /** Link this expense (the cost of goods) to the order it belongs to, so it shows on the order. */
    orderId?: string | null;
    /** What the cost is FOR — a project, and/or the customer's sales order it was incurred against. */
    projectId?: string | null;
    coversOrderId?: string | null;
    /** …or an expense card, or a building. Filing links: neither changes a single figure. */
    tripReportId?: string | null;
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<{ billId: string; paymentId: string | null; paymentError: string | null }> {
    // A supplier bill needs a payee — a saved CRM supplier OR a one-off free-text name.
    if (!input.supplierCompanyId && !input.supplierContactId && !input.supplierName?.trim()) {
      throw new Error('An expense needs a supplier / payee.');
    }
    const currency = input.currency ?? 'EUR';
    const subtotalNet = Number((input.subtotalNet || 0).toFixed(2));
    const vatAmount = Number((input.vatAmount || 0).toFixed(2));
    const total = Number((subtotalNet + vatAmount).toFixed(2));

    const bill = await this.createSupplierBill({
      workspaceId: input.workspaceId,
      supplierBillNumber: input.reference || undefined,
      supplierCompanyId: input.supplierCompanyId,
      supplierContactId: input.supplierContactId,
      supplierName: input.supplierName,
      currency,
      subtotalNet,
      vatAmount,
      total,
      issuedAt: input.issuedAt,
      dueAt: input.dueAt,
      // `supplier_bills` has no description column, so Description has to ride in notes. The old
      // `notes ?? description` DISCARDED Description whenever Notes was also filled — the expense
      // then showed nothing about what it was actually for. Both are kept, Description first
      // because it is the shorter "what was this" line.
      notes: [input.description?.trim(), input.notes?.trim()].filter(Boolean).join('\n\n') || undefined,
      categoryId: input.categoryId,
      orderId: input.orderId ?? undefined,
      projectId: input.projectId ?? null,
      coversOrderId: input.coversOrderId ?? null,
      tripReportId: input.tripReportId ?? null,
      propertyId: input.propertyId ?? null,
      excludeFromPnl: input.excludeFromPnl,
    });

    /** The bill above is COMMITTED (#351 C3). */
    let paymentId: string | null = null;
    let paymentError: string | null = null;
    if (input.paidNow && total > 0 && input.paidFromBankLineId) {
      const { data, error } = await supabase.rpc('attach_payment_to_supplier_bill', {
        p_bill_id: bill.id, p_feed_row_id: input.paidFromBankLineId,
      });
      if (error) paymentError = error.message;
      else paymentId = (data as { payment_id?: string } | null)?.payment_id ?? null;
    } else if (input.paidNow && total > 0) {
      try {
      paymentId = await this.recordPayment({
        workspaceId: input.workspaceId,
        direction: 'out',
        amount: total,
        currency,
        method: input.paymentMethod ?? 'bank_transfer',
        paidAt: input.paidAt ?? new Date().toISOString(),
        counterpartyCompanyId: input.supplierCompanyId ?? null,
        counterpartyContactId: input.supplierContactId ?? null,
        counterpartyName: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName ?? null),
        reference: input.reference || null,
        notes: input.description ?? null,
        categoryId: input.categoryId,
        orderId: input.orderId ?? null,
        bankAccountId: input.paidFromBankAccountId ?? null,
        counterpartyBankAccountId: input.paymentMethod === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
        allocations: [{ target_id: bill.id, target_type: 'supplier_bill', amount: total }],
      });
      } catch (payErr) {
        paymentError = getErrorMessage(payErr);
        console.error('[finance] expense bill created but the payment was not recorded', payErr);
      }
    }
    return { billId: bill.id, paymentId, paymentError };
  },

  /**
   * Settle an EXISTING open supplier bill — books a money-out payment allocated to the bill so it
   * drops out of Payables. This is the money-out mirror of settling an invoice with the "For" picker
   * in RecordPaymentDialog. DISTINCT from `createExpense` (which creates a NEW bill and pays it): use
   * this to pay a bill that already exists (an unpaid expense, the
   * recurring-expense cron, or the agent), so paying it never duplicates the payable.
   */
  /**
   * Match an expense to the order it belongs to (or clear it). `supplier_bills.order_id` is what
   * 3-way match already reads, so this is the ONLY place the link is written — a document that
   * became an order gets linked through its bill, not through a second column. An order holds
   * MANY expenses (no uniqueness on the FK): the supplier's own bill plus every extra cost —
   * transport, customs, an installer — that belongs to the same purchase.
   */
  async setSupplierBillOrder(supplierBillId: string, orderId: string | null): Promise<void> {
    if (orderId) {
      const [bill, order] = await Promise.all([
        supabase.from('supplier_bills').select('workspace_id').eq('id', supplierBillId).maybeSingle(),
        supabase.from('orders').select('workspace_id').eq('id', orderId).maybeSingle(),
      ]);
      const billWs = (bill.data as { workspace_id: string } | null)?.workspace_id;
      const orderWs = (order.data as { workspace_id: string } | null)?.workspace_id;
      if (!billWs || !orderWs || billWs !== orderWs) throw new Error('Expense and order are not in the same workspace.');
    }
    const { error } = await supabase.from('supplier_bills').update(orderId ? { order_id: orderId } : { order_id: null, covers_order_id: null }).eq('id', supplierBillId);
    if (error) throw error;
  },

  async paySupplierBill(input: {
    workspaceId: string;
    supplierBillId: string;
    amount: number;
    method?: PaymentMethod;
    paidAt?: string;
    bankAccountId?: string | null;
    counterpartyBankAccountId?: string | null;
    reference?: string | null;
    notes?: string | null;
    categoryId?: string | null;
  }): Promise<string> {
    const { data: bill, error } = await supabase
      .from('supplier_bills')
      .select('supplier_company_id, supplier_contact_id, currency, category_id')
      .eq('id', input.supplierBillId)
      .single();
    if (error) throw error;
    const b = bill as { supplier_company_id: string | null; supplier_contact_id: string | null; currency: string | null; category_id: string | null };
    return this.recordPayment({
      workspaceId: input.workspaceId,
      direction: 'out',
      amount: input.amount,
      currency: b.currency ?? 'EUR',
      method: input.method ?? 'bank_transfer',
      paidAt: input.paidAt ?? new Date().toISOString(),
      counterpartyCompanyId: b.supplier_company_id,
      counterpartyContactId: b.supplier_contact_id,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      // Inherit the bill's P&L category so the cash-out lands in the same bucket as the cost.
      categoryId: input.categoryId ?? b.category_id ?? null,
      bankAccountId: input.bankAccountId ?? null,
      counterpartyBankAccountId: input.method === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
      allocations: [{ target_id: input.supplierBillId, target_type: 'supplier_bill', amount: input.amount }],
      sendReceipt: false,
    });
  },

  // -------- Payment ↔ expense, both directions --------
  // An expense IS a supplier bill, and `payment_allocations.supplier_bill_id` is the ONE
  // settlement ledger for it: a BEFORE trigger guards over-allocation and an AFTER trigger
  // derives the bill's amount_paid / status / paid_at from the allocation rows. So every
  // method here either writes an allocation or reads one — none of them re-derives "what is
  // still owed" independently.

  /** Expenses annotated with their Inbox origin (and a resolved payee name), newest first. */
  async listPayableExpenses(
    workspaceId: string,
    opts: { inboxOnly?: boolean; unlinkedOnly?: boolean; ids?: string[]; includeSettled?: boolean } = {},
  ): Promise<PayableExpense[]> {
    if (opts.ids && opts.ids.length === 0) return [];
    let q = supabase
      .from('supplier_bills')
      .select('id, supplier_bill_number, supplier_company_id, supplier_contact_id, supplier_name, currency, total, amount_paid, amount_due, issued_at, due_at, status, category_id, notes, order_id')
      .eq('workspace_id', workspaceId)
      .order('issued_at', { ascending: false, nullsFirst: false });
    if (opts.ids) q = q.in('id', opts.ids);
    // BOTH order links, not one of them (#351 C2). An expense reaches an order two ways —
    // `order_id` (the purchase it is part of) and `covers_order_id` (the sales order whose cost it
    // is) — and this filter only ever looked at the first, while the comment above promised "an
    // already-attached cost can never be double-counted onto a second order". A bill attached via
    // `covers_order_id` read as unlinked and could take an `order_id` too, so one cost landed on
    // two orders' roll-ups.
    if (opts.unlinkedOnly) q = q.is('order_id', null).is('covers_order_id', null);
    if (!opts.includeSettled) q = q.not('status', 'in', '("void","paid")').gt('amount_due', 0);
    const { data, error } = await q;
    if (error) throw error;
    const rows = (data ?? []) as any[];
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    // The Inbox link is held on the document side only — this is the reverse lookup
    // (indexed by idx_inbound_documents_created_supplier_bill).
    const companyIds = [...new Set(rows.map((r) => r.supplier_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(rows.map((r) => r.supplier_contact_id).filter(Boolean))] as string[];
    const [inbound, companies, contacts] = await Promise.all([
      supabase
        .from('inbound_documents')
        .select('id, mark, issuer_name, issuer_vat, series, aa, issue_date, created_supplier_bill_id')
        .eq('workspace_id', workspaceId)
        .in('created_supplier_bill_id', ids),
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);

    const inboxByBill = new Map<string, PayableExpense['inbox']>();
    for (const d of ((inbound as any).data ?? []) as any[]) {
      inboxByBill.set(d.created_supplier_bill_id, {
        document_id: d.id, mark: d.mark, issuer_name: d.issuer_name ?? null, issuer_vat: d.issuer_vat ?? null,
        series: d.series ?? null, aa: d.aa ?? null, issue_date: d.issue_date ?? null,
      });
    }
    const companyName = new Map<string, string>(((companies as any).data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>(((contacts as any).data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));

    const out: PayableExpense[] = rows.map((r) => ({
      ...r,
      party_name: r.supplier_company_id
        ? (companyName.get(r.supplier_company_id) ?? null)
        : r.supplier_contact_id
          ? (contactName.get(r.supplier_contact_id) ?? null)
          : (r.supplier_name ?? null),
      inbox: inboxByBill.get(r.id) ?? null,
    }));
    return opts.inboxOnly ? out.filter((e) => e.inbox) : out;
  },

  /**
   * Resolve a buyer's VAT identity so `salesDocumentKindFor` can classify them. The single fetch
   * behind that rule — surfaces exist that hold only `customer_company_id` / `customer_contact_id`
   * (an order row), which is exactly why the order flow used to guess from the company link alone.
   */
  async getBuyerIdentity(ref: { companyId?: string | null; contactId?: string | null }): Promise<BuyerIdentity | null> {
    if (ref.companyId) {
      const { data } = await supabase.from('crm_companies').select('vat_number').eq('id', ref.companyId).maybeSingle();
      return { isCompany: true, vatNumber: (data as any)?.vat_number ?? null, contactType: null };
    }
    if (ref.contactId) {
      const { data } = await supabase.from('crm_contacts').select('vat_number, contact_type').eq('id', ref.contactId).maybeSingle();
      if (!data) return null;
      return { isCompany: false, vatNumber: (data as any).vat_number ?? null, contactType: (data as any).contact_type ?? null };
    }
    return null;
  },

  /** Can this order still produce a sales document, and which one? (#378 F1) */
  async resolveOrderIssueOffer(orderId: string): Promise<{ kind: SalesDocumentKind; reason: string } | null> {
    const { data: order } = await supabase
      .from('orders')
      .select('id, order_type, customer_company_id, customer_contact_id')
      .eq('id', orderId)
      .maybeSingle();
    if (!order || (order as any).order_type !== 'sales') return null;

    const { data: existing } = await supabase
      .from('invoices')
      .select('id')
      .eq('order_id', orderId)
      .neq('status', 'void')
      .limit(1);
    if ((existing ?? []).length > 0) return null;

    const buyer = await this.getBuyerIdentity({
      companyId: (order as any).customer_company_id,
      contactId: (order as any).customer_contact_id,
    });
    return { kind: salesDocumentKindFor(buyer), reason: salesDocumentKindReason(buyer) };
  },

  /** Read a PDF's rows for review. Nothing is stored. */
  async readDocumentRows(workspaceId: string, file: File): Promise<ReadDocument> {
    const { data, error } = await supabase.functions.invoke('scan-receipt', {
      body: { action: 'read_rows', workspace_id: workspaceId, content_type: file.type, data_base64: await fileToBase64(file) },
    });
    if (error) throw new Error(await edgeErrorMessage(error, 'The document could not be read.'));
    if (!data?.success) throw new Error(data?.error || 'The document could not be read.');
    return data.document as ReadDocument;
  },

  /** Issue the sales document this order should produce, and return its id. */
  async issueSalesDocumentForOrder(orderId: string, kind?: SalesDocumentKind): Promise<string | null> {
    const { data, error } = await supabase.rpc('generate_invoice_from_order', {
      p_order: orderId,
      p_doc_kind: kind ?? null,
    });
    if (error) throw error;
    return (data as string | null) ?? null;
  },

  /** One expense in the same enriched shape, settled or not. */
  async getPayableExpense(expenseId: string): Promise<PayableExpense | null> {
    const { data, error } = await supabase
      .from('supplier_bills').select('workspace_id').eq('id', expenseId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const rows = await this.listPayableExpenses((data as any).workspace_id, { ids: [expenseId], includeSettled: true });
    return rows[0] ?? null;
  },

  /**
   * Everything that settled an expense — the reverse view of the allocation ledger. Includes
   * BOTH sources: cash payments and supplier credit notes. They both reduce `amount_due`, so
   * both belong here; returning only the cash is what makes a part-credited bill look like it
   * has money missing.
   */
  async listExpenseSettlements(supplierBillId: string): Promise<ExpenseSettlement[]> {
    const { data, error } = await supabase
      .from('payment_allocations')
      .select(`id, amount,
        payment:payments(id, paid_at, method, currency, reference, notes, bank_account_id, bank_account:finance_bank_accounts(name)),
        supplier_credit_note:supplier_credit_notes(id, supplier_credit_note_number, issued_at, currency, reason)`)
      .eq('supplier_bill_id', supplierBillId);
    if (error) throw error;
    return ((data ?? []) as any[])
      .map((a): ExpenseSettlement | null => {
        if (a.payment) {
          return {
            allocation_id: a.id, source: 'payment', source_id: a.payment.id,
            amount: Number(a.amount), occurred_at: a.payment.paid_at,
            document_number: null, method: a.payment.method ?? null,
            currency: a.payment.currency, reference: a.payment.reference ?? null,
            notes: a.payment.notes ?? null, bank_account_id: a.payment.bank_account_id ?? null,
            bank_account_name: a.payment.bank_account?.name ?? null,
          };
        }
        if (a.supplier_credit_note) {
          return {
            allocation_id: a.id, source: 'supplier_credit_note', source_id: a.supplier_credit_note.id,
            amount: Number(a.amount), occurred_at: a.supplier_credit_note.issued_at,
            document_number: a.supplier_credit_note.supplier_credit_note_number ?? null,
            method: null, currency: a.supplier_credit_note.currency,
            reference: a.supplier_credit_note.reason ?? null, notes: null, bank_account_id: null,
            bank_account_name: null,
          };
        }
        return null;
      })
      .filter((r): r is ExpenseSettlement => r !== null)
      .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  },

  /**
   * Money-out payments already recorded that still have an unallocated remainder — the
   * candidates for "I paid this earlier, attach it to this expense". Filtered to the
   * expense's currency because a cross-currency attach would need a rate we'd be guessing.
   */
  async listAttachablePayments(workspaceId: string, opts: { currency?: string; companyId?: string | null; contactId?: string | null; limit?: number } = {}): Promise<AttachablePayment[]> {
    let q = supabase
      .from('payments')
      .select('id, amount, currency, paid_at, method, reference, counterparty_company_id, counterparty_contact_id')
      .eq('workspace_id', workspaceId)
      .eq('direction', 'out')
      .order('paid_at', { ascending: false })
      .limit(opts.limit ?? 200);
    if (opts.currency) q = q.eq('currency', opts.currency);
    const { data, error } = await q;
    if (error) throw error;

    const rows = (data ?? []) as any[];
    if (rows.length === 0) return [];
    // The remainder comes from the one SQL derivation, not from re-summing an embedded
    // allocations array — this site and getDepositsOnAccount disagreed on the fallback.
    const remainders = await financeService.paymentRemainders(rows.map((p) => p.id));
    const withRoom = rows
      .map((p) => {
        const r = remainders.get(p.id);
        return { p, allocated: r?.allocated ?? 0, unallocated: r?.unallocated ?? 0 };
      })
      .filter((r) => r.unallocated > 0.005);
    if (withRoom.length === 0) return [];

    const companyIds = [...new Set(withRoom.map((r) => r.p.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(withRoom.map((r) => r.p.counterparty_contact_id).filter(Boolean))] as string[];
    const [companies, contacts] = await Promise.all([
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const companyName = new Map<string, string>(((companies as any).data ?? []).map((c: any) => [c.id, c.name]));
    const contactName = new Map<string, string>(((contacts as any).data ?? []).map((c: any) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')]));

    const named = withRoom.map(({ p, allocated, unallocated }) => ({
      id: p.id,
      amount: Number(p.amount),
      allocated,
      unallocated,
      currency: p.currency,
      paid_at: p.paid_at,
      method: p.method ?? null,
      reference: p.reference ?? null,
      counterparty_company_id: p.counterparty_company_id ?? null,
      counterparty_contact_id: p.counterparty_contact_id ?? null,
      party_name: p.counterparty_company_id
        ? (companyName.get(p.counterparty_company_id) ?? null)
        : p.counterparty_contact_id ? (contactName.get(p.counterparty_contact_id) ?? null) : null,
    }));

    // HARD-FILTER to the expense's own supplier, not merely sort them first.
    // Sorting left every unallocated money-out payment in the workspace selectable, so attaching
    // the wrong row settled this supplier's bill with ANOTHER supplier's cash — the exact
    // cross-party reattribution that RecordPaymentDialog hard-scopes against on the customer
    // side. Payments with no counterparty at all are kept: they belong to nobody yet, so
    // attaching one here is how they get attributed.
    if (!opts.companyId && !opts.contactId) return named;
    const isSameParty = (p: AttachablePayment) =>
      (opts.companyId && p.counterparty_company_id === opts.companyId) ||
      (opts.contactId && p.counterparty_contact_id === opts.contactId);
    const isUnattributed = (p: AttachablePayment) =>
      !p.counterparty_company_id && !p.counterparty_contact_id;
    return [...named.filter(isSameParty), ...named.filter(isUnattributed)];
  },

  /**
   * Attach an ALREADY-RECORDED money-out payment to an expense. Server-side RPC because the
   * source side needs guarding — the over-allocation trigger only protects the target, so a
   * raw insert could spread more of a payment than it holds. Omit `amount` to settle as much
   * as both sides allow. Returns the allocation id.
   */
  async attachPaymentToExpense(input: { paymentId: string; supplierBillId: string; amount?: number }): Promise<string> {
    const { data, error } = await supabase.rpc('allocate_payment_to_supplier_bill', {
      p_payment_id: input.paymentId,
      p_supplier_bill_id: input.supplierBillId,
      p_amount: input.amount ?? null,
    });
    if (error) throw error;
    return data as string;
  },

  /** Detach a payment from an expense. The bill's settled state re-derives from the ledger. */
  async detachPaymentFromExpense(allocationId: string): Promise<void> {
    const { error } = await supabase.rpc('deallocate_payment_from_supplier_bill', { p_allocation_id: allocationId });
    if (error) throw error;
  },

  // -------- Recurring expenses (auto-generate a bill each period) --------

  /** Compute the first future run date one cadence-step after an anchor date. */
  nextRecurrenceDate(anchorISO: string, cadence: RecurringCadence, interval = 1): string {
    const d = new Date(anchorISO + 'T00:00:00Z');
    if (cadence === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * interval);
    else if (cadence === 'monthly') d.setUTCMonth(d.getUTCMonth() + interval);
    else if (cadence === 'quarterly') d.setUTCMonth(d.getUTCMonth() + 3 * interval);
    else d.setUTCFullYear(d.getUTCFullYear() + interval);
    return d.toISOString().slice(0, 10);
  },

  async createRecurringExpense(input: {
    workspaceId: string;
    categoryId: string;
    supplierCompanyId?: string | null;
    supplierContactId?: string | null;
    description?: string | null;
    referencePrefix?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    cadence: RecurringCadence;
    intervalCount?: number;
    dueDays?: number;
    nextRunAt: string;
    autoPay?: boolean;
    bankAccountId?: string | null;
    paymentMethod?: string | null;
    notes?: string | null;
    /** Stamped onto every generated bill — see RecurringExpense.project_id. */
    projectId?: string | null;
    orderId?: string | null;
    tripReportId?: string | null;
    propertyId?: string | null;
    creates?: RecurringCreates;
    planCategory?: PlannedPaymentCategory;
    excludeFromPnl?: boolean;
  }): Promise<RecurringExpense> {
    const creates = input.creates ?? 'plan';
    // A BILL is a document owed to somebody, so it needs a payee. A plan is a note to yourself
    // about money leaving on a date, and "the electricity bill" needs no CRM record to be useful.
    if (creates === 'bill' && !input.supplierCompanyId && !input.supplierContactId) {
      throw new Error('A recurring expense needs a supplier / payee.');
    }
    if (creates === 'plan' && input.autoPay) {
      throw new Error('A recurring plan cannot pay itself — it is a reminder, not a payment.');
    }
    const { data, error } = await supabase.from('finance_recurring_expenses').insert({
      workspace_id: input.workspaceId,
      category_id: input.categoryId,
      supplier_company_id: input.supplierCompanyId ?? null,
      supplier_contact_id: input.supplierContactId ?? null,
      description: input.description ?? null,
      reference_prefix: input.referencePrefix ?? null,
      currency: input.currency ?? 'EUR',
      subtotal_net: Number((input.subtotalNet || 0).toFixed(2)),
      vat_amount: Number((input.vatAmount || 0).toFixed(2)),
      cadence: input.cadence,
      interval_count: input.intervalCount ?? 1,
      due_days: input.dueDays ?? 0,
      next_run_at: input.nextRunAt,
      creates,
      plan_category: input.planCategory ?? 'expense',
      auto_pay: input.autoPay ?? false,
      bank_account_id: input.bankAccountId ?? null,
      payment_method: input.paymentMethod ?? null,
      notes: input.notes ?? null,
      project_id: input.projectId ?? null,
      order_id: input.orderId ?? null,
      trip_report_id: input.tripReportId ?? null,
      property_id: input.propertyId ?? null,
      exclude_from_pnl: input.excludeFromPnl === true,
    } as any).select().single();
    if (error) throw error;
    return data as RecurringExpense;
  },

  async listRecurringExpenses(workspaceId: string): Promise<RecurringExpense[]> {
    const { data, error } = await supabase.from('finance_recurring_expenses')
      .select('*').eq('workspace_id', workspaceId).order('next_run_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as RecurringExpense[];
  },

  async setRecurringExpenseActive(id: string, isActive: boolean): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses')
      .update({ is_active: isActive } as any).eq('id', id);
    if (error) throw error;
  },

  async deleteRecurringExpense(id: string): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses').delete().eq('id', id);
    if (error) throw error;
  },

  async listSupplierBills(opts: { workspaceId?: string; supplierCompanyId?: string; status?: SupplierBillStatus[] } = {}): Promise<SupplierBill[]> {
    let q = supabase.from('supplier_bills').select('*').order('issued_at', { ascending: false, nullsFirst: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.supplierCompanyId) q = q.eq('supplier_company_id', opts.supplierCompanyId);
    if (opts.status?.length) q = q.in('status', opts.status);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as SupplierBill[];
  },

  // -------- Credit notes --------

  /**
   * Issue a standalone correlated credit note (myDATA 5.1). Splits the gross amount into
   * net+VAT using the invoice's VAT rate, then calls issue_credit_note, which creates the
   * note + line + a netting allocation that reduces the invoice's amount_due (and flips it
   * to credit_noted when fully covered). The original invoice stays immutable.
   * Pass submitFiscal to immediately transmit it to the workspace's legal connector.
   */
  async createCreditNote(input: {
    workspaceId?: string;
    invoiceId: string;
    amount: number;          // gross (net + VAT) — used only when `lines` is omitted
    currency?: string;
    reason: string;
    correlated?: boolean;    // 5.1 (correlated, default) vs 5.2
    submitFiscal?: boolean;
    /** Explicit per-line credit (preferred — credits specific invoice lines/quantities).
     *  When omitted, a single synthetic line is derived from `amount` at the invoice VAT rate. */
    lines?: Array<{
      source_invoice_item_id?: string | null; product_id?: string | null; description: string;
      sku?: string | null; unit?: string | null; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      income_classification_type?: string | null; income_classification_category?: string | null;
    }>;
  }): Promise<{ credit_note_id: string; fiscal_submitted: boolean; fiscal_error?: string }> {
    if (input.lines && input.lines.length > 0) {
      const { data: cnId, error } = await supabase.rpc('issue_credit_note', {
        p_invoice_id: input.invoiceId,
        p_lines: input.lines,
        p_reason: input.reason,
        p_correlated: input.correlated ?? true,
      });
      if (error) throw error;
      let fiscalSubmitted = false;
      let fiscalError: string | undefined;
      if (input.submitFiscal) {
        try { await this.submitCreditNoteFiscal(cnId as string); fiscalSubmitted = true; }
        catch (e: any) { fiscalError = e?.message ?? 'myDATA transmission failed'; }
      }
      return { credit_note_id: cnId as string, fiscal_submitted: fiscalSubmitted, fiscal_error: fiscalError };
    }

    const lines = await this.creditLinesForAmount(input.invoiceId, input.amount, input.reason);

    const { data: cnId, error } = await supabase.rpc('issue_credit_note', {
      p_invoice_id: input.invoiceId,
      p_lines: lines,
      p_reason: input.reason,
      p_correlated: input.correlated ?? true,
    });
    if (error) throw error;

    let fiscalSubmitted = false;
    let fiscalError: string | undefined;
    if (input.submitFiscal) {
      // The note already exists + nets the invoice regardless, but DON'T silently
      // swallow a myDATA transmission failure — surface it so the caller can warn
      // the operator instead of reporting a clean success on an untransmitted note.
      try { await this.submitCreditNoteFiscal(cnId as string); fiscalSubmitted = true; }
      catch (e: any) { fiscalError = e?.message ?? 'myDATA transmission failed'; }
    }
    return { credit_note_id: cnId as string, fiscal_submitted: fiscalSubmitted, fiscal_error: fiscalError };
  },

  /** The single whole-amount line for an invoice with no stored lines, at the invoice's VAT rate. */
  async creditLinesForAmount(invoiceId: string, amount: number, reason: string) {
    const { data: inv, error } = await supabase
      .from('invoices')
      .select('vat_rate')
      .eq('id', invoiceId)
      .single();
    if (error) throw error;
    const rate = Number((inv as any)?.vat_rate ?? 24);
    const net = round2(extractNet(amount, rate));
    const vat = round2(amount - net);
    // myDATA VAT category — EXACT rate→category map via the shared vatMath helper
    // (matches supabase/functions/_shared/fiscal/invoice-builder.ts). A `>=` ladder
    // here mislabelled the reduced-island rates 17/9/4.
    const vatCat = vatCategory(rate);
    return [{
      description: reason || 'Credit',
      quantity: 1,
      unit_price: net,
      net_value: net,
      vat_percent: rate,
      vat_category: vatCat,
      vat_amount: vat,
    }];
  },

  /** Transmit an existing credit note to the workspace's legal connector (myDATA 5.1). */
  async submitCreditNoteFiscal(creditNoteId: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: { credit_note_id: creditNoteId, submit_fiscal: true },
    });
    if (error) throw await edgeError(error);
    return data;
  },

  async listCreditNotes(opts: { workspaceId?: string; invoiceId?: string } = {}): Promise<CreditNote[]> {
    let q = supabase.from('credit_notes').select('*').order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.invoiceId) q = q.eq('invoice_id', opts.invoiceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditNote[];
  },

  /**
   * Record a SUPPLIER credit note (πιστωτικό προμηθευτή) against a supplier bill.
   * The supplier issues + transmits these to myDATA; we only record them to relieve our
   * payable. `issue_supplier_credit_note` writes the note + a netting allocation, so the
   * bill's amount_due drops via the shared recompute trigger. `externalMark` captures the
   * supplier's own myDATA MARK for reconciliation.
   */
  async issueSupplierCreditNote(input: {
    workspaceId: string;
    /** Link to a recorded supplier bill (nets its payable) OR omit for a standalone note. */
    supplierBillId?: string | null;
    /** Required when no bill is linked — the supplier the note is from. */
    supplier?: { type: 'company' | 'contact'; id: string } | null;
    currency?: string | null;
    issuedAt?: string | null;
    categoryId?: string | null;
    markPaid?: boolean;
    reason?: string;
    externalMark?: string;
    lines: Array<{
      product_id?: string | null; description: string; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      unit?: string | null; sku?: string | null;
    }>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('issue_supplier_credit_note', {
      p_supplier_bill_id: input.supplierBillId ?? null,
      p_lines: input.lines,
      p_reason: input.reason ?? null,
      p_external_mark: input.externalMark ?? null,
      p_workspace_id: input.workspaceId,
      p_supplier_company_id: input.supplier?.type === 'company' ? input.supplier.id : null,
      p_supplier_contact_id: input.supplier?.type === 'contact' ? input.supplier.id : null,
      p_currency: input.currency ?? 'EUR',
      p_issued_at: input.issuedAt ?? null,
      p_category_id: input.categoryId ?? null,
      p_mark_paid: input.markPaid ?? false,
    });
    if (error) throw error;
    return data as string;
  },

  async listSupplierCreditNotes(opts: { workspaceId?: string; supplierBillId?: string } = {}): Promise<SupplierCreditNote[]> {
    let q = supabase.from('supplier_credit_notes')
      .select('*, crm_companies!supplier_credit_notes_supplier_company_id_fkey(name), crm_contacts!supplier_credit_notes_supplier_contact_id_fkey(name), supplier_bills!supplier_credit_notes_supplier_bill_id_fkey(supplier_bill_number)')
      .order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.supplierBillId) q = q.eq('supplier_bill_id', opts.supplierBillId);
    const { data, error } = await q;
    if (error) throw error;
    return ((data ?? []) as any[]).map(({ crm_companies, crm_contacts, supplier_bills, ...cn }) => ({
      ...cn,
      supplier_name: crm_companies?.name ?? crm_contacts?.name ?? null,
      supplier_bill_number: supplier_bills?.supplier_bill_number ?? null,
    })) as SupplierCreditNote[];
  },

  // -------- Quote activities --------

  async listQuoteActivities(quoteId: string): Promise<QuoteActivity[]> {
    const { data, error } = await supabase
      .from('quote_activities')
      .select('*')
      .eq('quote_id', quoteId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as QuoteActivity[];
  },

  async createQuoteActivity(input: {
    quoteId: string;
    kind: QuoteActivityKind;
    body?: string;
    scheduledFor?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<QuoteActivity> {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('quote_activities')
      .insert({
        quote_id: input.quoteId,
        user_id: user?.id ?? null,
        kind: input.kind,
        body: input.body ?? null,
        scheduled_for: input.scheduledFor ?? null,
        metadata: input.metadata ?? {},
      })
      .select()
      .single();
    if (error) throw error;
    return data as QuoteActivity;
  },

  async completeQuoteActivity(activityId: string): Promise<void> {
    const { error } = await supabase
      .from('quote_activities')
      .update({ completed_at: new Date().toISOString() })
      .eq('id', activityId);
    if (error) throw error;
  },

  // -------- Aggregated reports --------

  /** Open customer items + credit held, derived in SQL from the party ledger (Parties reads the same). */
  async getReceivablesAging(workspaceId: string): Promise<AgingRow[]> {
    const { data, error } = await supabase.rpc('get_receivables_aging', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r): AgingRow => ({
      id: r.id,
      workspace_id: workspaceId,
      entry_kind: r.entry_kind as AgingRow['entry_kind'],
      party_type: r.party_type as AgingRow['party_type'],
      party_id: r.party_id,
      party_name: r.party_name,
      internal_number: r.doc_number ?? undefined,
      description: r.doc_number,
      currency: r.currency,
      total: Number(r.total),
      amount_paid: Number(r.amount_paid),
      amount_due: Number(r.amount_due),
      due_at: r.due_at,
      effective_due_at: r.effective_due_at,
      due_from_terms: r.due_from_terms,
      issued_at: r.issued_at,
      status: r.status,
      age_bucket: r.age_bucket as AgeBucket,
      days_overdue: r.days_overdue,
      category_id: r.category_id,
      category_name: r.category_name,
    }));
  },

  /** Money in / out across every payment, one row per currency — never summed across them. */
  async getCashTotals(workspaceId: string): Promise<Array<{ currency: string; money_in: number; money_out: number; net: number }>> {
    const { data, error } = await supabase.rpc('get_cash_totals', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r) => ({ currency: r.currency, money_in: Number(r.money_in), money_out: Number(r.money_out), net: Number(r.net) }));
  },

  async getApAging(workspaceId?: string): Promise<AgingRow[]> {
    let q = supabase.from('vw_ap_aging').select('*').order('days_overdue', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as AgingRow[];
  },

  /**
   * Per-customer AR aging buckets (0-30 / 31-90 / 90+ days past due, plus not-due).
   * One row per customer with an open balance; lets staff see how aged each
   * customer's debt is at a glance. Optionally scope to a single party.
   */
  async getCustomerAgingBuckets(opts?: {
    workspaceId?: string;
    companyId?: string;
    contactId?: string;
  }): Promise<CustomerAgingBuckets[]> {
    let q = supabase
      .from('vw_customer_aging_buckets')
      .select('*')
      .order('total_outstanding', { ascending: false });
    if (opts?.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts?.companyId) q = q.eq('customer_company_id', opts.companyId);
    if (opts?.contactId) q = q.eq('customer_contact_id', opts.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CustomerAgingBuckets[];
  },

  async getFollowUpQueue(workspaceId?: string): Promise<FollowUpRow[]> {
    let q = supabase.from('vw_quote_followup_queue').select('*').order('days_since_activity', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as FollowUpRow[];
  },

  /**
   * `vw_monthly_pnl` reads `invoice_items.line_cost` and `order_items.unit_cost`, neither of which
   * the browser can select since #358, so the view is no longer granted to `authenticated` — it is
   * unchanged and still served to `service_role` (finance-digest-aggregate). The RPC is the
   * browser's path and gates on `is_workspace_sell_side`.
   */
  async getMonthlyPnl(workspaceId: string, monthsBack = 12): Promise<PnlRow[]> {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);
    const { data, error } = await (supabase as any).rpc('get_monthly_pnl', {
      p_workspace_id: workspaceId,
      p_from: toLocalISODate(cutoff),
    });
    if (error) throw error;
    return (data ?? []) as PnlRow[];
  },

  /**
   * The P&L proper. `get_monthly_pnl` above is a different question — revenue minus COGS, i.e.
   * gross margin on what was sold — and has no operating expense in it at all.
   */
  async getPnlOverview(workspaceId: string, from: string, to: string): Promise<PnlOverview | null> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_overview', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return ((data ?? [])[0] ?? null) as PnlOverview | null;
  },

  async getPnlMonthly(workspaceId: string, from: string, to: string): Promise<PnlMonthRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_monthly', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PnlMonthRow[];
  },

  async getPnlDaily(workspaceId: string, from: string, to: string, bucketDays: number): Promise<PnlDayRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_daily', {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_bucket_days: bucketDays,
    });
    if (error) throw error;
    return (data ?? []) as PnlDayRow[];
  },

  async getCashFlowForecast(workspaceId: string, daysAhead = 90): Promise<CashFlowRow[]> {
    const limit = new Date();
    limit.setDate(limit.getDate() + daysAhead);
    const { data, error } = await supabase
      .from('vw_cash_flow_forecast')
      .select('*')
      .eq('workspace_id', workspaceId)
      .lte('expected_date', toLocalISODate(limit))
      .order('expected_date', { ascending: true });
    if (error) throw error;
    return (data ?? []) as CashFlowRow[];
  },

  /**
   * Money received but NOT yet turned into a document — customer deposits / on-account credit.
   * = inbound payments whose allocated-to-invoices amount is less than the payment, i.e. the
   * unallocated remainder. This is cash held as a liability (revenue isn't recognised until a
   * receipt/invoice is issued), so it never shows in P&L/AR — this surfaces it + lets you reconcile.
   */
  async getDepositsOnAccount(workspaceId: string): Promise<{
    /** Largest single-currency bucket — NOT a cross-currency sum. Prefer `totals`. */
    total: number; currency: string;
    /** One entry per currency present, largest first. Never sum across these. */
    totals: Array<{ currency: string; total: number }>;
    rows: Array<{ payment_id: string; paid_at: string; amount: number; unallocated: number; currency: string; reference: string | null; credit_number: string | null; order_id: string | null; order_number: string | null; party_name: string | null }>;
  }> {
    type Pay = { id: string; amount: number; currency: string; paid_at: string; reference: string | null; credit_number: string | null; order_id: string | null; counterparty_company_id: string | null; counterparty_contact_id: string | null };
    // Every inbound payment, paged: a cap here silently dropped an old unmatched deposit.
    const PAGE = 1000;
    const payments: Pay[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data: pays, error } = await supabase.from('payments')
        .select('id, amount, currency, paid_at, reference, credit_number, order_id, counterparty_company_id, counterparty_contact_id')
        .eq('workspace_id', workspaceId).eq('direction', 'in')
        .order('paid_at', { ascending: false }).order('id')
        .range(from, from + PAGE - 1);
      if (error) throw error;
      payments.push(...((pays ?? []) as Pay[]));
      if ((pays ?? []).length < PAGE) break;
    }
    if (payments.length === 0) return { total: 0, currency: 'EUR', totals: [], rows: [] };
    const ids = payments.map((p) => p.id);

    const remainders = new Map<string, PaymentRemainder>();
    for (let i = 0; i < ids.length; i += 500) {
      for (const [k, v] of await financeService.paymentRemainders(ids.slice(i, i + 500))) remainders.set(k, v);
    }

    // Order numbers + party names in batch.
    const orderIds = [...new Set(payments.map((p) => p.order_id).filter(Boolean))] as string[];
    const compIds = [...new Set(payments.map((p) => p.counterparty_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(payments.map((p) => p.counterparty_contact_id).filter(Boolean))] as string[];
    const [ords, comps, conts] = await Promise.all([
      orderIds.length ? supabase.from('orders').select('id, order_number').in('id', orderIds) : Promise.resolve({ data: [] as any[] }),
      compIds.length ? supabase.from('crm_companies').select('id, name').in('id', compIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const omap = new Map<string, string | null>((ords.data ?? []).map((o: any) => [o.id, o.order_number]));
    const cmap = new Map<string, string>((comps.data ?? []).map((c: any) => [c.id, c.name]));
    const ctmap = new Map<string, string>((conts.data ?? []).map((c: any) => [c.id, c.name]));

    const rows = payments.map((p) => {
      const unallocated = remainders.get(p.id)?.unallocated ?? 0;
      return {
        payment_id: p.id, paid_at: p.paid_at, amount: Number(p.amount), unallocated, currency: p.currency,
        reference: p.reference, credit_number: p.credit_number, order_id: p.order_id, order_number: p.order_id ? (omap.get(p.order_id) ?? null) : null,
        party_name: p.counterparty_company_id ? (cmap.get(p.counterparty_company_id) ?? null) : (p.counterparty_contact_id ? (ctmap.get(p.counterparty_contact_id) ?? null) : null),
      };
    }).filter((r) => r.unallocated > 0.005);

    // Per-currency totals. `total` used to sum EVERY unallocated remainder regardless of currency
    // and label the result with `rows[0].currency` — whichever the NEWEST deposit happened to be —
    // so the "Received, not yet invoiced" card and the AR credit netting presented a mixed sum
    // under one symbol, and the resulting credit rows netted against euro receivables.
    // `total`/`currency` are kept for callers that have not been updated, but they now describe
    // only the LARGEST single-currency bucket rather than a meaningless cross-currency sum.
    const byCurrency = new Map<string, number>();
    for (const r of rows) {
      byCurrency.set(r.currency, Math.round(((byCurrency.get(r.currency) ?? 0) + r.unallocated) * 100) / 100);
    }
    const totals = [...byCurrency.entries()]
      .map(([currency, total]) => ({ currency, total }))
      .sort((a, b) => b.total - a.total);
    return {
      total: totals[0]?.total ?? 0,
      currency: totals[0]?.currency ?? 'EUR',
      totals,
      rows,
    };
  },

  async getCustomerAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    quoteCount: number;
    quotedTotal: number;
    acceptedTotal: number;
    invoicedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_customer_account_summary').select('*');
    if (opts.contactId) q = q.eq('customer_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('customer_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      quoteCount: row.quote_count ?? 0,
      quotedTotal: row.quoted_total ?? 0,
      acceptedTotal: row.accepted_total ?? 0,
      invoicedTotal: row.invoiced_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },

  /** Effective order/credit limits for a buyer (per-customer override → workspace default). */
  async getBuyerFinanceLimits(opts: { workspaceId: string; companyId?: string; contactId?: string }): Promise<{
    credit_limit: number | null;
    min_order_value: number | null;
    payment_terms_days: number | null;
    warn_over_credit_limit: boolean;
    block_over_credit_limit: boolean;
    block_min_order: boolean;
    block_unpaid_invoice: boolean;
  }> {
    const { data, error } = await supabase.rpc('get_buyer_finance_limits', {
      p_workspace_id: opts.workspaceId,
      p_company_id: opts.companyId ?? null,
      p_contact_id: opts.contactId ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  async getSupplierAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    poCount: number;
    orderedTotal: number;
    billedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_supplier_account_summary').select('*');
    if (opts.contactId) q = q.eq('supplier_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('supplier_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      poCount: row.po_count ?? 0,
      orderedTotal: row.ordered_total ?? 0,
      billedTotal: row.billed_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },
};

// Planned payments + reports + parties + settings (v2)

export type PlannedPaymentDirection = 'in' | 'out';
export type PlannedPaymentStatus = 'planned' | 'paid' | 'cancelled' | 'overdue';
export type PlannedPaymentCategory =
  | 'supplier_bill'
  | 'rent'
  | 'utility'
  | 'tax'
  | 'salary'
  | 'social_security'
  | 'expected_receipt'
  | 'loan'
  | 'expense'
  | 'other';

export interface PlannedPayment {
  id: string;
  workspace_id: string;
  direction: PlannedPaymentDirection;
  amount: number;
  currency: string;
  scheduled_for: string;
  category: PlannedPaymentCategory;
  title: string;
  notes: string | null;
  counterparty_company_id: string | null;
  counterparty_contact_id: string | null;
  supplier_bill_id: string | null;
  invoice_id: string | null;
  status: PlannedPaymentStatus;
  paid_payment_id: string | null;
  reminder_at: string | null;
  reminder_sent_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  payroll_run_id: string | null;
  obligation_kind: TaxObligationKind | null;
  obligation_period_start: string | null;
  obligation_period_end: string | null;
  payment_code: string | null;
  vat_period_id: string | null;
  instalment_no: 1 | 2 | null;
}

export interface PartyRow {
  party_type: 'company' | 'contact';
  party_id: string;
  display_name: string;
  email: string | null;
  is_customer: boolean;
  is_supplier: boolean;
  workspace_id: string;
  invoiced_total: number;
  receivable_paid_total: number;
  receivable_outstanding: number;
  billed_total: number;
  payable_paid_total: number;
  payable_outstanding: number;
  net_position: number;
  credit_limit: number | null;
  over_credit_limit: boolean;
  contact_group: string | null;
  /** Unallocated money-in we are holding for this party — cash of theirs settled against nothing. */
  on_account_credit: number;
  /**
   * Derived in `vw_finance_parties`, not here: there is money on account AND they owe nothing.
   * While an invoice is still open that leftover belongs against THAT invoice, so offering to
   * book it as income would turn a receivable into profit nobody earned. Every consumer — the
   * Parties list, the order panel's prompt, the nightly sweep — reads this one boolean.
   */
  credit_releasable: boolean;
}

export interface ExpenseOverview {
  period: { from: string; to: string; prev_from: string; prev_to: string };
  total: { net: number; vat: number; docs: number; suppliers: number };
  previous: { net: number; docs: number };
  /** Null when there is no earlier period to compare against — never rendered as 0%. */
  delta_pct: number | null;
  /** The share of the money under a real category rather than the inlet it arrived through. */
  filed: { net: number; docs: number; share: number };
  categories: Array<{
    name: string; is_inlet: boolean; net: number; docs: number;
    prev_net: number; share: number; delta_pct: number | null;
  }>;
  kinds: Array<{ kind: string; net: number; docs: number; share: number }>;
  origins: Array<{ origin: string; net: number; docs: number; share: number }>;
  concentration: {
    supplier_count: number; top5_net: number; top5_share: number;
    largest_name: string | null; largest_share: number | null;
  };
}

export interface ExpenseCategoryProposal {
  issuer_key: string;
  scope_doc_type: string | null;
  issuer_name: string | null;
  category_key: string;
  category_name: string;
  confidence: number;
  rationale: string;
  decided_by: 'ai' | 'fiscal_code' | 'kad';
  docs: number;
  net: number;
  low_confidence: boolean;
}

export interface ExpenseCategoryDecision {
  issuer_key: string;
  scope_doc_type: string | null;
  issuer_name: string | null;
  category_name: string;
  decided_by: 'ai' | 'manual' | 'fiscal_code' | 'kad';
  confidence: number | null;
  rationale: string | null;
  docs: number;
  net: number;
}

export interface ExpenseCategorySuggestions {
  proposals: ExpenseCategoryProposal[];
  /** Rules already in force, so a wrong one can be corrected instead of being invisible. */
  decided: ExpenseCategoryDecision[];
  /** Suppliers with no verdict — reported, never defaulted. */
  unresolved: Array<{ issuer_key: string; issuer_name: string | null; reason: string }>;
  pending_issuers: number;
  pending_docs: number;
  pending_net: number;
  /** How many of the pending suppliers carry a registered ΚΑΔ we could read. */
  pending_with_kad: number;
  decided_issuers: number;
  examined: number;
}

export interface FinanceFinding {
  check_key: string;
  title: string;
  severity: 'info' | 'warning' | 'critical';
  entity_table: string | null;
  entity_id: string | null;
  detail: Record<string, unknown> | null;
  first_seen_at: string;
  last_seen_at: string;
}

export interface FinanceSettings {
  workspace_id: string;
  statements_enabled: boolean;
  statement_email_subject: string | null;
  statement_email_body: string | null;
  statement_template_cover_path: string | null;
  statement_template_footer_path: string | null;
  default_payment_terms_days: number;
  default_vat_rate: number;
  quote_prices_include_vat: boolean;
  /** Blanket sell uplift on catalog products this workspace resells. */
  default_markup_pct: number;
  digest_enabled: boolean;
  digest_frequency: 'daily' | 'weekly' | 'monthly';
  digest_day_of_week: number | null;
  digest_hour_utc: number;
  digest_recipients: string[];
  digest_last_sent_at: string | null;
  /** Automatic per-customer statement (Καρτέλα) schedule. Off by default. */
  auto_statement_enabled: boolean;
  auto_statement_frequency: 'every_n_days' | 'weekly' | 'monthly';
  auto_statement_interval_days: number | null;
  auto_statement_day_of_week: number | null;
  auto_statement_day_of_month: number;
  auto_statement_hour_utc: number;
  auto_statement_only_outstanding: boolean;
  auto_statement_min_balance: number;
  auto_statement_side: 'customer' | 'supplier' | 'both';
  auto_statement_last_run_at: string | null;
  /** Buyer risk-gate rules enforced at invoice issuance (ΑΑΔΕ status + credit limit + order rules). */
  risk_block_inactive_vat: boolean;
  risk_block_unvalidated_vat: boolean;
  risk_warn_over_credit_limit: boolean;
  risk_block_over_credit_limit: boolean;
  /**
   * Quote governance. Both are enforced by QuoteDetailAdminPage but had no writer anywhere,
   * so every workspace sat on the DB defaults ('warn' / true) with no way to change them.
   *
   */
  negative_margin_policy: 'warn' | 'block';
  sales_can_see_cost: boolean;
  /** Order rules: workspace defaults (overridable per-customer in CRM). */
  min_order_value: number | null;
  default_credit_limit: number | null;
  risk_block_min_order: boolean;
  risk_block_unpaid_invoice: boolean;
  /** Invoice design template selected for this workspace + per-role color overrides. */
  invoice_template_id: string;
  invoice_template_colors: Record<string, string>;
  /** Default footer notes prefilled onto every new invoice (editable per-invoice). */
  default_invoice_notes: string | null;
  /** Terms & Conditions stamped onto every new quote (quotes.terms), editable per quote. */
  default_quote_terms: string | null;
  /** Days a new quote stays valid; null = platform default. */
  quote_validity_days: number | null;
  quote_pay_providers: string[] | null;
  quote_pay_bank_transfer: boolean;
  /** Print a "Pay / view online" link + QR (→ /pay/{token}) on payable invoices. */
  invoice_show_pay_link: boolean;
  /** Print the customer's carry-forward (previous balance / credit) below the total. */
  invoice_show_previous_balance: boolean;
  /** How an approved trip card posts to the ledger: planned_payment (auto-reimburse) | none. */
  trip_expense_reimbursement_mode: 'planned_payment' | 'none';
  vat_filing_frequency: VatFilingFrequency;
  updated_at: string;
}

/**
 * Report rows carry the CURRENCY their money is in, and the reports group by it.
 *
 * They used to sum across currencies and return one number, which the formatter then labelled with
 * its default of euro. Nothing was wrong in a single-currency workspace and everything was wrong the
 * day it was not — silently, because a mislabelled sum is still a valid number. Grouping splits the
 * rows instead, so a total in no currency at all cannot be produced.
 */
export interface SalesPerDayRow { period: string; invoice_count: number; revenue_net: number; gross_margin: number; currency: string }
/** Daily cash movements (Oxygen "Εισπράξεις/Πληρωμές"): settled cash in vs out per day. */
export interface CashflowPerDayRow { period: string; receipts: number; payments: number; difference: number; payment_count: number; currency: string }
/** P&L per finance category (Oxygen "Αναφορά ανά Επ. Κατηγορία"). */
export interface PnlPerCategoryRow { category_id: string | null; category_name: string; income: number; customer_credits: number; expenses: number; supplier_credits: number; net: number; vat_income: number; vat_expense: number; currency: string }
/**
 * `reverse_charge_*` are the two legs of an intra-EU acquisition (myDATA 13.x/14.x): the VAT we
 * self-assess and the identical amount we reclaim in the same filing. They net to zero, and BOTH
 * are compulsory on the return — omitting them is not conservative, it is an incomplete filing.
 * `net` is carried on the output leg only, so it is stated once.
 */
export interface VatReportRow {
  section: 'output' | 'output_credit' | 'input' | 'input_credit'
    | 'reverse_charge_output' | 'reverse_charge_input' | 'unconverted';
  vat_rate: number | null; net: number | null; vat: number | null; doc_count: number;
}
export interface VatByCodeRow { side: 'income' | 'expense'; vat_category: number | null; vat_rate: number | null; classification_type: string; classification_category: string; net: number; vat: number; line_count: number }
export interface PartyLedgerRow {
  entry_date: string | null; doc_kind: string; doc_number: string | null;
  debit: number; credit: number; currency: string | null;
  /** The row's own record id — every ledger line IS a document that exists somewhere. */
  doc_id: string | null;
  /** What it settles/credits: a credit note's invoice, a supplier credit note's bill. */
  related_id: string | null;
  /** False when the entry is dated on or before the party's opening balance, which already includes it. */
  counted: boolean;
  /** Debts only: what is still open after explicit allocations, then oldest-first. */
  open_amount: number | null;
  note: string | null;
}
export type MyDataBucket = 'accepted' | 'offline_pending' | 'rejected' | 'failed' | 'not_transmitted';
export interface MyDataReconRow { doc_kind: 'invoice' | 'credit_note' | 'delivery_note'; doc_id: string; doc_number: string | null; issued_at: string | null; total: number | null; currency: string | null; fiscal_status: string | null; fiscal_mark: string | null; bucket: MyDataBucket }
export interface SalesPerCustomerRow { party_type: 'company'|'contact'; party_id: string; display_name: string; invoice_count: number; revenue_net: number; gross_margin: number; currency: string }
/** One Intrastat declaration line: commodity code x partner country x country of origin. */
export interface IntrastatRow {
  cn8: string;
  description: string | null;
  partner_country: string;
  country_of_origin: string | null;
  net_mass_kg: number | null;
  invoiced_value: number | null;
  currency: string | null;
  lines: number;
}

export interface MyfRow { direction: 'sales' | 'purchases'; counterparty_name: string; vat_number: string | null; doc_count: number; net: number; vat: number; gross: number; currency: string }
export interface SalesPerProductRow { product_id: string | null; product_name: string; sku: string | null; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface CustomerTopProductRow { product_id: string; description: string; sku: string | null; total_quantity: number; revenue_net: number; order_count: number; last_ordered: string | null; on_hand: number; currency: string }
export interface SalesPerCategoryRow { category_id: string | null; category_name: string; line_count: number; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface PurchasesPerProductRow { product_id: string | null; product_name: string; sku: string | null; total_quantity: number; total_cost: number; currency: string }
/** Sales opportunities in play, derived by `get_revenue_pipeline`. A quoted deal is counted once, through its quote. */
export interface RevenuePipeline {
  status: 'ok'; currency: string; period_from: string; period_to: string;
  open_count: number; open_value: number;
  open_quote_count: number; open_quote_value: number; open_quote_profit: number | null;
  open_deal_count: number; open_deal_value: number;
  draft_count: number; draft_value: number;
  won_count: number; won_value: number;
  lost_count: number; lost_value: number;
  win_rate_value_pct: number | null; decided_count: number;
  win_rate_status: 'ok' | 'not_enough_history';
  expected_value: number | null;
  other_currency_count: number;
}
export interface LostRevenueRow { source: 'quote' | 'deal'; record_id: string; label: string; customer_name: string | null; owner_name: string | null; reason: string | null; lost_on: string; value: number; currency: string }
export interface LostRevenueByReasonRow { reason: string; lost_count: number; value: number; currency: string }
export interface OpenTaskRow { quote_id: string; quote_label: string; kind: string; scheduled_for: string; days_until: number; body: string | null; owner_user_id: string | null }

export interface SalesPerFactoryRow { factory_name: string; line_count: number; total_quantity: number; revenue_net: number; gross_margin: number; currency: string }
export interface SpendPerSupplierRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; bill_count: number; billed_total: number; paid_total: number; outstanding: number; currency: string }
export interface CashOutPerCategoryRow {
  category_id: string | null;
  /** 'Uncategorised' when the payment named none — a row, never an omission. */
  category_name: string;
  /** Set for the built-ins, so the reader can tell the built-ins apart. */
  system_key: string | null;
  currency: string;
  payment_count: number;
  total_paid: number;
  is_owner_payment: boolean;
}
export interface OwnerPaymentRow {
  party_type: 'company' | 'contact' | null;
  party_id: string | null;
  display_name: string;
  category_name: string;
  system_key: string;
  currency: string;
  payment_count: number;
  total_paid: number;
}

export interface PaymentsPerCounterpartyOutRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; payment_count: number; total_paid: number; currency: string }
export interface PaymentsPerCounterpartyInRow { party_type: 'company'|'contact'; party_id: string | null; display_name: string; payment_count: number; total_received: number; currency: string }
export interface SalesPerDesignerRow { user_id: string; display_name: string; invoice_count: number; revenue_net: number; gross_margin: number; accepted_quote_count: number; currency: string }
export interface TopOutstandingRow {
  party_type: 'company'|'contact';
  party_id: string | null;
  display_name: string;
  open_invoice_count?: number;
  open_bill_count?: number;
  outstanding: number;
  oldest_due_at: string | null;
  max_days_overdue: number;
  /** The currency this party's open balance is denominated in. */
  currency: string;

}

// v2 method bundle — merged into financeService below so callers see one symbol.
const _financeServiceV2 = {
  // -------- Planned payments --------

  async listPlannedPayments(opts: {
    workspaceId: string;
    direction?: PlannedPaymentDirection;
    status?: PlannedPaymentStatus[];
    from?: string;
    to?: string;
  }): Promise<PlannedPayment[]> {
    let q = supabase.from('planned_payments').select('*')
      .eq('workspace_id', opts.workspaceId)
      .order('scheduled_for', { ascending: true });
    if (opts.direction) q = q.eq('direction', opts.direction);
    if (opts.status?.length) q = q.in('status', opts.status);
    if (opts.from) q = q.gte('scheduled_for', opts.from);
    if (opts.to) q = q.lte('scheduled_for', opts.to);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as PlannedPayment[];
  },

  async createPlannedPayment(input: {
    workspaceId: string;
    direction: PlannedPaymentDirection;
    title: string;
    amount: number;
    currency?: string;
    scheduledFor: string;
    category: PlannedPaymentCategory;
    counterpartyCompanyId?: string | null;
    counterpartyContactId?: string | null;
    supplierBillId?: string | null;
    invoiceId?: string | null;
    notes?: string;
    reminderAt?: string | null;
    obligationKind?: TaxObligationKind | null;
    obligationPeriodStart?: string | null;
    obligationPeriodEnd?: string | null;
    paymentCode?: string | null;
  }): Promise<PlannedPayment> {
    const { data, error } = await supabase.from('planned_payments').insert({
      workspace_id: input.workspaceId,
      direction: input.direction,
      title: input.title,
      amount: input.amount,
      currency: input.currency ?? 'EUR',
      scheduled_for: input.scheduledFor,
      category: input.category,
      counterparty_company_id: input.counterpartyCompanyId ?? null,
      counterparty_contact_id: input.counterpartyContactId ?? null,
      supplier_bill_id: input.supplierBillId ?? null,
      invoice_id: input.invoiceId ?? null,
      notes: input.notes ?? null,
      reminder_at: input.reminderAt ?? null,
      obligation_kind: input.obligationKind ?? null,
      obligation_period_start: input.obligationPeriodStart ?? null,
      obligation_period_end: input.obligationPeriodEnd ?? null,
      payment_code: input.paymentCode?.trim() || null,
    }).select().single();
    if (error) throw error;
    return data as PlannedPayment;
  },

  async updatePlannedPayment(id: string, patch: Partial<PlannedPayment>): Promise<void> {
    const allowed: Record<string, unknown> = {};
    for (const k of ['title','amount','scheduled_for','category','notes','status','reminder_at','counterparty_company_id','counterparty_contact_id','obligation_kind','obligation_period_start','obligation_period_end','payment_code'] as const) {
      if (patch[k] !== undefined) allowed[k] = patch[k];
    }
    // Moving the date asks a NEW question, so the old answer stops counting. Without this a plan
    // reminded about once is silent for every date it is ever moved to.
    if (patch.scheduled_for !== undefined || patch.reminder_at !== undefined) {
      allowed.reminder_sent_at = null;
    }
    const { error } = await supabase.from('planned_payments').update(allowed).eq('id', id);
    if (error) throw error;
  },

  /** Mark a planned_payment as paid by creating a real payment + flipping the flag. */
  /**
   * Record the money AND close the plan, in one server transaction. This was two client calls:
   * the payment committed, the stamp failed, the screen said Failed, and the operator pressed
   * the only button offered - paying the same supplier twice.
   *
   * Pass `existingPaymentId` when the money was already recorded through RecordPaymentDialog —
   * the call is then only the stamp. Omitting it records a SECOND payment.
   */
  /** A posted payroll run's payments to AADE and e-EFKA, for its paid status on the HR screen. */
  async listPayrollObligationPlans(runId: string): Promise<PlannedPayment[]> {
    const { data, error } = await supabase.from('planned_payments')
      .select('*').eq('payroll_run_id', runId).not('obligation_kind', 'is', null)
      .neq('status', 'cancelled').order('scheduled_for');
    if (error) throw error;
    return (data ?? []) as PlannedPayment[];
  },

  async settlePlannedPayment(
    planId: string,
    opts: { method?: PaymentMethod; bankAccountId?: string | null; paidOn?: string | null; existingPaymentId?: string | null } = {},
  ): Promise<{ payment_id: string | null; outcome: string }> {
    const { data, error } = await (supabase as any).rpc('settle_planned_payment', {
      p_plan_id: planId,
      p_method: opts.method ?? 'bank_transfer',
      p_bank_account_id: opts.bankAccountId ?? null,
      p_paid_on: opts.paidOn ?? null,
      p_existing_payment_id: opts.existingPaymentId ?? null,
    });
    if (error) throw error;
    return ((data ?? [])[0] ?? { payment_id: null, outcome: 'unknown' });
  },


  // -------- Parties --------

  /**
   * Business rollup: a person (CRM contact) can be attached to a company via
   * crm_company_contacts (is_primary marks the main one). When a contact is
   * chosen as the billing party on ANY document (invoice / receipt / receivable
   * / payable …), the document must be issued to that BUSINESS, not the person.
   * Returns the contact's primary company_id, or null when the contact is a
   * standalone individual. Prefers is_primary, then the oldest link.
   */
  async resolvePrimaryCompanyId(contactId: string): Promise<string | null> {
    if (!contactId) return null;
    const { data, error } = await supabase
      .from('crm_company_contacts')
      .select('company_id, is_primary, created_at')
      .eq('contact_id', contactId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return (data?.company_id as string | undefined) ?? null;
  },

  /**
   * THE billing party of a document, with the business rollup applied — call this, never
   * `resolvePrimaryCompanyId` directly, wherever a document's party is written.
   */
  async resolveBillingParty(party: {
    companyId?: string | null;
    contactId?: string | null;
  }): Promise<{ companyId: string | null; contactId: string | null }> {
    if (party.companyId) return { companyId: party.companyId, contactId: null };
    if (!party.contactId) return { companyId: null, contactId: null };
    const rolled = await financeService.resolvePrimaryCompanyId(party.contactId).catch(() => null);
    // A standalone individual has no company and stays a contact party. Not a gap.
    return rolled ? { companyId: rolled, contactId: null } : { companyId: null, contactId: party.contactId };
  },

  async listParties(opts: {
    workspaceId: string;
    role?: 'customer' | 'supplier' | 'both' | 'all';
    search?: string;
  }): Promise<PartyRow[]> {
    // Paged to the end: a fixed cap silently dropped every party past it from the list and its totals.
    const PAGE = 1000;
    const out: PartyRow[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = supabase.from('vw_finance_parties').select('*').eq('workspace_id', opts.workspaceId);
      if (opts.role === 'customer') q = q.eq('is_customer', true);
      if (opts.role === 'supplier') q = q.eq('is_supplier', true);
      if (opts.role === 'both') q = q.eq('is_customer', true).eq('is_supplier', true);
      if (opts.search) q = q.ilike('display_name', `%${opts.search}%`);
      const { data, error } = await q
        .order('receivable_outstanding', { ascending: false })
        .order('party_id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      out.push(...((data ?? []) as PartyRow[]));
      if ((data ?? []).length < PAGE) break;
    }
    return out;
  },

  /**
   * One party's documents for the Finance drill-down.
   *
   * Payments come through `listPayments` rather than a bare `select('*')` so each row carries what
   * it was APPLIED to (`settled`) and what is still on account (`unallocated`). Without that, a
   * deposit taken against an order showed up as an unexplained amount: it counts towards no
   * invoice, so every tile on the page reads €0 next to it.
   */
  async getPartyDetail(opts: { workspaceId: string; partyType: 'company'|'contact'; partyId: string }): Promise<{
    party: PartyRow | null;
    invoices: Invoice[];
    bills: SupplierBill[];
    payments: PaymentWithAllocation[];
  }> {
    const partyP = supabase.from('vw_finance_parties').select('*')
      .eq('workspace_id', opts.workspaceId)
      .eq('party_type', opts.partyType)
      .eq('party_id', opts.partyId)
      .maybeSingle();

    const invoicesP = opts.partyType === 'company'
      ? supabase.from('invoices').select('*').eq('customer_company_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false })
      : supabase.from('invoices').select('*').eq('customer_contact_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false });

    const billsP = opts.partyType === 'company'
      ? supabase.from('supplier_bills').select('*').eq('supplier_company_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false })
      : supabase.from('supplier_bills').select('*').eq('supplier_contact_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false });

    const paymentsP = financeService.listPayments({
      workspaceId: opts.workspaceId,
      counterpartyCompanyId: opts.partyType === 'company' ? opts.partyId : undefined,
      counterpartyContactId: opts.partyType === 'contact' ? opts.partyId : undefined,
    });

    const [party, invs, bills, payments] = await Promise.all([partyP, invoicesP, billsP, paymentsP]);
    if (party.error) throw party.error;
    if (invs.error) throw invs.error;
    if (bills.error) throw bills.error;
    return {
      party: (party.data ?? null) as PartyRow | null,
      invoices: (invs.data ?? []) as Invoice[],
      bills: (bills.data ?? []) as SupplierBill[],
      payments,
    };
  },

  // -------- Settings --------

  async getSettings(workspaceId: string): Promise<FinanceSettings> {
    const { data, error } = await supabase
      .from('finance_settings')
      .select('*')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as FinanceSettings;
    // Auto-create defaults on first access
    const { data: inserted, error: insErr } = await supabase
      .from('finance_settings')
      .insert({ workspace_id: workspaceId })
      .select()
      .single();
    if (insErr) throw insErr;
    return inserted as FinanceSettings;
  },

  async updateSettings(workspaceId: string, patch: Partial<FinanceSettings>): Promise<FinanceSettings> {
    const allowed: Record<string, unknown> = {};
    for (const k of [
      'statements_enabled','statement_email_subject','statement_email_body',
      'statement_template_cover_path','statement_template_footer_path',
      'default_payment_terms_days','default_vat_rate','quote_prices_include_vat','default_markup_pct',
      'digest_enabled','digest_frequency','digest_day_of_week','digest_hour_utc','digest_recipients',
      'auto_statement_enabled','auto_statement_frequency','auto_statement_interval_days',
      'auto_statement_day_of_week','auto_statement_day_of_month','auto_statement_hour_utc',
      'auto_statement_only_outstanding','auto_statement_min_balance','auto_statement_side',
      'risk_block_inactive_vat','risk_block_unvalidated_vat',
      'risk_warn_over_credit_limit','risk_block_over_credit_limit',
      'min_order_value','default_credit_limit','risk_block_min_order','risk_block_unpaid_invoice',
      'negative_margin_policy','sales_can_see_cost',
      'invoice_template_id','invoice_template_colors','default_invoice_notes',
      'default_quote_terms','quote_validity_days','quote_pay_providers','quote_pay_bank_transfer',
      'invoice_show_pay_link','invoice_show_previous_balance',
      'trip_expense_reimbursement_mode', 'vat_filing_frequency',
    ] as const) {
      if (patch[k] !== undefined) allowed[k] = patch[k];
    }
    const { data, error } = await supabase
      .from('finance_settings')
      .update(allowed)
      .eq('workspace_id', workspaceId)
      .select()
      .single();
    if (error) throw error;
    return data as FinanceSettings;
  },

  // -------- Reports --------

  async reportSalesPerDay(workspaceId: string, from: string, to: string): Promise<SalesPerDayRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_day', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerDayRow[];
  },
  /** Spend for one period against the one before it. Shares and movements are derived in SQL. */
  async expenseOverview(workspaceId: string, from: string, to: string): Promise<ExpenseOverview> {
    const { data, error } = await supabase.rpc('get_expense_overview' as never, {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    } as never);
    if (error) throw error;
    return data as unknown as ExpenseOverview;
  },

  /** Propose a category per supplier in the myAADE inlet. Writes NOTHING; apply commits. */
  async suggestExpenseCategories(workspaceId: string, limit = 60): Promise<ExpenseCategorySuggestions> {
    const { data, error } = await supabase.functions.invoke('finance-categorize-expenses', {
      body: { action: 'suggest', workspace_id: workspaceId, limit },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'Suggesting categories failed');
    return data as ExpenseCategorySuggestions;
  },

  /** Commit the reviewed decisions as durable supplier rules and re-file the inlet documents. */
  async applyExpenseCategoryRules(
    workspaceId: string,
    rules: Array<{
      issuer_key: string;
      scope_doc_type?: string | null;
      issuer_name?: string | null;
      category_key: string;
      decided_by?: 'ai' | 'manual' | 'fiscal_code' | 'kad';
      confidence?: number | null;
      rationale?: string | null;
    }>,
  ): Promise<{ rules_written: number; categories_created: number; docs_recategorised: number }> {
    const { data, error } = await supabase.functions.invoke('finance-categorize-expenses', {
      body: { action: 'apply', workspace_id: workspaceId, rules },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'Applying categories failed');
    return {
      rules_written: data?.rules_written ?? 0,
      categories_created: data?.categories_created ?? 0,
      docs_recategorised: data?.docs_recategorised ?? 0,
    };
  },

  /** This workspace's OWN open finance findings. The /admin view is cross-workspace. */
  async integrityFindings(workspaceId: string): Promise<FinanceFinding[]> {
    const { data, error } = await supabase.rpc('get_workspace_integrity_findings' as never, {
      p_workspace_id: workspaceId, p_domain: 'finance',
    } as never);
    if (error) throw error;
    return (data ?? []) as unknown as FinanceFinding[];
  },

  /** VAT analysis (ΦΠΑ): output by rate + input, each net of credit notes. */
  async getVatReport(workspaceId: string, from: string, to: string): Promise<VatReportRow[]> {
    const { data, error } = await supabase.rpc('finance_vat_report', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as VatReportRow[];
  },
  /** VAT analysis by myDATA classification CODE (complements VAT-by-rate). */
  async getVatByCode(workspaceId: string, from: string, to: string): Promise<VatByCodeRow[]> {
    const { data, error } = await supabase.rpc('finance_vat_by_code', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as VatByCodeRow[];
  },
  /** myDATA reconciliation: every issued legal doc bucketed by its AADE state. */
  async getMyDataReconciliation(workspaceId: string, from: string, to: string): Promise<MyDataReconRow[]> {
    const { data, error } = await supabase.rpc('finance_mydata_reconciliation', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as MyDataReconRow[];
  },
  /** customer/supplier running ledger (καρτέλα): chronological debit/credit entries. */
  async getPartyLedger(input: {
    workspaceId: string; side: 'customer' | 'supplier';
    companyId?: string | null; contactId?: string | null; from: string; to: string;
    includeOrders?: boolean;
  }): Promise<PartyLedgerRow[]> {
    const { data, error } = await supabase.rpc('finance_party_ledger', {
      p_workspace_id: input.workspaceId, p_side: input.side,
      p_company_id: input.companyId ?? null, p_contact_id: input.contactId ?? null,
      p_from: input.from, p_to: input.to, p_include_orders: input.includeOrders ?? false,
    });
    if (error) throw error;
    return (data ?? []) as PartyLedgerRow[];
  },
  /** carry-forward balance (Προηγούμενα Σύνολα): net debit-credit of all entries before `before`.
   *  `includeOrders` has to match the `getPartyLedger` call it is summed with — see there. */
  async getPartyOpeningBalance(input: {
    workspaceId: string; side: 'customer' | 'supplier';
    companyId?: string | null; contactId?: string | null; before: string;
    includeOrders?: boolean;
  }): Promise<number> {
    const { data, error } = await supabase.rpc('finance_party_opening_balance', {
      p_workspace_id: input.workspaceId, p_side: input.side,
      p_company_id: input.companyId ?? null, p_contact_id: input.contactId ?? null,
      p_before: input.before, p_include_orders: input.includeOrders ?? false,
    });
    if (error) throw error;
    return Number(data ?? 0);
  },
  /**
   * Intrastat — the monthly statistical return for goods crossing an intra-EU border.
   *
   * Flattened to one row per commodity code / partner / origin so it drops straight into the
   * generic report table and its CSV export. The RPC also returns how many in-scope lines had NO
   * commodity code or NO weight; those are surfaced as a warning rather than dropped, because a
   * return that is quietly short is worse than one that says what it is missing.
   */
  async reportIntrastat(
    workspaceId: string, from: string, to: string, direction: 'dispatch' | 'arrival',
  ): Promise<{ rows: IntrastatRow[]; unclassified: number; unclassifiedValue: number; unweighed: number }> {
    const { data, error } = await supabase.rpc('get_intrastat_lines', {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_direction: direction,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      rows: (r.rows ?? []) as IntrastatRow[],
      unclassified: Number(r.unclassified_lines ?? 0),
      // What the omission is WORTH. A line count reads as housekeeping; the value is the size of
      // the hole in a statutory declaration.
      unclassifiedValue: Number(r.unclassified_value ?? 0),
      unweighed: Number(r.unweighed_lines ?? 0),
    };
  },

  async reportMyf(workspaceId: string, from: string, to: string): Promise<MyfRow[]> {
    const { data, error } = await supabase.rpc('report_myf', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as MyfRow[];
  },
  /** Daily cash movements (Oxygen report_payexp.php): receipts vs payments vs difference per day. */
  async reportCashflowPerDay(workspaceId: string, from: string, to: string): Promise<CashflowPerDayRow[]> {
    const { data, error } = await supabase.rpc('report_cashflow_per_day', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as CashflowPerDayRow[];
  },
  /** P&L per finance category (Oxygen report_ba.php): income/credits/expenses/VAT grouped by category. */
  async reportPnlPerCategory(workspaceId: string, from: string, to: string): Promise<PnlPerCategoryRow[]> {
    const { data, error } = await supabase.rpc('report_pnl_per_category', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PnlPerCategoryRow[];
  },
  async reportSalesPerCustomer(workspaceId: string, from: string, to: string): Promise<SalesPerCustomerRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_customer', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerCustomerRow[];
  },
  async reportSalesPerProduct(workspaceId: string, from: string, to: string): Promise<SalesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerProductRow[];
  },
  async reportSalesPerCategory(workspaceId: string, from: string, to: string): Promise<SalesPerCategoryRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_category', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerCategoryRow[];
  },
  async reportPurchasesPerProduct(workspaceId: string, from: string, to: string): Promise<PurchasesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_purchases_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PurchasesPerProductRow[];
  },
  async reportReceiptsPerProduct(workspaceId: string, from: string, to: string): Promise<PurchasesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_receipts_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PurchasesPerProductRow[];
  },
  async getRevenuePipeline(workspaceId: string, from: string, to: string): Promise<RevenuePipeline> {
    const { data, error } = await supabase.rpc('get_revenue_pipeline', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return data as unknown as RevenuePipeline;
  },
  async reportLostRevenue(workspaceId: string, from: string, to: string): Promise<LostRevenueRow[]> {
    const { data, error } = await supabase.rpc('get_lost_revenue', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as LostRevenueRow[];
  },
  async reportLostRevenueByReason(workspaceId: string, from: string, to: string): Promise<LostRevenueByReasonRow[]> {
    const { data, error } = await supabase.rpc('get_lost_revenue_by_reason', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as LostRevenueByReasonRow[];
  },
  async reportOpenTasks(workspaceId: string): Promise<OpenTaskRow[]> {
    const { data, error } = await supabase.rpc('report_open_tasks', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as OpenTaskRow[];
  },
  async reportSalesPerFactory(workspaceId: string, from: string, to: string): Promise<SalesPerFactoryRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_factory', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SalesPerFactoryRow[];
  },
  async reportSpendPerSupplier(workspaceId: string, from: string, to: string): Promise<SpendPerSupplierRow[]> {
    const { data, error } = await supabase.rpc('report_spend_per_supplier', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SpendPerSupplierRow[];
  },
  async reportPaymentsOutPerCounterparty(workspaceId: string, from: string, to: string): Promise<PaymentsPerCounterpartyOutRow[]> {
    const { data, error } = await supabase.rpc('report_payments_out_per_counterparty', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as PaymentsPerCounterpartyOutRow[];
  },

  async reportOwnerPayments(workspaceId: string, from: string, to: string): Promise<OwnerPaymentRow[]> {
    const { data, error } = await (supabase as any).rpc('report_owner_payments', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as OwnerPaymentRow[];
  },

  async reportCashOutPerCategory(workspaceId: string, from: string, to: string): Promise<CashOutPerCategoryRow[]> {
    const { data, error } = await (supabase as any).rpc('report_cash_out_per_category', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as CashOutPerCategoryRow[];
  },
  async reportPaymentsInPerCounterparty(workspaceId: string, from: string, to: string): Promise<PaymentsPerCounterpartyInRow[]> {
    const { data, error } = await supabase.rpc('report_payments_in_per_counterparty', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as PaymentsPerCounterpartyInRow[];
  },
  async reportSalesPerDesigner(workspaceId: string, from: string, to: string): Promise<SalesPerDesignerRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_designer', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SalesPerDesignerRow[];
  },
  /** A customer's most-bought catalog products ("items to push"). Membership-gated RPC. */
  async reportCustomerTopProducts(input: {
    workspaceId: string; companyId?: string | null; contactId?: string | null; limit?: number;
  }): Promise<CustomerTopProductRow[]> {
    const { data, error } = await supabase.rpc('report_customer_top_products', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? null,
      p_contact_id: input.contactId ?? null,
      p_limit: input.limit ?? 8,
    });
    if (error) throw error;
    return (data ?? []) as CustomerTopProductRow[];
  },
  async reportTopCustomerOutstanding(workspaceId: string): Promise<TopOutstandingRow[]> {
    const { data, error } = await supabase.rpc('report_top_customer_outstanding', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as TopOutstandingRow[];
  },
  async reportTopSupplierOutstanding(workspaceId: string): Promise<TopOutstandingRow[]> {
    const { data, error } = await supabase.rpc('report_top_supplier_outstanding', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as TopOutstandingRow[];
  },

  // -------- Send statement --------

  async sendStatement(input: {
    partyType: 'company'|'contact';
    partyId: string;
    email?: string;
    dryRun?: boolean;
    side?: 'customer' | 'supplier';
    from?: string;
    to?: string;
    lang?: 'el' | 'en';
  }): Promise<{ ok: boolean; email_sent_to: string | null; pdf_url: string | null; lines: number; total_outstanding: number; error?: string }> {
    const { data, error } = await supabase.functions.invoke('finance-send-statement', {
      body: {
        party_type: input.partyType,
        party_id: input.partyId,
        email: input.email,
        dry_run: input.dryRun,
        side: input.side,
        from: input.from,
        to: input.to,
        lang: input.lang,
      },
    });
    if (error) {
      // supabase-js wraps any non-2xx as a FunctionsHttpError whose message is the
      // generic "Edge Function returned a non-2xx status code" — the real reason
      // (e.g. "Statement sending is disabled in finance settings.") lives in the
      // response body. Surface it as a typed error so UI can open the Connect-email
      // gate on `workspace_sender_required` and show a truthful toast otherwise.
      const { code, message } = await unwrapEmailSendError(error);
      throw new EmailSendError(message, (code as any) ?? 'unknown');
    }
    return data as any;
  },

  /**
   * Mint (or reuse) a public account-statement share link for a party. The recipient
   * opens it and unlocks the statement with their VAT + email. Admin/finance/sales auth.
   */
  async mintStatementShareLink(input: {
    partyType: 'company' | 'contact'; partyId: string; side?: 'customer' | 'supplier';
    /** Revoke the current link and issue a fresh one (kills the old URL). */
    rotate?: boolean;
  }): Promise<{ ok: boolean; url: string; token: string; rotated?: boolean }> {
    const { data, error } = await supabase.functions.invoke('finance-send-statement', {
      body: { mode: input.rotate ? 'share_rotate' : 'share_mint', party_type: input.partyType, party_id: input.partyId, side: input.side },
    });
    if (error) throw await edgeError(error);
    if ((data as any)?.error) throw new Error((data as any).error);
    return data as any;
  },

  /**
   * Public: resolve a statement share token with the recipient's VAT + email. No auth —
   * called from the /statement/:token page. Returns the ledger + open invoices (each with
   * a /pay/{token} Stripe link) on match, or an error payload otherwise.
   */
  async viewStatementShare(input: { token: string; vat: string; email: string }): Promise<{
    ok: boolean; error?: string;
    party_name?: string; business_name?: string | null; side?: 'customer' | 'supplier';
    currency?: string; lang?: 'el' | 'en'; from?: string; to?: string;
    opening?: number; closing?: number;
    closing_label?: string; owes?: boolean; outstanding?: number;
    title?: string;
    issuer?: { name: string | null; address: string | null; city: string | null; vat: string | null; tax_office: string | null; phone: string | null; email: string | null };
    recipient?: { name: string | null; address: string | null; city: string | null; vat: string | null; tax_office: string | null; email: string | null };
    bank_transfer?: { label: string; lines: string[] } | null;
    rows?: Array<{ date: string | null; kind: string; doc: string | null; debit: number; credit: number; balance: number }>;
    invoices?: Array<{ internal_number: string | null; amount_due: number; currency: string; pay_url: string | null }>;
    pdf_url?: string | null;
    payment_link_url?: string | null;
    logo_url?: string | null;
    background_url?: string | null;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-send-statement', {
      body: { mode: 'share_view', token: input.token, vat: input.vat, email: input.email },
    });
    // A 401 (no match) comes back as a FunctionsHttpError; surface the body's message.
    if (error) {
      const e = await edgeError(error).catch(() => null);
      return { ok: false, error: (e as any)?.message ?? 'The VAT number or email does not match our records.' };
    }
    return data as any;
  },

  // -------- Stripe pay link / checkout --------

  /**
   * Customer-self path: an authenticated user (the invoice's customer) creates a
   * Stripe Checkout session for an invoice they're allowed to read via RLS.
   * Returns the hosted Stripe URL — caller redirects to it.
   */
  async payInvoiceAsCustomer(invoiceId: string, opts: { successUrl: string; cancelUrl: string }): Promise<{
    ok: boolean;
    checkout_url?: string;
    error?: string;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: {
        invoice_id: invoiceId,
        link_only: false,
        success_url: opts.successUrl,
        cancel_url: opts.cancelUrl,
      },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },

  /**
   * Public-side: redeem a pay_token → Stripe Checkout URL. Called from the /pay/:token page.
   * No auth required.
   */
  /** Admin "Send digest now" — emails the digest immediately to the configured recipients
   *  (or the override list). Used by the Settings tab's "Send test" button. */
  async sendDigestNow(opts: { workspaceId?: string; recipientsOverride?: string[] } = {}): Promise<{
    ok: boolean;
    recipients_attempted: number;
    recipients_delivered: number;
    errors: string[];
  }> {
    const { data, error } = await supabase.functions.invoke('finance-digest-aggregate', {
      body: { mode: 'now', workspace_id: opts.workspaceId, recipients_override: opts.recipientsOverride },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },

  async resolvePayToken(
    payToken: string,
    opts: {
      successUrl?: string; cancelUrl?: string;
      /** Fetch the document + payable options only — creates no checkout session. */
      infoOnly?: boolean;
      /** Requested amount (deposit / part payment). Re-validated + clamped server-side. */
      amount?: number;
      /** Which provider to charge with. Defaults server-side to 'stripe'. */
      provider?: string;
      /** 'card' (hosted redirect) or 'bank_reference' (Viva RF code). Defaults to 'card'. */
      method?: 'card' | 'bank_reference';
    } = {},
  ): Promise<{
    ok: boolean;
    info?: boolean;
    checkout_url?: string;
    /** Providers the seller can actually charge with (info_only responses). */
    providers?: Array<{ slug: string; label: string; methods: Array<'card' | 'bank_reference'> }>;
    provider?: string;
    /** 'redirect' → follow checkout_url; 'bank_reference' → show rf_code. */
    payment_kind?: 'redirect' | 'bank_reference';
    rf_code?: string;
    order_code?: string;
    code?: string;
    invoice_id?: string;
    internal_number?: string;
    amount?: number;
    amount_due?: number;
    total?: number;
    partial?: boolean;
    status?: string;
    is_pre_invoice?: boolean;
    deposit_pct?: number | null;
    deposit_amount?: number | null;
    min_amount?: number;
    max_amount?: number;
    currency?: string;
    customer_display?: string;
    already_paid?: boolean;
    closed?: boolean;
    fiscal?: PublicFiscalRecord | null;
    bank_transfer?: PublicBankTransfer | null;
    created_at?: string | null;
    subtotal_net?: number | null;
    vat_amount?: number | null;
    other_totals?: PublicPayOtherTotals;
    lines?: PublicPayLine[];
    proofs?: PublicPaymentProof[];
    error?: string;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: {
        pay_token: payToken,
        success_url: opts.successUrl,
        cancel_url: opts.cancelUrl,
        ...(opts.infoOnly ? { info_only: true } : {}),
        ...(opts.amount != null ? { amount: opts.amount } : {}),
        ...(opts.provider ? { provider: opts.provider } : {}),
        ...(opts.method ? { method: opts.method } : {}),
      },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },

  async uploadPaymentProof(payToken: string, file: File, note?: string): Promise<PublicPaymentProof> {
    const fileBase64 = await fileToBase64(file);
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { pay_token: payToken, upload_proof: { file_base64: fileBase64, file_name: file.name, note: note || undefined } },
    });
    if (error) throw await edgeError(error);
    if (!data?.proof) throw new Error(data?.error ?? 'The receipt could not be uploaded.');
    return data.proof as PublicPaymentProof;
  },

  async listInvoicePaymentProofs(invoiceId: string): Promise<InvoicePaymentProof[]> {
    const { data, error } = await supabase.rpc('get_invoice_payment_proofs', { p_invoice_id: invoiceId });
    if (error) throw error;
    return (data ?? []) as unknown as InvoicePaymentProof[];
  },

  async pollPaymentProofs(payToken: string): Promise<PublicPaymentProof[]> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', { body: { pay_token: payToken, proofs_only: true } });
    if (error) throw await edgeError(error);
    return (data?.proofs ?? []) as PublicPaymentProof[];
  },

  /** Book the transfer a receipt shows. Issues a fully paid draft first; replay-safe per receipt. */
  async confirmPaymentProof(proofId: string, input: { amount: number; paidOn: string; bankAccountId: string | null }): Promise<{
    payment_id: string | null; duplicate: boolean; issued: { display_number: string | null } | null; issue_error: string | null;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { confirm_proof: { proof_id: proofId, amount: input.amount, paid_on: input.paidOn, bank_account_id: input.bankAccountId } },
    });
    if (error) throw await edgeError(error);
    if (!data?.ok) throw new Error(data?.error ?? 'The payment could not be recorded.');
    return data;
  },

  async recheckPaymentProof(proofId: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', { body: { recheck_proof: { proof_id: proofId } } });
    if (error) throw await edgeError(error);
    if (!data?.ok) throw new Error(data?.error ?? 'The receipt could not be checked.');
  },

  async paymentProofUrl(proof: Pick<InvoicePaymentProof, 'storage_bucket' | 'storage_object_path'>): Promise<string> {
    const { data, error } = await supabase.storage.from(proof.storage_bucket).createSignedUrl(proof.storage_object_path, 60 * 10);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? 'The receipt could not be opened.');
    return data.signedUrl;
  },

  /** The reviewer and time are stamped by the table trigger, never sent from here. */
  async setPaymentProofStatus(proofId: string, status: InvoicePaymentProof['status']): Promise<void> {
    const { data, error } = await supabase.from('invoice_payment_proofs')
      .update({ status }).eq('id', proofId).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Only a workspace owner or admin can review payment receipts.');
  },

  async payTokenPdf(payToken: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { pay_token: payToken, pdf: true },
    });
    if (error) throw await edgeError(error);
    if (!data?.pdf_url) throw new Error(data?.error ?? 'The PDF could not be produced right now.');
    return data.pdf_url as string;
  },

  /**
   * Resolve a provider order code back to the invoice's pay link.
   *
   * Viva takes the customer's return URL from the payment SOURCE configured in the
   * merchant's dashboard (it cannot be set per call) and sends them back with
   * `?t={transactionId}&s={orderCode}`. This maps that orderCode to the pay page.
   *
   * `orderCode` is int64 and overflows JS Number — it must stay a STRING the whole way.
   */
  async resolveProviderOrder(
    orderCode: string,
    provider = 'viva',
  ): Promise<{ ok: boolean; pay_token?: string; pay_link?: string; intent_status?: string; invoice_status?: string; error?: string }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { order_code: String(orderCode), provider },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },
};

// Single merged service surface. TS infers the union of both literals' types,
// so callers get v1 + v2 methods on one symbol.
export const financeService: typeof _financeServiceCore & typeof _financeServiceV2 =
  Object.assign(_financeServiceCore, _financeServiceV2);

// Formatters (shared)

// Canonical money formatter lives in `@/utils/decimal` (money is printed well outside finance).
// Re-exported here because most of the app imports it from this service.
export { formatMoney } from '@/utils/decimal';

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

// myDATA VAT categories + money/VAT math (canonical — single source of truth)
// The cat↔percent table lives in the import-free `@/modules/finance/vatVocabulary` so it can
// be byte-mirrored to Deno (`npm run vocab:mirror`) — the edge needs the same lookup when it
// builds a line server-side. Re-exported here so every existing importer keeps its path.
export {
  VAT_CATEGORIES,
  vatPctForCat,
  vatCatRequiresExemption,
  type VatCategory,
} from '@/modules/finance/vatVocabulary';

// round2 / extractNet now live in the pure, hermetically-tested @/modules/finance/lib/vatMath
// module (guarded by tests/unit/vatMath.test.ts). Re-exported here so the components that
// import them from this service keep working unchanged.
export { round2, extractNet, vatCategory };

export interface PublicBankTransfer {
  beneficiary: string | null;
  accounts: Array<{ bank_name: string | null; iban: string; bic: string | null }>;
  revtag?: string | null;
}

export interface PublicPayLine {
  description: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  /** Discount AMOUNT on the line, as stored on invoice_items.discounted_price. */
  discount: number | null;
}

export interface PublicPayOtherTotals {
  withheld: number;
  fees: number;
  stamp_duty: number;
  other_taxes: number;
  deductions: number;
}

/** What the customer sees of a receipt: a state, never the checks. */
export interface PublicPaymentProof {
  id: string;
  created_at: string;
  file_name: string | null;
  state: 'checking' | 'checked' | 'received' | 'confirmed' | 'rejected';
}

export type PaymentProofCheckKey = 'amount' | 'currency' | 'beneficiary_iban' | 'beneficiary_name' | 'reference' | 'date' | 'status' | 'tamper';

export interface PaymentProofExtraction {
  is_bank_transfer_receipt: boolean;
  transfer_status: string;
  amount: number | null;
  currency: string | null;
  transfer_date: string | null;
  beneficiary_name: string | null;
  beneficiary_iban: string | null;
  payer_name: string | null;
  payer_iban: string | null;
  reference: string | null;
  bank_name: string | null;
  transaction_id: string | null;
  legibility: string;
  tamper_signals: string[];
}

export interface InvoicePaymentProof {
  id: string;
  invoice_id: string;
  created_at: string;
  file_name: string | null;
  storage_bucket: string;
  storage_object_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  note: string | null;
  status: 'submitted' | 'accepted' | 'rejected';
  reviewed_at: string | null;
  ai_status: 'pending' | 'checked' | 'failed' | 'skipped';
  ai_verdict: 'matches' | 'review' | 'not_a_receipt' | 'unreadable' | null;
  ai_extracted: PaymentProofExtraction | null;
  ai_checks: {
    checks: Array<{ key: PaymentProofCheckKey; result: 'ok' | 'warn' | 'fail' | 'missing'; detail: string }>;
    amount_kind: 'full' | 'deposit' | 'partial' | 'over' | null;
    bank_account_id: string | null;
  } | null;
  ai_error: string | null;
  /** Set once the order completed: the file is deleted, the record stays. */
  file_deleted_at: string | null;
  /** Derived: the payment booked from this receipt, if any. */
  payment_id: string | null;
  /** Derived: a bank-feed line settled money on this document. */
  bank_confirmed: boolean;
}

export interface PublicFiscalRecord {
  number: string | null;
  mark: string;
  uid: string | null;
  authentication_code: string | null;
  issued_at: string | null;
  provider_url: string | null;
  aade_url: string | null;
  provider_name: string | null;
  provider_website: string | null;
}
