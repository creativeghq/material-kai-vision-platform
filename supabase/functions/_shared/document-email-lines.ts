import type { DbClient } from './supabase-client.ts';
import { escapeHtml } from './html.ts';
import { formatMoney } from './money.ts';
import { unitFromMydataCode, unitSuffix } from './units.generated.ts';

export type LinesOf = 'invoice' | 'credit_note' | 'delivery_note' | 'order' | 'quote';
export interface EmailLine { name: string; quantity: string; amount: number | null }

const SOURCE: Record<LinesOf, { table: string; fk: string; columns: string; order: string }> = {
  invoice: { table: 'invoice_items', fk: 'invoice_id', columns: 'description, quantity, unit, measurement_unit_code, net_value', order: 'added_at' },
  credit_note: { table: 'credit_note_items', fk: 'credit_note_id', columns: 'description, quantity, unit, net_value', order: 'created_at' },
  delivery_note: { table: 'delivery_note_items', fk: 'delivery_note_id', columns: 'description, quantity, unit', order: 'created_at' },
  order: { table: 'order_items', fk: 'order_id', columns: 'description, quantity, measurement_unit_code, net_value', order: 'sort_order' },
  quote: { table: 'quote_items', fk: 'quote_id', columns: 'custom_product_name, quantity, custom_unit, line_total, product:products(name)', order: 'added_at' },
};
const MAX_LINES = 8;

interface Row {
  description?: string | null; custom_product_name?: string | null; product?: { name?: string | null } | null;
  quantity?: number | null; unit?: string | null; custom_unit?: string | null; measurement_unit_code?: number | null;
  net_value?: number | null; line_total?: number | null;
}

export async function loadEmailLines(db: DbClient, kind: LinesOf, id: string): Promise<EmailLine[]> {
  const s = SOURCE[kind];
  const { data, error } = await db.from(s.table).select(s.columns).eq(s.fk, id).order(s.order);
  if (error) {
    console.warn(`[document-email-lines] ${kind} lines skipped:`, error.message);
    return [];
  }
  return ((data ?? []) as unknown as Row[]).map((r) => {
    const unit = r.unit ?? r.custom_unit ?? unitFromMydataCode(r.measurement_unit_code);
    const amount = r.net_value ?? r.line_total;
    return {
      name: (r.custom_product_name || r.product?.name || r.description || 'Item').split('\n')[0].slice(0, 120),
      quantity: r.quantity == null ? '' : `${Number(r.quantity)}${unit ? ` ${unitSuffix(unit)}` : ''}`,
      amount: amount == null ? null : Number(amount),
    };
  });
}

export interface EmailTotals { net?: number | null; vat?: number | null; otherTaxes?: number | null; total: number }

const agree = (a: number, b: number) => Math.abs(a - b) <= 0.02;

/** Amounts and the breakdown are printed only when they add up to the stored total. */
export function emailLinesHtml(lines: EmailLine[], currency: string, totals?: EmailTotals): string {
  if (lines.length === 0) return '';
  const money = (n: number) => escapeHtml(formatMoney(n, currency));
  const net = totals?.net == null ? null : Number(totals.net);
  const priced = net != null && lines.every((l) => l.amount != null)
    && agree(lines.reduce((sum, l) => sum + l.amount!, 0), net);
  const row = (a: string, b: string, c: string) =>
    `<tr><td>${a}</td><td class="mk-num">${b}</td>${priced ? `<td class="mk-num">${c}</td>` : ''}</tr>`;

  const body = lines.slice(0, MAX_LINES).map((l) => row(escapeHtml(l.name), escapeHtml(l.quantity), priced ? money(l.amount!) : ''));
  const more = lines.length - MAX_LINES;
  if (more > 0) body.push(row(`<span class="mk-muted">and ${more} more in the full document</span>`, '', ''));
  if (priced && totals) {
    const vat = Number(totals.vat ?? 0);
    const other = Number(totals.otherTaxes ?? 0);
    if (agree(net! + vat + other, totals.total)) {
      body.push(row('Net', '', money(net!)));
      body.push(row('VAT', '', money(vat)));
      if (!agree(other, 0)) body.push(row('Other taxes', '', money(other)));
    }
    body.push(row('<strong>Total</strong>', '', `<strong>${money(totals.total)}</strong>`));
  }
  return `<table><tr><th>Item</th><th class="mk-num">Quantity</th>${priced ? '<th class="mk-num">Amount</th>' : ''}</tr>${body.join('')}</table>`;
}

export function emailDate(value: string | null | undefined): string {
  if (!value) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Athens' })
    .format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));
}
