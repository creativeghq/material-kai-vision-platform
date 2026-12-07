// Brand-kit faces for raster creatives (Creative Studio overlay), parsed with opentype.js.
// Each family is pinned to one published @fontsource version: npm releases are immutable, so a
// mirror cannot drift to another font under the same name. A glyph the brand face lacks (Greek in
// Montserrat, Lato, Playfair, Gelasio) falls back per character to Inter or Noto Serif.
// deno-lint-ignore-file no-explicit-any
import opentype from 'npm:opentype.js@1.3.4';

import { BRAND_KIT_FONT_SOURCES, type BrandKitFont } from '../creative-studio/creativeVocabulary.generated.ts';

const FONTSOURCE: Record<string, { version: string; subsets: readonly string[] }> = {
  inter: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  arimo: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  gelasio: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  montserrat: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  'playfair-display': { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  lato: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  roboto: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'open-sans': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'noto-serif': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
};

export class BrandFontUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrandFontUnavailable';
  }
}

const cache = new Map<string, Promise<any | null>>();

function load(family: string, subset: string, weight: number): Promise<any | null> {
  const pin = FONTSOURCE[family];
  const key = `${family}/${subset}/${weight}`;
  if (!pin) return Promise.resolve(null);
  if (!cache.has(key)) {
    const url = `https://cdn.jsdelivr.net/npm/@fontsource/${family}@${pin.version}/files/${family}-${subset}-${weight}-normal.woff`;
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
  const src = BRAND_KIT_FONT_SOURCES[(fontFamily ?? 'Inter') as BrandKitFont] ?? BRAND_KIT_FONT_SOURCES.Inter;
  const fallback = src.serif ? 'noto-serif' : 'inter';
  const families = src.fontsource === fallback ? [fallback] : [src.fontsource, fallback];
  const fonts = await Promise.all(families.flatMap((f) => (FONTSOURCE[f]?.subsets ?? []).map((s) => load(f, s, weight))));
  const usable = fonts.filter(Boolean);
  if (!usable.length) throw new BrandFontUnavailable(`No face could be loaded for ${fontFamily ?? 'Inter'}.`);
  return usable;
}
