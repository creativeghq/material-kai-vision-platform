import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import {
  hasSourcePdfMoney, isSourcePdfPrice, readerVisiblePrice, readerVisibleSpecs, SOURCE_PDF_PRICE_SOURCE,
} from '@/modules/presentation-catalogs/sourcePrices';

const PDF = strippedSource('supabase/functions/generate-catalog-pdf/index.ts');
const TRANSLATE = strippedSource('supabase/functions/catalog-translate-pdf/index.ts');
const ACCESS = strippedSource('supabase/functions/catalog-access/index.ts');
const SEND = strippedSource('supabase/functions/catalog-send-to-customers/index.ts');
const MODAL = strippedSource('src/components/business/catalogs/SendToCustomersModal.tsx');
const SERVICE = strippedSource('src/services/catalogsService.ts');
const AGENT_TOOL = strippedSource('supabase/functions/_shared/tools/catalog-tools.ts');

describe('catalog pipeline guards', () => {
  it('a rebuild never moves a published catalog off published', () => {
    expect(PDF).toMatch(/wasPublished = catalog\.status === 'published'/);
    expect(PDF).toMatch(/if \(!wasPublished\) \{\s*await supabase\.from\('presentation_catalogs'\)\s*\.update\(\{ status: 'generating'/);
    const failureWrites = PDF.match(/status: 'failed'/g) ?? [];
    const guardedFailureWrites = PDF.match(/wasPublished\s*\?\s*\{ status_message[^}]*\}\s*:\s*\{ status: 'failed'/g) ?? [];
    expect(failureWrites.length).toBeGreaterThan(0);
    expect(guardedFailureWrites.length).toBe(failureWrites.length);
  });

  it('a translate run with no catalog body refunds before anything is written', () => {
    const refusal = TRANSLATE.indexOf("refundTranslate(data?.stop_reason === 'refusal'");
    const write = TRANSLATE.indexOf(".update({ body_data:");
    expect(refusal).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(refusal);
  });

  it('translate binds the acting user to both the source PDF and the target catalog', () => {
    expect(TRANSLATE).toMatch(/const actingUserId = auth\.level === 'secret' \? \(body\.caller_user_id \?\? null\) : auth\.userId/);
    expect(TRANSLATE).toMatch(/userHasWorkspaceCapability\(supabase, actingUserId, targetCatalog\.workspace_id, 'pricing\.manage'\)/);
    expect(TRANSLATE).toMatch(/const effectiveUserId = actingUserId;/);
  });

  it('a price read off a source PDF is withheld from readers unless the operator opted in', () => {
    const fromPdf = { price: 10, price_source: SOURCE_PDF_PRICE_SOURCE, specs: { net_value: 9, code: 'A1' } };
    const legacy = { price: 10, price_source: 'manual', provenance: { source_pdf_id: 'pdf' } };
    const retyped = { ...legacy, price_edited_at: '2026-12-18T00:00:00Z' };
    const typed = { price: 10, price_source: 'manual' };
    expect(readerVisiblePrice(fromPdf, false)).toBeNull();
    expect(readerVisiblePrice(fromPdf, true)).toBe(10);
    expect(readerVisiblePrice(legacy, false)).toBeNull();
    expect(readerVisiblePrice(retyped, false)).toBe(10);
    expect(readerVisiblePrice(typed, false)).toBe(10);
    expect(isSourcePdfPrice({ price: 5, price_source: 'catalog_product' })).toBe(false);
    expect(readerVisibleSpecs(fromPdf, false)).toEqual({ code: 'A1' });
    expect(readerVisibleSpecs(fromPdf, true)).toEqual(fromPdf.specs);
    expect(hasSourcePdfMoney([{ materials: [typed] }])).toBe(false);
    expect(hasSourcePdfMoney([{ materials: [legacy] }])).toBe(true);
  });

  it('every writer of a PDF-read price stamps it as a source-PDF price', () => {
    expect(TRANSLATE).toMatch(/price_source: typeof m\.price === 'number' \? SOURCE_PDF_PRICE_SOURCE : null/);
    expect(SERVICE).toMatch(/price_source: c\.price == null \? null : c\.source_pdf_id \? SOURCE_PDF_PRICE_SOURCE : 'manual'/);
    expect(AGENT_TOOL).toMatch(/price_source: c\.price == null \? null : c\.source_pdf_id \? SOURCE_PDF_PRICE_SOURCE : 'manual'/);
  });

  it('the public page and its PDF honour the hidden state', () => {
    expect(ACCESS).toMatch(/price: readerVisiblePrice\(m, showSourcePrices\)/);
    expect(ACCESS).toMatch(/specs: readerVisibleSpecs\(m, showSourcePrices\)/);
    expect(ACCESS).not.toMatch(/catalog\.pdf_url \?\?/);
    expect(ACCESS).toMatch(/pdfMatches\(fresh\.pdf_shows_source_prices\)/);
    expect(PDF).toMatch(/readerVisiblePrice\(mat, showSourcePrices\)/);
    expect(PDF).toMatch(/pdf_shows_source_prices: showSourcePrices/);
  });

  it('a catalog send is claimed by its client token before any email goes out', () => {
    const claim = SEND.indexOf('await claimSend(');
    const firstEmail = SEND.indexOf("functions.invoke('email-api'");
    expect(claim).toBeGreaterThan(-1);
    expect(firstEmail).toBeGreaterThan(claim);
    expect(SEND).toMatch(/if \(claim\.kind === 'replay'\) return jsonResponse\(\{ \.\.\.claim\.result, replayed: true \}\)/);
    expect(SEND).toMatch(/if \(done\.has\(recipient\.email\.toLowerCase\(\)\)\) continue;/);
    expect(MODAL).toMatch(/clientToken: sendTokenRef\.current/);
    expect(SERVICE).toMatch(/client_token: input\.clientToken/);
  });
});
