/**
 * Overtime pay is priced from APPROVED rows only, at rates the workspace set — never a default.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { priceOvertime, hourlyBase, type OvertimeRow } from '../../supabase/functions/hr-api/overtime-pay.ts';

const hourly = { pay_basis: 'hourly', hourly_rate: 10, monthly_salary: null, weekly_hours: 40 };
const monthly = { pay_basis: 'monthly', hourly_rate: null, monthly_salary: 1000, weekly_hours: 40 };
const RATES = { additional_work: 20, overtime: 40, night: 25, sunday_holiday: 75 };

const row = (over: Partial<OvertimeRow> = {}): OvertimeRow => ({
  id: 'ot-1', employee_id: 'e1', work_date: '2026-07-08', start_time: '17:00', end_time: '19:00',
  hours: 2, kind: 'overtime', on_public_holiday: false, approved_at: '2026-07-09T10:00:00Z', ...over,
});

describe('only approved overtime is paid', () => {
  it('ignores a row with no approval', () => {
    const r = priceOvertime(hourly, [row({ approved_at: null })], RATES, null);
    expect(r).toEqual({ ok: true, hours: 0, pay: 0, lines: [] });
  });

  it('does not refuse over a missing rate when nothing is approved', () => {
    const r = priceOvertime(hourly, [row({ approved_at: null })], {}, null);
    expect(r.ok).toBe(true);
  });

  it('prices an approved row at hourly base x (1 + premium)', () => {
    const r = priceOvertime(hourly, [row(), row({ id: 'ot-2', approved_at: null })], RATES, null);
    expect(r.ok && r.pay).toBe(28);
    expect(r.ok && r.lines.map((l) => l.overtime_id)).toEqual(['ot-1']);
  });

  it('stacks the night and Sunday premia on the hours they apply to', () => {
    const r = priceOvertime(hourly, [row({ work_date: '2026-07-05', start_time: '21:00', end_time: '23:00', kind: 'additional_work' })], RATES, null);
    expect(r.ok && r.pay).toBe(2 * 10 * 1.2 + 1 * 10 * 0.25 + 2 * 10 * 0.75);
  });
});

describe('a missing setting refuses, naming it', () => {
  it('refuses a kind with no premium set', () => {
    const r = priceOvertime(hourly, [row()], { additional_work: 20 }, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual([expect.objectContaining({ setting: 'overtime_rate', kind: 'overtime' })]);
  });

  it('refuses a NULL premium exactly like an absent one', () => {
    const r = priceOvertime(hourly, [row()], { overtime: null }, null);
    expect(r.ok).toBe(false);
  });

  it('refuses an approved row with no kind', () => {
    const r = priceOvertime(hourly, [row({ kind: null })], RATES, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0].setting).toBe('overtime_entry');
  });

  it('refuses night hours when the night premium is not set', () => {
    const r = priceOvertime(hourly, [row({ start_time: '21:00', end_time: '23:00' })], { overtime: 40 }, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => p.kind)).toContain('night');
  });

  it('refuses a monthly employee when the weeks-per-month divisor is not set', () => {
    const r = priceOvertime(monthly, [row()], RATES, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0].setting).toBe('hourly_base_weeks_per_month');
  });

  it('derives a monthly hourly base from the stored divisor', () => {
    const b = hourlyBase(monthly, 4);
    expect(b.ok && b.base).toBe(1000 / 160);
  });
});

describe('the payroll run uses the pricing and refuses instead of paying 0', () => {
  const src = stripComments(readFileSync(join(__dirname, '..', '..', 'supabase', 'functions', 'hr-api', 'expansion.ts'), 'utf8'));
  const run = src.slice(src.indexOf("case 'create-payroll-run'"), src.indexOf("case 'get-payroll-run'"));

  it('reads only approved overtime and prices it', () => {
    expect(run).toMatch(/\.not\('approved_at', 'is', null\)/);
    expect(run).toMatch(/priceOvertime\(/);
  });

  it('adds overtime into gross before the statutory breakdown', () => {
    expect(run.indexOf('d.gross + ot.pay')).toBeGreaterThan(-1);
    expect(run.indexOf('d.gross + ot.pay')).toBeLessThan(run.indexOf('computePayroll('));
  });

  it('replaces a draft only when asked to, inside the one create call', () => {
    expect(run).toMatch(/p_replace_draft: body\?\.replace_draft === true/);
  });

  it('refuses the run before creating it', () => {
    expect(run).toMatch(/code: 'overtime_unpriced'/);
    expect(run.indexOf("'overtime_unpriced'")).toBeLessThan(run.indexOf("rpc('hr_create_payroll_run'"));
  });
});
