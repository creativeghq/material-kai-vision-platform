import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { invoiceMargin } from '@/modules/finance/utils/invoiceMargin';
import { financeServiceSource } from '../helpers/financeServiceSource';

const line = (net: number, cost: number | null) => ({ net, unit_cost_snapshot: cost, line_cost: cost, line_margin: cost == null ? null : net - cost });

describe('invoiceMargin', () => {
  it('a line with no cost is left out, not counted as pure profit', () => {
    expect(invoiceMargin([line(100, 60), line(900, null)])).toEqual({ cost: 60, margin: 40, pct: 40, known: 1, total: 2 });
  });
  it('a cost of zero is a known cost', () => {
    expect(invoiceMargin([line(100, 0)])).toMatchObject({ margin: 100, pct: 100, known: 1 });
  });
  it('nothing known gives no percentage', () => {
    expect(invoiceMargin([line(100, null)])).toMatchObject({ pct: null, known: 0 });
  });
  it('the invoice page receives the cost and margin of each line, not only the unit cost', () => {
    const src = financeServiceSource();
    expect(src).toMatch(/line_margin: cost\?\.unit_cost_snapshot == null \? null : cost\.line_margin/);
  });
});
