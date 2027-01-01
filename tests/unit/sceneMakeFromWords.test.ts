import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DESCRIBABLE_KINDS } from '@/lib/scene/sceneReadSchema';

import { closeSeams, laidTwice, meanHex, seamRatio, type Raster } from '../../supabase/functions/scene-library/tile';
import { stripComments } from '../helpers/stripComments';

const read = (p: string) => stripComments(readFileSync(p, 'utf8'));

const slope = (n: number): Raster => {
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data.set([40 + (160 * x) / n, 100 + 20 * Math.sin((y * Math.PI * 2) / n), 90, 255], (y * n + x) * 4);
  return { width: n, height: n, data };
};

describe('a material made from words repeats without a line', () => {
  it('measures a visible edge and closes it', () => {
    const bad = slope(200);
    expect(seamRatio(bad)).toBeGreaterThan(5);
    const good = closeSeams(bad);
    expect(seamRatio(good)).toBeLessThan(2);
    expect([good.width, good.height]).toEqual([180, 180]);
  });
  it('shows the checker the picture as it will be laid, and keeps its colour', () => {
    const r = slope(64);
    const twice = laidTwice(r);
    expect(twice.width).toBe(64);
    expect([...twice.data.slice(0, 4)]).toEqual([...twice.data.slice(32 * 4, 32 * 4 + 4)]);
    expect(meanHex(r)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('making from words is paid first, checked, and given back when it fails', () => {
  const make = read('supabase/functions/scene-library/make-material.ts');
  it('a material is charged before it is drawn, and only a clean check is stored', () => {
    expect(make.indexOf('await debitExternalServiceCredits(')).toBeLessThan(make.indexOf('await draw('));
    expect(make).toMatch(/v\.matches && v\.seamless && v\.flat/);
    expect(make.slice(make.indexOf('} catch (err) {'))).toContain('await refund(message)');
  });
  it('another workspace never sees it', () => {
    expect(make).toMatch(/eq\('source_id', sourceId\)\.eq\('workspace_id', m\.workspaceId\)/);
    expect(read('supabase/functions/scene-library/index.ts')).toContain('.or(`workspace_id.is.null,workspace_id.eq.${workspaceId}`)');
  });
  it('a catalogue material is refused before anything is made', () => {
    const src = read('supabase/functions/scene-library/index.ts');
    expect(src.indexOf('if (refusal) throw')).toBeGreaterThan(0);
    expect(src.indexOf('if (refusal) throw')).toBeLessThan(src.indexOf('await makeMaterial('));
  });
  it('a piece is made by object-3d at its own price, never over a product', () => {
    const src = read('supabase/functions/object-3d/index.ts');
    expect(src).toContain('target.described ? DESCRIBED_SERVICE');
    expect(src).toMatch(/if \(description !== null\) \{\s*if \(obj\.product_id\) throw/);
  });
  it('the agent asks on a card before it spends', () => {
    const tool = read('supabase/functions/_shared/tools/scene-studio-tools.ts');
    const branch = tool.slice(tool.indexOf("if (action === 'make')"), tool.indexOf("const listOnly = action === 'search'"));
    expect(branch.indexOf('if (confirm !== true)')).toBeGreaterThan(0);
    expect(branch.indexOf('if (confirm !== true)')).toBeLessThan(branch.indexOf("await post('"));
  });
  it('soft, growing and built-in pieces are not offered', () => {
    for (const k of ['sofa', 'armchair', 'plant', 'rug', 'tree', 'shrub', 'stairs', 'island', 'kitchen_base']) expect(DESCRIBABLE_KINDS.has(k), k).toBe(false);
    for (const k of ['radiator', 'wardrobe', 'planter', 'other']) expect(DESCRIBABLE_KINDS.has(k), k).toBe(true);
  });
});
