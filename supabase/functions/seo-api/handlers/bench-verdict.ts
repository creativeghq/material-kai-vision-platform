/** A drop of this many points below the baseline is a regression. */
export const BENCH_REGRESSION_POINTS = 3;

export function benchVerdict(score: number, baseline: number | null): { delta: number | null; regressed: boolean | null } {
  if (baseline == null) return { delta: null, regressed: null };
  const delta = Math.round((score - baseline) * 10) / 10;
  return { delta, regressed: delta <= -BENCH_REGRESSION_POINTS };
}
