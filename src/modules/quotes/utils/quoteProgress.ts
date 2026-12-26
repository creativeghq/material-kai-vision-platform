/** One row of `get_quote_progress` — what happened after a quote was accepted. SQL derives it. */
export interface QuoteProgress {
  quote_id: string;
  order_id: string | null;
  order_number: string | null;
  order_status: string | null;
  lines: number;
  lines_delivered: number;
  last_delivery_on: string | null;
  currency: string | null;
  total: number | null;
  settled: number | null;
  outstanding: number | null;
  payment_status: 'unpaid' | 'partial' | 'paid' | null;
  stage: QuoteProgressStage;
}

export type QuoteProgressStage =
  | 'no_order' | 'order_pending' | 'order_confirmed' | 'partially_delivered'
  | 'delivered' | 'completed' | 'cancelled';

type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export const QUOTE_PROGRESS_STAGE: Record<QuoteProgressStage, { label: string; customerLabel: string; tone: Tone }> = {
  no_order: { label: 'Accepted — No Order', customerLabel: 'Accepted', tone: 'warning' },
  order_pending: { label: 'Pre-Order', customerLabel: 'Being Prepared', tone: 'neutral' },
  order_confirmed: { label: 'Order Confirmed', customerLabel: 'Order Confirmed', tone: 'info' },
  partially_delivered: { label: 'Partially Delivered', customerLabel: 'Partially Delivered', tone: 'info' },
  delivered: { label: 'Delivered — Awaiting Payment', customerLabel: 'Delivered', tone: 'warning' },
  completed: { label: 'Completed', customerLabel: 'Completed', tone: 'success' },
  cancelled: { label: 'Cancelled', customerLabel: 'Cancelled', tone: 'error' },
};

export const PAYMENT_STATUS_LABEL: Record<'unpaid' | 'partial' | 'paid', { label: string; tone: Tone }> = {
  unpaid: { label: 'Unpaid', tone: 'neutral' },
  partial: { label: 'Partly Paid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
};

/** An unknown stage fails closed to a neutral tag rather than rendering as a known one. */
export function quoteProgressStage(stage: string | null | undefined) {
  return (stage && QUOTE_PROGRESS_STAGE[stage as QuoteProgressStage])
    || { label: 'Unknown', customerLabel: 'In Progress', tone: 'neutral' as Tone };
}

export function deliveryLabel(p: Pick<QuoteProgress, 'lines' | 'lines_delivered'>): string {
  if (p.lines === 0) return '—';
  if (p.lines_delivered >= p.lines) return 'All delivered';
  if (p.lines_delivered === 0) return 'Not delivered yet';
  return `${p.lines_delivered} of ${p.lines} lines delivered`;
}
