import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';
import { BRAND_KIT_FONTS, FONTSOURCE_PINS, brandFontFamilies } from '@/modules/creative-studio/creativeVocabulary';
import { judgeVideoQuality, qualityStills, qualityUnits } from '@/modules/creative-studio/videoCoach';
import { mainColours } from '@/modules/creative-studio/logoImage';
import { CREDIT_COSTS } from '../../supabase/functions/_shared/video-models';
import { drawStreets } from '../../supabase/functions/_shared/creative-studio/street-map';
import { VIDEO_THREE_VERSION, cleanVideoModel, mountVideoModel } from '@/modules/creative-studio/videoModel';
import {
  VIDEO_FOOTAGE_CREDITS, VIDEO_FOOTAGE_MODELS, changeVideoFootage, videoPhotosWithClip, VIDEO_DETAILS_MAX, VIDEO_SOUNDS, VIDEO_STYLES, VIDEO_STYLE_PARAMS, cleanVideoCopy, cleanVideoSettings, missingVideoCopy,
  mountVideoFilm, cleanVideoFilm, filmShotsToFilm, keepFilmClips, timeVideoFilm, videoFilmProblems, VIDEO_FILM_MAX_CLIPS, type VideoFilm, type VideoShotKind,
  mountVideoScene, paceVideoScene, videoColors, videoDetailsProblem, videoContrast, videoDuration, videoFields, videoLengthProblem, videoReadSeconds, videoTakesFootage, videoNeedsFootage, cleanVideoFocus, cleanVideoMap, isVideoClip, editVideoCaptions, timeVideoScene, videoCaptionLines, videoSpeechFits, videoCoverOf, videoCoverPath, type SceneElement, type VideoFx, type VideoScene,
} from '@/modules/creative-studio/videoScene';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8'));

const SCENE: VideoScene = {
  duration: 9.5,
  background: 'dark',
  layers: [
    { type: 'photo', x: 0, y: 0, w: 1, h: 1, photo: 0, at: 0 },
    { type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 10, at: 0, items: [
      { type: 'text', field: 'headline', size: 100, color: 'light', at: 0.5, sound: 'pop' },
      { type: 'button', size: 40, fill: 'accent', color: 'onAccent', at: 1 },
    ] },
  ],
};

const KINDS = new Map<string, VideoShotKind>([
  ['open', { slug: 'open', scene: SCENE, required: ['headline'], photos_min: 1, photos_max: 1, can_film: true, needs_marks: false }],
  ['point', { slug: 'point', scene: SCENE, required: ['details'], photos_min: 1, photos_max: 1, can_film: false, needs_marks: true }],
]);
const shot = (over: object = {}) => ({ shot: 'open', copy: { headline: 'Tivoli' }, photos: ['https://x/a.jpg'], ...over });
const film = (...shots: object[]) => cleanVideoFilm({ story: 'material-proof', shots }) as VideoFilm;

describe('Premium films', () => {
  it('the engine is self-contained, because the renderer receives only its source', () => {
    const module = readFileSync(join(ROOT, 'src/modules/creative-studio/videoScene.ts'), 'utf8');
    for (const [, name] of module.matchAll(/^(?:export )?(?:const|function) (\w+)/gm)) {
      if (name !== 'mountVideoFilm') expect(mountVideoFilm.toString(), `${name} is undefined inside the renderer`).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it('a paid clip stays only with the scene that still asks for it, and never comes from a request', () => {
    const filmed = { footage: 'full_hd', move: 'rain-lands', clip_url: 'https://x/c.mp4', clip_of: 'https://x/a.jpg' };
    const before = film(shot(filmed), shot(), shot());
    expect(keepFilmClips(film(shot(), shot({ ...filmed, clip_url: 'https://evil/c.mp4', say: 'New words' }), shot()), before).shots[1].clip_url).toBe('https://x/c.mp4');
    expect(filmShotsToFilm(keepFilmClips(film(shot({ ...filmed, move: 'steam' }), shot(), shot()), before))).toEqual([0]);
    expect(keepFilmClips(before, null).shots[0].clip_url).toBeUndefined();
  });

  it('refuses a film that cannot be made, before anything is paid for', () => {
    const problems = (f: VideoFilm, voiced = false) => videoFilmProblems(f, KINDS, voiced).join(' ');
    expect(problems(film(shot(), shot(), shot()))).toBe('');
    expect(problems(film(shot(), shot()))).toContain('at least three');
    expect(problems(film(shot({ copy: {} }), shot(), shot()))).toContain('headline');
    expect(problems(film(shot({ shot: 'point', copy: { details: ['Joint'] } }), shot(), shot()))).toContain('one place');
    expect(problems(film(shot({ shot: 'point', copy: { details: ['Joint'] }, marks: [{ x: 0.5, y: 0.5 }], footage: 'moving' }), shot(), shot()))).toContain('cannot be filmed');
    expect(problems(film(...Array.from({ length: VIDEO_FILM_MAX_CLIPS + 1 }, () => shot({ footage: 'moving' }))))).toContain(`at most ${VIDEO_FILM_MAX_CLIPS}`);
    expect(problems(film(shot({ say: 'One.' }), shot(), shot({ say: 'Two.' })), true)).toContain('says nothing between');
  });

  it('scenes follow each other on one clock, and speech decides their length', () => {
    const quiet = timeVideoFilm(film(shot(), shot(), shot()), KINDS, 1, null, false);
    expect(quiet.problem).toBeNull();
    quiet.shots.forEach((s, i) => expect(s.start).toBeCloseTo(quiet.shots.slice(0, i).reduce((n, x) => n + x.seconds, 0), 5));
    const say = 'This porcelain stays safe when it rains on the terrace outside.';
    const spoken = timeVideoFilm(film(shot(), shot({ say }), shot({ say })), KINDS, 1, { url: 'x', seconds: 16, captions: [], voice: 'v', text: `${say} ${say}` }, true);
    expect(spoken.speechAt).toBeGreaterThan(spoken.shots[1].start);
    expect(spoken.duration).toBeGreaterThanOrEqual(spoken.speechAt + 16);
  });

  it('only footage can be blamed for a changed product, and a fault holds the video back', () => {
    const scenes = [{ start: 0, seconds: 4, filmed: true }, { start: 4, seconds: 3, filmed: false }];
    const say = (scene: number, reason: string, score = 4) => judgeVideoQuality({ score, note: 'Seen.', scenes: [{ scene, reason, problem: 'The joints moved.' }] }, scenes);
    expect(say(1, 'changed_product')).toMatchObject({ verdict: 'hold', problems: [{ scene: 1, refilm: true }] });
    expect(say(2, 'changed_product').verdict).toBe('pass');
    expect(say(2, 'unreadable')).toMatchObject({ verdict: 'hold', problems: [{ refilm: false }] });
    expect(say(1, 'dull').verdict).toBe('pass');
    expect(say(1, 'none', 2).verdict).toBe('hold');
    expect(() => judgeVideoQuality({ score: 9, note: 'x', scenes: [] }, scenes)).toThrow();
    expect(qualityStills(scenes)).toHaveLength(3);
    expect(qualityUnits(scenes)).toBe(4);
  });

  it('every review of printed words can see the product record the words come from', () => {
    for (const f of ['render-template-video/index.ts', 'compose-creative/index.ts']) {
      for (const call of read(`supabase/functions/${f}`).split('await reviewPlan(').slice(1)) expect(call.slice(0, 500), f).toContain('product_id: asset.product_id');
    }
    expect(read('supabase/functions/_shared/creative-studio/compliance.ts')).toMatch(/from\('products'\)[^;]+eq\('workspace_id', ctx\.workspaceId\)/);
  });

  it('a remark that ends in "this is fine" does not block a plan, and a missing answer does', () => {
    const review = read('supabase/functions/_shared/creative-studio/compliance.ts');
    expect(review).toContain("'detail', 'must_change']");
    expect(review).toContain('raw?.must_change !== false');
  });

  it('a clip longer than its scene ends with the scene, in the preview and in the file', () => {
    const engine = mountVideoScene.toString();
    expect(engine).toContain('const skip = (length) => Math.max(0, length - (to - from))');
    expect(engine.match(/skip\(/g)).toHaveLength(2);
  });

  it('a film made again keeps the price of the clips it reuses, until they are on a post', () => {
    const edge = read('supabase/functions/render-template-video/index.ts');
    expect(edge).toContain('ready.film && !asset.social_post_id ? keptClipPrices(asset.layout, ready.film.film) : {}');
    expect(edge).toContain('const paid = keptClipPrices(asset.layout, film);');
  });

  it('a video the check rejected stays rejected when its new version cannot be made', () => {
    const edge = read('supabase/functions/render-template-video/index.ts');
    expect(edge).toContain("quality: asset.status === 'held' ? asset.quality : null");
    expect(edge.match(/\.\.\.beforeTry\(/g)).toHaveLength(2);
    expect(edge).not.toMatch(/status: \w+(\.output_url)? \? 'done' : 'failed'/);
  });

  it('a corrected script is reviewed again instead of keeping the old refusal', () => {
    const edge = read('supabase/functions/render-template-video/index.ts');
    const save = edge.slice(edge.indexOf('async function saveFilm('), edge.indexOf('async function hiddenPhotos('));
    expect(save).toMatch(/verdict === 'blocked' && JSON\.stringify\(filmWords\(film\)\) !== /);
    const tool = read('supabase/functions/_shared/tools/creative-tools.ts');
    const approve = tool.slice(tool.indexOf("if (action === 'approve')"));
    expect(approve.indexOf('reviewPlan(')).toBeGreaterThan(0);
    expect(approve.indexOf('reviewPlan(')).toBeLessThan(approve.indexOf("status: 'approved'"));
  });

  it('a filmed video reaches its draft post only through the check', () => {
    const edge = read('supabase/functions/render-template-video/index.ts');
    const collect = edge.slice(edge.indexOf('async function collect('), edge.indexOf('async function putOnPost('));
    expect(collect).not.toContain('attachToPost(');
    expect(collect.indexOf('if (quality)')).toBeGreaterThan(0);
    expect(collect.indexOf('if (quality)')).toBeLessThan(collect.indexOf('putOnPost(db, made'));
    expect(edge).toContain(".eq('quality->>verdict', 'checking')");
  });
});

describe('Creative Studio template videos', () => {
  it('the engine is self-contained, because the renderer receives only its source', () => {
    const source = mountVideoScene.toString();
    const module = readFileSync(join(ROOT, 'src/modules/creative-studio/videoScene.ts'), 'utf8');
    const outside = [...module.matchAll(/^(?:export )?(?:const|function) (\w+)/gm)].map((m) => m[1]).filter((n) => n !== 'mountVideoScene');
    expect(outside.length).toBeGreaterThan(10);
    for (const name of outside) expect(source, `${name} is undefined inside the renderer`).not.toMatch(new RegExp(`\\b${name}\\b`));
  });

  it('asks only for the words a template prints', () => {
    expect(videoFields(SCENE)).toEqual({ copy: ['headline', 'cta'], details: false });
  });

  it('drops unknown words and over-long lists from stored or posted copy', () => {
    const copy = cleanVideoCopy({ headline: '  Tivoli  ', html: '<b>', price: 12, details: ['a', '', 3, ...Array(9).fill('b')] });
    expect(Object.keys(copy).sort()).toEqual(['details', 'headline']);
    expect(copy.headline).toBe('Tivoli');
    expect(copy.details).toHaveLength(VIDEO_DETAILS_MAX);
    expect(missingVideoCopy(['headline', 'price', 'details'], copy)).toEqual(['price']);
  });

  it('falls back to the template default for a setting it does not know', () => {
    expect(cleanVideoSettings({ style: 'cartoon', tempo: 'warp' }, 'bold')).toEqual({ style: 'bold', tempo: 'normal', sound: true, music: 'none' });
    expect(cleanVideoSettings({ music: '../x' }, 'calm', 'chillhop-bed').music).toBe('chillhop-bed');
    expect(cleanVideoSettings({ music: 'none' }, 'calm', 'chillhop-bed').music).toBe('none');
    expect(Object.keys(VIDEO_STYLE_PARAMS).sort()).toEqual([...VIDEO_STYLES].sort());
  });

  it('keeps the button visible whatever two colours a brand kit holds', () => {
    for (const [primary, accent] of [['#FFFFFF', null], ['#2F3B2A', '#2F3B2A'], ['#D9B65C', null], ['#111111', '#FFFFFF'], [null, null]] as const) {
      const c = videoColors({ color_primary: primary, color_accent: accent });
      expect(videoContrast(c.accent, c.primary)).toBeGreaterThanOrEqual(1.8);
      expect(videoContrast(c.onPrimary, c.primary)).toBeGreaterThanOrEqual(4.5);
      expect(videoContrast(c.onAccent, c.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a length is a whole number of frames', () => {
    for (const tempo of [0.85, 1, 1.2]) expect(Math.abs(videoDuration(SCENE, tempo) * 30 % 1)).toBeLessThan(1e-6);
  });

  const mount = (layers: VideoScene['layers'], shot?: { node: unknown; draw: (turn: number, close: number) => void }, photos: string[] = [], copy: Parameters<typeof mountVideoScene>[1]['copy'] = {}) => {
    const made: SceneElement[] = [];
    const node = (): SceneElement => {
      const style = { setProperty: () => undefined } as unknown as SceneElement['style'];
      const el = { style, appendChild: () => undefined, textContent: '', src: '', alt: '', offsetHeight: 0, scrollWidth: 0, clientHeight: 0, clientWidth: 0 } as unknown as SceneElement;
      el.ownerDocument = { createElement: node, createTextNode: () => null };
      made.push(el);
      return el;
    };
    const handle = mountVideoScene(node(), {
      width: 1080, height: 1920, safe: { top: 0, bottom: 0, side: 0 }, scene: { duration: 8, background: 'dark', layers }, tempo: 1,
      style: VIDEO_STYLE_PARAMS.editorial, copy, photos, shot, logo: {}, colors: videoColors(null), font: 'x',
    });
    return { handle, panel: made[1], made };
  };
  const panel = (extra: object): VideoScene['layers'] => [{ type: 'panel', x: 0, y: 0, w: 1, h: 1, fill: 'dark', at: 2, dur: 1, ...extra }];

  it('every entrance starts hidden and ends exactly in place', () => {
    for (const fx of ['fade', 'rise', 'slide', 'wipe', 'pop', 'push', 'curtain', 'iris', 'zoom', 'slant', 'unfold', 'blinds', 'slats', 'diamond', 'light'] satisfies VideoFx[]) {
      const { handle, panel: el } = mount(panel({ fx }));
      handle.seek(1.9);
      expect(el.style.visibility, fx).toBe('hidden');
      handle.seek(5);
      expect([undefined, 'none', 'scale(1)', 'translateX(0px)', 'translateY(0px)', 'translateX(0%)'], fx).toContain(el.style.transform);
      expect([undefined, 'none'], fx).toContain(el.style.clipPath);
      expect([undefined, 'none'], fx).toContain(el.style.maskImage);
      expect(el.style.opacity, fx).toBe('1');
    }
  });

  it('a picture cut into pieces is whole again when the pieces land, and footage is never cut', () => {
    const full = { x: 0, y: 0, w: 1, h: 1 };
    for (const fx of ['tiles', 'bricks', 'columns', 'doors', 'shuffle', 'glass', 'plot', 'fold', 'curtains', 'accordion', 'page'] satisfies VideoFx[]) {
      const layers: VideoScene['layers'] = [{ ...full, type: 'photo', photo: 0, at: 0, dur: 0 }, { ...full, type: 'photo', photo: 1, at: 2, dur: 1, fx }];
      const { handle, made } = mount(layers, undefined, ['a.jpg', 'b.jpg']);
      const holder = made.find((e) => /perspective:/.test(e.style.cssText));
      handle.seek(2.4);
      expect(holder?.style.visibility, fx).toBe('visible');
      handle.seek(4);
      expect(holder?.style.visibility, fx).toBe('hidden');
      expect(made.filter((e) => e.style.visibility === 'visible' && e.style.opacity === '1').length, fx).toBe(2);
      expect(mount(layers, undefined, ['a.jpg', 'b.mp4']).made.some((e) => /perspective:/.test(e.style.cssText)), fx).toBe(false);
    }
  });

  it('measures words at their final size, not while an entrance still shrinks them', () => {
    const seen: string[] = [];
    const { handle, made } = mount([{ type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 0, at: 0, items: [{ type: 'price', size: 90, fill: 'accent', color: 'onAccent', at: 1, fx: 'pop' }] }], undefined, [], { price: '€24.90' });
    const tag = made.find((e) => e.textContent === '€24.90')!;
    Object.defineProperty(made[2], 'offsetHeight', { get: () => { seen.push(tag.style.transform); return 0; } });
    handle.seek(0);
    handle.fit();
    expect(seen).toEqual(['scale(1)']);
    expect(tag.style.transform).not.toBe('scale(1)');
  });

  it('refuses an old price or a last day that is not complete', () => {
    const scene = (layer: VideoScene['layers'][number]): VideoScene => ({ duration: 5, background: 'light', layers: [layer] });
    const drop = scene({ type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 0, at: 0, items: [{ type: 'was', size: 80, color: 'light', mark: 'accent', at: 1 }] });
    const ends = scene({ type: 'calendar', x: 0, y: 0, w: 1, h: 1, at: 0, stagger: 0.2 });
    expect(videoFields(drop).details && videoFields(ends).details).toBe(true);
    expect(videoDetailsProblem(drop, {})).toMatch(/old price/);
    expect(videoDetailsProblem(drop, { details: ['€34.90'] })).toBeNull();
    for (const details of [['31'], ['32', 'May'], ['soon', 'May']]) expect(videoDetailsProblem(ends, { details })).toMatch(/last day/);
    expect(videoDetailsProblem(ends, { details: ['31', 'May'] })).toBeNull();
  });

  it('a photo keeps moving under a see-through panel and rests under a solid one', () => {
    const scaleAt = (opacity: number | undefined, t: number) => {
      const { handle, made } = mount([{ type: 'photo', x: 0, y: 0, w: 1, h: 1, at: 0, dur: 0, photo: 0, zoom: [1.2, 1] }, ...panel({ at: 1, opacity })] as VideoScene['layers'], undefined, ['https://x/a.jpg']);
      handle.seek(t);
      return made.find((e) => e.src)!.style.transform;
    };
    expect(scaleAt(0.84, 3)).not.toBe(scaleAt(0.84, 4));
    expect(scaleAt(undefined, 3)).toBe(scaleAt(undefined, 4));
  });

  it('a tap sounds when the piece lands, a whoosh when it sets off', () => {
    expect(mount(panel({ sound: 'thud' })).handle.cues[0].at).toBeCloseTo(2.5);
    expect(mount(panel({ sound: 'whoosh' })).handle.cues[0].at).toBeCloseTo(2);
  });

  it('holds a scene until its words can be read, and moves everything after it', () => {
    const scene: VideoScene = {
      duration: 9, background: 'dark', layers: [
        { type: 'photo', x: 0, y: 0, w: 1, h: 1, photo: 0, at: 0 },
        { type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 10, at: 0, items: [
          { type: 'text', field: 'headline', size: 100, color: 'light', at: 0.2, until: 2.1 },
          { type: 'text', field: 'subhead', size: 40, color: 'light', at: 0.9, until: 2.1 },
        ] },
        { type: 'panel', x: 0, y: 0, w: 1, h: 1, fill: 'primary', at: 7 },
      ],
    };
    const words = { headline: 'Apartment renovation in the centre of Athens', subhead: 'x'.repeat(20) + ' ' + 'word '.repeat(18).trim() };
    for (const tempo of [0.85, 1, 1.2]) {
      const paced = paceVideoScene(scene, words, tempo, 1);
      const stack = paced.layers[1] as Extract<VideoScene['layers'][number], { type: 'stack' }>;
      const by = stack.items[0].until! - 2.1;
      expect(stack.items[0].until! / tempo).toBeGreaterThanOrEqual(0.2 / tempo + videoReadSeconds(words.headline) + videoReadSeconds(words.subhead) - 1e-6);
      expect(stack.items[1].until).toBeCloseTo(stack.items[0].until!);
      expect(paced.layers[2].at).toBeCloseTo(7 + by);
      expect(paced.duration).toBeCloseTo(9 + by);
      expect(paceVideoScene(paced, words, tempo, 1)).toEqual(paced);
    }
    expect(paceVideoScene(scene, { headline: 'Tivoli' }, 1, 1)).toEqual(scene);
  });

  it('holds floor layers, price tags, grids and frames until their names can be read', () => {
    const box = { x: 0, y: 0, w: 1, h: 1, at: 0 };
    const details = ['Porcelain floor sixty by one hundred twenty cm', 'Flexible adhesive for large tiles', 'Waterproof membrane', 'Levelled screed'];
    const needed = details.reduce((s, d) => s + videoReadSeconds(d), 0);
    for (const layer of [{ ...box, type: 'under', open: 1, stagger: 0.2 }, { ...box, type: 'tags', stagger: 0.2 }, { ...box, type: 'grid', stagger: 0.2, captions: true }] satisfies VideoScene['layers']) {
      const scene: VideoScene = { duration: 5, background: 'light', layers: [layer, { ...box, type: 'panel', fill: 'primary', at: 3 }] };
      expect(videoFields(scene).details, layer.type).toBe(true);
      expect(paceVideoScene(scene, { details }, 1, 4).layers[1].at, layer.type).toBeGreaterThanOrEqual(needed - 0.5);
    }
    const frames = paceVideoScene({ duration: 6, background: 'light', layers: [{ ...box, type: 'frames', gather: 3, captions: true, until: 5 }] }, { details }, 1, 4).layers[0];
    expect(frames.type === 'frames' && frames.gather / 4).toBeGreaterThanOrEqual(videoReadSeconds(details[0]));
    expect(frames.until! - (frames.type === 'frames' ? frames.gather : 0)).toBeCloseTo(2);
  });

  it('refuses price tags without both prices, and a floor of one layer, everywhere a video is planned or paid for', () => {
    const scene = (layer: VideoScene['layers'][number]): VideoScene => ({ duration: 5, background: 'light', layers: [layer] });
    const box = { x: 0, y: 0, w: 1, h: 1, at: 0 };
    expect(videoDetailsProblem(scene({ ...box, type: 'tags', stagger: 1 }), { details: ['A', '1', 'B'] })).toMatch(/exactly four/);
    expect(videoDetailsProblem(scene({ ...box, type: 'tags', stagger: 1 }), { details: ['A', '1', 'B', '2'] })).toBeNull();
    expect(videoDetailsProblem(scene({ ...box, type: 'under', open: 1, stagger: 1 }), { details: ['A', 'B'] })).toMatch(/three to five/);
    expect(videoDetailsProblem(SCENE, {})).toBeNull();
    for (const f of ['supabase/functions/render-template-video/index.ts', 'supabase/functions/_shared/tools/creative-tools.ts', 'src/modules/creative-studio/components/VideoTemplateDialog.tsx']) expect(read(f)).toMatch(/videoDetailsProblem\(\w+\.scene, \w+\) \?\? videoLengthProblem/);
  });

  it('gives every captioned slide time for its own caption', () => {
    const scene: VideoScene = { duration: 12, background: 'dark', layers: [{ type: 'slides', x: 0, y: 0, w: 1, h: 1, captions: true, at: 0, until: 10 }] };
    const caption = 'Porcelain floor sixty by one hundred twenty cm';
    const paced = paceVideoScene(scene, { details: ['Kitchen', caption] }, 1, 5);
    expect(paced.layers[0].until! / 5).toBeGreaterThanOrEqual(videoReadSeconds(caption) + 0.45);
    expect(paceVideoScene(scene, { details: ['Kitchen', caption] }, 1, 2)).toEqual(scene);
  });

  it('refuses words that need more than the longest video, before anything is claimed or charged', () => {
    expect(videoLengthProblem({ ...SCENE, duration: 30 }, 1)).toBeNull();
    expect(videoLengthProblem({ ...SCENE, duration: 31 }, 1)).toMatch(/31 seconds/);
    const fn = read('supabase/functions/render-template-video/index.ts');
    const prepare = fn.slice(fn.indexOf('async function prepare('), fn.indexOf('async function start('));
    expect(prepare).toMatch(/if \(tooLong\) return fail\(tooLong, 400\)/);
    expect(read('supabase/functions/_shared/creative-studio/video-page.ts')).toMatch(/scene\.problems\.length\) throw/);
  });

  it('every sound a template can name is a published file', () => {
    expect(readdirSync(join(ROOT, 'public/static/video-sounds')).sort()).toEqual(VIDEO_SOUNDS.map((s) => `${s}.wav`).sort());
  });

  it('claims the asset before it charges, and charges before it renders', () => {
    const fn = read('supabase/functions/render-template-video/index.ts');
    const start = fn.slice(fn.indexOf('async function start('));
    const claim = start.indexOf("status: 'rendering', started_at");
    const debit = start.indexOf('await debitExternalServiceCredits(');
    const render = start.indexOf("'/render', {");
    expect(claim).toBeGreaterThan(0);
    expect(debit).toBeGreaterThan(claim);
    expect(render).toBeGreaterThan(debit);
    expect(start.indexOf('await prepare(')).toBeGreaterThan(0);
    expect(start.indexOf('await prepare(')).toBeLessThan(claim);
    expect(start.indexOf('makeClip(')).toBeGreaterThan(claim);
    expect(fn.slice(fn.indexOf('async function prepare('), fn.indexOf('async function start('))).toMatch(/some\(\(p\) => !privatePhoto\(p\) && !ownPublic\(p\)\)/);
    expect(fn).toMatch(/signPrivatePhotos\(db, [^;]+, asset\.workspace_id\)/);
    expect(start).toMatch(/hiddenPhotos\(caller, chosen, asset\.workspace_id\)/);
    expect(fn).toMatch(/findPrivatePhotos\(caller, own, workspaceId\)/);
  });

  it('refunds the render but never the clip, which stays usable', () => {
    const fn = read('supabase/functions/render-template-video/index.ts');
    expect(fn).toMatch(/refundCredits\(db, userId, asset\.workspace_id, credits - clip, OPERATION/);
    expect(fn).toMatch(/\.eq\('job_id', asset\.job_id\)\.eq\('status', 'rendering'\)/);
  });

  it('keeps a paid clip while its photo and quality stay, and drops it when either changes', () => {
    const made = { template: 't', footage: VIDEO_FOOTAGE_MODELS.moving, clip_url: 'clip.mp4', clip_of: 'a.jpg', clip_credits: 25, photos: ['b.jpg', 'a.jpg'] };
    expect(changeVideoFootage(made, { photos: ['clip.mp4', 'c.jpg'], footage: 'moving' })).toMatchObject({ clip_url: 'clip.mp4', clip_of: 'a.jpg', photos: ['a.jpg', 'c.jpg'] });
    expect(changeVideoFootage(made, { footage: 'full_hd' })).toEqual({ template: 't', footage: VIDEO_FOOTAGE_MODELS.full_hd, photos: ['b.jpg', 'a.jpg'] });
    expect(changeVideoFootage(made, { photos: ['b.jpg', 'clip.mp4'], footage: 'photo' })).toEqual({ template: 't', photos: ['b.jpg', 'a.jpg'] });
    expect(changeVideoFootage(made, { photos: ['c.jpg'] })).toEqual({ template: 't', photos: ['c.jpg'] });
    expect(changeVideoFootage({ ...made, footage: 'muse-video-2' }, { footage: 'moving' })).toMatchObject({ footage: 'muse-video-2', clip_url: 'clip.mp4' });
    expect(videoPhotosWithClip(['b.jpg', 'a.jpg'], 'clip.mp4', 'a.jpg')).toEqual(['b.jpg', 'clip.mp4']);
  });

  it('quotes the footage at the price the generator charges', () => {
    for (const f of ['moving', 'full_hd'] as const) expect(VIDEO_FOOTAGE_CREDITS[f]).toBe(CREDIT_COSTS[VIDEO_FOOTAGE_MODELS[f]]);
  });

  it('knows a clip from a photo, and keeps footage off a before/after slider', () => {
    expect(isVideoClip('https://x/a.mp4?t=1')).toBe(true);
    expect(isVideoClip('https://x/a.mp4.jpg')).toBe(false);
    expect(videoTakesFootage(SCENE)).toBe(true);
    expect(videoTakesFootage({ ...SCENE, layers: [{ type: 'compare', x: 0, y: 0, w: 1, h: 1, before: 0, after: 1, reveal: [1, 2], at: 0 }] })).toBe(false);
  });

  const words = (size = 40): Extract<VideoScene['layers'][number], { type: 'stack' }> =>
    ({ type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 0, at: 0, items: [{ type: 'figures', size, color: 'light', mark: 'accent', at: 1, stagger: 0.5 }] });

  it('a figure counts up and ends on exactly the text that was given', () => {
    const { handle, made } = mount([words()], undefined, [], { details: ['1.250 m² of floor', '07 days'] });
    const shown = () => made.map((e) => e.textContent).filter((t) => /^[\d.]+$/.test(t ?? ''));
    handle.seek(1.3);
    expect(shown()[0]).not.toBe('1.250');
    handle.seek(6);
    expect(shown()).toEqual(['1.250', '07']);
  });

  it('refuses details a new layout cannot show', () => {
    const scene = (layer: object): VideoScene => ({ duration: 8, background: 'dark', layers: [layer as VideoScene['layers'][number]] });
    const full = { x: 0, y: 0, w: 1, h: 1, at: 0 };
    expect(videoDetailsProblem(scene(words()), { details: ['320 m²', 'many rooms'] })).toMatch(/number/);
    expect(videoDetailsProblem(scene(words()), { details: ['320 m²', '3 rooms'] })).toBeNull();
    expect(videoDetailsProblem(scene({ ...full, type: 'pattern' }), { details: ['a', 'b', 'c', 'd', 'e'] })).toMatch(/two to four/);
    expect(videoDetailsProblem(scene({ ...full, type: 'shout' }), { details: ['a'] })).toMatch(/two to five/);
    for (const type of ['dive', 'pattern', 'box']) expect(videoTakesFootage(scene({ ...full, type })), type).toBe(false);
  });

  it('refuses sizes, answers, years and stops it cannot show', () => {
    const full = { x: 0, y: 0, w: 1, h: 1, at: 0 };
    const scene = (layer: object): VideoScene => ({ duration: 8, background: 'dark', layers: [layer as VideoScene['layers'][number]] });
    const cases: Array<[object, string[][], string[]]> = [
      [{ ...full, type: 'sizes', stagger: 1 }, [['60×120'], ['60×120', 'large']], ['60×60', '60x120 cm']],
      [{ ...full, type: 'quiz', stagger: 1, answer: 5 }, [['R9', 'R10'], ['✓ R9', '✓ R10']], ['R9', '✓ R11']],
      [{ ...full, type: 'years', done: 2 }, [['many years'], ['2027', '2026'], ['1', '2', '3']], ['2026', '2027']],
      [{ ...full, type: 'timeline' }, [['1998 We open'], ['1998 We open', 'Later']], ['1998 We open', '2026 Today']],
      [{ ...full, type: 'route' }, [['Athens']], ['Athens', 'Larissa']],
    ];
    for (const [layer, bad, good] of cases) {
      expect(videoFields(scene(layer)).details).toBe(true);
      for (const details of bad) expect(videoDetailsProblem(scene(layer), { details }), details.join()).toBeTruthy();
      expect(videoDetailsProblem(scene(layer), { details: good })).toBeNull();
    }
    expect(videoDetailsProblem(scene({ ...full, type: 'years', done: 2 }), { details: ['25 years'] })).toBeNull();
  });

  it('a quiz never names its right answer before the clock has run out', () => {
    const { handle, made } = mount([{ type: 'quiz', x: 0, y: 0, w: 1, h: 1, at: 0, stagger: 0.2, answer: 5 }], undefined, [], { details: ['R9', '✓ R11'] });
    expect(made.some((e) => e.textContent?.includes('✓'))).toBe(false);
    const row = made.filter((e) => /transform-origin:0 50%/.test(e.style.cssText));
    handle.seek(4.9);
    expect(row.slice(0, 2).map((e) => e.style.transform)).toEqual(['scaleX(0)', 'scaleX(0)']);
    handle.seek(6);
    expect(row.slice(0, 2).map((e) => e.style.transform)).toEqual(['scaleX(0)', 'scaleX(1)']);
  });

  it('a living photo is drawn from its clip alone, so the still part cannot drift from the moving one', () => {
    const layers: VideoScene['layers'] = [{ type: 'photo', x: 0, y: 0, w: 1, h: 1, photo: 0, live: true, at: 0, dur: 0 }];
    expect(mount(layers, undefined, ['a.mp4']).made.filter((e) => e.src).map((e) => e.src)).toEqual(['a.mp4', 'a.mp4']);
    expect(videoNeedsFootage({ duration: 5, background: 'dark', layers })).toBe(true);
    expect(read('supabase/functions/render-template-video/index.ts')).toMatch(/videoNeedsFootage\(ready\.template\.scene\) && !ready\.photos\.some\(isVideoClip\)/);
  });

  it('a stored map or moving area is used only when it is complete', () => {
    const map = { address: 'Sample Street 1', roads: [[1, [0, 0, 10, 10]], [9, [0, 0, 1, 1]], [2, [1]]], green: [[1, 2]], water: [] };
    expect(cleanVideoMap(map)).toEqual({ address: 'Sample Street 1', roads: [[1, [0, 0, 10, 10]]], green: [], water: [] });
    for (const bad of [null, {}, { address: 'x', roads: [] }, { address: 'x', roads: [[1, ['0"/><script>', 0, 1, 1]]] }]) expect(cleanVideoMap(bad)).toBeNull();
    expect(cleanVideoFocus({ x: 0.2, y: 1 })).toEqual({ x: 0.2, y: 1 });
    expect(cleanVideoFocus({ x: 2, y: 0 })).toBeNull();
  });

  it('draws an address in the middle of its own streets, and drops the streets beyond the edge', () => {
    const at = { lat: 38, lon: 23.7 };
    const near = { type: 'way', tags: { highway: 'primary' }, geometry: [at, { lat: 38.001, lon: 23.7 }] };
    const map = drawStreets('x', at, [near, { type: 'way', tags: { highway: 'residential' }, geometry: [{ lat: 39, lon: 23.7 }, { lat: 39.1, lon: 23.7 }] }])!;
    expect(map.roads).toEqual([[1, [500, 500, 500, 376]]]);
    expect(drawStreets('x', at, [])).toBeNull();
    expect(read('src/modules/creative-studio/videoScene.ts')).toMatch(/OpenStreetMap contributors/);
  });

  it('the 3D module is self-contained too, and the renderer loads the three.js the app bundles', () => {
    const source = mountVideoModel.toString();
    const module = readFileSync(join(ROOT, 'src/modules/creative-studio/videoModel.ts'), 'utf8');
    for (const [, name] of module.matchAll(/^export (?:const|function) (\w+)/gm)) expect(source).not.toMatch(new RegExp(`\\b${name}\\b`));
    expect(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).dependencies.three).toBe(VIDEO_THREE_VERSION);
  });

  it('accepts only a complete 3D subject', () => {
    expect(cleanVideoModel({ kind: 'slab', url: 'https://x/a.jpg', w: 0.6, h: 1.2, reason: 'x' })).toEqual({ kind: 'slab', url: 'https://x/a.jpg', w: 0.6, h: 1.2, gloss: false });
    for (const bad of [null, {}, { kind: 'slab', url: 'https://x/a.jpg' }, { kind: 'slab', url: 'https://x/a.jpg', w: 60, h: 120 }, { kind: 'obj', url: 'x' }]) expect(cleanVideoModel(bad)).toBeNull();
    expect(read('supabase/functions/render-template-video/index.ts')).toMatch(/!\(model && ownPublic\(model\.url\)\)\) return fail/);
  });

  it('turns the subject through the whole shot and moves the camera with the held scene', () => {
    const calls: Array<[number, number]> = [];
    const layers: VideoScene['layers'] = [
      { type: 'model', x: 0, y: 0, w: 1, h: 1, at: 0, dur: 0, close: [2, 5] },
      { type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 0, at: 0, items: [{ type: 'text', field: 'headline', size: 80, color: 'dark', at: 0, until: 1 }] },
    ];
    const { handle } = mount(layers, { node: {}, draw: (turn, close) => calls.push([turn, close]) });
    calls.length = 0;
    for (const t of [0, 4, 8]) handle.seek(t);
    expect(calls).toEqual([[0, 0], [0.5, 1], [1, 0]]);
    const paced = paceVideoScene({ duration: 8, background: 'light', layers }, { headline: 'word '.repeat(10).trim() }, 1, 0).layers[0];
    expect(paced.type === 'model' && paced.close).toEqual([4, 7]);
  });

  const say = (text: string, gap = 0.1) => text.split(' ').map((w, i) => ({ text: w, start: i * (0.4 + gap), end: i * (0.4 + gap) + 0.4 }));

  it('captions break at a pause or a sentence, and never leave a word alone when it can be helped', () => {
    const lines = videoCaptionLines(say('Το ελέγχουμε πριν ξεκινήσουμε. Σε διάσταση 60×120, από 24,90 ευρώ'));
    expect(lines.map((l) => l.text)).toEqual(['Το ελέγχουμε', 'πριν ξεκινήσουμε.', 'Σε διάσταση 60×120,', 'από 24,90 ευρώ']);
    for (const [i, l] of lines.entries()) {
      expect(l.starts).toHaveLength(l.text.split(' ').length);
      if (lines[i + 1]) expect(l.end).toBeLessThanOrEqual(lines[i + 1].at);
    }
  });

  it('a corrected caption keeps its time, and drops word times that no longer match', () => {
    const [a, b] = videoCaptionLines(say('Porcelain tile sample. Ask us.'));
    const edited = editVideoCaptions([a, b], ['Porcelain tiles sample.', '']);
    expect(edited[0]).toEqual({ ...a, text: 'Porcelain tiles sample.' });
    expect(edited[1].text).toBe('');
    expect(editVideoCaptions([a, b], ['One two', 'x y z'])[0].starts).toBeUndefined();
    expect(editVideoCaptions([a, b], ['only one'])).toEqual([a, b]);
  });

  it('a video slows down for a longer voice and refuses one that cannot fit', () => {
    const slow = timeVideoScene(SCENE, 1, null, 14);
    expect(videoDuration(slow.scene, slow.tempo)).toBeCloseTo(15.2, 1);
    expect(timeVideoScene(SCENE, 1, null, 3).tempo).toBe(1);
    expect(timeVideoScene(SCENE, 1, null, 29.5).problem).toContain('Shorten the text');
  });

  it('a filmed clip sets the length: the end card waits for it and the clip is never slowed', () => {
    const scene: VideoScene = { ...SCENE, duration: 6, wait: 3, layers: [SCENE.layers[0], { type: 'scrim', from: 'top', opacity: 0.5, at: 4 }] };
    const timed = timeVideoScene(scene, 1.2, 20, null);
    expect(videoDuration(timed.scene, timed.tempo)).toBeCloseTo(20, 1);
    expect(timed.scene.layers[1].at).toBeCloseTo(4 + 24 - 6, 5);
    expect(timeVideoScene(scene, 1, 3, null).problem).toContain('at least 6');
    expect(timeVideoScene(scene, 1, 31, null).problem).toContain('at most 30');
    expect(timeVideoScene(scene, 1, 10, 12).problem).toContain('Shorten');
    expect(videoTakesFootage(scene)).toBe(false);
  });

  it('pays for a voice or for listening once, and again only when the text, the voice or the clip changes', () => {
    const voiced = { url: 'u', seconds: 5, captions: [], voice: 'sarah', text: 'a' };
    const heard = { url: 'u', seconds: 5, captions: [], clip: 'c.mp4' };
    expect(videoSpeechFits(voiced, { voice: 'sarah', text: 'a' }, null)).toBe(true);
    expect(videoSpeechFits(voiced, { voice: 'george', text: 'a' }, null)).toBe(false);
    expect(videoSpeechFits(voiced, null, 'c.mp4')).toBe(false);
    expect(videoSpeechFits(heard, null, 'c.mp4')).toBe(true);
    expect(videoSpeechFits(heard, null, null)).toBe(false);
    const source = read('supabase/functions/render-template-video/index.ts');
    const hear = source.slice(source.indexOf('async function hear('), source.indexOf('async function start('));
    expect(hear.indexOf('ready.speech')).toBeLessThan(hear.indexOf('debitExternalServiceCredits('));
    expect(hear.indexOf('debitExternalServiceCredits(')).toBeLessThan(hear.indexOf('speakWithTimings('));
    expect(hear.indexOf('debitExternalServiceCredits(')).toBeLessThan(hear.indexOf('listenWithTimings('));
    expect(hear).toContain('refundCredits(');
  });

  it('every voice on offer has a sample to listen to', () => {
    expect(readdirSync(join(ROOT, 'public/static/video-voices')).filter((f) => f.endsWith('.mp3')).length).toBeGreaterThanOrEqual(5);
  });

  it('the caption writer is told what the video says and asks, so both ask for the same thing', () => {
    const tool = read('supabase/functions/_shared/tools/creative-tools.ts');
    const call = tool.slice(tool.indexOf("callEdge(jwt, 'generate-social-content'"));
    expect(call.slice(0, call.indexOf('});'))).toContain('source_text: shownWords(siblings');
    expect(call.slice(0, call.indexOf('});'))).toContain('website_id: plan.website_id');
    const words = tool.slice(tool.indexOf('function shownWords('), tool.indexOf('async function runAsset('));
    for (const field of ['headline', 'voice_text', 'cta']) expect(words).toContain(`l?.${field}`);
  });

  it('every picture, video and preview reads the brand of the plan\'s website from the one derivation', () => {
    for (const file of ['_shared/tools/creative-tools.ts', 'render-template-video/index.ts', 'compose-creative/index.ts']) {
      const code = read(`supabase/functions/${file}`);
      expect(code, file).toContain('loadCreativeBrand(');
      expect(code, `${file} reads the brand kit past get_creative_brand`).not.toMatch(/from\('workspace_brand_profile'\)|business_logo_path/);
    }
    expect(read('src/modules/creative-studio/components/useVideoAsset.ts')).toContain('getVideoBrand(workspaceId, websiteId)');
  });

  it('a plan whose brand was changed is checked against that brand\'s words before it is approved', () => {
    const tool = read('supabase/functions/_shared/tools/creative-tools.ts');
    const approve = tool.slice(tool.indexOf("if (action === 'approve')"), tool.indexOf("if (action === 'run')"));
    expect(approve).toContain('loaded.plan.website_id ?? null');
    expect(approve.indexOf('avoidedWords(')).toBeGreaterThan(-1);
    expect(approve.indexOf('avoidedWords(')).toBeLessThan(approve.indexOf('reviewPlan('));
  });

  it('ships the licence with the music', () => {
    const files = readdirSync(join(ROOT, 'public/static/video-music'));
    expect(files).toContain('LICENSE.txt');
    expect(files.filter((f) => f.endsWith('.mp3')).length).toBeGreaterThan(40);
  });

  it('sends the printed words of a template video to the compliance review', () => {
    expect(read('supabase/functions/_shared/creative-studio/compliance.ts')).toMatch(/Object\.keys\(a\.layout\)\.length \? \{ printed_words: film \? \{ scenes: filmWords\(film\) \} : \{ \.\.\.a\.layout, model: undefined, map: undefined, focus: undefined, speech: undefined \} \}/);
  });

  it('a cover goes out only with the video it was taken from', () => {
    const video = 'https://x/storage/v1/object/public/generation-images/a/b.mp4';
    const url = videoCoverPath(video, 3.4);
    expect(videoCoverOf({ video_url: video, video_cover_url: url, video_cover_ms: 3400 })).toEqual({ url, ms: 3400 });
    expect(videoCoverOf({ video_url: 'https://x/other.mp4', video_cover_url: url, video_cover_ms: 3400 })).toBeNull();
    expect(videoCoverOf({ video_url: video, video_cover_url: 'https://evil/x.jpg', video_cover_ms: 3400 })).toBeNull();
    expect(read('supabase/functions/zernio-api/handlers/publish.ts')).toMatch(/const cover = videoCoverOf\(post\)/);
  });

  it('every brand font can write Greek', () => {
    for (const font of [...BRAND_KIT_FONTS, null]) for (const serif of [false, true]) {
      expect(brandFontFamilies(font, serif).some((f) => FONTSOURCE_PINS[f]?.subsets.includes('greek')), String(font)).toBe(true);
    }
  });

  it('reads the brand colours off a logo, never its black, white or empty parts', () => {
    const px = (n: number, ...c: number[]) => Array.from({ length: n }, () => c).flat();
    expect(mainColours([...px(90, 255, 255, 255, 255), ...px(50, 0, 0, 0, 255), ...px(20, 30, 110, 90, 255), ...px(9, 230, 120, 20, 255), ...px(80, 200, 0, 0, 0)])).toEqual(['#1E6E5A', '#E67814']);
    expect(mainColours(px(10, 20, 20, 20, 255))).toEqual([]);
  });
});
