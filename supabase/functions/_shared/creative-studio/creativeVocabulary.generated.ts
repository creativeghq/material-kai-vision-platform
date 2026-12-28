// GENERATED MIRROR of src/modules/creative-studio/creativeVocabulary.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const CREATIVE_ASSET_KINDS = ['caption', 'image', 'creative', 'video'] as const;
export type CreativeAssetKind = typeof CREATIVE_ASSET_KINDS[number];

export const CREATIVE_KIND_ORDER: Record<CreativeAssetKind, number> = { caption: 1, image: 2, creative: 3, video: 4 };

export const CREATIVE_KIND_LABELS: Record<CreativeAssetKind, string> = {
  caption: 'Caption',
  image: 'Image',
  creative: 'Branded Creative',
  video: 'Video',
};

export const CREATIVE_ASPECT_RATIOS = ['1:1', '4:5', '9:16', '16:9'] as const;
export type CreativeAspectRatio = typeof CREATIVE_ASPECT_RATIOS[number];

export const CREATIVE_ASPECT_LABELS: Record<CreativeAspectRatio, string> = {
  '1:1': 'Square 1:1',
  '4:5': 'Portrait Feed 4:5',
  '9:16': 'Story / Reel 9:16',
  '16:9': 'Landscape 16:9',
};

export const CREATIVE_FORMAT_PIXELS: Record<CreativeAspectRatio, { width: number; height: number }> = {
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
};

export const CREATIVE_COPY_LIMITS = { headline: 90, subhead: 160, cta: 30, price: 24 } as const;
export type CreativeCopyField = keyof typeof CREATIVE_COPY_LIMITS;

export const CREATIVE_COPY_LABELS: Record<CreativeCopyField, string> = {
  headline: 'Headline',
  subhead: 'Subheading',
  cta: 'Call to Action',
  price: 'Price',
};

export const DEFAULT_CREATIVE_PRESET = 'bottom-gradient';

export const CREATIVE_PLAN_STATUSES = ['draft', 'approved', 'running', 'completed', 'partially_failed', 'cancelled'] as const;
export type CreativePlanStatus = typeof CREATIVE_PLAN_STATUSES[number];

export const CREATIVE_PLAN_STATUS_LABELS: Record<CreativePlanStatus, string> = {
  draft: 'Awaiting Approval',
  approved: 'Approved',
  running: 'Running',
  completed: 'Completed',
  partially_failed: 'Partly Failed',
  cancelled: 'Cancelled',
};

export const CREATIVE_ASSET_STATUSES = ['planned', 'running', 'rendering', 'done', 'failed', 'skipped', 'held'] as const;
export type CreativeAssetStatus = typeof CREATIVE_ASSET_STATUSES[number];

export const CREATIVE_ASSET_STATUS_LABELS: Record<CreativeAssetStatus, string> = {
  planned: 'Planned',
  running: 'Generating',
  rendering: 'Rendering',
  done: 'Done',
  failed: 'Failed',
  skipped: 'Skipped',
  held: 'Held by Review',
};

export const CREATIVE_OPEN_ASSET_STATUSES: readonly CreativeAssetStatus[] = ['planned', 'running', 'rendering'];

export const CREATIVE_PLAN_MAX_ASSETS = 24;

export const BRAND_KIT_FONTS = ['Inter', 'Helvetica', 'Georgia', 'Montserrat', 'Playfair Display', 'Lato', 'Roboto', 'Open Sans'] as const;

export type BrandKitFont = typeof BRAND_KIT_FONTS[number];

/** `greek`: the face that stands in for the Greek letters the brand face does not have. */
export const BRAND_KIT_FONT_SOURCES: Record<BrandKitFont, { fontsource: string; serif: boolean; greek?: string }> = {
  Inter: { fontsource: 'inter', serif: false },
  Helvetica: { fontsource: 'arimo', serif: false },
  Georgia: { fontsource: 'gelasio', serif: true, greek: 'source-serif-4' },
  Montserrat: { fontsource: 'montserrat', serif: false, greek: 'manrope' },
  'Playfair Display': { fontsource: 'playfair-display', serif: true, greek: 'noto-serif-display' },
  Lato: { fontsource: 'lato', serif: false, greek: 'commissioner' },
  Roboto: { fontsource: 'roboto', serif: false },
  'Open Sans': { fontsource: 'open-sans', serif: false },
};

/** Pinned: an npm release never changes, so the preview, the stills and the videos draw the same face. */
export const FONTSOURCE_PINS: Record<string, { version: string; subsets: readonly string[] }> = {
  inter: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  arimo: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  gelasio: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  montserrat: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  'playfair-display': { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  lato: { version: '5.3.1', subsets: ['latin', 'latin-ext'] },
  roboto: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'open-sans': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'noto-serif': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'noto-serif-display': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  'source-serif-4': { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  manrope: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
  commissioner: { version: '5.3.1', subsets: ['latin', 'latin-ext', 'greek'] },
};

/** The brand face first, then the face that has Greek. */
export function brandFontFamilies(font: string | null | undefined, serifByDefault = false): string[] {
  const src = BRAND_KIT_FONT_SOURCES[font as BrandKitFont] ?? (serifByDefault ? null : BRAND_KIT_FONT_SOURCES.Inter);
  if (!src) return ['noto-serif'];
  return src.greek ? [src.fontsource, src.greek] : [src.fontsource];
}

export const fontsourceUrl = (family: string, subset: string, weight: number, format: 'woff' | 'woff2'): string =>
  `https://cdn.jsdelivr.net/npm/@fontsource/${family}@${FONTSOURCE_PINS[family]?.version}/files/${family}-${subset}-${weight}-normal.${format}`;

export const BRAND_KIT_COLOR_FIELDS = ['color_primary', 'color_secondary', 'color_accent', 'color_text'] as const;
export type BrandKitColorField = typeof BRAND_KIT_COLOR_FIELDS[number];

export const BRAND_KIT_COLOR_LABELS: Record<BrandKitColorField, string> = {
  color_primary: 'Primary Colour',
  color_secondary: 'Secondary Colour',
  color_accent: 'Accent Colour',
  color_text: 'Text Colour',
};

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);

export function derivePlanStatus(statuses: readonly CreativeAssetStatus[]): CreativePlanStatus {
  if (statuses.length === 0) return 'completed';
  if (statuses.some((s) => CREATIVE_OPEN_ASSET_STATUSES.includes(s))) return 'running';
  return statuses.some((s) => s === 'failed' || s === 'held') ? 'partially_failed' : 'completed';
}

export const CREATIVE_REVIEW_CODES = [
  'real_person', 'third_party_brand', 'unwanted_text', 'prohibited_content', 'misleading_claim',
  'discriminatory', 'sensitive_targeting', 'unsafe_depiction',
] as const;
export type CreativeReviewCode = typeof CREATIVE_REVIEW_CODES[number];

export const CREATIVE_REVIEW_LABELS: Record<CreativeReviewCode, string> = {
  real_person: 'Real Person',
  third_party_brand: 'Another Brand',
  unwanted_text: 'Text in Image',
  prohibited_content: 'Prohibited Content',
  misleading_claim: 'Misleading Claim',
  discriminatory: 'Discriminatory',
  sensitive_targeting: 'Personal Attribute',
  unsafe_depiction: 'Unsafe Depiction',
};

export const CREATIVE_PLAN_REVIEW_CODES: readonly CreativeReviewCode[] = [
  'real_person', 'third_party_brand', 'prohibited_content', 'misleading_claim', 'discriminatory', 'sensitive_targeting', 'unsafe_depiction',
];

export const CREATIVE_IMAGE_REVIEW_CODES: readonly CreativeReviewCode[] = [
  'real_person', 'third_party_brand', 'unwanted_text', 'prohibited_content', 'discriminatory', 'unsafe_depiction',
];
