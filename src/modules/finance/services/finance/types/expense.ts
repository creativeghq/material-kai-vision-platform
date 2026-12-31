import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';
import type { PlannedPaymentCategory } from './planning';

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
