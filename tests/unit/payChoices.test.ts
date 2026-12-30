import { expect, it } from 'vitest';
import { amountChoices, pctOfAmount } from '@/modules/finance/utils/payChoices';
import { isServiceDocType } from '@/modules/finance/issuableDocTypes';

const order = { total: 2824, amount_due: 2824, min_amount: 2824, deposit_pct: null, deposit_amount: null };

it('offers only the full amount unless the seller allowed a part payment', () => {
  expect(amountChoices(order).map((c) => c.amount)).toEqual([2824]);
});

it('offers the smallest payment, half and the full amount, and never a share below the smallest', () => {
  expect(amountChoices({ ...order, min_amount: 847.2, deposit_pct: 30, deposit_amount: 847.2 }).map((c) => c.amount)).toEqual([847.2, 1412, 2824]);
  expect(amountChoices({ ...order, min_amount: 1694.4, deposit_pct: 60, deposit_amount: 1694.4 }).map((c) => c.amount)).toEqual([1694.4, 2118, 2824]);
});

it('a typed amount comes back to the cent', () => {
  for (const [amount, total] of [[1000, 30685.36], [500, 2824], [0.55, 99999.99]]) {
    expect(Math.round(total * pctOfAmount(amount, total)!) / 100).toBe(amount);
  }
});

it('service documents never move stock', () => {
  expect(['2.1', '2.2', '2.3', '11.2'].every(isServiceDocType)).toBe(true);
  expect(['1.1', '1.2', '11.1'].some(isServiceDocType)).toBe(false);
});
