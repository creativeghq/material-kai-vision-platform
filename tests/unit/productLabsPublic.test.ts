import { describe, expect, it } from 'vitest';

import { labsForProducts } from '../../supabase/functions/_shared/product-labs.ts';

const metadata = {
  doc_kind: 'product_lab', owner_note: 'private',
  lab: { key: 'tile', controls: {}, stages: [], field_map: { slip: ['slip_resistance'], secret: ['supplier_cost'] }, product_types: [], model_notes: [] },
};
const rows: Record<string, unknown[]> = {
  products: [
    { id: 'tile', category_id: 'c1', attributes: { slip_resistance: 'R10' }, metadata: { supplier_cost: 9, factory_name: 'x' } },
    { id: 'silent', category_id: 'c1', attributes: {}, metadata: null },
    { id: 'other', category_id: 'c2', attributes: { slip_resistance: 'R9' }, metadata: null },
  ],
  kb_docs: [{ id: 'd1', slug: 'tiles', title: 'Tiles', metadata }],
};
const fakeDb = (redactFails = false) => {
  const query = (table: string) => {
    const q = { select: () => q, in: () => q, not: () => q, then: (done: (r: unknown) => void) => done({ data: rows[table] }) };
    return q;
  };
  return {
    from: query,
    rpc: async (name: string, args: { p_data?: Record<string, unknown> }) => {
      if (name === 'root_lab_docs') return { data: [{ document_id: 'd1', material_category_id: 'c1' }] };
      if (redactFails) return { data: null, error: { message: 'down' } };
      const { supplier_cost: _dropped, ...kept } = args.p_data ?? {};
      return { data: kept, error: null };
    },
  };
};

describe('labs on an anonymous page', () => {
  it('sends only the public fields the figure reads, for products of the linked category', async () => {
    const out = await labsForProducts(fakeDb(), ['tile', 'silent', 'other']);
    expect(out.byProduct).toEqual({ tile: [{ slug: 'tiles', fields: { slip_resistance: 'R10' } }] });
    expect(out.labs).toEqual([{ slug: 'tiles', title: 'Tiles', metadata: { doc_kind: 'product_lab', lab: metadata.lab } }]);
  });

  it('sends nothing when the sensitivity check fails', async () => {
    expect(await labsForProducts(fakeDb(true), ['tile'])).toEqual({ labs: [], byProduct: {} });
  });
});
