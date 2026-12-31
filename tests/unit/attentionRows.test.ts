import { describe, expect, it } from 'vitest';

import type { HarnessOverview } from '@/components/Admin/AgentHarness/harnessTypes';
import type { AdminAttention } from '@/components/Admin/HQ/adminAttention';
import { attentionRows } from '@/components/Admin/HQ/attentionRows';

const attention = {
  approvals: { registrations: 0, access: 0, resellers: 2, marketplace: 0, supplier_claims: 0, freight_quotes: 0 },
  ingestion: { needs_review: 0 },
  providers: { unprobed: 0 },
  cases: [
    { id: 'a', kind: 'integrity_check', key: 'x', title: 'Covers', summary: null, severity: 'warning', status: 'open', count: 4, reason: null, voided_at: null },
    { id: 'b', kind: 'provider', key: 'p', title: 'Provider down', summary: null, severity: 'critical', status: 'escalated', count: 1, reason: null, voided_at: null },
    { id: 'c', kind: 'agent_tool', key: 't', title: 'Agent tool failing: send_it', summary: null, severity: 'warning', status: 'dismissed', count: 1, reason: 'test runs', voided_at: null },
  ],
  voids: [{ item: 'Slow turns', reason: 'known', voided_at: '2026-12-31' }],
} as unknown as AdminAttention;

const harness = {
  attention: ['Tool failing: send_it', 'Slow turns', 'Eval failing: One', 'Eval failing: Two'].map((title) => ({ severity: 'warning', area: 'x', title, detail: '', section: '' })),
} as unknown as HarnessOverview;

describe('attentionRows', () => {
  const rows = attentionRows(attention, harness);

  it('puts the worst first', () => expect(rows[0].title).toBe('Provider down'));

  it('lists a failing tool that has a case once, as the case', () =>
    expect(rows.filter((r) => r.title.includes('send_it')).map((r) => r.id)).toEqual(['case-c']));

  it('marks voided cases and voided agent alerts', () =>
    expect(rows.filter((r) => r.voided).map((r) => [r.title, r.voided?.reason])).toEqual([
      ['Agent tool failing: send_it', 'test runs'], ['Slow turns', 'known'],
    ]));

  it('lists failed test questions as one row', () =>
    expect(rows.filter((r) => /test questions|Eval/.test(r.title)).map((r) => r.detail)).toEqual(['2 questions failed when last run: One; Two']));

  it('never offers Void on an approval', () => expect(rows.find((r) => r.area === 'Approvals')?.voids).toBeUndefined());
});
