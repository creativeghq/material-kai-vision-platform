import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pieceKind } from '@/components/features/products/PieceDrawing';
import { ProductRangeCard } from '@/components/features/products/ProductRangeCard';
import { groupRange, rangeColours, rangePieces, splitRange } from '@/components/features/products/productRange';
import { headerLabel, toSkuTable } from '@/components/features/products/productSkuTable';

const make = (id: string, headers: string[], rows: unknown[][], metadata: Record<string, unknown> = {}) => {
  const t = toSkuTable({ id, headers, table_data: { rows }, extractor: 'maker-prep', metadata: { title: id, ...metadata } });
  if (!t) throw new Error('table did not parse');
  return t;
};

const items = make('items', ['Item code', 'Colour', 'Size (cm)', 'Finish', 'Thickness (mm)', 'm2 per box'], [
  ['1', 'Bone', '60x120', 'Matt', null, 1.44],
  ['2', 'Mud', '60x120', 'Matt', null, 1.44],
  ['3', 'Bone', '60x60', 'Anti-Slip', null, 1.08],
]);
const decors = make('decors', ['Item code', 'Decor', 'Colour', 'Size (cm)'], [['4', 'Relief', 'Mud', '60x120']]);
const pieces = make('pieces', ['Type', 'Piece', 'Size (cm)', 'Colours'], [['Step', 'Rounded Step', '33x120', 'Mud']]);
const trims = make('trims', ['Item code', 'Colour', 'Part', 'Size'], [['5', 'Bone', 'Skirting', '8x60']], { kind: 'pieces' });
const packing = make('packing', ['Format', 'Pieces / box'], [['60x60', 4]]);

describe('the range of a series', () => {
  it('sorts every table into its part, and the loader can name one the headers cannot tell', () => {
    const r = splitRange([packing, pieces, trims, decors, items]);
    expect([r.items, r.decors, r.pieces, r.others].map(a => a.map(t => t.id)))
      .toEqual([['items'], ['decors'], ['pieces', 'trims'], ['packing']]);
  });

  it('leaves every table an ordinary card when there is no items table', () => {
    expect(splitRange([packing, pieces]).others).toHaveLength(2);
  });

  it('gathers colours per version and never claims a colour and size that are not one row', () => {
    const g = groupRange(items);
    expect(g.columns.map(c => c.header)).toEqual(['Size (cm)', 'Finish']);
    expect(g.groups).toEqual([
      { cells: ['60x120', 'Matt'], colours: ['Bone', 'Mud'] },
      { cells: ['60x60', 'Anti-Slip'], colours: ['Bone'] },
    ]);
    expect(groupRange(items, 'mud').groups).toHaveLength(1);
  });

  it('puts a photo on a colour only when that photo is tagged with it and shows the surface', () => {
    const [bone, mud] = rangeColours([items], { bone: '#eeeeee' }, [
      { url: 'room.jpg', colour: 'bone', shotType: 'scene' },
      { url: 'mud.jpg', colour: 'mud', shotType: 'swatch' },
    ]);
    expect(bone).toEqual({ name: 'Bone', hex: '#eeeeee', photo: null, sizes: ['60x120', '60x60'], finishes: ['Matt', 'Anti-Slip'] });
    expect(mud.photo).toBe('mud.jpg');
  });

  it('keeps a colour the product has and no table lists, and not a decor written as one', () => {
    const decors = make('decors', ['Decor', 'Colour'], [['Kentia', 'Gris']], { kind: 'decors' });
    expect(rangeColours([items, decors], {}, [], ['bone', 'kentia gris', 'perla']).map(c => c.name)).toEqual(['Bone', 'Mud', 'Gris', 'Perla']);
  });

  it('names and draws every kind of piece the makers list', () => {
    expect(rangePieces(trims)).toEqual([{ name: 'Skirting', size: '8x60', colours: ['Bone'] }]);
    expect(rangePieces(pieces)).toEqual([{ name: 'Rounded Step', size: '33x120', colours: ['Mud'] }]);
    expect(['Rounded Skirting', 'Extruded Step', 'Corner Step DX', 'Monolithic L Element R11', 'Hexagonal Mosaic', 'Mosaic (3x15)', 'Basket Mosaic'].map(pieceKind))
      .toEqual(['skirting', 'step', 'step', 'l', 'hexagon', 'strips', 'basket']);
    expect(pieceKind('Something new')).toBeNull();
  });

  it('prints column names in title case and leaves units alone', () => {
    expect(['Slip rating', 'm2 per box', 'Thickness (mm)'].map(headerLabel)).toEqual(['Slip Rating', 'm2 per Box', 'Thickness (mm)']);
  });

  it('offers only the parts the series has', () => {
    const html = (tables: typeof items[]) => renderToStaticMarkup(
      createElement(ProductRangeCard, { range: splitRange(tables), hexByName: {}, photos: [], colours: [] }));
    expect(html([items, decors, pieces])).toContain('Special Pieces');
    expect(html([items, decors, pieces])).toContain('Decors');
    expect(html([items])).not.toContain('Special Pieces');
    expect(html([items])).toContain('Colours (2)');
  });
});
