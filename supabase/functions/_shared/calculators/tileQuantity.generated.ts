// GENERATED MIRROR of src/lib/calculators/tileQuantity.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const TILE_LAYOUTS = ['straight', 'offset', 'diagonal', 'herringbone', 'none'] as const;
export type TileLayout = (typeof TILE_LAYOUTS)[number];

export const TILE_OVERAGE_PCT: Record<TileLayout, number> = {
  straight: 10, offset: 10, diagonal: 15, herringbone: 15, none: 0,
};

export const TILE_LAYOUT_LABELS: Record<TileLayout, string> = {
  straight: 'Straight', offset: 'Offset', diagonal: 'Diagonal', herringbone: 'Herringbone', none: 'No Overage',
};

export const TILE_MAX_OVERAGE_PCT = 100;

export interface TileSize {
  widthCm: number;
  lengthCm: number;
  hexagon?: boolean;
}

export interface TilePriceBand {
  low: number;
  high: number;
  currency: string;
}

export interface TileQuantityInput {
  size: TileSize;
  areaM2?: number | null;
  pieces?: number | null;
  overagePct: number;
  price?: TilePriceBand | null;
}

export interface TileQuantityResult {
  size: TileSize;
  pieceM2: number;
  piecesPerM2: number;
  netM2: number;
  overagePct: number;
  pieces: number;
  orderM2: number;
  price: TilePriceBand | null;
  totalLow: number | null;
  totalHigh: number | null;
}

const positive = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** A hexagon covers three quarters of the box its two dimensions describe. */
export function tilePieceM2({ widthCm, lengthCm, hexagon }: TileSize): number {
  return (widthCm * lengthCm * (hexagon ? 0.75 : 1)) / 10_000;
}

export function layoutsForSize({ widthCm, lengthCm, hexagon }: TileSize): TileLayout[] {
  if (hexagon) return ['straight', 'none'];
  const long = Math.max(widthCm, lengthCm);
  const ratio = long / Math.min(widthCm, lengthCm);
  if (long >= 200) return ['straight', 'none'];
  return TILE_LAYOUTS.filter((l) => (l === 'herringbone' ? ratio >= 2 : l === 'diagonal' ? ratio < 3 : true));
}

export function parseTileSizes(raw: string | null | undefined): TileSize[] {
  return (raw ?? '').split(/[;,]\s*/).flatMap((part) => {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(hex)?$/i);
    const widthCm = Number(m?.[1]);
    const lengthCm = Number(m?.[2]);
    if (!m || !positive(widthCm) || !positive(lengthCm)) return [];
    return [m[3] ? { widthCm, lengthCm, hexagon: true } : { widthCm, lengthCm }];
  });
}

export function tilePriceBand(low: number, high?: number | null, currency = 'EUR'): TilePriceBand | null {
  if (!positive(low)) return null;
  return { low, high: positive(high) && high > low ? high : low, currency };
}

export function computeTileQuantity(input: TileQuantityInput): TileQuantityResult | null {
  const { size, overagePct, price = null } = input;
  if (!positive(size.widthCm) || !positive(size.lengthCm)) return null;
  if (!Number.isFinite(overagePct) || overagePct < 0 || overagePct > TILE_MAX_OVERAGE_PCT) return null;
  const pieceM2 = tilePieceM2(size);
  const netM2 = positive(input.areaM2) ? input.areaM2 : positive(input.pieces) ? input.pieces * pieceM2 : 0;
  if (netM2 <= 0) return null;
  const pieces = Math.ceil((netM2 * (1 + overagePct / 100)) / pieceM2 - 1e-6);
  const orderM2 = pieces * pieceM2;
  return {
    size, pieceM2, piecesPerM2: 1 / pieceM2, netM2, overagePct, pieces, orderM2, price,
    totalLow: price ? Math.round(orderM2 * price.low) : null,
    totalHigh: price ? Math.round(orderM2 * price.high) : null,
  };
}
