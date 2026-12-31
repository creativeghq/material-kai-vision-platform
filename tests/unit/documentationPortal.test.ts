import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FINANCE_SECTIONS } from '@/modules/finance/sections';

const DOCS = join(process.cwd(), 'public/documentation');
const read = (file: string) => readFileSync(join(DOCS, file), 'utf8');
const pages = readdirSync(DOCS).filter((f) => f.endsWith('.html'));
const menu = [...read('assets/nav.js').matchAll(/file: "([^"]+)"/g)].map((m) => m[1]);
const NOT_IN_MENU = new Set(['discover-factory.html', 'embed-demo.html']);

describe('documentation portal', () => {
  it('lists every page in the menu once, and lists no page that is missing', () => {
    expect(pages.filter((p) => !menu.includes(p) && !NOT_IN_MENU.has(p))).toEqual([]);
    expect(menu.filter((p, i) => !pages.includes(p) || menu.indexOf(p) !== i)).toEqual([]);
  });

  it('links only to pages that exist', () => {
    const broken = pages.flatMap((page) =>
      [...read(page).matchAll(/href="([\w-]+\.html)(?:#[^"]*)?"/g)].filter((m) => !pages.includes(m[1])).map((m) => `${page} -> ${m[1]}`));
    expect(broken).toEqual([]);
  });

  it('has a guide that names every section of Finance', () => {
    const guide = pages.map(read).join('\n').replaceAll('&amp;', '&').toLowerCase();
    expect(FINANCE_SECTIONS.map((s) => s.label).filter((label) => !guide.includes(label.toLowerCase()))).toEqual([]);
  });

  it('gives every training video its own page, listed in one category', () => {
    const scripts = readdirSync(join(process.cwd(), 'scripts/training-videos/videos')).map((f) => f.replace('.json', '')).sort();
    const own = pages.filter((p) => p.startsWith('video-')).map((p) => p.slice(6, -5)).sort();
    const listed = pages.filter((p) => p.startsWith('training-'))
      .flatMap((p) => [...read(p).matchAll(/class="tv-card" href="video-([^"]+)\.html"/g)].map((m) => m[1])).sort();
    expect(own).toEqual(scripts);
    expect(listed).toEqual(scripts);
  });
});
