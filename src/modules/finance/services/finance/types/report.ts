import type { PnlAadeStatus, PnlBooksStatus } from '@/modules/finance/pnlStatus';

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

export interface PnlRow {
  workspace_id: string;
  period_month: string;
  invoice_count: number;
  revenue_net: number | null;
  cogs: number | null;
  gross_margin: number | null;
  gross_margin_pct: number | null;
}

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
