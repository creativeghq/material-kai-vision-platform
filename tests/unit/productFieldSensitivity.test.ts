/** The product detail surface hides internal fields, and cannot be made to stop quietly (#368). */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The sensitivity decision itself is pure — the client is only how the registry arrives.
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import {
  type FieldRegistrySnapshot,
  type RegistryField,
  isInternalFieldKey,
  labelForField,
  sectionsForCategory,
} from '../../src/services/fieldRegistryService';
import { stripComments as sharedStripComments, blankComments as sharedBlankComments } from '../helpers/stripComments';
import { productFacetFields } from '../../src/pages/discoverFilters';
import { normalizeFieldKey } from '../../src/utils/fieldKeyNormalize';
import { productDetailSource } from '../helpers/productDetailSource';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const blankComments = (src: string) =>
  sharedBlankComments(src);

const REGISTRY_SERVICE = 'src/services/fieldRegistryService.ts';

/** The pattern as `internal_product_field_pattern()` returns it. */
const DB_PATTERN =
  '(^|_)(cost|costs|wholesale|margin|margins|markup|profit|landed|procurement)(_|$)'
  + '|(^|_)(buy|buying|purchase|trade|dealer|net|supplier|invoice|acquisition|our|own)_(price|prices|cost|costs|rate)(_|$)'
  + '|(^|_)(cost|costs|wholesale|margin|margins|markup|profit|landed|procurement)'
  + '(price|prices|cost|costs|amount|amounts|value|values|rate|rates|percent|pct|eur|usd|gbp)(_|$)';

function field(partial: Partial<RegistryField> & { name: string }): RegistryField {
  return {
    label: partial.name,
    section: 'other',
    categories: null,
    sortOrder: 0,
    sensitivity: 'public',
    labelByCategory: null,
    descriptionByCategory: null,
    description: null,
    ...partial,
  };
}

function snapshot(fields: RegistryField[], pattern: RegExp | null = new RegExp(DB_PATTERN)): FieldRegistrySnapshot {
  return { fields, byName: new Map(fields.map((f) => [f.name, f])), internalPattern: pattern };
}

describe('field sensitivity — the registry answers, the pattern is the floor', () => {
  const snap = snapshot([
    field({ name: 'finish' }),
    field({ name: 'price_range' }),                              // reads like money, is not
    field({ name: 'landed_cost_note', sensitivity: 'internal' }), // registry says internal
  ]);

  it('a registry row decides for a key the registry knows', () => {
    expect(isInternalFieldKey(snap, 'finish')).toBe(false);
    expect(isInternalFieldKey(snap, 'landed_cost_note')).toBe(true);
  });

  it('a public registry row decides only for a key the pattern does not match', () => {
    expect(new RegExp(DB_PATTERN).test('price_range')).toBe(false);
    expect(isInternalFieldKey(snap, 'price_range')).toBe(false);
  });

  it('the pattern is a floor: a matching key is internal even when its registry row says public', () => {
    const mislabelled = snapshot([field({ name: 'wholesale_price', sensitivity: 'public' })]);
    expect(isInternalFieldKey(mislabelled, 'wholesale_price')).toBe(true);
  });

  it('the floor catches the keys a supplier feed actually carries', () => {
    // The four the audit named, plus the spellings around them.
    for (const key of [
      'cost', 'costs', 'wholesale', 'wholesale_price', 'buy_price', 'buying_price',
      'purchase_price', 'purchase_cost', 'margin', 'margin_pct', 'markup', 'markup_percent',
      'landed_cost', 'supplier_cost', 'trade_price', 'dealer_rate', 'net_price', 'our_price',
      'own_cost', 'invoice_price', 'profit', 'procurement_cost',
    ]) {
      expect(isInternalFieldKey(snap, key), `${key} must be withheld`).toBe(true);
    }
  });

  it('catches the camelCase spelling of the same key', () => {
    for (const key of [
      'costPrice', 'costprice', 'landedCost', 'marginPercent', 'markupPct',
      'wholesalePrice', 'procurementCost', 'profitAmount',
      'purchasePrice', 'tradePrice', 'supplierPrice', 'dealerRate', 'netPrice',
      'ourPrice', 'buyingPrice', 'marginNote', 'EURCost', 'cost-price', 'cost price',
    ]) {
      expect(
        isInternalFieldKey(snap, key),
        `${key} must be withheld — every consumer lowercases first, so a pattern needing an `
        + 'underscore boundary reads the camelCase supplier feeds write as PUBLIC',
      ).toBe(true);
    }
  });

  it('and still does not withhold a field that merely reads like money', () => {
    for (const key of [
      'priceRange', 'retailPrice', 'listPrice', 'costume', 'coastal', 'netWeight',
      'b2bPrice', 'pvp', 'VATRate', 'surfaceFinish', 'waterAbsorption',
    ]) {
      expect(isInternalFieldKey(snap, key), `${key} must stay visible`).toBe(false);
    }
  });

  it('the floor does not catch ordinary specification keys', () => {
    // `cost` as a bare substring would hit half of these; the pattern is anchored on `_`
    // boundaries for exactly that reason.
    for (const key of [
      'acoustic_rating_db', 'composition', 'frost_resistance', 'coverage_per_litre_m2',
      'compressive_strength', 'costa_marble', 'net_weight_kg', 'colors', 'finish_sheen',
      'water_absorption_pct', 'pei_rating', 'wattage_w',
    ]) {
      expect(isInternalFieldKey(snap, key), `${key} must render`).toBe(false);
    }
  });

  it('with no pattern loaded every key is UNRESOLVED, not public', () => {
    // The registry loaded, the pattern did not: the floor cannot be applied, so nothing is vouched for.
    const noPattern = snapshot([field({ name: 'finish' })], null);
    expect(isInternalFieldKey(noPattern, 'finish')).toBeNull();
    expect(isInternalFieldKey(noPattern, 'some_key_nobody_registered')).toBeNull();
  });
});

describe('the modal withholds anything it cannot vouch for', () => {
  const src = blankComments(productDetailSource(read));

  it('the walker filters both the flat keys and the keys inside nested groups', () => {
    // Two entry points, and a fix that reached only one of them would leave the nested path —
    // where `commercial: {...}` and the extractor's invented groups live — wide open.
    const collect = src.slice(src.indexOf('const collectFields ='));
    expect(collect.slice(0, 700), 'collectFields must withhold before it formats a value')
      .toMatch(/withholdKey\(ik\)/);

    const walk = src.slice(src.indexOf('Object.entries(allData || {}).forEach'));
    expect(walk.slice(0, 400), 'the top-level walk must withhold too').toMatch(/withholdKey\(k\)/);
  });

  it('an unresolved verdict withholds', () => {
    // `verdict !== false` and not `verdict === true`: null means "no answer yet", and while
    // the registry is loading the walker must show nothing rather than everything.
    expect(src).toMatch(/verdict\s*!==\s*false/);
    expect(src, 'a true-test would render every key until the registry resolved')
      .not.toMatch(/return\s+verdict\s*===\s*true/);
  });

  it('the withhold decision is keyed off the cost capability, not a fresh guess', () => {
    expect(src).toMatch(/const canSeeInternalFields = canSeeCost/);
  });
});

describe('one source for the pattern', () => {
  it('no copy of the denylist regex is written into TypeScript', () => {
    // The regex is fetched from `internal_product_field_pattern()`. A second copy pasted into
    // source is two engines evaluating what is supposed to be one string, and the drift shows
    // up as the server redacting a field the client has already rendered.
    const service = blankComments(read(REGISTRY_SERVICE));
    expect(service, 'the pattern must be fetched, not declared')
      .not.toMatch(/wholesale\|margin|margin\|markup/);
    expect(service).toContain('internal_product_field_pattern');
  });
});

describe('the stacked product is fetched through the sanitized RPC', () => {
  const src = blankComments(productDetailSource(read));

  it('nothing in the modal selects * from products', () => {
    // #368 PD-2. `products` carries cost, cost_source, markup_percent, supplier_company_id and
    // the raw supplier feed; the table's RLS grants plain workspace membership.
    expect(/\.from\(\s*['"]products['"]\s*\)[\s\S]{0,120}?\.select\(\s*['"]\*['"]\s*\)/.test(src),
      'use productDetailService.fetch — get_product_detail returns an allowlisted projection')
      .toBe(false);
  });

  it('the fetch handles its error instead of discarding it', () => {
    const block = src.slice(src.indexOf('productDetailService.fetch'));
    expect(block.slice(0, 900), 'a failed fetch must say so, not open an empty modal')
      .toMatch(/\.catch\(/);
  });
});

describe('per-category labels come from the registry', () => {
  it('a field named differently per category renders under the right name', () => {
    // `body_material` is "Material" for kitchen and lighting, "Body Material" elsewhere. This
    // is the case the old hand-written registry could express and the DB could not, which is
    // why the labels stayed in the client for so long.
    const f = field({
      name: 'body_material',
      label: 'Material',
      labelByCategory: { kitchen: 'Body Material', lighting: 'Body Material' },
    });
    expect(labelForField(f, 'kitchen')).toBe('Body Material');
    expect(labelForField(f, 'sanitary')).toBe('Material');
  });

  it('sections carry only the fields scoped to the category, is_global aside', () => {
    const snap = snapshot([
      field({ name: 'pei_rating', section: 'performance', categories: ['tiles'] }),
      field({ name: 'janka_hardness', section: 'performance', categories: ['wood'] }),
      field({ name: 'brand', section: 'commercial', categories: null }),
      // Neither global nor scoped: a data bug, and it must reach nothing rather than everything.
      field({ name: 'orphan', section: 'other', categories: [] }),
    ]);
    const tiles = sectionsForCategory(snap, 'tiles');
    const keys = tiles.flatMap((s) => s.fields.map((f) => f.key));
    expect(keys).toContain('pei_rating');
    expect(keys).toContain('brand');
    expect(keys).not.toContain('janka_hardness');
    expect(keys, 'an unscoped, non-global row applies to NOTHING').not.toContain('orphan');
  });
});

describe('the Discover facet filters obey the same gate as the modal', () => {
  const rows = (attrs: Array<Record<string, unknown>>) =>
    attrs.map((a, i) => ({
      id: String(i), name: `p${i}`, detectedCat: 'tiles', factoryName: 'Acme', attributes: a,
    }));

  it('offers a public attribute that more than one product carries', () => {
    const snap = snapshot([field({ name: 'finish', label: 'Finish' })]);
    const out = productFacetFields(rows([{ finish: 'matte' }, { finish: 'gloss' }]), snap);
    expect(out).toEqual([{ key: 'finish', label: 'Finish' }]);
  });

  it('never offers an internal attribute as a filter', () => {
    const snap = snapshot([field({ name: 'landed_cost', sensitivity: 'internal' })]);
    const out = productFacetFields(rows([{ landed_cost: 4 }, { landed_cost: 9 }]), snap);
    expect(out, 'an internal key must not become a browsable dimension').toEqual([]);
  });

  it('the pattern floor catches an internal key the registry has never seen', () => {
    const out = productFacetFields(rows([{ supplier_price: 1 }, { supplier_price: 2 }]), snapshot([]));
    expect(out).toEqual([]);
  });

  it('an UNRESOLVED verdict withholds the dimension', () => {
    const out = productFacetFields(rows([{ mystery: 'a' }, { mystery: 'b' }]), snapshot([], null));
    expect(out, 'null is "cannot judge", never "public"').toEqual([]);
  });

  it('offers nothing at all until the registry has loaded', () => {
    expect(productFacetFields(rows([{ finish: 'matte' }, { finish: 'gloss' }]), null)).toEqual([]);
  });

  it('ignores a dimension only one product carries', () => {
    const snap = snapshot([field({ name: 'finish', label: 'Finish' })]);
    expect(productFacetFields(rows([{ finish: 'matte' }]), snap)).toEqual([]);
  });
});

describe('the key is folded before the denylist sees it', () => {
  it('produces the snake_case lowercase spelling the pattern is written in', () => {
    const table: Array<[string, string]> = [
      ['costPrice', 'cost_price'],
      ['purchasePrice', 'purchase_price'],
      ['EURCost', 'eur_cost'],
      ['VATRate', 'vat_rate'],
      ['cost-price', 'cost_price'],
      ['cost price', 'cost_price'],
      ['already_snake', 'already_snake'],
      ['costprice', 'costprice'],
    ];
    for (const [raw, want] of table) {
      expect(normalizeFieldKey(raw), `${raw} must fold to ${want}; the SQL twin `
        + 'public.normalize_field_key() is held to this same table').toBe(want);
    }
  });

  it('every consumer of the pattern folds the key first', () => {
    const service = blankComments(read(REGISTRY_SERVICE));
    expect(service, 'testing the raw key lets a camelCase money field through')
      .toMatch(/internalPattern\.test\(canonical\)/);
    expect(service).toMatch(/normalizeFieldKey\(key\)/);

    const pdf = blankComments(read('supabase/functions/product-datasheet-pdf/index.ts'));
    expect(pdf, 'the customer copy is the one place a cost must never print')
      .toMatch(/re\.test\(normalizeFieldKey\(k\)\)/);
    expect(pdf, 'a hand-rolled fold in the edge is a second implementation')
      .toMatch(/from '\.\.\/_shared\/fieldKeyNormalize\.generated\.ts'/);
  });
});
