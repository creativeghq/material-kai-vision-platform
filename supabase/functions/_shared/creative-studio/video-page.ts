/** The page the video renderer opens: the scene engine, its data and its fonts, with nothing else on it. */

import { FONTSOURCE_PINS, brandFontFamilies, fontsourceUrl } from './creativeVocabulary.generated.ts';
import { mountVideoScene, type VideoSceneSpec } from './videoScene.generated.ts';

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

export function videoPageHtml(spec: Omit<VideoSceneSpec, 'font'>, brandFont: string | null | undefined): string {
  const font = fontFaces(brandFont, spec.style.serif);
  const data = JSON.stringify({ ...spec, font: font.family }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${font.css}
html,body{margin:0;padding:0;overflow:hidden}*{box-sizing:border-box}</style></head><body><div id="scene"></div><script>
(async () => {
  try {
    const faces = [...document.fonts];
    await Promise.all(faces.map((f) => f.load()));
    const scene = (${mountVideoScene.toString()})(document.getElementById('scene'), { ...${data}, clips: window.__clips });
    await Promise.all([...document.images].map((i) => i.decode()));
    scene.fit();
    if (scene.problems.length) throw new Error(scene.problems[0]);
    window.__scene = scene;
  } catch (e) { window.__sceneError = String((e && e.message) || e); }
})();
</script></body></html>`;
}
