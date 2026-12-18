/**
 * Publishable blueprints on the embed surface (#382 Phase 1).
 *
 * The three things that make this safe are each one keystroke from being wrong, and every one of
 * them fails SILENTLY — a wrong scope serves a stranger someone else's configurator, and a wrong
 * payload ships the operator's cost basis. None of that raises.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { foldItemPricingForAnon, foldCompositionForAnon, ANON_BLUEPRINT_ITEM_COLUMNS, ANON_FORBIDDEN_KEYS } from '../../supabase/functions/_shared/blueprint/anon-pricing.ts';
import { deriveComposition, liftAnonItems } from '../../supabase/functions/_shared/blueprint/composition.ts';
import type { Composition, ZoneDef } from '../../supabase/functions/_shared/blueprint/composition.ts';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('the anonymous blueprint payload never carries a cost basis', () => {
  it('folds material + labour + margin into one sell price and drops the inputs', () => {
    const folded = foldItemPricingForAnon({
      label: 'Base unit 600',
      material_cost: 100,
      labor_rate: 20,
      margin_pct: 50,
      is_allowance: false,
      allowance_amount: null,
    });
    expect(folded.unit_price).toBe(180);
    for (const k of ANON_FORBIDDEN_KEYS) expect(folded).not.toHaveProperty(k);
  });

  it('leaves an unpriced line NULL rather than folding it to zero', () => {
    const folded = foldItemPricingForAnon({
      label: 'Hinges', material_cost: null, labor_rate: null, margin_pct: null,
      is_allowance: false, allowance_amount: null, is_schedule: true,
    });
    expect(folded.unit_price).toBeNull();
    expect(liftAnonItems([folded as { unit_price: null }])[0].material_cost).toBeNull();
  });

  it('keeps an allowance amount, which is already the customer-facing figure', () => {
    const folded = foldItemPricingForAnon({
      label: 'Worktop allowance', is_allowance: true, allowance_amount: 1200,
      material_cost: 900, labor_rate: 100, margin_pct: 30,
    });
    expect(folded.allowance_amount).toBe(1200);
    for (const k of ANON_FORBIDDEN_KEYS) expect(folded).not.toHaveProperty(k);
  });

  const rawItems = [
    { id: 'oak', kind: 'task', label: 'Oak', option_group: 'door', sort_order: 0, unit: 'm', material_cost: 300, labor_rate: 0, margin_pct: 20, tier: 'good' },
    { id: 'lac', kind: 'task', label: 'Lacquer', option_group: 'door', sort_order: 1, unit: 'm', material_cost: 410, labor_rate: 0, margin_pct: 15 },
    { id: 'ov1', kind: 'task', label: 'Oven A', option_group: 'oven', sort_order: 0, unit: 'pcs', material_cost: 500, labor_rate: 0, margin_pct: 10 },
  ];
  const schema: ZoneDef[] = [
    {
      key: 'base', label: 'Base', kind: 'units',
      globals: [{ key: 'door', label: 'Door', type: 'option', option_group: 'door', is_rate_source: true }],
      modules: [
        { key: 'unit', label: 'Unit', default_width_cm: 60, price_mode: 'per_m', margin_pct: 25,
          options: [{ key: 'run', label: 'Runners', default: 'blum', choices: [{ value: 'blum', label: 'Blum', price: 40 }] }] },
        { key: 'sink', label: 'Sink unit', default_width_cm: 80, price_mode: 'per_piece', unit_price: 220, margin_pct: 30 },
      ],
    },
    {
      key: 'app', label: 'Appliances', kind: 'appliances', globals: [], modules: [],
      appliances: [
        { key: 'oven', label: 'Oven', option_group: 'oven', margin_pct: 12,
          placements: [{ value: 'tall', label: 'Tall unit', price: 90 }] },
        { key: 'hob', label: 'Hob', unit_price: 350, margin_pct: 8 },
      ],
    },
  ];
  const config: Composition = {
    base: { enabled: true, globals: { door: 'lac' }, modules: [
      { id: 'a', type: 'unit', width_cm: 60, qty: 3 }, { id: 'b', type: 'sink', width_cm: 80, qty: 1 },
    ] },
    app: { enabled: true, appliances: [
      { id: 'o', type: 'oven', supply: 'ours', qty: 1, placement: 'tall', model: 'ov1' },
      { id: 'h', type: 'hob', supply: 'ours', qty: 1 },
    ] },
  };

  it('the folded schema carries no cost or margin key anywhere, at any depth', () => {
    const payload = JSON.stringify({ schema: foldCompositionForAnon(schema, rawItems), items: rawItems.map(foldItemPricingForAnon) });
    for (const k of ANON_FORBIDDEN_KEYS) expect(payload, `"${k}" reaches an anonymous caller`).not.toContain(`"${k}"`);
  });

  it('prices the same kitchen to within a cent per line from the folded payload as from the raw one', () => {
    const raw = deriveComposition(schema, config, rawItems);
    const folded = deriveComposition(
      foldCompositionForAnon(schema, rawItems),
      config,
      liftAnonItems(rawItems.map(foldItemPricingForAnon) as Array<{ unit_price?: number | null }>) as never,
    );
    expect(folded.lines.length).toBe(raw.lines.length);
    for (let i = 0; i < raw.lines.length; i++) {
      expect(Math.abs(folded.lines[i].line_total - raw.lines[i].line_total), raw.lines[i].label)
        .toBeLessThanOrEqual(0.01 * Math.max(1, raw.lines[i].quantity));
    }
    expect(raw.total).toBeGreaterThan(0);
  });

  it('the kitchen lead is priced from the folded payload, so the recorded estimate is the shown one', () => {
    const src = read('supabase/functions/public-project-plan/index.ts');
    const lead = src.slice(src.indexOf("action === 'kitchen_lead'"));
    expect(lead).toMatch(/computeBlueprint\(liftAnonItems\(/);
    expect(lead).toContain('foldCompositionForAnon(');
    expect(lead).not.toMatch(/from\('blueprint_items'\)\.select\('\*'\)/);
  });

  it('both anonymous surfaces fold the zone schema too', () => {
    for (const fn of ['public-project-plan', 'products-3d-api']) {
      expect(read(`supabase/functions/${fn}/index.ts`)).toMatch(/composition_schema: foldCompositionForAnon\(/);
    }
  });

  // NOTE: "carries every column the client reads" is NOT asserted here. That guard lives in
  // blueprintComposition.test.ts, where the required set is DERIVED from the client's own
  // `bi.<column>` reads rather than restated — a hardcoded copy here could pass by being updated
  // in lockstep with the bug.
  it('never emits the internal join columns', () => {
    // `blueprint_items` also carries service_id, product_id, notes, sub_blueprint_id and source.
    // A `*` select would ship all five to a stranger.
    for (const forbidden of ['service_id', 'product_id', 'notes', 'sub_blueprint_id', 'source']) {
      expect(ANON_BLUEPRINT_ITEM_COLUMNS).not.toMatch(new RegExp(`\\b${forbidden}\\b`));
    }
  });

});

describe('both anonymous surfaces share one payload shape', () => {
  it('neither endpoint keeps a private copy of the fold or the column list', () => {
    for (const fn of ['public-project-plan', 'products-3d-api']) {
      const src = read(`supabase/functions/${fn}/index.ts`);
      expect(src).toContain("_shared/blueprint/anon-pricing.ts");
      // A local `function foldItemPricingForAnon` is the drift this module was extracted to end.
      expect(src).not.toMatch(/function\s+foldItemPricingForAnon/);
      // ...and so is a hand-written select list that can fall behind the shared one.
      expect(src).not.toMatch(/select\('id, blueprint_id, parent_id/);
    }
  });
});

describe('the scope vocabulary agrees across all the places it is spelled', () => {
  it("'blueprints' is accepted by the edge validator, the frontend union and the DB CHECK", () => {
    const edge = read('supabase/functions/_shared/embed-key.ts');
    expect(edge).toContain("'all' | 'categories' | 'products' | 'blueprints'");
    // The runtime allowlist, not just the type — an unrecognised value is coerced to the most
    // restrictive scope, so a missing entry here silently serves nothing.
    expect(edge).toMatch(/\['all', 'categories', 'products', 'blueprints'\] as const/);

    const service = read('src/services/embedKeysService.ts');
    expect(service).toContain("'all' | 'categories' | 'products' | 'blueprints'");
  });

  it('a blueprint-scoped key is refused products explicitly, not by falling through', () => {
    const api = read('supabase/functions/products-3d-api/index.ts');
    // The category branch would return nothing anyway — by querying products.category_id against
    // blueprint ids, which is the right answer for the wrong reason.
    expect(api).toMatch(/if \(ctx\.scopeType === 'blueprints'\) return \[\];/);
  });

  it('the blueprint gate asks SQL, and fails closed on error', () => {
    const api = read('supabase/functions/products-3d-api/index.ts');
    expect(api).toContain('embed_scope_covers_blueprint');
    // Same shape as isProductInScope: an RPC error answers "not in scope" rather than serving.
    const gate = api.slice(api.indexOf('async function isBlueprintInScope'));
    expect(gate.slice(0, 900)).toMatch(/if \(error\)[\s\S]{0,160}return false;/);
  });

  it('serves only published rows, and only this workspace', () => {
    const api = read('supabase/functions/products-3d-api/index.ts');
    const block = api.slice(api.indexOf("if (action === 'blueprint')"));
    const one = block.slice(0, 2000);
    expect(one).toContain("eq('is_embed_published', true)");
    expect(one).toContain("eq('workspace_id', workspaceId)");
    // 404 rather than 403, so an unpublished id and another tenant's id stay indistinguishable.
    expect(one).toContain('404');
  });
});
