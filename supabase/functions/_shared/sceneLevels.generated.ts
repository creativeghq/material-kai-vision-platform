// GENERATED MIRROR of src/lib/scene/levels.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export interface PlanLevel {
  id: string | null;
  level_index: number;
  name: string;
  elevation_mm: number;
  height_mm: number;
}

export const DEFAULT_SLAB_MM = 250;
export const MAX_RISER_MM = 190;

export function riserCount(riseMm: number): number {
  return Math.max(2, Math.ceil(riseMm / MAX_RISER_MM));
}

export function levelName(index: number): string {
  if (index === 0) return 'Ground Floor';
  if (index < 0) return index === -1 ? 'Basement' : `Basement ${-index}`;
  const ord = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'][index - 1];
  return ord ? `${ord} Floor` : `Level ${index}`;
}

export function resolveLevels(rows: PlanLevel[], usedIndexes: number[], defaultHeightMm: number): PlanLevel[] {
  const byIndex = new Map<number, PlanLevel>(rows.map((r) => [r.level_index, r]));
  const wanted = [...new Set([0, ...usedIndexes, ...rows.map((r) => r.level_index)])].sort((a, b) => a - b);
  const out: PlanLevel[] = [];
  const zero = wanted.indexOf(0);
  const place = (i: number, below: PlanLevel | null, above: PlanLevel | null): PlanLevel => {
    const index = wanted[i];
    const stored = byIndex.get(index);
    if (stored) return stored;
    if (below) return { id: null, level_index: index, name: levelName(index), elevation_mm: below.elevation_mm + below.height_mm + DEFAULT_SLAB_MM, height_mm: defaultHeightMm };
    if (above) return { id: null, level_index: index, name: levelName(index), elevation_mm: above.elevation_mm - DEFAULT_SLAB_MM - defaultHeightMm, height_mm: defaultHeightMm };
    return { id: null, level_index: index, name: levelName(index), elevation_mm: 0, height_mm: defaultHeightMm };
  };
  const slots: PlanLevel[] = new Array(wanted.length);
  slots[zero] = place(zero, null, null);
  for (let i = zero + 1; i < wanted.length; i++) slots[i] = place(i, slots[i - 1], null);
  for (let i = zero - 1; i >= 0; i--) slots[i] = place(i, null, slots[i + 1]);
  out.push(...slots);
  return out;
}

export function levelAt(levels: PlanLevel[], index: number): PlanLevel {
  return levels.find((l) => l.level_index === index) ?? { id: null, level_index: index, name: levelName(index), elevation_mm: 0, height_mm: levels[0]?.height_mm ?? 2700 };
}

export function nextLevelAbove(levels: PlanLevel[], defaultHeightMm: number): Omit<PlanLevel, 'id'> {
  const top = levels.reduce((a, b) => (b.level_index > a.level_index ? b : a), levels[0]);
  const index = (top?.level_index ?? -1) + 1;
  return {
    level_index: index,
    name: levelName(index),
    elevation_mm: top ? top.elevation_mm + top.height_mm + DEFAULT_SLAB_MM : 0,
    height_mm: top?.height_mm ?? defaultHeightMm,
  };
}

export function slabUnder(levels: PlanLevel[], index: number): number | null {
  const below = levels.filter((l) => l.level_index < index).sort((a, b) => b.level_index - a.level_index)[0];
  if (!below) return null;
  return Math.max(0, levelAt(levels, index).elevation_mm - (below.elevation_mm + below.height_mm));
}

export function polygonAreaM2(outline: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < outline.length; i++) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[(i + 1) % outline.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2 / 1e6;
}

export interface LevelSummary { level: PlanLevel; spaces: number; areaM2: number; ceilingM: number; openToBelowM2: number; outdoorM2: number }

export function levelSummaries(
  levels: PlanLevel[],
  rooms: Array<{ outline: Array<[number, number]>; level_index?: number; floor_void?: boolean; outdoor_kind?: string | null; height_mm: number | null }>,
): LevelSummary[] {
  return levels.map((level) => {
    const all = rooms.filter((r) => (r.level_index ?? 0) === level.level_index && r.outline.length > 2);
    const here = all.filter((r) => !r.outdoor_kind);
    const floored = here.filter((r) => !r.floor_void);
    const heights = floored.map((r) => r.height_mm ?? level.height_mm);
    return {
      level,
      spaces: floored.length,
      areaM2: floored.reduce((s, r) => s + polygonAreaM2(r.outline), 0),
      ceilingM: (heights.length ? Math.max(...heights) : level.height_mm) / 1000,
      openToBelowM2: here.filter((r) => r.floor_void).reduce((s, r) => s + polygonAreaM2(r.outline), 0),
      outdoorM2: all.filter((r) => r.outdoor_kind).reduce((s, r) => s + polygonAreaM2(r.outline), 0),
    };
  });
}
