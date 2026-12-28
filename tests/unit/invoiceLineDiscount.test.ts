import { describe, expect, it } from 'vitest';
import { lineDiscountAmount, lineVat, round2 } from '@/modules/finance/lib/vatMath';
import { strippedSource } from '../helpers/sourceIndex';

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

  it('the form stores the currency amount, and a stored discount reopens as one', () => {
    const src = strippedSource('src/modules/finance/components/NewInvoiceDialog.tsx');
    expect(src).toMatch(/const disc = discountOf\(l\);/);
    expect(src).toMatch(/discount_mode: g\?\.discount \? 'amount' : 'percent'/);
    expect(src.match(/parseDecimalOr\(l\.discount, 0\)/g)).toHaveLength(1);
  });
});
