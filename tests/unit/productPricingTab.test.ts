/** The product Pricing tab: one price card, the supplier list feeds it, and a purchase price never lands as a selling price. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { ordersSource } from '../helpers/ordersSource';
import { productDetailSource } from '../helpers/productDetailSource';

const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n'));

const DRAWER = read('src/components/features/pricing/PriceLookupDrawer.tsx');
const PANEL = read('src/components/features/pricing/ProductPricePanel.tsx');
const LIST = read('src/components/features/pricing/SupplierPriceListSection.tsx');
const MODAL = productDetailSource(read);
const CARD = read('src/components/business/marketplace/ProductPricingCard.tsx');
const FISCAL = read('src/components/business/marketplace/ProductFiscalCard.tsx');
const ORDERS = ordersSource(read);

describe('a supplier price is what we pay, never what we sell for', () => {
  it('the lookup drawer writes no catalogue price itself', () => {
    expect(DRAWER).not.toContain("from('product_prices')");
  });

  it('the product modal opens it for the cost and routes the result to the price card', () => {
    const use = MODAL.slice(MODAL.indexOf('<PriceLookupDrawer'));
    expect(use.slice(0, 900)).toMatch(/purpose="cost"/);
    expect(use.slice(0, 900)).toMatch(/cost: p\.unit_price, retail: p\.list_price/);
  });

  it('a supplier row maps net to cost and list to retail', () => {
    expect(LIST).toMatch(/cost: r\.net_cost, retail: r\.list_price/);
  });

  it('a purchase price picked for a sale says so', () => {
    expect(DRAWER).toMatch(/purpose === 'sale' && resolutionPick/);
    expect(ORDERS).toMatch(/purpose=\{order\.order_type === 'purchase' \? 'cost' : 'sale'\}/);
  });
});

describe('one place to edit a price', () => {
  it('the price card saves only the halves the operator changed', () => {
    expect(PANEL).toMatch(/cost !== loaded\.cost \? costNum : undefined/);
    expect(PANEL).toMatch(/retail !== loaded\.retail \? retailNum : undefined/);
  });

  it('the selling settings card does not write a price', () => {
    expect(CARD).not.toContain('list_price');
  });
});

describe('fiscal suggestions', () => {
  it('a customs code is offered, never prefilled', () => {
    const prefill = FISCAL.slice(FISCAL.indexOf('const PREFILL'), FISCAL.indexOf('];', FISCAL.indexOf('const PREFILL')));
    expect(prefill).toContain('country_of_origin');
    expect(prefill).not.toContain('taric');
    expect(FISCAL).toMatch(/Use This Code/);
  });

  it('only an empty field is prefilled', () => {
    expect(FISCAL).toMatch(/!stored\[k\] && offered\[col\]/);
  });
});
