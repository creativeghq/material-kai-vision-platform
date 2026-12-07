// GENERATED MIRROR of src/modules/creative-studio/creativeVocabulary.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const CREATIVE_ASSET_KINDS = ['caption', 'image', 'video'] as const;
export type CreativeAssetKind = typeof CREATIVE_ASSET_KINDS[number];

export const CREATIVE_KIND_ORDER: Record<CreativeAssetKind, number> = { caption: 1, image: 2, video: 3 };

export const CREATIVE_KIND_LABELS: Record<CreativeAssetKind, string> = {
  caption: 'Caption',
  image: 'Image',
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

export const CREATIVE_ASSET_STATUSES = ['planned', 'running', 'rendering', 'done', 'failed', 'skipped'] as const;
export type CreativeAssetStatus = typeof CREATIVE_ASSET_STATUSES[number];

export const CREATIVE_ASSET_STATUS_LABELS: Record<CreativeAssetStatus, string> = {
  planned: 'Planned',
  running: 'Generating',
  rendering: 'Rendering',
  done: 'Done',
  failed: 'Failed',
  skipped: 'Skipped',
};

export const CREATIVE_OPEN_ASSET_STATUSES: readonly CreativeAssetStatus[] = ['planned', 'running', 'rendering'];

export const CREATIVE_PLAN_MAX_ASSETS = 24;

export const BRAND_KIT_FONTS = ['Inter', 'Helvetica', 'Georgia', 'Montserrat', 'Playfair Display', 'Lato', 'Roboto', 'Open Sans'] as const;

export const BRAND_KIT_COLOR_FIELDS = ['primary_color', 'secondary_color', 'accent_color', 'text_color'] as const;
export type BrandKitColorField = typeof BRAND_KIT_COLOR_FIELDS[number];

export const BRAND_KIT_COLOR_LABELS: Record<BrandKitColorField, string> = {
  primary_color: 'Primary Colour',
  secondary_color: 'Secondary Colour',
  accent_color: 'Accent Colour',
  text_color: 'Text Colour',
};

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);

export function derivePlanStatus(statuses: readonly CreativeAssetStatus[]): CreativePlanStatus {
  if (statuses.length === 0) return 'completed';
  if (statuses.some((s) => CREATIVE_OPEN_ASSET_STATUSES.includes(s))) return 'running';
  return statuses.some((s) => s === 'failed') ? 'partially_failed' : 'completed';
}
