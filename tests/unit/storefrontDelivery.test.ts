import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';

const edge = strippedSource('supabase/functions/finance-storefront/index.ts');
const page = strippedSource('src/pages/PublicStorefrontPage.tsx');
const dispatch = strippedSource('src/modules/finance/services/deliveryNotesService.ts');

describe('a store order says where it goes', () => {
  it('the server refuses goods for delivery without a phone and a full address', () => {
    expect(edge).toMatch(/!custPhone/);
    expect(edge).toMatch(/hasGoods && !pickup && \(!address\.street \|\| !address\.postal \|\| !address\.city\)/);
    expect(edge).toMatch(/p_ship_to: pickup \? null : shipTo/);
  });

  it('the shopper can enter them, and the delivery note is cut with them', () => {
    for (const id of ['phone', 'street', 'number', 'postal', 'city']) expect(page).toContain(`storefront-${id}`);
    expect(dispatch).toMatch(/shipToStreet: order\.ship_to_address\?\.street/);
  });
});
