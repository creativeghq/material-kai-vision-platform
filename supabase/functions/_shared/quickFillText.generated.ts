// GENERATED MIRROR of src/utils/quickFillText.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export interface FillPart { text: string; label?: string }
export interface FillLine { kind: 'heading' | 'head' | 'line'; parts: FillPart[]; text: string }

export const foldText = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');

export const searchWords = (q: string): string[] => foldText(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

const clean = (s: string) => s
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/(\*\*|__|`)/g, '')
  .replace(/<br\s*\/?>/gi, ' ')
  .replace(/\\([|*_#])/g, '$1')
  .trim();

const isRule = (line: string) => /^\|?[\s:|-]+\|?$/.test(line) && line.includes('-');

export function toFillLines(markdown: string): FillLine[] {
  const src = markdown.split(/\r?\n/);
  const out: FillLine[] = [];
  src.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || isRule(line)) return;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      const text = clean(heading[1]);
      if (text) out.push({ kind: 'heading', parts: [{ text }], text });
      return;
    }
    if (line.startsWith('|')) {
      const cells = line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(clean).filter((c) => c && c !== '-' && c !== '—');
      if (!cells.length) return;
      out.push({ kind: isRule((src[i + 1] ?? '').trim()) ? 'head' : 'line', parts: cells.map((text) => ({ text })), text: cells.join(' | ') });
      return;
    }
    const text = clean(line.replace(/^(?:[-*+•]|\d+[.)])\s+/, '').replace(/^>\s*/, ''));
    if (!text) return;
    const pair = text.match(/^([^:]{1,40}):\s+(\S.*)$/);
    out.push({ kind: 'line', parts: pair ? [{ label: pair[1], text: pair[2] }] : [{ text }], text });
  });
  return out;
}

export function bestFillLines(markdown: string, query: string, max = 3): FillLine[] {
  const terms = searchWords(query);
  const scored = toFillLines(markdown).filter((l) => l.kind === 'line').map((l, i) => {
    const t = foldText(l.text);
    return { l, i, n: terms.filter((w) => t.includes(w)).length };
  });
  const hits = scored.filter((s) => s.n > 0).sort((a, b) => b.n - a.n || a.i - b.i);
  return (hits.length ? hits : scored).slice(0, max).map((s) => s.l);
}

export const templateBlanks = (body: string): string[] =>
  [...new Set([...body.matchAll(/\{([a-z][a-z0-9_]{0,30})\}/gi)].map((m) => m[1]))];

export const fillTemplateBlanks = (body: string, values: Record<string, string>): string =>
  body.replace(/\{([a-z][a-z0-9_]{0,30})\}/gi, (all, k: string) => values[k]?.trim() || all);
