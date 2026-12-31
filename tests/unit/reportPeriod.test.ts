import { describe, it, expect, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { rangeForPeriod } from '@/modules/finance/reportPeriod';
import { reviewStatsOf } from '@/components/features/profile/usePublicProfile';

describe('report periods', () => {
  const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 1);

  it('three months back stays in the right month when that month is shorter', () => {
    expect(rangeForPeriod('last_quarter', day(2026, 5, 31))).toEqual({ from: '2026-02-28', to: '2026-05-31' });
    expect(rangeForPeriod('last_quarter', day(2026, 1, 15))).toEqual({ from: '2025-10-15', to: '2026-01-15' });
  });

  it('calendar periods cross the year', () => {
    expect(rangeForPeriod('last_month', day(2026, 1, 10))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(rangeForPeriod('last_year', day(2026, 1, 10))).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(rangeForPeriod('ytd', day(2026, 12, 31))).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
});

describe('profile review figures', () => {
  it('averages a question over the reviews that answered it', () => {
    const stats = reviewStatsOf([
      { overall_rating: 5, dimension_ratings: { value: 4, expertise: 5 } },
      { overall_rating: 3, dimension_ratings: { value: 2 } },
      { overall_rating: 4, dimension_ratings: null },
    ], 'Good.');
    expect(stats).toEqual({ overall: 4, count: 3, dimensions: { value: 3, expertise: 5 }, summary: 'Good.' });
    expect(reviewStatsOf([], null)).toBeNull();
  });
});
