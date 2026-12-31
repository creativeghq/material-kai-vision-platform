import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';

export type PaymentDirection = 'in' | 'out';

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
