/** A kitchen known only by its running metres, expressed as zones so it prices like a configured one. */
import { defaultComposition } from './composition.ts';
import type { Composition, RateItemLike, ZoneDef } from './composition.ts';

export interface RunLengths { run_length: number; wall_run_length: number; worktop_length: number }

/** Each units zone becomes one per-metre run of its stated length; a zone nobody stated prices nothing. */
export function compositionFromLengths(
  schema: ZoneDef[],
  rows: RateItemLike[],
  lengths: RunLengths,
  selected: Set<string>,
): { schema: ZoneDef[]; config: Composition } {
  const metres: Record<string, number> = { ...lengths };
  const picks: Record<string, string> = {};
  for (const r of rows) {
    if (!r.option_group || !selected.has(r.id)) continue;
    if (rows.filter((o) => o.option_group === r.option_group && selected.has(o.id)).length === 1) picks[r.option_group] = r.id;
  }
  const runs = schema.map((z): ZoneDef => (z.kind === 'units'
    ? { ...z, modules: [...(z.modules ?? []), { key: 'stated_run', label: 'cabinet run', price_mode: 'per_m', default_width_cm: 100 }], construction: undefined }
    : z));
  const config = defaultComposition(runs, rows);
  for (const zone of runs) {
    const cfg = config[zone.key];
    for (const g of zone.globals ?? []) {
      if (g.type === 'option' && picks[g.option_group ?? '']) cfg.globals = { ...cfg.globals, [g.key]: picks[g.option_group ?? ''] };
    }
    if (zone.kind === 'appliances') continue;
    const length = metres[zone.length_var || `${zone.key}_length`] ?? 0;
    cfg.enabled = length > 0;
    if (zone.kind === 'surface') cfg.length_m = length;
    else cfg.modules = length > 0 ? [{ id: 'run', type: 'stated_run', width_cm: length * 100, qty: 1 }] : [];
  }
  return { schema: runs, config };
}
