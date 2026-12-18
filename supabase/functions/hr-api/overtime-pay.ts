/** Overtime pay: approved hr_overtime rows priced against the workspace's hr_overtime_rates. */
import { OVERTIME_RATE_LABELS, type OvertimeRateKind } from '../_shared/hrVocabulary.generated.ts';

export { OVERTIME_RATE_LABELS };

export type OvertimeRateKey = OvertimeRateKind;
export type OvertimeRates = Partial<Record<OvertimeRateKey, number | null>>;

export interface OvertimeRow {
  id: string;
  employee_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  hours: number | string | null;
  kind: string | null;
  on_public_holiday?: boolean | null;
  approved_at: string | null;
}

export interface OvertimeEmployee {
  pay_basis: string | null;
  hourly_rate: number | string | null;
  monthly_salary: number | string | null;
  weekly_hours: number | string | null;
}

export interface OvertimeLine {
  overtime_id: string;
  work_date: string;
  kind: string;
  hours: number;
  night_hours: number;
  sunday_holiday: boolean;
  hourly_base: number;
  premium_pct: number;
  night_premium_pct: number | null;
  sunday_holiday_premium_pct: number | null;
  amount: number;
}

/** A setting the run needs and does not have; `setting` names what to fill in. */
export interface OvertimeProblem {
  reason: string;
  setting: 'overtime_rate' | 'hourly_base_weeks_per_month' | 'employee' | 'overtime_entry';
  kind?: OvertimeRateKey;
  overtime_id?: string;
}

export type OvertimePricing =
  | { ok: true; hours: number; pay: number; lines: OvertimeLine[] }
  | { ok: false; problems: OvertimeProblem[] };

/** Night work is 22:00–06:00 under Greek labour law. */
const NIGHT_START_MIN = 22 * 60;
const NIGHT_END_MIN = 6 * 60;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const minutes = (t: string) => {
  const [h, m] = String(t).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

function nightHours(start: string, end: string): number {
  const s = minutes(start);
  const e = minutes(end);
  const overlap = (a: number, b: number) => Math.max(0, Math.min(e, b) - Math.max(s, a));
  return r2((overlap(0, NIGHT_END_MIN) + overlap(NIGHT_START_MIN, 24 * 60)) / 60);
}

function isSunday(date: string): boolean {
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).getUTCDay() === 0;
}

const rateOf = (rates: OvertimeRates, k: OvertimeRateKey): number | null => {
  const v = rates[k];
  return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v);
};

export function hourlyBase(
  e: OvertimeEmployee,
  weeksPerMonth: number | string | null | undefined,
): { ok: true; base: number } | { ok: false; problem: OvertimeProblem } {
  if (e.pay_basis === 'hourly') {
    const rate = Number(e.hourly_rate);
    if (!(rate > 0)) return { ok: false, problem: { setting: 'employee', reason: 'has no hourly rate' } };
    return { ok: true, base: rate };
  }
  const salary = Number(e.monthly_salary);
  const weekly = Number(e.weekly_hours);
  const weeks = weeksPerMonth === null || weeksPerMonth === undefined ? NaN : Number(weeksPerMonth);
  if (!(salary > 0)) return { ok: false, problem: { setting: 'employee', reason: 'has no monthly salary' } };
  if (!(weekly > 0)) return { ok: false, problem: { setting: 'employee', reason: 'has no weekly hours, so no hourly base can be derived' } };
  if (!(weeks > 0)) {
    return { ok: false, problem: { setting: 'hourly_base_weeks_per_month', reason: 'the hourly-base divisor (weeks per month) is not set in Payroll Settings' } };
  }
  return { ok: true, base: salary / (weekly * weeks) };
}

/** Price one employee's overtime for a period. Unapproved rows are ignored; any gap refuses. */
export function priceOvertime(
  e: OvertimeEmployee,
  rows: OvertimeRow[],
  rates: OvertimeRates,
  weeksPerMonth: number | string | null | undefined,
): OvertimePricing {
  const approved = rows.filter((r) => !!r.approved_at);
  if (!approved.length) return { ok: true, hours: 0, pay: 0, lines: [] };

  const problems: OvertimeProblem[] = [];
  const base = hourlyBase(e, weeksPerMonth);
  if (!base.ok) problems.push(base.problem);

  const lines: OvertimeLine[] = [];
  for (const row of approved) {
    const kind = row.kind as OvertimeRateKey | null;
    if (kind !== 'additional_work' && kind !== 'overtime') {
      problems.push({ setting: 'overtime_entry', overtime_id: row.id, reason: `overtime on ${row.work_date} has no kind (additional work or overtime)` });
      continue;
    }
    const premium = rateOf(rates, kind);
    if (premium === null) problems.push({ setting: 'overtime_rate', kind, reason: `no premium is set for ${OVERTIME_RATE_LABELS[kind]}` });
    const night = nightHours(row.start_time, row.end_time);
    const nightPremium = rateOf(rates, 'night');
    if (night > 0 && nightPremium === null) problems.push({ setting: 'overtime_rate', kind: 'night', reason: `no premium is set for ${OVERTIME_RATE_LABELS.night}` });
    const sundayHoliday = !!row.on_public_holiday || isSunday(row.work_date);
    const sundayPremium = rateOf(rates, 'sunday_holiday');
    if (sundayHoliday && sundayPremium === null) problems.push({ setting: 'overtime_rate', kind: 'sunday_holiday', reason: `no premium is set for ${OVERTIME_RATE_LABELS.sunday_holiday}` });
    if (!base.ok || premium === null) continue;

    const hours = Number(row.hours ?? 0);
    const amount = hours * base.base * (1 + premium / 100)
      + (night > 0 ? night * base.base * (nightPremium ?? 0) / 100 : 0)
      + (sundayHoliday ? hours * base.base * (sundayPremium ?? 0) / 100 : 0);
    lines.push({
      overtime_id: row.id, work_date: row.work_date, kind, hours, night_hours: night, sunday_holiday: sundayHoliday,
      hourly_base: r2(base.base), premium_pct: premium,
      night_premium_pct: night > 0 ? nightPremium : null,
      sunday_holiday_premium_pct: sundayHoliday ? sundayPremium : null,
      amount: r2(amount),
    });
  }

  if (problems.length) {
    const seen = new Set<string>();
    return { ok: false, problems: problems.filter((p) => !seen.has(p.reason) && !!seen.add(p.reason)) };
  }
  return {
    ok: true,
    hours: r2(lines.reduce((t, l) => t + l.hours, 0)),
    pay: r2(lines.reduce((t, l) => t + l.amount, 0)),
    lines,
  };
}
