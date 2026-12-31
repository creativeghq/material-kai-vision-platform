import { escapeHtml } from './html.ts';

export interface EmailPalette {
  ground: string; ink: string; muted: string; line: string; sunken: string;
  button: string; buttonInk: string; link: string; linkDark: string;
}

/** The light theme in src/index.css, held equal by emailLayout.test.ts. */
export const OPERATOR_PALETTE: EmailPalette = {
  ground: '#fcfaf3', ink: '#25170e', muted: '#6a5a4e', line: '#ddd5ca', sunken: '#f8f3ed',
  button: '#cbb490', buttonInk: '#180e06', link: '#604734', linkDark: '#d3be9c',
};

const NEUTRAL_INK = '#1f1f1e';

export function isBrandColor(value: string | null | undefined): value is string {
  return /^#[0-9a-f]{6}$/i.test(value ?? '');
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A workspace gets neutral greys plus its own colour, so its mail never looks like ours. */
export function paletteFor(kind: 'operator' | 'workspace', brandColor?: string | null): EmailPalette {
  if (kind === 'operator') return OPERATOR_PALETTE;
  const own = isBrandColor(brandColor) ? brandColor : NEUTRAL_INK;
  return {
    ground: '#f6f6f5', ink: NEUTRAL_INK, muted: '#656562', line: '#e2e2df', sunken: '#fafaf9',
    button: own,
    buttonInk: contrastRatio(own, '#ffffff') >= contrastRatio(own, NEUTRAL_INK) ? '#ffffff' : NEUTRAL_INK,
    link: contrastRatio(own, '#ffffff') >= 4.5 ? own : NEUTRAL_INK,
    linkDark: '#efeeeb',
  };
}

export function emailButton(label: string, url: string): string {
  return `<p><a class="mk-btn" href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`;
}

/** `html` is already escaped by the caller, here and in the two below. */
export function emailNote(html: string): string {
  return `<p class="mk-muted">${html}</p>`;
}

export function emailPanel(html: string): string {
  return `<div class="mk-panel">${html}</div>`;
}

export function emailFacts(rows: Array<[label: string, html: string] | null | false>): string {
  const body = rows.filter((r): r is [string, string] => !!r)
    .map(([label, html]) => `<tr><td class="mk-muted">${escapeHtml(label)}</td><td>${html}</td></tr>`).join('');
  return body ? `<table role="presentation" class="mk-facts">${body}</table>` : '';
}

/** Styles the parts inline too: Outlook, and an uploaded layout without our stylesheet, need it. */
export function dressParts(content: string, c: EmailPalette): string {
  const styles: Record<string, string> = {
    'mk-btn': `display:inline-block;background:${c.button};color:${c.buttonInk};font-weight:600;line-height:1;text-decoration:none;padding:12px 18px;border-radius:9px;`,
    'mk-muted': `color:${c.muted};font-size:13px;`,
    'mk-panel': `margin:16px 0;padding:14px 16px;background:${c.sunken};border:1px solid ${c.line};border-radius:9px;`,
    'mk-num': 'text-align:right;font-variant-numeric:tabular-nums;',
    'mk-code': 'font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;letter-spacing:1px;',
  };
  return content.replace(/<[a-z][a-z0-9]*\b[^>]*\bclass="([^"]*)"[^>]*>/gi, (tag, names: string) => {
    const style = names.split(/\s+/).map((n) => styles[n] ?? '').join('');
    return !style || /\sstyle=/i.test(tag) ? tag : tag.replace(/\/?>$/, (end) => ` style="${style}"${end}`);
  });
}
