/** The 0%-VAT exemption suggester. */
import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';
import { suggestVatExemption } from '@/modules/finance/utils/vatExemptionRules';
import { MYDATA_EXEMPTION_CATEGORIES, exemptionFit } from '@/lib/mydataExemptionCategories';
import { buyerPlace } from '@/lib/vatCountries';

const GREEK_SELLER = { sellerCountry: 'GR' as const };
const euBusiness = (supply: 'goods' | 'services' | 'unknown' = 'goods') => ({
  ...GREEK_SELLER, buyerCountry: 'DE', buyerVatNumber: 'DE811907980', buyerVatValidated: true, supply,
});

describe('suggestVatExemption', () => {
  describe('domestic', () => {
    it('suggests no exemption for a Greek buyer — VAT simply applies', () => {
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: 'GR', supply: 'goods' });

      expect(s.code).toBeNull();
      expect(s.confidence).toBe('high');
      expect(s.caveat).toMatch(/art\. 27|art\. 45/);
    });

    it('treats the GR address code and the EL VAT prefix as the same country', () => {
      // Greece is the one country where ISO and VAT prefix diverge. Miss this and every domestic
      // sale reads as cross-border and gets handed an export exemption.
      const iso = suggestVatExemption({ sellerCountry: 'GR', buyerCountry: 'EL', supply: 'goods' });
      const prefix = suggestVatExemption({ sellerCountry: 'EL', buyerCountry: 'GR', supply: 'goods' });

      expect(iso.code).toBeNull();
      expect(prefix.code).toBeNull();
      expect(iso.rationale).toMatch(/domestic/i);
      expect(prefix.rationale).toMatch(/domestic/i);
    });
  });

  describe('EU B2B', () => {
    it('suggests art. 33 (14) for goods to a VIES-verified business', () => {
      const s = suggestVatExemption(euBusiness('goods'));

      expect(s.code).toBe(14);
      expect(s.confidence).toBe('high');
      // ν.5144/2024 renumbered the intra-community supply ground from art. 28 to art. 33.
      expect(s.label).toMatch(/art\. 33/);
    });

    it('suggests art. 14 (4) for services — the same buyer, a different answer', () => {
      const s = suggestVatExemption(euBusiness('services'));

      expect(s.code).toBe(4);
      expect(s.confidence).toBe('high');
    });

    it('drops to low confidence and says so when goods-vs-services is unknown', () => {
      const s = suggestVatExemption(euBusiness('unknown'));

      expect(s.code).toBe(14);
      expect(s.confidence).toBe('low');
      expect(s.caveat).toMatch(/service/i);
    });
  });

  describe('an unverified VAT number is not B2B proof', () => {
    it('does not treat an unvalidated VAT number as an intra-community supply', () => {
      const s = suggestVatExemption({
        ...GREEK_SELLER, buyerCountry: 'DE', buyerVatNumber: 'DE811907980',
        buyerVatValidated: false, supply: 'goods',
      });

      expect(s.code).not.toBe(14);
      expect(s.confidence).toBe('low');
      expect(s.caveat).toMatch(/VIES/i);
    });

    it('routes an EU consumer buying goods to distance sales, at low confidence', () => {
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: 'FR', supply: 'goods' });

      expect(s.code).toBe(30);
      expect(s.confidence).toBe('low');
    });

    it('suggests NO exemption for services to an EU consumer', () => {
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: 'FR', supply: 'services' });

      expect(s.code).toBeNull();
    });
  });

  describe('outside the EU', () => {
    it('suggests art. 29 (8) for exported goods', () => {
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: 'US', supply: 'goods' });

      expect(s.code).toBe(8);
      expect(s.confidence).toBe('high');
      expect(s.caveat).toMatch(/evidence|proof/i);
    });

    it('suggests art. 14 (4) for services, not the export cause', () => {
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: 'US', supply: 'services' });

      expect(s.code).toBe(4);
    });
  });

  describe('refuses to guess', () => {
    it('suggests nothing when the customer has no country — the real state of most records', () => {
      // ΚΩΣΤΑΣ ΑΛΕΞΙΟΥ, the customer on ORD-2026-0005, has neither country nor VAT number.
      const s = suggestVatExemption({ ...GREEK_SELLER, buyerCountry: null, buyerVatNumber: null });

      expect(s.code).toBeNull();
      expect(s.confidence).toBe('low');
      expect(s.rationale).toMatch(/no country/i);
    });

    it('declines entirely for a non-Greek issuer rather than applying Greek articles', () => {
      const s = suggestVatExemption({ sellerCountry: 'DE', buyerCountry: 'US', supply: 'goods' });

      expect(s.code).toBeNull();
      expect(s.rationale).toMatch(/Greek issuer only/i);
    });
  });

  it('only ever returns codes that exist in the ΑΑΔΕ catalog', () => {
    const cases: Array<Parameters<typeof suggestVatExemption>[0]> = [
      { ...GREEK_SELLER, buyerCountry: 'GR', supply: 'goods' },
      euBusiness('goods'), euBusiness('services'), euBusiness('unknown'),
      { ...GREEK_SELLER, buyerCountry: 'FR', supply: 'goods' },
      { ...GREEK_SELLER, buyerCountry: 'US', supply: 'goods' },
      { ...GREEK_SELLER, buyerCountry: 'US', supply: 'services' },
      { ...GREEK_SELLER, buyerCountry: 'US', supply: 'unknown' },
    ];

    for (const c of cases) {
      const s = suggestVatExemption(c);
      if (s.code != null) {
        expect(s.code, `${JSON.stringify(c)} produced an out-of-range cause`).toBeGreaterThanOrEqual(1);
        expect(s.code).toBeLessThanOrEqual(31);
        // A code with no label is a code myDATA does not know.
        expect(s.label, `cause ${s.code} is not in the catalog`).toBeTruthy();
      }
    }
  });
});

describe('which reasons a buyer can be offered', () => {
  const eu = { place: 'eu', hasVat: true } as const;
  const gr = { place: 'greece', hasVat: true } as const;
  it('a Greek buyer never gets a cross-border reason, and the rare legal ones need asking for', () => {
    for (const c of [14, 28, 29, 30, 31]) expect(exemptionFit(c, gr), String(c)).toBe('never');
    for (const c of [3, 4, 8]) expect(exemptionFit(c, gr), String(c)).toBe('rare');
    for (const c of [7, 16, 26]) expect(exemptionFit(c, gr), String(c)).toBe('usual');
  });
  it('an EU business never gets a Greek-only reason', () => {
    for (const c of [16, 25, 26, 28, 30, 31]) expect(exemptionFit(c, eu), String(c)).toBe('never');
    expect(exemptionFit(7, eu)).toBe('rare');
    expect(exemptionFit(14, { place: 'non_eu', hasVat: true })).toBe('never');
  });
  it('a service cannot be an intra-community delivery of goods', () => {
    expect(exemptionFit(14, { ...eu, supply: 'services' })).toBe('never');
    expect(MYDATA_EXEMPTION_CATEGORIES.map((c) => c.code).filter((c) => exemptionFit(c, { ...eu, supply: 'services' }) === 'usual')).toEqual([4]);
    expect(exemptionFit(4, { ...eu, supply: 'goods' })).toBe('never');
  });
  it('an unknown country rules nothing out, and every confident suggestion is offerable', () => {
    expect(exemptionFit(14, { place: null, hasVat: false })).toBe('usual');
    for (const [country, place] of [['BG', 'eu'], ['US', 'non_eu'], ['GR', 'greece'], ['', null]] as const) expect(buyerPlace(country)).toBe(place);
    for (const buyerCountry of ['BG', 'US']) for (const supply of ['goods', 'services'] as const) {
      const s = suggestVatExemption({ buyerCountry, buyerVatNumber: '1', buyerVatValidated: true, supply });
      expect(exemptionFit(s.code!, { place: buyerPlace(buyerCountry), hasVat: true, supply })).toBe('usual');
    }
  });
  it('issuing refuses an impossible reason on the server too', () => {
    expect(readFileSync('supabase/functions/finance-issue-invoice/index.ts', 'utf8')).toMatch(/exemptionFit\(code, \{ place, hasVat, supply \}\) === 'never'/);
  });
});
