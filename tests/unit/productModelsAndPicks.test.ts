import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { renderMaterialRows } from '@/components/features/scenestudio/RenderMaterials';
import { openPicks, type PickUse } from '@/lib/scene/agentPicks';
import { blankComments } from '../helpers/stripComments';

const other = { key: 'abo:1', source: 'abo', source_id: '1', label: 'Another toilet', thumbnail_url: null, fits: true };
const use = (over: Partial<PickUse>): PickUse => ({ id: 'u1', asset_id: 'a1', product_id: null, target_kind: 'object', target_id: 'o1', others: [other], asset: { label: 'White toilet' }, ...over });
const obj = (over: object) => ({ id: 'o1', label: 'Toilet', kind: 'toilet', product_id: null, removed_at: null, library_asset_id: 'a1', ...over });
const room = (objects: object[]) => ({ objects, finishes: [], surfaces: [] }) as never;
const picks = (uses: PickUse[], objects: object[]) => openPicks(uses, room(objects), (s) => s);

describe('what the assistant picked waits for a person', () => {
  it('offers the others for a pick that is still in the room', () => {
    const [p] = picks([use({})], [obj({})]);
    expect(p).toMatchObject({ name: 'White toilet', own: false, targets: [{ kind: 'object', object_id: 'o1' }], others: [other] });
  });
  it('stops once the piece was changed or taken out', () => {
    expect(picks([use({})], [obj({ library_asset_id: 'a2' })])).toEqual([]);
    expect(picks([use({})], [obj({ product_id: 'p1' })])).toEqual([]);
    expect(picks([use({})], [obj({ removed_at: '2026-12-27' })])).toEqual([]);
  });
  it('knows an own product, and counts only the newest pick per piece', () => {
    const own = use({ id: 'u2', asset_id: null, product_id: 'p1', asset: null });
    expect(picks([own, use({})], [obj({ product_id: 'p1', library_asset_id: null, label: 'Our WC' })])).toMatchObject([{ own: true, name: 'Our WC', useIds: ['u2'] }]);
  });
  it('shows the same chair on six places once, and swaps all of them', () => {
    const chairs = ['c1', 'c2'].map((id) => obj({ id, kind: 'chair' }));
    const [p, ...rest] = picks([use({ id: 'u1', target_id: 'c1' }), use({ id: 'u2', target_id: 'c2' })], chairs);
    expect(rest).toEqual([]);
    expect(p.targets).toHaveLength(2);
    expect(p.useIds).toEqual(['u1', 'u2']);
  });
});

describe('the Materials tab tells free from sold and from colour', () => {
  const rows = renderMaterialRows(
    [obj({ library_model: { label: 'White toilet' } }) as never], [],
    [{ id: 's1', room_id: 'r1', surface: 'floor', product_id: null, colour_hex: null, library: { id: 'l1', label: 'Oak planks', albedoUrl: 'x' } },
      { id: 's2', room_id: 'r1', surface: 'walls', product_id: null, colour_hex: '#ffffff', library: null }] as never,
    {}, [{ id: 'r1', name: 'Bath' }],
  );
  it('names a free model and a free material as free', () => {
    expect(rows.filter((r) => r.free).map((r) => r.free!.name)).toEqual(['White toilet', 'Oak planks']);
  });
  it('never lists a wall colour as a material', () => {
    const wall = rows.find((r) => r.key === 's-s2')!;
    expect(wall.material).toBeNull();
    expect(wall.free).toBeUndefined();
  });
});

describe('the nightly 3D job', () => {
  const src = blankComments(readFileSync('supabase/functions/_shared/agents/product-3d-models-agent.ts', 'utf8'));
  const pure = async () => {
    const start = src.indexOf('export function readVerdict'); const end = src.indexOf('async function checkPhotos');
    const ts = await import('typescript');
    const js = ts.transpileModule(src.slice(start, end), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    return await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(js)}`) as {
      readVerdict(t: string | undefined, shown: string[]): { url: string | null; reason: string | null }; allowance(c: Record<string, unknown>, n: number): number;
    };
  };
  it('never passes the daily limit, and does nothing without one', async () => {
    const { allowance } = await pure();
    expect(allowance({ daily_limit: 50, batch_size: 4 }, 0)).toBe(4);
    expect(allowance({ daily_limit: 50, batch_size: 4 }, 48)).toBe(2);
    expect(allowance({ daily_limit: 50, batch_size: 4 }, 50)).toBe(0);
    expect(allowance({}, 0)).toBe(0);
  });
  it('builds only from a photo that was shown and judged usable', async () => {
    const { readVerdict } = await pure();
    expect(readVerdict('{"usable":true,"photo":2,"reason":""}', ['a', 'b'])).toEqual({ url: 'b', reason: null });
    expect(readVerdict('{"usable":true,"photo":9,"reason":""}', ['a', 'b']).url).toBeNull();
    expect(readVerdict('{"usable":false,"photo":1,"reason":"Two sinks."}', ['a'])).toEqual({ url: null, reason: 'Two sinks.' });
    expect(() => readVerdict(undefined, ['a'])).toThrow();
  });
  it('charges nobody, and notes the product before anything is paid for', () => {
    expect(src).not.toContain('debitExternalServiceCredits');
    expect(src).toContain('uid: null, credits: 0');
    expect(src.indexOf("from('product_3d_queue').upsert")).toBeGreaterThan(-1);
    expect(src.indexOf("from('product_3d_queue').upsert")).toBeLessThan(src.indexOf('await generate('));
  });
});
