import { describe, expect, it } from 'vitest';

import { byMonth, resultTrend, seoFacts } from '../../src/components/features/ai/resultFacts';

const month = (year: number, m: number, count: number, etv = 1) => ({ year, month: m, se_type: 'google', metrics: { organic: { count, etv } } });
// The order the index really answers in: newest first.
const history = [month(2026, 12, 131, 75.6), month(2026, 11, 15), month(2026, 10, 15), month(2026, 9, 2)];

describe('a result says what it holds', () => {
  it('reads the visibility history oldest to newest, so the current month is the last one', () => {
    expect(byMonth(history).map((h) => h.month)).toEqual([9, 10, 11, 12]);
    expect(resultTrend({ items: history })?.points.map((p) => p.v)).toEqual([2, 15, 15, 131]);
    expect(seoFacts({ type: 'seo_historical_rank_card', items: history })).toEqual(['131 keywords', 'about 76 visits a month', 'outside estimate']);
  });

  it('draws a series that is one, and never a list of dated records', () => {
    const day = (d: number, v: number) => ({ date: `2026-12-0${d}`, revenue_net: v, currency: 'EUR' });
    expect(resultTrend({ days: [day(1, 5), day(2, 7), day(3, 6)] })?.label).toBe('Revenue Net');
    const expense = (d: number) => ({ date: `2026-12-0${d}`, supplier: 'A', amount: d });
    expect(resultTrend({ expenses: [expense(1), expense(2), expense(3)] })).toBeNull();
    expect(resultTrend({ days: [day(1, 5), day(1, 7), day(3, 6)] }), 'two rows on one day are records').toBeNull();
  });

  it('claims nothing when a figure is absent', () => {
    expect(seoFacts({ type: 'seo_domain_snapshot_card', items: [] })).toEqual([]);
  });
});
