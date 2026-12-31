/**
 * Responsive guard: a wide table must be REACHABLE on a phone, and a section rail must not
 * become a wall of navigation above the content.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');
const SCROLLS = ['overflow-x-auto', 'overflow-auto', 'overflow-x-scroll', 'table-scroll'];

/**
 * A `<table>` that a printed document draws on a fixed 210mm sheet. The sheet is what
 * overflows a phone, not the table inside it, so a per-table scroller would add a second
 * scrollbar to a surface that already has one — and `overflow` on a print surface is a known
 * way to drop content out of the printed page. Shrink-only: an entry here is a claim that the
 * file renders paper, not a screen.
 */
const PRINT_DOCUMENTS = new Set([
  'src/modules/finance/components/InvoiceDocument.tsx',
]);

const BACKSLASH = String.fromCharCode(92);

/**
 * Which offsets sit inside a string, template literal or comment. Needed because several files
 * build a PRINTABLE HTML document as a template literal, `<table>` and all — markup that never
 * enters this app's DOM and cannot take a `className`. The first pass of the wrapper codemod
 * put three React wrappers inside such strings; this is how they were found.
 */
function maskLiterals(s: string): Uint8Array {
  const mask = new Uint8Array(s.length);
  let i = 0;
  let mode: 'line' | 'block' | 'str' | null = null;
  let quote: string | null = null;
  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (mode === null) {
      if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
      if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
      if (c === '"' || c === "'" || c === '`') { mode = 'str'; quote = c; mask[i] = 1; i++; continue; }
      i++; continue;
    }
    if (mode === 'line') { if (c === '\n') mode = null; else mask[i] = 1; i++; continue; }
    if (mode === 'block') {
      mask[i] = 1;
      if (c === '*' && n === '/') { mask[i + 1] = 1; mode = null; i += 2; continue; }
      i++; continue;
    }
    mask[i] = 1;
    if (c === BACKSLASH) { mask[i + 1] = 1; i += 2; continue; }
    if (c === quote) { mode = null; quote = null; i++; continue; }
    i++;
  }
  return mask;
}

describe('wide tables are reachable on a phone', () => {
  const files = walk(SRC);

  it('finds components to scan', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('no <table> sits in a wrapper that explicitly clips it', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<table\b/g)) {
        // The nearest preceding markup — far enough to catch the wrapper, near enough not to
        // pick up an unrelated container several elements up.
        const back = src.slice(Math.max(0, m.index! - 300), m.index!);
        if (back.includes('overflow-hidden') && !SCROLLS.some((k) => back.includes(k))) {
          offenders.push(`${rel(f)}:${src.slice(0, m.index!).split('\n').length}`);
        }
      }
    }
    expect(
      offenders,
      'These tables are inside an `overflow-hidden` wrapper. `<main>` already clips (Layout.tsx), ' +
      'so this guarantees the right-hand columns vanish on a narrow viewport with no scrollbar and ' +
      'no swipe to recover them — silently, which is why audit #299 went unreported for so long. ' +
      'Use `overflow-x-auto`.\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  it('every rendered <table> has a horizontal scroller', () => {
    const offenders: string[] = [];
    for (const f of files) {
      if (PRINT_DOCUMENTS.has(rel(f))) continue;
      const src = readFileSync(f, 'utf8');
      const mask = maskLiterals(src);
      for (const m of src.matchAll(/<table\b/g)) {
        if (mask[m.index!]) continue; // an HTML string or a comment, not this app's DOM
        const back = src.slice(Math.max(0, m.index! - 400), m.index!);
        if (!SCROLLS.some((k) => back.includes(k))) {
          offenders.push(`${rel(f)}:${src.slice(0, m.index!).split('\n').length}`);
        }
      }
    }
    expect(
      offenders,
      'A table with no scroll container loses its right-hand columns on a phone — `<main>` is ' +
      '`overflow-x-hidden`, so the overflow is clipped rather than scrolled and NOTHING indicates ' +
      'the columns exist. On a finance table the column that goes is the money. Wrap it: ' +
      '`<div className="table-scroll">` (see index.css), or use the shared `Table` primitive, ' +
      'which carries its own.\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  it('.table-scroll never lands inside an HTML string', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      // A React className in raw HTML is inert: the wrapper renders as an unstyled <div> and the
      // attribute is ignored, so the table it was meant to rescue scrolls nowhere.
      for (const m of src.matchAll(/<div className="table-scroll">\s*\r?\n\s*<table([^>]*)>/g)) {
        if (!/className=/.test(m[1])) offenders.push(`${rel(f)}:${src.slice(0, m.index!).split('\n').length}`);
      }
    }
    expect(
      offenders,
      'A `table-scroll` wrapper is sitting in front of a `<table>` with no `className` — that is ' +
      'raw HTML built as a string (a printable document), where `className` means nothing.\n' +
      offenders.join('\n'),
    ).toEqual([]);
  });

  /** Remove the clip and overflow goes back to LOUD, not silent — fine, but docs/design-system.md
   *  references it, so update that in the same change. */
  it('Layout still clips <main>, which is what makes the rule above necessary', () => {
    const layout = readFileSync(join(SRC, 'components/core/Layout.tsx'), 'utf8');
    // `<main` also appears in a prose comment a few lines above the element, so match the
    // opening tag itself. (The first draft of this test matched that comment and failed —
    // which is at least a demonstration that the assertion runs.)
    const main = layout.split('\n').find((l) => /<main[\s>]/.test(l) && l.includes('className'));
    expect(main, 'Layout.tsx no longer renders a <main> — re-check the responsive guard').toBeTruthy();
    expect(
      main!.includes('overflow-x-hidden'),
      'Layout no longer clips <main>. That is not necessarily wrong — it makes overflow LOUD ' +
      'instead of silent — but the table-wrapper rule and the design-system note both reference ' +
      'it, so update them in the same change.',
    ).toBe(true);
  });

  it('.table-scroll is defined once, in index.css', () => {
    // Newlines normalised: one assertion below finds the end of a media block by probing for
    // `\n}\n\n`, which never matches on a Windows checkout (`core.autocrlf=true` writes CRLF).
    // It failed there and passed in CI — the worst direction, because the person who can act
    // on it is the one seeing the false red.
    const css = readFileSync(join(SRC, 'index.css'), 'utf8').replace(/\r\n/g, '\n');
    expect(css).toContain('.table-scroll {');
    expect(css).toMatch(/\.table-scroll\s*\{[^}]*overflow-x:\s*auto/);
    // Headers on one line are half the fix: without it the browser resolves the overflow by
    // wrapping every header into three lines, so nothing overflows, no scrollbar appears, and
    // the table "fits" while being unreadable.
    expect(css).toMatch(/\.table-scroll > table > thead th\s*\{[^}]*white-space:\s*nowrap/);
  });
});

describe('a page has no left sidebar of its own', () => {
  it('no tab list stacks into a column and no old rail class comes back', () => {
    const offenders: string[] = [];
    for (const f of walk(SRC)) {
      const src = readFileSync(f, 'utf8');
      if (src.includes('section-rail') || /<HubSideNav\b/.test(src)) offenders.push(`${rel(f)}: old section rail`);
      for (const m of src.matchAll(/<TabsList\b[^>]*?className=(?:"([^"]*)"|\{cn\(([\s\S]*?)\)\})/g)) {
        if (/(^|[\s'":])flex-col\b/.test(m[1] ?? m[2] ?? '')) {
          offenders.push(`${rel(f)}:${src.slice(0, m.index!).split('\n').length}`);
        }
      }
    }
    expect(
      offenders,
      'A page\'s sections are one row of icon tabs over full-width content: use `HubSectionTabs` '
      + '(docs/design-system.md §5). A column of sections takes the width from the content on a desktop '
      + 'and pushes it below the fold on a phone.\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  it('section tabs scroll sideways and mark the active item for the strip', () => {
    const tabs = readFileSync(join(SRC, 'components/core/hub/HubSectionTabs.tsx'), 'utf8');
    expect(tabs).toContain('overflow-x-auto');
    expect(tabs).toContain("useStripAffordance(rowRef, '[data-active]')");
    expect(tabs, 'a section must stay reachable by keyboard and screen reader').toContain("'aria-current'");
    expect(readFileSync(join(SRC, 'hooks/useStripAffordance.ts'), 'utf8')).toContain("'data-active'");
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    for (const cls of ['.section-tab', '.segment-strip', '.segment[data-active]']) expect(css).toContain(cls);
  });
});

/** The bottom of the page, on a phone. */
describe('page content clears the mobile tab bar', () => {
  const css = readFileSync(join(SRC, 'index.css'), 'utf8').replace(/\r\n/g, '\n');
  const MOBILE = '@media (max-width: 767px)';
  const mobileBlock = (() => {
    const start = css.indexOf(MOBILE);
    expect(start, 'the phone media block is gone — this whole describe is scanning nothing').toBeGreaterThan(-1);
    const rest = css.slice(start + MOBILE.length);
    const next = rest.indexOf('\n@media');
    return next === -1 ? rest : rest.slice(0, next);
  })();

  it('reserves the bar height, the safe area, and a cushion above it', () => {
    // 3.5rem is the bar (`h-14`); env() is the iOS home indicator; the cushion is so the last
    // table row CLEARS the bar rather than touching it, which is what was asked for.
    expect(mobileBlock).toMatch(
      /\.mobile-content\s*\{\s*padding-bottom:\s*calc\(3\.5rem \+ env\(safe-area-inset-bottom\)\s*\+\s*[\d.]+rem\);/,
    );
  });

  it('stops the page root spending that reservation by shrinking', () => {
    expect(
      mobileBlock,
      'Without `.mobile-content > * { flex-shrink: 0 }` the padding above is absorbed by any page '
      + 'root carrying an explicit min-height (min-h-screen: 67 pages), and the bottom of the page '
      + 'goes back under the tab bar. Measured, not reasoned — see the block comment.',
    ).toMatch(/\.mobile-content > \*\s*\{\s*flex-shrink:\s*0;/);
  });

  it('the reserved height is the bar height', () => {
    // A bar that grows without the reservation growing is the same bug with a different number.
    const nav = readFileSync(join(SRC, 'components/core/MobileBottomNav.tsx'), 'utf8');
    expect(nav, 'the bar is no longer h-14 (3.5rem); the reservation above must follow it').toContain('<ul className="grid h-14"');
    expect(nav, 'the bar must stay hidden from md up, where the reservation stops').toContain('md:hidden');
  });

  it('<main> is still the column flex scroll container that makes the lock necessary', () => {
    // If this ever stops being a flex container the shrink lock is harmless but pointless, and
    // the comment above should be revisited rather than left as folklore.
    const layout = readFileSync(join(SRC, 'components/core/Layout.tsx'), 'utf8');
    // `<main id=` — a prose `<main>` in the comment above it is the first hit otherwise.
    const open = layout.indexOf('<main id=');
    expect(open, 'no <main id=…> in Layout — this check is scanning nothing').toBeGreaterThan(-1);
    const main = layout.slice(open, layout.indexOf('>', open));
    for (const cls of ['overflow-y-auto', 'flex', 'flex-col', 'mobile-content']) {
      expect(main, `<main> lost "${cls}"`).toContain(cls);
    }
  });
});

describe('section tabs never contain another row of section tabs', () => {
  function walkTs(dir: string, out: string[] = []): string[] {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return out; }
    for (const e of entries) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walkTs(p, out);
      else if (p.endsWith('.ts') || p.endsWith('.tsx')) out.push(p);
    }
    return out;
  }

  const sources = new Map<string, string>();
  for (const f of walkTs(SRC)) sources.set(f, readFileSync(f, 'utf8'));

  /** A `<nav>` that stacks at any breakpoint is a hand-built rail — Profile → Keys had one. */
  const HAND_ROLLED_RAIL = /<nav\b[^>]*className=[^>]*\bflex-col\b/;
  const isRail = (src: string) =>
    rendersTag(src, 'HubSectionTabs') || HAND_ROLLED_RAIL.test(src);

  function resolveImport(spec: string, from: string): string | null {
    let base: string;
    if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
    else if (spec.startsWith('.')) base = join(from, '..', spec);
    else return null;
    for (const c of [`${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')]) {
      if (sources.has(c)) return c;
    }
    return null;
  }

  /** No regex escape on purpose: `[\s/>]` lost its backslash here once, and `[s/>]` matched
   *  almost nothing while the test stayed green. */
  function rendersTag(src: string, name: string): boolean {
    const tag = `<${name}`;
    for (let i = src.indexOf(tag); i !== -1; i = src.indexOf(tag, i + 1)) {
      const next = src[i + tag.length];
      if (next === undefined || !/[A-Za-z0-9_]/.test(next)) return true;
    }
    return false;
  }

  /** `{ keys: KeysTab, ... }` — a section map renders its components without a JSX tag. */
  function passedAsValue(src: string, name: string): boolean {
    if (!/^[A-Z]/.test(name)) return false;
    return new RegExp(`(?:[:=?]|=>)\\s*${name}\\s*[,}\\n)]`).test(src);
  }

  function rendered(f: string): Map<string, string> {
    const src = sources.get(f) ?? '';
    const out = new Map<string, string>();
    for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      const target = resolveImport(m[2], f);
      if (!target) continue;
      for (const raw of m[1].split(',')) {
        const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim();
        if (name && (rendersTag(src, name) || passedAsValue(src, name))) out.set(name, target);
      }
    }
    return out;
  }

  function railBelow(f: string, stack: string[] = []): string[] | null {
    if (stack.includes(f) || stack.length > 6) return null;
    if (isRail(sources.get(f) ?? '')) return [f];
    for (const target of rendered(f).values()) {
      const deeper = railBelow(target, [...stack, f]);
      if (deeper) return [f, ...deeper];
    }
    return null;
  }

  /** Shrink-only. An entry claims the outer nav is a horizontal strip and the rails sit in
   *  mutually exclusive `TabsContent` panes — verified by opening the page. */
  const NOT_TWO_SIDEBARS = new Set([
    'src/modules/crm/pages/CompanyDetailPage.tsx -> <PartyWorkTab>',
    'src/modules/crm/pages/CompanyDetailPage.tsx -> <CompanyMarketTab>',
    'src/modules/crm/pages/ContactDetailPage.tsx -> <PartyWorkTab>',
  ]);

  it('recognises a hand-built rail, not only the shared components', () => {
    expect(HAND_ROLLED_RAIL.test('<nav className="flex gap-1 md:w-56 md:flex-col" aria-label="Key sections">')).toBe(true);
    expect(HAND_ROLLED_RAIL.test('<nav className="flex gap-1 overflow-x-auto" aria-label="Breadcrumb">')).toBe(false);
  });

  it('follows a component passed as a value, not only one written as a tag', () => {
    expect(passedAsValue('const SECTIONS = { keys: KeysTab, team: TeamTab };', 'KeysTab')).toBe(true);
    expect(passedAsValue('const Section = SECTIONS[id] ?? KeysTab\n', 'KeysTab')).toBe(true);
    expect(passedAsValue('import { KeysTab } from "./x";', 'KeysTab')).toBe(false);
  });

  it('finds the rails to check', () => {
    const rails = [...sources].filter(([, s]) => isRail(s));
    expect(rails.length, 'no rails found — this check is scanning nothing').toBeGreaterThan(5);
  });

  it('no rail renders a component that is, or contains, another rail', () => {
    const offenders: string[] = [];
    for (const [outer, src] of sources) {
      if (!isRail(src)) continue;
      for (const [name, target] of rendered(outer)) {
        if (target === outer || rel(target) === 'src/components/core/hub/HubSectionTabs.tsx') continue;
        if (NOT_TWO_SIDEBARS.has(`${rel(outer)} -> <${name}>`)) continue;
        const chain = railBelow(target, [outer]);
        if (chain) offenders.push(`${rel(outer)} -> <${name}> -> ${chain.map(rel).join(' -> ')}`);
      }
    }
    expect(
      offenders,
      'Section tabs are rendered inside other section tabs: two rows that both say where you are, and '
      + 'the page header only describes the outer one. Either give the inner surface its own page '
      + '(a record drill-down: `/websites/:id`) or switch it to `HubTabNav`, the horizontal '
      + 'underline strip, or a joined switch.\n' + offenders.join('\n'),
    ).toEqual([]);
  });

  it('no page routed inside the admin HQ shell brings a rail of its own', () => {
    const app = join(SRC, 'App.tsx');
    const appSrc = sources.get(app) ?? '';
    const lazyFiles = new Map<string, string>();
    for (const m of appSrc.matchAll(/const\s+(\w+)\s*=\s*lazy\(\(\)\s*=>\s*import\('([^']+)'\)/g)) {
      const f = resolveImport(m[2], app);
      if (f) lazyFiles.set(m[1], f);
    }
    const starts = [...appSrc.matchAll(/\bpath="([^"]+)"/g)];
    const checked: string[] = [];
    const offenders: string[] = [];
    starts.forEach((m, i) => {
      const segment = appSrc.slice(m.index!, starts[i + 1]?.index ?? appSrc.length);
      if (!rendersTag(segment, 'AdminLayout')) return;
      for (const [name, file] of lazyFiles) {
        if (!rendersTag(segment, name)) continue;
        checked.push(m[1]);
        const chain = railBelow(file);
        if (chain) offenders.push(`${m[1]} -> ${chain.map(rel).join(' -> ')}`);
      }
    });
    expect(checked.length, 'no AdminLayout routes found — this check is scanning nothing').toBeGreaterThan(10);
    expect(
      offenders,
      'An admin page renders section tabs inside the HQ shell, which already has one. Use top tabs '
      + '(`HqTabbedPage` / `HubTabNav`) for the page\'s own sections.\n' + offenders.join('\n'),
    ).toEqual([]);
  });
});

describe('a phone page starts high', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  it('shows opening figures as one row to swipe, not stacked blocks', () => {
    const src = read('src/components/core/hub/HubFigures.tsx');
    const header = src.slice(src.indexOf('export const HubHeaderFigures'), src.indexOf('export const HubFiguresInHeader'));
    expect(header).toContain('overflow-x-auto');
    expect(header).not.toMatch(/grid-cols-/);
    expect(src.slice(src.indexOf('export const HubLead'))).toContain('<HubOpeningFigures');
  });

  it('opens a brand, board, profile or CRM record with the shared phone opening', () => {
    for (const f of [
      'src/pages/BrandKnowledgePage.tsx', 'src/pages/PublicProfilePage.tsx', 'src/components/core/Profile/ProfileHero.tsx',
      'src/components/business/moodboard/MoodBoardDetailPage.tsx', 'src/modules/crm/components/CrmRecordPage.tsx',
    ]) expect(read(f), f).toContain('<HubPhoneOpening');
  });

  it('opens every other page with its icon tile beside the name, from the shared header', () => {
    expect(read('src/components/shared/PageHeader.tsx')).toContain('<HubOpeningIcon');
    for (const f of ['src/pages/PublicKnowledgeBasePage.tsx', 'src/pages/BrandsIndexPage.tsx', 'src/pages/PublicStorefrontPage.tsx', 'src/pages/PublicListingPage.tsx', 'src/pages/PublicMoodBoardPage.tsx'])
      expect(read(f), f).toContain('<HubPhoneOpening');
  });

  it('gives shared small controls a 44px touch area', () => {
    for (const f of ['button', 'switch', 'checkbox']) expect(read(`src/components/core/ui/${f}.tsx`), f).toContain('tap-area');
    expect(read('src/index.css')).toMatch(/:where\(\.tap-area\)::after \{[^}]*44px/);
  });
});
