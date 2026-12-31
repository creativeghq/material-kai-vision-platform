import { describe, it, expect } from 'vitest';
import { parseEn16931 } from '../../supabase/functions/_shared/finance/en16931-parse.ts';
import { parseParticipant } from '../../supabase/functions/_shared/peppol/participant.ts';
import { decodeOriginal, documentGuidOf, inboundRowOf, receivePeppol } from '../../supabase/functions/_shared/peppol/receive.ts';
import { PEPPOL_BIS_CUSTOMIZATION_ID, serialiseEn16931Ubl, type PeppolDelivery } from '../../supabase/functions/_shared/fiscal/en16931-ubl.ts';
import type { FiscalInvoiceInput } from '../../supabase/functions/_shared/fiscal/types.ts';
import { expenseFilingType, filingBlockedReason, purchaseKindOf, vatReturnField } from '../../src/modules/finance/expenseFiling';

const invoice = (invoiceType: string, vatExemptionCategory: number): FiscalInvoiceInput => ({
  issuer: { vatNumber: '094177099', country: 'GR', branch: 0, name: 'Seller SA', address: { city: 'Athens' } },
  counterpart: { vatNumber: '123456789', country: 'DE', branch: 0, name: 'Buyer GmbH', address: { city: 'Berlin' } },
  header: { series: 'A', aa: '17', issueDate: '2026-10-30', invoiceType, currency: 'EUR' },
  lines: [{ lineNumber: 1, description: 'Tile', quantity: 10, unitPrice: 20, netValue: 200, vatCategory: 7, vatPercent: 0, vatAmount: 0, vatExemptionCategory }],
  summary: { totalNetValue: 200, totalVatAmount: 0, totalGrossValue: 200 },
} as FiscalInvoiceInput);
const delivery: PeppolDelivery = { buyerEndpoint: { scheme: '9930', id: 'DE123456789' }, buyerReference: 'A 17', mark: '400001234567890', deliveryCountry: 'DE' };

describe('an invoice sent through Peppol', () => {
  it('carries the Greek number, the MARK and the VAT category of the supply', () => {
    for (const [type, article, family, category] of [['1.2', 14, '1.1', 'K'], ['2.2', 4, '2.1', 'AE'], ['1.3', 8, '1.1', 'G']] as const) {
      const r = serialiseEn16931Ubl(invoice(type, article), delivery);
      if (!r.ok) throw new Error(r.refusals.join());
      expect(r.xml).toContain(`<cbc:CustomizationID>${PEPPOL_BIS_CUSTOMIZATION_ID}</cbc:CustomizationID>`);
      expect(r.xml).toContain(`<cbc:ID>094177099|30/10/2026|0|${family}|A|17</cbc:ID>`);
      expect(r.xml).toContain(`<cac:TaxCategory><cbc:ID>${category}</cbc:ID>`);
      expect(r.xml).toContain('<cbc:EndpointID schemeID="9933">094177099</cbc:EndpointID>');
      expect(r.xml.match(/##M\.AR\.K##/g)).toHaveLength(1);
    }
  });

  it('sends a credit note that names its invoice and keeps the VAT category of that supply', () => {
    const note = { ...invoice('5.1', 14), correctedInvoice: { invoiceType: '1.2', series: 'A', aa: '9', issueDate: '2026-10-01', branch: 0 } };
    const r = serialiseEn16931Ubl(note, delivery);
    if (!r.ok) throw new Error(r.refusals.join());
    expect(r.xml).toContain('<cbc:ID>094177099|30/10/2026|0|5.1|A|17</cbc:ID>');
    expect(r.xml).toContain('<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>094177099|01/10/2026|0|1.1|A|9</cbc:ID><cbc:IssueDate>2026-10-01</cbc:IssueDate>');
    expect(r.xml).toContain('<cac:TaxCategory><cbc:ID>K</cbc:ID>');
    expect(r.xml).not.toContain('<cbc:DueDate>');
    const at = ['<cbc:BuyerReference>', '<cac:BillingReference>', '<cac:AdditionalDocumentReference>', '<cac:AccountingSupplierParty>', '<cac:Delivery>', '<cac:PaymentTerms>', '<cac:TaxTotal>', '<cac:CreditNoteLine>'].map((t) => r.xml.indexOf(t));
    expect(at.every((i) => i > 0) && at.every((i, n) => n === 0 || i > at[n - 1])).toBe(true);
    expect(serialiseEn16931Ubl({ ...note, correctedInvoice: undefined }, delivery).ok).toBe(false);
  });

  it('is refused without a MARK, for a retail credit note and for a type Peppol does not know', () => {
    expect(serialiseEn16931Ubl(invoice('1.2', 14), { ...delivery, mark: '' }).ok).toBe(false);
    expect(serialiseEn16931Ubl(invoice('11.4', 14), delivery).ok).toBe(false);
    expect(serialiseEn16931Ubl(invoice('2.3', 8), delivery).ok).toBe(false);
  });
});

describe('a participant id', () => {
  it('is split into the parts the access point asks for', () => {
    expect(parseParticipant('iso6523-actorid-upis::9930:de123456789')).toEqual({ scheme: '9930', id: 'DE123456789', schemeName: 'DE:VAT' });
    expect(parseParticipant('nonsense')).toBeNull();
  });
});

const XML = (() => { const r = serialiseEn16931Ubl(invoice('1.2', 14), delivery); return r.ok ? r.xml : ''; })();
const GUID = '11111111-2222-4333-8444-555555555555';

function fakes(doc: Record<string, unknown>, insertError: { code: string; message: string } | null = null) {
  const calls: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const queue = [{ guid: 'q1', body: JSON.stringify({ event: 'x', data: { document_guid: GUID } }) }];
  globalThis.fetch = (async (url: string, init: { method: string }) => {
    const path = String(url).replace('https://api.storecove.com/api/v2', '');
    calls.push(`${init.method} ${path}`);
    if (init.method === 'DELETE') { queue.shift(); return new Response(null, { status: 204 }); }
    if (path === '/webhook_instances/') return queue[0] ? Response.json(queue[0]) : new Response(null, { status: 204 });
    return Response.json(doc);
  }) as typeof fetch;
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'in', 'or', 'limit', 'update']) q[m] = () => q;
    q.insert = (row: Record<string, unknown>) => { calls.push(`insert ${table}`); inserted.push(row); return Promise.resolve({ error: insertError }); };
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return q;
  };
  return { calls, inserted, queue, db: { from: query } as never };
}

describe('receiving from Peppol', () => {
  const creds = { apiKey: 'k'.repeat(20), legalEntityId: 7 };

  it('saves the document before it leaves the queue', async () => {
    const f = fakes({ legalEntityId: 7, direction: 'in', original: btoa(unescape(encodeURIComponent(XML))) });
    const out = await receivePeppol(f.db, 'ws', creds);
    expect(out).toMatchObject({ received: 1, matched: 0, error: null });
    expect(f.calls.indexOf('insert inbound_documents')).toBeLessThan(f.calls.indexOf('DELETE /webhook_instances/q1'));
    expect(f.inserted[0]).toMatchObject({ source: 'peppol', workspace_id: 'ws', doc_type: '1.1', aa: '17', total_net: 200 });
  });

  it('never takes a document of another business, and leaves it in the queue', async () => {
    const f = fakes({ legalEntityId: 8, direction: 'in', original: XML });
    const out = await receivePeppol(f.db, 'ws', creds);
    expect(out.error).toMatch(/another business/);
    expect(f.inserted).toHaveLength(0);
    expect(f.queue).toHaveLength(1);
  });

  it('leaves the document in the queue when it could not be saved', async () => {
    const f = fakes({ legalEntityId: 7, direction: 'in', original: XML }, { code: '08006', message: 'down' });
    expect((await receivePeppol(f.db, 'ws', creds)).error).toBe('down');
    expect(f.queue).toHaveLength(1);
  });

  it('keeps an unreadable document for a person instead of dropping it', async () => {
    const f = fakes({ legalEntityId: 7, direction: 'in', original: '<broken' });
    expect((await receivePeppol(f.db, 'ws', creds)).received).toBe(1);
    expect(f.inserted[0]).toMatchObject({ status: 'unconfirmed', source: 'peppol' });
  });

  it('reads a plain or base64 original, and finds the guid wherever the event puts it', () => {
    expect(decodeOriginal(XML)).toBe(XML);
    expect(documentGuidOf(JSON.stringify([{ a: { document_guid: 'g' } }]))).toBe('g');
    expect(documentGuidOf('not json')).toBeNull();
  });

  it('gives a foreign invoice no myDATA type, because that is chosen when it is filed', () => {
    const parsed = parseEn16931(XML)!;
    expect(inboundRowOf({ ...parsed, number: 'INV-9' }, XML, GUID, 'now')).toMatchObject({ doc_type: null, supplier_invoice_number: 'INV-9' });
  });
});

describe('what a purchase from abroad is filed as', () => {
  it('follows goods or services, and EU or not', () => {
    expect([expenseFilingType('goods', true), expenseFilingType('goods', false), expenseFilingType('services', true), expenseFilingType('services', false)]).toEqual(['14.1', '14.2', '14.3', '14.4']);
    expect([vatReturnField('goods', true, 'x'), vatReturnField('goods', false, 'category2_7'), vatReturnField('services', false, 'x')]).toEqual(['VAT_364', 'VAT_362', 'VAT_366']);
    expect(filingBlockedReason({ issuer_country: 'EL' })).toMatch(/Greek/);
    expect(purchaseKindOf({ doc_type: '14.31', expenses_classification: [{ classification_type: 'E3_585_016' }, { classification_type: 'VAT_365' }] })).toBe('services');
    expect(filingBlockedReason({ issuer_country: 'DE' })).toBeNull();
  });
});
