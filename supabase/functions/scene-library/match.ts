/** Pure halves of scene-library: which hosts it may fetch, how a library item is judged against what a room needs, and GLB packing. */

export const LIBRARY_HOSTS: ReadonlySet<string> = new Set([
  'api.polyhaven.com', 'dl.polyhaven.org', 'cdn.polyhaven.com',
  'ambientcg.com', 'acg-media.struffelproductions.com', 'acg-download.struffelproductions.com',
]);

export function libraryUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && LIBRARY_HOSTS.has(u.hostname.toLowerCase()) ? u : null;
  } catch {
    return null;
  }
}

export interface LibraryTarget { productId: string | null; objectProductId?: string | null; objectHasCatalogueModel?: boolean }

/** The catalogue always wins: a library item never replaces a real catalogue material or model. Null means the library may be used. */
export function catalogueRefusal(kind: 'surface' | 'finish' | 'object', t: LibraryTarget): string | null {
  if (t.productId) return 'This already has a catalogue material, which always wins over a library one.';
  if (kind === 'finish' && t.objectProductId) return 'This piece is a catalogue product; its own material is used.';
  if (kind === 'object' && t.objectHasCatalogueModel) return 'This piece is a catalogue product with its own 3D model, which is used as it is.';
  return null;
}

function hsl(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const hi = Math.max(r, g, b); const lo = Math.min(r, g, b); const l = (hi + lo) / 2; const span = hi - lo;
  if (span < 1e-6) return [0, 0, l];
  const s = span / (1 - Math.abs(2 * l - 1));
  const h = hi === r ? 60 * (((g - b) / span) % 6) : hi === g ? 60 * ((b - r) / span + 2) : 60 * ((r - g) / span + 4);
  return [(h + 360) % 360, s, l];
}

/** The colour words a library would tag a colour with. */
export function colourWords(hex: string | null | undefined): string[] {
  const c = hex ? hsl(hex) : null;
  if (!c) return [];
  const [h, s, l] = c;
  if (l >= 0.86 && s < 0.35) return ['white', 'cream', 'light'];
  if (l <= 0.16) return ['black', 'dark'];
  if (s < 0.14) return l > 0.6 ? ['grey', 'gray', 'light', 'white'] : ['grey', 'gray', 'dark'];
  if (h < 15 || h >= 345) return ['red'];
  if (h < 50) return l < 0.5 ? ['brown', 'dark'] : s < 0.45 ? ['beige', 'brown', 'cream', 'tan'] : ['orange', 'brown'];
  if (h < 70) return ['yellow', 'beige'];
  if (h < 170) return ['green'];
  if (h < 260) return ['blue'];
  return ['purple', 'pink'];
}

function rgbDistance(a: string, b: string): number {
  const p = (h: string) => { const n = Number.parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const [x, y] = [p(a), p(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

export interface LibraryWant { words: string[]; category: string[]; hex?: string | null }
export interface LibraryCandidate { name: string; tags: string[]; categories: string[]; colours?: string[] }

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').trim();

export function queryWords(text: string): string[] {
  return [...new Set(norm(text).split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))].slice(0, 12);
}
const STOP = new Set(['the', 'and', 'with', 'for', 'colour', 'color', 'finish', 'material', 'seat', 'seater']);

/** A candidate CLEARLY fits only when its category agrees and, where a colour is wanted, its colour agrees too. */
export function judge(want: LibraryWant, c: LibraryCandidate): { score: number; fits: boolean; colour: 'agrees' | 'differs' | 'unknown' | 'not_asked' } {
  const hay = new Set([...queryWords(c.name), ...c.tags.flatMap(queryWords), ...c.categories.flatMap(queryWords)]);
  const words = want.words.filter((w) => hay.has(w)).length;
  const category = !want.category.length || want.category.some((w) => hay.has(w));
  let colour: 'agrees' | 'differs' | 'unknown' | 'not_asked' = 'not_asked';
  if (want.hex) {
    if (c.colours?.length) colour = Math.min(...c.colours.map((h) => rgbDistance(`#${h.replace('#', '')}`, want.hex!))) < 70 ? 'agrees' : 'differs';
    else {
      const named = colourWords(want.hex);
      const tagged = ['white', 'cream', 'black', 'grey', 'gray', 'brown', 'beige', 'tan', 'orange', 'red', 'yellow', 'green', 'blue', 'purple', 'pink'].filter((w) => hay.has(w));
      colour = !tagged.length ? 'unknown' : tagged.some((w) => named.includes(w)) ? 'agrees' : 'differs';
    }
  }
  const score = words + (category ? 2 : 0) + (colour === 'agrees' ? 2 : colour === 'differs' ? -2 : 0);
  return { score, fits: category && words > 0 && (colour === 'agrees' || colour === 'not_asked'), colour };
}

interface Gltf { buffers?: Array<{ uri?: string; byteLength: number }>; bufferViews?: Array<Record<string, unknown>>; images?: Array<{ uri?: string; mimeType?: string; bufferView?: number; name?: string }>; [k: string]: unknown }

const pad4 = (n: number) => (n + 3) & ~3;

/** One self-contained GLB from a .gltf, its single .bin and its image files (looked up by the uri written in the .gltf). */
export function packGlb(gltf: Gltf, files: Map<string, Uint8Array>): Uint8Array {
  const json: Gltf = JSON.parse(JSON.stringify(gltf));
  if ((json.buffers ?? []).length !== 1 || !json.buffers![0].uri) throw new Error('The model does not have exactly one external buffer.');
  const bin = files.get(json.buffers![0].uri!);
  if (!bin) throw new Error(`The model buffer ${json.buffers![0].uri} was not downloaded.`);
  const parts: Uint8Array[] = [bin];
  let offset = pad4(bin.byteLength);
  json.bufferViews ??= [];
  for (const img of json.images ?? []) {
    if (!img.uri) continue;
    const bytes = files.get(img.uri);
    if (!bytes) throw new Error(`The model texture ${img.uri} was not downloaded.`);
    const mime = /\.png$/i.test(img.uri) ? 'image/png' : 'image/jpeg';
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength });
    img.bufferView = json.bufferViews.length - 1;
    img.mimeType = mime;
    delete img.uri;
    parts.push(bytes);
    offset = pad4(offset + bytes.byteLength);
  }
  json.buffers = [{ byteLength: offset }];
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(text.byteLength);
  const total = 12 + 8 + jsonLen + 8 + offset;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true); view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20); out.fill(0x20, 20 + text.byteLength, 20 + jsonLen);
  const binStart = 20 + jsonLen;
  view.setUint32(binStart, offset, true); view.setUint32(binStart + 4, 0x004e4942, true);
  let at = binStart + 8;
  for (const p of parts) { out.set(p, at); at = pad4(at + p.byteLength); }
  return out;
}

function lab(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047); const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b); const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export const TEXTILE_SLOTS: readonly string[] = ['upholstery', 'bedding', 'fabric'];
export const PALETTE_KINDS: readonly string[] = ['curtain', 'rug', 'artwork'];

/** A cushion's or throw's colour: the room's own soft-furnishing colour that stands furthest from the piece it sits on, never near-black or near-white. */
export function textileAccent(host: string | null | undefined, room: Array<string | null | undefined>): string | null {
  const base = host ? lab(host) : null;
  if (!base) return null;
  let best: string | null = null; let far = 0;
  for (const hex of new Set(room.filter((h): h is string => !!h).map((h) => h.toLowerCase()))) {
    const c = lab(hex);
    if (!c || c[0] < 25 || c[0] > 92 || hex === host!.toLowerCase()) continue;
    const d = Math.hypot(c[0] - base[0], c[1] - base[1], c[2] - base[2]);
    if (d > far) { far = d; best = hex; }
  }
  return best;
}
