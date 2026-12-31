import { describe, expect, it } from 'vitest';
import { finishKey, finishName, productColors } from '@/modules/showroom-scenes/finishes';

describe('showroom finishes', () => {
  it('offers each colour of a product once, and none for a product with no colours', () => {
    expect(productColors([{ variant_attributes: { color: 'Oak' } }, { variant_attributes: { color: 'oak ' } }, { variant_attributes: { color: 'grey', size: '60x60' } }, { variant_attributes: null }]))
      .toEqual(['grey', 'oak']);
    expect(productColors(null)).toEqual([]);
  });

  it('keeps two colours of one product apart and names the colour', () => {
    expect(finishKey('p', 'oak')).not.toBe(finishKey('p', 'grey'));
    expect(finishName('Habitat', 'oak')).toBe('Habitat · Oak');
    expect(finishName('Habitat', null)).toBe('Habitat');
  });
});
