export type AnalyticsLogRow = { status: string; cost: number | string | null; currency: string | null; created_at: string };

export function parseRangeBound(value: unknown, isEnd: boolean): Date | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T${isEnd ? '23:59:59.999' : '00:00:00.000'}Z`);
  return new Date(value);
}

function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

export function summariseMessagingLogs(rows: AnalyticsLogRow[], timeZone: string) {
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = new Map<string, { date: string; total_sent: number; total_delivered: number; total_read: number; total_failed: number; cost: number; priced: number }>();
  const byStatus: Record<string, number> = {};
  const currencies = new Set<string>();
  let delivered = 0, read = 0, failed = 0, cost = 0, priced = 0;

  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    const date = dayOf.format(new Date(r.created_at));
    const day = days.get(date) ?? { date, total_sent: 0, total_delivered: 0, total_read: 0, total_failed: 0, cost: 0, priced: 0 };
    days.set(date, day);
    day.total_sent++;
    if (r.status === 'delivered' || r.status === 'read') { delivered++; day.total_delivered++; }
    if (r.status === 'read') { read++; day.total_read++; }
    if (r.status === 'failed') { failed++; day.total_failed++; }
    const c = r.cost == null ? NaN : Number(r.cost);
    if (Number.isFinite(c)) {
      cost += c; priced++; day.cost += c; day.priced++;
      currencies.add((r.currency || 'USD').toUpperCase());
    }
  }

  const sent = rows.length;
  const mixed = currencies.size > 1;
  let costNote: string | null = null;
  if (sent === 0) costNote = 'Nothing was sent in this period.';
  else if (priced === 0) costNote = 'The messaging provider does not report a per-message price, so no cost is recorded for these messages.';
  else if (mixed) costNote = `Messages are priced in more than one currency (${[...currencies].join(', ')}), so they are not added together.`;
  else if (priced < sent) costNote = `Only ${priced} of ${sent} messages carry a price; the total covers those.`;

  return {
    total: sent,
    totalSent: sent,
    totalDelivered: delivered,
    totalRead: read,
    totalFailed: failed,
    deliveryRate: percentOf(delivered, sent),
    readRate: percentOf(read, delivered),
    failureRate: percentOf(failed, sent),
    byStatus,
    totalCost: priced > 0 && !mixed ? Math.round(cost * 10000) / 10000 : null,
    costCurrency: priced > 0 && !mixed ? [...currencies][0] : null,
    pricedCount: priced,
    costNote,
    dailyData: [...days.values()]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(({ cost: dayCost, priced: dayPriced, ...d }) => ({ ...d, total_cost: dayPriced > 0 && !mixed ? Math.round(dayCost * 10000) / 10000 : null })),
  };
}
