/**
 * Guard: a product feed never advertises a per-m² price as the price of one item (#580).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { feedOffer, renderGoogleFeed, type FeedProduct } from '../../supabase/functions/_shared/commerce/feed-render.ts';

const m2 = (box: number | null, estimated = false) => ({ sale_unit: 'm2', m2_per_box: box, box_estimated: estimated });

describe('feedOffer', () => {
  it('a per-piece product is listed at its own price everywhere', () => {
    for (const f of ['google', 'skroutz', 'bestprice']) {
      expect(feedOffer(f, { sale_unit: 'pcs', m2_per_box: null, box_estimated: false }, 10))
        .toEqual({ ok: true, net: 10, boxM2: null, unit_pricing: null });
    }
  });

  it('no stated unit is withheld, never assumed', () => {
    for (const f of ['google', 'skroutz', 'bestprice']) {
      expect(feedOffer(f, { sale_unit: null, m2_per_box: null, box_estimated: false }, 10)).toEqual({ ok: false, skip: 'unit_not_stated' });
      expect(feedOffer(f, undefined, 10)).toEqual({ ok: false, skip: 'unit_not_stated' });
    }
  });

  it('Skroutz/BestPrice get the confirmed box price, or the product is withheld', () => {
    expect(feedOffer('skroutz', m2(1.44), 20)).toEqual({ ok: true, net: 28.8, boxM2: 1.44, unit_pricing: null });
    expect(feedOffer('bestprice', m2(null), 20)).toEqual({ ok: false, skip: 'unit_no_box' });
    expect(feedOffer('skroutz', m2(1.44, true), 20), 'an estimated box size was used as a price')
      .toEqual({ ok: false, skip: 'unit_no_box' });
    expect(feedOffer('skroutz', { sale_unit: 'm', m2_per_box: null, box_estimated: false }, 5))
      .toEqual({ ok: false, skip: 'unit_per_measure' });
  });

  it('Google states the measure the price is for', () => {
    expect(feedOffer('google', m2(null), 20)).toEqual({ ok: true, net: 20, boxM2: null, unit_pricing: { measure: '1 sqm', base: '1 sqm' } });
    expect(feedOffer('google', m2(1.44), 20)).toEqual({ ok: true, net: 28.8, boxM2: 1.44, unit_pricing: { measure: '1.44 sqm', base: '1 sqm' } });
  });

  it('the Google feed renders the unit pricing elements', () => {
    const p: FeedProduct = {
      id: 'x', sku: null, name: 'Tile', description: null, link: 'https://example.test', image: null, category: null,
      brand: null, mpn: null, barcode: null, price_gross: 24.8, vat_percent: 24, currency: 'EUR', in_stock: true,
      quantity: null, weight_kg: null, unit_pricing: { measure: '1 sqm', base: '1 sqm' },
    };
    const xml = renderGoogleFeed([p], { title: 't', link: 'https://example.test' });
    expect(xml).toContain('<g:unit_pricing_measure>1 sqm</g:unit_pricing_measure>');
    expect(xml).toContain('<g:unit_pricing_base_measure>1 sqm</g:unit_pricing_base_measure>');
  });
});

describe('product-feed', () => {
  const src = stripComments(readFileSync(join(__dirname, '..', '..', 'supabase', 'functions', 'product-feed', 'index.ts'), 'utf8'));

  it('asks SQL for the unit of sale, and every row goes through feedOffer', () => {
    expect(src).toMatch(/rpc\('product_feed_unit_facts'/);
    expect(src).toMatch(/feedOffer\(feed\.format, unitFacts\.get/);
    expect(src, 'a withheld row is not reported to the feed card').toMatch(/gaps\.byAttribute\[k\]/);
  });
});
