interface PayAmounts { total: number; amount_due: number; min_amount: number; deposit_pct: number | null; deposit_amount: number | null }

export interface AmountChoice { key: string; pct: number | null; amount: number }

const cents = (n: number) => Math.round(n * 100) / 100;

/** The seller set a smallest part payment, and nothing has been paid yet. */
export const partPaymentAllowed = (i: PayAmounts): boolean => i.min_amount < i.amount_due - 0.005;

/** The part payment the seller accepts, then the round shares above it, then the full balance. */
export function amountChoices(i: PayAmounts): AmountChoice[] {
  const full = { key: 'full', pct: null, amount: i.amount_due };
  if (!partPaymentAllowed(i)) return [full];
  const min = i.deposit_amount ?? i.min_amount;
  const shares = [50, 75]
    .map((pct) => ({ key: `p${pct}`, pct, amount: cents((i.total * pct) / 100) }))
    .filter((c) => c.amount > min + 0.005 && c.amount < i.amount_due - 0.005);
  return [{ key: 'deposit', pct: i.deposit_pct, amount: min }, ...shares.slice(0, 1), full];
}

export const pctLabel = (pct: number): string => `${Math.round(pct * 100) / 100}%`;

/** The stored percentage that gives back exactly this amount of this total. */
export const pctOfAmount = (amount: number, total: number): number | null =>
  total > 0 && amount > 0 && amount <= total ? Math.round((amount / total) * 100 * 1e6) / 1e6 : null;
