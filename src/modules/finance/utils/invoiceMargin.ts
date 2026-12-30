interface MarginLine {
  net: number;
  unit_cost_snapshot: number | null;
  line_cost: number | null;
  line_margin: number | null;
}

/** Profit over the lines whose cost is known. A line with no cost is unknown, never 100% profit. */
export function invoiceMargin(lines: readonly MarginLine[]): { cost: number; margin: number; pct: number | null; known: number; total: number } {
  const known = lines.filter((l) => l.unit_cost_snapshot != null);
  const sum = (pick: (l: MarginLine) => number | null) => known.reduce((s, l) => s + Number(pick(l) ?? 0), 0);
  const net = sum((l) => l.net);
  const margin = sum((l) => l.line_margin);
  return { cost: sum((l) => l.line_cost), margin, pct: net > 0 ? (margin / net) * 100 : null, known: known.length, total: lines.length };
}
