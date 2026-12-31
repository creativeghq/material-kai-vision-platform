import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import type { TaxObligationRow } from '@/modules/finance/services/taxObligationsService';
import type { PlannedPayment } from '@/modules/finance/services/finance/types/planning';
import { formatDate, toLocalISODate } from '@/utils/datetime';
import { docOf, hrefOf, whoOf, type OpenRow } from './openRows';

export type TileKind = 'in' | 'order' | 'out' | 'tax';
export interface WeekItem { key: string; kind: TileKind; who: string; detail: string; amount: number; to: string }
export interface Week { start: string; label: string; items: WeekItem[] }

const WEEKS = 13;

const addDays = (day: string, days: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return toLocalISODate(new Date(y, m - 1, d + days));
};
export const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** Planned payments that are not the plan for a bill, an invoice or a tax already counted elsewhere. */
export const ownPlanned = (planned: PlannedPayment[]) =>
  planned.filter((p) => !p.supplier_bill_id && !p.invoice_id && p.category !== 'tax' && p.category !== 'social_security');

export function buildWeeks(rows: OpenRow[], taxes: TaxObligationRow[], planned: PlannedPayment[], currency: string): Week[] {
  const now = new Date();
  const monday = addDays(toLocalISODate(now), -((now.getDay() + 6) % 7));
  const weeks: Week[] = Array.from({ length: WEEKS }, (_, i) => {
    const start = addDays(monday, i * 7);
    return { start, label: dayLabel(start), items: [] };
  });
  const end = addDays(monday, WEEKS * 7);
  const put = (day: string, item: WeekItem) => {
    if (day < monday || day >= end) return;
    [...weeks].reverse().find((w) => w.start <= day)?.items.push(item);
  };
  for (const o of rows) {
    if (o.late || !o.due || (o.r.currency || 'EUR') !== currency) continue;
    const day = o.due;
    put(day, {
      key: `${o.side}-${o.r.entry_kind}-${o.r.id}`,
      kind: o.side === 'out' ? 'out' : o.r.entry_kind === 'order' ? 'order' : 'in',
      who: whoOf(o), detail: `${docOf(o)}, ${formatDate(day)}`, amount: Number(o.r.amount_due), to: hrefOf(o),
    });
  }
  for (const t of taxes) {
    if (t.status !== 'planned' || t.currency !== currency) continue;
    const day = t.due_on.slice(0, 10);
    put(day, {
      key: `tax-${t.id ?? t.title}-${t.due_on}`, kind: 'tax', who: t.title, detail: `Tax, ${formatDate(day)}`,
      amount: Number(t.amount), to: `${financeTabUrl(FINANCE_TAB.planning)}&pane=taxes`,
    });
  }
  const today = toLocalISODate(now);
  for (const p of ownPlanned(planned)) {
    if (p.scheduled_for < today || p.currency !== currency) continue;
    put(p.scheduled_for, {
      key: `planned-${p.id}`, kind: p.direction, who: p.title, detail: `Planned, ${formatDate(p.scheduled_for)}`,
      amount: Number(p.amount), to: financeTabUrl(FINANCE_TAB.planning),
    });
  }
  return weeks;
}

export const sumOf = (items: WeekItem[], kinds: TileKind[]) => items.filter((i) => kinds.includes(i.kind)).reduce((n, i) => n + i.amount, 0);
export const isIn = (i: WeekItem) => i.kind === 'in' || i.kind === 'order';

/** The bank balance at each week's end if every dated document is paid on its due date. */
export function weekEnds(weeks: Week[], bank: number): number[] {
  let running = bank;
  return weeks.map((w) => { for (const i of w.items) running += isIn(i) ? i.amount : -i.amount; return running; });
}

/** The smallest round step that keeps the tallest column at ten tiles or fewer. */
export function tileStep(weeks: Week[]): number {
  const tallest = Math.max(...weeks.map((w) => Math.max(sumOf(w.items, ['in', 'order']), sumOf(w.items, ['out', 'tax']))), 1);
  const raw = tallest / 10;
  const power = 10 ** Math.floor(Math.log10(raw));
  return Math.max(([1, 2, 3, 5, 10].find((m) => m * power >= raw) ?? 10) * power, 1);
}
