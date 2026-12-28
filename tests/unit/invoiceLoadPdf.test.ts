import { describe, expect, it } from 'vitest';
import { invoiceLinesFromDocument, rowsTotal, type ReadDocument } from '@/modules/finance/utils/documentRowsToInvoice';
import { strippedSource } from '../helpers/sourceIndex';

const row = (over: Partial<ReadDocument['rows'][number]>) => ({
  description: 'Basin mixer', item_code: '214-500045-410', quantity: 2, measurement_unit: 1, unit_price: 315,
  discount_percent: 45, discount_amount: null, net_amount: 346.5, vat_rate: 24, ...over,
});
const map = (over: Partial<ReadDocument['rows'][number]>, pricesAreOurCost = true) => invoiceLinesFromDocument({
  issuer_vat: null, buyer_name: null, buyer_vat: null, currency: 'EUR', total_net: 346.5, prices_include_vat: false, rows: [row(over)],
}, { pricesAreOurCost })[0];

describe('Load PDF into an invoice', () => {
  it('copies price, percentage and the real cost per piece', () => {
    expect(map({})).toMatchObject({
      sku: '214-500045-410', quantity: '2', unit_price: '315', discount: '45', discount_mode: 'percent',
      unit_cost: '173.25', vat_category: '1', measurement_unit_code: '1',
    });
    expect(map({}, false).unit_cost).toBe('');
  });

  it('the printed row total wins over a misread discount', () => {
    expect(map({ discount_percent: null })).toMatchObject({ discount: '283.5', discount_mode: 'amount' });
    expect(map({ net_amount: 700 })).toMatchObject({ unit_price: '350', discount: '' });
  });

  it('works the price out from the total when only the total is printed', () => {
    expect(map({ unit_price: null })).toMatchObject({ unit_price: '315', discount: '45' });
  });

  it('an unpriced row stays blank and 0% VAT is not carried over', () => {
    expect(map({ unit_price: null, net_amount: null, discount_percent: null, vat_rate: 0 }))
      .toMatchObject({ unit_price: '', unit_cost: '', vat_category: '' });
  });

  it('a total is only claimed when every row prints one', () => {
    const doc = { rows: [row({}), row({ net_amount: null })] } as ReadDocument;
    expect(rowsTotal(doc)).toBeNull();
  });

  it('the reader charges first, refuses a cut-off reply and writes nothing', () => {
    const src = strippedSource('supabase/functions/_shared/finance/invoice-rows.ts');
    expect(src.indexOf('await debitExternalServiceCredits(')).toBeLessThan(src.indexOf('await callClaudeMessages('));
    expect(src).toMatch(/stop_reason === 'max_tokens'/);
    expect(src).not.toMatch(/\.(insert|update|upsert|upload)\(/);
  });
});
