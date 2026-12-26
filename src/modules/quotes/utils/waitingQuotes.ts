import { formatMoney } from '@/utils/decimal';
import type { QuoteWithItems } from '../services/QuotesService';

const DAY = 86_400_000;

export const wholeMoney = (n: number, currency?: string | null) =>
  formatMoney(n, currency || 'EUR', { decimals: 0, maxDecimals: 0 });

/** "in 2 days" for a quote still waiting on the customer that runs out within three days. */
export function expiresSoon(q: Pick<QuoteWithItems, 'status' | 'expires_at'>): string | null {
  if ((q.status !== 'submitted' && q.status !== 'quoted') || !q.expires_at) return null;
  const left = (new Date(q.expires_at).getTime() - Date.now()) / DAY;
  if (left <= 0 || left > 3) return null;
  return left <= 1 ? 'within a day' : `in ${Math.ceil(left)} days`;
}
