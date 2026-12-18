import { HttpError } from './api-logger.ts';

export const WARRANTY_BUCKET = 'pdf-documents';
export const WARRANTY_MAX_BYTES = 5 * 1024 * 1024;
export const CLAIM_PHOTO_MIME = ['image/png', 'image/jpeg', 'image/webp'];

/** Keep a user-supplied filename from escaping its folder or carrying surprises. */
export function safeFilename(name: string): string {
  const base = (name.split(/[\\/]/).pop() || 'document').trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(-80);
  return cleaned || 'document';
}

export function fileBytes(body: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const b64 = String(body.data_base64 ?? '');
  if (!b64) throw new HttpError(400, 'data_base64 is required');
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const bin = atob(b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw new HttpError(400, 'data_base64 is not valid base64');
  }
  if (bytes.byteLength === 0) throw new HttpError(400, 'the file is empty');
  if (bytes.byteLength > WARRANTY_MAX_BYTES) throw new HttpError(400, 'the file is larger than 5 MB');
  return bytes;
}

/** The image type the bytes themselves declare, or null. A customer's `content_type` is never believed. */
export function imageTypeOf(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** A stored path is untrusted input: only an object under this workspace's own warranties prefix is acted on. */
export function warrantyObjectRef(
  row: { document_bucket: string | null; document_path: string | null },
  workspaceId: string,
): { bucket: string; path: string } | null {
  const path = row.document_path;
  if (!path || path.includes('..') || !path.startsWith(`warranties/${workspaceId}/`)) return null;
  if (row.document_bucket && row.document_bucket !== WARRANTY_BUCKET) return null;
  return { bucket: WARRANTY_BUCKET, path };
}
