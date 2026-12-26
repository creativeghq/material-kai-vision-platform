/** The redesign (#703): readable in every theme, a menu that does not move, and buttons that carry an icon. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { blankComments } from '../helpers/stripComments';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const BASELINE = join(ROOT, '.github', 'iconless-button-baseline.json');
const BASE = readFileSync(join(SRC, 'index.css'), 'utf8');
const LOOK = readFileSync(join(SRC, 'look-2027.css'), 'utf8');

function block(css: string, selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no "${selector}" block`).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf('{', at), css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function theme(mode: 'dark' | 'light', accent: string): Record<string, string> {
  const own = (css: string, sel: string) => (css.includes(`${sel} {`) ? block(css, sel) : {});
  return {
    ...block(BASE, ':root'),
    ...(mode === 'light' ? block(BASE, 'html.light') : {}),
    ...own(BASE, `html.${mode}[data-accent='${accent}']`),
    ...block(LOOK, "html[data-look='2027']"),
    ...block(LOOK, `html.${mode}[data-look='2027']`),
    ...own(LOOK, `html.${mode}[data-look='2027'][data-accent='${accent}']`),
  };
}

function resolveTriplet(t: Record<string, string>, name: string): [number, number, number] {
  let v = t[name];
  for (let i = 0; i < 6; i++) {
    const ref = /^(?:hsl\()?var\((--[\w-]+)\)\)?$/.exec(v ?? '');
    if (!ref) break;
    v = t[ref[1]];
  }
  const m = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(v ?? '');
  expect(m, `${name} does not resolve to a colour: ${v}`).toBeTruthy();
  return [Number(m![1]), Number(m![2]) / 100, Number(m![3]) / 100];
}

function luminance([h, s, l]: [number, number, number]): number {
  const a = s * Math.min(l, 1 - l);
  const [r, g, b] = [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const PAIRS: [string, string][] = [
  ['--foreground', '--background'],
  ['--muted-foreground', '--background'],
  ['--muted-foreground', '--card'],
  ['--primary-foreground', '--primary'],
  ['--primary', '--card'],
  ['--text-failed', '--card'],
  ['--table-head-foreground', '--table-head'],
  ['--foreground', '--tile'],
  ['--nav-foreground', '--sidebar-background'],
  ['--nav-active-foreground', '--nav-active'],
  ['--segment-active-foreground', '--segment-active'],
];

describe('the new look is readable in every theme', () => {
  for (const mode of ['dark', 'light'] as const) {
    for (const accent of ['green', 'blue', 'orange']) {
      it(`${mode} · ${accent}`, () => {
        const t = theme(mode, accent);
        const low = PAIRS.flatMap(([fg, bg]) => {
          const [a, b] = [luminance(resolveTriplet(t, fg)), luminance(resolveTriplet(t, bg))];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          return ratio < 4.5 ? [`${fg} on ${bg}: ${ratio.toFixed(2)}:1`] : [];
        });
        expect(low).toEqual([]);
      });
    }
  }
});

describe('the top menu does not move when the page changes', () => {
  it('the active and idle items carry the same weight', () => {
    const src = blankComments(readFileSync(join(SRC, 'components/core/Sidebar.tsx'), 'utf8'));
    expect(src).toMatch(/const NAV_IDLE = '[^']*\bfont-medium\b/);
    expect(src).toMatch(/const NAV_ACTIVE = '[^']*font-\[number:var\(--nav-active-weight\)\]/);
    expect(theme('dark', 'orange')['--nav-active-weight']).toBe('500');
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

/** `<Button>` with written text and no component child that could be an icon. */
function iconlessButtons(src: string): number {
  let count = 0;
  for (const m of src.matchAll(/<Button\b/g)) {
    let i = m.index! + m[0].length;
    for (let depth = 0; i < src.length && !(src[i] === '>' && depth === 0 && src[i - 1] !== '='); i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    if (src[i - 1] === '/') continue;
    const body = src.slice(i + 1, src.indexOf('</Button>', i));
    if (!/<[A-Z]/.test(body) && /[A-Za-z]{2}/.test(body) && !/^\s*\{\s*(children|icon)\s*\}\s*$/.test(body)) count++;
  }
  return count;
}

describe('a button carries an icon before its label', () => {
  const live: Record<string, number> = {};
  for (const f of walk(SRC)) {
    const n = iconlessButtons(blankComments(readFileSync(f, 'utf8')));
    if (n) live[relative(ROOT, f).split(sep).join('/')] = n;
  }
  if (process.env.WRITE_ICONLESS_BASELINE === '1') writeFileSync(BASELINE, `${JSON.stringify(live, null, 2)}\n`);

  it('no file gains a button without one', () => {
    expect(existsSync(BASELINE)).toBe(true);
    const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number>;
    const grown = Object.entries(live).filter(([f, n]) => n > (base[f] ?? 0)).map(([f, n]) => `${f}: ${base[f] ?? 0} → ${n}`);
    expect(grown, 'Put a lucide icon before the label: <Button><Plus /> Add product</Button>. See docs/design-system.md §5.').toEqual([]);
  });
});
