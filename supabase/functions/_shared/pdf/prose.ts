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

export interface Word { text: string; bold: boolean; space: boolean }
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

export type Line = Word[];
export function wrapRich(text: string, font: PDFFont, bold: PDFFont, size: number, maxW: number, forceBold = false): Line[] {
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

export function drawLine(page: PDFPage, line: Line, x: number, y: number, size: number, font: PDFFont, bold: PDFFont, color: RGB): void {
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
const TABLE_GAP = 4;
const BULLET_INDENT = 12;
/** Fewest lines of one paragraph allowed on either side of a page break. */
const MIN_LINES = 2;

interface TableMetrics { widths: number[]; headH: number; rowHs: number[] }

function measureTable(b: Extract<ProseBlock, { kind: 'table' }>, width: number, font: PDFFont, bold: PDFFont): TableMetrics {
  const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length));
  const weight = Array.from({ length: cols }, (_, c) => {
    const lens = [b.header[c] ?? '', ...b.rows.map((r) => r[c] ?? '')].map((s) => s.replace(/\*\*/g, '').length);
    return Math.min(60, Math.max(8, Math.max(...lens)));
  });
  const total = weight.reduce((a, v) => a + v, 0);
  const widths = weight.map((v) => (v / total) * width);
  const rowH = (cells: string[], isHead: boolean) =>
    Math.max(...widths.map((w, c) => wrapRich(cells[c] ?? '', font, bold, CELL_FS, w - 2 * CELL_PAD, isHead).length)) * CELL_LH + 2 * CELL_PAD;
  return { widths, headH: rowH(b.header, true), rowHs: b.rows.map((r) => rowH(r, false)) };
}

const sum = (xs: number[]) => xs.reduce((a, v) => a + v, 0);

/**
 * Lays out `blocks`; returns the number of pages added. A paragraph never leaves fewer than
 * MIN_LINES on either side of a break, a heading never ends a page, and a table that fits on one
 * page is never split (a taller one repeats its header and never strands a single row).
 */
export function drawProse(blocks: ProseBlock[], frame: ProseFrame, font: PDFFont, bold: PDFFont): number {
  let pages = 1;
  let page = frame.newPage();
  let y = frame.top;
  const pageH = frame.top - frame.bottom;
  const atTop = () => y >= frame.top;
  const fresh = () => { page = frame.newPage(); pages++; y = frame.top; };
  const room = () => y - frame.bottom;
  const need = (h: number) => { if (h > room() && !atTop()) fresh(); };

  const textLines = (b: ProseBlock): Line[] =>
    b.kind === 'para' ? b.lines.flatMap((src) => wrapRich(src, font, bold, BODY, frame.width))
    : b.kind === 'bullet' ? wrapRich(b.text, font, bold, BODY, frame.width - BULLET_INDENT)
    : [];
  const tableHeight = (m: TableMetrics) => TABLE_GAP + m.headH + sum(m.rowHs);

  /** A paragraph ending in ':' introduces the list or table after it and travels with it. */
  const isLeadIn = (i: number): boolean => {
    const b = blocks[i], next = blocks[i + 1];
    return b?.kind === 'para' && !!next && (next.kind === 'bullet' || next.kind === 'table') && /:\s*$/.test(b.lines[b.lines.length - 1] ?? '');
  };

  /** Height of the bullet list starting at `i`; a short list (up to a third of a page) is kept on one page. */
  const listHeight = (i: number): number => {
    let h = 0;
    for (let k = i; blocks[k]?.kind === 'bullet'; k++) h += textLines(blocks[k]).length * BODY_LH;
    return h;
  };
  const keepListWhole = (i: number) => blocks[i]?.kind === 'bullet' && blocks[i - 1]?.kind !== 'bullet' && listHeight(i) <= pageH / 3;

  /** The least of block `i` (and whatever it is bound to) that must share a page with the block before it. */
  const leadHeight = (i: number, depth = 0): number => {
    const b = blocks[i];
    if (!b || depth > 3) return 0;
    if (keepListWhole(i)) return listHeight(i);
    if (b.kind === 'para' || b.kind === 'bullet') {
      const n = textLines(b).length;
      const own = (n <= 2 * MIN_LINES ? n : MIN_LINES) * BODY_LH;
      return isLeadIn(i) ? own + BODY_LH * 0.5 + leadHeight(i + 1, depth + 1) : own;
    }
    if (b.kind === 'table') {
      const m = measureTable(b, frame.width, font, bold);
      const whole = tableHeight(m);
      return whole <= pageH ? whole : TABLE_GAP + m.headH + sum(m.rowHs.slice(0, 2));
    }
    if (b.kind === 'heading') return H[b.level].before + H[b.level].size * 1.3 + H[b.level].after + leadHeight(i + 1, depth + 1);
    return 0;
  };

  /** Draws wrapped lines, breaking pages only where both sides keep MIN_LINES; `keepNext` is room the tail must leave for what follows. */
  const drawLines = (lines: Line[], x: number, bulletX: number | null, keepNext: number) => {
    let i = 0;
    while (i < lines.length) {
      const left = lines.length - i;
      const fit = Math.floor(room() / BODY_LH);
      let take: number;
      if (left <= fit) {
        take = left;
        if (keepNext > 0 && left * BODY_LH + keepNext > room() && !atTop()) {
          // Carry the last MIN_LINES over with the block that leans on them, or the whole block if it is short.
          take = left <= 2 * MIN_LINES && i === 0 ? 0 : left - MIN_LINES;
          if (i === 0 && take < MIN_LINES) take = 0;
        }
      } else if (left <= 2 * MIN_LINES || fit < MIN_LINES) {
        take = atTop() ? Math.max(1, fit) : 0;
      } else {
        take = Math.min(fit, left - MIN_LINES);
      }
      if (take <= 0) { fresh(); continue; }
      for (let k = 0; k < take; k++, i++) {
        y -= BODY_LH;
        if (i === 0 && bulletX !== null) page.drawText('•', { x: bulletX, y: y + 3.5, size: BODY, font, color: INK });
        drawLine(page, lines[i], x, y + 3.5, BODY, font, bold, INK);
      }
      if (i < lines.length) fresh();
    }
  };

  blocks.forEach((b, idx) => {
    const next = blocks[idx + 1];
    switch (b.kind) {
      case 'heading': {
        const spec = H[b.level];
        const lines = wrapRich(b.text, font, bold, spec.size, frame.width, true);
        const h = lines.length * spec.size * 1.3;
        const follow = leadHeight(idx + 1);
        const block = (atTop() ? 0 : spec.before) + h + spec.after;
        // The whole chain when it fits on a page, otherwise at least the first lines after the heading.
        need(block + follow <= pageH ? block + follow : block + MIN_LINES * BODY_LH);
        if (!atTop()) y -= spec.before;
        if (b.level === 1) {
          page.drawRectangle({ x: frame.left, y: y - 3, width: 32, height: 3, color: INK });
          y -= 10;
        }
        for (const l of lines) { y -= spec.size; drawLine(page, l, frame.left, y, spec.size, font, bold, INK); y -= spec.size * 0.3; }
        y -= spec.after;
        break;
      }
      case 'para': {
        const lines = textLines(b);
        const follow = isLeadIn(idx) ? BODY_LH * 0.5 + leadHeight(idx + 1) : 0;
        drawLines(lines, frame.left, null, Math.min(lines.length, MIN_LINES) * BODY_LH + follow <= pageH ? follow : 0);
        y -= BODY_LH * 0.5;
        break;
      }
      case 'bullet': {
        if (keepListWhole(idx)) need(listHeight(idx));
        drawLines(textLines(b), frame.left + BULLET_INDENT, frame.left + 2, 0);
        if (next?.kind !== 'bullet') y -= BODY_LH * 0.5;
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
        const m = measureTable(b, frame.width, font, bold);
        const drawRow = (cells: string[], isHead: boolean, alt: boolean, h: number) => {
          page.drawRectangle({ x: frame.left, y: y - h, width: frame.width, height: h, color: isHead ? HEAD_FILL : alt ? ROW_ALT : WHITE });
          let x = frame.left;
          m.widths.forEach((w, c) => {
            let ly = y - CELL_PAD - CELL_FS;
            for (const l of wrapRich(cells[c] ?? '', font, bold, CELL_FS, w - 2 * CELL_PAD, isHead)) {
              drawLine(page, l, x + CELL_PAD, ly, CELL_FS, font, bold, isHead ? WHITE : INK);
              ly -= CELL_LH;
            }
            x += w;
          });
          y -= h;
          page.drawLine({ start: { x: frame.left, y }, end: { x: frame.left + frame.width, y }, thickness: 0.4, color: RULE });
        };
        need(Math.min(tableHeight(m), pageH));
        y -= TABLE_GAP;
        drawRow(b.header, true, false, m.headH);
        const last = m.rowHs.length - 1;
        b.rows.forEach((r, i) => {
          const h = m.rowHs[i];
          const overflows = y - h < frame.bottom;
          // Break one row early rather than carry the final row onto a page by itself.
          const strandsLast = i === last - 1 && i >= 2 && y - h - m.rowHs[last] < frame.bottom;
          if (overflows || strandsLast) { fresh(); drawRow(b.header, true, false, m.headH); }
          drawRow(r, false, i % 2 === 1, h);
        });
        y -= BODY_LH;
        break;
      }
    }
  });
  return pages;
}
