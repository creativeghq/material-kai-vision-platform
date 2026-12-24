import { describe, expect, it } from 'vitest';

import {
  groupVatFields, latestClosedPeriod, nextVatAction, vatFieldLabel, vatPeriodLabel, vatStateOf,
  type VatTimelinePeriod,
} from '@/modules/finance/vatTimeline';

const period = (over: Partial<VatTimelinePeriod>): VatTimelinePeriod => ({
  period_start: '2026-01-01', period_end: '2026-01-31', period_id: null,
  aade: { status: 'ok', docs: 1, output_vat: 0, input_vat: 0, unclassified_input_vat: 0, adjustments: 0, net_input_vat: 0, balance: 0 },
  credit_in: 0, debit_in: 0, credit_in_source: 'carried', estimate: 0, outcome: 0, source: 'estimate',
  difference_vs_aade: null, payable: 0, credit_out: 0, debit_out: 0, paid: 0, last_paid_on: null,
  due_on: '2026-02-28', second_due_on: null, first_instalment: null, instalments_allowed: false, remaining: 0,
  next_instalment: 0, next_due_on: '2026-02-28', instalments: 1, payment_code: null,
  filed_on: null, state: 'nil', ...over,
});

describe('vatTimeline', () => {
  it('fails closed on a state it does not know', () => {
    expect(vatStateOf('something_new').label).toBe('Unknown');
    expect(vatStateOf('overdue').tone).toBe('error');
    expect(vatStateOf('small_debit').label).toBe('Carried (≤ €30)');
  });

  it('groups AADE fields the way the Φ2 form does', () => {
    const g = groupVatFields({ '303': 100, '333': 24, '381': 12, '361': 50, Unclassified381: 1, '422': 0.01, '402': 2, '342': 5, '345': 0 });
    expect(g.output.map((f) => f.code)).toEqual(['303', '333']);
    expect(g.exempt.map((f) => f.code)).toEqual(['342']);
    expect(g.input.map((f) => f.code)).toEqual(['361', '381', 'Unclassified381']);
    expect(g.add.map((f) => f.code)).toEqual(['402']);
    expect(g.subtract.map((f) => f.code)).toEqual(['422']);
    expect(g.output.find((f) => f.code === '303')?.isVat).toBe(false);
    expect(g.output.find((f) => f.code === '333')?.isVat).toBe(true);
  });

  it('names a field it has no label for by its number rather than guessing', () => {
    expect(vatFieldLabel('333')).toBe('Output VAT 24%');
    expect(vatFieldLabel('912')).toBe('Φ2 Field 912');
  });

  it('points at the most urgent period first', () => {
    const ps = [
      period({ period_start: '2026-09-01', state: 'small_debit' }),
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
