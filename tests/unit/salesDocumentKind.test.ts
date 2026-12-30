/**
 * Sales-document-kind guard — the same shape as the money-derivation guard, for a business rule
 * instead of a money quantity.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  buyerIsConsumer,
  salesDocumentKindFor,
  salesDocumentKindLabel,
  saleRegimeIsZeroRated,
  mydataSaleRegimeExemption,
} from '../../src/modules/finance/utils/salesDocumentKind';
import { stripComments as sharedStripComments, blankComments as sharedBlankComments } from '../helpers/stripComments';

const ROOT = process.cwd();
const SCAN_DIRS = ['src/modules/finance', 'src/modules/quotes', 'src/pages/Admin'];

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e)) out.push(p);
  }
  return out;
}

/** Strip comments so prose describing the old bug doesn't trip the scanner. */
function stripComments(src: string): string {
  return sharedStripComments(src);
}

describe('the rule itself', () => {
  it('a linked CRM company is always a business', () => {
    expect(buyerIsConsumer({ isCompany: true })).toBe(false);
    expect(salesDocumentKindFor({ isCompany: true })).toBe('invoice');
  });

  it('THE REGRESSION: a sole trader — a contact with an ΑΦΜ — is a business, not retail', () => {
    const soleTrader = { isCompany: false, vatNumber: '123456789', contactType: 'person' };
    expect(buyerIsConsumer(soleTrader)).toBe(false);
    expect(salesDocumentKindFor(soleTrader)).toBe('invoice');
  });

  it('a contact marked as a company is a business even with no VAT captured yet', () => {
    expect(salesDocumentKindFor({ isCompany: false, contactType: 'company' })).toBe('invoice');
  });

  it('a bare contact with no VAT identity is a consumer → retail receipt', () => {
    expect(buyerIsConsumer({ isCompany: false, vatNumber: null, contactType: 'person' })).toBe(true);
    expect(salesDocumentKindFor({ isCompany: false, vatNumber: '   ', contactType: null })).toBe('receipt');
  });

  it('an UNRESOLVED buyer is not treated as a consumer — that would silently restrict them', () => {
    expect(buyerIsConsumer(null)).toBe(false);
    expect(salesDocumentKindFor(undefined)).toBe('invoice');
  });

  it('labels are stable (they appear on issue buttons and in the payment dialog)', () => {
    expect(salesDocumentKindLabel('invoice')).toBe('Invoice');
    expect(salesDocumentKindLabel('receipt')).toBe('Receipt');
  });
});

describe('nobody re-derives the rule', () => {
  const files = SCAN_DIRS.flatMap((d) => walk(join(ROOT, d)));

  it('scans a non-trivial number of files (guards against a silently-empty walk)', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('no surface decides invoice-vs-receipt from the company link alone', () => {
    // The exact defect: a ternary that picks a document kind off *_company_id being set.
    const RE = /customer_company_id\s*\?[^;\n]*['"](?:invoice|receipt)['"]/i;
    const offenders: string[] = [];
    for (const f of files) {
      const src = stripComments(readFileSync(f, 'utf8'));
      if (RE.test(src)) offenders.push(relative(ROOT, f));
    }
    expect(
      offenders,
      `These decide the sales document from the company link, ignoring a contact's VAT number ` +
        `(a sole trader is a business): ${offenders.join(', ')}. ` +
        `Resolve the buyer with financeService.getBuyerIdentity and call salesDocumentKindFor.`,
    ).toEqual([]);
  });

  it('no surface re-implements the VAT/contact_type consumer test inline', () => {
    // A second copy of "has a vat_number OR contact_type === 'company'" is the rule restated.
    const RE = /contact_type\s*===\s*['"]company['"]/;
    const offenders: string[] = [];
    for (const f of files) {
      if (/salesDocumentKind\.ts$/.test(f)) continue; // the one definition
      const src = stripComments(readFileSync(f, 'utf8'));
      if (RE.test(src)) offenders.push(relative(ROOT, f));
    }
    expect(
      offenders,
      `These restate the business-vs-consumer test: ${offenders.join(', ')}. ` +
        `Import buyerIsConsumer from src/modules/finance/utils/salesDocumentKind.ts instead.`,
    ).toEqual([]);
  });
});

/** The SECOND axis: what is being supplied. */
import {
  supplyKindOf, mydataSalesDocumentType, mydataSalesDocumentReason, mydataSaleRegimeExemption,
  documentTakesWithholding,
} from '@/modules/finance/utils/salesDocumentKind';
import { invoiceFormSource } from '../helpers/invoiceFormSource';

const BUSINESS = { isCompany: true };
const CONSUMER = { isCompany: false, vatNumber: null, contactType: 'private' };

describe('what the lines are supplying', () => {
  it('reads services, goods and mixed off the lines', () => {
    expect(supplyKindOf([{ item_type: 'service' }])).toBe('services');
    expect(supplyKindOf([{ item_type: 'good' }])).toBe('goods');
    expect(supplyKindOf([{ item_type: 'good' }, { item_type: 'service' }])).toBe('mixed');
  });

  it('a line with no product votes for NOTHING', () => {
    // "We do not know" and "it is goods" are different states, and only the first should change
    // when somebody attaches a product later. Every order line in this workspace is a custom
    // line today, so reading them as goods would look identical to knowing.
    expect(supplyKindOf([{}])).toBe('unknown');
    expect(supplyKindOf([{ item_type: null }, { item_type: '' }])).toBe('unknown');
    expect(supplyKindOf([])).toBe('unknown');
    expect(supplyKindOf(null)).toBe('unknown');
    // One known line among unknowns still decides.
    expect(supplyKindOf([{}, { item_type: 'service' }])).toBe('services');
  });
});

describe('the 2x2 that decides the document code', () => {
  it('fills every cell', () => {
    expect(mydataSalesDocumentType(BUSINESS, 'goods')).toBe('1.1');
    expect(mydataSalesDocumentType(BUSINESS, 'services')).toBe('2.1');
    expect(mydataSalesDocumentType(CONSUMER, 'goods')).toBe('11.1');
    expect(mydataSalesDocumentType(CONSUMER, 'services')).toBe('11.2');
  });

  it('mixed and unknown take the goods code, on purpose', () => {
    // A sales invoice carrying a service line is ordinary; a services invoice carrying goods is
    // the questionable direction.
    for (const supply of ['mixed', 'unknown'] as const) {
      expect(mydataSalesDocumentType(BUSINESS, supply)).toBe('1.1');
      expect(mydataSalesDocumentType(CONSUMER, supply)).toBe('11.1');
    }
  });

  it('an unresolved buyer is a business, matching buyerIsConsumer', () => {
    // Silently restricting a business to a retail receipt is the expensive way to be wrong.
    expect(mydataSalesDocumentType(null, 'services')).toBe('2.1');
    expect(mydataSalesDocumentType(undefined, 'goods')).toBe('1.1');
  });

  it('only ever returns a code myDATA defines', () => {
    const valid = new Set(['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '11.1', '11.2']);
    for (const buyer of [BUSINESS, CONSUMER, null]) {
      for (const supply of ['goods', 'services', 'mixed', 'unknown'] as const) {
        for (const regime of ['domestic', 'intra_community', 'export', 'reverse_charge_39a'] as const) {
          expect(valid.has(mydataSalesDocumentType(buyer, supply, regime))).toBe(true);
        }
      }
    }
  });

  it('gives a cross-border supply its own document type, goods and services alike (AADE 2.2 / 2.3 exist)', () => {
    expect(mydataSalesDocumentType(BUSINESS, 'goods', 'intra_community')).toBe('1.2');
    expect(mydataSalesDocumentType(BUSINESS, 'goods', 'export')).toBe('1.3');
    expect(mydataSalesDocumentType(BUSINESS, 'services', 'intra_community')).toBe('2.2');
    expect(mydataSalesDocumentType(BUSINESS, 'services', 'export')).toBe('2.3');
  });

  it('does not change the document type for a 39a reverse charge - only the VAT treatment', () => {
    expect(mydataSalesDocumentType(BUSINESS, 'goods', 'reverse_charge_39a')).toBe('1.1');
    expect(mydataSaleRegimeExemption('reverse_charge_39a', 'goods')).toBe(16);
  });

  it('maps a regime to the AADE 8.3 exemption cause, and withholds on a cross-border service', () => {
    expect(mydataSaleRegimeExemption('intra_community', 'goods')).toBe(14);
    expect(mydataSaleRegimeExemption('export', 'goods')).toBe(8);
    expect(mydataSaleRegimeExemption('domestic', 'goods')).toBeNull();
    expect(mydataSaleRegimeExemption('intra_community', 'services')).toBeNull();
    expect(mydataSaleRegimeExemption('export', 'services')).toBeNull();
  });

  it('never invents a consumer cross-border invoice - a consumer still gets 11.x', () => {
    expect(mydataSalesDocumentType(CONSUMER, 'goods', 'intra_community')).toBe('11.1');
    expect(mydataSalesDocumentType(CONSUMER, 'goods', 'export')).toBe('11.1');
  });

  it('says why, in words that name the reason', () => {
    // The code is transmitted and cannot be changed without a credit note, so the reasoning has
    // to be on screen rather than in a rule nobody can see.
    expect(mydataSalesDocumentReason(BUSINESS, 'services')).toMatch(/service/i);
    expect(mydataSalesDocumentReason(CONSUMER, 'goods')).toMatch(/consumer/i);
    expect(mydataSalesDocumentReason(BUSINESS, 'unknown')).toMatch(/catalogue product/i);
  });
});

describe('documentTakesWithholding', () => {
  it('offers withholding on sales and service invoices, because the table has goods codes', () => {
    for (const code of ['1.1', '1.2', '2.1', '2.3']) expect(documentTakesWithholding(code)).toBe(true);
    for (const code of ['11.1', '11.2', '9.3', '5.1']) expect(documentTakesWithholding(code)).toBe(false);
  });
});

describe('a cross-border sale is 0% VAT, with the cause the regime implies', () => {
  it('an export is zero-rated whether or not the buyer has a VAT number', () => {
    expect(saleRegimeIsZeroRated('export', false)).toBe(true);
    expect(saleRegimeIsZeroRated('export', true)).toBe(true);
  });
  it('intra-community is zero-rated only against the buyer VAT', () => {
    expect(saleRegimeIsZeroRated('intra_community', true)).toBe(true);
    expect(saleRegimeIsZeroRated('intra_community', false)).toBe(false);
  });
  it('a domestic sale never is', () => {
    expect(saleRegimeIsZeroRated('domestic', true)).toBe(false);
  });
  it('goods carry art. 29 / art. 33; a service withholds the cause for the operator', () => {
    expect(mydataSaleRegimeExemption('export', 'goods')).toBe(8);
    expect(mydataSaleRegimeExemption('intra_community', 'goods')).toBe(14);
    expect(mydataSaleRegimeExemption('export', 'services')).toBeNull();
  });
  it('the invoice dialog applies the rule to its lines', () => {
    const dialog = sharedStripComments(invoiceFormSource((p) => readFileSync(join(ROOT, p), 'utf8')));
    expect(dialog).toMatch(/saleRegimeIsZeroRated\(saleRegime,/);
    expect(dialog).toMatch(/mydataSaleRegimeExemption\(saleRegime,/);
  });
  it('a hand-typed line on a service document is a service, and a 0% line cannot be saved without its reason', () => {
    // A 2.1 to a Bulgarian business was given cause 14 (goods) because its line had no product.
    const dialog = sharedStripComments(invoiceFormSource((p) => readFileSync(join(ROOT, p), 'utf8')));
    expect(dialog).toMatch(/kind === 'unknown' && serviceDoc \? 'services'/);
    expect(dialog).toMatch(/lineIsService\(l\) \? 'services' : 'goods'/);
    expect(dialog).toContain('Pick the reason for 0% VAT');
    expect(dialog).toContain('<LineVatExemption');
  });
});
