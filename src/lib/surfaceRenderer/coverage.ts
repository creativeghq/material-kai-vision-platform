/**
 * How much of a product a rendered surface takes (#447). Pure maths in centimetres and m².
 *
 * The geometry lives here because the embed computes it in a stranger's browser with no round
 * trip. The MONEY does not: a quote re-derives from the stored inputs, and this number is shown,
 * never trusted.
 */
import { round2 } from '@/utils/decimal';
import type { Pattern } from './patternVocabulary';
import { layPattern } from '@/lib/installation/tilePieces';
import type { TileFormatCm } from './patterns';

/** Areas, not money: a small mosaic piece is a real 0.0025 m² and must not round to nothing. */
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/** Above this the area alone decides, so dragging a slider over a mosaic cannot stall the page. */
const MAX_LAID_PIECES = 10_000;

/** Every piece the layout puts on the surface. Null when there are too many to lay out. */
function piecesTouched(
  widthCm: number, depthCm: number, format: TileFormatCm, groutCm: number,
  pattern: Pattern, rotationDeg: number,
): number | null {
  if ((widthCm * depthCm) / (format.widthCm * format.lengthCm) > MAX_LAID_PIECES) return null;
  return layPattern(
    pattern, format.widthCm * 10, format.lengthCm * 10, groutCm * 10,
    { originX: 0, originZ: 0, rotationDeg }, { x0: 0, z0: 0, x1: widthCm * 10, z1: depthCm * 10 },
  ).length;
}

/** Why a coverage figure is not an order quantity. Each one withholds a number rather than guessing it. */
export type CoverageGap = 'no_format' | 'format_assumed' | 'wastage_not_configured' | 'no_pack_size';

export const COVERAGE_GAP_LABEL: Record<CoverageGap, string> = {
  no_format: 'This product has no recorded size, so nothing can be counted.',
  format_assumed: 'The piece size is assumed, not recorded — confirm it before ordering.',
  wastage_not_configured: 'No cutting allowance is set for this pattern, so the order quantity is unknown.',
  no_pack_size: 'This product has no recorded pack size, so it cannot be counted in boxes.',
};

export interface CoverageInput {
  surfaceWidthCm: number;
  surfaceDepthCm: number;
  /** Null when the product records no size at all. */
  format: TileFormatCm | null;
  /** True when the format came from a default rather than the product. */
  formatAssumed: boolean;
  groutCm: number;
  pattern: Pattern;
  /** The layout turn. A 45 deg herringbone cuts differently from a straight one. */
  rotationDeg?: number;
  /** Pieces in a layout already drawn from another starting point; the order covers at least these. */
  laidPieces?: number;
  /** Null means nobody has set one. It is NOT zero. */
  wastagePercent: number | null;
  m2PerBox: number | null;
}

export interface Coverage {
  surfaceM2: number;
  pieceM2: number | null;
  /** Every piece the rectangle touches — edge cuts counted whole, as an order counts them. */
  piecesNet: number | null;
  wastagePercent: number | null;
  /** Net plus the pattern's cutting allowance. Null while that allowance is unknown. */
  piecesGross: number | null;
  m2Gross: number | null;
  boxes: number | null;
  gaps: CoverageGap[];
  /** Every input was known. Anything less and the figures above are an estimate, not an order. */
  orderable: boolean;
}

export function computeCoverage(input: CoverageInput): Coverage {
  const gaps: CoverageGap[] = [];
  const surfaceM2 = round2((input.surfaceWidthCm * input.surfaceDepthCm) / 10_000);

  if (!input.format || input.format.widthCm <= 0 || input.format.lengthCm <= 0) {
    return {
      surfaceM2, pieceM2: null, piecesNet: null, wastagePercent: input.wastagePercent,
      piecesGross: null, m2Gross: null, boxes: null, gaps: ['no_format'], orderable: false,
    };
  }
  if (input.formatAssumed) gaps.push('format_assumed');

  // Kept EXACT for the multiplication below. Rounding a 5×5 cm mosaic to 0.00 m² first made the
  // order 0 boxes while still reporting itself as orderable.
  const pieceArea = (input.format.widthCm * input.format.lengthCm) / 10_000;
  const pieceM2 = round4(pieceArea);
  // The area is the floor under the layout: square tiles in a plank pattern are drawn two to a piece.
  const byArea = Math.ceil((input.surfaceWidthCm * input.surfaceDepthCm) / (input.format.widthCm * input.format.lengthCm));
  const byLayout = piecesTouched(
    input.surfaceWidthCm, input.surfaceDepthCm, input.format, input.groutCm,
    input.pattern, input.rotationDeg ?? 0,
  );
  const piecesNet = Math.max(byArea, byLayout ?? 0, input.laidPieces ?? 0);

  // A missing allowance withholds the order quantity instead of standing in as zero: laid in
  // herringbone, the net count is short by every diagonal cut, and a short delivery of tile is a
  // second batch in a different tone.
  if (input.wastagePercent === null) gaps.push('wastage_not_configured');
  const piecesGross = input.wastagePercent === null
    ? null
    : Math.ceil(piecesNet * (1 + input.wastagePercent / 100));
  const m2Gross = piecesGross === null ? null : round2(piecesGross * pieceArea);

  if (input.m2PerBox === null || input.m2PerBox <= 0) gaps.push('no_pack_size');
  const boxes = m2Gross === null || input.m2PerBox === null || input.m2PerBox <= 0
    ? null
    : Math.ceil(m2Gross / input.m2PerBox);

  return {
    surfaceM2, pieceM2, piecesNet, wastagePercent: input.wastagePercent,
    piecesGross, m2Gross, boxes, gaps, orderable: gaps.length === 0,
  };
}

/** The pattern a wastage rate is recorded against. Kept separate so a rate is never read off a label. */
export type WastageRates = Partial<Record<Pattern, number>>;

export function wastageFor(rates: WastageRates, pattern: Pattern): number | null {
  const v = rates[pattern];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
