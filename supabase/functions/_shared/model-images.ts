import { fetchImageGuarded, type GuardedImage } from './fetch-image.ts';
import { readImageSize } from './image-dimensions.ts';
import { getOptimizedImageUrl } from './imageUrl.generated.ts';

/** Anthropic downscales past ~1568px on the long edge anyway, so sending more is pure cost. */
const MODEL_IMAGE_EDGE = 1568;
const MAX_INLINE_BYTES = 3.5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;

function toDataUrl({ bytes, mimeType }: GuardedImage): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

async function read(url: string): Promise<GuardedImage | null> {
  try {
    return await fetchImageGuarded(url, { maxBytes: MAX_INLINE_BYTES, timeoutMs: FETCH_TIMEOUT_MS });
  } catch (err) {
    console.warn(`[model-images] could not inline ${url}: ${err}`);
    return null;
  }
}

/**
 * Read `url` ourselves and return it as a `data:` URL: the original when it is small enough, else
 * the 1200px copy.
 *
 * Passing an https URL makes the PROVIDER fetch it, and a 2.8MB PNG our own storage serves in
 * 0.3s timed their fetcher out after 45s. Falls back to the URL unchanged, so a failure here
 * can never be worse than the behaviour it replaced.
 */
export async function inlineImageForModel(url: string): Promise<string> {
  if (!url || typeof url !== 'string' || url.startsWith('data:')) return url;

  const original = await read(url);
  const size = original && readImageSize(original.bytes);
  if (original && (!size || Math.max(size.width, size.height) <= MODEL_IMAGE_EDGE)) return toDataUrl(original);

  const smaller = getOptimizedImageUrl(url, 'display');
  const image = (smaller !== url ? await read(smaller) : null) ?? original;
  return image ? toDataUrl(image) : url;
}

export async function inlineImagesForModel(urls: readonly string[]): Promise<string[]> {
  if (!Array.isArray(urls) || urls.length === 0) return [];
  return await Promise.all(urls.map((u) => inlineImageForModel(u)));
}
