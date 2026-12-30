import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/modules/finance/services/inboundService', () => ({ inboundService: {} }));
vi.mock('@/modules/finance/services/financeService', () => ({ financeService: {} }));

import { salesInvoiceLinesFromDetail } from '@/modules/finance/utils/inboundToOrder';
import { strippedSource } from '../helpers/sourceIndex';
import { invoiceFormSource } from '../helpers/invoiceFormSource';

const line = (over: Record<string, unknown>) => ({
  line_number: 1, item_code: 'A-1', item_description: 'Basin mixer', quantity: 2, measurement_unit: 1,
  net_value: 100, vat_category: 1, vat_amount: 24, comments: null, line_cost: 'stated', ...over,
});
const map = (lines: unknown[], currency = 'EUR') =>
  salesInvoiceLinesFromDetail({ document: { currency }, lines } as never);

describe('received document → customer invoice', () => {
  it('puts the supplier figure in cost and leaves the price blank', () => {
    expect(map([line({})])[0]).toMatchObject({
      description: 'Basin mixer', sku: 'A-1', quantity: '2', unit_price: '', unit_cost: '50',
      measurement_unit_code: '1', vat_category: '1',
    });
  });

  it('a delivery note states no cost and its "no VAT" category is not a sale rate', () => {
    expect(map([line({ net_value: undefined, line_cost: 'unknown', vat_category: 8 })])[0])
      .toMatchObject({ unit_cost: '', unit_price: '', vat_category: '' });
  });

  it('a foreign-currency cost is not written as euros', () => {
    expect(map([line({})], 'USD')[0].unit_cost).toBe('');
  });

  it('keeps every line, named by its code when it has no description', () => {
    expect(map([line({ item_description: null }), line({ item_description: null, item_code: null })])
      .map((l) => l.description)).toEqual(['A-1', 'Line 2']);
  });

  it('a blank price is refused before saving, and both forms read the full document first', () => {
    expect(invoiceFormSource(strippedSource)).toMatch(/clean\.find\(\(l\) => !l\.unit_price\.trim\(\)\)/);
    const hook = strippedSource('src/modules/finance/components/useInboundDocActions.tsx');
    expect(hook).toMatch(/inboundService\.getFull\(doc\.id\)/);
    expect(hook).toMatch(/inboundService\.documentDetail\(doc\.id\)/);
    expect(hook).not.toMatch(/onCreateOrder=\{\(\) => setOrderDoc\(doc\)\}/);
  });
});
