/** The one shell every outbound email is delivered in, filled per sender identity. */

import { escapeHtml } from './html.ts';
import { dressParts, paletteFor, type EmailPalette } from './email-parts.ts';

export type LayoutSource =
  | 'operator_custom'
  | 'workspace_custom'
  | 'default'
  | 'skipped_full_document'
  | 'none';

export interface LayoutBrand {
  brandName: string;
  brandUrl: string;
  logoUrl: string;
  logoDarkUrl: string;
  senderName: string;
  senderEmail: string;
  footerNote: string;
  /** A workspace's own button and link colour, `#rrggbb`. Ignored for the operator. */
  brandColor?: string;
  /** DERIVED from this sender's own finance_settings — so a tenant's mail carries theirs. */
  businessLines: string[];
  legalLinks: Array<{ label: string; url: string }>;
}

export interface WrapOptions {
  layoutHtml?: string | null;
  /** A tenant never inherits the operator's shell — it would put our name on their mail. */
  kind: 'operator' | 'workspace';
  brand: LayoutBrand;
  preheader?: string;
  /** Marketing only. Absent = no opt-out block, correct for transactional mail. */
  unsubscribeUrl?: string;
}

export interface WrapResult {
  html: string;
  source: LayoutSource;
}

export class LayoutHasNoContentSlot extends Error {
  constructor() {
    super('The email layout has no {{content}} slot, so the message body would be dropped. Refusing to send.');
    this.name = 'LayoutHasNoContentSlot';
  }
}

const CONTENT_SLOT = '{{content}}';

const RAW_SLOTS = new Set([
  'content', 'brand_logo', 'unsubscribe_block', 'colophon', 'business_block', 'legal_links',
]);

export function isFullDocument(html: string): boolean {
  return /<\s*(?:!doctype\s+html|html)\b/i.test(html);
}

export function layoutHasContentSlot(layout: string): boolean {
  return layout.includes(CONTENT_SLOT);
}

/** One pass: replacement text is never rescanned, so a literal {{token}} in the body survives. */
export function renderLayout(layout: string, slots: Record<string, string>): string {
  return layout.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const value = slots[key];
    if (value === undefined) return '';
    return RAW_SLOTS.has(key) ? value : escapeHtml(value);
  });
}

function brandLogoSlot(brand: LayoutBrand, c: EmailPalette): string {
  const label = escapeHtml(brand.brandName);
  // Gmail's app darkens background-color and ignores the dark-scheme CSS, but leaves a gradient white.
  const plate = 'padding:6px 10px 6px 0;border-radius:4px;background-image:linear-gradient(#ffffff,#ffffff);';
  const img = (src: string, cls: string) =>
    `<img src="${escapeHtml(src)}" alt="${label}" height="30"`
    + ` class="${cls}" style="height:30px;width:auto;border:0;display:inline-block;${cls === 'mk-logo-dark' ? '' : plate}">`;

  let inner: string;
  if (!brand.logoUrl) {
    inner = `<span class="mk-wordmark" style="font-size:17px;font-weight:600;letter-spacing:-0.01em;color:${c.ink};">${label}</span>`;
  } else if (brand.logoDarkUrl) {
    // One hidden per scheme: no email client can recolour a PNG.
    inner = img(brand.logoUrl, 'mk-logo-light') + img(brand.logoDarkUrl, 'mk-logo-dark');
  } else {
    inner = img(brand.logoUrl, 'mk-logo-light mk-logo-only');
  }
  return brand.brandUrl
    ? `<a href="${escapeHtml(brand.brandUrl)}" style="text-decoration:none;color:${c.ink};">${inner}</a>`
    : inner;
}

function businessSlot(brand: LayoutBrand, c: EmailPalette): string {
  const lines = brand.businessLines.map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return '';
  const head = `<p class="mk-fine mk-legal" style="margin:0 0 4px;font-size:12px;line-height:1.5;color:${c.ink};font-weight:600;">${escapeHtml(lines[0])}</p>`;
  const rest = lines.slice(1)
    .map(l => `<p class="mk-fine" style="margin:0 0 2px;font-size:12px;line-height:1.5;color:${c.muted};">${escapeHtml(l)}</p>`)
    .join('');
  return head + rest;
}

function legalLinksSlot(brand: LayoutBrand, c: EmailPalette): string {
  if (brand.legalLinks.length === 0) return '';
  const items = brand.legalLinks
    .map(l => `<a href="${escapeHtml(l.url)}" style="color:${c.muted};text-decoration:underline;">${escapeHtml(l.label)}</a>`)
    .join(`<span style="color:${c.line};"> &nbsp;|&nbsp; </span>`);
  return `<p class="mk-fine" style="margin:12px 0 0;font-size:12px;line-height:1.5;color:${c.muted};">${items}</p>`;
}

function unsubscribeSlot(url: string | undefined, c: EmailPalette): string {
  if (!url) return '';
  return `<p class="mk-fine" style="margin:10px 0 0;font-size:12px;line-height:1.5;color:${c.muted};">`
    + `<a href="${escapeHtml(url)}" style="color:${c.muted};text-decoration:underline;">Unsubscribe</a>`
    + ` from these emails.</p>`;
}

function colophonSlot(kind: WrapOptions['kind'], brand: LayoutBrand, year: string, c: EmailPalette): string {
  if (kind !== 'operator') return '';
  return `<p class="mk-colophon" style="margin:16px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;line-height:1.5;color:${c.muted};text-align:center;">`
    + `&copy; ${escapeHtml(year)} ${escapeHtml(brand.brandName)}</p>`;
}

const PREHEADER_STYLE = 'display:none;max-height:0;overflow:hidden;mso-hide:all;'
  + 'font-size:1px;line-height:1px;color:#fcfaf3;opacity:0;';

function preheaderDiv(text: string): string {
  return `<div style="${PREHEADER_STYLE}">${escapeHtml(text)}</div>`;
}

function injectPreheader(doc: string, preheader: string): string {
  if (!preheader) return doc;
  const bodyOpen = /<body\b[^>]*>/i.exec(doc);
  if (!bodyOpen) return preheaderDiv(preheader) + doc;
  const at = bodyOpen.index + bodyOpen[0].length;
  return doc.slice(0, at) + preheaderDiv(preheader) + doc.slice(at);
}

/** No escaping — the caller escapes once, or the preview reads `Tiles &amp; Stone`. */
export function fillPlain(template: string, variables: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (m, key: string) => {
    const v = variables[key];
    return v === undefined || v === null ? m : String(v);
  });
}

/** A full document keeps its own chrome and SAYS SO through `source`, never silently. */
export function wrapInLayout(content: string, opts: WrapOptions): WrapResult {
  if (!content || !content.trim()) return { html: content, source: 'none' };
  if (isFullDocument(content)) {
    return { html: injectPreheader(content, opts.preheader ?? ''), source: 'skipped_full_document' };
  }

  const override = (opts.layoutHtml ?? '').trim();
  const layout = override || DEFAULT_LAYOUT_HTML;
  if (!layoutHasContentSlot(layout)) throw new LayoutHasNoContentSlot();

  const source: LayoutSource = override
    ? (opts.kind === 'operator' ? 'operator_custom' : 'workspace_custom')
    : 'default';

  const year = String(new Date().getFullYear());
  const palette = paletteFor(opts.kind, opts.brand.brandColor);
  const html = renderLayout(layout, {
    content: dressParts(content, palette, opts.brand.senderEmail),
    color_ground: palette.ground,
    color_ink: palette.ink,
    color_muted: palette.muted,
    color_line: palette.line,
    color_sunken: palette.sunken,
    color_button: palette.button,
    color_button_ink: palette.buttonInk,
    color_link: palette.link,
    color_link_dark: palette.linkDark,
    color_tint: palette.tint,
    color_tint_dark: palette.tintDark,
    preheader: opts.preheader ?? '',
    brand_logo: brandLogoSlot(opts.brand, palette),
    brand_name: opts.brand.brandName,
    brand_url: opts.brand.brandUrl,
    sender_name: opts.brand.senderName,
    sender_email: opts.brand.senderEmail,
    footer_note: opts.brand.footerNote,
    business_block: businessSlot(opts.brand, palette),
    legal_links: legalLinksSlot(opts.brand, palette),
    unsubscribe_block: unsubscribeSlot(opts.unsubscribeUrl, palette),
    colophon: colophonSlot(opts.kind, opts.brand, year, palette),
    current_year: year,
  });

  return { html, source };
}

/** From the UNWRAPPED body — over the wrapped one the <style> block lands in the text part. */
export function htmlToPlainText(html: string): string {
  let text = html
    .replace(/<table\b[^>]*mk-steps[\s\S]*?<\/table>/gi, '')
    .replace(/<(style|script|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/(p|div|tr|h[1-6]|li|blockquote)\s*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '');

  // &amp; LAST, or `&amp;lt;` decodes twice into a real `<`. Numeric forms go generically:
  // a body written as `&euro;4,820` otherwise reaches text readers literally.
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&(?:euro|#8364);/gi, '€')
    .replace(/&(?:middot|#183);/gi, '·')
    .replace(/&(?:copy|#169);/gi, '©')
    .replace(/&(?:mdash|#8212);/gi, '—')
    .replace(/&(?:ndash|#8211);/gi, '–')
    .replace(/&(?:hellip|#8230);/gi, '…')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

  return text
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Exercises every styled element, so a missing rule shows up here, not in a real send. */
export const LAYOUT_PREVIEW_SAMPLE = `<div class="mk-hero"><img class="mk-icon" src="mk:receipt-text" width="28" height="28" alt=""><h1>Your invoice is ready</h1><p>Thank you for choosing Example Company.</p></div>
<p>Hi Maria,</p>
<p>It was a pleasure working with you. Everything about this invoice is below, and you can see it online at any time.</p>
<table role="presentation" class="mk-cards"><tr><td class="mk-cell"><span class="mk-muted">Invoice</span><br><strong>INV-0412</strong><br><span class="mk-muted">Issued 3 Dec 2026</span></td><td class="mk-cell"><span class="mk-muted">To Pay</span><br><strong>&euro;5,960.50</strong><br><span class="mk-muted">Due 15 Jan 2027</span></td></tr></table>
<table>
  <tr><th>Item</th><th>Quantity</th><th class="mk-num">Amount</th></tr>
  <tr><td>Example item one</td><td>12</td><td class="mk-num">&euro;4,820.00</td></tr>
  <tr><td>Example item two</td><td>3</td><td class="mk-num">&euro;1,140.50</td></tr>
  <tr><td><strong>Total</strong></td><td></td><td class="mk-num"><strong>&euro;5,960.50</strong></td></tr>
</table>
<p><a class="mk-btn mk-wide" href="https://app.materialshub.gr">View and Pay Online</a></p>
<table role="presentation" class="mk-steps"><tr><td><span class="mk-dot mk-on">&#10003;</span><br><span class="mk-muted">Confirmed</span></td><td><span class="mk-dot mk-on">2</span><br><span class="mk-muted">In Progress</span></td><td><span class="mk-dot">3</span><br><span class="mk-muted">Completed</span></td></tr></table>
<h2>What happens next</h2>
<ul>
  <li>Pay online, or by bank transfer with the reference <code>INV-0412</code>.</li>
  <li>We send your receipt as soon as the payment arrives.</li>
</ul>
<blockquote>A note from the person who wrote to you sits here, set apart from the body.</blockquote>
<hr>
<p>Any questions? Just reply to this email, or <a href="https://app.materialshub.gr">open your account</a>.</p>`;

/** Descendant selectors under .mk-content dress a fragment; the parts in email-parts.ts are also styled inline. */
export const DEFAULT_LAYOUT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{{brand_name}}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body, table, td, p, a, h1, h2, h3, h4 { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; max-width:100%; }
  a { color:{{color_link}}; }

  .mk-content { font-size:15px; line-height:1.62; color:{{color_ink}}; }
  .mk-content > *:first-child { margin-top:0 !important; }
  .mk-content > *:last-child { margin-bottom:0 !important; }
  .mk-content p { margin:0 0 14px; }
  .mk-content h1 { margin:0 0 12px; font-size:21px; line-height:1.3; font-weight:600; letter-spacing:-0.01em; color:{{color_ink}}; }
  .mk-content h2 { margin:22px 0 10px; font-size:17px; line-height:1.35; font-weight:600; color:{{color_ink}}; }
  .mk-content h3, .mk-content h4 { margin:20px 0 8px; font-size:14px; font-weight:600; color:{{color_ink}}; }
  .mk-content a { color:{{color_link}}; text-decoration:underline; }
  .mk-content strong { font-weight:600; }
  .mk-content ul, .mk-content ol { margin:0 0 14px; padding-left:20px; }
  .mk-content li { margin:0 0 6px; }
  .mk-content hr { border:0; border-top:1px solid {{color_line}}; margin:22px 0; }
  .mk-content blockquote { margin:0 0 14px; padding:2px 0 2px 14px; border-left:2px solid {{color_line}}; color:{{color_muted}}; }
  .mk-content table { width:100%; font-size:14px; margin:0 0 16px; }
  .mk-content th { padding:8px 10px; text-align:left; font-size:11px; font-weight:600; color:{{color_muted}}; background:{{color_sunken}}; border-bottom:1px solid {{color_line}}; }
  .mk-content td { padding:8px 10px; border-bottom:1px solid {{color_line}}; vertical-align:top; font-variant-numeric:tabular-nums; }
  .mk-content code { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:13px; background:{{color_sunken}}; border:1px solid {{color_line}}; border-radius:3px; padding:1px 4px; }
  .mk-content .mk-btn, .mk-content a.mk-btn { display:inline-block; background:{{color_button}}; color:{{color_button_ink}} !important; font-size:15px; font-weight:600; line-height:1; text-decoration:none !important; padding:12px 18px; border-radius:9px; }
  .mk-content .mk-muted { color:{{color_muted}}; font-size:13px; }
  .mk-content .mk-panel { margin:16px 0; padding:14px 16px; background:{{color_sunken}}; border:1px solid {{color_line}}; border-radius:9px; }
  .mk-content table.mk-facts { width:auto; margin:16px 0; }
  .mk-content table.mk-facts td { border:0; padding:4px 20px 4px 0; }
  .mk-content .mk-panel > :last-child { margin-bottom:0; }
  .mk-content .mk-num { text-align:right; }
  .mk-content .mk-hero { margin:0 0 24px; padding:34px 24px 28px; background:{{color_tint}}; border-radius:12px; text-align:center; }
  .mk-content .mk-hero h1 { margin:16px 0 6px; font-size:27px; line-height:1.2; letter-spacing:-0.02em; }
  .mk-content .mk-hero p { margin:0; font-size:16px; line-height:1.5; }
  .mk-content .mk-btn.mk-wide { display:block; text-align:center; padding:16px 18px; }
  .mk-btn:hover { filter:brightness(0.93); }
  .mk-content table.mk-cards { margin:20px 0; border-collapse:separate; border-spacing:0; }
  .mk-content td.mk-cell { width:49%; padding:14px 16px; border:1px solid {{color_line}}; border-radius:9px; }
  .mk-content td.mk-gap { width:2%; padding:0; border:0; }
  .mk-content td.mk-cell:only-child { width:100%; }
  .mk-content table.mk-steps { margin:22px 0; table-layout:fixed; text-align:center; }
  .mk-content table.mk-steps td { border:0; padding:0 4px; }
  .mk-content ol { margin:0 0 14px; padding-left:20px; }
  .mk-content .mk-code { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-weight:700; letter-spacing:1px; }
  .mk-logo-dark { display:none !important; }

  @media only screen and (max-width:620px) {
    .mk-card { width:100% !important; }
    .mk-pad { padding-left:20px !important; padding-right:20px !important; }
    .mk-content .mk-hero { padding:26px 16px 22px !important; }
    .mk-content .mk-hero h1 { font-size:23px !important; }
    .mk-content td.mk-cell { display:block !important; width:auto !important; border:1px solid {{color_line}} !important; border-radius:9px !important; }
    .mk-content td.mk-gap { display:block !important; width:auto !important; height:10px !important; }
  }

  @media (prefers-color-scheme: dark) {
    .mk-logo-light:not(.mk-logo-only) { display:none !important; }
    .mk-logo-dark { display:inline-block !important; }
    .mk-body, .mk-ground { background:#141414 !important; }
    .mk-card { background:#1f1f1e !important; border-color:#373734 !important; }
    .mk-rule { border-color:#373734 !important; }
    .mk-sunken { background:#1a1a19 !important; }
    .mk-content, .mk-content p, .mk-content li, .mk-content td { color:#efeeeb !important; }
    .mk-content h1, .mk-content h2, .mk-content h3, .mk-content h4, .mk-wordmark { color:#efeeeb !important; }
    .mk-content a:not(.mk-btn) { color:{{color_link_dark}} !important; }
    .mk-content th { background:#1a1a19 !important; color:#a9a59b !important; border-color:#373734 !important; }
    .mk-content td { border-color:#373734 !important; }
    .mk-content code { background:#1a1a19 !important; border-color:#373734 !important; }
    .mk-content hr, .mk-content blockquote { border-color:#373734 !important; }
    .mk-content blockquote { color:#a9a59b !important; }
    .mk-content .mk-muted { color:#a9a59b !important; }
    .mk-content .mk-panel { background:#1a1a19 !important; border-color:#373734 !important; }
    .mk-content .mk-hero { background:{{color_tint_dark}} !important; }
    .mk-content td.mk-cell { border-color:#373734 !important; }
    .mk-content .mk-dot:not(.mk-on) { background:#2a2a28 !important; color:#a9a59b !important; }
    .mk-content .mk-tear { border-color:#373734 !important; }
    .mk-fine, .mk-fine a { color:#a9a59b !important; }
    .mk-legal { color:#efeeeb !important; }
    .mk-colophon { color:#a9a59b !important; }
  }
</style>
</head>
<body class="mk-body" style="margin:0;padding:0;width:100%;background:{{color_ground}};font-family:Geologica,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="${PREHEADER_STYLE}">{{preheader}}</div>
<table role="presentation" class="mk-ground" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{{color_ground}};">
  <tr>
    <td align="center" style="padding:28px 12px;">
      <table role="presentation" class="mk-card" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border:1px solid {{color_line}};border-collapse:separate;border-radius:14px;font-family:Geologica,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr>
          <td class="mk-pad" style="padding:30px 32px 6px;text-align:left;">{{brand_logo}}</td>
        </tr>
        <tr>
          <td class="mk-pad mk-content" style="padding:18px 32px 30px;font-family:Geologica,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.62;color:{{color_ink}};">{{content}}</td>
        </tr>
        <tr>
          <td class="mk-pad mk-rule mk-sunken" style="padding:22px 32px;border-top:1px solid {{color_line}};background:{{color_sunken}};border-radius:0 0 14px 14px;text-align:left;">
            {{business_block}}
            <p class="mk-fine" style="margin:8px 0 0;font-size:12px;line-height:1.5;color:{{color_muted}};"><a href="mailto:{{sender_email}}" style="color:{{color_muted}};text-decoration:underline;">{{sender_email}}</a></p>
            <p class="mk-fine" style="margin:2px 0 0;font-size:12px;line-height:1.5;color:{{color_muted}};">{{footer_note}}</p>
            {{legal_links}}
            {{unsubscribe_block}}
          </td>
        </tr>
      </table>
      {{colophon}}
    </td>
  </tr>
</table>
</body>
</html>`;
