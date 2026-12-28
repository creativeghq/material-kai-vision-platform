import { describe, it, expect } from 'vitest';

import { alreadyInCrm, detectSearchIntents } from '@/config/searchIntent';
import type { GlobalSearchHit } from '@/config/searchKinds';

const hit = (kind: GlobalSearchHit['kind'], matchRank: number): GlobalSearchHit =>
  ({ kind, id: 'x', title: 'x', subtitle: null, badge: null, matchRank });

describe('detectSearchIntents', () => {
  it.each([
    ['801318282', 'EL', '801318282'],
    ['EL 801 318 282', 'EL', '801318282'],
    ['GR094259216', 'EL', '094259216'],
    ['00743110157', 'IT', '00743110157'],
    ['136695976', 'DE', '136695976'],
    ['501964843', 'PT', '501964843'],
    ['175074752', 'BG', '175074752'],
    ['8567346215', 'PL', '8567346215'],
    ['33392005961', 'HR', '33392005961'],
    ['B-58378431', 'ES', 'B58378431'],
    ['DE136695976', 'DE', '136695976'],
    ['CHE-123.456.788', 'CH', 'E123456788'],
  ])('%s is a VAT number from %s', (input, countryCode, vatNumber) => {
    expect(detectSearchIntents(input)).toContainEqual(
      expect.objectContaining({ type: 'vat', countryCode, vatNumber, checkFailed: false }),
    );
  });

  it('says so when nine digits are no country\'s number', () => {
    expect(detectSearchIntents('801318283')).toEqual([
      expect.objectContaining({ type: 'vat', countryCode: 'EL', checkFailed: true }),
    ]);
  });

  it.each([
    ['6941234567', '+306941234567', 'Greece'],
    ['2310 123 456', '+302310123456', 'Greece'],
    ['306941234567', '+306941234567', 'Greece'],
    ['+39 0536 123456', '+390536123456', 'Italy'],
    ['00359 2 123 4567', '+35921234567', 'Bulgaria'],
  ])('%s is a phone number', (input, phone, country) => {
    expect(detectSearchIntents(input)).toEqual([{ type: 'phone', phone, country }]);
  });

  it('reads emails and names', () => {
    expect(detectSearchIntents(' Info@Acme.gr ')).toEqual([{ type: 'email', email: 'info@acme.gr' }]);
    expect(detectSearchIntents('ΚΕΡΑΜΙΚΑ ΑΕ')).toEqual([{ type: 'name', name: 'ΚΕΡΑΜΙΚΑ ΑΕ' }]);
  });

  it.each(['ORD-2026-0004', 'CN-2026-0004', '60x120', '2026-12-28', '8001234567890', 'who owes us?', '12', ''])(
    '%s offers nothing',
    (input) => expect(detectSearchIntents(input)).toEqual([]),
  );
});

describe('alreadyInCrm', () => {
  const [vat] = detectSearchIntents('801318282');
  const [name] = detectSearchIntents('Acme Tiles');

  it('an exact identifier match is the party; a note mentioning the number is not', () => {
    expect(alreadyInCrm(vat, [hit('company', 0)])).toBe(true);
    expect(alreadyInCrm(vat, [hit('lead', 0)])).toBe(true);
    expect(alreadyInCrm(vat, [hit('company', 2)])).toBe(false);
    expect(alreadyInCrm(vat, [hit('product', 0)])).toBe(false);
  });

  it('any party with the name is worth opening before adding another', () => {
    expect(alreadyInCrm(name, [hit('contact', 2)])).toBe(true);
    expect(alreadyInCrm(name, [hit('product', 0)])).toBe(false);
  });
});
