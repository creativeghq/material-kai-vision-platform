/** Reads of data shapes that no longer exist return undefined silently — this catches them. */
import { describe, it, expect } from 'vitest';
import { sourceIndex, posix } from '../helpers/sourceIndex';
import { RETIRED_FIELD_NAMES } from '../../src/config/retiredFieldNames';

const INDEX = sourceIndex({
  roots: ['src', 'supabase/functions'],
  exclude: ['_generated', '.deno', 'types.ts'],
  filter: (p) =>
    !p.endsWith('.generated.ts') &&
    !p.endsWith('src/config/retiredFieldNames.ts') &&
    // Maps incoming feed headers TO canonical keys: a translator, not a read.
    !p.endsWith('xml-field-dictionary.ts'),
});

/** A legacy read is fine when the current key is read within this many lines (a fallback chain). */
const WINDOW = 4;

/** Shrink-only. `file:retiredKey` → why the read is not a product field. */
const NOT_PRODUCT_FIELDS: Record<string, string> = {
  'src/components/Admin/MaterialsData/ImagesTab.tsx:width': "an image's own pixel size, not the product field",
};

interface Hit { file: string; line: number; text: string; key: string }

function scan(pattern: RegExp, current: (key: string) => RegExp | null): Hit[] {
  const out: Hit[] = [];
  for (const [abs, src] of INDEX.blanked()) {
    if (!pattern.test(src)) continue;
    const file = posix(abs);
    const lines = src.split('\n');
    lines.forEach((text, i) => {
      const m = pattern.exec(text);
      if (!m) return;
      const key = m.groups?.key ?? m.groups?.key2 ?? '';
      const fallback = current(key);
      if (fallback) {
        const around = lines.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).join('\n').replace(m[0], '');
        if (fallback.test(around)) return;
      }
      out.push({ file, line: i + 1, text: text.trim().slice(0, 140), key });
    });
  }
  return out;
}

const show = (hits: Hit[]) => hits.map((h) => `${h.file}:${h.line}: ${h.text}`);

describe('legacy data-shape reads', () => {
  it('reads vision_analysis as schema v3, never the v1 {primary, secondary, confidence} objects', () => {
    const V1 = /vision_analysis\??\.(?:(?:colors|finish|style|patterns|material_type)\??\.(?:primary|secondary|confidence)\b|(?:patterns|technical_specs|quality_assessment|properties)\b)/;
    expect(show(scan(V1, () => null))).toEqual([]);
  });

  it('never reads a retired product key unless the canonical key is read beside it', () => {
    const map = new Map(
      Object.entries(RETIRED_FIELD_NAMES).filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
    const keys = [...map.keys()].join('|');
    const READ = new RegExp(`\\b(?:metadata|attributes)\\??(?:\\.(?<key>${keys})\\b|\\[['"](?<key2>${keys})['"]\\])`);
    const hits = scan(READ, (key) => new RegExp(`\\b${map.get(key)}\\b`))
      .filter((h) => !NOT_PRODUCT_FIELDS[`${h.file}:${h.key}`]);
    expect(show(hits)).toEqual([]);
  });

  it('never reads product metadata through a section object that no product carries', () => {
    const SECTION = /\bmetadata\??\.(?:design|commercial|performance|compliance)\??\.(?<key>\w+)/;
    expect(show(scan(SECTION, (key) => new RegExp(`\\bmetadata\\??\\.${key}\\b`)))).toEqual([]);
  });

  it('keeps every allowlist entry live', () => {
    const stale = Object.keys(NOT_PRODUCT_FIELDS).filter((entry) => {
      const [file, key] = entry.split(/:(?=[^:]+$)/);
      const src = INDEX.blanked().find(([abs]) => posix(abs) === file)?.[1] ?? '';
      return !new RegExp(`\\bmetadata\\??\\.${key}\\b`).test(src);
    });
    expect(stale).toEqual([]);
  });
});
