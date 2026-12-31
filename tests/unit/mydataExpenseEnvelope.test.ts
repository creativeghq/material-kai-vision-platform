import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildExpenseEnvelope, expenseEnvelopeProblems, parseSendResponse,
  type ExpenseEnvelopeInput,
} from '../../supabase/functions/_shared/fiscal/mydata-expense-envelope';

const rent = (over: Partial<ExpenseEnvelopeInput> = {}): ExpenseEnvelopeInput => ({
  invoiceType: '16.1',
  series: 'A',
  aa: '1',
  issueDate: '2026-09-30',
  issuer: { vatNumber: '051047336', country: 'GR', branch: 0, name: 'Landlord' },
  counterpart: { vatNumber: '802349569', country: 'GR', branch: 0 },
  lines: [{
    lineNumber: 1, netValue: 250, vatCategory: 7, vatAmount: 0,
    vatExemptionCategory: 16, classifications: [{ category: 'category2_5', amount: 250 }],
  }],
  ...over,
});

describe('the myDATA expense envelope', () => {
  it('puts the elements in the order the schema demands', () => {
    const xml = buildExpenseEnvelope(rent());
    const order = ['<issuer>', '<counterpart>', '<invoiceHeader>', '<invoiceDetails>', '<invoiceSummary>'];
    const at = order.map((t) => xml.indexOf(t));
    expect(at.every((i) => i > -1), `missing one of ${order.join(' ')}`).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('and the header in ITS order', () => {
    const xml = buildExpenseEnvelope(rent());
    const order = ['<series>', '<aa>', '<issueDate>', '<invoiceType>', '<currency>'];
    const at = order.map((t) => xml.indexOf(t));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('names the purchase a credit note corrects, after the currency', () => {
    const xml = buildExpenseEnvelope(rent({ invoiceType: '14.31', correlatedMark: '400001234567890' }));
    expect(xml).toContain('<currency>EUR</currency><correlatedInvoices>400001234567890</correlatedInvoices></invoiceHeader>');
    expect(buildExpenseEnvelope(rent())).not.toContain('correlatedInvoices');
  });

  it('omits the counterpart for an entity entry, which has none', () => {
    const xml = buildExpenseEnvelope(rent({ invoiceType: '17.1', counterpart: undefined }));
    expect(xml).not.toContain('<counterpart>');
    expect(xml).toContain('<invoiceType>17.1</invoiceType>');
  });

  it('never sends a uid, mark or authentication code — AADE assigns those', () => {
    const xml = buildExpenseEnvelope(rent());
    for (const tag of ['<uid>', '<mark>', '<authenticationCode>']) {
      expect(xml, `${tag} must not be sent`).not.toContain(tag);
    }
  });

  it('escapes a party name rather than breaking the document with it', () => {
    const xml = buildExpenseEnvelope(rent({
      issuer: { vatNumber: '1', country: 'BG', branch: 0, name: 'A & B <Ltd>' },
    }));
    expect(xml).toContain('A &amp; B &lt;Ltd&gt;');
    expect(xml).not.toContain('<Ltd>');
  });

  it('states money to two decimals, never a float', () => {
    const xml = buildExpenseEnvelope(rent({
      lines: [{ lineNumber: 1, netValue: 0.1 + 0.2, vatCategory: 7, vatAmount: 0, vatExemptionCategory: 16, classifications: [{ category: 'c', amount: 0.3 }] }],
    }));
    expect(xml).toContain('<netValue>0.30</netValue>');
    expect(xml).not.toMatch(/0\.30000000000000004/);
  });

  it('totals the summary classification from the LINES', () => {
    const xml = buildExpenseEnvelope(rent({
      lines: [
        { lineNumber: 1, netValue: 100, vatCategory: 1, vatAmount: 24, classifications: [{ category: 'category2_5', amount: 100 }] },
        { lineNumber: 2, netValue: 50, vatCategory: 1, vatAmount: 12, classifications: [{ category: 'category2_5', amount: 50 }] },
      ],
    }));
    const summary = xml.slice(xml.indexOf('<invoiceSummary>'));
    expect(summary).toContain('<ecls:amount>150.00</ecls:amount>');
    expect(summary).toContain('<totalNetValue>150.00</totalNetValue>');
    expect(summary).toContain('<totalVatAmount>36.00</totalVatAmount>');
    expect(summary).toContain('<totalGrossValue>186.00</totalGrossValue>');
  });

  it('keeps two different categories apart in the summary', () => {
    const xml = buildExpenseEnvelope(rent({
      lines: [
        { lineNumber: 1, netValue: 100, vatCategory: 1, vatAmount: 24, classifications: [{ category: 'category2_5', amount: 100 }] },
        { lineNumber: 2, netValue: 40, vatCategory: 1, vatAmount: 9.6, classifications: [{ category: 'category2_6', amount: 40 }] },
      ],
    }));
    const summary = xml.slice(xml.indexOf('<invoiceSummary>'));
    expect(summary).toContain('category2_5');
    expect(summary).toContain('category2_6');
    expect(summary).toContain('<ecls:amount>100.00</ecls:amount>');
    expect(summary).toContain('<ecls:amount>40.00</ecls:amount>');
  });
});

describe('what is refused before the call rather than by AADE', () => {
  it('a 0% line with no exemption article', () => {
    const problems = expenseEnvelopeProblems(rent({
      lines: [{ lineNumber: 1, netValue: 250, vatCategory: 7, vatAmount: 0, classifications: [{ category: 'c', amount: 250 }] }],
    }));
    expect(problems.join(' ')).toMatch(/exemption article/);
  });

  it('a line with no expense classification', () => {
    const problems = expenseEnvelopeProblems(rent({
      lines: [{ lineNumber: 1, netValue: 250, vatCategory: 1, vatAmount: 60, classifications: [] }],
    }));
    expect(problems.join(' ')).toMatch(/classification/);
  });

  it('a sales document type, which a provider must carry instead', () => {
    expect(expenseEnvelopeProblems(rent({ invoiceType: '1.1' })).join(' ')).toMatch(/not an expense-side/);
  });

  it('and a well-formed rent document is not refused', () => {
    expect(expenseEnvelopeProblems(rent())).toEqual([]);
  });
});

const acquisition = (): ExpenseEnvelopeInput => ({
  invoiceType: '14.1', series: '0', aa: '77', issueDate: '2026-12-28',
  issuer: {
    vatNumber: 'BG999999999', country: 'BG', branch: 0, name: 'Supplier & Co',
    address: { street: 'Main', number: '1', postalCode: '1000', city: 'Sofia' },
  },
  counterpart: { vatNumber: '802349569', country: 'GR', branch: 0, name: 'Us' },
  lines: [{
    lineNumber: 1, netValue: 100, vatCategory: 1, vatAmount: 24,
    classifications: [
      { type: 'E3_102_004', category: 'category2_1', amount: 100 },
      { type: 'VAT_364', category: 'category2_1', amount: 100 },
    ],
  }],
});

describe('a purchase from abroad (14.x)', () => {
  it('names and addresses the foreign supplier, and never a Greek party (errors 219, 220)', () => {
    const xml = buildExpenseEnvelope(acquisition());
    const [issuer, counterpart] = [xml.slice(xml.indexOf('<issuer>'), xml.indexOf('</issuer>')), xml.slice(xml.indexOf('<counterpart>'), xml.indexOf('</counterpart>'))];
    expect(issuer).toContain('<name>Supplier &amp; Co</name><address><street>Main</street><number>1</number><postalCode>1000</postalCode><city>Sofia</city></address>');
    expect(counterpart).not.toContain('<name>');
    expect(buildExpenseEnvelope(rent())).not.toContain('<name>');
  });

  it('carries the E3 classification AND the VAT return field, on the line and in the summary', () => {
    const xml = buildExpenseEnvelope(acquisition());
    expect(xml.match(/E3_102_004/g)).toHaveLength(2);
    expect(xml.match(/VAT_364/g)).toHaveLength(2);
  });
});

describe('reading what AADE answered (response-v2.0.2.xsd)', () => {
  const success = '<?xml version="1.0"?><ResponseDoc><response><index>1</index><invoiceUid>ABC</invoiceUid><invoiceMark>400001234567890</invoiceMark><statusCode>Success</statusCode></response></ResponseDoc>';

  it('a MARK arrives as invoiceMark and is a filing', () => {
    const out = parseSendResponse(200, success);
    expect(out).toMatchObject({ ok: true, indeterminate: false, mark: '400001234567890', uid: 'ABC', errors: [] });
  });

  it('also when the document arrives escaped inside a string element', () => {
    const wrapped = `<string>${success.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</string>`;
    expect(parseSendResponse(200, wrapped).mark).toBe('400001234567890');
  });

  it('a stated error is a refusal, which may be retried', () => {
    const out = parseSendResponse(200, '<ResponseDoc><response><errors><error><message>Invalid vat category</message><code>214</code></error></errors><statusCode>ValidationError</statusCode></response></ResponseDoc>');
    expect(out).toMatchObject({ ok: false, indeterminate: false });
    expect(out.errors.join(' ')).toMatch(/214: Invalid vat category/);
  });

  it('no MARK and no reason is UNKNOWN, never a refusal somebody files again', () => {
    expect(parseSendResponse(504, '')).toMatchObject({ ok: false, indeterminate: true });
    expect(parseSendResponse(200, '<html>gateway</html>')).toMatchObject({ ok: false, indeterminate: true });
    expect(parseSendResponse(401, '')).toMatchObject({ ok: false, indeterminate: false });
  });
});

describe('the write-back after a filing', () => {
  const SEND = readFileSync(
    join(__dirname, '..', '..', 'supabase/functions/finance-mydata-send/index.ts'), 'utf8',
  );
  const RECORD = readFileSync(
    join(__dirname, '..', '..', 'src/modules/finance/services/inboundService.ts'), 'utf8',
  );

  it('stamps the MARK through the one function the sync uses too', () => {
    expect(SEND).toMatch(/outcome\.ok\s*\?\s*await service\.rpc\('stamp_expense_filing'/);
    const SYNC = readFileSync(join(__dirname, '..', '..', 'supabase/functions/finance-inbound-sync/index.ts'), 'utf8');
    const at = SYNC.indexOf("rpc('adopt_transmitted_document'");
    expect(at, 'a document filed from the app would come back as a second expense').toBeGreaterThan(-1);
    expect(at).toBeLessThan(SYNC.indexOf(".upsert(row, { onConflict: 'workspace_id,source,mark'"));
  });

  it('and the recorder writes recorded_by, not a created_by this table has never had', () => {
    const insert = RECORD.slice(RECORD.indexOf('recordExpenseDocument'));
    expect(insert.slice(0, 2000)).toMatch(/recorded_by:/);
    expect(insert.slice(0, 2000), 'inbound_documents has no created_by').not.toMatch(/created_by:/);
  });
});
