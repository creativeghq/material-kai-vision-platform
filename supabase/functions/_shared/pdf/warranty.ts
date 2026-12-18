/** The warranty certificate layout: our logo and the maker's, navy section bars, bordered tables, numbered terms. */
import { PDFDocument, PDFImage, PDFPage, rgb, RGB } from 'pdf-lib';
import { embedOpenSans } from '../fonts/open-sans.ts';
import { drawLine, wrapRich, type Line } from './prose.ts';

export interface WarrantyPdfInput {
  markdown: string;
  title: string;
  brandName: string;
  sellerName: string;
  footer: string;
  sellerLogo: Uint8Array | null;
  brandLogo: Uint8Array | null;
}

export type WarrantyBlock =
  | { kind: 'title' | 'section' | 'subtitle' | 'small' | 'callout' | 'para' | 'bullet'; text: string }
  | { kind: 'item'; text: string; n: number }
  | { kind: 'table'; header: string[] | null; rows: string[][] };
type TableBlock = Extract<WarrantyBlock, { kind: 'table' }>;

const W = 595.28, HGT = 841.89, M = 45, TOP = HGT - 45, BOTTOM = 52;
const CW = W - 2 * M;
const PAGE_H = TOP - BOTTOM;
const NAVY = rgb(0.17, 0.22, 0.5), INK = rgb(0.13, 0.13, 0.13), GREY = rgb(0.36, 0.36, 0.38), WHITE = rgb(1, 1, 1);
const BORDER = rgb(0.73, 0.75, 0.85), HEAD = rgb(0.905, 0.918, 0.96), KEY = rgb(0.96, 0.96, 0.982), CALL = rgb(0.945, 0.95, 0.985);
const FS = 8.9, LH = 13.2, CELL = 8.5, CLH = 11.8, PAD = 4.5;
const EMPTY_ROW = 33;

const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function parseWarrantyMarkdown(md: string): WarrantyBlock[] {
  const out: WarrantyBlock[] = [];
  const lines = md.split('\n');
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    if (/^#\s/.test(l)) out.push({ kind: 'title', text: l.slice(2) });
    else if (/^##\s/.test(l)) { out.push({ kind: 'section', text: l.slice(3) }); n = 0; }
    else if (/^###\s/.test(l)) out.push({ kind: 'subtitle', text: l.slice(4) });
    else if (/^>/.test(l)) out.push({ kind: 'callout', text: l.replace(/^>\s?/, '') });
    else if (/^_.+_$/.test(l)) out.push({ kind: 'small', text: l.slice(1, -1) });
    // Numbered by position, so a clause dropped for want of a value leaves no gap.
    else if (/^\d+\.\s/.test(l)) out.push({ kind: 'item', text: l.replace(/^\d+\.\s+/, ''), n: ++n });
    else if (/^[-*]\s/.test(l)) out.push({ kind: 'bullet', text: l.slice(2).trim() });
    else if (l.startsWith('|') && /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? '').trim())) {
      const header = cells(l);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
      i--;
      if (rows.length) out.push({ kind: 'table', header: header.some(Boolean) ? header : null, rows });
    } else out.push({ kind: 'para', text: l });
  }
  return out;
}

async function embed(pdf: PDFDocument, bytes: Uint8Array | null): Promise<PDFImage | null> {
  if (!bytes) return null;
  return bytes[0] === 0x89 ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
}

export async function renderWarrantyPdf(input: WarrantyPdfInput): Promise<{ bytes: Uint8Array; pages: number }> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(input.title);
  const { regular: font, bold } = await embedOpenSans(pdf);
  const [sellerLogo, brandLogo] = await Promise.all([embed(pdf, input.sellerLogo), embed(pdf, input.brandLogo)]);
  const blocks = parseWarrantyMarkdown(input.markdown);

  let page: PDFPage = pdf.addPage([W, HGT]);
  let y = TOP;
  const fresh = () => { page = pdf.addPage([W, HGT]); y = TOP; };
  const need = (h: number) => { if (y - h < BOTTOM && y < TOP) fresh(); };
  const wrap = (t: string, size: number, w: number, b = false): Line[] => wrapRich(t, font, bold, size, w, b);
  const put = (line: Line, x: number, base: number, size: number, color: RGB) => drawLine(page, line, x, base, size, font, bold, color);

  // Each logo is fitted to a box of its own, so a tall mark never outweighs a wide one.
  const logo = (img: PDFImage | null, name: string, box: { w: number; h: number }, right: boolean) => {
    if (img) {
      const k = Math.min(box.w / img.width, box.h / img.height);
      const w = img.width * k, h = img.height * k;
      page.drawImage(img, { x: right ? W - M - w : M, y: y - 26 + (26 - h) / 2, width: w, height: h });
      return;
    }
    page.drawText(name, { x: right ? W - M - bold.widthOfTextAtSize(name, 13) : M, y: y - 18, size: 13, font: bold, color: NAVY });
  };
  logo(sellerLogo, input.sellerName, { w: 182, h: 36 }, false);
  logo(brandLogo, input.brandName, { w: 112, h: 28 }, true);
  y -= 32;
  page.drawRectangle({ x: M, y, width: CW, height: 1.6, color: NAVY });
  y -= 8;

  const cellLines = (t: string, w: number, b: boolean): Line[] => t.split(/<br\s*\/?>/i).flatMap((p) => wrap(p, CELL, w - 2 * PAD, b));
  interface Grid { widths: number[]; headH: number; rowHs: number[]; keyed: boolean; total: number }
  const measure = (t: TableBlock): Grid => {
    const cols = Math.max(t.header?.length ?? 0, ...t.rows.map((r) => r.length));
    // A first column with no heading holds the row labels.
    const keyed = !t.header?.[0];
    let widths: number[];
    if (cols === 2) widths = keyed ? [CW * 0.3, CW * 0.7] : [CW / 2, CW / 2];
    else if (cols === 3 && keyed) widths = [CW * 0.28, CW * 0.31, CW * 0.41];
    else {
      const weight = Array.from({ length: cols }, (_, c) => Math.min(28, Math.max(6, (t.header?.[c] ?? '').length, ...t.rows.map((r) => (r[c] ?? '').length))));
      const sum = weight.reduce((a, v) => a + v, 0);
      widths = weight.map((v) => (v / sum) * CW);
    }
    const height = (r: string[], head: boolean) =>
      Math.max(...widths.map((w, c) => cellLines(r[c] ?? '', w, head || (keyed && c === 0)).length)) * CLH + 2 * PAD;
    const headH = t.header ? height(t.header, true) : 0;
    // A row with blank cells is written in by hand.
    const rowHs = t.rows.map((r) => Math.max(height(r, false), r.slice(1).some((c) => !c) ? EMPTY_ROW : 0));
    return { widths, keyed, headH, rowHs, total: headH + rowHs.reduce((a, v) => a + v, 0) };
  };
  const tableLead = (g: Grid) => (g.total <= PAGE_H - 40 ? g.total : g.headH + (g.rowHs[0] ?? 0));

  const text = (t: string, x: number, w: number, o: { size?: number; lh?: number; color?: RGB; mark?: string; markX?: number } = {}) => {
    const { size = FS, lh = LH, color = INK } = o;
    const lines = wrap(t, size, w);
    need(lines.length <= 3 ? lines.length * lh : 2 * lh);
    lines.forEach((line, k) => {
      // Never one line of a clause alone on a page.
      if (y - lh < BOTTOM || (lines.length > 3 && k === lines.length - 2 && y - 2 * lh < BOTTOM)) fresh();
      y -= lh;
      if (k === 0 && o.mark) page.drawText(o.mark, { x: o.markX ?? x, y: y + 4, size, font, color });
      put(line, x, y + 4, size, color);
    });
  };

  const drawTable = (t: TableBlock, g: Grid) => {
    const row = (r: string[], h: number, head: boolean) => {
      let x = M;
      g.widths.forEach((w, c) => {
        const key = g.keyed && c === 0;
        page.drawRectangle({ x, y: y - h, width: w, height: h, color: head ? HEAD : key ? KEY : WHITE, borderColor: BORDER, borderWidth: 0.7 });
        cellLines(r[c] ?? '', w, head || key).forEach((l, k) => put(l, x + PAD + 1, y - PAD - (k + 1) * CLH + 3.2, CELL, head ? NAVY : INK));
        x += w;
      });
      y -= h;
    };
    need(tableLead(g));
    if (t.header) row(t.header, g.headH, true);
    t.rows.forEach((r, k) => {
      if (y - g.rowHs[k] < BOTTOM) { fresh(); if (t.header) row(t.header, g.headH, true); }
      row(r, g.rowHs[k], false);
    });
    y -= 5;
  };

  blocks.forEach((b, i) => {
    switch (b.kind) {
      case 'title':
        for (const l of wrap(b.text, 17, CW, true)) { y -= 23; put(l, M, y + 3, 17, NAVY); }
        break;
      case 'subtitle': text(b.text, M, CW, { size: 10.6, lh: 17 }); break;
      case 'small': text(b.text, M, CW, { size: 7.9, lh: 11.5, color: GREY }); y -= 1; break;
      case 'callout': {
        const lines = wrap(b.text, FS, CW - 18);
        const h = lines.length * LH + 11;
        y -= 5;
        need(h);
        page.drawRectangle({ x: M, y: y - h, width: CW, height: h, color: CALL, borderColor: NAVY, borderWidth: 0.8 });
        lines.forEach((l, k) => put(l, M + 9, y - 5 - (k + 1) * LH + 4, FS, INK));
        y -= h;
        break;
      }
      case 'section': {
        const next = blocks[i + 1];
        y -= 7;
        need(24 + (next?.kind === 'table' ? tableLead(measure(next)) : 2 * LH));
        page.drawRectangle({ x: M, y: y - 19, width: CW, height: 19, color: NAVY });
        page.drawText(b.text, { x: M + 6, y: y - 13.4, size: 9.8, font: bold, color: WHITE });
        y -= 24;
        break;
      }
      case 'para': text(b.text, M, CW); y -= 1; break;
      case 'item': text(b.text, M + 20, CW - 20, { mark: `${b.n}.`, markX: M + 3 }); y -= 1; break;
      case 'bullet': text(b.text, M + 36, CW - 36, { mark: '•', markX: M + 26 }); break;
      case 'table': drawTable(b, measure(b)); break;
    }
  });

  const pages = pdf.getPages();
  pages.forEach((p, k) => {
    const t = `${input.footer} · Σελίδα ${k + 1} από ${pages.length}`;
    p.drawText(t, { x: (W - font.widthOfTextAtSize(t, 7.4)) / 2, y: 20, size: 7.4, font, color: GREY });
  });
  return { bytes: await pdf.save(), pages: pages.length };
}
