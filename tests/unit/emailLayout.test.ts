import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  wrapInLayout,
  renderLayout,
  isFullDocument,
  htmlToPlainText,
  fillPlain,
  layoutHasContentSlot,
  DEFAULT_LAYOUT_HTML,
  LAYOUT_PREVIEW_SAMPLE,
  LayoutHasNoContentSlot,
} from '../../supabase/functions/_shared/email-layout.ts';
import { OPERATOR_PALETTE, contrastRatio, emailButton, paletteFor } from '../../supabase/functions/_shared/email-parts.ts';
import { renderTemplateWithVariables } from '../../supabase/functions/_shared/email-template-vars.ts';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

const BRAND = {
  brandName: 'Materials Hub',
  brandUrl: 'https://app.materialshub.gr',
  logoUrl: '',
  logoDarkUrl: '',
  senderName: 'Materials Hub',
  senderEmail: 'find@mail.materialshub.gr',
  footerNote: '',
  businessLines: ['MATERIALS BANK ΕΕ', 'ΔΗΜΗΤΡΙΟΥ ΧΑΡΙΣΗ 14, 54352 ΘΕΣΣΑΛΟΝΙΚΗ, Greece'],
  legalLinks: [{ label: 'Privacy Policy', url: 'https://app.materialshub.gr/privacy' }],
};

const wrap = (content: string, over: Partial<Parameters<typeof wrapInLayout>[1]> = {}) =>
  wrapInLayout(content, { kind: 'operator', brand: BRAND, ...over });

describe('email layout — the shell', () => {
  it('is a complete, single document once wrapped', () => {
    const { html, source } = wrap('<p>Hello</p>');
    expect(source).toBe('default');
    expect(html.match(/<!doctype/gi)?.length).toBe(1);
    expect(html.match(/<html\b/gi)?.length).toBe(1);
    expect(html).toContain('<p>Hello</p>');
  });

  it('injects the body raw and every other slot escaped', () => {
    const { html } = wrap('<p>Keep <strong>my</strong> markup</p>', {
      brand: { ...BRAND, brandName: 'Tiles & <Stone>' },
    });
    expect(html).toContain('<strong>my</strong>');
    expect(html).toContain('Tiles &amp; &lt;Stone&gt;');
    expect(html).not.toContain('Tiles & <Stone>');
  });

  it('does not re-substitute a token that appears in the body', () => {
    const { html } = wrap('<p>Hi {{firstName}} — {{content}} is literal here.</p>');
    expect(html).toContain('Hi {{firstName}}');
    expect(html).toContain('{{content}} is literal here.');
  });

  it('refuses a layout with no {{content}} slot rather than sending an empty body', () => {
    expect(() => wrap('<p>Body</p>', { layoutHtml: '<html><body>branding only</body></html>' }))
      .toThrow(LayoutHasNoContentSlot);
    expect(layoutHasContentSlot(DEFAULT_LAYOUT_HTML)).toBe(true);
  });

  it('never double-wraps a body that is already a document, and says so', () => {
    const doc = '<!DOCTYPE html><html><body><p>Already complete</p></body></html>';
    const { html, source } = wrap(doc);
    expect(source).toBe('skipped_full_document');
    expect(html).toBe(doc);
    expect(isFullDocument('<p>fragment</p>')).toBe(false);
    expect(isFullDocument('  <html lang="en">')).toBe(true);
  });

  it('reports an empty body as wrapped by nothing', () => {
    expect(wrap('').source).toBe('none');
    expect(wrap('   ').source).toBe('none');
  });
});

describe('email layout — whose brand', () => {
  it('a tenant sending from its own domain never inherits the operator shell', () => {
    const operatorShell = '<html><body>OPERATOR CHROME {{content}}</body></html>';
    const tenant = wrapInLayout('<p>Invoice attached</p>', {
      kind: 'workspace',
      brand: { ...BRAND, brandName: 'Keros Hellas' },
      layoutHtml: null,
    });
    expect(tenant.source).toBe('default');
    expect(tenant.html).not.toContain('OPERATOR CHROME');
    expect(tenant.html).toContain('Keros Hellas');

    const own = wrapInLayout('<p>Invoice attached</p>', {
      kind: 'workspace',
      brand: BRAND,
      layoutHtml: operatorShell,
    });
    expect(own.source).toBe('workspace_custom');
  });

  it('only an operator send carries the platform colophon', () => {
    const op = wrap('<p>x</p>').html;
    const ws = wrapInLayout('<p>x</p>', { kind: 'workspace', brand: BRAND }).html;
    expect(op).toContain('class="mk-colophon"');
    expect(ws).not.toContain('class="mk-colophon"');
  });

  it('marks a custom operator layout as custom', () => {
    expect(wrap('<p>x</p>', { layoutHtml: '<html><body>{{content}}</body></html>' }).source)
      .toBe('operator_custom');
  });
});

describe('email layout — compliance slots', () => {
  it('shows an opt-out only when one was minted', () => {
    expect(wrap('<p>x</p>').html).not.toContain('Unsubscribe');
    const marketing = wrap('<p>x</p>', { unsubscribeUrl: 'https://app.materialshub.gr/u/tok' }).html;
    expect(marketing).toContain('Unsubscribe');
    expect(marketing).toContain('https://app.materialshub.gr/u/tok');
  });

  it('puts the preheader inside <body>, before the visible content', () => {
    const { html } = wrap('<p>Visible</p>', { preheader: 'The inbox preview line' });
    const bodyAt = html.indexOf('<body');
    const preAt = html.indexOf('The inbox preview line');
    const contentAt = html.indexOf('<p>Visible</p>');
    expect(preAt).toBeGreaterThan(bodyAt);
    expect(preAt).toBeLessThan(contentAt);
  });

  it('escapes a preheader so it cannot inject markup', () => {
    const { html } = wrap('<p>x</p>', { preheader: '</div><script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('gives a full-document body its preheader too, inside <body>', () => {
    const doc = '<!doctype html><html><head><title>t</title></head><body style="x"><p>Hi</p></body></html>';
    const { html, source } = wrap(doc, { preheader: 'Preview me' });
    expect(source).toBe('skipped_full_document');
    const bodyAt = html.indexOf('<body');
    expect(html.indexOf('Preview me')).toBeGreaterThan(bodyAt);
    expect(html.indexOf('Preview me')).toBeLessThan(html.indexOf('<p>Hi</p>'));
    expect(html.match(/<!doctype/gi)?.length).toBe(1);
  });

  it('escapes the preheader exactly once', () => {
    const filled = fillPlain('From {{companyName}}', { companyName: 'Tiles & Stone' });
    expect(filled).toBe('From Tiles & Stone');
    const { html } = wrap('<p>x</p>', { preheader: filled });
    expect(html).toContain('From Tiles &amp; Stone<');
    expect(html).not.toContain('&amp;amp;');
  });

  it('leaves an unresolved token in fillPlain rather than blanking it', () => {
    expect(fillPlain('Hi {{nope}}', {})).toBe('Hi {{nope}}');
  });

  it('drops a slot nothing supplied rather than leaving the token in the mail', () => {
    expect(renderLayout('a{{content}}b{{nope}}c', { content: 'X' })).toBe('aXbc');
  });
});

describe('email layout — the plain-text alternative', () => {
  it('never leaks the shell CSS into the text part', () => {
    const wrapped = wrap('<p>Hello there</p>').html;
    const text = htmlToPlainText(wrapped);
    expect(text).not.toContain('mk-content');
    expect(text).not.toContain('prefers-color-scheme');
    expect(text).toContain('Hello there');
  });

  it('keeps paragraph and list structure readable', () => {
    const text = htmlToPlainText('<p>One</p><p>Two</p><ul><li>A</li><li>B</li></ul>');
    expect(text).toBe('One\n\nTwo\n\n• A\n\n• B');
  });

  it('decodes entities the body carries, including the ones money is written with', () => {
    const t = htmlToPlainText('<p>Tiles &amp; Stone &euro;4,820.00 &middot; &copy; 2026 &#8212; &#x20AC;5</p>');
    expect(t).toBe('Tiles & Stone €4,820.00 · © 2026 — €5');
  });

  it('keeps a table label apart from its value', () => {
    expect(htmlToPlainText('<table><tr><td>Total</td><td>€5</td></tr></table>')).toBe('Total €5');
  });

  it('decodes &amp; last, so an escaped entity is not decoded twice', () => {
    expect(htmlToPlainText('<p>&amp;lt;b&amp;gt;</p>')).toBe('&lt;b&gt;');
  });
});

describe('email layout — logo, business identity, legal links', () => {
  it('renders the logo and swaps it for the dark one under a dark scheme', () => {
    const { html } = wrap('<p>x</p>', {
      brand: { ...BRAND, logoUrl: 'https://x/l.png', logoDarkUrl: 'https://x/d.png' },
    });
    expect(html).toContain('class="mk-logo-light"');
    expect(html).toContain('class="mk-logo-dark"');
    expect(html).toContain('.mk-logo-dark { display:none !important; }');
    expect(html).toContain('.mk-logo-dark { display:inline-block !important; }');
  });

  it('keeps a single logo visible when there is no dark variant', () => {
    const { html } = wrap('<p>x</p>', { brand: { ...BRAND, logoUrl: 'https://x/l.png' } });
    expect(html).toContain('mk-logo-only');
    expect(html).not.toContain('class="mk-logo-dark"');
  });

  it('falls back to the wordmark when no logo is set', () => {
    const { html } = wrap('<p>x</p>');
    expect(html).toContain('mk-wordmark');
    expect(html).not.toContain('<img');
  });

  it('prints the business identity in the footer, escaped', () => {
    const { html } = wrap('<p>x</p>', {
      brand: { ...BRAND, businessLines: ['Tiles & Stone <EE>', 'Athens'] },
    });
    expect(html).toContain('Tiles &amp; Stone &lt;EE&gt;');
    expect(html).toContain('Athens');
  });

  it('omits the business block entirely when nothing is on file', () => {
    // The rendered ELEMENT, not the class: mk-legal is also a dark-mode stylesheet rule.
    const { html } = wrap('<p>x</p>', { brand: { ...BRAND, businessLines: [] } });
    expect(html).not.toContain('class="mk-fine mk-legal"');
    expect(wrap('<p>x</p>').html).toContain('class="mk-fine mk-legal"');
  });

  it('renders legal links only when given, and never invents a route', () => {
    expect(wrap('<p>x</p>').html).toContain('/privacy');
    const none = wrap('<p>x</p>', { brand: { ...BRAND, legalLinks: [] } }).html;
    expect(none).not.toContain('Privacy Policy');
  });

  it('gives a tenant its own identity and none of ours', () => {
    const { html } = wrapInLayout('<p>x</p>', {
      kind: 'workspace',
      brand: { ...BRAND, brandName: 'Keros Hellas', businessLines: ['Keros Hellas ΕΠΕ'], legalLinks: [] },
    });
    expect(html).toContain('Keros Hellas');
    expect(html).not.toContain('MATERIALS BANK');
    expect(html).not.toContain('Privacy Policy');
  });
});

describe('email templates — optional blocks and pre-built HTML', () => {
  it('keeps a {{#if}} block only when the value is there, instead of printing the tag', () => {
    const t = '<p>A</p>{{#if note}}<blockquote>{{note}}</blockquote>{{/if}}{{#extra}}<p>{{extra}}</p>{{/extra}}';
    expect(renderTemplateWithVariables(t, { note: 'hi', extra: '' }))
      .toBe('<p>A</p><blockquote>hi</blockquote>');
    expect(renderTemplateWithVariables(t, {})).toBe('<p>A</p>');
  });

  it('interpolates {{{raw}}} unescaped only for a platform template', () => {
    const t = '<div>{{{block}}}</div>';
    const table = '<table><tr><td>4,820</td></tr></table>';
    expect(renderTemplateWithVariables(t, { block: table }, { allowRaw: true })).toContain('<td>4,820</td>');
    const tenant = renderTemplateWithVariables(t, { block: table });
    expect(tenant).not.toContain('<td>');
    expect(tenant).toContain('&lt;table&gt;');
  });

  it('leaves no stray braces behind a raw slot', () => {
    expect(renderTemplateWithVariables('a{{{b}}}c', { b: '<i>x</i>' }, { allowRaw: true })).toBe('a<i>x</i>c');
    expect(renderTemplateWithVariables('a{{{b}}}c', {}, { allowRaw: true })).toBe('ac');
  });
});

describe('email layout — one source, applied at the send chokepoint', () => {
  const layoutSrc = read('supabase/functions/_shared/email-layout.ts');
  const apiSrc = read('supabase/functions/email-api/index.ts');
  const senderSrc = read('supabase/functions/_shared/email-sender.ts');

  it('is declared exactly once in the repo', () => {
    const copies = ['src', 'supabase/functions', 'cloudflare/app-worker/src']
      .flatMap(dir => grepFiles(dir))
      .filter(f => !f.endsWith('email-layout.ts') && !f.includes('tests'))
      .filter(f => read(f).includes('mk-content'));
    expect(copies).toEqual([]);
  });

  it('wraps inside email-api, not at the 22 call sites', () => {
    expect(apiSrc).toContain('wrapInLayout(');
    expect(apiSrc.match(/wrapInLayout\(/g)?.length).toBe(2); // the send + the operator preview
  });

  it('wraps every send, not only the template path', () => {
    // Anchor past the templateSlug block — `indexOf` alone passes with the wrap inside it.
    const wrapAt = apiSrc.indexOf('wrapInLayout(');
    const afterTemplateBlock = apiSrc.indexOf("'Either html or text body must be provided'");
    expect(afterTemplateBlock).toBeGreaterThan(-1);
    expect(wrapAt).toBeGreaterThan(afterTemplateBlock);
  });

  it('derives the text alternative BEFORE the shell goes on', () => {
    // Pin the whole line: `htmlToPlainText(htmlBody)` also appears in the react_code branch.
    const textAt = apiSrc.indexOf('if (!textBody && htmlBody) textBody = htmlToPlainText(htmlBody);');
    const wrapAt = apiSrc.indexOf('wrapInLayout(');
    expect(textAt).toBeGreaterThan(-1);
    expect(textAt).toBeLessThan(wrapAt);
  });

  it('records which shell dressed each send', () => {
    expect(apiSrc).toContain('layout_source: layoutSource');
  });

  it('resolves the layout with the sender identity, so it cannot be fetched per call site', () => {
    expect(senderSrc).toContain('layoutHtml');
    expect(senderSrc).toContain('brand');
    // The tenant branch must not read the operator's email_settings layout.
    const unconfigured = senderSrc.indexOf("source: 'unconfigured'");
    expect(unconfigured).toBeGreaterThan(-1);
  });
});

describe('email layout — colours', () => {
  const css = read('src/index.css');
  const token = (name: string) => {
    const light = css.slice(css.indexOf('--accent-text: 26 30% 29%'));
    const [h, s, l] = light.match(new RegExp(`--${name}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%`))!.slice(1).map(Number);
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      const v = l / 100 - (s / 100) * Math.min(l / 100, 1 - l / 100) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(v * 255).toString(16).padStart(2, '0');
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
  };

  it('the operator palette is the app light theme', () => {
    expect(OPERATOR_PALETTE).toMatchObject({
      ground: token('background'), ink: token('foreground'), muted: token('muted-foreground'), line: token('hairline'),
      sunken: token('surface-sunken'), button: token('primary'), buttonInk: token('primary-foreground'), link: token('accent-text'),
    });
  });

  it('a tenant gets its own colour, never ours, and its button text stays readable', () => {
    for (const brandColor of ['#1F6F5C', '#ffe600', '#777777', '']) {
      const p = paletteFor('workspace', brandColor);
      expect(contrastRatio(p.button, p.buttonInk)).toBeGreaterThanOrEqual(4);
      expect(contrastRatio(p.link, '#ffffff')).toBeGreaterThanOrEqual(4.4);
      expect(Object.values(p)).not.toContain(OPERATOR_PALETTE.button);
    }
    expect(paletteFor('workspace', 'red;}body{display:none').button).toBe(paletteFor('workspace').button);
  });

  it('styles a part inline, so a custom layout and Outlook still show a button', () => {
    const { html } = wrap(emailButton('View & Pay', 'https://x/?a=1&b=2'), { layoutHtml: '<html><body>{{content}}</body></html>' });
    expect(html).toContain('View &amp; Pay</a>');
    expect(html).toMatch(/class="mk-btn"[^>]*style="[^"]*background:#cbb490/);
    expect(wrap('<a class="mk-btn" style="background:red">x</a>').html).toContain('style="background:red">x</a>');
  });

  it('no function that sends mail writes its own colours or shapes', () => {
    const offenders = grepFiles('supabase/functions')
      .filter((f) => /action: 'send'|_shared\/email-parts/.test(read(f)) && /style=\\?["'][^"']*(?:#[0-9a-f]{3,6}|border-radius|font-family)/i.test(read(f)));
    expect(offenders, 'use the parts in _shared/email-parts.ts').toEqual([]);
  });
});

describe('email layout — the specimen', () => {
  it('exercises every element the shell styles', () => {
    for (const tag of ['<h1>', '<h2>', '<p>', '<ul>', '<li>', '<table', '<th>', '<td>', '<blockquote>', '<hr>', '<code>', 'mk-btn']) {
      expect(LAYOUT_PREVIEW_SAMPLE).toContain(tag);
    }
  });

  it('is a fragment, so the preview goes through the same wrap a real send does', () => {
    expect(isFullDocument(LAYOUT_PREVIEW_SAMPLE)).toBe(false);
  });
});

function grepFiles(dir: string): string[] {
  const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs');
  const out: string[] = [];
  const walk = (d: string) => {
    let entries: string[];
    try { entries = readdirSync(resolve(ROOT, d)); } catch { return; }
    for (const e of entries) {
      if (e === 'node_modules' || e === '.git' || e === 'dist') continue;
      const rel = `${d}/${e}`;
      const st = statSync(resolve(ROOT, rel));
      if (st.isDirectory()) walk(rel);
      else if (/\.(ts|tsx|js|jsx)$/.test(e)) out.push(rel);
    }
  };
  walk(dir);
  return out;
}
