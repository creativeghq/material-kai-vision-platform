import { describe, expect, it } from 'vitest';
import { applyDiscountToAll, isFirstLineDiscount, lineDiscountAmount, lineVat, round2 } from '@/modules/finance/lib/vatMath';
import { strippedSource } from '../helpers/sourceIndex';
import { invoiceFormSource } from '../helpers/invoiceFormSource';

describe('invoice line discount', () => {
  it('45% off 2 × 315 is 346.50 net, 429.66 with VAT', () => {
    const off = lineDiscountAmount(2, 315, 45, 'percent');
    const net = round2(2 * 315 - off);
    expect(off).toBe(283.5);
    expect(net).toBe(346.5);
    expect(round2(net + lineVat(net, null, 24, false))).toBe(429.66);
  });

  it('an amount is taken once off the line', () => {
    expect(lineDiscountAmount(2, 315, 45, 'amount')).toBe(45);
  });

  it('the first discount is offered to the other lines, and never fills an empty line', () => {
    const line = (description: string, discount = '') => ({ description, discount, discount_mode: 'percent' as const });
    const lines = [line('Mixer', '45'), line('Basin'), line('')];
    expect(isFirstLineDiscount(lines, 0)).toBe(true);
    expect(isFirstLineDiscount([lines[0], line('')], 0)).toBe(false);
    expect(isFirstLineDiscount([lines[0], line('Basin', '10')], 0)).toBe(false);
    expect(applyDiscountToAll(lines, lines[0]).map((l) => l.discount)).toEqual(['45', '45', '']);
  });

  it('the form stores the currency amount, and a stored discount reopens as one', () => {
    const src = invoiceFormSource(strippedSource);
    expect(src).toMatch(/const disc = discountOf\(l\);/);
    expect(src).toMatch(/discount_mode: g\?\.discount \? 'amount' : 'percent'/);
    expect(src.match(/parseDecimalOr\(l\.discount, 0\)/g)).toHaveLength(1);
  });
});
