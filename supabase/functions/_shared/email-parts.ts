import { escapeHtml } from './html.ts';

export interface EmailPalette {
  ground: string; ink: string; muted: string; line: string; sunken: string;
  button: string; buttonInk: string; link: string; linkDark: string;
  tint: string; tintDark: string;
}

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

function mix(color: string, over: string, share: number): string {
  return `#${[1, 3, 5].map((i) => Math.round(
    parseInt(color.slice(i, i + 2), 16) * share + parseInt(over.slice(i, i + 2), 16) * (1 - share),
  ).toString(16).padStart(2, '0')).join('')}`;
}

function tints(button: string): Pick<EmailPalette, 'tint' | 'tintDark'> {
  return { tint: mix(button, '#ffffff', contrastRatio(button, '#ffffff') >= 3 ? 0.1 : 0.3), tintDark: mix(button, '#1f1f1e', 0.16) };
}

/** The light theme in src/index.css, held equal by emailLayout.test.ts. */
export const OPERATOR_PALETTE: EmailPalette = {
  ground: '#fcfaf3', ink: '#25170e', muted: '#6a5a4e', line: '#ddd5ca', sunken: '#f8f3ed',
  button: '#cbb490', buttonInk: '#180e06', link: '#604734', linkDark: '#d3be9c', ...tints('#cbb490'),
};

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
    ...tints(own),
  };
}

export function emailButton(label: string, url: string, wide = false): string {
  return `<p><a class="mk-btn${wide ? ' mk-wide' : ''}" href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`;
}

/** Every icon has a light and a dark PNG in public/email-icons: no mail client draws SVG. */
export type EmailIcon =
  | 'receipt-text' | 'circle-check-big' | 'file-text' | 'package' | 'truck' | 'shopping-bag' | 'undo-2' | 'bell-ring'
  | 'wallet' | 'key-round' | 'mail-check' | 'user-plus' | 'calendar-clock' | 'image-plus' | 'house' | 'pen-line'
  | 'party-popper' | 'chart-line' | 'sparkles' | 'book-open' | 'wrench' | 'briefcase' | 'shield-check' | 'tag'
  | 'boxes' | 'message-circle' | 'clipboard-list' | 'megaphone';

export function emailHero(icon: EmailIcon, title: string, text: string): string {
  return `<div class="mk-hero"><img class="mk-icon" src="mk:${icon}" width="28" height="28" alt="">`
    + `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></div>`;
}

export function emailCards(cards: Array<{ label: string; value: string; lines?: string[] } | null | false>): string {
  const cells = cards.filter((c) => !!c)
    .map((c) => `<td class="mk-cell"><span class="mk-muted">${escapeHtml(c.label)}</span><br><strong>${escapeHtml(c.value)}</strong>`
      + `${(c.lines ?? []).filter(Boolean).map((l) => `<br><span class="mk-muted">${escapeHtml(l)}</span>`).join('')}</td>`);
  return cells.length ? `<table role="presentation" class="mk-cards"><tr>${cells.join('')}</tr></table>` : '';
}

export function emailSteps(labels: string[], done: number): string {
  return `<table role="presentation" class="mk-steps"><tr>${labels.map((label, i) =>
    `<td><span class="mk-dot${i <= done ? ' mk-on' : ''}">${i < done ? '&#10003;' : i + 1}</span><br>`
    + `<span class="mk-muted">${escapeHtml(label)}</span></td>`).join('')}</tr></table>`;
}

/** "What happens next". Each line is already escaped HTML. */
export function emailNext(title: string, lines: string[]): string {
  return `<h3>${escapeHtml(title)}</h3><ol>${lines.map((l) => `<li>${l}</li>`).join('')}</ol>`;
}

/** A link that opens a reply with the subject written. The address is the sender's, filled in by dressParts. */
export function replyLink(label: string, subject: string): string {
  return `<a href="mk:reply?subject=${encodeURIComponent(subject)}">${escapeHtml(label)}</a>`;
}

export function emailThanks(text: string, sender: string): string {
  return `<div class="mk-tear"></div><p>${escapeHtml(text)}</p><p>Warm regards,<br><strong>${escapeHtml(sender)}</strong></p>`;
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

const APP = 'https://app.materialshub.gr';

/** Styles the parts inline too: Outlook, and an uploaded layout without our stylesheet, need it. */
export function dressParts(content: string, c: EmailPalette, replyTo = ''): string {
  const styles: Record<string, string> = {
    'mk-btn': `display:inline-block;background:${c.button};color:${c.buttonInk};font-weight:600;line-height:1;text-decoration:none;padding:12px 18px;border-radius:9px;`,
    'mk-wide': 'display:block;text-align:center;padding:16px 18px;',
    'mk-muted': `color:${c.muted};font-size:13px;`,
    'mk-panel': `margin:16px 0;padding:14px 16px;background:${c.sunken};border:1px solid ${c.line};border-radius:9px;`,
    'mk-num': 'text-align:right;font-variant-numeric:tabular-nums;',
    'mk-code': 'font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;letter-spacing:1px;',
    'mk-hero': `margin:0 0 24px;padding:34px 24px 28px;background:${c.tint};border-radius:12px;text-align:center;`,
    'mk-icon': `display:inline-block;width:28px;height:28px;padding:15px;background:${c.button};border-radius:50%;`,
    'mk-cards': 'width:100%;margin:20px 0;border-collapse:separate;border-spacing:0;',
    'mk-cell': `width:49%;padding:14px 16px;border:1px solid ${c.line};border-radius:9px;vertical-align:top;`,
    'mk-gap': 'width:2%;padding:0;border:0;font-size:0;line-height:0;',
    'mk-steps': 'width:100%;margin:22px 0;table-layout:fixed;text-align:center;',
    'mk-dot': `display:inline-block;width:26px;height:26px;line-height:26px;border-radius:50%;background:${c.sunken};color:${c.muted};font-size:12px;font-weight:600;text-align:center;`,
    'mk-on': `background:${c.button};color:${c.buttonInk};`,
    'mk-tear': `margin:26px 0 22px;border-top:2px dashed ${c.line};font-size:0;line-height:0;`,
  };
  const ink = c.buttonInk === '#ffffff' ? 'light' : 'dark';
  return content
    // A button whose link was never filled in leads nowhere: leave it out.
    .replace(/<p>\s*<a\b[^>]*class="mk-btn[^"]*"[^>]*href="(?:|[^"]*\{\{[^"]*)"[^>]*>[\s\S]*?<\/a>\s*<\/p>/gi, '')
    .replace(/<(p|blockquote)>\s*<\/\1>/gi, '')
    .replace(/<\/td>\s*<td class="mk-cell"/g, '</td><td class="mk-gap"></td><td class="mk-cell"')
    .replace(/src="mk:([a-z0-9-]+)"/g, (_m, name: string) => `src="${APP}/email-icons/${name}-${ink}.png"`)
    // An in-app link travels as a path, which goes nowhere in a mailbox.
    .replace(/href="\/(?!\/)/g, `href="${APP}/`)
    .replace(/href="mk:reply/g, `href="mailto:${escapeHtml(replyTo)}`)
    .replace(/<[a-z][a-z0-9]*\b[^>]*\bclass="([^"]*)"[^>]*>/gi, (tag, names: string) => {
      const style = names.split(/\s+/).map((n) => styles[n] ?? '').join('');
      return !style || /\sstyle=/i.test(tag) ? tag : tag.replace(/\/?>$/, (end) => ` style="${style}"${end}`);
    });
}
