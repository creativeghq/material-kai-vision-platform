import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buttonCaseFixes, buttonFiles } from '../../scripts/lib/buttonCase.mjs';
import { NAME_SITES, isNameLabel, toTitleCase } from '../../scripts/lib/labelCase.mjs';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  if (name === 'node_modules') return [];
  const path = join(dir, name).replace(/\\/g, '/');
  if (statSync(path).isDirectory()) return walk(path);
  return /\.tsx?$/.test(name) && !/generated|supabase\/types\.ts$|\.d\.ts$/.test(path) ? [path] : [];
});

describe('a name on screen is Title Case', () => {
  it.each([
    ['Product sales income', 'Product Sales Income'],
    ['Other income / profit', 'Other Income / Profit'],
    ['Country of origin', 'Country of Origin'],
    ['Follow-up on', 'Follow-Up On'],
    ['Low text-to-HTML ratio', 'Low Text-to-HTML Ratio'],
    ['Wage-earner withholding (art. 15 §1 L.4172/2013)', 'Wage-Earner Withholding (art. 15 §1 L.4172/2013)'],
    ['Catalog summary (optional)', 'Catalog Summary (optional)'],
    ['myDATA document type', 'myDATA Document Type'],
    ['Net mass (kg)', 'Net Mass (kg)'],
    ['HR — late check-in', 'HR — Late Check-In'],
  ])('%s', (from, to) => {
    expect(toTitleCase(from)).toBe(to);
  });

  it.each([
    'Add product', 'Assess a listing', 'No invoices yet', 'What they asked for', 'Your invoice is ready to send',
    'Most searches find nothing', 'Re-light a room',
  ])('leaves the action or sentence "%s" alone', (text) => {
    expect(isNameLabel(text)).toBe(false);
  });

  it('holds for every label, column, option, tab and section title in the code', () => {
    const offenders: string[] = [];
    for (const file of [...walk('src'), ...walk('supabase/functions')]) {
      const text = readFileSync(file, 'utf8');
      for (const site of NAME_SITES) {
        for (const match of text.matchAll(site)) {
          const label = match[1];
          if (isNameLabel(label) && toTitleCase(label) !== label) {
            offenders.push(`${file}: "${label}" should be "${toTitleCase(label)}"`);
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  }, 300_000);
});

describe('a button is Title Case', () => {
  const said = (jsx: string) => buttonCaseFixes('x.tsx', `const x = ${jsx};`).map((f) => f.to.trim());

  it('reads plain text, a choice, a filled-in value and an action object', () => {
    expect(said('<Button>Save & issue</Button>')).toEqual(['Save & Issue']);
    expect(said("<Button>{busy ? 'Saving' : 'Save all changes'}</Button>")).toEqual(['Save All Changes']);
    expect(said('<Button>Import {n} listings</Button>')).toEqual(['Listings']);
    expect(said("({ label: 'New order', onClick: go })")).toEqual(['New Order']);
    expect(said('<Button>Terms &amp; notes</Button>')).toEqual(['Terms &amp; Notes']);
  });

  it('leaves a sentence, a note in a clickable row and a file type alone', () => {
    expect(said('<Button>What needs me today?</Button>')).toEqual([]);
    expect(said('<button>{name} out of stock</button>')).toEqual([]);
    expect(said('<Button>Download .json</Button>')).toEqual([]);
    expect(said("({ action: 'send', to: address })")).toEqual([]);
  });

  it('holds for every button and menu action in src (fix: node scripts/button-case.mjs --write)', () => {
    const offenders = buttonFiles('src').flatMap((file) => buttonCaseFixes(file, readFileSync(file, 'utf8'))
      .map((f) => `${file}: "${f.from.trim()}" should be "${f.to.trim()}"`));
    expect(offenders, offenders.join('\n')).toEqual([]);
  }, 300_000);
});

describe('a raw value in a Badge renders as its name', () => {
  it.each([
    ['accepted', 'Accepted'],
    ['partially_paid', 'Partially Paid'],
    ['not issued', 'Not Issued'],
    ['waiting on another purchase', 'Waiting on Another Purchase'],
  ])('%s -> %s', async (raw, shown) => {
    const { displayValue } = await import('@/utils/labelCase');
    expect(displayValue(raw)).toBe(shown);
  });

  it.each(['Cancelled at AADE', 'INV-2', 'v2', '12 days', 'kg', 'a@b.com'])('%s is left as written', async (text) => {
    const { displayValue } = await import('@/utils/labelCase');
    expect(displayValue(text)).toBe(text);
  });

  it('the Badge primitive applies it', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/core/ui/badge.tsx'), 'utf8');
    expect(src).toMatch(/typeof children === 'string' \? displayValue\(children\)/);
  });
});
