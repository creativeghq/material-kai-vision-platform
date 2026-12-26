import React from 'react';
import { Link } from 'react-router-dom';
import { AlarmClock, ArrowDownCircle, ArrowUpCircle, CalendarClock, CalendarDays, Landmark, LineChart, Scale, Wallet, type LucideIcon } from 'lucide-react';

import { HubIconTile, HubMosaicNumber } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { FINANCE_TAB } from '@/modules/finance/routes';
import { summarizeAging } from '@/modules/finance/services/agingLedger';
import type { AgingRow, BankAccountBalance } from '@/modules/finance/services/financeService';
import type { TaxObligations } from '@/modules/finance/services/taxObligationsService';
import { cn } from '@/lib/utils';
import { openRows, whole, whoOf } from './openRows';
import { HOLD_DAYS, addDays, buildWeeks, dayLabel, isIn, sumOf, tileStep, weekEnds, type TileKind, type Week } from './weeks';

const TILE: Record<TileKind, string> = {
  in: 'bg-primary',
  order: 'border-2 border-primary',
  out: 'bg-[hsl(var(--track-strong))]',
  tax: 'bg-[repeating-linear-gradient(135deg,hsl(var(--track-strong))_0_2px,transparent_2px_5px)]',
};
const LEGEND: Array<{ kind: TileKind; label: string }> = [
  { kind: 'in', label: 'In' }, { kind: 'order', label: 'In, not invoiced yet' }, { kind: 'out', label: 'Out' }, { kind: 'tax', label: 'Tax' },
];
const SHOWN = 4;

/** The page's spoken line. It makes no claim about bills when payables under-report. */
function headline(ar: AgingRow[], ap: AgingRow[], apIncomplete: boolean, below: Week | null): string {
  const inn = summarizeAging(ar);
  const out = summarizeAging(ap);
  if (below) return `Bills pass your bank balance in the week of ${below.label}.`;
  if (inn.overdueCount > 0) {
    if (inn.mixed) return `${inn.overdueCount} customer ${inn.overdueCount === 1 ? 'document is' : 'documents are'} late.`;
    return `${whole(inn.overdueTotal, inn.currency)} is late from your customers.`;
  }
  if (apIncomplete) return 'Finance';
  if (out.overdueCount > 0) return `${out.overdueCount} supplier ${out.overdueCount === 1 ? 'bill is' : 'bills are'} late.`;
  if (inn.openCount > 0) return inn.mixed ? 'Nothing is late.' : `Nothing is late. ${whole(inn.outstanding, inn.currency)} is still to come in.`;
  return out.openCount > 0 ? 'Nothing is late.' : 'Finance';
}

const WhatIfSwitch: React.FC<{ icon: LucideIcon; title: string; detail: string; on: boolean; onToggle: () => void }> = ({ icon, title, detail, on, onToggle }) => (
  <button type="button" role="switch" aria-checked={on} onClick={onToggle} className="flex w-full items-center gap-4 rounded-[1.125rem] bg-card px-[1.125rem] py-3.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <span aria-hidden="true" className={cn('relative block h-[26px] w-[46px] shrink-0 rounded-xs transition-colors', on ? 'bg-primary' : 'bg-[hsl(var(--track))]')}>
      <span className={cn('absolute top-[3px] h-5 w-5 rounded-[2px] bg-background transition-[left]', on ? 'left-[23px]' : 'left-[3px]')} />
    </span>
    <HubIconTile icon={icon} />
    <span className="min-w-0"><span className="block text-base font-medium">{title}</span><span className="block text-sm text-muted-foreground">{detail}</span></span>
  </button>
);

const Stack: React.FC<{ week: Week; kinds: [TileKind, TileKind]; step: number; up?: boolean }> = ({ week, kinds, step, up }) => (
  <span className={cn('flex gap-0.5', up ? 'h-[106px] flex-col-reverse' : 'h-28 flex-col')}>
    {kinds.flatMap((kind) => {
      const total = sumOf(week.items, [kind]);
      const count = total > 0 ? Math.max(1, Math.round(total / step)) : 0;
      return Array.from({ length: count }, (_, i) => <i key={`${kind}-${i}`} className={cn('h-2 shrink-0 rounded-[1px]', TILE[kind])} />);
    })}
  </span>
);

const BalanceLine: React.FC<{ bank: number; ends: number[] }> = ({ bank, ends }) => {
  const top = Math.max(bank, ...ends, 1);
  const bottom = Math.min(0, ...ends);
  const y = (v: number) => (124 - ((v - bottom) / (top - bottom)) * 118).toFixed(1);
  const line = `M0 ${y(bank)}L${ends.map((v, i) => `${i * 100 + 50} ${y(v)}`).join('L')}H1300`;
  return (
    <div className="relative h-[130px]">
      <svg viewBox="0 0 1300 130" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full">
        <path d={`${line}V130H0z`} className="fill-[hsl(var(--accent-soft))]" />
        <path d={line} fill="none" className="stroke-foreground" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {bottom < 0 && <path d={`M0 ${y(0)}H1300`} className="stroke-primary" strokeWidth="1.5" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />}
      </svg>
      <span className="absolute bottom-2 left-2 text-xs">In the bank if everything is paid on its due date</span>
    </div>
  );
};

/** The top of Finance: what the bank holds, what would change it, and the next thirteen weeks. */
export const FinanceCash: React.FC<{
  ar: AgingRow[];
  ap: AgingRow[];
  apIncomplete: boolean;
  balances: BankAccountBalance[];
  balancesFailed: boolean;
  tax: TaxObligations | null;
  taxFailed: boolean;
  loading: boolean;
  onTab: (tab: string) => void;
}> = ({ ar, ap, apIncomplete, balances, balancesFailed, tax, taxFailed, loading, onTab }) => {
  const [customersLate, setCustomersLate] = React.useState(false);
  const [held, setHeld] = React.useState(false);
  const [picked, setPicked] = React.useState<string | null>(null);
  const rows = React.useMemo(() => openRows(ar, ap), [ar, ap]);

  const banks = new Map<string, number>();
  for (const b of balances) banks.set(b.currency, (banks.get(b.currency) ?? 0) + Number(b.current_balance || 0));
  const totals = [...banks.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const inn = summarizeAging(ar);
  const currency = totals[0]?.[0] ?? (inn.openCount > 0 ? inn.currency : summarizeAging(ap).currency);
  const bank = balancesFailed || totals.length === 0 ? null : totals[0][1];

  const holdable = React.useMemo(
    () => rows.filter((o) => o.side === 'out' && !o.late && o.due && (o.r.currency || 'EUR') === currency).sort((a, b) => b.r.amount_due - a.r.amount_due)[0],
    [rows, currency],
  );
  const heldBillId = held && holdable ? holdable.r.id : null;
  const weeks = React.useMemo(() => buildWeeks(rows, tax?.rows ?? [], currency, { customersLate, heldBillId }), [rows, tax, currency, customersLate, heldBillId]);
  const ends = bank === null ? null : weekEnds(weeks, bank);
  const below = ends ? weeks[ends.findIndex((v) => v < 0)] ?? null : null;
  const week = weeks.find((w) => w.start === picked) ?? weeks.find((w) => w.items.length > 0) ?? weeks[0];
  const end = ends?.[weeks.indexOf(week)] ?? null;
  const step = tileStep(weeks);

  const late = rows.filter((o) => o.late).length;
  const undated = rows.filter((o) => !o.due).length;
  const foreign = rows.filter((o) => (o.r.currency || 'EUR') !== currency).length;
  const left = [
    late > 0 && `${late} already late`, undated > 0 && `${undated} with no due date`, foreign > 0 && `${foreign} in another currency`,
    taxFailed && 'tax payments, which could not be loaded', apIncomplete && 'supplier orders without a bill, which could not be loaded',
    'costs with no document yet, such as payroll and rent',
  ].filter(Boolean);
  const shown = week.items.slice(0, SHOWN);

  return (
    <div className={cn('page-head space-y-7', loading && 'animate-pulse')} aria-busy={loading}>
      <div className="flex flex-wrap items-end gap-x-14 gap-y-7">
        <div className="min-w-0 flex-[1.7_1_min(32rem,100%)]">
          <h1 className="mb-[1.625rem] max-w-[17em] text-balance text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-tight">
            {loading ? 'Finance' : headline(ar, ap, apIncomplete, below)}
          </h1>
          {loading ? <div className="h-24 max-w-[500px] rounded-xs bg-card" /> : balancesFailed ? (
            <p className="text-base text-muted-foreground">The bank balance could not be loaded.</p>
          ) : bank === null ? (
            <div className="space-y-3">
              <p className="max-w-prose text-base text-muted-foreground">No bank account is set up yet, so there is no balance to show.</p>
              <Button variant="outline" onClick={() => onTab(FINANCE_TAB.settings)}><Landmark className="h-4 w-4" />Add accounts</Button>
            </div>
          ) : (
            <>
              <HubMosaicNumber value={whole(picked && end !== null ? end : bank, currency)} className="max-w-[500px]" />
              <p className="mt-4 text-base text-muted-foreground">
                {picked
                  ? `In the bank at the end of the week of ${week.label}, if everything is paid on its due date. Today: ${whole(bank, currency)}.`
                  : `In your ${balances.length === 1 ? 'account' : `${balances.length} accounts`} today${totals.length > 1 ? `, plus ${totals.slice(1).map(([c, n]) => whole(n, c)).join(' and ')}` : ''}.`}
              </p>
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-[1_1_min(21rem,100%)] flex-col gap-2">
          <h2 className="text-lg font-medium">What if…</h2>
          <p className="mb-1.5 text-sm text-muted-foreground">Switch one on and the weeks below show how your bank balance would change. Nothing is saved.</p>
          <WhatIfSwitch icon={AlarmClock} title="Customers pay two weeks late" detail="Moves every payment that is not late yet" on={customersLate} onToggle={() => setCustomersLate((v) => !v)} />
          {holdable?.due && (
            <WhatIfSwitch
              icon={CalendarClock}
              title={`${whoOf(holdable)} waits six more weeks`}
              detail={`${whole(holdable.r.amount_due, currency)} moves from ${dayLabel(holdable.due)} to ${dayLabel(addDays(holdable.due, HOLD_DAYS))}`}
              on={held}
              onToggle={() => setHeld((v) => !v)}
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-stretch gap-5">
        <section aria-label="The next thirteen weeks" className="min-w-0 flex-[3_1_min(38rem,100%)] rounded-[1.5rem] border border-hairline bg-card px-[1.375rem] pb-3.5 pt-[1.375rem]">
          <div className="mb-2.5 flex flex-wrap items-center gap-x-[1.375rem] gap-y-2 text-sm text-muted-foreground">
            <h2 className="flex flex-[1_1_16rem] items-center gap-2.5 text-lg font-medium text-foreground">
              <LineChart aria-hidden="true" className="h-5 w-5 text-primary" />Thirteen weeks, one tile per {whole(step, currency)}
            </h2>
            {LEGEND.map((l) => (
              <span key={l.kind} className="inline-flex items-center gap-1.5"><i aria-hidden="true" className={cn('h-[9px] w-[13px] rounded-[1px]', TILE[l.kind])} />{l.label}</span>
            ))}
          </div>
          <div className="overflow-x-auto">
            <div className="min-w-[680px]">
              {ends && bank !== null && <BalanceLine bank={bank} ends={ends} />}
              <div className="grid grid-cols-[repeat(13,minmax(0,1fr))]">
                {weeks.map((w, i) => (
                  <button
                    key={w.start}
                    type="button"
                    onClick={() => setPicked(w.start)}
                    aria-pressed={w === week}
                    aria-label={`Week of ${w.label}: ${whole(sumOf(w.items, ['in', 'order']), currency)} in, ${whole(sumOf(w.items, ['out', 'tax']), currency)} out${ends ? `, ends at ${whole(ends[i], currency)}` : ''}`}
                    className={cn('flex flex-col items-stretch rounded-b-[10px] px-1 pb-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', w === week ? 'bg-[hsl(var(--accent-soft))]' : 'hover:bg-surface-hover')}
                  >
                    <Stack week={w} kinds={['in', 'order']} step={step} up />
                    <span className="-mx-1 my-1 h-px bg-[hsl(var(--track-strong))]" />
                    <Stack week={w} kinds={['out', 'tax']} step={step} />
                    <span className="whitespace-nowrap text-center text-xs text-muted-foreground">{w.label}</span>
                    {ends && <span className={cn('text-center text-sm font-semibold tabular-nums', ends[i] < 0 && 'text-primary')}>{Math.round(ends[i] / 1000)}k</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Not in the chart: {left.join(', ')}.</p>
        </section>

        <section aria-live="polite" className="on-photo flex min-w-0 flex-[1_1_min(17rem,100%)] flex-col gap-3.5 rounded-[1.5rem] bg-[hsl(var(--notice))] p-6 text-white">
          <h2 className="flex items-center gap-2.5 text-xl font-medium">
            <CalendarDays aria-hidden="true" className="h-5 w-5 text-[hsl(var(--on-photo-accent))]" />Week of {week.label}
          </h2>
          {shown.length === 0 && <p className="text-sm text-white/80">Nothing is due this week.</p>}
          <ul>
            {shown.map((i) => {
              const Icon = i.kind === 'tax' ? Scale : i.kind === 'out' ? ArrowUpCircle : ArrowDownCircle;
              return (
                <li key={i.key} className="border-b border-[hsl(var(--on-photo-track))]">
                  <Link to={i.to} className="flex items-center gap-3 py-3 hover:underline">
                    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[hsl(var(--on-photo-track))]"><Icon className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base text-white">{i.who}</span>
                      <span className="block truncate text-sm text-white/80">{i.detail}</span>
                    </span>
                    <span className={cn('whitespace-nowrap text-base font-medium tabular-nums', isIn(i) ? 'text-[hsl(var(--on-photo-accent))]' : 'text-white')}>{isIn(i) ? '+' : '−'}{whole(i.amount, currency)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {week.items.length > shown.length && <p className="text-sm text-white/80">And {week.items.length - shown.length} more this week.</p>}
          <div className="mt-auto rounded-xs bg-[hsl(var(--on-photo-track))] px-[1.125rem] py-4">
            <p className="flex items-center gap-2 text-sm text-white"><Wallet aria-hidden="true" className="h-4 w-4" />Due to come in</p>
            <p className="text-[1.875rem] font-medium leading-tight tracking-tight tabular-nums text-white">{whole(sumOf(week.items, ['in', 'order']), currency)}</p>
          </div>
          <dl className="space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-sm text-white/80">Due to go out</dt>
              <dd className="text-xl font-medium tabular-nums text-white">{whole(sumOf(week.items, ['out', 'tax']), currency)}</dd>
            </div>
            {end !== null && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-sm text-white/80">In the bank on Sunday</dt>
                <dd className="text-[1.625rem] font-medium tracking-tight tabular-nums text-white">{whole(end, currency)}</dd>
              </div>
            )}
          </dl>
        </section>
      </div>
    </div>
  );
};
