import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { resolveFinish, type LibraryLook } from '@/lib/scene/sceneSurfaces';
import type { SceneProduct } from '@/services/sceneStudioService';

import { catalogueRefusal, colourWords, judge, libraryUrl, packGlb, queryWords, textileAccent } from '../../supabase/functions/scene-library/match';
import { stripComments } from '../helpers/stripComments';

const LIB: LibraryLook = {
  id: 'a', label: 'Marble 01', source: 'polyhaven', sourceUrl: 'https://polyhaven.com/a/marble_01', license: 'CC0-1.0', authors: ['Someone'],
  albedoUrl: 'https://x/lib/albedo.jpg', normalUrl: 'https://x/lib/normal.jpg', roughnessUrl: 'https://x/lib/roughness.jpg', tileM: null,
};
const PRODUCT = { id: 'p', name: 'Catalogue Marble', imageUrl: 'https://x/catalogue.jpg', attributes: null, metadata: {} } as unknown as SceneProduct;

describe('a surface takes the catalogue first, then the library, then a bare colour', () => {
  it('a catalogue product wins over a library material on the same surface', () => {
    expect(resolveFinish({ colour_hex: '#ffffff', library: LIB }, PRODUCT)?.imageUrl).toBe('https://x/catalogue.jpg');
  });
  it('the library material is drawn where no product is laid, with its own maps', () => {
    expect(resolveFinish({ colour_hex: '#ffffff', library: LIB }, undefined)).toMatchObject({
      imageUrl: LIB.albedoUrl, normalUrl: LIB.normalUrl, roughnessUrl: LIB.roughnessUrl, label: 'Marble 01', tileW: 1,
    });
  });
  it('with neither, the surface is its colour', () => {
    expect(resolveFinish({ colour_hex: '#ffffff', library: null }, undefined)).toMatchObject({ imageUrl: null, hex: '#ffffff' });
  });
});

describe('the library refuses anything the catalogue already covers', () => {
  it('refuses a surface or part with a catalogue product, and a catalogue piece with its own model', () => {
    expect(catalogueRefusal('surface', { productId: 'p' })).not.toBeNull();
    expect(catalogueRefusal('finish', { productId: null, objectProductId: 'p' })).not.toBeNull();
    expect(catalogueRefusal('object', { productId: null, objectHasCatalogueModel: true })).not.toBeNull();
    expect(catalogueRefusal('surface', { productId: null })).toBeNull();
    expect(catalogueRefusal('object', { productId: null, objectHasCatalogueModel: false })).toBeNull();
  });
  it('the edge function checks the catalogue before it searches or stores anything', () => {
    const src = stripComments(readFileSync('supabase/functions/scene-library/index.ts', 'utf8'));
    const refusal = src.indexOf('catalogueRefusal(');
    expect(refusal).toBeGreaterThan(0);
    expect(refusal).toBeLessThan(src.indexOf('await search('));
    expect(refusal).toBeLessThan(src.indexOf('await storeOnce('));
  });
  it('choosing a catalogue material or a colour clears the library one', () => {
    const src = stripComments(readFileSync('src/services/sceneStudioService.ts', 'utf8'));
    expect(src.match(/library_asset_id: null/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe('a library item is used only when it clearly fits', () => {
  it('needs the category and, when a colour is asked, the colour to agree', () => {
    const want = { words: queryWords('white marble worktop'), category: ['marble', 'stone'], hex: '#f2f0ec' };
    expect(judge(want, { name: 'Marble 01', tags: ['white', 'polished'], categories: ['marble'] }).fits).toBe(true);
    expect(judge(want, { name: 'Black Marble', tags: ['black'], categories: ['marble'] }).fits).toBe(false);
    expect(judge(want, { name: 'Oak Planks', tags: ['white'], categories: ['wood'] }).fits).toBe(false);
    expect(judge(want, { name: 'Marble 02', tags: [], categories: ['marble'] }).fits).toBe(false);
  });
  it('names colours the way a library tags them', () => {
    expect(colourWords('#f4f4f2')).toContain('white');
    expect(colourWords('#1a1a1a')).toContain('black');
  });
});

describe('the library is fetched only from its own hosts', () => {
  it('allows the library hosts over https and nothing else', () => {
    expect(libraryUrl('https://api.polyhaven.com/assets')).not.toBeNull();
    expect(libraryUrl('https://dl.polyhaven.org/file/x.jpg')).not.toBeNull();
    expect(libraryUrl('http://dl.polyhaven.org/file/x.jpg')).toBeNull();
    expect(libraryUrl('https://dl.polyhaven.org:8443/x')).toBeNull();
    expect(libraryUrl('https://169.254.169.254/latest')).toBeNull();
    expect(libraryUrl('https://polyhaven.com.evil.example/x')).toBeNull();
  });
});

describe('a glTF and its files pack into one GLB', () => {
  it('embeds the buffer and images and writes a valid header', () => {
    const bin = new Uint8Array([1, 2, 3, 4, 5]);
    const img = new Uint8Array([9, 9, 9]);
    const glb = packGlb(
      { asset: { version: '2.0' }, buffers: [{ uri: 'm.bin', byteLength: 5 }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 5 }], images: [{ uri: 't.jpg' }] },
      new Map([['m.bin', bin], ['t.jpg', img]]),
    );
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
    expect(json.buffers).toEqual([{ byteLength: expect.any(Number) }]);
    expect(json.images[0]).toMatchObject({ bufferView: 1, mimeType: 'image/jpeg' });
    expect(json.images[0].uri).toBeUndefined();
  });
});

describe('a cushion or throw takes its colour from the room it is in', () => {
  it('on a sage sofa picks the room curtain, the soft colour furthest from the sofa', () => {
    expect(textileAccent('#939584', ['#cfc5b4', '#6f7f63', null])).toBe('#cfc5b4');
  });
  it('on white bedding picks the room artwork rather than another near-white', () => {
    expect(textileAccent('#f2efe9', ['#8fa3ad', '#d8cfc0', '#d9d0c0'])).toBe('#8fa3ad');
  });
  it('never picks near-black or near-white, and gives no colour without a host colour', () => {
    expect(textileAccent('#939584', ['#1a1a1a', '#fbfbfa'])).toBeNull();
    expect(textileAccent(null, ['#8fa3ad'])).toBeNull();
  });
});
