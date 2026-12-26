import { formatMoney } from '@/utils/decimal';
import type { PropertyListItem } from '../services/realEstateService';

const RENT = new Set(['rent', 'short_let']);
const ON_MARKET = new Set(['active', 'under_offer']);

export const isRental = (r: PropertyListItem) => RENT.has(r.transaction_type);
export const isOnMarket = (r: PropertyListItem) => ON_MARKET.has(r.listing_status);
export const whole = (n: number, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0, maxDecimals: 0 });
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface CurrencyTotal { currency: string; total: number; n: number }

/** One total per currency, largest first. Currencies are never added together. */
export function totalsByCurrency<T>(rows: T[], amount: (r: T) => number | null, currency: (r: T) => string | null): CurrencyTotal[] {
  const by = new Map<string, CurrencyTotal>();
  for (const r of rows) {
    const value = amount(r);
    if (value == null) continue;
    const ccy = currency(r) || 'EUR';
    const at = by.get(ccy) ?? { currency: ccy, total: 0, n: 0 };
    by.set(ccy, { currency: ccy, total: at.total + Number(value), n: at.n + 1 });
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}

/** What the listings for sale on the market ask in total. */
export const askingTotals = (rows: PropertyListItem[]) =>
  totalsByCurrency(rows.filter((r) => !isRental(r) && isOnMarket(r)), (r) => r.price, (r) => r.currency);
