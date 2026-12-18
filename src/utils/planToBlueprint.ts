import type { BlueprintItem } from '@/services/blueprintsService';
import type { ProjectPlanItem } from '@/services/projectPlansService';
import { hasComposition, type PlanComposition, type ZoneDef } from './blueprintComposition';

export type BlueprintItemDraft = Partial<BlueprintItem> & { id: string; kind: 'section' | 'task'; label: string };

function schemaWithDefaults(comp: PlanComposition): ZoneDef[] {
  return comp.schema.map((zone) => {
    const cfg = comp.config?.[zone.key];
    if (!cfg) return zone;
    return {
      ...zone,
      ...(zone.optional ? { enabled_by_default: cfg.enabled ?? zone.enabled_by_default ?? false } : {}),
      globals: (zone.globals ?? []).map((g) => {
        const value = cfg.globals?.[g.key];
        return g.type === 'option' || value == null ? g : ({ ...g, default: value } as typeof g);
      }),
      ...(cfg.modules ? { default_modules: cfg.modules.map(({ type, width_cm, qty, options }) => ({ type, width_cm, qty, options })) } : {}),
      ...(cfg.appliances
        ? { default_appliances: cfg.appliances.map(({ type, supply, qty, placement, options }) => ({ type, supply, qty, placement, options })) }
        : {}),
    };
  });
}

export function blueprintFromPlan(
  items: ProjectPlanItem[],
  composition: Partial<PlanComposition> | null | undefined,
  newId: () => string = () => crypto.randomUUID(),
): { composition_schema: ZoneDef[]; items: BlueprintItemDraft[] } {
  const own = items.filter((it) => it.source !== 'composition');
  const ids = new Map(own.map((it) => [it.id, newId()]));
  const drafts: BlueprintItemDraft[] = own.map((it) => ({
    id: ids.get(it.id)!,
    parent_id: it.parent_id ? ids.get(it.parent_id) ?? null : null,
    sort_order: it.sort_order, kind: it.kind, label: it.label, notes: it.notes, unit: it.unit,
    quantity_formula: it.quantity_formula, default_quantity: it.quantity ?? 1, line_kind: it.line_kind,
    service_id: it.service_id, product_id: it.product_id,
    material_cost: it.material_cost, labor_rate: it.labor_rate, margin_pct: it.margin_pct,
    option_group: it.option_group, tier: it.tier, is_allowance: it.is_allowance, allowance_amount: it.allowance_amount,
    is_schedule: it.is_schedule, option_key: it.option_key, suggests_quantity: it.suggests_quantity,
    default_selected: it.is_selected !== false,
    source: 'template',
  }));
  if (!composition || !hasComposition(composition.schema)) return { composition_schema: [], items: drafts };

  const comp = composition as PlanComposition;
  const chosen = new Set(Object.values(comp.config ?? {}).flatMap((z) => [
    ...Object.values(z.globals ?? {}).filter((v): v is string => typeof v === 'string'),
    ...(z.appliances ?? []).map((a) => a.model).filter((v): v is string => !!v),
  ]));
  const ratesId = newId();
  const last = own.reduce((m, it) => (it.kind === 'section' ? Math.max(m, it.sort_order) : m), -1);
  const rates: BlueprintItemDraft[] = Object.entries(comp.rate_tables ?? {}).flatMap(([group, choices]) => {
    const good = choices.find((c) => chosen.has(c.id)) ?? choices.find((c) => c.tier === 'good') ?? choices[0];
    return choices.map((c): BlueprintItemDraft => ({
      id: newId(), parent_id: ratesId, sort_order: 0, kind: 'task', label: c.label, unit: c.unit,
      default_quantity: 0, line_kind: 'materials', material_cost: c.unit_price, margin_pct: 0,
      option_group: group,
      tier: c === good ? 'good' : c.tier === 'good' ? null : (c.tier as BlueprintItem['tier']),
      source: 'template',
    }));
  }).map((r, idx) => ({ ...r, sort_order: idx }));
  const section: BlueprintItemDraft[] = rates.length
    ? [{ id: ratesId, parent_id: null, sort_order: last + 1, kind: 'section', label: 'Zone Price Lists', source: 'template' }]
    : [];
  return { composition_schema: schemaWithDefaults(comp), items: [...drafts, ...section, ...rates] };
}
