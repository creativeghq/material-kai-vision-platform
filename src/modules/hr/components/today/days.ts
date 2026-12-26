import { fromLocalISODate, localISODateOffset } from '@/utils/datetime';
import { ABSENCE_TYPE_LABELS, type Absence, type Employee, type WorkSchedule } from '../../services/hrService';

export type Presence = 'in' | 'asked' | 'off';
export interface DayPerson { employee: Employee; name: string; presence: Presence; detail: string }
export interface Day { date: string; weekday: string; number: string; people: DayPerson[] }

export const DAYS = 14;
export const nameOf = (e: Employee) => e.contact?.name || [e.contact?.first_name, e.contact?.last_name].filter(Boolean).join(' ') || 'Unnamed';
export const longDay = (iso: string) => fromLocalISODate(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = (iso: string) => fromLocalISODate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const countOf = (d: Day, ...kinds: Presence[]) => d.people.filter((p) => kinds.includes(p.presence)).length;
export const onRoster = (e: Employee) => e.status !== 'terminated';

const covers = (a: Absence, day: string) => a.start_date <= day && a.end_date >= day;
const hours = (from?: string | null, to?: string | null) => (from && to ? `${from.slice(0, 5)} to ${to.slice(0, 5)}` : 'Expected in');

/** A schedule covering the day wins over the working days on the employee record. */
function shiftOn(e: Employee, day: string, schedules: WorkSchedule[]): string | null | undefined {
  const js = fromLocalISODate(day).getDay();
  const roster = schedules
    .filter((s) => s.employee_id === e.id && s.effective_from <= day && (!s.effective_to || s.effective_to >= day))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
  if (roster) {
    const shift = roster.details?.find((d) => d.date === day) ?? roster.details?.find((d) => !d.date && d.day === js);
    return shift && !shift.off ? hours(shift.start, shift.end) : null;
  }
  if (!e.work_days?.length) return undefined;
  return e.work_days.includes(js === 0 ? 7 : js) ? hours(e.work_start_time, e.work_end_time) : null;
}

export function buildDays(employees: Employee[], absences: Absence[], schedules: WorkSchedule[]): Day[] {
  const staff = employees.filter(onRoster);
  return Array.from({ length: DAYS }, (_, i) => {
    const date = localISODateOffset(i);
    const at = fromLocalISODate(date);
    const people = staff.flatMap((employee): DayPerson[] => {
      if ((employee.start_date && employee.start_date > date) || (employee.end_date && employee.end_date < date)) return [];
      const shift = shiftOn(employee, date, schedules);
      if (!shift) return [];
      const name = nameOf(employee);
      const mine = absences.filter((a) => a.employee_id === employee.id && covers(a, date));
      const off = mine.find((a) => a.status === 'approved');
      if (off) return [{ employee, name, presence: 'off', detail: `${ABSENCE_TYPE_LABELS[off.absence_type]}, until ${shortDay(off.end_date)}` }];
      if (employee.status === 'on_leave') return [{ employee, name, presence: 'off', detail: 'On leave' }];
      const asked = mine.find((a) => a.status === 'pending');
      if (asked) return [{ employee, name, presence: 'asked', detail: 'Asked for the day off, not answered' }];
      return [{ employee, name, presence: 'in', detail: shift }];
    });
    return { date, weekday: at.toLocaleDateString('en-GB', { weekday: 'short' }), number: String(at.getDate()), people };
  });
}

/** People whose record names no working days, so no day can say whether they are in. */
export const withoutPattern = (employees: Employee[], schedules: WorkSchedule[]) =>
  employees.filter((e) => onRoster(e) && !e.work_days?.length && !schedules.some((s) => s.employee_id === e.id));
