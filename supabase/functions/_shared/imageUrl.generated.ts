// GENERATED MIRROR of src/utils/imageUrl.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Smaller copies of our stored pictures, made by the app Worker (`cloudflare/app-worker/src/img.js`). */

/** The only sizes that exist. Every picture in every size counts towards Cloudflare's monthly allowance. */
export const IMAGE_PRESETS = {
  /** Small pictures in lists and tables. */
  thumbnail: 256,
  /** Cards and grids. */
  preview: 600,
  /** Large pictures and covers. */
  display: 1200,
} as const;

export type ImagePreset = keyof typeof IMAGE_PRESETS;

const PUBLIC_OBJECT = 'https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/';
const RESIZER = 'https://app.materialshub.gr/img/';

/** The resized address of a public storage picture. Any other address is returned as it is. */
export function getOptimizedImageUrl(url: string | null | undefined, preset: ImagePreset): string {
  if (!url) return '';
  if (!url.startsWith(PUBLIC_OBJECT)) return url;
  return `${RESIZER}${IMAGE_PRESETS[preset]}/${url.slice(PUBLIC_OBJECT.length)}`;
}
