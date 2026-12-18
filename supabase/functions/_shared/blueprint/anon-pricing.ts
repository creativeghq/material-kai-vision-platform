/** What a blueprint looks like to an ANONYMOUS caller (#382 Phase 1). */
import { computeLinePricing, round2 } from './formula.ts';
import { marginedRate, rateChoices } from './composition.ts';
import type { ApplianceTypeDef, ModuleOptionDef, ModuleTypeDef, RateItemLike, ZoneDef, ZoneGlobalDef } from './composition.ts';

/**
 * Every column the client-side pricer (`src/utils/blueprintComposition.ts` → `seedPlanItems`)
 * reads. Explicit rather than `*`: `blueprint_items` also carries `service_id`, `product_id`,
 * `notes`, `sub_blueprint_id` and `source`, none of which a visitor needs and two of which are
 * internal joins.
 *
 * Guarded by the "starters payload" case in tests/unit/blueprintComposition.test.ts.
 */
export const ANON_BLUEPRINT_ITEM_COLUMNS =
  'id, blueprint_id, parent_id, sort_order, kind, label, unit, quantity_formula, default_quantity, '
  + 'line_kind, material_cost, labor_rate, margin_pct, is_allowance, allowance_amount, option_group, '
  + 'tier, default_selected, is_schedule, option_key, suggests_quantity';

/**
 * Collapse a blueprint item's COST BASIS into the one sell `unit_price` the visitor is entitled to
 * see; the client lifts it back with `liftAnonItems`. A line with no cost inputs is NOT PRICED YET
 * and stays `null`, never 0.
 */
export function foldItemPricingForAnon(item: Record<string, unknown>): Record<string, unknown> {
  const { material_cost, labor_rate, margin_pct, ...rest } = item;
  const { unit_price } = computeLinePricing({
    is_allowance: Boolean(item.is_allowance),
    allowance_amount: item.allowance_amount as number | null,
    material_cost: material_cost as number | null,
    labor_rate: labor_rate as number | null,
    margin_pct: margin_pct as number | null,
    quantity: 1,
    is_selected: true,
  });
  const unpriced = material_cost == null && labor_rate == null;
  return { ...rest, unit_price: item.is_allowance || unpriced ? null : unit_price };
}

type AnonItem = Record<string, unknown>;

/**
 * The firm's own overheads and margin. No column marks them, so the shape does: a one-sided
 * allowance standing alone in its section. Work the customer receives is costed, shares its
 * section, or is supply-and-fit (`both`).
 */
export function overheadIds(items: AnonItem[]): Set<string> {
  const tasks = items.filter((i) => i.kind === 'task');
  const perSection = new Map<unknown, number>();
  for (const t of tasks) perSection.set(t.parent_id, (perSection.get(t.parent_id) ?? 0) + 1);
  return new Set(tasks
    .filter((t) => t.parent_id && perSection.get(t.parent_id) === 1 && t.is_allowance && t.line_kind !== 'both'
      && !t.option_group && !t.is_schedule && !String(t.quantity_formula ?? '').trim())
    .map((t) => String(t.id)));
}

/** Those lines as one, at their selected sum: the total is unchanged and nothing names a margin. */
export function foldOverheadsForAnon<T extends AnonItem>(items: T[]): T[] {
  const ids = overheadIds(items);
  const lines = items.filter((i) => ids.has(String(i.id)));
  if (!lines.length) return items;
  const sections = new Set(lines.map((l) => l.parent_id));
  const kept = items.filter((i) => !ids.has(String(i.id)) && !sections.has(i.id));
  const last = kept.reduce((m, i) => (i.kind === 'section' ? Math.max(m, Number(i.sort_order ?? 0)) : m), -1);
  const amount = round2(lines.reduce((s, l) => s + (l.default_selected === false ? 0 : Number(l.allowance_amount ?? 0)), 0));
  const section = items.find((i) => i.id === lines[0].parent_id)!;
  return [
    ...kept,
    { ...section, label: 'Other Costs', notes: null, sort_order: last + 1 },
    { ...lines[0], label: 'Project Management and Other Costs', notes: null, allowance_amount: amount, default_selected: true, sort_order: 0 },
  ];
}

const marked = (price: unknown, marginPct: number): number | undefined => {
  if (price == null || price === '') return undefined;
  const n = Number(price);
  return Number.isFinite(n) ? round2(n * (1 + marginPct / 100)) : undefined;
};

function foldOptions(options: ModuleOptionDef[] | undefined, marginPct: number): ModuleOptionDef[] | undefined {
  if (!Array.isArray(options)) return options;
  return options.map((o) => ({
    ...o,
    choices: (o.choices ?? []).map((c) => ({ ...c, price: marked(c.price, marginPct) })),
  }));
}

/**
 * The zone schema with every margin applied and removed: per-piece, option, placement and
 * appliance prices become sell prices, and a per-metre module carries `sell_rates` (its margin
 * on top of each member of the zone's rate list) so the margin is never sent as a factor.
 * `items` are the RAW blueprint items, before `foldItemPricingForAnon`.
 */
export function foldCompositionForAnon(schema: unknown, items: RateItemLike[]): ZoneDef[] {
  if (!Array.isArray(schema)) return [];
  return (schema as ZoneDef[]).map((zone) => {
    const globals = Array.isArray(zone.globals) ? zone.globals : [];
    const rateGlobal = globals.find((g: ZoneGlobalDef) => g.type === 'option' && g.is_rate_source)
      ?? globals.find((g: ZoneGlobalDef) => g.type === 'option');
    const rates = rateGlobal ? rateChoices(items, rateGlobal.option_group) : [];

    const modules = (Array.isArray(zone.modules) ? zone.modules : []).map((mod: ModuleTypeDef) => {
      const { margin_pct, sell_rates: _ignored, ...rest } = mod;
      const m = Number(margin_pct ?? 0) || 0;
      const out: ModuleTypeDef = { ...rest, options: foldOptions(mod.options, m) };
      if (mod.unit_price != null) out.unit_price = marked(mod.unit_price, m);
      if (mod.price_mode !== 'per_piece' && m !== 0 && rates.length) {
        out.sell_rates = Object.fromEntries(rates.map((r) => [r.id, marginedRate(r.unit_price, m)]));
      }
      return out;
    });

    const appliances = Array.isArray(zone.appliances)
      ? zone.appliances.map((def: ApplianceTypeDef) => {
        const { margin_pct, model_sell_prices: _ignored, ...rest } = def;
        const m = Number(margin_pct ?? 0) || 0;
        const out: ApplianceTypeDef = {
          ...rest,
          options: foldOptions(def.options, m),
          placements: Array.isArray(def.placements)
            ? def.placements.map((p) => ({ ...p, price: marked(p.price, m) }))
            : def.placements,
        };
        if (def.unit_price != null) out.unit_price = marked(def.unit_price, m);
        if (def.option_group) {
          out.model_sell_prices = Object.fromEntries(
            rateChoices(items, def.option_group).map((r) => [r.id, round2(r.unit_price * (1 + m / 100))]),
          );
        }
        return out;
      })
      : zone.appliances;

    return { ...zone, modules, ...(appliances !== undefined ? { appliances } : {}) };
  });
}

/** Keys that would let an anonymous reader see or divide out a cost basis or a margin. */
export const ANON_FORBIDDEN_KEYS = ['material_cost', 'labor_rate', 'margin_pct', 'cost', 'cost_basis', 'markup_percent'];
