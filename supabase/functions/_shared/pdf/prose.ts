/** Markdown prose (headings, paragraphs, bullets, pipe tables, **bold**) laid out on the template's content pages. */
import { PDFFont, PDFPage, rgb, RGB } from 'pdf-lib';

export type ProseBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'para'; lines: string[] }
  | { kind: 'bullet'; text: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'rule' };

const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l: string) => /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/.test(l);
const splitRow = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function parseProseMarkdown(md: string): ProseBlock[] {
  const lines = String(md ?? '').replace(/\r/g, '').split('\n');
  const out: ProseBlock[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ kind: 'para', lines: para }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flush(); out.push({ kind: 'heading', level: Math.min(3, h[1].length) as 1 | 2 | 3, text: h[2] }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { flush(); out.push({ kind: 'rule' }); continue; }
    const b = /^[-*+]\s+(.*)$/.exec(line);
    if (b) { flush(); out.push({ kind: 'bullet', text: b[1] }); continue; }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      i--;
      out.push({ kind: 'table', header, rows });
      continue;
    }
    para.push(line.replace(/\s{2,}$/, ''));
  }
  flush();
  return out;
}

interface Run { text: string; bold: boolean }
/** `**bold**` segments → runs; any other markdown punctuation is printed as written. */
function runsOf(text: string): Run[] {
  const runs: Run[] = [];
  const parts = text.split('**');
  parts.forEach((p, idx) => { if (p) runs.push({ text: p, bold: idx % 2 === 1 }); });
  return runs;
}

interface Word { text: string; bold: boolean; space: boolean }
function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  for (const r of runsOf(text)) {
    const tokens = r.text.split(/(\s+)/);
    for (const t of tokens) {
      if (!t) continue;
      if (/^\s+$/.test(t)) { if (words.length) words[words.length - 1].space = true; continue; }
      words.push({ text: t, bold: r.bold, space: false });
    }
  }
  return words;
}

type Line = Word[];
function wrapRich(text: string, font: PDFFont, bold: PDFFont, size: number, maxW: number, forceBold = false): Line[] {
  const spaceW = font.widthOfTextAtSize(' ', size);
  const lines: Line[] = [];
  let cur: Line = [];
  let w = 0;
  for (const word of wordsOf(text)) {
    const f = forceBold || word.bold ? bold : font;
    const ww = f.widthOfTextAtSize(word.text, size);
    const gap = cur.length && cur[cur.length - 1].space ? spaceW : 0;
    if (cur.length && w + gap + ww > maxW) { lines.push(cur); cur = []; w = 0; }
    cur.push({ ...word, bold: forceBold || word.bold });
    w += (cur.length > 1 && cur[cur.length - 2].space ? spaceW : 0) + ww;
  }
  if (cur.length) lines.push(cur);
  return lines.length ? lines : [[]];
}

function drawLine(page: PDFPage, line: Line, x: number, y: number, size: number, font: PDFFont, bold: PDFFont, color: RGB): void {
  const spaceW = font.widthOfTextAtSize(' ', size);
  let cx = x;
  for (const w of line) {
    const f = w.bold ? bold : font;
    page.drawText(w.text, { x: cx, y, size, font: f, color });
    cx += f.widthOfTextAtSize(w.text, size) + (w.space ? spaceW : 0);
  }
}

export interface ProseFrame {
  left: number;
  width: number;
  top: number;
  bottom: number;
  /** Adds a fresh content page (background already painted) and returns it. */
  newPage: () => PDFPage;
}

const INK: RGB = rgb(0.13, 0.13, 0.13);
const RULE: RGB = rgb(0.75, 0.75, 0.75);
const HEAD_FILL: RGB = rgb(26 / 255, 19 / 255, 13 / 255);
const ROW_ALT: RGB = rgb(0.96, 0.96, 0.96);
const WHITE: RGB = rgb(1, 1, 1);

const BODY = 9.5, BODY_LH = 13.5;
const H = { 1: { size: 18, before: 0, after: 14 }, 2: { size: 12.5, before: 14, after: 7 }, 3: { size: 10.5, before: 10, after: 5 } } as const;
const CELL_FS = 8, CELL_LH = 10.5, CELL_PAD = 5;

/** Lays out `blocks`; returns the number of pages added. */
export function drawProse(blocks: ProseBlock[], frame: ProseFrame, font: PDFFont, bold: PDFFont): number {
  let pages = 1;
  let page = frame.newPage();
  let y = frame.top;
  const fresh = () => { page = frame.newPage(); pages++; y = frame.top; };
  const need = (h: number) => { if (y - h < frame.bottom && y < frame.top) fresh(); };

  blocks.forEach((b, idx) => {
    switch (b.kind) {
      case 'heading': {
        const spec = H[b.level];
        const lines = wrapRich(b.text, font, bold, spec.size, frame.width, true);
        const h = lines.length * spec.size * 1.3;
        // Keep a heading with the first lines of what follows it.
        need((y === frame.top ? 0 : spec.before) + h + spec.after + 3 * BODY_LH);
        if (y !== frame.top) y -= spec.before;
        if (b.level === 1) {
          page.drawRectangle({ x: frame.left, y: y - 3, width: 32, height: 3, color: INK });
          y -= 10;
        }
        for (const l of lines) { y -= spec.size; drawLine(page, l, frame.left, y, spec.size, font, bold, INK); y -= spec.size * 0.3; }
        y -= spec.after;
        break;
      }
      case 'para': {
        for (const src of b.lines) {
          for (const l of wrapRich(src, font, bold, BODY, frame.width)) {
            need(BODY_LH);
            y -= BODY_LH;
            drawLine(page, l, frame.left, y + 3.5, BODY, font, bold, INK);
          }
        }
        y -= BODY_LH * 0.5;
        break;
      }
      case 'bullet': {
        const indent = 12;
        const lines = wrapRich(b.text, font, bold, BODY, frame.width - indent);
        lines.forEach((l, i) => {
          need(BODY_LH);
          y -= BODY_LH;
          if (i === 0) page.drawText('•', { x: frame.left + 2, y: y + 3.5, size: BODY, font, color: INK });
          drawLine(page, l, frame.left + indent, y + 3.5, BODY, font, bold, INK);
        });
        if (blocks[idx + 1]?.kind !== 'bullet') y -= BODY_LH * 0.5;
        break;
      }
      case 'rule': {
        need(12);
        y -= 6;
        page.drawLine({ start: { x: frame.left, y }, end: { x: frame.left + frame.width, y }, thickness: 0.5, color: RULE });
        y -= 6;
        break;
      }
      case 'table': {
        const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length));
        const weight = Array.from({ length: cols }, (_, c) => {
          const lens = [b.header[c] ?? '', ...b.rows.map((r) => r[c] ?? '')].map((s) => s.replace(/\*\*/g, '').length);
          return Math.min(60, Math.max(8, Math.max(...lens)));
        });
        const total = weight.reduce((a, v) => a + v, 0);
        const widths = weight.map((v) => (v / total) * frame.width);
        const layout = (cells: string[], isHead: boolean) => {
          const wrapped = widths.map((w, c) => wrapRich(cells[c] ?? '', font, bold, CELL_FS, w - 2 * CELL_PAD, isHead));
          const h = Math.max(...wrapped.map((l) => l.length)) * CELL_LH + 2 * CELL_PAD;
          return { wrapped, h };
        };
        const drawRow = (cells: string[], isHead: boolean, alt: boolean) => {
          const { wrapped, h } = layout(cells, isHead);
          page.drawRectangle({ x: frame.left, y: y - h, width: frame.width, height: h, color: isHead ? HEAD_FILL : alt ? ROW_ALT : WHITE, opacity: isHead || alt ? 1 : 0.9 });
          let x = frame.left;
          wrapped.forEach((lines, c) => {
            let ly = y - CELL_PAD - CELL_FS;
            for (const l of lines) { drawLine(page, l, x + CELL_PAD, ly, CELL_FS, font, bold, isHead ? WHITE : INK); ly -= CELL_LH; }
            x += widths[c];
          });
          y -= h;
          page.drawLine({ start: { x: frame.left, y }, end: { x: frame.left + frame.width, y }, thickness: 0.4, color: RULE });
        };
        const headH = layout(b.header, true).h;
        need(headH + (b.rows[0] ? layout(b.rows[0], false).h : 0) + 6);
        y -= 4;
        drawRow(b.header, true, false);
        b.rows.forEach((r, i) => {
          const { h } = layout(r, false);
          if (y - h < frame.bottom) { fresh(); drawRow(b.header, true, false); }
          drawRow(r, false, i % 2 === 1);
        });
        y -= BODY_LH;
        break;
      }
    }
  });
  return pages;
}
