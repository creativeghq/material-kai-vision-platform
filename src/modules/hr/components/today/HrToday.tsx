import React from 'react';
import { Briefcase, CalendarDays, CalendarOff, ClipboardList, HelpCircle, Plane, UserCheck, Users } from 'lucide-react';

import { HubMosaicNumber } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { InfoHint } from '@/components/core/ui/info-hint';
import { cn } from '@/lib/utils';
import { todayLocalISO } from '@/utils/datetime';
import type { HrAnalytics } from '../../services/hrService';
import { countOf, longDay, type Day, type Presence } from './days';

const TILE: Record<Presence, string> = {
  in: 'bg-primary',
  asked: 'bg-[repeating-linear-gradient(135deg,hsl(var(--primary))_0_2px,transparent_2px_4px)] ring-1 ring-inset ring-primary',
  off: 'bg-[hsl(var(--track-strong))]',
};
const LEGEND: { kind: Presence; label: string }[] = [{ kind: 'in', label: 'expected in' }, { kind: 'asked', label: 'asked for the day off' }, { kind: 'off', label: 'off' }];
const MAX_TILES = 12;
const SHOWN = 5;
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function headline(today: Day, pending: number, headcount: number): string {
  const ask = pending > 0 ? `${pending} ${pending === 1 ? 'request needs' : 'requests need'} your answer` : null;
  if (headcount === 0) return 'Nobody is on the roster yet';
  if (today.people.length === 0) return ask ? `Nobody is expected in today, and ${ask}` : 'Nobody is expected in today';
  const off = countOf(today, 'off');
  const first = `${off === 0 ? '' : `${countOf(today, 'in', 'asked')} of `}${people(today.people.length)} ${today.people.length === 1 ? 'is' : 'are'} expected in today`;
  return ask ? `${first}, and ${ask}` : first;
}

const Fact: React.FC<{ icon: typeof Users; label: string; value: number; note?: string; help: string }> = ({ icon: Icon, label, value, note, help }) => (
  <div className="flex min-h-[3.25rem] items-center gap-3 border-b border-hairline py-1.5">
    <Icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-primary" />
    <dt className="flex min-w-0 flex-1 items-center gap-1.5 text-base">{label}<InfoHint text={help} label={label} /></dt>
    <dd className="text-right"><span className="text-xl font-medium tabular-nums">{value}</span>{note && <span className="ml-1.5 text-sm text-muted-foreground">{note}</span>}</dd>
  </div>
);

export const HrToday: React.FC<{
  data: HrAnalytics;
  days: Day[];
  pending: number;
  unplanned: number;
  schedulesFailed: boolean;
  onTab: (tab: string) => void;
}> = ({ data, days, pending, unplanned, schedulesFailed, onTab }) => {
  const [picked, setPicked] = React.useState<string | null>(null);
  const today = days[0];
  const day = days.find((d) => d.date === picked) ?? days.find((d) => d.people.length > 0) ?? today;
  const tall = Math.max(1, ...days.map((d) => d.people.length));
  const step = Math.ceil(tall / MAX_TILES);
  const tileHeight = Math.min(28, Math.floor(260 / Math.ceil(tall / step)) - 3);
  const inn = countOf(day, 'in', 'asked');
  const away = day.people.filter((p) => p.presence !== 'in');
  const listed = (away.length > 0 ? away : day.people).slice(0, SHOWN);
  const left = (away.length > 0 ? away : day.people).length - listed.length;
  const planned = days.some((d) => d.people.length > 0);
  const missing = [
    unplanned > 0 && `${people(unplanned)} with no working days set`,
    schedulesFailed && 'saved schedules, which could not be loaded, so the working days on each record are used',
  ].filter(Boolean);

  return (
    <div className="page-head space-y-7">
      <div className="flex flex-wrap items-start gap-x-14 gap-y-7">
        <div className="min-w-0 flex-[1.7_1_min(32rem,100%)]">
          <h1 className="mb-[1.625rem] max-w-[17em] text-balance text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-[-0.035em]">
            {headline(today, pending, data.headcount)}
          </h1>
          <HubMosaicNumber value={String(planned ? inn : data.headcount)} className="max-w-[500px]" />
          <p className="mt-4 text-base text-muted-foreground">
            {planned
              ? `${inn === 1 ? 'Person' : 'People'} expected in ${day.date === todayLocalISO() ? 'today' : `on ${longDay(day.date)}`}, out of ${day.people.length} with a shift.`
              : `${data.headcount === 1 ? 'Person' : 'People'} on the roster. No working days are set, so the days ahead cannot be shown.`}
          </p>
        </div>
        <dl className="min-w-0 flex-[1_1_min(21rem,100%)]">
          <Fact icon={Users} label="Headcount" value={data.headcount} help="Everyone currently employed: active staff plus people on leave. People who have left (terminated) are not counted." />
          <Fact icon={UserCheck} label="Active" value={data.active} help="Employees on the roster whose status is active." />
          <Fact icon={CalendarOff} label="On Leave Today" value={data.on_leave_today} help="Employees with an approved absence of any type covering today's date." />
          <Fact icon={Briefcase} label="Open Positions" value={data.open_positions} help="Job postings whose status is open." />
          <Fact icon={ClipboardList} label="Onboarding Tasks" value={data.onboarding_pending} note="pending" help="Onboarding tasks across all new starters that are still pending." />
          <Fact icon={Plane} label="Absence Days" value={data.total_absence_days} note="this year" help="Working days (Monday to Friday, public holidays not excluded) of approved absence of every type, for all employees, in the current calendar year. An absence that crosses 1 January counts only its days inside this year. Pending and rejected requests are not counted." />
        </dl>
      </div>

      <div className="flex flex-wrap items-stretch gap-5">
        <section aria-label="The next two weeks" className="flex min-w-0 flex-[3_1_min(38rem,100%)] flex-col rounded-[1.5rem] border border-hairline bg-card px-[1.375rem] pb-3.5 pt-[1.375rem]">
          <div className="mb-2.5 flex flex-wrap items-center gap-x-[1.375rem] gap-y-2 text-sm text-muted-foreground">
            <h2 className="flex flex-[1_1_16rem] items-center gap-2.5 text-lg font-medium text-foreground">
              <CalendarDays aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />Two weeks ahead, one tile per {step === 1 ? 'person' : `${step} people`}
            </h2>
            {LEGEND.map((l) => (
              <span key={l.kind} className="inline-flex items-center gap-1.5"><i aria-hidden="true" className={cn('h-[9px] w-[13px] rounded-[1px]', TILE[l.kind])} />{l.label}</span>
            ))}
          </div>
          <div className="flex flex-1 flex-col justify-end overflow-x-auto">
            <div className="grid min-w-[620px] grid-cols-[repeat(14,minmax(0,1fr))]">
              {days.map((d) => {
                const tiles = (['off', 'asked', 'in'] as const).flatMap((kind) => Array.from({ length: Math.ceil(countOf(d, kind) / step) }, (_, i) => ({ kind, i })));
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => setPicked(d.date)}
                    aria-pressed={d === day}
                    aria-label={`${longDay(d.date)}: ${d.people.length === 0 ? 'nobody expected' : `${countOf(d, 'in', 'asked')} of ${d.people.length} expected in`}`}
                    className={cn('flex min-h-[13rem] flex-col items-stretch justify-end rounded-[10px] px-1.5 pb-2.5 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', d === day ? 'bg-[hsl(var(--accent-soft))]' : 'hover:bg-surface-hover')}
                  >
                    <span className="flex flex-col gap-[3px]">
                      {tiles.map((t) => <span key={`${t.kind}-${t.i}`} className={cn('rounded-[1px]', TILE[t.kind])} style={{ height: tileHeight }} />)}
                    </span>
                    <span className="-mx-1.5 my-1.5 h-px bg-[hsl(var(--track-strong))]" />
                    <span className="whitespace-nowrap text-center text-xs text-muted-foreground">{d.weekday} {d.number}</span>
                    <span className="text-center text-sm font-semibold tabular-nums">{d.people.length === 0 ? '—' : countOf(d, 'in', 'asked')}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {missing.length > 0 && <p className="mt-2 text-sm text-muted-foreground">Not in the chart: {missing.join(', ')}.</p>}
        </section>

        <section aria-live="polite" className="on-photo flex min-w-0 flex-[1_1_min(17rem,100%)] flex-col gap-3.5 rounded-[1.5rem] bg-[hsl(var(--notice))] p-6 text-white">
          <h2 className="flex items-center gap-2.5 text-xl font-medium">
            <CalendarDays aria-hidden="true" className="h-5 w-5 shrink-0 text-[hsl(var(--on-photo-accent))]" />{longDay(day.date)}
          </h2>
          {day.people.length === 0
            ? <p className="text-sm text-white/80">Nobody is expected in on this day.</p>
            : away.length === 0 && <p className="text-sm text-white/80">Nobody is off.</p>}
          <ul>
            {listed.map((p) => {
              const Icon = p.presence === 'in' ? UserCheck : p.presence === 'off' ? Plane : HelpCircle;
              return (
                <li key={p.employee.id} className="flex items-center gap-3 border-b border-[hsl(var(--on-photo-track))] py-3">
                  <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[hsl(var(--on-photo-track))]"><Icon className="h-[18px] w-[18px]" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base text-white">{p.name}</span>
                    <span className="block truncate text-sm text-white/80">{p.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          {left > 0 && <p className="text-sm text-white/80">And {left} more.</p>}
          <div className="mt-auto rounded-xs bg-[hsl(var(--on-photo-track))] px-[1.125rem] py-4">
            <p className="flex items-center gap-2 text-sm text-white"><UserCheck aria-hidden="true" className="h-4 w-4" />Expected in</p>
            <p className="text-[1.875rem] font-medium leading-tight tracking-tight tabular-nums text-white">{inn} of {day.people.length}</p>
          </div>
          <dl className="space-y-1">
            {([['Off', countOf(day, 'off')], ['Asked for the day off', countOf(day, 'asked')]] as const).map(([label, n]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-sm text-white/80">{label}</dt>
                <dd className="text-xl font-medium tabular-nums text-white">{n}</dd>
              </div>
            ))}
          </dl>
          <Button variant="outline" size="sm" className="self-start border-white/30 text-white hover:bg-white/10 hover:text-white" onClick={() => onTab('timeoff')}><Plane className="h-4 w-4" />Open time off</Button>
        </section>
      </div>
    </div>
  );
};

