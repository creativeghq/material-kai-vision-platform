import { FINANCE_BASE, FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { isAgingRowOverdue } from '@/modules/finance/services/agingLedger';
import { formatMoney, type AgingRow } from '@/modules/finance/services/financeService';

export type Side = 'in' | 'out';
export interface OpenRow { side: Side; r: AgingRow; due: string | null; late: boolean }

export const whole = (n: number, currency: string) => formatMoney(n, currency, { decimals: 0, maxDecimals: 0 });
const dueOf = (r: AgingRow) => (r.effective_due_at ?? r.due_at)?.slice(0, 10) ?? null;
export const whoOf = (o: OpenRow) => o.r.party_name || o.r.description || (o.side === 'in' ? 'Customer' : 'Supplier');
export const lateText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'} late`;

export const docOf = ({ side, r }: OpenRow) => {
  if (r.entry_kind === 'order') return `Order ${r.description ?? ''}`.trim();
  if (r.entry_kind === 'opening_balance') return 'Opening balance';
  const number = side === 'in' ? r.internal_number : r.supplier_bill_number;
  return number || (side === 'in' ? 'Invoice' : 'Bill');
};

export const hrefOf = ({ side, r }: OpenRow) => {
  if (r.entry_kind === 'order') return `${FINANCE_BASE}/orders/${r.id}`;
  if (side === 'out') return financeTabUrl(FINANCE_TAB.payables);
  if (r.entry_kind === 'opening_balance') {
    return r.party_id ? `${FINANCE_BASE}?tab=parties&party=${r.party_type}:${r.party_id}` : financeTabUrl(FINANCE_TAB.receivables);
  }
  return `${FINANCE_BASE}/invoices/${r.id}`;
};

export const openRows = (ar: AgingRow[], ap: AgingRow[]): OpenRow[] => {
  const build = (side: Side) => (r: AgingRow): OpenRow => ({ side, r, due: dueOf(r), late: isAgingRowOverdue(r) });
  return [...ar.filter((r) => r.entry_kind !== 'credit').map(build('in')), ...ap.map(build('out'))]
    .filter((o) => Number(o.r.amount_due) > 0)
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
};
