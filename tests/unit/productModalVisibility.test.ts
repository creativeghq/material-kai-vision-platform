/** Who sees what on the product record. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PERSONA_CAPABILITIES, personaCan, type Persona } from '@/auth/capabilities';
import { productDetailSource } from '../helpers/productDetailSource';


/** The gates as the modal defines them, restated here so drift is visible. */
const sees = (p: Persona) => ({
  stock: personaCan(p, 'warehouse.manage'),
  availability: personaCan(p, 'warehouse.manage') || personaCan(p, 'sales.portal'),
  cost: personaCan(p, 'pricing.manage') || personaCan(p, 'sales.team.view'),
  fiscal: personaCan(p, 'pricing.manage') || personaCan(p, 'warehouse.manage') || personaCan(p, 'finance.manage'),
});

describe('product modal — internal surfaces by persona', () => {
  it('the business owner personas see everything', () => {
    for (const p of ['operator', 'dealer', 'architect'] as Persona[]) {
      expect(sees(p), p).toEqual({ stock: true, availability: true, cost: true, fiscal: true });
    }
  });

  it('staff run the warehouse and invoicing, but never see cost', () => {
    // `staff` deliberately has no pricing.manage — "team members run day-to-day but don't
    // administer the node". Cost is margin backwards, so it stays with the owners.
    expect(sees('staff')).toEqual({ stock: true, availability: true, cost: false, fiscal: true });
  });

  it('warehouse staff get stock and the fiscal fields they set at intake — nothing else', () => {
    expect(sees('warehouse_staff')).toEqual({ stock: true, availability: true, cost: false, fiscal: true });
  });

  it('a sales rep learns whether it is in stock, and no more', () => {
    expect(sees('sales')).toEqual({ stock: false, availability: true, cost: false, fiscal: false });
  });

  it('a sales manager additionally carries cost, because margin is their job', () => {
    expect(sees('sales_manager')).toEqual({ stock: false, availability: true, cost: true, fiscal: false });
  });

  it('the accountant sees fiscal identity only — not stock, not cost', () => {
    expect(sees('accountant')).toEqual({ stock: false, availability: false, cost: false, fiscal: true });
  });

  it.each(['guest', 'employee', 'hr_staff', 'hr_manager', 'marketing_staff', 'realestate_agent'] as Persona[])(
    '%s sees no internal product data at all',
    (persona) => {
      expect(sees(persona)).toEqual({ stock: false, availability: false, cost: false, fiscal: false });
    },
  );

  it('availability does NOT key off quotes.use', () => {
    // The outsider persona used to hold `quotes.use`, so gating availability on the ability to
    // quote showed stock levels to a customer. It holds nothing now; the gate still must not.
    const modal = productDetailSource((p) => readFileSync(join(process.cwd(), p), 'utf8'));
    expect(modal).not.toMatch(/availability[^\n]*quotes\.use/);
    expect(sees('guest')).toEqual({ stock: false, availability: false, cost: false, fiscal: false });
  });
});

describe('product modal — the gates are still conjunctions with ownership', () => {
  const src = productDetailSource((p) => readFileSync(join(process.cwd(), p), 'utf8'));

  it.each(['canSeeStock', 'canSeeAvailability', 'canSeeCost', 'canSeeFiscal'])(
    '%s requires isOwnProduct',
    (gate) => {
      const line = src.split('\n').find((l) => l.includes(`const ${gate} =`));
      expect(line, `${gate} declaration not found — was it renamed?`).toBeTruthy();
      expect(line, `${gate} must be conjoined with isOwnProduct`).toContain('isOwnProduct');
    },
  );

  it('ownership compares the product against the ACTIVE workspace', () => {
    const decl = src.slice(src.indexOf('const isOwnProduct ='), src.indexOf('const canSeeStock'));
    expect(decl).toContain('activeWorkspaceId');
    expect(decl).toContain('workspace_id');
  });

  it('the stock tab is still behind the paid module gate', () => {
    expect(src).toMatch(/ModuleTabGate[\s\S]{0,120}moduleSlug="stock"/);
  });
});

/** The modal must survive `product === null`. */
describe('product modal — null product is a render, not a crash', () => {
  const src = productDetailSource((p) => readFileSync(join(process.cwd(), p), 'utf8'));
  const GUARD = 'if (!state.product) return null;';
  const BODY_OPEN = '}: ProductDetailModalProps) {';

  /** Comments and string/template literals blanked in place, so prose mentioning "product" and
   *  braces inside literals cannot trip the scan. Length is preserved to keep line numbers honest. */
  const blankNoise = (s: string): string => {
    const out = s.split('');
    let state: 'code' | 'line' | 'block' | "'" | '"' | '`' = 'code';
    for (let i = 0; i < s.length; i++) {
      const c = s[i], d = s[i + 1];
      const blank = () => { if (c !== '\n') out[i] = ' '; };
      if (state === 'code') {
        if (c === '/' && d === '/') { state = 'line'; out[i] = out[i + 1] = ' '; i++; }
        else if (c === '/' && d === '*') { state = 'block'; out[i] = out[i + 1] = ' '; i++; }
        else if (c === "'" || c === '"' || c === '`') { state = c; out[i] = ' '; }
      } else if (state === 'line') {
        if (c === '\n') state = 'code'; else blank();
      } else if (state === 'block') {
        blank();
        if (c === '*' && d === '/') { out[i + 1] = ' '; state = 'code'; i++; }
      } else {
        if (c === '\\') { out[i] = ' '; if (d !== '\n') out[i + 1] = ' '; i++; }
        else { blank(); if (c === state) state = 'code'; }
      }
    }
    return out.join('');
  };

  it('the guard runs before any top-level use of the prop', () => {
    const bodyOpen = src.indexOf(BODY_OPEN, src.indexOf('export function useProductState'));
    const guardAt = src.indexOf('\n  return {', bodyOpen);
    expect(bodyOpen, 'hook signature not found — was it renamed?').toBeGreaterThan(-1);
    expect(guardAt).toBeGreaterThan(bodyOpen);
    const shell = src.slice(src.indexOf('export const ProductDetailModal'));
    expect(shell.indexOf(GUARD), `"${GUARD}" not found — the null guard must stay verbatim`).toBeGreaterThan(-1);
    expect(shell.indexOf('buildProductDetail({')).toBeGreaterThan(shell.indexOf(GUARD));

    const start = bodyOpen + BODY_OPEN.length;
    const region = blankNoise(src.slice(start, guardAt));

    // Brace depth 0 == a statement in the component body itself, not inside a hook or callback.
    const depthAt = (upTo: number): number => {
      let depth = 0;
      for (const ch of region.slice(0, upTo)) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      return depth;
    };

    const offenders: string[] = [];
    for (const m of region.matchAll(/\bproduct\b/g)) {
      const at = m.index!;
      if (depthAt(at) !== 0) continue;                            // nested — carries its own guard
      const after = region.slice(at + 'product'.length, at + 'product'.length + 2);
      const before = region.slice(Math.max(0, at - 1), at);
      if (after.startsWith('?.') || before === '!') continue;      // optional read / null check
      if (/\bconst\s+$/.test(region.slice(Math.max(0, at - 8), at))) continue;
      offenders.push(`line ${src.slice(0, start + at).split('\n').length}`);
    }

    expect(
      offenders,
      `top-level dereference of a possibly-null \`product\` above "${GUARD}" at ${offenders.join(', ')} — ` +
        'move it below the guard (see the "Who sees what" block)',
    ).toEqual([]);
  });
});
