import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ordersSource } from '../helpers/ordersSource';

const orders = ordersSource((p) => readFileSync(p, 'utf8')).replace(/\r/g, '');
const quote = readFileSync('src/modules/quotes/pages/QuoteDetailAdminPage.tsx', 'utf8').replace(/\r/g, '');

describe('quote, then order, then invoice', () => {
  it('the quote creates an order and opens it, never an invoice', () => {
    const fn = quote.slice(quote.indexOf('const handleCreateOrder'), quote.indexOf('const handleSendQuote'));
    expect(fn).toContain('/orders/${docs.order.id}');
    expect(quote).not.toContain('Create draft invoice');
  });

  it('a draft invoice does not freeze the order', () => {
    expect(orders).toMatch(/metaFrozen = .*liveInvoices\.some\(\(i\) => i\.status !== 'draft'\)/);
    expect(orders).toMatch(/liveInvoices = .*i\.status !== 'void'/);
  });

  it('adding lines never rewrites the lines already on the order', () => {
    expect(orders).toMatch(/if \(addingLines\) \{\s*const r = await ordersService\.appendItems/);
  });

  it('the editor that rewrites every line is closed once goods have moved', () => {
    expect(orders).toMatch(/const editable = [^;]*quantity_delivered[^;]*quantity_shipped[^;]*configured_options/);
  });
});
