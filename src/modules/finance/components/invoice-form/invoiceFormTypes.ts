import type { LineDiscountMode } from '@/modules/finance/lib/vatMath';

export interface Customer {
  type: 'contact' | 'company';
  id: string;
  label: string;
  /** Where this option came from — surfaced as a tag in the picker. */
  source?: 'business' | 'person';
  /** Secondary line (email / website / VAT) to disambiguate same-named parties. */
  sub?: string;
}

export interface LineItem {
  /** The stored `invoice_items.id` when editing an existing invoice. */
  id?: string;
  description: string;
  sku: string;
  quantity: string;
  unit_price: string;
  unit_cost: string;
  discount: string;                // a percentage or an amount off the whole line, per discount_mode
  discount_mode: LineDiscountMode;
  unit: string;                    // free-text unit label (e.g. "pcs", "m²")
  measurement_unit_code: string;   // myDATA measurement unit code
  /**
   * #374 Phase 5 — the whole variant, in the registry's vocabulary. `color` and `size` below
   * are PROJECTED from this via projectIdentity, never written independently: writing the two
   * columns directly and leaving the map empty is how a line printed 60x60 while its attributes
   * said nothing, so pricing and the warehouse both saw an unvarianted line.
   */
  selected_attributes: Record<string, string>;
  color: string;
  size: string;
  vat_category: string;            // myDATA VAT category code
  vat_exemption: string;           // myDATA VAT exemption category (1-31) when 0% VAT
  vat_auto?: { category: string; exemption: string; cause: string };
  vat_pinned?: boolean;
  income_classification_type: string;
  income_classification_category: string;
  // Per-line Novus taxes. Each of fees/stamp/other carries a myDATA category code
  // plus an amount: for a 'percent' category the amount is auto-computed (net × rate%);
  // for an 'amount' category the operator types it. Deductions are amount-only (no
  // myDATA category table).
  fees_category: string;
  stamp_duty_category: string;
  other_taxes_category: string;
  fees: string;
  stamp_duty: string;
  other_taxes: string;
  deductions: string;
  line_comments: string;
  /** myDATA invoiceDetailType — '1' clearance / '2' fee. Only offered on doc type 1.5. */
  invoice_detail_type: string;
  /**
   * myDATA recType 3 — "Other Taxes Line with VAT" (AADE Appendix §12). True when this line IS
   * a levy that carries VAT (an eco-fee charged on to the customer), rather than a goods line
   * with a tax hanging off it. Only 3 is offered: 2, 6 and 7 are separate features with their
   * own machinery, and 7 is valid only on 17.3–17.6.
   */
  is_other_taxes_line: boolean;
  product_id?: string | null;
  /** `products.item_type` for the picked product. Absent on a hand-typed line, which votes
   *  for NOTHING when the document type is proposed — "we do not know" is not "goods". */
  item_type?: string | null;
  /** The price the catalogue last resolved for this line. A variant change re-prices only while
   *  `unit_price` still equals it, so a price the operator typed is never overwritten. */
  auto_price?: string;
  /** The picked product's own myDATA income codes, wholesale and retail. */
  product_income?: { type: string | null; category: string | null; typeRetail: string | null; categoryRetail: string | null };
  expanded?: boolean;
  advancedOpen?: boolean;
}

export interface NewInvoiceDialogProps {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (invoiceId: string) => void;
  /** Pre-select the buyer (e.g. opened from a CRM party page). */
  initialCustomer?: Customer | null;
  /** Pre-seed the line items (e.g. a real-estate sales-commission line). Falls back to one empty line. */
  initialItems?: Partial<LineItem>[] | null;
  /** Pre-select the myDATA document type (e.g. '2.1' service invoice for a commission). Default '1.1'. */
  initialDocType?: string;
  /** Pre-fill the invoice notes. */
  initialNotes?: string;
  initialCustomFields?: Record<string, unknown>;
  initialCategoryId?: string;
  /** Edit this invoice instead of creating one. Allowed until it has a myDATA MARK. */
  editInvoiceId?: string | null;
}

/** A myDATA tax-category reference row (withholding / fees / other taxes / stamp duty). */
export type TaxRef = { code: string; description: string; rate: number | null; rate_kind: 'percent' | 'amount' | 'per_unit' };

/**
 * One row of the document-level tax declaration (myDATA `taxesTotals`).
 *
 * `amount` is only ever typed by hand for a category AADE publishes no rate for; a 'percent'
 * category derives it from the document net and a 'per_unit' one from the document's total
 * quantity, exactly as the per-line boxes do.
 */
export interface DocTaxRow {
  /** AADE taxType 1..5, as a string because that is what a Select gives back. */
  tax_type: string;
  /** Code within that bucket's table. Empty for deductions, which AADE gives no table. */
  tax_category: string;
  /**
   * How many pieces a 'per_unit' category applies to. STATED, never summed off the lines: a
   * document mixes units, so "total quantity" adds 2 m² of tile to 3 appliances and calls the
   * result pieces. Ignored by every other rate kind.
   */
  units: string;
  amount: string;
  /** myDATA `taxTypeLabel` — free text; where "Φόρος Ανακύκλωσης ΑΗΗΕ-5Γ01" goes. */
  label: string;
  reduces_payable: boolean;
}
