import { formatMoney } from '@/utils/decimal';

export const flightDuration = (m: number | null) => (m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);

/** A fare we could not read as amount + currency shows the provider's own text, not a blank. */
export const flightPrice = (o: { price: number | null; currency: string | null; price_raw?: string | null }) =>
  (o.price != null && o.currency ? formatMoney(o.price, o.currency) : o.price_raw ? `${o.price_raw} (currency unconfirmed)` : '—');
