import type { TaxObligationKind } from '@/modules/finance/taxObligations';
import type { VatFilingFrequency } from '@/modules/finance/vatReturn';

/**
 * The rungs of the markup ladder, in the order `_pricing_markup_ladder` tries them:
 * product → brand → supplier → category → the workspace default.
 */
export type PricingRuleScope = 'category' | 'product' | 'brand' | 'supplier';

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
