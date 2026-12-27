/** Pure halves of scene-library: which hosts it may fetch, and how a library item is judged against what a room needs. */

export const LIBRARY_HOSTS: ReadonlySet<string> = new Set([
  'api.polyhaven.com', 'dl.polyhaven.org', 'cdn.polyhaven.com',
  'ambientcg.com', 'acg-media.struffelproductions.com', 'acg-download.struffelproductions.com',
  'huggingface.co',
]);
const HF_CDN = '.cdn.hf.co';

export function libraryUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && (LIBRARY_HOSTS.has(u.hostname.toLowerCase()) || u.hostname.toLowerCase().endsWith(HF_CDN)) ? u : null;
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

const APPLIANCES: ReadonlyArray<[string, RegExp]> = [
  ['washing_machine', /washing machine|clothes washer|πλυντηριο ρουχων/], ['microwave', /microwave|μικροκυμ/], ['dishwasher', /dish ?washer|πλυντηριο πιατων/], ['fridge', /fridge|refrigerator|freezer|ψυγει/],
  ['hood', /hood|extractor|chimney|απορροφητηρ/], ['cooker', /cooker|range|stove|κουζινα/], ['oven', /oven|φουρν/],
];

export function applianceKind(label: string): string | null {
  const plain = label.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  return APPLIANCES.find(([, words]) => words.test(plain))?.[0] ?? null;
}

export interface ModelWant { width_mm?: number | null; depth_mm?: number | null; height_mm?: number | null; hex?: string | null; words: string[]; anyHeight?: boolean; style?: string | null }
export interface ModelRow { label: string; width_mm: number; depth_mm: number; height_mm: number; true_size: boolean; main_hex: string | null; styles?: string[] | null }

const MAX_SHAPE = Math.log(1.45);
const MAX_SIZE = Math.log(1.6);
const CLOSE_COLOUR = 24;

export type StyleVerdict = 'agrees' | 'differs' | 'any' | 'not_asked';

export function styleVerdict(style: string | null | undefined, styles: string[] | null | undefined): StyleVerdict {
  if (!style) return 'not_asked';
  if (!styles?.length) return 'any';
  return styles.includes(style) ? 'agrees' : 'differs';
}
const STYLE_SCORE: Record<StyleVerdict, number> = { agrees: 1.5, differs: -2.5, any: 0, not_asked: 0 };

export function styleOfPieces(pieces: Array<string[] | null | undefined>): string | null {
  const votes = new Map<string, { n: number; w: number }>();
  for (const styles of pieces) (styles ?? []).forEach((s, i) => { const v = votes.get(s) ?? { n: 0, w: 0 }; votes.set(s, { n: v.n + 1, w: v.w + (i === 0 ? 2 : 1) }); });
  return [...votes.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].w - a[1].w)[0]?.[0] ?? null;
}

const WALL_FLAT: ReadonlySet<string> = new Set(['artwork', 'mirror']);
export const isFlatKind = (kind: string) => WALL_FLAT.has(kind) || kind === 'rug';

interface Box { width_mm: number; depth_mm: number; height_mm: number }

export function faceOf(kind: string, o: Box): { width_mm: number | null; depth_mm: number | null; height_mm: number | null } {
  if (WALL_FLAT.has(kind) || kind === 'curtain') return { width_mm: o.width_mm, depth_mm: null, height_mm: o.height_mm };
  if (kind === 'rug') return { width_mm: Math.max(o.width_mm, o.depth_mm), depth_mm: Math.min(o.width_mm, o.depth_mm), height_mm: null };
  return o;
}

export interface Placed extends Box { x_mm: number; y_mm: number; rotation_deg: number; elevation_mm: number }

/** A flat piece takes the model's thickness with its back staying on the wall; a guessed picture also takes the model's proportions, about its own centre. */
export function placeFlat(kind: string, o: Placed, m: Box, estimated: boolean): Partial<Placed> {
  if (kind === 'rug') {
    const turn = o.width_mm < o.depth_mm;
    return { height_mm: m.height_mm, ...(turn ? { width_mm: o.depth_mm, depth_mm: o.width_mm, rotation_deg: (o.rotation_deg + 90) % 360 } : {}) };
  }
  if (!WALL_FLAT.has(kind)) return {};
  const back = (o.depth_mm - m.depth_mm) / 2; const a = (o.rotation_deg * Math.PI) / 180;
  const out: Partial<Placed> = { depth_mm: m.depth_mm, x_mm: Math.round(o.x_mm + Math.sin(a) * back), y_mm: Math.round(o.y_mm - Math.cos(a) * back) };
  if (!estimated) return out;
  const k = Math.sqrt((o.width_mm * o.height_mm) / (m.width_mm * m.height_mm)); const h = Math.round(m.height_mm * k);
  return { ...out, width_mm: Math.round(m.width_mm * k), height_mm: h, ...(o.elevation_mm > 50 ? { elevation_mm: Math.max(0, Math.round(o.elevation_mm + (o.height_mm - h) / 2)) } : {}) };
}

export function placeOwn(kind: string, o: Placed, m: Box): Partial<Placed> {
  if (kind === 'rug') return o.width_mm < o.depth_mm !== m.width_mm < m.depth_mm ? { rotation_deg: (o.rotation_deg + 90) % 360 } : {};
  if (kind === 'pendant') return { elevation_mm: Math.max(0, Math.round(o.elevation_mm + o.height_mm - m.height_mm)) };
  const back = (o.depth_mm - m.depth_mm) / 2; const a = (o.rotation_deg * Math.PI) / 180;
  return {
    x_mm: Math.round(o.x_mm + Math.sin(a) * back), y_mm: Math.round(o.y_mm - Math.cos(a) * back),
    ...(WALL_FLAT.has(kind) ? { elevation_mm: Math.max(0, Math.round(o.elevation_mm + (o.height_mm - m.height_mm) / 2)) } : {}),
  };
}

export function ownFirst<T extends { fits: boolean }>(own: T[], free: T[], s: { ready: number; minReady: number; unattended: boolean; list: number }): { candidates: T[]; auto: T | null; retired: boolean } {
  const retired = s.minReady > 0 && s.ready >= s.minReady;
  const fitting = own.filter((c) => c.fits);
  const offered = retired && fitting.length ? [] : free;
  return {
    candidates: [...fitting, ...offered, ...own.filter((c) => !c.fits)].slice(0, s.list), retired,
    auto: fitting[0] ?? (retired && !s.unattended ? null : free.find((c) => c.fits) ?? null),
  };
}

export type MissReason = 'nothing_like_it' | 'no_fit' | 'off_style';

export function missReason(found: number, auto: { style: StyleVerdict } | null): MissReason | null {
  if (!found) return 'nothing_like_it';
  if (!auto) return 'no_fit';
  return auto.style === 'differs' ? 'off_style' : null;
}

export function judgeModel(want: ModelWant, m: ModelRow): { score: number; fits: boolean; colour: 'agrees' | 'differs' | 'unknown' | 'not_asked'; style: StyleVerdict } {
  const pairs: Array<[number | null | undefined, number]> = [[want.width_mm, m.width_mm], [want.depth_mm, m.depth_mm], [want.anyHeight ? null : want.height_mm, m.height_mm]];
  const off = pairs.flatMap(([w, have]) => (w && w > 0 ? [Math.log(w / have)] : []));
  const shape = off.length ? Math.max(...off) - Math.min(...off) : 0;
  const size = off.length && m.true_size ? Math.max(...off.map(Math.abs)) : 0;
  const a = want.hex ? lab(want.hex) : null; const b = m.main_hex ? lab(m.main_hex) : null;
  const gap = a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : null;
  const colour = !a ? 'not_asked' : gap === null ? 'unknown' : gap < CLOSE_COLOUR ? 'agrees' : 'differs';
  const named = new Set(queryWords(m.label));
  const words = want.words.filter((w) => named.has(w)).length;
  const taller = want.anyHeight && want.height_mm && m.true_size ? Math.abs(Math.log(want.height_mm / m.height_mm)) : 0;
  const style = styleVerdict(want.style, m.styles);
  const lead = style === 'agrees' && m.styles?.[0] === want.style ? 1 : 0;
  const score = 10 + STYLE_SCORE[style] + lead - 8 * shape - 4 * size - 4 * taller - Math.min(gap ?? (a ? 40 : 0), 60) / 12 + 0.4 * Math.min(words, 4);
  return { score: Math.round(score * 100) / 100, fits: shape <= MAX_SHAPE && size <= MAX_SIZE, colour, style };
}
