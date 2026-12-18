/** Warranty templates: the KB text is the form, `{{key}}` is filled from the sale, the seller and the brand's program. */

export type WarrantyMode = 'certificate' | 'terms';

const SALE_PREFIXES = ['cover.', 'dates.', 'customer.', 'year.'];
const SALE_KEYS = ['product.serial'];
// `{{key}}` is required, `{{key?}}` drops its line when empty, `{{key ?? words}}` prints the words instead.
const TOKEN = /\{\{\s*([a-z][a-z0-9_.]*)\s*(?:\?\?\s*([^{}|]+?)|(\?))?\s*\}\}/g;

export interface TemplateField { key: string; optional: boolean; fallback: string | null }

export class WarrantyFieldsMissing extends Error {
  constructor(public readonly fields: string[]) {
    super(`These details are missing: ${fields.join(', ')}`);
    this.name = 'WarrantyFieldsMissing';
  }
}

/** A fact of one sale: a program can never restate it. */
export function isSaleKey(key: string): boolean {
  return SALE_PREFIXES.some((p) => key.startsWith(p)) || SALE_KEYS.includes(key);
}

/** Every placeholder in the text; a key is optional only where every use of it is. */
export function templateFields(markdown: string): TemplateField[] {
  const fields = new Map<string, TemplateField>();
  for (const [, key, fallback, opt] of markdown.matchAll(TOKEN)) {
    const f = fields.get(key) ?? { key, optional: true, fallback: null };
    fields.set(key, { key, optional: f.optional && !!(fallback || opt), fallback: f.fallback ?? fallback ?? null });
  }
  return [...fields.values()];
}

const ONES = ['', 'ένα', 'δύο', 'τρία', 'τέσσερα', 'πέντε', 'έξι', 'επτά', 'οκτώ', 'εννέα'];
const TEENS = ['δέκα', 'έντεκα', 'δώδεκα', 'δεκατρία', 'δεκατέσσερα', 'δεκαπέντε', 'δεκαέξι', 'δεκαεπτά', 'δεκαοκτώ', 'δεκαεννέα'];
const TENS: Record<number, string> = { 2: 'είκοσι', 3: 'τριάντα' };

function greekNumber(n: number): string | null {
  if (n >= 1 && n <= 9) return ONES[n];
  if (n >= 10 && n <= 19) return TEENS[n - 10];
  if (n >= 20 && n <= 39) return [TENS[Math.floor(n / 10)], ONES[n % 10]].filter(Boolean).join(' ');
  return null;
}

/** `title` is genitive ("10 ΕΤΩΝ"), `period` is the running-text form ("δέκα (10) έτη"). */
export function coverWords(months: number): { title: string; period: string } {
  if (months % 12 === 0) {
    const y = months / 12;
    const word = greekNumber(y);
    return { title: y === 1 ? '1 ΕΤΟΥΣ' : `${y} ΕΤΩΝ`, period: `${word ? `${word} (${y})` : y} ${y === 1 ? 'έτος' : 'έτη'}` };
  }
  return { title: months === 1 ? '1 ΜΗΝΑ' : `${months} ΜΗΝΩΝ`, period: months === 1 ? 'έναν (1) μήνα' : `${months} μήνες` };
}

const MONTHS = ['Ιαν.', 'Φεβ.', 'Μαρ.', 'Απρ.', 'Μαΐ.', 'Ιουν.', 'Ιουλ.', 'Αυγ.', 'Σεπ.', 'Οκτ.', 'Νοε.', 'Δεκ.'];

export function greekDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export interface FillInput {
  mode: WarrantyMode;
  values: Record<string, string | null | undefined>;
  coverMonths: number;
  /** ISO day the cover starts; null in the terms that travel with a quote. */
  startsOn: string | null;
  /** Printed in place of a sale fact that is not known yet. */
  openValue: string;
}

/** `{{#certificate}}…{{/certificate}}` and `{{#terms}}…{{/terms}}` keep text for one of the two documents only. */
function keepMode(markdown: string, mode: WarrantyMode): string {
  return markdown.replace(/\{\{#(certificate|terms)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_all, m, inner) => (m === mode ? inner : ''));
}

/** The finished text. A required value nobody supplied is an error naming it, never a blank on a legal document. */
export function fillTemplate(markdown: string, input: FillInput): string {
  const missing = new Set<string>();

  const fillLine = (line: string, local: Record<string, string>): string | null => {
    let drop = false;
    const out = line.replace(TOKEN, (_all, key: string, fallback: string | undefined, opt: string | undefined) => {
      if (local[key] !== undefined) return local[key];
      // A cell or a heading cannot be opened from inside a value.
      const value = String(input.values[key] ?? '').replace(/[|\r\n]+/g, ' ').trim();
      if (value) return value;
      if (fallback) return fallback;
      if (opt) { drop = true; return ''; }
      if (input.mode === 'terms' && isSaleKey(key)) return input.openValue;
      missing.add(key);
      return '';
    });
    return drop ? null : out;
  };

  const lines: string[] = [];
  const add = (row: string | null) => { if (row !== null) lines.push(row); };
  for (const line of keepMode(markdown.replace(/\r/g, ''), input.mode).split('\n')) {
    if (!/\{\{\s*year\./.test(line)) { add(fillLine(line, {})); continue; }
    for (let n = 1; n <= Math.floor(input.coverMonths / 12); n++) {
      const [y, m] = (input.startsOn ?? '').split('-').map(Number);
      add(fillLine(line, { 'year.number': String(n), 'year.due': input.startsOn ? `${MONTHS[m - 1]} ${y + n}` : '' }));
    }
  }
  if (missing.size) throw new WarrantyFieldsMissing([...missing]);
  return lines.join('\n');
}
