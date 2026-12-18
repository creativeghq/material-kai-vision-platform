// Client-side plan compute for the PUBLIC estimator (no DB). Mirrors the
// project-plan-engine's resolve logic using the shared blueprintFormula so an
// anonymous visitor gets the same live editing + pricing as the backend Plan tab.
// The authenticated app always reprices via the engine (authoritative); this is
// only for the unsaved public preview.

import { evaluateFormula, computeLinePricing, round2 } from './blueprintFormula';
import { deriveComposition, hasComposition, optionFlags } from './blueprintComposition';
import type { Composition, DerivedComposition, RateItemLike, ZoneDef } from './blueprintComposition';
import type { ProjectPlanItem } from '@/services/projectPlansService';

/** Within each option_group, keep exactly one member selected (prefer tier 'good'). */
export function applyOptionDefaults(items: ProjectPlanItem[]) {
  const groups: Record<string, ProjectPlanItem[]> = {};
  for (const it of items) if (it.option_group) (groups[it.option_group] ||= []).push(it);
  for (const members of Object.values(groups)) {
    const pick = members.find((m) => m.is_selected)
      ?? members.find((m) => m.tier === 'good')
      ?? [...members].sort((a, b) => a.sort_order - b.sort_order)[0];
    for (const m of members) m.is_selected = m.id === pick?.id;
  }
}

/** Recompute quantity (from formula) + unit_price + line_total for every task. */
export function repriceItems(items: ProjectPlanItem[], baseDims: Record<string, number>): ProjectPlanItem[] {
  const dims = withOptionFlags(items, baseDims);
  return items.map((it) => {
    if (it.kind === 'section') return { ...it, unit_price: 0, line_total: 0 };
    let qty: number;
    if (it.quantity_formula && String(it.quantity_formula).trim()) {
      const r = evaluateFormula(it.quantity_formula, dims);
      qty = r.ok ? r.value : Number(it.quantity ?? 1);
    } else qty = Number(it.quantity ?? 1);
    qty = round2(qty);
    const { unit_price, line_total } = computeLinePricing({
      is_allowance: it.is_allowance, allowance_amount: it.allowance_amount,
      material_cost: it.material_cost, labor_rate: it.labor_rate, margin_pct: it.margin_pct,
      quantity: qty, is_selected: it.is_selected,
    });
    if (it.is_schedule) return { ...it, quantity: qty, unit_price, line_total: 0 };
    return { ...it, quantity: qty, unit_price, line_total };
  });
}

export function releaseUnknownFormulas<T extends { quantity_formula?: string | null; option_key?: string | null }>(rows: T[], vars: Record<string, number>): T[] {
  const known: Record<string, number> = { ...vars };
  for (const r of rows) if (r.option_key) known[`opt_${r.option_key}`] ??= 0;
  return rows.map((r) => (r.quantity_formula && !evaluateFormula(r.quantity_formula, known).ok ? { ...r, quantity_formula: null } : r));
}

/** `opt_<key>` flags from the current selection, layered over the dims every formula reads. */
export function withOptionFlags(items: ProjectPlanItem[], dims: Record<string, number>): Record<string, number> {
  return { ...dims, ...optionFlags(items.filter((i) => i.kind === 'task')) };
}

/** A schedule line is a count, priced on the quote — it never adds to a total here. */
export function subtotalOf(items: ProjectPlanItem[]): number {
  return round2(items
    .filter((i) => i.kind === 'task' && i.is_selected && !i.is_schedule)
    .reduce((a, i) => a + Number(i.line_total || 0), 0));
}

/**
 * Zone configuration → derived variables + priced zone lines, for the anonymous configurator.
 *
 * The flat scope is still priced by repriceItems; this adds what the composition contributes and
 * tells the caller which option_groups the zones have ABSORBED — those must disappear from the
 * flat scope, because their money now arrives through the zone lines and rendering them anyway
 * charges the customer twice for the same cabinet fronts.
 */
export interface ComposedEstimate {
  derived: DerivedComposition;
  /** Base dimensions with every zone-published variable layered over them. */
  dims: Record<string, number>;
  absorbed: Set<string>;
  /** Flat-scope subtotal + zone lines. */
  subtotal: number;
}

export function composeEstimate(
  schema: ZoneDef[] | null | undefined,
  config: Composition | null | undefined,
  rawItems: RateItemLike[],
  baseDims: Record<string, number>,
  flatItems: ProjectPlanItem[],
): ComposedEstimate | null {
  if (!hasComposition(schema)) return null;
  const derived = deriveComposition(schema as ZoneDef[], config, rawItems);
  return {
    derived,
    dims: withOptionFlags(flatItems, { ...baseDims, ...derived.vars }),
    absorbed: new Set(derived.absorbed_groups),
    subtotal: round2(subtotalOf(flatItems) + derived.total),
  };
}

/**
 * Map raw blueprint_items (from the public starters payload) to local plan items.
 *
 * `absorbed` drops the option_groups a zone global owns — they are rate tables for the zones now,
 * not choices of their own.
 */
export function seedPlanItems(
  blueprintItems: any[],
  dims: Record<string, number>,
  absorbed?: Set<string>,
): ProjectPlanItem[] {
  const base = blueprintItems
    .filter((bi) => !(bi.option_group && absorbed?.has(bi.option_group)))
    .map((bi): ProjectPlanItem => ({
      id: bi.id, plan_id: 'local', parent_id: bi.parent_id, sort_order: bi.sort_order,
      kind: bi.kind, label: bi.label, notes: null, unit: bi.unit,
      quantity_formula: bi.quantity_formula, quantity: Number(bi.default_quantity ?? 1),
      line_kind: bi.line_kind, service_id: null, product_id: null,
      material_cost: bi.material_cost, labor_rate: bi.labor_rate, margin_pct: bi.margin_pct ?? 0,
      unit_price: 0, line_total: 0, option_group: bi.option_group, tier: bi.tier,
      // Option members seed UNSELECTED so applyOptionDefaults below resolves the group by
      // tier:'good' — seeding them all `true` made its `find(is_selected)` match the first
      // member every time, so the good tier never won here while the engine honoured it.
      // Everything else follows the blueprint's own default (optional extras start off).
      is_selected: bi.option_group ? false : (bi.default_selected !== false),
      is_allowance: !!bi.is_allowance, allowance_amount: bi.allowance_amount,
      is_schedule: !!bi.is_schedule, option_key: bi.option_key ?? null,
      suggests_quantity: bi.suggests_quantity ?? null,
      source: 'template', created_at: '', updated_at: '',
    }));
  applyOptionDefaults(base);
  return repriceItems(base, dims);
}
