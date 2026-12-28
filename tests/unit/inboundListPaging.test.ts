import { describe, expect, it, vi } from 'vitest';

const TOTAL = 2200;
const ranges: number[][] = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: () => {
      const q = {
        order: () => q,
        range: async (from: number, to: number) => ({
          data: Array.from({ length: Math.max(0, Math.min(to + 1, 1952) - from) }, (_, i) => ({ doc_id: `d${from + i}` })), error: null,
        }),
      };
      return q;
    },
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'gte', 'lte', 'order']) q[m] = () => q;
      q.range = async (from: number, to: number) => {
        ranges.push([from, to]);
        const n = Math.max(0, Math.min(to + 1, TOTAL, from + 1000) - from);
        return { data: Array.from({ length: n }, (_, i) => ({ id: from + i })), error: null, count: from === 0 ? TOTAL : null };
      };
      return q;
    },
  },
}));

import { inboundService } from '@/modules/finance/services/inboundService';

describe('the Expenses inbox loads past the 1,000-row request cap', () => {
  it('reads every page once', async () => {
    const { rows, total } = await inboundService.list('ws');
    expect(total).toBe(TOTAL);
    expect(new Set(rows.map((r) => r.id)).size).toBe(TOTAL);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('attachments are read past the cap too', async () => {
    expect(Object.keys(await inboundService.attachments('ws'))).toHaveLength(1952);
  });

  it('stops at the limit', async () => {
    expect((await inboundService.list('ws', { limit: 1500 })).rows).toHaveLength(1500);
  });
});
