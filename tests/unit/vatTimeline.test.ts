import { describe, expect, it } from 'vitest';

import {
  groupVatFields, latestClosedPeriod, nextVatAction, vatFieldLabel, vatPeriodLabel, vatStateOf,
  type VatTimelinePeriod,
} from '@/modules/finance/vatTimeline';

const period = (over: Partial<VatTimelinePeriod>): VatTimelinePeriod => ({
  period_start: '2026-01-01', period_end: '2026-01-31', period_id: null,
  aade: { status: 'ok', docs: 1, output_vat: 0, input_vat: 0, unclassified_input_vat: 0, balance: 0 },
  credit_in: 0, credit_in_source: 'carried', estimate: 0, outcome: 0, source: 'estimate',
  difference_vs_aade: null, payable: 0, credit_out: 0, paid: 0, last_paid_on: null,
  due_on: '2026-02-28', second_due_on: null, first_instalment: null, remaining: 0,
  next_instalment: 0, next_due_on: '2026-02-28', instalments: 1, payment_code: null,
  filed_on: null, state: 'nil', ...over,
});

describe('vatTimeline', () => {
  it('fails closed on a state it does not know', () => {
    expect(vatStateOf('something_new').label).toBe('Unknown');
    expect(vatStateOf('overdue').tone).toBe('error');
  });

  it('splits AADE fields into the sales side, the purchases side and the rest', () => {
    const g = groupVatFields({ '303': 100, '333': 24, '381': 12, '361': 50, Unclassified381: 1, '422': 0.01, '342': 0 });
    expect(g.output.map((f) => f.code)).toEqual(['303', '333']);
    expect(g.input.map((f) => f.code)).toEqual(['361', '381', 'Unclassified381']);
    expect(g.other.map((f) => f.code)).toEqual(['422']);
  });

  it('names an unconfirmed field by its number rather than guessing', () => {
    expect(vatFieldLabel('333')).toBe('VAT at 24%');
    expect(vatFieldLabel('365')).toBe('Φ2 Field 365');
  });

  it('points at the most urgent period first', () => {
    const ps = [
      period({ period_start: '2026-10-01', state: 'to_file', due_on: '2026-11-30' }),
      period({ period_start: '2026-11-01', state: 'overdue', due_on: '2026-12-31' }),
      period({ period_start: '2026-12-01', state: 'open', source: 'open' }),
    ];
    expect(nextVatAction(ps)?.period_start).toBe('2026-11-01');
    expect(latestClosedPeriod(ps)?.period_start).toBe('2026-11-01');
  });

  it('labels months and quarters', () => {
    expect(vatPeriodLabel('2026-11-01', 1)).toBe('Nov 2026');
    expect(vatPeriodLabel('2026-04-01', 3)).toBe('Q2 2026');
  });
});
