import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import { ordersSource } from '../helpers/ordersSource';

const panel = ordersSource(strippedSource);
const service = strippedSource('src/modules/finance/services/ordersService.ts');
const aging = strippedSource('src/modules/finance/services/agingLedger.ts');

describe('editing one order line', () => {
  it('a draft invoice does not lock the line: accepting a quote always creates one', () => {
    const lock = panel.slice(panel.indexOf('const soldLockedReason'), panel.indexOf('const linesEditable'));
    expect(lock).toMatch(/i\.status !== 'draft' && i\.status !== 'void'/);
    expect(panel).toContain('onClick={() => setLineEdit(it)}');
  });

  it('goes through the RPC, never the delete-and-reinsert that drops unlisted fields', () => {
    const fn = service.slice(service.indexOf('async updateLine('), service.indexOf('async setOrderItemSupplier('));
    expect(fn).toContain("rpc('update_order_line'");
    expect(fn).not.toContain('.delete()');
  });
});

it('a supplier bought from on its own purchase order is paid there, not booked again as an expense', () => {
  expect(panel).toMatch(/supplierPurchases\.length === 0 && lineSupplierOwed/);
  expect(panel).toMatch(/orderId: payInOpen\.purchase\.id/);
});

it('the worth of a delivery is derived in SQL', () => {
  expect(service).toContain("rpc('get_order_delivered_value'");
});

describe('what a sales order cost', () => {
  it('counts the bills booked FOR the order, in the ledger and in what suppliers are owed', () => {
    expect(service.match(/and\(covers_order_id\.eq\.\$\{orderId\},order_id\.is\.null\)/g)?.length).toBe(2);
    expect(service).toMatch(/billPayments\.reduce/);
  });

  it('adds up every purchase order of one supplier, not the first', () => {
    const fn = panel.slice(panel.indexOf('const supplierOwedAfterCover'), panel.indexOf('const supplierOwedAfterCover') + 600);
    expect(fn).toMatch(/coveredBy\.filter\(/);
  });
});

it('an order excluded from P&L is not in the payables total', () => {
  expect(aging).toMatch(/order_type === 'purchase' && !o\.exclude_from_pnl/);
});
