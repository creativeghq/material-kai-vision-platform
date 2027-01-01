import { type Cell, type SkuColumn, type SkuTable, formatCell, normaliseLabel } from './productSkuTable';

export type RangeKind = 'items' | 'decors' | 'pieces';

/** Columns that tell one version from another. Codes, packing and provenance stay in the full table. */
const SPEC_HEADER = /^(type|piece|part|decor|collection|size\b.*|finish|surface|look|body|edge|thickness\b.*|slip rating|shade variation|colours)$/i;

export interface RangeGroup {
  cells: Cell[];
  colours: string[];
}

export interface GroupedRange {
  columns: SkuColumn[];
  hasColours: boolean;
  groups: RangeGroup[];
}

export interface RangeColour {
  name: string;
  hex: string | null;
  photo: string | null;
  sizes: string[];
  finishes: string[];
}

export interface RangePhoto {
  url: string;
  colour: string | null;
  shotType: string | null;
}

export interface ProductRange {
  items: SkuTable[];
  decors: SkuTable[];
  pieces: SkuTable[];
  others: SkuTable[];
}

const has = (t: SkuTable, header: RegExp) => t.columns.some(c => header.test(c.header));

export function rangeKindOf(t: SkuTable): RangeKind | null {
  if (t.kind) return t.kind;
  if (has(t, /^decor$/i)) return 'decors';
  if (has(t, /^piece$/i)) return 'pieces';
  return t.columns.some(c => c.role === 'colour') && t.columns.some(c => c.role === 'size') ? 'items' : null;
}

export function splitRange(tables: SkuTable[]): ProductRange {
  const out: ProductRange = { items: [], decors: [], pieces: [], others: [] };
  for (const t of tables) out[rangeKindOf(t) ?? 'others'].push(t);
  return out.items.length > 0 ? out : { items: [], decors: [], pieces: [], others: tables };
}

/** One line per version, with the colours it is made in gathered together. `colour` narrows it to one. */
export function groupRange(table: SkuTable, colour = ''): GroupedRange {
  const colourCol = table.columns.find(c => c.role === 'colour');
  const columns = table.columns.filter(c => SPEC_HEADER.test(c.header) && table.rows.some(r => r[c.index] !== null));
  const groups = new Map<string, RangeGroup>();
  for (const r of table.rows) {
    const name = colourCol ? r[colourCol.index] : null;
    if (colour && normaliseLabel(name) !== normaliseLabel(colour)) continue;
    const cells = columns.map(c => r[c.index]);
    const key = JSON.stringify(cells);
    const group = groups.get(key) ?? { cells, colours: [] };
    if (name !== null && !group.colours.includes(formatCell(name))) group.colours.push(formatCell(name));
    groups.set(key, group);
  }
  return { columns, hasColours: Boolean(colourCol), groups: [...groups.values()] };
}

export interface RangePiece {
  name: string;
  size: string | null;
  colours: string[];
}

const words = (v: string): string =>
  v.replace(/_/g, ' ').replace(/(^|\s)([a-z])/g, (_, gap: string, c: string) => gap + c.toUpperCase());

export function rangePieces(table: SkuTable): RangePiece[] {
  const { columns, groups } = groupRange(table);
  const at = (re: RegExp) => columns.findIndex(c => re.test(c.header));
  const [nameAt, sizeAt, listAt] = [at(/^(piece|part)$/i), at(/^size/i), at(/^colours$/i)];
  return groups.map(g => ({
    name: nameAt < 0 ? table.title : words(formatCell(g.cells[nameAt])),
    size: sizeAt < 0 || g.cells[sizeAt] === null ? null : formatCell(g.cells[sizeAt]),
    colours: listAt < 0 || g.cells[listAt] === null ? g.colours.map(words) : [formatCell(g.cells[listAt])],
  }));
}

const PHOTO_RANK = ['swatch', 'detail'];

const photoFor = (photos: RangePhoto[], name: string): string | null => {
  const mine = photos.filter(p => normaliseLabel(p.colour) === normaliseLabel(name));
  for (const shot of PHOTO_RANK) {
    const hit = mine.find(p => p.shotType === shot);
    if (hit) return hit.url;
  }
  return null;
};

export function rangeColours(tables: SkuTable[], hexByName: Record<string, string>, photos: RangePhoto[], known: string[] = []): RangeColour[] {
  const out = new Map<string, RangeColour>();
  const words = new Set<string>();
  for (const t of tables) {
    const colourCol = t.columns.find(c => c.role === 'colour');
    const sizeCol = t.columns.find(c => c.role === 'size');
    const finishCol = t.columns.find(c => /^(finish|surface)$/i.test(c.header));
    if (!colourCol) continue;
    for (const r of t.rows) {
      const value = r[colourCol.index];
      if (value === null) continue;
      const name = formatCell(value);
      const key = normaliseLabel(name);
      const entry = out.get(key) ?? { name, hex: hexByName[key] ?? null, photo: photoFor(photos, name), sizes: [], finishes: [] };
      const size = sizeCol ? r[sizeCol.index] : null;
      const finish = finishCol ? r[finishCol.index] : null;
      if (size !== null && !entry.sizes.includes(formatCell(size))) entry.sizes.push(formatCell(size));
      if (finish !== null && !entry.finishes.includes(formatCell(finish))) entry.finishes.push(formatCell(finish));
      out.set(key, entry);
    }
  }
  for (const t of tables) {
    for (const c of t.columns.filter(c => c.role === 'colour' || /^decor$/i.test(c.header))) {
      for (const r of t.rows) if (r[c.index] !== null) normaliseLabel(formatCell(r[c.index])).split(' ').forEach(w => words.add(w));
    }
  }
  for (const name of known) {
    const key = normaliseLabel(name);
    if (!key || out.has(key) || key.split(' ').every(w => words.has(w))) continue;
    out.set(key, { name: name.replace(/(^|\s)\p{Ll}/gu, c => c.toUpperCase()), hex: hexByName[key] ?? null, photo: photoFor(photos, name), sizes: [], finishes: [] });
  }
  return [...out.values()];
}
