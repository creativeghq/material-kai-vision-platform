import type { PaymentWithAllocation } from './payment';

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

/** The cost half of an invoice line, as `get_invoice_item_costs` returns it. */
export interface InvoiceLineCost {
  unit_cost_snapshot: number | null;
  line_cost: number | null;
  line_margin: number | null;
}
