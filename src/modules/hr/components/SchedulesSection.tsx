import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Plus, Loader2, CalendarClock, Send, Trash2, Pencil, Copy, Check, X } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  hrService, type Employee, type WorkSchedule, type ScheduleShift, type ScheduleType,
} from '../services/hrService';
import { SectionHeader, EmptyState, FILING_STATUS_LABELS, filingVariant } from './_shared';
import { Badge } from '@/components/core/ui/badge';
import { HUB_FILTER_ALL, HubCellEmpty, HubCellLink, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar, useHubTable, type HubTableField } from '@/components/core/hub';
import { ErganiFilingDialog } from './ErganiFilingDialog';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { formatDate } from '@/utils/datetime';

const empName = (e: Employee) => e.contact?.name || 'Unnamed';

// Shifts use the JS weekday convention (0=Sunday … 6=Saturday) so a weekday maps straight onto a
// calendar date server-side. hr_employees.work_days is ISO (1=Mon … 7=Sun) — convert, don't assume.
const DAY_LABELS: Record<number, string> = { 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' };
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const isoToJsDay = (iso: number) => (iso === 7 ? 0 : iso);

const blankWeek = (): ScheduleShift[] => WEEK_ORDER.map((day) => ({ day, off: true }));

/** "Mon–Fri 09:00–17:00" style summary, collapsing consecutive identical days. */
function summarize(details: ScheduleShift[]): string {
  const working = WEEK_ORDER.map((d) => details.find((s) => s.day === d)).filter((s): s is ScheduleShift => !!s && !s.off);
  if (!working.length) return '—';
  const parts = working.map((s) => `${DAY_LABELS[s.day].slice(0, 3)} ${s.start}–${s.end}`);
  return parts.length <= 3 ? parts.join(', ') : `${parts.slice(0, 2).join(', ')} +${parts.length - 2} more`;
}

export function SchedulesSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [schedules, setSchedules] = useState<WorkSchedule[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [erganiOn, setErganiOn] = useState(false);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const [s, e] = await Promise.all([hrService.listSchedules(workspaceId), hrService.listEmployees(workspaceId)]);
      setSchedules(s.schedules); setEmployees(e.employees);
      setPage((p) => clampPage(p, s.schedules.length));
    } catch (err) {
      toast({ title: 'Failed to load schedules', description: (err as Error).message, variant: 'destructive' });
    } finally { setLoading(false); }
    if (canManage) {
      const st = await hrService.getErganiStatus(workspaceId).catch(() => null);
      setErganiOn(!!st?.has_password && !!st?.enabled);
    }
  }, [workspaceId, canManage, toast]);
  useEffect(() => { void load(); }, [load]);

  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, empName(e)])), [employees]);
  const fields = useMemo<HubTableField<WorkSchedule>[]>(() => {
    const who = (s: WorkSchedule) => s.employee?.contact?.name || nameById.get(s.employee_id) || null;
    return [
      { id: 'employee', sortValue: who, searchText: who, filterValue: who, filterLabel: 'Employee' },
      { id: 'name', sortValue: (s) => s.name, searchText: (s) => s.name },
      { id: 'type', sortValue: (s) => s.schedule_type, filterValue: (s) => s.schedule_type, filterLabel: 'Type', filterOptionLabel: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
      { id: 'effective', sortValue: (s) => s.effective_from },
      { id: 'status', sortValue: (s) => s.status, filterValue: (s) => s.status, filterLabel: 'Status', filterOptionLabel: (v) => FILING_STATUS_LABELS[v] ?? v },
    ];
  }, [nameById]);
  const t = useHubTable(schedules, fields);
  useEffect(() => { setPage(1); }, [t.search, t.filters]);
  const sortHead = (id: string, label: string, align?: 'right') => (
    <HubSortButton active={t.sort?.columnId === id ? t.sort.direction : undefined} align={align} onClick={() => t.toggleSort(id)}>{label}</HubSortButton>
  );
  const ariaSort = (id: string) => (t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined);

  const remove = async (id: string) => {
    if (!confirm('Delete this work schedule?')) return;
    if (!workspaceId) return;
    setBusyId(id);
    try { await hrService.deleteSchedule(workspaceId, id); toast({ title: 'Schedule deleted' }); load(); }
    catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  if (loading) return <Skeleton className="h-64 w-full" />;

  return (
    <div className="space-y-4">
      <SectionHeader icon={CalendarClock}
        title="Work Schedules"
        subtitle="Working-time rosters filed to Ergani as Ε4 (πίνακας ωρών εργασίας)"
        actions={canManage && workspaceId && employees.length > 0
          ? <ScheduleDialog workspaceId={workspaceId} employees={employees} onDone={load} />
          : undefined}
      />
      <Card>
        <CardContent className="p-0">
          {schedules.length > 8 && (
            <HubToolbar
              search={t.search}
              onSearchChange={t.setSearch}
              searchPlaceholder="Search employee or schedule"
              filters={<>
                <HubFilterSelect label="Employee" value={t.filters.employee ?? HUB_FILTER_ALL} options={t.filterOptions.employee} onChange={(v) => t.setFilter('employee', v)} />
                <HubFilterSelect label="Type" value={t.filters.type ?? HUB_FILTER_ALL} options={t.filterOptions.type} onChange={(v) => t.setFilter('type', v)} />
                <HubFilterSelect label="Status" value={t.filters.status ?? HUB_FILTER_ALL} options={t.filterOptions.status} onChange={(v) => t.setFilter('status', v)} />
                <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
              </>}
            />
          )}
          {schedules.length > 0 && t.rows.length === 0 ? (
            <EmptyState icon={CalendarClock} variant="filtered" title="No schedules match your filters" action={<Button size="sm" variant="outline" onClick={t.reset}><X className="h-4 w-4" />Clear Filters</Button>} />
          ) : schedules.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No schedules yet"
              hint="Build a weekly roster, then file it to Ergani as an Ε4."
              action={canManage && workspaceId && employees.length > 0
                ? <ScheduleDialog workspaceId={workspaceId} employees={employees} onDone={load} />
                : undefined}
            />
          ) : (
            <Table>
              <TableHeader><TableRow>
                <TableHead aria-sort={ariaSort('employee')}>{sortHead('employee', 'Employee')}</TableHead>
                <TableHead className="hidden md:table-cell" aria-sort={ariaSort('name')}>{sortHead('name', 'Schedule')}</TableHead>
                <TableHead className="hidden lg:table-cell" aria-sort={ariaSort('type')}>{sortHead('type', 'Type')}</TableHead>
                <TableHead className="hidden sm:table-cell" aria-sort={ariaSort('effective')}>{sortHead('effective', 'Effective')}</TableHead>
                <TableHead className="hidden lg:table-cell">Shifts</TableHead>
                <TableHead aria-sort={ariaSort('status')}>{sortHead('status', 'Status')}</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {paginate(t.rows, page).map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">
                      {s.employee?.contact
                        ? <HubCellLink to={`/crm/contacts/${s.employee.contact.id}`} className="block max-w-[14rem] truncate">{s.employee.contact.name}</HubCellLink>
                        : nameById.get(s.employee_id) ? <span className="block max-w-[14rem] truncate">{nameById.get(s.employee_id)}</span> : <HubCellEmpty />}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{s.name ? <span className="block max-w-[14rem] truncate" title={s.name}>{s.name}</span> : <HubCellEmpty />}</TableCell>
                    <TableCell className="hidden lg:table-cell capitalize">{s.schedule_type}</TableCell>
                    <TableCell className="hidden sm:table-cell whitespace-nowrap text-sm tabular-nums">{formatDate(s.effective_from)}{s.effective_to ? ` to ${formatDate(s.effective_to)}` : ''}</TableCell>
                    <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">{summarize(s.details ?? [])}</TableCell>
                    <TableCell>
                      <Badge variant={filingVariant(s.status)}>{FILING_STATUS_LABELS[s.status] ?? s.status}</Badge>
                      {s.ergani_protocol && <span className="block text-xs text-muted-foreground font-mono">{s.ergani_protocol}</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {canManage && s.status !== 'submitted' && workspaceId && (
                          <ScheduleDialog workspaceId={workspaceId} employees={employees} existing={s} onDone={load} />
                        )}
                        {canManage && erganiOn && s.status !== 'submitted' && workspaceId && (
                          <ErganiFilingDialog
                            trigger={<Button size="sm" variant="ghost" title="File to Ergani"><Send className="h-4 w-4" /></Button>}
                            title="File Work Schedule"
                            description="Built from Ergani’s live Ε4 template, one detail row per working shift. Review the values, complete anything left blank, then file."
                            loadPreview={() => hrService.submitSchedule(workspaceId, { schedule_id: s.id, preview: true })}
                            submit={(document) => hrService.submitSchedule(workspaceId, { schedule_id: s.id, document })}
                            onDone={load}
                          />
                        )}
                        {canManage && s.status !== 'submitted' && (
                          <Button size="sm" variant="ghost" disabled={busyId === s.id} onClick={() => remove(s.id)} title="Delete">
                            {busyId === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 text-destructive" />}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <TablePagination page={page} total={t.rows.length} onPageChange={setPage} label="schedules" />
        </CardContent>
      </Card>
    </div>
  );
}

/** Create or edit a roster. A filed schedule is the Ministry's copy, so only drafts reach this. */
function ScheduleDialog({ workspaceId, employees, existing, onDone }: {
  workspaceId: string; employees: Employee[]; existing?: WorkSchedule; onDone: () => void;
}) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [employeeId, setEmployeeId] = useState(existing?.employee_id ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<ScheduleType>(existing?.schedule_type ?? 'weekly');
  const [from, setFrom] = useState(existing?.effective_from ?? '');
  const [to, setTo] = useState(existing?.effective_to ?? '');
  const [shifts, setShifts] = useState<ScheduleShift[]>(existing?.details?.length ? existing.details : blankWeek());

  const reset = () => {
    setEmployeeId(existing?.employee_id ?? ''); setName(existing?.name ?? '');
    setType(existing?.schedule_type ?? 'weekly'); setFrom(existing?.effective_from ?? '');
    setTo(existing?.effective_to ?? ''); setShifts(existing?.details?.length ? existing.details : blankWeek());
  };

  const patch = (day: number, next: Partial<ScheduleShift>) =>
    setShifts((prev) => prev.map((s) => (s.day === day ? { ...s, ...next } : s)));

  /** Prefill from the employee's stored working-time window — the common case is "same as contract". */
  const copyFromEmployee = () => {
    const emp = employees.find((e) => e.id === employeeId);
    if (!emp) { toast({ title: 'Pick an employee first', variant: 'destructive' }); return; }
    if (!emp.work_start_time || !emp.work_end_time) {
      toast({ title: 'No working hours on this employee', description: 'Set their work start/end time on the Employees tab first.', variant: 'destructive' });
      return;
    }
    const days = new Set((emp.work_days ?? [1, 2, 3, 4, 5]).map(isoToJsDay));
    const start = emp.work_start_time.slice(0, 5);
    const end = emp.work_end_time.slice(0, 5);
    setShifts(WEEK_ORDER.map((day) => (days.has(day) ? { day, off: false, start, end } : { day, off: true })));
  };

  const save = async () => {
    if (!employeeId) { toast({ title: 'Pick an employee', variant: 'destructive' }); return; }
    if (!from) { toast({ title: 'Effective from is required', variant: 'destructive' }); return; }
    if (to && to < from) { toast({ title: 'Effective to must be after effective from', variant: 'destructive' }); return; }
    const working = shifts.filter((s) => !s.off);
    if (!working.length) { toast({ title: 'Add at least one working day', variant: 'destructive' }); return; }
    const bad = working.find((s) => !s.start || !s.end || s.end <= s.start);
    if (bad) { toast({ title: `${DAY_LABELS[bad.day]} needs a start and a later end time`, variant: 'destructive' }); return; }

    setSaving(true);
    try {
      const payload = { name: name.trim() || null, schedule_type: type, effective_from: from, effective_to: to || null, details: shifts };
      if (existing) await hrService.updateSchedule(workspaceId, { id: existing.id, ...payload });
      else await hrService.createSchedule(workspaceId, { employee_id: employeeId, ...payload });
      toast({ title: existing ? 'Schedule updated' : 'Schedule created' });
      setOpen(false); onDone();
    } catch (e) {
      toast({ title: 'Could not save the schedule', description: (e as Error).message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        {existing
          ? <Button size="sm" variant="ghost" title="Edit"><Pencil className="h-4 w-4" /></Button>
          : <Button size="sm"><Plus className="h-4 w-4" />New Schedule</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{existing ? 'Edit Work Schedule' : 'New Work Schedule'}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-employee-id`}>Employee *</Label>
              <SearchableSelect id={`${uid}-employee-id`} value={employeeId} onChange={setEmployeeId} disabled={!!existing} placeholder="Select employee" searchPlaceholder="Search employees…" options={employees.map((e) => ({ value: e.id, label: empName(e) }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-type`}>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as ScheduleType)}>
                <SelectTrigger id={`${uid}-type`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">Weekly (WTOWeek)</SelectItem>
                  <SelectItem value="daily">Daily (WTODaily)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1"><Label htmlFor={`${uid}-name`}>Name</Label><Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Summer roster" /></div>
            <div className="space-y-1"><Label htmlFor={`${uid}-from`}>Effective from *</Label><Input id={`${uid}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor={`${uid}-to`}>Effective To</Label><Input id={`${uid}-to`} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-sm font-semibold leading-none text-foreground">Weekly Pattern</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={copyFromEmployee}>
              <Copy className="h-3.5 w-3.5" />Copy Contract Hours
            </Button>
          </div>
          <div className="rounded-lg border border-hairline divide-y divide-hairline">
            {WEEK_ORDER.map((day) => {
              const s = shifts.find((x) => x.day === day) ?? { day, off: true };
              return (
                <div key={day} className="flex items-center gap-3 px-3 py-2">
                  <Switch aria-label={`${DAY_LABELS[day]} is a working day`} checked={!s.off} onCheckedChange={(on) => patch(day, { off: !on, start: s.start ?? '09:00', end: s.end ?? '17:00' })} />
                  <span className="w-24 text-sm">{DAY_LABELS[day]}</span>
                  {s.off ? (
                    <span className="text-xs text-muted-foreground">Off</span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input type="time" className="h-8 w-28" value={s.start ?? ''} onChange={(e) => patch(day, { start: e.target.value })} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="time" className="h-8 w-28" value={s.end ?? ''} onChange={(e) => patch(day, { end: e.target.value })} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Saved as a draft. Filing it to Ergani resolves each weekday to a real date from the effective-from week.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{existing ? 'Save Changes' : 'Create Schedule'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
