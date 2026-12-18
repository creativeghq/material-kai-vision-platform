/** What the myDATA envelope has to say for the provider to accept it at all. */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';

import { buildNovusPayload } from '../../supabase/functions/_shared/fiscal/novus.ts';
import { fiscalDate, mydataCountry, type FiscalInvoiceInput } from '../../supabase/functions/_shared/fiscal/types.ts';
import { assertLineVatAgrees } from '../../supabase/functions/_shared/fiscal/invoice-builder.ts';
import {
  mydataIncomeClassificationType,
  mydataIncomeClassificationCategory,
} from '@/services/fiscal/fiscalVocabulary';

const issuer = {
  vatNumber: '802349569', country: 'GR', branch: 0,
  name: 'MATERIALS BANK', profession: 'Δομικά υλικά', taxOffice: 'Θεσσαλονίκης',
  address: { street: 'ΔΗΜΗΤΡΙΟΥ ΧΑΡΙΣΗ', number: '10', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ', country: 'GR' },
};
const counterpart = {
  vatNumber: '026883248', country: 'GR', branch: 0, name: 'ΥΔΡΑΥΛΙΚΟΣ ΑΕ',
  address: { street: 'Ζωγράφου', number: '500', postalCode: '11527', city: 'Ζωγράφου', country: 'GR' },
};

const line = (over: Record<string, unknown> = {}) => ({
  lineNumber: 1, description: 'Πλακίδιο 60x60', quantity: 1, measurementUnitLabel: 'ΤΜΧ',
  unitPrice: 100, netValue: 100, vatCategory: 1, vatPercent: 24, vatAmount: 24,
  incomeClassificationType: 'E3_561_001', incomeClassificationCategory: 'category1_1',
  ...over,
});

const invoice = (over: Partial<FiscalInvoiceInput> = {}): FiscalInvoiceInput => ({
  issuer, counterpart,
  header: { series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '1.1', currency: 'EUR', ...(over.header ?? {}) },
  lines: (over.lines as any) ?? [line()],
  summary: {
    totalNetValue: 100, totalVatAmount: 24, totalGrossValue: 124,
    incomeClassificationType: 'E3_561_001', incomeClassificationCategory: 'category1_1',
    ...(over.summary ?? {}),
  },
  ...over,
} as FiscalInvoiceInput);

const doc = (input: FiscalInvoiceInput) => (buildNovusPayload(input) as any).invoice[0];

describe('the printed payment method is sent, and it names the code that is transmitted', () => {
  it('always carries paymentMethodInvoiceLabel — its absence is a 400 on every document', () => {
    const d = doc(invoice());
    expect(d.providerAdditionalInvoiceDetails.additionalDetails.paymentMethodInvoiceLabel).toBeTruthy();
  });

  it('derives the label from the transmitted code, so the two cannot disagree', () => {
    const cash = doc(invoice({ paymentMethods: [{ type: 3, amount: 124 }] } as any));
    expect(cash.paymentMethods[0].type).toBe(3);
    expect(cash.providerAdditionalInvoiceDetails.additionalDetails.paymentMethodInvoiceLabel).toBe('Cash');

    const pos = doc(invoice({ paymentMethods: [{ type: 7, amount: 124 }] } as any));
    expect(pos.providerAdditionalInvoiceDetails.additionalDetails.paymentMethodInvoiceLabel).toBe('POS / e-POS');
  });

  it('labels the FALLBACK method when the document records none — 5, on credit', () => {
    const d = doc(invoice());
    expect(d.paymentMethods[0].type).toBe(5);
    expect(d.providerAdditionalInvoiceDetails.additionalDetails.paymentMethodInvoiceLabel).toBe('On Credit');
  });

  it('follows the document language for the printed name', () => {
    const el = doc(invoice({ documentLanguageCode: 'EL', paymentMethods: [{ type: 3, amount: 124 }] } as any));
    expect(el.providerAdditionalInvoiceDetails.additionalDetails.paymentMethodInvoiceLabel).toBe('Μετρητά');
  });
});

describe('the summary classification is DERIVED from the lines, never restated', () => {
  it('sums per (type, category) pair — two classifications produce two summary entries', () => {
    const d = doc(invoice({
      lines: [
        line({ lineNumber: 1, netValue: 100 }),
        line({ lineNumber: 2, netValue: 50, incomeClassificationCategory: 'category1_3' }),
        line({ lineNumber: 3, netValue: 25, incomeClassificationCategory: 'category1_3' }),
      ],
    } as any));
    expect(d.invoiceSummary.incomeClassification).toEqual([
      { classificationType: 'E3_561_001', classificationCategory: 'category1_1', amount: 100 },
      { classificationType: 'E3_561_001', classificationCategory: 'category1_3', amount: 75 },
    ]);
  });

  it('matches the LINE totals exactly — AADE cross-checks the two (311/312/321)', () => {
    const d = doc(invoice({
      lines: [line({ lineNumber: 1, netValue: 33.33 }), line({ lineNumber: 2, netValue: 66.67 })],
    } as any));
    const summed = d.invoiceSummary.incomeClassification.reduce((s: number, c: any) => s + c.amount, 0);
    const lineTotal = d.invoiceDetails.reduce((s: number, l: any) => s + l.incomeClassification[0].amount, 0);
    expect(summed).toBe(Math.round(lineTotal * 100) / 100);
  });

  it('falls back to the document-level pair only when NO line carries one', () => {
    const d = doc(invoice({
      lines: [line({ incomeClassificationType: undefined, incomeClassificationCategory: undefined })],
    } as any));
    expect(d.invoiceSummary.incomeClassification).toEqual([
      { classificationType: 'E3_561_001', classificationCategory: 'category1_1', amount: 100 },
    ]);
  });
});

describe('a movement document is a different envelope, not an invoice with zero totals', () => {
  const movement = (over: Record<string, unknown> = {}) => invoice({
    header: {
      series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '9.3', currency: 'EUR',
      movePurpose: 1, movePurposeLabel: 'Πώληση',
      loadingAddress: { street: 'ΧΑΡΙΣΗ', number: '10', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ' },
      deliveryAddress: { street: 'Ζωγράφου', number: '500', postalCode: '11527', city: 'Ζωγράφου' },
      ...over,
    },
    lines: [line({ unitPrice: 0, netValue: 0, vatCategory: 8, vatPercent: 0, vatAmount: 0 })],
    summary: { totalNetValue: 0, totalVatAmount: 0, totalGrossValue: 0 },
  } as any);

  it('omits paymentMethods and currency — both are FORBIDDEN there (205)', () => {
    const d = doc(movement());
    expect(d.paymentMethods).toBeUndefined();
    expect(d.invoiceHeader.currency).toBeUndefined();
  });

  it('carries itemDescr and the NUMERIC measurementUnit per line (230)', () => {
    const d = doc(movement());
    expect(d.invoiceDetails[0].itemDescr).toBe('Πλακίδιο 60x60');
    expect(d.invoiceDetails[0].measurementUnit).toBe(1);
  });

  it('carries the issuer name + address and the counterpart name (204)', () => {
    const d = doc(movement());
    expect(d.issuer.name).toBe('MATERIALS BANK');
    expect(d.issuer.address.city).toBe('ΘΕΣΣΑΛΟΝΙΚΗ');
    expect(d.counterpart.name).toBe('ΥΔΡΑΥΛΙΚΟΣ ΑΕ');
  });

  it('classifies as category3 (Transport) with no income type, on the line AND the summary', () => {
    const d = doc(movement());
    expect(d.invoiceDetails[0].incomeClassification).toEqual([{ classificationCategory: 'category3', amount: 0 }]);
    expect(d.invoiceSummary.incomeClassification).toEqual([{ classificationCategory: 'category3', amount: 0 }]);
  });

  it('leaves an ordinary invoice untouched — none of the movement fields appear', () => {
    const d = doc(invoice());
    expect(d.invoiceHeader.currency).toBe('EUR');
    expect(d.paymentMethods).toBeTruthy();
    expect(d.invoiceDetails[0].itemDescr).toBeUndefined();
    expect(d.invoiceDetails[0].measurementUnit).toBeUndefined();
    expect(d.issuer.name).toBeUndefined();
  });

  it('REFUSES a movement line whose unit has no AADE code rather than guessing one', () => {
    expect(() => doc(movement() && invoice({
      header: {
        series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '9.3', currency: 'EUR',
        movePurpose: 1,
        loadingAddress: { street: 'ΧΑΡΙΣΗ', number: '10', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ' },
        deliveryAddress: { street: 'Ζωγράφου', number: '500', postalCode: '11527', city: 'Ζωγράφου' },
      },
      lines: [line({ measurementUnitLabel: 'crate', unitPrice: 0, netValue: 0, vatCategory: 8, vatPercent: 0, vatAmount: 0 })],
      summary: { totalNetValue: 0, totalVatAmount: 0, totalGrossValue: 0 },
    } as any))).toThrow(/measurement_unit code/i);
  });

  it('REFUSES purpose 8 addressed to someone else — an internal transfer is to yourself (286)', () => {
    expect(() => doc(movement({ movePurpose: 8 }))).toThrow(/Ενδοδιακίνηση|internal transfer/i);
  });
});

describe('a movement document is addressed to somebody even when they have no VAT number', () => {
  it('keeps the counterpart block for a 9.3 to a private customer — 204 needs the name', () => {
    const d = doc(invoice({
      counterpart: { vatNumber: '', country: 'GR', branch: 0, name: 'Ιδιώτης πελάτης' },
      header: {
        series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '9.3', currency: 'EUR',
        movePurpose: 1,
        loadingAddress: { street: 'ΧΑΡΙΣΗ', number: '10', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ' },
        deliveryAddress: { street: 'Ζωγράφου', number: '500', postalCode: '11527', city: 'Ζωγράφου' },
      },
      lines: [line({ unitPrice: 0, netValue: 0, vatCategory: 8, vatPercent: 0, vatAmount: 0 })],
      summary: { totalNetValue: 0, totalVatAmount: 0, totalGrossValue: 0 },
    } as any));
    expect(d.counterpart).toBeTruthy();
    expect(d.counterpart.name).toBe('Ιδιώτης πελάτης');
  });

  it('still drops the counterpart on a RETAIL invoice — that is what makes it retail', () => {
    const d = doc(invoice({
      counterpart: { vatNumber: '', country: 'GR', branch: 0, name: 'Λιανική' },
      header: { series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '11.1', currency: 'EUR' },
    } as any));
    expect(d.counterpart).toBeUndefined();
  });
});

describe('the unit code resolves the way units are actually written', () => {
  it('matches unaccented Greek capitals — ΚΙΛΑ is how a document spells it', () => {
    const movementWith = (unit: string) => doc(invoice({
      header: {
        series: 'MK', aa: '1', issueDate: '2026-09-06', invoiceType: '9.3', currency: 'EUR',
        movePurpose: 1,
        loadingAddress: { street: 'ΧΑΡΙΣΗ', number: '10', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ' },
        deliveryAddress: { street: 'Ζωγράφου', number: '500', postalCode: '11527', city: 'Ζωγράφου' },
      },
      lines: [line({ measurementUnitLabel: unit, unitPrice: 0, netValue: 0, vatCategory: 8, vatPercent: 0, vatAmount: 0 })],
      summary: { totalNetValue: 0, totalVatAmount: 0, totalGrossValue: 0 },
    } as any));
    expect(movementWith('ΚΙΛΑ').invoiceDetails[0].measurementUnit).toBe(2);
    expect(movementWith('κιλά').invoiceDetails[0].measurementUnit).toBe(2);
    expect(movementWith('ΛΙΤΡΑ').invoiceDetails[0].measurementUnit).toBe(3);
    expect(movementWith('Τ.Μ.').invoiceDetails[0].measurementUnit).toBe(5);
  });
});

describe('the provider routes and body shapes, as the swagger declares them', () => {
  const src = readFileSync(
    join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'fiscal', 'novus.ts'),
    'utf8',
  );

  it('POSTs an ARRAY to CompletionPosInvoices — a bare object is a 400', () => {
    // `List<SendInvoicesAfterPosPaymentRequest>`. Sending the object meant the POS completion had
    // never once succeeded: card charged, receipt held, no legal document filed.
    const body = src.slice(src.indexOf('CompletionPosInvoices'), src.indexOf('CompletionPosInvoices') + 1400);
    expect(body).toMatch(/body:\s*JSON\.stringify\(\[\{/);
  });

  it('sends a B2G invoice to SendInvoicesB2G, not to SendInvoices', () => {
    // `ProviderInvoice` has no `providerB2gAdditionalInvoiceDetails` property, and the JSON
    // binder drops unknown members — so the plain route silently discarded every B2G field.
    expect(src).toMatch(/input\.b2g\s*\?\s*'SendInvoicesB2G'\s*:\s*'SendInvoices'/);
  });

  it('passes the MARK as the body and the terminal/payment as QUERY on the deferred-signature pair', () => {
    for (const route of ['AskSignatureForOldInvoice', 'CompletionAskSignatureForOldInvoice']) {
      const at = src.indexOf(`Provider/${route}`);
      expect(at, `${route} not called`).toBeGreaterThan(-1);
      const block = src.slice(at, at + 700);
      expect(block, `${route} must send the MARK as a bare number body`)
        .toMatch(/body:\s*JSON\.stringify\(Number\(input\.invoiceMark\)\)/);
      expect(block, `${route} must carry its parameters in the query string`).toContain('qs.toString()');
    }
  });

  it('reads the provider credit pool directly instead of inferring it from a spend', () => {
    expect(src).toContain('GetCreditsBalance');
  });
});

describe('a 228 is resolved by CHECKING, never by taking the provider at its word', () => {
  const edge = stripComments(readFileSync(
    join(__dirname, '..', '..', 'supabase', 'functions', 'finance-issue-invoice', 'index.ts'), 'utf8'));

  it('adopts the filed MARK only when series, AA and gross all match', () => {
    // The same 228 is what a numbering collision looks like. Adopting on the MARK alone would
    // stamp this invoice with a different document's legal number.
    expect(edge).toMatch(/duplicateOf\?\.mark/);
    expect(edge).toMatch(/invoiceHeader\?\.series/);
    expect(edge).toMatch(/invoiceHeader\?\.aa/);
    expect(edge).toMatch(/totalGrossValue/);
    expect(edge).toMatch(/sameDocument/);
  });

  it('reports a numbering collision as one, rather than failing quietly', () => {
    expect(edge).toMatch(/numbering collision/i);
  });

  it('marks a recovered transmission as recovered, so it is not mistaken for a fresh one', () => {
    expect(edge).toContain('recoveredFromDuplicate');
  });
});

describe('a movement cancellation goes to the route for its own direction of goods', () => {
  const edge = stripComments(readFileSync(
    join(__dirname, '..', '..', 'supabase', 'functions', 'finance-issue-invoice', 'index.ts'), 'utf8'));
  const conn = stripComments(readFileSync(
    join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'fiscal', 'novus.ts'), 'utf8'));

  it('the connector implements BOTH cancellation routes', () => {
    expect(conn).toContain('CancelDeliveryNote');
    expect(conn).toContain('CancelReceivingNote');
  });

  it('shares one body between them rather than duplicating the success contract', () => {
    expect(conn).toMatch(/function cancelMovement/);
  });

  it('the edge function picks the route from the note kind, not from a single hardcoded one', () => {
    // A goods RECEIPT sent to the delivery route comes back 301 "not found" — on precisely the
    // notes nobody tests, because the inbound ones are the rarer half.
    expect(edge).toMatch(/kind === 'receipt'/);
    expect(edge).toMatch(/cancelReceivingNote/);
    expect(edge).toMatch(/cancelFn\(/);
  });
});

describe('a document declares the right ledger, or none at all', () => {
  // All three verdicts were read off the sandbox: sending the wrong ledger is a hard rejection,
  // and until this existed the connector sent `incomeClassification` on everything — so
  // self-billing (231), a Titlos Ktisis (231) and a self-delivery (331) could never transmit.
  const withHeader = (header: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    doc(invoice({
      header: { series: 'MK', aa: '1', issueDate: '2026-09-06', currency: 'EUR', invoiceType: '1.1', ...header },
      ...over,
    } as any));

  it('a SELF-BILLED document declares neither ledger', () => {
    const d = withHeader({ selfPricing: true });
    expect(d.invoiceSummary.incomeClassification).toBeUndefined();
    expect(d.invoiceSummary.expensesClassification).toBeUndefined();
    expect(d.invoiceDetails[0].incomeClassification).toBeUndefined();
    expect(d.invoiceDetails[0].expensesClassification).toBeUndefined();
  });

  it('a proof of expenditure (3.1) declares EXPENSES, never income', () => {
    const d = withHeader({ invoiceType: '3.1' }, {
      lines: [line({ expenseClassificationType: 'E3_102_002', expenseClassificationCategory: 'category2_1' })],
    });
    expect(d.invoiceDetails[0].incomeClassification).toBeUndefined();
    expect(d.invoiceDetails[0].expensesClassification).toEqual([
      { classificationType: 'E3_102_002', classificationCategory: 'category2_1', amount: 100 },
    ]);
    expect(d.invoiceSummary.expensesClassification).toEqual([
      { classificationType: 'E3_102_002', classificationCategory: 'category2_1', amount: 100 },
    ]);
    expect(d.invoiceSummary.incomeClassification).toBeUndefined();
  });

  it('REFUSES a proof of expenditure that does not say what kind of expense it was', () => {
    expect(() => withHeader({ invoiceType: '3.1' })).toThrow(/EXPENSE classification/i);
  });

  it('a self-delivery (6.1) uses its own income pair, not the sales one', () => {
    expect(mydataIncomeClassificationType('6.1')).toBe('E3_595');
    expect(mydataIncomeClassificationCategory('6.1')).toBe('category1_6');
  });

  it('an ordinary sales invoice still declares income only', () => {
    const d = withHeader({});
    expect(d.invoiceSummary.incomeClassification).toBeTruthy();
    expect(d.invoiceSummary.expensesClassification).toBeUndefined();
  });
});

describe('income classification is derived from the document type, not defaulted flat', () => {
  it.each([
    ['1.1', 'E3_561_001', 'category1_1'],
    ['2.1', 'E3_561_001', 'category1_3'],
    ['11.1', 'E3_561_003', 'category1_1'],
    ['11.2', 'E3_561_003', 'category1_3'],
    ['11.4', 'E3_561_003', 'category1_1'],
    ['5.1', 'E3_561_001', 'category1_1'],
  ])('%s → %s / %s', (docType, expectedType, expectedCategory) => {
    expect(mydataIncomeClassificationType(docType)).toBe(expectedType);
    expect(mydataIncomeClassificationCategory(docType)).toBe(expectedCategory);
  });

  it('never answers the wholesale-goods pair for a retail or service document', () => {
    // The exact combination the provider refused: 11.1 with E3_561_001 (313), 2.1 with
    // category1_1 (331).
    expect(mydataIncomeClassificationType('11.1')).not.toBe('E3_561_001');
    expect(mydataIncomeClassificationCategory('2.1')).not.toBe('category1_1');
  });
});

describe('what the provider refuses is never sent (#465, sandbox 2026-09-27)', () => {
  it('drops an ECR token on a card line — the provider answers HTTP 400 for it', () => {
    const d = doc(invoice({ paymentMethods: [{ type: 7, amount: 124, terminalId: 'T1', posNspId: 1, tid: 'X9', ecrToken: { signingAuthor: 'A', signature: 'B' } }] } as any));
    expect(d.paymentMethods[0]).toMatchObject({ type: 7, terminalId: 'T1', posNspId: 1, tid: 'X9' });
    expect(JSON.stringify(d)).not.toMatch(/ECRToken/i);
  });

  it('refuses invoiceVariationType — AADE forbids it on the provider channel (205)', () => {
    expect(() => doc(invoice({ header: { invoiceVariationType: 1 } } as any))).toThrow(/ERP channel/);
  });

  it('labels the correlated invoices whenever it correlates any', () => {
    const d = doc(invoice({ header: { invoiceType: '5.1' }, correlatedInvoices: [400001971580767] } as any));
    expect(d.invoiceHeader.correlatedInvoices).toEqual([400001971580767]);
    expect(d.invoiceHeader.correlatedInvoicesLabel).toBeTruthy();
  });
});

describe('a B2G invoice carries what the public-sector route requires', () => {
  const b2g = { contractReference: '0', buyerReference: 'x', credits: [{ accountIdentifier: 'GR1601101250000000012300695' }] };

  it('refuses a line with no CPV code, and a document with no payment account', () => {
    expect(() => doc(invoice({ b2g } as any))).toThrow(/CPV/);
    expect(() => doc(invoice({ b2g: { ...b2g, credits: [] }, lines: [line({ cpvCode: '44111000-4' })] } as any)))
      .toThrow(/IBAN/);
  });

  it('emits the CPV twice over, the UN/ECE unit, the IBAN and a delivery block', () => {
    const d = doc(invoice({ b2g, lines: [line({ cpvCode: '44111000-4', measurementUnitLabel: 'm2' })] } as any));
    expect(d.invoiceDetails[0]).toMatchObject({
      itemCodification: '44111000-4',
      QuantityUnitsUblCode: 'MTK',
      itemClassificationIdentifiers: [{ classificationIdentifier: '44111000-4', classificationIdentifierScheme: 'STI' }],
    });
    expect(d.providerB2gAdditionalInvoiceDetails.credits[0].accountIdentifier).toMatch(/^GR/);
    expect(d.providerB2gAdditionalInvoiceDetails.deliveryDetails).toBeDefined();
  });

  it('leaves an ordinary invoice without any B2G line field', () => {
    const d = doc(invoice());
    expect(d.invoiceDetails[0].itemCodification).toBeUndefined();
    expect(d.providerB2gAdditionalInvoiceDetails).toBeUndefined();
  });
});

describe('an 8.4 card receipt restates income, so it classifies as informational', () => {
  it('uses category1_95 with no type on the line and the summary, and names the settled MARKs as correlated', () => {
    const d = doc(invoice({
      header: { invoiceType: '8.4' },
      correlatedInvoices: [400001971580791],
      paymentMethods: [{ type: 7, amount: 124, terminalId: 'T1', posNspId: 1 }],
    } as any));
    expect(d.invoiceDetails[0].incomeClassification).toEqual([{ classificationCategory: 'category1_95', amount: 100 }]);
    expect(d.invoiceSummary.incomeClassification).toEqual([{ classificationCategory: 'category1_95', amount: 100 }]);
    expect(d.invoiceHeader.correlatedInvoices).toEqual([400001971580791]);
  });

  it('sends multipleConnectedMarks on an invoice that closes delivery notes', () => {
    const d = doc(invoice({ header: { invoiceType: '1.1', multipleConnectedMarks: [400001978221503] } } as any));
    expect(d.invoiceHeader.multipleConnectedMarks).toEqual([400001978221503]);
  });

  it('refuses multipleConnectedMarks on a type myDATA does not accept it on, rather than dropping it', () => {
    expect(() => doc(invoice({ header: { invoiceType: '5.1', multipleConnectedMarks: [1] } } as any))).toThrow(/does not accept it/);
  });
});

describe('a lost answer is reconciled with the provider before anything is resent', () => {
  const edge = stripComments(readFileSync(
    join(__dirname, '..', '..', 'supabase', 'functions', 'finance-issue-invoice', 'index.ts'), 'utf8'));

  it('every transmitting path — invoice, credit note, delivery note — goes through the one reconciler', () => {
    expect((edge.match(/reconcileWithProvider\(resolved\.resolved\.connector/g) ?? []).length).toBe(3);
  });

  it('a resend after an outage carries transmissionFailure and is recorded as having done so', () => {
    expect((edge.match(/transmissionFailure: (inv|cn|dn)Outage\.flag/g) ?? []).length).toBe(3);
    expect((edge.match(/sent_transmission_failure: (inv|cn|dn)Outage\.flag \? 1 : null/g) ?? []).length).toBe(3);
  });
});

describe('the finance-manager check is called with the argument the function declares', () => {
  it('passes p_workspace_id at every edge call site — a wrong name makes PostgREST miss the function and refuse everyone', () => {
    const root = join(__dirname, '..', '..', 'supabase', 'functions');
    const offenders: string[] = [];
    for (const dir of readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const file = join(root, dir.name, 'index.ts');
      if (!existsSync(file)) continue;
      const src = stripComments(readFileSync(file, 'utf8'));
      for (const m of src.matchAll(/rpc\(\s*'is_workspace_finance_manager'\s*,\s*\{\s*(\w+)\s*:/g)) {
        if (m[1] !== 'p_workspace_id') offenders.push(`${dir.name}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('a party country is ISO 3166-1, never the VIES prefix', () => {
  it('maps EL to GR, keeps other codes, and defaults an empty one to GR', () => {
    expect(mydataCountry('EL')).toBe('GR');
    expect(mydataCountry(' el ')).toBe('GR');
    expect(mydataCountry('CY')).toBe('CY');
    expect(mydataCountry(null)).toBe('GR');
  });

  it('routes every country_code the envelope builder reads through mydataCountry', () => {
    const src = stripComments(readFileSync('supabase/functions/_shared/fiscal/invoice-builder.ts', 'utf8'));
    const reads = src.split('\n').filter((l) => /country_code/.test(l) && /country\s*[:=]/.test(l));
    expect(reads.length).toBeGreaterThan(0);
    for (const l of reads) expect(l).toMatch(/mydataCountry\(/);
  });
});

describe('otherCorrelatedEntities is a header fact, and 1.5 moves no goods', () => {
  const hdr = { series: 'MK', aa: '1', issueDate: '2026-09-06', currency: 'EUR' };
  const principal = { vatNumber: '094019245', country: 'GR', branch: 0, type: 1 };
  const addr = { street: 'Ζωγράφου', number: '5', postalCode: '11527', city: 'Αθήνα' };

  it('emits it on a 1.4 with no transport block at all', () => {
    const d = doc(invoice({ header: { ...hdr, invoiceType: '1.4', otherCorrelatedEntities: [principal] } as any }));
    expect(d.invoiceHeader.otherCorrelatedEntities[0].entityData.vatNumber).toBe('094019245');
    expect(d.invoiceHeader.otherDeliveryNoteHeader).toBeUndefined();
  });

  it('refuses a 1.5 carrying transport details', () => {
    expect(() => doc(invoice({ header: { ...hdr, invoiceType: '1.5', movePurpose: 1, loadingAddress: addr, deliveryAddress: addr } as any })))
      .toThrow(/1\.5/);
  });

  it('the builder reads correlated_entities outside the has_shipping block', () => {
    const src = stripComments(readFileSync('supabase/functions/_shared/fiscal/invoice-builder.ts', 'utf8'));
    const movement = src.slice(src.indexOf('const movement = inv.has_shipping'), src.indexOf('const b2gRaw'));
    expect(movement).not.toMatch(/inv\.correlated_entities/);
    expect(src).toMatch(/correlatedEntitiesFrom\(inv\.correlated_entities\)/);
  });
});

describe('the filed date and the filed VAT are the ones in our books (#479 F2, F3)', () => {
  it('dates a document by the Athens day, not the UTC one', () => {
    expect(fiscalDate('2026-10-12T22:30:00Z')).toBe('2026-10-13');
    expect(fiscalDate('2026-10-13T10:00:00Z')).toBe('2026-10-13');
  });

  it('no builder slices issued_at into a UTC date', () => {
    const src = stripComments(readFileSync('supabase/functions/_shared/fiscal/invoice-builder.ts', 'utf8'));
    expect(src).not.toMatch(/issued_at[^\n]*\.slice\(0,\s*10\)/);
  });

  it('refuses a line whose stored VAT is at another rate than the one it would be filed at', () => {
    expect(() => assertLineVatAgrees(13, 100, 24, 24, 'invoice X line 1')).toThrow(/stored VAT is 13\.00/);
    expect(assertLineVatAgrees(13, 100, 13, 13, 'x')).toBe(13);
    expect(assertLineVatAgrees(24.01, 100, 24, 24, 'x')).toBe(24);
    expect(assertLineVatAgrees(null, 100, 24, 24, 'x')).toBe(24);
  });
});

describe('the provider prints the title of the type we send, never a fixed one', () => {
  const hdr = { series: 'ΑΛΠ', aa: '1', issueDate: '2026-10-14', currency: 'EUR' };
  const label = (invoiceType: string, lang = 'EL') =>
    doc(invoice({ header: { ...hdr, invoiceType } as any, documentLanguageCode: lang } as any))
      .providerAdditionalInvoiceDetails.additionalDetails.documentLabel;

  it('titles a retail receipt as a receipt, not a sales invoice', () => {
    expect(label('11.1')).toBe('Απόδειξη Λιανικής Πώλησης');
    expect(label('11.4')).toBe('Πιστωτικό Στοιχείο Λιανικής');
    expect(label('1.1')).toBe('Τιμολόγιο Πώλησης');
    expect(label('11.1', 'EN')).toBe('Retail Sales Receipt');
  });

  it('holds no hard-coded document title in the connector or the builder', () => {
    for (const f of ['novus.ts', 'invoice-builder.ts']) {
      const src = stripComments(readFileSync(`supabase/functions/_shared/fiscal/${f}`, 'utf8'));
      expect(src).not.toMatch(/'Τιμολόγιο Πώλησης'|'Πιστωτικό Τιμολόγιο'|'Πιστωτικό Στοιχείο Λιανικής'/);
    }
  });
});

describe('an invoice with shipping is a ΤΔΑ only when it says so (Novus 1.1 delivery-note example)', () => {
  const shipping = {
    movePurpose: 1, movePurposeLabel: 'Πώληση', dispatchDate: '2026-11-11', dispatchTime: '10:30:00',
    loadingAddress: { street: 'ΔΗΜΗΤΡΙΟΥ ΧΑΡΙΣΗ', number: '14', postalCode: '54352', city: 'ΘΕΣΣΑΛΟΝΙΚΗ' },
    deliveryAddress: { street: 'Κεντρική', number: '1', postalCode: '63077', city: 'Κρυοπηγή' },
  };
  const tda = (over: Record<string, unknown>) => doc(invoice({
    header: { series: 'MK', aa: '1', issueDate: '2026-11-10', invoiceType: '1.1', currency: 'EUR', ...shipping, ...over },
  } as any));

  it('with isDeliveryNote: flag inside invoiceHeader, itemDescr and unit on the lines, addresses in otherDeliveryNoteHeader', () => {
    const d = tda({ isDeliveryNote: true });
    expect(d.invoiceHeader.isDeliveryNote).toBe(true);
    expect(d.invoiceHeader.otherDeliveryNoteHeader.deliveryAddress.postalCode).toBe('63077');
    expect(d.invoiceDetails[0].itemDescr).toBe('Πλακίδιο 60x60');
    expect(d.invoiceDetails[0].measurementUnit).toBe(1);
    expect(d.paymentMethods).toBeTruthy();
  });

  it('without it: transport header only — AADE refused itemDescr (247), the names (219/220) and issuer address (205)', () => {
    const d = tda({});
    expect(d.invoiceHeader.isDeliveryNote).toBeUndefined();
    expect(d.invoiceDetails[0].itemDescr).toBeUndefined();
    expect(d.issuer.name).toBeUndefined();
    expect(d.issuer.address).toBeUndefined();
    expect(d.counterpart.name).toBeUndefined();
  });
});
