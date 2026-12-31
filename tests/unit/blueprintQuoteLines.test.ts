/** Plan to quote, page to plan: one price, no lost finish, no €0.00 for a line nobody priced. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { computeBlueprint, withChosenQuantities } from '../../supabase/functions/_shared/blueprint/compute';
import {
  defaultComposition, deriveComposition, derivePlanComposition, liftAnonItems, snapshotRateTables, type ZoneDef,
} from '../../supabase/functions/_shared/blueprint/composition';
import { foldCompositionForAnon, foldItemPricingForAnon } from '../../supabase/functions/_shared/blueprint/anon-pricing';
import { buildQuoteItems, isPurchaseLine, resolveItem, type ItemRow } from '../../supabase/functions/_shared/blueprint/plan-lines';
import { compositionRows } from '../../supabase/functions/_shared/blueprint/plan-rows';
import { compositionFromLengths } from '../../supabase/functions/_shared/blueprint/run-lengths';
import { releaseUnknownFormulas, stripAbsorbed } from '../../supabase/functions/_shared/blueprint/section-import';
import { blueprintFromPlan } from '../../src/utils/planToBlueprint';
import { blankComments } from '../helpers/stripComments';

const read = (p: string) => blankComments(readFileSync(join(__dirname, '..', '..', p), 'utf8'));
const ENGINE = read('supabase/functions/project-plan-engine/index.ts');
const PAGE = read('src/pages/Tools/KitchenCostPage.tsx');
const PUBLIC = read('supabase/functions/public-project-plan/index.ts');

const row = (p: Partial<ItemRow> & { id: string }): ItemRow => ({
  parent_id: null, sort_order: 0, kind: 'task', label: p.id, notes: null, unit: 'pcs', quantity_formula: null,
  line_kind: 'materials', service_id: null, product_id: null, material_cost: null, labor_rate: null, margin_pct: 0,
  option_group: null, tier: null, is_selected: true, is_allowance: false, allowance_amount: null, source: 'template', ...p,
});
const priced = (r: ItemRow, dims = {}) => ({ ...r, ...resolveItem(r, dims, {}) });
const quote = (...rows: ItemRow[]) => buildQuoteItems('q', rows.map((r) => priced(r)));

const schema: ZoneDef[] = [
  {
    key: 'base', label: 'Bottom units', kind: 'units', length_var: 'run_length',
    globals: [{ key: 'door_model', label: 'Door', type: 'option', option_group: 'Door', is_rate_source: true }],
    modules: [{ key: 'door1', label: '1-door', price_mode: 'per_m', default_width_cm: 100 }],
    default_modules: [{ type: 'door1', width_cm: 100, qty: 4 }],
  },
  {
    key: 'wall', label: 'Top units', kind: 'units', length_var: 'wall_run_length',
    globals: [
      { key: 'door_model', label: 'Door', type: 'option', option_group: 'Door', is_rate_source: true },
      { key: 'depth', label: 'Depth', type: 'number', default: 35, factors: [{ up_to: 40, factor: 0.8 }, { up_to: 999, factor: 1 }] },
    ],
    modules: [{ key: 'door1', label: '1-door', price_mode: 'per_m', default_width_cm: 100 }],
    default_modules: [{ type: 'door1', width_cm: 100, qty: 2 }],
  },
  {
    key: 'appliances', label: 'Appliances', kind: 'appliances', globals: [],
    appliances: [{ key: 'oven', label: 'Oven' }],
    default_appliances: [{ type: 'oven', supply: 'existing' }],
  },
  {
    key: 'worktop', label: 'Worktop', kind: 'surface', length_var: 'worktop_length', length_from: 'base',
    globals: [{ key: 'material', label: 'Material', type: 'option', option_group: 'Top', is_rate_source: true }],
  },
] as ZoneDef[];
const items = [
  row({ id: 'sec', kind: 'section', label: 'Price lists' }),
  row({ id: 'plain', parent_id: 'sec', option_group: 'Door', tier: 'good', material_cost: 100 }),
  row({ id: 'posh', parent_id: 'sec', option_group: 'Door', material_cost: 275 }),
  row({ id: 'lam', parent_id: 'sec', option_group: 'Top', tier: 'good', material_cost: 45 }),
];

describe('buildQuoteItems', () => {
  it('a count the cabinet rate already pays for stays in the schedule and off the quote', () => {
    const fronts = { id: 'f', is_schedule: true, quantity: 12 };
    expect(quote(row({ ...fronts, material_cost: 0 }))).toHaveLength(0);
    expect(isPurchaseLine(row({ ...fronts, material_cost: 0 }))).toBe(true);
    expect(quote(row(fronts))[0].pricing_status).toBe('call_for_price');
  });

  it('never sends a zero quantity, which quote_items refuses', () => {
    const out = quote(row({ id: 'gola', is_schedule: true, quantity: 0 }), row({ id: 'none', quantity: 0, material_cost: 5 }), row({ id: 'bin', quantity: 2, material_cost: 5 }));
    expect(out.map((r) => r.custom_product_name)).toEqual(['bin']);
    expect(out[0]).toMatchObject({ quantity: 2, unit_price: 5, dimensions: null, pricing_status: 'priced' });
  });

  it('sends a line nobody priced as call_for_price with its real count, never as 0', () => {
    for (const is_schedule of [true, false]) {
      expect(quote(row({ id: 'hinges', quantity: 30, is_schedule }))[0])
        .toMatchObject({ quantity: 30, unit_price: null, pricing_status: 'call_for_price' });
    }
  });

  it('an appliance the client owns and a €0 allowance stay on the quote', () => {
    expect(quote(row({ id: 'own', source: 'composition', quantity: 1, is_schedule: true, material_cost: 0 }))[0]).toMatchObject({ unit_price: 0, pricing_status: 'priced' });
    expect(quote(row({ id: 'handles', is_allowance: true, allowance_amount: 0 }))[0]).toMatchObject({ unit_price: 0, pricing_status: 'priced' });
  });
});

describe('the purchase list', () => {
  it('leaves out zero counts, our own labour and what the client supplies', () => {
    expect(isPurchaseLine(row({ id: 'a', is_schedule: true, quantity: 0 }))).toBe(false);
    expect(isPurchaseLine(row({ id: 'b', source: 'composition', is_schedule: true, material_cost: 0, quantity: 1 }))).toBe(false);
    expect(isPurchaseLine(row({ id: 'c', source: 'composition', line_kind: 'labor', material_cost: 40, quantity: 1 }))).toBe(false);
    expect(isPurchaseLine(row({ id: 'd', is_schedule: true, quantity: 30 }))).toBe(true);
  });
});

describe('an appliance we supply and nobody priced', () => {
  it('reaches the plan as a line to price', () => {
    const config = defaultComposition(schema, items);
    config.appliances.appliances![0].supply = 'ours';
    const rows = compositionRows(deriveComposition(schema, config, items), 0);
    const oven = rows.find((r) => r.label.startsWith('Oven'))!;
    expect(oven).toMatchObject({ material_cost: null, is_schedule: true });
    expect(oven.label).toContain('supplied by us');
  });
});

describe('a finish chosen on the page survives the plan', () => {
  it('rate tables keep the blueprint ids the configuration names', () => {
    const config = defaultComposition(schema, items);
    config.base.globals!.door_model = 'posh';
    const shown = deriveComposition(schema, config, items).total;
    const plan = derivePlanComposition({ schema, config, rate_tables: snapshotRateTables(schema, items) })!;
    expect(shown).toBe(4 * 275 + 2 * 80 + 4 * 45);
    expect(plan.total).toBe(shown);
    const reIded = items.map((i) => ({ ...i, id: `new-${i.id}` }));
    expect(derivePlanComposition({ schema, config, rate_tables: snapshotRateTables(schema, reIded) })!.total).not.toBe(shown);
  });

  it('both plan-creating actions snapshot through withSourceIds', () => {
    expect(ENGINE).not.toMatch(/snapshotRateTables\(\w+, tree\)/);
    expect(ENGINE.match(/const rateItems = withSourceIds\(tree\)/g)).toHaveLength(2);
  });
});

describe('how many of an extra', () => {
  const rows = [row({ id: 'basket', material_cost: 35 }), row({ id: 'fit', material_cost: 25, quantity_formula: '= run_length' }), row({ id: 'opt', option_group: 'G', material_cost: 9 })];
  it('prices the count the visitor picked', () => {
    const out = withChosenQuantities(rows, { basket: 3 });
    expect(computeBlueprint(out, { run_length: 1 }, new Set(['basket'])).subtotal).toBe(105 + 9);
  });
  it.each([-1, 0, 1000, 'x', null, Infinity])('ignores an untrusted count of %s', (n) => {
    expect(withChosenQuantities(rows, { basket: n })).toEqual(rows);
  });
  it('never overrides a formula or an option', () => {
    expect(withChosenQuantities(rows, { fit: 9, opt: 9 })).toEqual(rows);
  });
  it('travels from the page to the plan', () => {
    expect(PAGE).toMatch(/action: 'kitchen_lead'[\s\S]+?quantities:/);
    expect(PUBLIC).toContain('withChosenQuantities((items ?? []) as any[], quantities)');
    expect(ENGINE).toContain('withChosenQuantities(stripAbsorbed(tree, compSchema), est.quantities)');
  });
});

describe('measurements and rates', () => {
  it('a negative length or size never takes money off', () => {
    const config = defaultComposition(schema, items);
    config.worktop.length_m = -20;
    config.wall.globals!.depth = -5;
    const d = deriveComposition(schema, config, items);
    expect(d.vars.worktop_length).toBe(0);
    expect(d.vars.wall_depth).toBe(0);
    expect(d.lines.every((l) => l.line_total >= 0)).toBe(true);
  });

  it('a margined module costs the same to a visitor and to the engine, whatever the size factor', () => {
    for (let cents = 7313; cents < 7400; cents += 1) {
      const raw = items.map((i) => (i.id === 'plain' ? { ...i, material_cost: cents / 100 } : i));
      const marked = schema.map((z) => ({ ...z, modules: z.modules?.map((m) => ({ ...m, margin_pct: 33 })) })) as ZoneDef[];
      const config = defaultComposition(marked, raw);
      const anon = deriveComposition(foldCompositionForAnon(marked, raw), config, liftAnonItems(raw.map((i) => foldItemPricingForAnon({ ...i }) as never)) as never);
      expect(anon.total).toBe(deriveComposition(marked, config, raw).total);
    }
  });

  it('a kitchen known by its metres prices its wall units too', () => {
    const { schema: s, config } = compositionFromLengths(schema, items, { run_length: 4.9, wall_run_length: 2.65, worktop_length: 3 }, new Set(['posh']));
    const d = deriveComposition(s, config, items);
    expect(d.vars).toMatchObject({ run_length: 4.9, wall_run_length: 2.65, worktop_length: 3 });
    expect(d.total).toBe(1347.5 + 583 + 135);
    expect(read('supabase/functions/_shared/tools/calculator-tools.ts')).toContain('compositionFromLengths(zones');
  });
});

describe('importing parts', () => {
  it('drops a formula the target has no measurement for, keeps one it has', () => {
    const out = releaseUnknownFormulas([{ ...row({ id: 'a' }), quantity_formula: '= run_length' }, { ...row({ id: 'b' }), quantity_formula: '= floor_area * 2' }], { floor_area: 4 });
    expect(out.map((r) => r.quantity_formula)).toEqual([null, '= floor_area * 2']);
  });
  it('a section holding only zone price lists does not reach the plan', () => {
    expect(stripAbsorbed(items, schema)).toEqual([]);
  });
});

describe('a plan saved as a blueprint', () => {
  it('prices the same when it is imported again', () => {
    const config = defaultComposition(schema, items);
    config.base.globals!.door_model = 'posh';
    config.wall.globals!.door_model = 'posh';
    config.base.modules![0].qty = 3;
    const comp = { schema, config, rate_tables: snapshotRateTables(schema, items) };
    const before = derivePlanComposition(comp)!;
    const planItems = [...compositionRows(before, 0), row({ id: 's', kind: 'section' }), row({ id: 'h', parent_id: 's', is_schedule: true, quantity: 4, option_key: 'x' })];
    const out = blueprintFromPlan(planItems as never, comp);
    expect(out.items.some((i) => i.label.startsWith('Bottom units'))).toBe(false);
    expect(out.items.find((i) => i.label === 'h')).toMatchObject({ is_schedule: true, option_key: 'x' });
    const again = deriveComposition(out.composition_schema, defaultComposition(out.composition_schema, out.items as never), out.items as never);
    expect(again.total).toBe(before.total);
  });
});

describe('a blueprint save', () => {
  it('writes the new tree before it deletes the old rows', () => {
    const src = read('src/services/blueprintsService.ts');
    const body = src.slice(src.indexOf('async replaceItems('), src.indexOf('async duplicate('));
    expect(body.indexOf('.upsert(')).toBeGreaterThan(-1);
    expect(body.indexOf('.upsert(')).toBeLessThan(body.indexOf('.delete()'));
  });
});

describe('the plan tab acts on what is on screen', () => {
  const tab = read('src/modules/projects/components/tabs/PlanTab.tsx');
  it.each(['createQuote', 'saveVersion', 'createChangeOrder', 'generateMaterialList'])('%s sends waiting edits first', (fn) => {
    expect(tab).toMatch(new RegExp(`const ${fn} = async \\(\\) => \\{\\s+if \\(!plan \\|\\| !\\(await flushRescale\\(\\)\\)\\) return;`));
  });
  it('labels plan money with the plan currency', () => {
    expect(tab).not.toContain('currency || plan.source_currency');
  });
});

describe('public pages', () => {
  it('the flat estimator does not offer a zoned kitchen', () => {
    expect(read('src/pages/Tools/ProjectPlanPage.tsx')).toMatch(/starters\.filter\(\(s\) => !hasComposition\(s\.composition_schema\)\)\.map/);
  });
  it('a formula-driven extra is a switch, and an extra that is off reads 0', () => {
    expect(PAGE).toMatch(/derivedQty \|\| x\.is_allowance \? \(\s*<Switch/);
    expect(PAGE).toContain('derivedQty || x.is_selected ? Number(x.quantity ?? 0) : 0');
  });
  it('the lead endpoint caps the configuration it stores', () => {
    expect(PUBLIC).toContain('JSON.stringify(composition).length > MAX_COMPOSITION_CHARS');
  });
});
