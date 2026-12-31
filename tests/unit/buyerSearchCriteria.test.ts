import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { matchesCriteria } from '../../supabase/functions/_shared/real-estate';

const FORMS = ['src/modules/real-estate/pages/RealEstatePage.tsx', 'src/modules/real-estate/components/PropertyBuyerPanel.tsx'];
const flat = { property_type: 'residential', transaction_type: 'rent', town: 'Athens', price: 800, bedrooms: 2, bathrooms: 1, features: ['sea_view'], amenities: [] };

describe('a saved buyer search', () => {
  it.each([
    [{ location: 'Patras' }], [{ type: 'land' }], [{ transaction_type: 'sale' }], [{ beds: 3 }], [{ price_max: 700 }], [{ features: ['pool'] }],
  ])('%j excludes a listing that does not satisfy it', (criteria) => {
    expect(matchesCriteria(criteria, flat)).toBe(false);
  });
  it('finds the listing that satisfies all of it', () => {
    expect(matchesCriteria({ location: 'athens', type: 'residential', beds: 2, price_max: 1000, features: ['Sea view'] }, flat)).toBe(true);
  });
  it('is written by both forms under the names the matcher reads', () => {
    for (const file of FORMS) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/criteria\??\.(property_type|town|region|bedrooms_min)\b/);
      expect(src).toMatch(/\['type', 'transaction_type', 'location'\]/);
    }
  });
});
