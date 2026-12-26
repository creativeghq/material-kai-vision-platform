// Brand-kit faces for still creatives. A glyph the brand face lacks (Greek in Montserrat, Lato) falls back per character.
// deno-lint-ignore-file no-explicit-any
import opentype from 'npm:opentype.js@1.3.4';

import { FONTSOURCE_PINS, brandFontFamilies, fontsourceUrl } from '../creative-studio/creativeVocabulary.generated.ts';

export class BrandFontUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrandFontUnavailable';
  }
}

const cache = new Map<string, Promise<any | null>>();

function load(family: string, subset: string, weight: number): Promise<any | null> {
  const pin = FONTSOURCE_PINS[family];
  const key = `${family}/${subset}/${weight}`;
  if (!pin) return Promise.resolve(null);
  if (!cache.has(key)) {
    const url = fontsourceUrl(family, subset, weight, 'woff');
    cache.set(key, (async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) { await res.body?.cancel(); return null; }
      return opentype.parse(await res.arrayBuffer());
    })().catch(() => {
      cache.delete(key);
      return null;
    }));
  }
  return cache.get(key)!;
}

/** The brand face's subsets, then the fallback's. Throws `BrandFontUnavailable` when nothing loads. */
export async function loadBrandFontChain(fontFamily: string | null | undefined, weight: 400 | 700): Promise<any[]> {
  const families = brandFontFamilies(fontFamily);
  const fonts = await Promise.all(families.flatMap((f) => (FONTSOURCE_PINS[f]?.subsets ?? []).map((s) => load(f, s, weight))));
  const usable = fonts.filter(Boolean);
  if (!usable.length) throw new BrandFontUnavailable(`No face could be loaded for ${fontFamily ?? 'Inter'}.`);
  return usable;
}
