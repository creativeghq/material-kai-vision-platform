import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import { CUSTOM_FIELD_PUBLIC_SURFACES } from '../../src/config/customFieldVocabulary';

// #290 phase 7: a custom field reaches a customer ONLY through custom_fields_for_surface, the SQL
// allowlist projection. Each public surface's renderer must ask it for that surface, and no
// response that leaves the workspace may carry a row's raw `custom_fields`.
const RENDERERS: Array<[surface: string, file: string]> = [
  ['quote_pdf', 'supabase/functions/generate-quote-pdf/data-fetcher.ts'],
  ['quote_customer_block', 'supabase/functions/_shared/custom-fields-surface.ts'],
  ['quote_public_page', 'supabase/functions/quote-public-share/index.ts'],
  ['quote_portal', 'src/modules/quotes/pages/QuoteDetailCustomerPage.tsx'],
  ['invoice_pdf', 'supabase/functions/finance-invoice-pdf/index.ts'],
  ['invoice_pdf', 'src/modules/finance/components/InvoicePreviewModal.tsx'],
  ['invoice_pay_page', 'supabase/functions/public-document/index.ts'],
  ['order_confirmation', 'supabase/functions/public-document/index.ts'],
  ['delivery_note', 'supabase/functions/public-document/index.ts'],
  ['delivery_note', 'supabase/functions/finance-invoice-pdf/index.ts'],
  ['property_public_listing', 'supabase/functions/real-estate-public/index.ts'],
];

const PROJECTION_CALL = /customFieldsForSurface\(|customerBlockFields\(|forSurface\(|rpc\('custom_fields_for_surface'/;

function listBody(src: string, name: string): string {
  const start = src.indexOf(`${name} = [`);
  expect(start, `${name} not found`).toBeGreaterThanOrEqual(0);
  return src.slice(start, src.indexOf(']', start));
}

describe('custom fields · public surfaces go through the server projection', () => {
  it.each(RENDERERS)('%s is projected in %s', (surface, file) => {
    const src = strippedSource(file);
    expect(src).toMatch(PROJECTION_CALL);
    expect(src).toContain(`'${surface}'`);
  });

  it('every public surface has a renderer', () => {
    const covered = new Set(RENDERERS.map(([s]) => s));
    for (const s of CUSTOM_FIELD_PUBLIC_SURFACES) expect(covered.has(s), s).toBe(true);
  });

  it('the public quote page never selects the raw blob', () => {
    const src = strippedSource('supabase/functions/quote-public-share/index.ts');
    const select = src.slice(src.indexOf(".from('quotes')"), src.indexOf(".eq('public_share_token'"));
    expect(select).not.toMatch(/custom_fields|'\*'/);
  });

  it('the public document projections never list custom_fields', () => {
    const src = strippedSource('supabase/functions/public-document/index.ts');
    for (const list of ['DOC_FIELDS', 'ITEM_FIELDS', 'PARTY_FIELDS']) expect(listBody(src, list), list).not.toContain('custom_fields');
  });

  it('the shared helper calls the allowlist RPC, not a table read', () => {
    const src = strippedSource('supabase/functions/_shared/custom-fields-surface.ts');
    expect(src).toContain("rpc('custom_fields_for_surface'");
    expect(src).not.toMatch(/\.from\(/);
  });
});
