import { expect, it } from 'vitest';
import { fillBlanks, parseEuAddress } from '../../supabase/functions/_shared/crm/euAddress';
import { requireFilingAddress } from '../../supabase/functions/_shared/fiscal/invoice-builder';

it('the Bulgarian register line gives the city, which it writes before the postal code', () => {
  expect(parseEuAddress('BG', 'България №2 обл.БЛАГОЕВГРАД, гр.ПЕТРИЧ 2850')).toEqual({
    street: 'България', street_number: '2', postal_code: '2850', city: 'ПЕТРИЧ', state: 'БЛАГОЕВГРАД',
  });
  expect(parseEuAddress('EL', 'ΝΙΚΗΣ 47 54622 ΘΕΣΣΑΛΟΝΙΚΗ')).toMatchObject({ city: 'ΘΕΣΣΑΛΟΝΙΚΗ', postal_code: '54622', street_number: '47' });
});

it('a register answer fills an empty field and never replaces a typed one', () => {
  expect(fillBlanks({ city: '', street: 'Typed 1' }, { city: 'ΒΟΛΟΣ', street: 'Other', postal_code: null })).toEqual({ city: 'ΒΟΛΟΣ' });
});

it('a customer with no city or postal code is named before anything goes to AADE', () => {
  const party = { vatNumber: '1', country: 'BG', name: 'ACME', address: { street: '', number: '', postalCode: '2850', city: ' ', country: 'BG' } };
  expect(() => requireFilingAddress(party as never)).toThrow(/ACME has no city/);
  expect(requireFilingAddress({ ...party, vatNumber: '' } as never)).toBeTruthy();
});
