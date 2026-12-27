import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { partColours, resolveFinish, type LibraryLook } from '@/lib/scene/sceneSurfaces';
import type { SceneProduct } from '@/services/sceneStudioService';

import { catalogueRefusal, colourWords, applianceKind, faceOf, judge, judgeModel, libraryUrl, missReason, ownFirst, placeFlat, placeOwn, styleOfPieces, queryWords, textileAccent } from '../../supabase/functions/scene-library/match';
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
    expect(refusal).toBeLessThan(src.indexOf('await searchMaterials('));
    expect(refusal).toBeLessThan(src.indexOf('await searchModels('));
    expect(refusal).toBeLessThan(src.indexOf('await storeOnce('));
  });
  it('choosing a catalogue material or a colour clears the library one', () => {
    const src = stripComments(readFileSync('src/services/sceneStudioService.ts', 'utf8'));
    expect(src.match(/library_asset_id: null/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe('own products come before free models', () => {
  const mine = [{ id: 'mine', fits: true }, { id: 'mine-too-big', fits: false }];
  const free = [{ id: 'free', fits: true }];
  const ask = { ready: 2, minReady: 10, unattended: false, list: 8 };
  it('an own product that fits is picked, with the free ones still offered while few are ready', () => {
    const r = ownFirst(mine, free, ask);
    expect(r.auto?.id).toBe('mine');
    expect(r.candidates.map((c) => c.id)).toEqual(['mine', 'free', 'mine-too-big']);
    expect(r.retired).toBe(false);
  });
  it('with enough ready the free ones are gone', () => {
    const r = ownFirst(mine, free, { ...ask, ready: 10 });
    expect(r.retired).toBe(true);
    expect(r.candidates.map((c) => c.id)).toEqual(['mine', 'mine-too-big']);
  });
  it('with enough ready but none that fits, free ones are offered and never picked for a person', () => {
    const none = [{ id: 'mine-too-big', fits: false }];
    expect(ownFirst(none, free, { ...ask, ready: 12 })).toMatchObject({ auto: null, candidates: [{ id: 'free' }, { id: 'mine-too-big' }] });
    expect(ownFirst(none, free, { ...ask, ready: 12, unattended: true }).auto?.id).toBe('free');
  });
  it('a workspace with no products of the kind is served as before, and an unset limit never hides the library', () => {
    expect(ownFirst([], free, { ...ask, ready: 0 }).auto?.id).toBe('free');
    expect(ownFirst(mine, free, { ...ask, ready: 50, minReady: 0 }).retired).toBe(false);
  });
  it('an own product keeps its size with its back on the wall, and a ceiling light keeps its top', () => {
    const at = { x_mm: 0, y_mm: 300, rotation_deg: 0, elevation_mm: 0, width_mm: 600, depth_mm: 600, height_mm: 800 };
    expect(placeOwn('sink', at, { width_mm: 500, depth_mm: 400, height_mm: 200 })).toEqual({ x_mm: 0, y_mm: 200 });
    expect(placeOwn('pendant', { ...at, elevation_mm: 2000, height_mm: 500 }, { width_mm: 300, depth_mm: 300, height_mm: 300 })).toEqual({ elevation_mm: 2200 });
  });
  it('a piece that is already a product is never offered another one, and sets copied as published are still cut down', () => {
    const src = stripComments(readFileSync('supabase/functions/scene-library/index.ts', 'utf8'));
    expect(src).toContain("modelKind !== 'appliance' && !own?.product_id ? await ownProducts(");
    expect(src).toContain('m.storage_prefix && !COPIED_AS_IS.has(m.source) ? Infinity');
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

describe('an appliance only ever takes the same appliance', () => {
  it('reads which one it is from the label, Greek included, and says nothing when the label does not', () => {
    expect(applianceKind('Fridge-freezer')).toBe('fridge');
    expect(applianceKind('Built-in Microwave Oven')).toBe('microwave');
    expect(applianceKind('Πλυντήριο Πιάτων')).toBe('dishwasher');
    expect(applianceKind('Πλυντήριο Ρούχων')).toBe('washing_machine');
    expect(applianceKind('Extractor Hood')).toBe('hood');
    expect(applianceKind('Appliance')).toBeNull();
  });
});

describe('the library is fetched only from its own hosts', () => {
  it('allows the library hosts over https and nothing else', () => {
    expect(libraryUrl('https://api.polyhaven.com/assets')).not.toBeNull();
    expect(libraryUrl('https://dl.polyhaven.org/file/x.jpg')).not.toBeNull();
    expect(libraryUrl('https://huggingface.co/datasets/a/b/resolve/main/x.glb')).not.toBeNull();
    expect(libraryUrl('https://us.aws.cdn.hf.co/xet/x')).not.toBeNull();
    expect(libraryUrl('https://evilcdn.hf.co/x')).toBeNull();
    expect(libraryUrl('http://dl.polyhaven.org/file/x.jpg')).toBeNull();
    expect(libraryUrl('https://dl.polyhaven.org:8443/x')).toBeNull();
    expect(libraryUrl('https://169.254.169.254/latest')).toBeNull();
    expect(libraryUrl('https://polyhaven.com.evil.example/x')).toBeNull();
  });
});

describe('a furniture model is matched on proportions, real size and colour', () => {
  const sofa = { label: 'Rivet Sofa', width_mm: 2150, depth_mm: 920, height_mm: 850, true_size: true, main_hex: '#a59c8f' };
  const want = { width_mm: 2200, depth_mm: 900, height_mm: 820, hex: '#A89F91', words: queryWords('3-seat sofa') };
  it('takes a sofa of the asked size and refuses one that would be stretched or is far too small', () => {
    expect(judgeModel(want, sofa)).toMatchObject({ fits: true, colour: 'agrees' });
    expect(judgeModel(want, { ...sofa, depth_mm: 1900 }).fits).toBe(false);
    expect(judgeModel(want, { ...sofa, width_mm: 1200, depth_mm: 500, height_mm: 460 }).fits).toBe(false);
  });
  it('prefers the nearer colour among equals, and the nearer shape over the nearer colour', () => {
    const blue = judgeModel(want, { ...sofa, main_hex: '#1f3a5f' });
    expect(blue.score).toBeLessThan(judgeModel(want, sofa).score);
    expect(judgeModel(want, { ...sofa, depth_mm: 1900 }).score).toBeLessThan(blue.score);
  });
  it('compares only proportions when the source states no real size', () => {
    expect(judgeModel(want, { ...sofa, width_mm: 1000, depth_mm: 428, height_mm: 395, true_size: false }).fits).toBe(true);
  });
  it('never refuses a piece nothing stands on for its height, but ranks the nearer height first', () => {
    const bed = { label: 'Bed', width_mm: 1600, depth_mm: 2200, height_mm: 1400, true_size: true, main_hex: null };
    const w = { width_mm: 1400, depth_mm: 2000, height_mm: 600, words: [] };
    expect(judgeModel(w, bed).fits).toBe(false);
    expect(judgeModel({ ...w, anyHeight: true }, bed).fits).toBe(true);
    expect(judgeModel({ ...w, anyHeight: true }, bed).score).toBeLessThan(judgeModel({ ...w, height_mm: 1400, anyHeight: true }, bed).score);
  });
});

describe('a model is matched to the style of the room', () => {
  const chair = { label: 'Chair', width_mm: 500, depth_mm: 550, height_mm: 850, true_size: true, main_hex: '#8a6a4a' };
  const want = { width_mm: 500, depth_mm: 550, height_mm: 850, hex: '#8a6a4a', words: [], style: 'industrial' };
  it('prefers the asked style, then an untagged piece, then another style', () => {
    const s = (styles: string[] | null) => judgeModel(want, { ...chair, styles }).score;
    expect(s(['industrial'])).toBeGreaterThan(s(['modern', 'industrial']));
    expect(s(['modern', 'industrial'])).toBeGreaterThan(s([]));
    expect(s([])).toBe(s(null));
    expect(s([])).toBeGreaterThan(s(['classic']));
  });
  it('style never makes a wrong size fit', () => {
    expect(judgeModel(want, { ...chair, width_mm: 1200, styles: ['industrial'] }).fits).toBe(false);
  });
  it('a room with no style follows the pieces in it once two agree', () => {
    expect(styleOfPieces([['classic'], ['classic', 'glam'], ['modern']])).toBe('classic');
    expect(styleOfPieces([['classic'], ['modern']])).toBeNull();
    expect(styleOfPieces([null, []])).toBeNull();
  });
  it('a miss says why, and a good match is not a miss', () => {
    expect(missReason(0, null)).toBe('nothing_like_it');
    expect(missReason(5, null)).toBe('no_fit');
    expect(missReason(5, { style: 'differs' })).toBe('off_style');
    expect(missReason(5, { style: 'any' })).toBeNull();
  });
});

describe('rugs, pictures and mirrors are matched on their face', () => {
  it('thickness never decides: a 20 mm picture fits one drawn 50 mm thick', () => {
    expect(faceOf('artwork', { width_mm: 600, depth_mm: 50, height_mm: 900 })).toEqual({ width_mm: 600, depth_mm: null, height_mm: 900 });
  });
  it('a curtain is judged on its width and drop, not on how full its folds are', () => {
    expect(faceOf('curtain', { width_mm: 2400, depth_mm: 120, height_mm: 2600 })).toEqual({ width_mm: 2400, depth_mm: null, height_mm: 2600 });
  });
  it('a rug laid the other way is measured turned, and turned when it is placed', () => {
    const rug = { width_mm: 1600, depth_mm: 2300, height_mm: 10 };
    expect(faceOf('rug', rug)).toEqual({ width_mm: 2300, depth_mm: 1600, height_mm: null });
    expect(placeFlat('rug', { ...rug, x_mm: 0, y_mm: 0, rotation_deg: 0, elevation_mm: 0 }, { width_mm: 2400, depth_mm: 1700, height_mm: 8 }, true))
      .toEqual({ width_mm: 2300, depth_mm: 1600, height_mm: 8, rotation_deg: 90 });
  });
  it('a picture keeps its back on the wall when its thickness changes', () => {
    const p = placeFlat('artwork', { width_mm: 600, depth_mm: 60, height_mm: 900, x_mm: 1000, y_mm: 30, rotation_deg: 0, elevation_mm: 1200 }, { width_mm: 600, depth_mm: 20, height_mm: 900 }, false);
    expect(p).toEqual({ depth_mm: 20, x_mm: 1000, y_mm: 10 });
  });
  it('a guessed picture takes the proportions of the real one about its centre', () => {
    const p = placeFlat('mirror', { width_mm: 800, depth_mm: 20, height_mm: 800, x_mm: 0, y_mm: 10, rotation_deg: 0, elevation_mm: 1000 }, { width_mm: 600, depth_mm: 20, height_mm: 900 }, true);
    expect(p.width_mm! / p.height_mm!).toBeCloseTo(600 / 900, 2);
    expect(p.elevation_mm! + p.height_mm! / 2).toBeCloseTo(1400, -1);
  });
  it('a picture or mirror from the library is never recoloured', () => {
    for (const kind of ['artwork', 'mirror']) expect(partColours({ kind, colour_hex: '#ff0000', library_asset_id: 'a', library_model: { main_hex: '#111111' } }, undefined)).toEqual([]);
  });
});

describe('a cushion takes its colour from the room it is in', () => {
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
