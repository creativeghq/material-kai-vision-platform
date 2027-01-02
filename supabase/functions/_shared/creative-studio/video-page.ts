import { FONTSOURCE_PINS, brandFontFamilies, fontsourceUrl } from './creativeVocabulary.generated.ts';
import { unstatedMetal } from './gltfMetalness.generated.ts';
import { VIDEO_DRACO_URL, VIDEO_THREE_URL, mountVideoModel, type VideoModel } from './videoModel.generated.ts';
import { mountVideoFilm, mountVideoScene, videoDuration, type VideoFilmSpec, type VideoSceneSpec } from './videoScene.generated.ts';

function fontFaces(font: string | null | undefined, serif: boolean): { css: string; family: string } {
  const names: string[] = [];
  const css: string[] = [];
  for (const family of brandFontFamilies(font, serif)) {
    for (const subset of FONTSOURCE_PINS[family]?.subsets ?? []) {
      const name = `v-${family}-${subset}`;
      names.push(name);
      for (const weight of [400, 700]) {
        css.push(`@font-face{font-family:"${name}";font-weight:${weight};src:url("${fontsourceUrl(family, subset, weight, 'woff2')}") format("woff2");}`);
      }
    }
  }
  return { css: css.join('\n'), family: names.map((n) => `"${n}"`).join(',') };
}

const THREE_MAP = JSON.stringify({ imports: { three: `${VIDEO_THREE_URL}build/three.module.js`, 'three/addons/': `${VIDEO_THREE_URL}examples/jsm/` } });

const shotScript = (model: VideoModel | null, width: number, height: number) => (model ? `
    const [THREE, { GLTFLoader }, { MeshoptDecoder }, { RoomEnvironment }, { DRACOLoader }] = await Promise.all([import('three'), import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'), import('three/addons/environments/RoomEnvironment.js'), import('three/addons/loaders/DRACOLoader.js')]);
    data.shot = await (${mountVideoModel.toString()})({ THREE, GLTFLoader, MeshoptDecoder, DRACOLoader, RoomEnvironment, unstatedMetal: (${unstatedMetal.toString()}) },
      ${JSON.stringify(model).replace(/</g, '\\u003c')}, ${width}, ${height}, 1, ${JSON.stringify(VIDEO_DRACO_URL)});` : '');

/** bloodmotion asks for each moment with this event and draws what the page shows when `waitUntil` is done. */
const SEEK_SCRIPT = `addEventListener('hf-seek', (e) => {
  const show = () => { if (window.__sceneError) throw new Error(window.__sceneError); window.__scene.seek(e.detail.time); };
  if (window.__scene) show(); else e.detail.waitUntil(window.__ready.then(show));
});`;

export function videoPageHtml(spec: Omit<VideoSceneSpec, 'font' | 'shot'>, brandFont: string | null | undefined, model: VideoModel | null = null): string {
  return page(spec, videoDuration(spec.scene, spec.tempo), brandFont, model, (root, data) => `(${mountVideoScene.toString()})(${root}, ${data})`);
}

export const videoFilmHtml = (spec: Omit<VideoFilmSpec, 'font'>, brandFont: string | null | undefined): string =>
  page(spec, spec.duration, brandFont, null, (root, data) => `(${mountVideoFilm.toString()})(${root}, ${data}, (${mountVideoScene.toString()}))`);

function page(spec: Pick<VideoSceneSpec, 'width' | 'height' | 'style'>, seconds: number, brandFont: string | null | undefined, model: VideoModel | null, mount: (root: string, data: string) => string): string {
  const font = fontFaces(brandFont, spec.style.serif);
  const data = JSON.stringify({ ...spec, font: font.family }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const film = `data-composition-id="main" data-start="0" data-width="${spec.width}" data-height="${spec.height}" data-duration="${seconds}" style="position:relative;overflow:hidden;width:${spec.width}px;height:${spec.height}px"`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${font.css}
html,body{margin:0;padding:0;overflow:hidden}*{box-sizing:border-box}</style>${model ? `<script type="importmap">${THREE_MAP}</script>` : ''}</head><body><div id="scene" ${film}></div><script>
${SEEK_SCRIPT}
window.__ready = (async () => {
  try {
    const faces = [...document.fonts];
    await Promise.all(faces.map((f) => f.load()));
    const data = { ...${data}, clips: window.__clips };${shotScript(model, spec.width, spec.height)}
    const scene = ${mount("document.getElementById('scene')", 'data')};
    await Promise.all([...document.images].map((i) => i.decode()));
    scene.fit();
    if (scene.problems.length) throw new Error(scene.problems[0]);
    window.__scene = scene;
  } catch (e) { window.__sceneError = String((e && e.message) || e); }
})();
</script></body></html>`;
}
