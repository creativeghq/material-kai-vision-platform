import { describe, expect, it } from 'vitest';

import { readAbsorption, readFrost, readSlip, readWear, slipAt, slipForSize, wearAt } from '../../src/lib/labs/tileRatings';

const slip = (raw: unknown) => readSlip(raw).map((r) => `${r.optional ? 'option ' : ''}${r.version ?? ''}|${r.ramp}|${r.printed}`);

describe('slip ratings, as the catalogue really states them', () => {
  it.each<[unknown, string[]]>([
    ['R9', ['|R9|R9']],
    ['R10B', ['|R10|R10B']],
    [['r10', 'r11'], ['|R10|R10', '|R11|R11']],
    [['R10', 'R11'], ['|R10|R10', '|R11|R11']],
    [{ '60x60 rec': 'R10B', '30x60 rec': 'R10B', '60x120 ADZ rec': 'R11C' }, ['60x60 rec, 30x60 rec|R10|R10B', '60x120 ADZ rec|R11|R11C']],
    [{ '30x30 R10/R11': 'R10 or R11' }, ['30x30 R10/R11|R10|R10', '30x30 R10/R11|R11|R11']],
    ['Antislip version: R11 (DIN 51130); UNE-EN 16165:C Clase 3', ['option |R11|R11 (DIN 51130); UNE-EN 16165:C Clase 3']],
    ['R11 (high slip resistance surface)', ['|R11|R11 (high slip resistance surface)']],
  ])('reads %j', (raw, expected) => expect(slip(raw)).toEqual(expected));

  it('claims no DIN 51130 class for another test or for text it cannot read', () => {
    for (const raw of ['UNE-EN 16165:C R10', 'UNE-EN 16165:C Clase 2', 'A+B+C (DIN 51097)', 'C2', 'P260', 'R', 'R!!', 'varies by finish', { 'UNE EN 16165:C': 'CLASE 2' }]) {
      expect(readSlip(raw).map((r) => r.ramp), JSON.stringify(raw)).toEqual([null]);
    }
    expect(slip({ 'UNE EN 16165:C': 'CLASE 2' })).toEqual(['|null|UNE EN 16165:C CLASE 2']);
    expect(readSlip([])).toEqual([]);
    expect(readSlip(null)).toEqual([]);
  });
});

it('opens on the size the customer chose', () => {
  const ratings = readSlip({ '10×60 cm': 'R10', '20×120 cm': 'R11', '30×120 cm': 'R10' });
  expect(['20x120', '30 x 120 cm', '60x60', null].map((s) => slipForSize(ratings, s))).toEqual([1, 0, -1, -1]);
});

describe('the other ratings', () => {
  it.each<[unknown, number[]]>([
    ['4', [4]], [4, [4]], [['3', '4', '5'], [3, 4, 5]], ['3 to 5', [3, 4, 5]], ['3-5', [3, 4, 5]], ['PEI 3÷5', [3, 4, 5]],
    ['PEI IV (ISO 10545-7); deep abrasion RESIST (ISO 10545-14)', [4]],
    ['PEI IV (Sand), PEI III (Antracita) per ISO 10545-7', [3, 4]],
    ['deep abrasion 175 mm³', []], [null, []],
  ])('reads wear %j', (raw, expected) => expect(readWear(raw)).toEqual(expected));

  it('reads frost and absorption, and says nothing when they are not stated', () => {
    expect([true, 'yes', 'no', 'maybe', undefined].map(readFrost)).toEqual([true, true, false, null, null]);
    expect([0.5, '<0.1', '≤ 0.5', 5, 'BIa', 'low'].map((v) => readAbsorption(v))).toEqual([
      { group: 'BIa', printed: '0.5%' }, { group: 'BIa', printed: '< 0.1%' }, { group: 'BIa', printed: '≤ 0.5%' },
      { group: 'BIIa', printed: '5%' }, { group: 'BIa', printed: 'BIa' }, null,
    ]);
  });

  it('judges a tile by its weakest version', () => {
    expect([10, 15, 20].map((a) => slipAt('R10', a))).toEqual(['holds', 'limit', 'slips']);
    expect([3, 4, 5].map((n) => wearAt([3, 4], n))).toEqual(['suits', 'some', 'wears']);
  });
});
