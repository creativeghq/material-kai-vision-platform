/**
 * Guard: a channel order's later events are ordered, a reversal after issue reaches finance, and a
 * customer's "Order again" is rate-limited before the draft is written.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { fromShopify, fromWooCommerce } from '../../supabase/functions/_shared/commerce/adapters.ts';

const root = join(__dirname, '..', '..');
const read = (p: string) => stripComments(readFileSync(join(root, p), 'utf8'));
const conn = { id: 'c', platform: 'shopify' };

describe('adapters carry the channel version', () => {
  it('Shopify updated_at and Woo date_modified_gmt become upstream_updated_at', () => {
    expect(fromShopify({ id: 1, updated_at: '2026-12-01T12:00:00+02:00', financial_status: 'paid' }, conn, null).upstream_updated_at)
      .toBe('2026-12-01T10:00:00.000Z');
    expect(fromWooCommerce({ id: 1, date_modified_gmt: '2026-12-01T10:00:00', status: 'processing' }, conn, null).upstream_updated_at)
      .toBe('2026-12-01T10:00:00.000Z');
    expect(fromShopify({ id: 1 }, conn, null).upstream_updated_at).toBeNull();
  });

  it('a Shopify cancellation without a refund still reads as cancelled', () => {
    expect(fromShopify({ id: 1, financial_status: 'paid', cancelled_at: '2026-12-01T10:00:00Z' }, conn, null).external_state).toBe('cancelled');
    expect(fromShopify({ id: 1, financial_status: 'refunded', cancelled_at: '2026-12-01T10:00:00Z' }, conn, null).external_state).toBe('refunded');
  });
});

describe('channel reversal after issue is a flow event', () => {
  it('the trigger is declared, iconned and offered in the palette', () => {
    expect(read('src/services/flows/types.ts')).toMatch(/channel_order_cancelled_after_issue: ChannelOrderCancelledAfterIssueTriggerConfig/);
    expect(read('src/components/Admin/FlowsManagement/nodes/TriggerNode.tsx')).toMatch(/channel_order_cancelled_after_issue:/);
    expect(read('src/components/Admin/FlowsManagement/utils/paletteItems.ts')).toMatch(/subType: 'channel_order_cancelled_after_issue'/);
  });
});

describe('customer reorder', () => {
  const src = read('supabase/functions/finance-customer-documents/index.ts');
  const reorder = src.slice(src.indexOf("action === 'reorder'"));

  it('reads its limit from system_settings and consumes it before the draft order is written', () => {
    const cfg = reorder.indexOf("'customer_reorder_rate_limit'");
    const limit = reorder.indexOf("rpc('consume_user_rate_limit'");
    const insert = reorder.indexOf(".from('orders')\n      .insert(");
    expect(cfg).toBeGreaterThan(-1);
    expect(limit).toBeGreaterThan(cfg);
    expect(insert, 'the rate limit must run before the order insert').toBeGreaterThan(limit);
    expect(reorder.indexOf('preview === true'), 'a preview must not spend the limit').toBeLessThan(limit);
    expect(reorder).toMatch(/p_user_id: auth\.userId/);
  });
});
