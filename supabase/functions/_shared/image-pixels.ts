import jpeg from 'npm:jpeg-js@0.4.4';
import { Buffer } from 'node:buffer';
import { PNG } from 'npm:pngjs@7.0.0';

interface Raster { width: number; height: number; data: Uint8Array }
/** pngjs ships without types for its synchronous half. */
export const pngSync = (PNG as unknown as { sync: { read(b: Uint8Array): Raster; write(r: Raster): Uint8Array } }).sync;

/** RGBA pixels of a JPEG or PNG; null for any other format or a damaged file. */
export function decodePixels(bytes: Uint8Array): Uint8Array | null {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 96, maxResolutionInMP: 12 }).data as Uint8Array;
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint32(16) * view.getUint32(20) > 12_000_000) return null;
      return new Uint8Array(pngSync.read(Buffer.from(bytes)).data);
    }
  } catch (err) {
    console.warn('[image-pixels] decode failed:', err instanceof Error ? err.message : err);
  }
  return null;
}
