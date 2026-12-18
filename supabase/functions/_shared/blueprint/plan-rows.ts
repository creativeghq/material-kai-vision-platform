/** A derived composition → the plan rows that MATERIALIZE it. */

import type { DerivedComposition } from './composition.ts';

/** The subset of a project_plan_item this module writes. Structurally a plan ItemRow. */
export interface CompositionPlanRow {
  id: string;
  parent_id: string | null;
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
  margin_pct: number;
  option_group: string | null;
  tier: string | null;
  is_selected?: boolean;
  is_allowance: boolean;
  allowance_amount: number | null;
  is_schedule?: boolean;
  option_key?: string | null;
  suggests_quantity?: string | null;
  source: string;
}

const uuid = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `row-${Math.floor(performance.now() * 1000)}`);

/**
 * One section per enabled zone, its priced lines beneath it, plus a scope row for every appliance
 * that produced no price line: the customer's own, and one we supply that nobody has priced.
 *
 * `makeId` exists so a test can be deterministic; the engine passes nothing and gets UUIDs.
 */
export function compositionRows(
  derived: DerivedComposition,
  startOrder: number,
  makeId: () => string = uuid,
): CompositionPlanRow[] {
  const rows: CompositionPlanRow[] = [];
  let order = startOrder;

  for (const zone of derived.zones) {
    const zoneLines = derived.lines.filter((l) => l.zone_key === zone.key);
    const linedKeys = new Set(zoneLines.map((l) => l.key));
    const scopeOnly = derived.appliances.filter((a) => a.zone_key === zone.key && (a.supply === 'existing' || !linedKeys.has(a.key)));
    // A zone that priced nothing AND has nothing to say is genuinely absent from the plan.
    if (!zone.enabled || (zoneLines.length === 0 && scopeOnly.length === 0)) continue;

    const sectionId = makeId();
    rows.push({
      id: sectionId, parent_id: null, sort_order: order++, kind: 'section', label: zone.label,
      notes: null, unit: null, quantity_formula: null, line_kind: 'materials',
      service_id: null, product_id: null, material_cost: null, labor_rate: null, margin_pct: 0,
      option_group: null, tier: null, is_selected: true, is_allowance: false, allowance_amount: null,
      is_schedule: false, option_key: null, suggests_quantity: null,
      source: 'composition',
    });

    let childOrder = 0;
    for (const line of zoneLines) {
      rows.push({
        id: makeId(), parent_id: sectionId, sort_order: childOrder++, kind: 'task',
        label: line.label, notes: null, unit: line.unit, quantity_formula: null,
        default_quantity: line.quantity, quantity: line.quantity,
        line_kind: line.line_kind, service_id: null, product_id: null,
        material_cost: line.unit_price > 0 ? line.unit_price : null, labor_rate: null, margin_pct: 0,
        option_group: null, tier: null, is_selected: true, is_allowance: false, allowance_amount: null,
        is_schedule: false, option_key: null, suggests_quantity: null,
        source: 'composition',
      });
    }

    for (const a of scopeOnly) {
      rows.push({
        id: makeId(), parent_id: sectionId, sort_order: childOrder++, kind: 'task',
        label: `${a.label}${a.placement_label ? ` — ${a.placement_label.toLowerCase()}` : ''} (supplied by ${a.supply === 'existing' ? 'the client' : 'us'})`,
        notes: null, unit: 'pcs', quantity_formula: null,
        default_quantity: a.qty, quantity: a.qty,
        line_kind: 'materials', service_id: null, product_id: null,
        // 0 = somebody else buys it. null = ours and not priced yet, which the quote asks for.
        material_cost: a.supply === 'existing' ? 0 : null, labor_rate: null, margin_pct: 0,
        option_group: null, tier: null, is_selected: true, is_allowance: false, allowance_amount: null,
        is_schedule: true, option_key: null, suggests_quantity: null,
        source: 'composition',
      });
    }
  }

  return rows;
}
