/** Variant coverage guard (#374). */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { blankComments } from '../helpers/stripComments';
import { variantKey, formatVariantKey, availabilityKey } from '@/services/lineIdentityRules';
import { invoiceFormSource } from '../helpers/invoiceFormSource';

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e);
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (e === 'node_modules' || e === 'dist' || e === '.git') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(e) && !e.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const SOURCES = walk(join(ROOT, 'src')).map((f) => ({
  path: relative(ROOT, f).split(sep).join('/'),
  // Comments blanked (offsets preserved) so a mention in prose — or a commented-out argument —
  // never satisfies the check. Several of these files discuss the resolver at length.
  text: blankComments(readFileSync(f, 'utf8')),
}));

/**
 * The object literal passed to a call, by balancing braces from the call site. Regex alone cannot
 * do this: every one of these payloads contains nested objects and ternaries.
 */
function callPayload(text: string, callIndex: number): string {
  const open = text.indexOf('{', callIndex);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

/** The single supabase-js statement beginning at `.from('x')`. */
function statementAt(text: string, fromIndex: number): string {
  const rest = text.slice(fromIndex + 1, fromIndex + 4000);
  const next = rest.indexOf('.from(');
  const semi = rest.indexOf(';');
  const ends = [next, semi].filter((n) => n >= 0);
  const end = ends.length ? Math.min(...ends) : rest.length;
  return text.slice(fromIndex, fromIndex + 1 + end);
}

function callSites(needle: string): Array<{ path: string; payload: string }> {
  const found: Array<{ path: string; payload: string }> = [];
  for (const f of SOURCES) {
    let from = 0;
    for (;;) {
      const i = f.text.indexOf(needle, from);
      if (i < 0) break;
      found.push({ path: f.path, payload: callPayload(f.text, i) });
      from = i + needle.length;
    }
  }
  return found;
}

describe('#374 — every pricing call site prices the VARIANT', () => {
  it('finds the call sites at all (a rename must fail loudly, not silently pass)', () => {
    expect(callSites("rpc('get_product_price_for_workspace'").length).toBeGreaterThanOrEqual(7);
  });

  it('passes p_variant_key to get_product_price_for_workspace everywhere', () => {
    const offenders = callSites("rpc('get_product_price_for_workspace'")
      .filter((c) => !c.payload.includes('p_variant_key'))
      .map((c) => c.path);
    expect(
      offenders,
      'These price a product-wide row even when the line has chosen a variant. The resolver already '
        + 'falls back correctly when the key is null, so passing it is always safe: '
        + offenders.join(', '),
    ).toEqual([]);
  });

  it('passes p_variant_key to the quantity-break resolvers', () => {
    for (const needle of ["rpc('get_product_price_break'", "rpc('get_supplier_price_break'"]) {
      const offenders = callSites(needle)
        .filter((c) => !c.payload.includes('p_variant_key'))
        .map((c) => c.path);
      expect(offenders, `${needle} without p_variant_key: ${offenders.join(', ')}`).toEqual([]);
    }
  });
});

describe('#374 — a row whose identity IS the variant always states it', () => {
  it('never writes product_prices without variant_key', () => {
    // `.from('product_prices').upsert({...})` / `.insert({...})`. The unique index is
    // (workspace_id, product_id, variant_key) NULLS NOT DISTINCT, so omitting the column does not
    // fail — it silently targets the "applies to any variant" row.
    const offenders: string[] = [];
    for (const f of SOURCES) {
      const needle = `.from('product_prices')`;
      let from = 0;
      for (;;) {
        const i = f.text.indexOf(needle, from);
        if (i < 0) break;
        from = i + needle.length;
        const stmt = statementAt(f.text, i);
        for (const verb of ['upsert', 'insert']) {
          const v = stmt.indexOf(`.${verb}(`);
          if (v < 0) continue;
          const payload = callPayload(stmt, v);
          if (!payload.includes('variant_key')) offenders.push(`${f.path} (${verb})`);
        }
      }
    }
    expect(
      [...new Set(offenders)],
      'Writes a price row without saying which variant it is for: ' + offenders.join(', '),
    ).toEqual([]);
  });

  it('never inserts warehouse_items without variant_key', () => {
    const offenders: string[] = [];
    for (const f of SOURCES) {
      const needle = `.from('warehouse_items')`;
      let from = 0;
      for (;;) {
        const i = f.text.indexOf(needle, from);
        if (i < 0) break;
        from = i + needle.length;
        const stmt = statementAt(f.text, i);
        const v = stmt.indexOf('.insert(');
        if (v < 0) continue;
        const payload = callPayload(stmt, v);
        if (!payload.includes('variant_key')) offenders.push(f.path);
      }
    }
    expect(
      [...new Set(offenders)],
      'Creates stock without saying which variant it is: ' + offenders.join(', '),
    ).toEqual([]);
  });

  it('reads a single product_prices row with a variant filter, never a bare maybeSingle', () => {
    // Two price rows for one product are legal now. `.maybeSingle()` RAISES on multiple rows, so
    // an unfiltered single-row read is not merely imprecise — it breaks the screen the first time
    // anybody uses the feature.
    const offenders: string[] = [];
    for (const f of SOURCES) {
      const needle = `.from('product_prices')`;
      let from = 0;
      for (;;) {
        const i = f.text.indexOf(needle, from);
        if (i < 0) break;
        from = i + needle.length;
        const stmt = statementAt(f.text, i);
        const single = stmt.includes('.maybeSingle(') || stmt.includes('.single(');
        if (single && !stmt.includes('variant_key')) offenders.push(f.path);
      }
    }
    expect(
      [...new Set(offenders)],
      'Single-row price read with no variant filter — raises once a variant price exists: '
        + offenders.join(', '),
    ).toEqual([]);
  });
});

describe('formatVariantKey — display only, and never the field names', () => {
  it('renders values, joined', () => {
    expect(formatVariantKey('available_sizes=60x60;color=nero')).toBe('60x60 · nero');
    expect(formatVariantKey('finish=matte')).toBe('matte');
  });

  it('is null for the row that applies to any variant', () => {
    expect(formatVariantKey(null)).toBeNull();
    expect(formatVariantKey('')).toBeNull();
    expect(formatVariantKey(undefined)).toBeNull();
  });

  it('never leaks a registry field name into the UI', () => {
    // The names a user sees are `label_by_category` and differ per category; spelling them here
    // would be the hardcoded label map #368 was about.
    const out = formatVariantKey(variantKey({ available_sizes: '60x60', body_material: 'rattan' }));
    expect(out).not.toContain('available_sizes');
    expect(out).not.toContain('body_material');
    expect(out).toBe('60x60 · rattan');
  });

  it('survives a value containing the separator characters', () => {
    // Operator-authored values are not sanitised, and the display must not throw or truncate.
    expect(formatVariantKey('color=blue=green')).toBe('blue=green');
  });
});

describe('availabilityKey — one key per (product, variant) and no collisions', () => {
  it('separates a chosen variant from the product-wide lookup', () => {
    expect(availabilityKey('p1', 'color=nero')).not.toBe(availabilityKey('p1', null));
  });

  it('does not collide when a variant value could forge a separator', () => {
    // A plain string join is how two different pairs end up on one key: the variant key is
    // operator-authored text, so any separator is a character it may itself contain.
    expect(availabilityKey('a', 'b')).not.toBe(availabilityKey('a"', 'b'));
    expect(availabilityKey('p1', 'x')).not.toBe(availabilityKey('p1x', null));
  });

  it('is stable for the same pair', () => {
    expect(availabilityKey('p1', 'color=nero')).toBe(availabilityKey('p1', 'color=nero'));
    expect(availabilityKey('p1', undefined)).toBe(availabilityKey('p1', null));
  });
});

/** Phase 6 — the customer's copy shows what they chose. */
describe('#374 Phase 6 — document renderers print the whole variant', () => {
  const RENDERERS = [
    'supabase/functions/generate-quote-pdf/index.ts',
    'supabase/functions/generate-quote-pdf/data-fetcher.ts',
    'supabase/functions/finance-invoice-pdf/index.ts',
    'supabase/functions/quote-public-share/index.ts',
  ];

  it('each renderer derives the variant rather than re-joining two columns', () => {
    const missing = RENDERERS.filter((rel) => {
      let text: string;
      try {
        text = blankComments(readFileSync(join(ROOT, rel), 'utf8'));
      } catch {
        return true; // a renderer that moved must fail loudly, not silently pass
      }
      return !text.includes('variant_label');
    });
    expect(
      missing,
      'Prints only selected_color/selected_size, so a finish or wood species never reaches the '
        + 'page: ' + missing.join(', '),
    ).toEqual([]);
  });

  it('the two projected columns survive as a FALLBACK, not as the source', () => {
    // A legacy line with no attribute map must still print what it always did. The point is that
    // the pair is now the fallback branch, never the only branch.
    const text = blankComments(
      readFileSync(join(ROOT, 'supabase/functions/finance-invoice-pdf/index.ts'), 'utf8'),
    );
    expect(text).toContain('_variant_label');
    expect(text).toContain('selected_color');
  });
});

/** Phase 7 — a variant is chosen, not guessed. */
describe('#374 Phase 7 — no first-of-list variant guess', () => {
  it('AddProductsSheet seeds an axis only when the product offers exactly one value', () => {
    const text = blankComments(
      readFileSync(join(ROOT, 'src/modules/quotes/components/AddProductsSheet.tsx'), 'utf8'),
    );
    expect(text).toContain('sizes.length === 1');
    expect(text).toContain('colors.length === 1');
    expect(
      /(sizes|colors)\.length > 0/.test(text),
      'A `.length > 0` seed is the first-of-list guess this phase removed.',
    ).toBe(false);
  });

  it('NewInvoiceDialog never seeds from the first of several variants', () => {
    const text = blankComments(
      invoiceFormSource((p) => readFileSync(join(ROOT, p), 'utf8')),
    );
    expect(
      text.includes('firstVariant'),
      'An invoice is a fiscal record; pre-answering which colour it bills for is not a default.',
    ).toBe(false);
    expect(text).toContain('soleVariant');
  });
});

/** Phase 8 — one derivation of "the image for this line". */
describe('#374 Phase 8 — the image for a line is derived once', () => {
  const READERS = [
    'src/modules/quotes/services/QuotesService.ts',
    'supabase/functions/generate-quote-pdf/data-fetcher.ts',
  ];

  it('both readers ask the shared resolver for a line thumbnail', () => {
    const missing = READERS.filter((rel) => {
      try {
        return !blankComments(readFileSync(join(ROOT, rel), 'utf8')).includes('get_product_variant_images');
      } catch {
        return true;
      }
    });
    expect(
      missing,
      'Re-derives "the product image" instead of using the one resolver: ' + missing.join(', '),
    ).toEqual([]);
  });

  it('the edge reader passes the RAW attribute map, never a hand-rolled key', () => {
    // Deno has no copy of `variantKey()`, and adding a third twin of the canonicalisation is the
    // drift variantKeyParity.test.ts exists to prevent. SQL canonicalises for that runtime.
    const text = blankComments(
      readFileSync(join(ROOT, 'supabase/functions/generate-quote-pdf/data-fetcher.ts'), 'utf8'),
    );
    expect(text).toContain('attributes: it.selected_attributes');
  });
});
