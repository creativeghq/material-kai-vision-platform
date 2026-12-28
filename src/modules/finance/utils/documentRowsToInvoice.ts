import { unitFromMydataCode } from '@/lib/units';
import { lineDiscountAmount, round2, type LineDiscountMode } from '@/modules/finance/lib/vatMath';

/** What `scan-receipt` action `read_rows` returns. */
export interface ReadDocument {
  issuer_vat: string | null;
  buyer_name: string | null;
  buyer_vat: string | null;
  currency: string | null;
  total_net: number | null;
  prices_include_vat: boolean;
  rows: Array<{
    description: string; item_code: string | null; quantity: number | null;
    measurement_unit: number | null; unit_price: number | null;
    discount_percent: number | null; discount_amount: number | null;
    net_amount: number | null; vat_rate: number | null;
  }>;
}

export interface LoadedInvoiceLine {
  description: string; sku: string; quantity: string; unit_price: string; unit_cost: string;
  discount: string; discount_mode: LineDiscountMode;
  unit: string; measurement_unit_code: string; vat_category: string;
}

/** Mainland rates only: an island rate follows the delivery address and 0% needs a stated cause. */
const VAT_CATEGORY_BY_RATE: Record<number, string> = { 24: '1', 13: '2', 6: '3' };
const CENTS = 0.02;

/**
 * Printed rows → invoice lines. The row's printed total decides: when price and discount do not
 * reproduce it, the discount becomes the difference, so the loaded row never disagrees with paper.
 */
export function invoiceLinesFromDocument(doc: ReadDocument, opts: { pricesAreOurCost: boolean }): LoadedInvoiceLine[] {
  return doc.rows.map((r) => {
    const qty = r.quantity || 1;
    const net = r.net_amount;
    let price = r.unit_price;
    let mode: LineDiscountMode = r.discount_percent == null && r.discount_amount ? 'amount' : 'percent';
    let discount = (mode === 'amount' ? r.discount_amount : r.discount_percent) ?? 0;

    if (price == null && net != null) {
      const kept = mode === 'percent' ? 1 - discount / 100 : 1;
      price = kept > 0 ? (mode === 'percent' ? net / kept : net + discount) / qty : null;
    } else if (price != null && net != null) {
      const gross = qty * price;
      if (Math.abs(gross - lineDiscountAmount(qty, price, discount, mode) - net) > CENTS) {
        if (net > gross + CENTS) { price = net / qty; discount = 0; } else { mode = 'amount'; discount = round2(gross - net); }
      }
    }
    const known = price == null ? null : net ?? round2(qty * price - lineDiscountAmount(qty, price, discount, mode));
    const unit = unitFromMydataCode(r.measurement_unit);
    return {
      description: r.description,
      sku: r.item_code ?? '',
      quantity: String(qty),
      unit_price: price == null ? '' : String(Number(price.toFixed(4))),
      unit_cost: opts.pricesAreOurCost && !doc.prices_include_vat && known != null && known > 0 ? String(Number((known / qty).toFixed(4))) : '',
      discount: discount > 0 ? String(discount) : '',
      discount_mode: mode,
      unit: unit ?? '',
      measurement_unit_code: unit ? String(r.measurement_unit) : '',
      vat_category: r.vat_rate != null ? VAT_CATEGORY_BY_RATE[r.vat_rate] ?? '' : '',
    };
  });
}

/** Sum of the printed row totals, or null when any row prints none. */
export function rowsTotal(doc: ReadDocument): number | null {
  return doc.rows.every((r) => r.net_amount != null) ? round2(doc.rows.reduce((a, r) => a + (r.net_amount ?? 0), 0)) : null;
}
