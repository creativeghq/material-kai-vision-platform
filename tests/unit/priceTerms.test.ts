/** Factory discounts, customer discounts, and the rule that our cost is never a selling price. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const { formatDiscounts, parseDiscounts } = await import('@/services/priceTermsService');

const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n'));

describe('a discount typed by the operator', () => {
  it('keeps the steps in order', () => {
    expect(parseDiscounts('50')).toEqual([50]);
    expect(parseDiscounts('50+10')).toEqual([50, 10]);
    expect(parseDiscounts('30 15 5')).toEqual([30, 15, 5]);
    expect(parseDiscounts('50% + 2,5%')).toEqual([50, 2.5]);
  });

  it('an empty box removes it and anything else is refused', () => {
    expect(parseDiscounts('')).toEqual([]);
    expect(parseDiscounts('100')).toBeNull();
    expect(parseDiscounts('0')).toBeNull();
    expect(parseDiscounts('half')).toBeNull();
  });

  it('is shown as it was typed', () => {
    expect(formatDiscounts([50, 10])).toBe('50% + 10%');
  });
});

describe('a quote never sells at or below what we pay by accident', () => {
  it('our cost is not a fallback selling price', () => {
    expect(read('src/modules/quotes/services/QuotesService.ts')).not.toMatch(/unitPrice\s*=\s*basis/);
  });

  it('the agent says when the database left a line unpriced', () => {
    const tools = read('supabase/functions/_shared/tools/quote-tools.ts');
    expect(tools).toMatch(/insert\(payloads\)\.select\('id, pricing_status'\)/);
    expect(tools).toMatch(/subtotal -= lineSummaries\[i\]\.line_total/);
  });
});

describe('each price term has its screen', () => {
  it.each([
    ['src/modules/finance/tabs/SettingsTab.tsx', '<FactoryPriceListsCard'],
    ['src/modules/crm/pages/CompanyDetailPage.tsx', '<FactoryPricePanel'],
    ['src/modules/crm/pages/CompanyDetailPage.tsx', '<CustomerPriceTermsCard subject="company"'],
    ['src/modules/crm/pages/ContactDetailPage.tsx', '<CustomerPriceTermsCard subject="contact"'],
    ['src/pages/MarketplaceNetworkPage.tsx', '<CustomerPriceTermsCard subject="workspace"'],
  ])('%s renders %s', (file, element) => {
    expect(read(file)).toContain(element);
  });

  it('what we pay is shown only to those who manage prices', () => {
    const page = read('src/modules/crm/pages/CompanyDetailPage.tsx');
    expect(page).toMatch(/can\('pricing\.manage'\) && \(\s*<TabsContent value="price_lists"/);
  });
});

describe('the agent changes prices only after approval', () => {
  const tools = read('supabase/functions/_shared/tools/price-tools.ts');
  it.each([
    ['createFactoryPricingTool', "rpc('set_price_list_terms'"],
    ['createCustomerDiscountsTool', "rpc('set_customer_price_term'"],
  ])('%s stages before it writes', (factory, write) => {
    const body = tools.slice(tools.indexOf(`export const ${factory}`));
    expect(body.indexOf('stageApproval(')).toBeGreaterThan(0);
    expect(body.indexOf('stageApproval(')).toBeLessThan(body.indexOf(write));
  });
});
