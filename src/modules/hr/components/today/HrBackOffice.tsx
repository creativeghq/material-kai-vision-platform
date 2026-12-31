import React from 'react';
import {
  ArrowRight, BadgeCheck, Briefcase, Building2, Check, ClipboardCheck, Clock, ExternalLink, Loader2, Plane, Users, Wallet, X,
  type LucideIcon,
} from 'lucide-react';

import { HubCellEmpty, HubCellLink, HubEmptyState, HubIconTile, HubListRow, HubSection, HubSegmented, HubSplitBar } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { CERTIFICATION_STATE_LABEL, certificationState, type WorkerCertification } from '@/modules/crm/services/warrantyClaimService';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { statusBadgeVariant } from '@/utils/recordDisplay';
import {
  ABSENCE_TYPE_LABELS, APP_STAGES, APP_STAGE_LABELS,
  type Absence, type Department, type Employee, type HrAnalytics, type JobPosting, type OnboardingTask, type PayrollRun,
} from '../../services/hrService';
import { hrMoney } from '../_shared';
import { nameOf, onRoster, shortDay, type Day } from './days';

type Go = (tab: string, view?: string) => void;
interface Item { key: string; icon: LucideIcon; from: string; title: string; when: string; facts: string[]; absenceId?: string; go?: () => void; goLabel?: string }

const ROW = 'flex min-h-[3.25rem] w-full items-center gap-3.5 rounded-2xl bg-card py-2 pl-2.5 pr-4 text-left text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const days = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

function waitingItems(p: Pick<BackOfficeProps, 'absences' | 'employees' | 'tasks' | 'runs' | 'certs' | 'onTab'>): Item[] {
  const today = todayLocalISO();
  const byId = new Map(p.employees.map((e) => [e.id, e]));
  const who = (id: string, name?: string | null) => name || (byId.has(id) ? nameOf(byId.get(id)!) : 'Employee');
  return [
    ...p.absences.filter((a) => a.status === 'pending').sort((a, b) => a.start_date.localeCompare(b.start_date)).map((a): Item => {
      const e = byId.get(a.employee_id);
      const same = a.start_date === a.end_date;
      return {
        key: `a-${a.id}`, icon: Plane, from: 'Time off request', absenceId: a.id,
        title: `${who(a.employee_id, a.employee?.contact?.name)} asks for ${a.absence_type === 'other' ? 'time off' : a.absence_type === 'unpaid' ? 'unpaid leave' : a.absence_type === 'sick' ? 'sick leave' : 'vacation'}, ${same ? shortDay(a.start_date) : `${shortDay(a.start_date)} to ${shortDay(a.end_date)}`}`,
        when: a.start_date < today ? 'Already started' : `Starts ${shortDay(a.start_date)}`,
        facts: [a.working_days != null && days(a.working_days), e && `${e.remaining_leave_days} leave days left this year`, a.note].filter((f): f is string => !!f),
      };
    }),
    ...p.certs.filter((c) => ['expired', 'expiring'].includes(certificationState(c, today))).map((c): Item => ({
      key: `c-${c.id}`, icon: BadgeCheck, from: 'Certificate', title: `${c.kind}${c.employee_id ? `, ${who(c.employee_id)}` : ''}`,
      when: `${CERTIFICATION_STATE_LABEL[certificationState(c, today)]} ${formatDate(c.expires_on)}`,
      facts: [c.reference ? `Reference ${c.reference}` : 'No reference recorded'], go: () => p.onTab('documents', 'quality'), goLabel: 'Open certificates',
    })),
    ...p.runs.filter((r) => r.status === 'draft').map((r): Item => ({
      key: `r-${r.id}`, icon: Wallet, from: 'Payroll', title: `Approve the ${r.period} payroll`, when: 'Draft',
      facts: [`${hrMoney(r.total_net, r.currency)} net to employees`, `${hrMoney(r.total_gross, r.currency)} gross`], go: () => p.onTab('payroll'), goLabel: 'Open payroll',
    })),
    ...p.tasks.filter((t) => t.status === 'pending' && t.due_date && t.due_date < today).map((t): Item => ({
      key: `t-${t.id}`, icon: ClipboardCheck, from: 'Onboarding', title: `${t.title}, ${who(t.employee_id, t.employee?.contact?.name)}`, when: `Was due ${shortDay(t.due_date!)}`,
      facts: ['Not done yet'], go: () => p.onTab('onboarding'), goLabel: 'Open onboarding',
    })),
  ];
}

const Waiting: React.FC<{ items: Item[]; failed: boolean; canManage: boolean; busy: boolean; onDecide: (id: string, d: 'approve' | 'reject') => void; onTab: Go }> = ({ items, failed, canManage, busy, onDecide, onTab }) => {
  const [first, setFirst] = React.useState<string | null>(null);
  const at = Math.max(items.findIndex((i) => i.key === first), 0);
  const current = items[at];
  const next = [...items.slice(at + 1), ...items.slice(0, at)];
  return (
    <HubSection icon={Clock} title={current || failed ? 'Waiting for you' : 'Nothing is waiting for you'} note={items.length > 3 ? `${items.length} in all` : undefined}>
      <div className="space-y-2">
        {current && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-[1.625rem]">
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="flex items-center gap-2.5"><HubIconTile icon={current.icon} tone="attention" />{current.from}</span>
              <span className="flex items-center gap-1.5 text-right"><Clock aria-hidden="true" className="h-4 w-4 shrink-0" />{current.when}</span>
            </div>
            <p className="mt-4 text-xl font-medium leading-[1.2] tracking-tight">{current.title}</p>
            <ul className="mt-4 space-y-2 text-base">
              {current.facts.map((f) => (
                <li key={f} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[2px] bg-[hsl(var(--accent-soft))] text-primary"><Check className="h-3 w-3" /></span>{f}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              {current.absenceId && canManage ? (
                <>
                  <Button disabled={busy} onClick={() => onDecide(current.absenceId!, 'approve')}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Approve</Button>
                  <Button variant="outline" disabled={busy} onClick={() => onDecide(current.absenceId!, 'reject')}><X className="h-4 w-4" />Reject</Button>
                </>
              ) : (
                <Button onClick={current.go ?? (() => onTab('timeoff'))}><ExternalLink className="h-4 w-4" />{current.goLabel ?? 'Open Time Off'}</Button>
              )}
              {next[0] && <Button variant="outline" disabled={busy} onClick={() => setFirst(next[0].key)}><Clock className="h-4 w-4" />Show the Next One</Button>}
            </div>
          </div>
        )}
        {next.slice(0, 2).map((i) => (
          <button key={i.key} type="button" onClick={() => setFirst(i.key)} className={ROW}>
            <HubIconTile icon={i.icon} />
            <span className="min-w-0 flex-1 truncate">{i.title}</span>
            <span className="shrink-0 text-muted-foreground">{i.when}</span>
          </button>
        ))}
        {failed && <p className="text-sm text-primary">Some of the lists could not be loaded, so there may be more.</p>}
        {!current && !failed && <p className="text-sm text-muted-foreground">No request to answer, no draft payroll, no late onboarding task and no certificate about to expire.</p>}
      </div>
    </HubSection>
  );
};

/** One bar per group, each as long as its share of the largest. */
const Bars: React.FC<{ rows: { label: string; value: number }[] }> = ({ rows }) => {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <dl className="space-y-3">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="flex items-baseline justify-between gap-3 text-base"><dt className="truncate">{r.label}</dt><dd className="font-medium tabular-nums">{r.value}</dd></div>
          <div aria-hidden="true" className="mt-1.5 h-2.5 rounded-[2px] bg-[hsl(var(--track))]"><div className="h-full rounded-[2px] bg-[hsl(var(--accent-text))]" style={{ width: `${(r.value / top) * 100}%` }} /></div>
        </div>
      ))}
    </dl>
  );
};

const PER_PAGE = 8;
type Filter = 'all' | 'in' | 'off';

const People: React.FC<{ employees: Employee[]; departments: Department[]; today: Day; onTab: Go }> = ({ employees, departments, today, onTab }) => {
  const [filter, setFilter] = React.useState<Filter>('all');
  const [page, setPage] = React.useState(1);
  const here = new Map(today.people.map((p) => [p.employee.id, p]));
  const staff = employees.filter(onRoster);
  const isIn = (e: Employee) => !!here.get(e.id) && here.get(e.id)!.presence !== 'off';
  const isOff = (e: Employee) => e.on_leave_today || here.get(e.id)?.presence === 'off';
  const list = staff.filter((e) => filter === 'all' || (filter === 'in' ? isIn(e) : isOff(e)));
  const at = clampPage(page, list.length, PER_PAGE);
  const dept = new Map(departments.map((d) => [d.id, d.name]));
  return (
    <HubSection
      icon={Users}
      title="People"
      actions={<>
        <HubSegmented<Filter> aria-label="Which people" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[{ value: 'all', label: 'All' }, { value: 'in', label: 'Expected Today' }, { value: 'off', label: 'Off Today' }]} />
        <Button variant="outline" size="sm" onClick={() => onTab('employees')}><Users className="h-4 w-4" />Open Employees</Button>
      </>}
    >
      <div className="overflow-hidden rounded-[1.25rem] border border-hairline bg-card">
        {list.length === 0 ? (
          <HubEmptyState
            icon={Users}
            variant={staff.length === 0 ? 'empty' : 'filtered'}
            title={staff.length === 0 ? 'No employees yet' : filter === 'in' ? 'Nobody is expected in today' : 'Nobody is off today'}
            action={staff.length === 0
              ? <Button variant="outline" size="sm" onClick={() => onTab('employees')}><Users className="h-4 w-4" />Open Employees</Button>
              : <Button variant="outline" size="sm" onClick={() => setFilter('all')}><X className="h-4 w-4" />Show Everyone</Button>}
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="w-full min-w-[720px] text-base">
                <thead>
                  <tr>
                    <th className="px-4 py-3 text-left">Name</th>
                    <th className="px-4 py-3 text-left">Position</th>
                    <th className="px-4 py-3 text-left">Department</th>
                    <th className="px-4 py-3 text-left">Today</th>
                    <th className="px-4 py-3 text-right">Leave Left</th>
                  </tr>
                </thead>
                <tbody>
                  {paginate(list, at, PER_PAGE).map((e) => {
                    const p = here.get(e.id);
                    const off = isOff(e);
                    return (
                      <tr key={e.id} className="border-t border-hairline hover:bg-surface-hover">
                        <td className="px-4 py-3">{e.crm_contact_id ? <HubCellLink to={`/crm/contacts/${e.crm_contact_id}`}>{nameOf(e)}</HubCellLink> : <span className="font-medium">{nameOf(e)}</span>}</td>
                        <td className="px-4 py-3">{e.contact?.position || <HubCellEmpty />}</td>
                        <td className="px-4 py-3">{(e.department_id && dept.get(e.department_id)) || <HubCellEmpty />}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {off ? <Badge variant="warning">{p?.presence === 'off' ? p.detail : 'On leave'}</Badge>
                            : p ? <Badge variant={p.presence === 'asked' ? 'warning' : 'success'}>{p.presence === 'asked' ? 'Asked for the day off' : p.detail}</Badge>
                              : <Badge variant="neutral">{e.work_days?.length ? 'Not a working day' : 'No working days set'}</Badge>}
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">{e.remaining_leave_days}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination page={at} pageSize={PER_PAGE} total={list.length} onPageChange={setPage} label="people" />
          </>
        )}
      </div>
    </HubSection>
  );
};

interface BackOfficeProps {
  data: HrAnalytics;
  employees: Employee[];
  departments: Department[];
  absences: Absence[];
  tasks: OnboardingTask[];
  runs: PayrollRun[];
  jobs: JobPosting[];
  certs: WorkerCertification[];
  failed: boolean;
  today: Day;
  canManage: boolean;
  busy: boolean;
  onDecide: (id: string, decision: 'approve' | 'reject') => void;
  onTab: Go;
}

export const HrBackOffice: React.FC<BackOfficeProps> = (props) => {
  const { data, employees, departments, tasks, jobs, failed, today, canManage, busy, onDecide, onTab } = props;
  const items = waitingItems(props);
  const funnel = APP_STAGES.filter((s) => data.recruitment_funnel?.[s]).map((s) => ({ label: APP_STAGE_LABELS[s], value: data.recruitment_funnel[s] }));
  const open = jobs.filter((j) => j.status === 'open');
  const byDept = Object.entries(data.headcount_by_department ?? {}).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
  const byType = Object.entries(data.absence_by_type ?? {}).sort((a, b) => b[1] - a[1]);
  const starters = [...tasks.reduce((m, t) => {
    const cur = m.get(t.employee_id) ?? { name: t.employee?.contact?.name || 'Employee', done: 0, all: 0 };
    cur.all += 1;
    if (t.status === 'done') cur.done += 1;
    return m.set(t.employee_id, cur);
  }, new Map<string, { name: string; done: number; all: number }>())].filter(([, s]) => s.done < s.all);
  const last = data.last_payroll;

  return (
    <div className="space-y-10">
      <div className="columns-ruled lg:grid-cols-2 xl:grid-cols-3">
        <Waiting items={items} failed={failed} canManage={canManage} busy={busy} onDecide={onDecide} onTab={onTab} />

        <HubSection icon={Briefcase} title="Recruiting" actions={<Button variant="outline" size="sm" onClick={() => onTab('recruitment')}><Briefcase className="h-4 w-4" />Open Jobs</Button>}>
          {funnel.length === 0 ? <p className="text-sm text-muted-foreground"><NoneYet>No applications yet. Post a job to start tracking candidates.</NoneYet></p> : <Bars rows={funnel} />}
          {open.length > 0 && (
            <div className="mt-4 border-t border-hairline">
              {open.slice(0, 3).map((j) => (
                <HubListRow key={j.id} icon={Briefcase} title={j.title} detail={[j.department?.name, j.location].filter(Boolean).join(', ') || undefined} end={`${j.active_applicants} active`} />
              ))}
              {open.length > 3 && <p className="pt-2 text-sm text-muted-foreground">And {open.length - 3} more open.</p>}
            </div>
          )}
        </HubSection>

        <HubSection icon={Wallet} title="Payroll">
          <button type="button" onClick={() => onTab('payroll')} className="panel-interactive block w-full rounded-xs border border-hairline bg-card bg-[repeating-linear-gradient(135deg,hsl(var(--track)/0.4)_0_1px,transparent_1px_9px)] px-[1.375rem] py-5 text-left">
            <span className="flex items-center gap-2 text-sm"><Wallet aria-hidden="true" className="h-4 w-4" />{last ? `Last payroll, ${last.period}` : 'Last payroll'}</span>
            <span className="mt-1 block text-[2.125rem] font-medium leading-tight tracking-tight tabular-nums">{last ? hrMoney(Number(last.total_net), last.currency) : 'No run yet'}</span>
            <span className="mt-1.5 flex items-center gap-2 text-base">{last ? <>net to employees <Badge variant={statusBadgeVariant(last.status)} className="capitalize">{last.status}</Badge></> : 'The first run appears here.'}</span>
          </button>
          <div className="mt-7">
            <h3 className="mb-3 text-base font-medium">Absence by type, this year</h3>
            {byType.length === 0 ? <p className="text-sm text-muted-foreground"><NoneYet>No approved absence this year.</NoneYet></p> : (
              <HubSplitBar parts={byType.map(([t, n], i) => ({ label: ABSENCE_TYPE_LABELS[t as keyof typeof ABSENCE_TYPE_LABELS] ?? t, value: n, display: `${n} ${n === 1 ? 'day' : 'days'}`, tone: i === 0 ? 'accent' : i === 1 ? 'strong' : 'soft' }))} />
            )}
          </div>
        </HubSection>
      </div>

      <div className="columns-ruled lg:grid-cols-2">
        <HubSection icon={Building2} title="Headcount by Department" note="Active and on leave">
          {byDept.length === 0
            ? <p className="text-sm text-muted-foreground">{data.headcount > 0 ? <NoneYet>No department assignments yet.</NoneYet> : <NoneYet>No employees yet.</NoneYet>}</p>
            : <Bars rows={byDept} />}
        </HubSection>
        <HubSection icon={ClipboardCheck} title="Onboarding" actions={<Button variant="outline" size="sm" onClick={() => onTab('onboarding')}><ArrowRight className="h-4 w-4" />Open Onboarding</Button>}>
          {starters.length === 0 ? <p className="text-sm text-muted-foreground">Nobody is being onboarded.</p> : starters.slice(0, 4).map(([id, s]) => (
            <HubListRow key={id} icon={ClipboardCheck} title={s.name} detail={`${s.all - s.done} ${s.all - s.done === 1 ? 'task' : 'tasks'} left`} end={`${s.done} of ${s.all} done`} />
          ))}
          {starters.length > 4 && <p className="pt-2 text-sm text-muted-foreground">And {starters.length - 4} more.</p>}
        </HubSection>
      </div>

      <People employees={employees} departments={departments} today={today} onTab={onTab} />
    </div>
  );
};
