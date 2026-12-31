/** One plan row → its resolved money, its quote line, its purchase line. Pure: the engine writes what these return. */
import { computeLinePricing, evaluateFormula, round2 } from './formula.ts';

export interface ItemRow {
  id: string;
  parent_id: string | null;
  sub_blueprint_id?: string | null;
  sort_order: number;
  kind: string;
  label: string;
  notes: string | null;
  unit: string | null;
  quantity_formula: string | null;
  default_quantity?: number;
  quantity?: number;
  line_kind: string;
  service_id: string | null;
  product_id: string | null;
  material_cost: number | null;
  labor_rate: number | null;
  margin_pct: number | null;
  unit_price?: number;
  line_total?: number;
  option_group: string | null;
  tier: string | null;
  is_selected?: boolean;
  /** blueprint_items only — whether a non-option line imports selected. See loadBlueprintTree. */
  default_selected?: boolean;
  /**
   * The blueprint_item this row was expanded from. loadBlueprintTree re-ids every row, so a
   * caller holding blueprint_item ids (a stored configuration) needs this to find its lines
   * again. In-memory only — never written to project_plan_items.
   */
  source_item_id?: string;
  is_allowance: boolean;
  allowance_amount: number | null;
  /** Quantity-only hardware line: counted here, priced when the plan becomes a quote. */
  is_schedule?: boolean;
  /** Stable slug on an option_group member; publishes `opt_<key>` for conditional lines. */
  option_key?: string | null;
  /** Formula for the quantity the composition IMPLIES. Seeds and flags; never drives. */
  suggests_quantity?: string | null;
  source: string;
}

/** Nobody has put a number on it. A stored 0 is a price; an allowance is its own amount. */
export function isUnpriced(it: ItemRow): boolean {
  if (it.is_allowance) return it.allowance_amount == null;
  return it.material_cost == null && it.labor_rate == null && !(Number(it.unit_price ?? 0) > 0);
}

/** A counted blueprint line priced 0: fronts and boards a per-metre cabinet rate already pays for. */
export function isIncludedInRate(it: ItemRow): boolean {
  return !!it.is_schedule && it.source !== 'composition' && it.material_cost != null
    && Number(it.material_cost) === 0 && !(Number(it.labor_rate ?? 0) > 0);
}

// Recompute quantity (from formula) + pricing for one item against the dimensions + rate map.
// A `is_schedule` row reports HOW MANY and adds nothing to the plan total — it is priced at quote
// conversion. Its rate rides along in unit_price when one exists; when none does it stays 0 AND the
// row keeps material_cost NULL, so "not priced yet" never reads as "costs nothing".
export function resolveItem(it: ItemRow, dims: Record<string, number>, rates: Record<string, number>) {
  if (it.kind === 'section') return { quantity: 0, unit_price: 0, line_total: 0 };
  let qty: number;
  if (it.quantity_formula && String(it.quantity_formula).trim() !== '') {
    const r = evaluateFormula(it.quantity_formula, dims);
    qty = r.ok ? r.value : Number(it.quantity ?? it.default_quantity ?? 1);
  } else {
    qty = Number(it.quantity ?? it.default_quantity ?? 1);
  }
  qty = round2(qty);
  const { unit_price, line_total } = computeLinePricing({
    is_allowance: it.is_allowance,
    allowance_amount: it.allowance_amount,
    material_cost: it.material_cost,
    labor_rate: it.labor_rate,
    resolved_material: it.product_id ? rates[it.product_id] ?? null : null,
    resolved_labor: it.service_id ? rates[it.service_id] ?? null : null,
    margin_pct: it.margin_pct,
    quantity: qty,
    is_selected: it.is_selected,
  });
  if (it.is_schedule) return { quantity: qty, unit_price, line_total: 0 };
  return { quantity: qty, unit_price, line_total };
}

/**
 * Plan lines → quote items, at their real quantity and rate. A line whose quantity × rate does not
 * give its total to the cent collapses to one unit-less row at that total. A line
 * with no price goes over as `call_for_price`, which blocks acceptance, never as a €0.00 offer.
 * A line whose quantity is 0 is not part of this job and `quote_items` refuses it. A counted line
 * stated at 0 is already inside another line's rate: it stays in the workshop's schedule only.
 */
export function buildQuoteItems(quoteId: string, items: ItemRow[]) {
  const sectionLabel: Record<string, string> = {};
  for (const it of items) if (it.kind === 'section') sectionLabel[it.id] = it.label;
  return items
    .filter((it) => it.kind !== 'section' && it.is_selected !== false && !isIncludedInRate(it) && (it.is_allowance || Number(it.quantity ?? 1) > 0))
    .map((it) => {
      const qty = Number(it.quantity ?? 1);
      const count = `${qty}${it.unit ? ` ${it.unit}` : ''}`;
      const unpriced = isUnpriced(it);
      const rate = Number(it.unit_price ?? 0);
      const exact = !it.is_allowance && rate > 0 && round2(qty * rate) === round2(Number(it.line_total ?? 0));
      const perUnit = !!it.is_schedule || exact || (unpriced && !it.is_allowance);
      return {
        quote_id: quoteId,
        product_id: null,
        custom_product_name: it.label,
        custom_unit: perUnit ? it.unit ?? null : null,
        quantity: perUnit ? qty : 1,
        unit_price: unpriced ? null : Number((perUnit ? it.unit_price : it.line_total) ?? 0),
        pricing_status: unpriced ? 'call_for_price' : 'priced',
        room: it.parent_id ? sectionLabel[it.parent_id] ?? null : null,
        dimensions: it.is_allowance ? 'Allowance' : unpriced ? count : perUnit ? null : `${count} × ${rate.toFixed(2)}`,
        notes: it.notes ?? null,
        added_from: 'manual',
      };
    });
}

/** What has to be bought for a plan: never a zero count, our own labour, or what the client supplies. */
export function isPurchaseLine(it: ItemRow): boolean {
  if (it.kind === 'section' || it.is_selected === false) return false;
  if (!it.is_allowance && !(Number(it.quantity ?? 1) > 0)) return false;
  if (it.source === 'composition' && (it.line_kind === 'labor' || (it.is_schedule && it.material_cost != null))) return false;
  return !!it.is_schedule || it.is_allowance || it.line_kind === 'materials' || it.line_kind === 'both'
    || it.material_cost != null || it.product_id != null;
}
