// GENERATED MIRROR of src/lib/labs/heatPump.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/**
 * The one heat-pump performance model. Import-free: `vocab:mirror` copies it to the edge.
 *
 * Fitted on Panasonic and Vaillant EN 14511 sheets, checked on Econset; the published points and the
 * tolerance are in tests/unit/heatPumpModel.test.ts. It describes a typical unit, never a named one.
 */
export const COP_MODEL = {
  /** Share of the Carnot limit a real unit reaches. */
  carnotFraction: 0.42,
  /** A compressor cannot use a smaller lift than this, however mild it is outside. */
  minLiftK: 28,
  frostPenalty: 0.12,
  frostStartC: 7,
  frostFullC: 2,
} as const;

/** Median declared SCOP, EN 14825 average climate, of the models materialshub.gr lists: 80 at 35 °C, 73 at 55 °C. */
const SEASONAL_COP = { at35: 4.7, at55: 3.5 } as const;

const KELVIN = 273.15;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

/** 0 = a dry outdoor coil, 1 = full frosting. */
export function frostShare(outdoorC: number): number {
  const { frostStartC, frostFullC } = COP_MODEL;
  return clamp((frostStartC - outdoorC) / (frostStartC - frostFullC), 0, 1);
}

/** COP at one moment, from the outdoor air and the water the unit has to make. */
export function estimateCop(outdoorC: number, flowC: number): number {
  const lift = Math.max(COP_MODEL.minLiftK, flowC - outdoorC);
  return COP_MODEL.carnotFraction * (1 - COP_MODEL.frostPenalty * frostShare(outdoorC)) * ((flowC + KELVIN) / lift);
}

/** COP over a whole heating season, for running costs. Straight line between the two declared points. */
export function seasonalCop(flowC: number): number {
  const perK = (SEASONAL_COP.at55 - SEASONAL_COP.at35) / 20;
  return round(SEASONAL_COP.at35 + perK * (clamp(flowC, 35, 65) - 35), 1);
}

export interface HeatPumpLabInput {
  outdoorC: number;
  roomC: number;
  flowC: number;
  /** Heat the building loses per degree between inside and outside, W/K. */
  heatLossWPerK: number;
}

export interface HeatPumpLabResult {
  cop: number;
  heatKW: number;
  electricKW: number;
  /** Heat taken from the outdoor air, kW. */
  airKW: number;
  liftK: number;
  frost: number;
}

export function computeHeatPumpLab(input: HeatPumpLabInput): HeatPumpLabResult {
  const cop = estimateCop(input.outdoorC, input.flowC);
  const heat = (Math.max(0, input.roomC - input.outdoorC) * Math.max(0, input.heatLossWPerK)) / 1000;
  const heatKW = round(heat, 1);
  const electricKW = round(heat / cop, 1);
  return {
    cop: round(cop, 1),
    heatKW,
    electricKW,
    airKW: round(heatKW - electricKW, 1),
    liftK: round(input.flowC - input.outdoorC, 0),
    frost: frostShare(input.outdoorC),
  };
}
