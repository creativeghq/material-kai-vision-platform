import { describe, expect, it } from 'vitest';
import { docTypeEnabled, docTypeFitsBuyer, domesticTypeWithForeignCause, issuableDocTypeCodes } from '@/modules/finance/issuableDocTypes';

const codes = (enabled: string[], series: { doc_code: string; is_active: boolean }[]) =>
  [...issuableDocTypeCodes(enabled, series)].sort();

describe('issuableDocTypeCodes', () => {
  it('offers an enabled type with no series yet, because issuing creates its range', () => {
    expect(codes(['1.1', '2.1'], [])).toEqual(['1.1', '2.1']);
  });

  it('offers an enabled type with at least one active series', () => {
    expect(codes(['1.1'], [
      { doc_code: '1.1', is_active: false },
      { doc_code: '1.1', is_active: true },
    ])).toEqual(['1.1']);
  });

  it('withholds a type whose every series was switched off', () => {
    expect(codes(['1.1', '2.1'], [{ doc_code: '1.1', is_active: false }])).toEqual(['2.1']);
  });

  it('never offers a type that is not enabled, whatever its series', () => {
    expect(codes([], [{ doc_code: '1.1', is_active: true }])).toEqual([]);
  });
});

describe('cross-border types', () => {
  it('2.2 is offered when only 2.1 was ever switched on, and an explicit off still wins', () => {
    expect(docTypeEnabled('2.2', { '2.1': { enabled: true } })).toBe(true);
    expect(docTypeEnabled('2.2', { '2.1': { enabled: true }, '2.2': { enabled: false } })).toBe(false);
    expect(docTypeEnabled('2.2', {})).toBe(false);
    expect(docTypeEnabled('5.1', { '1.1': { enabled: true } })).toBe(false);
  });
  it('2.1 to a buyer abroad cannot carry a foreign-sale reason', () => {
    expect(domesticTypeWithForeignCause('2.1', 'eu', ['4'])).toBe(true);
    expect(domesticTypeWithForeignCause('2.1', 'eu', ['7'])).toBe(false);
    expect(domesticTypeWithForeignCause('2.2', 'eu', ['4'])).toBe(false);
    expect(domesticTypeWithForeignCause('2.1', 'greece', ['4'])).toBe(false);
  });
  it('follow the country of the buyer', () => {
    expect(['1.1', '1.2', '1.3', '2.1', '2.2', '2.3'].filter((c) => docTypeFitsBuyer(c, 'greece'))).toEqual(['1.1', '2.1']);
    expect(['2.1', '2.2', '2.3'].filter((c) => docTypeFitsBuyer(c, 'eu'))).toEqual(['2.1', '2.2']);
    expect(['2.1', '2.2', '2.3'].filter((c) => docTypeFitsBuyer(c, 'non_eu'))).toEqual(['2.1', '2.3']);
  });
});
