import { toLocalISODate } from '@/utils/datetime';

/** The periods a report, export or dashboard can be read over. */
export type ReportPeriod = 'this_month' | 'last_month' | 'last_quarter' | 'ytd' | 'last_year' | 'custom';

export const REPORT_PERIOD_LABEL: Record<ReportPeriod, string> = {
  this_month: 'This Month',
  last_month: 'Last Month',
  last_quarter: 'Last 3 Months',
  ytd: 'Year to Date',
  last_year: 'Last Year',
  custom: 'Custom Range',
};

/** Same day `months` earlier, clamped to that month's last day: 31 May minus 3 is 28 February, not 3 March. */
function monthsBefore(day: Date, months: number): Date {
  const lastDay = new Date(day.getFullYear(), day.getMonth() - months + 1, 0).getDate();
  return new Date(day.getFullYear(), day.getMonth() - months, Math.min(day.getDate(), lastDay));
}

/** Inclusive local calendar days. `custom` starts as today; the caller holds the picked dates. */
export function rangeForPeriod(period: ReportPeriod, today: Date = new Date()): { from: string; to: string } {
  const year = today.getFullYear();
  const month = today.getMonth();
  const days = (from: Date, to: Date) => ({ from: toLocalISODate(from), to: toLocalISODate(to) });
  switch (period) {
    case 'this_month': return days(new Date(year, month, 1), today);
    case 'last_month': return days(new Date(year, month - 1, 1), new Date(year, month, 0));
    case 'last_quarter': return days(monthsBefore(today, 3), today);
    case 'ytd': return days(new Date(year, 0, 1), today);
    case 'last_year': return days(new Date(year - 1, 0, 1), new Date(year - 1, 11, 31));
    default: return days(today, today);
  }
}
