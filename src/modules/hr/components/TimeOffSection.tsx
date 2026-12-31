import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { humanizeLabel } from '@/utils/humanize';
import { HUB_FILTER_ALL, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar, useHubTable, type HubTableField } from '@/components/core/hub';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Plus, Check, X, Loader2, CalendarDays, Send, ExternalLink } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { hrService, type Absence, type Employee, type AbsenceType, type ErganiLeaveType, type ErganiSubmission, ABSENCE_TYPE_LABELS } from '../services/hrService';
import { SectionHeader, EmptyState } from './_shared';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { Badge } from '@/components/core/ui/badge';
import { formatDate } from '@/utils/datetime';
import { statusBadgeVariant } from '@/utils/recordDisplay';

const empName = (e: Employee) => e.contact?.name || 'Unnamed';

/** Sensible default Ergani leave code per our absence type (operator can change it before filing). */
const DEFAULT_LEAVE_CODE: Record<AbsenceType, string> = { vacation: 'ΑΔΚΑΝ', sick: 'ΑΔΑΣ', unpaid: 'ΑΔΑΑ', other: 'ΑΔΑΛ' };

export function TimeOffSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Ergani: whether this workspace has configured credentials + the leave-code catalog + filed rows.
  const [erganiOn, setErganiOn] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<ErganiLeaveType[]>([]);
  const [erganiByAbsence, setErganiByAbsence] = useState<Map<string, ErganiSubmission> | null>(new Map());
  const [page, setPage] = useState(1);

  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const [a, e] = await Promise.all([hrService.listAbsences(workspaceId), hrService.listEmployees(workspaceId)]);
      setAbsences(a.absences); setEmployees(e.employees); setLoadFailed(false);
      setPage((p) => clampPage(p, a.absences.length));
    }
    catch (err) { toast({ title: 'Failed to load time off', description: (err as Error).message, variant: 'destructive' }); setLoadFailed(true); }
    finally { setLoading(false); }

    // Ergani filing-status is SECONDARY enrichment (it hits the edge function) — load it AFTER the
    // table is already visible so the direct-DB absence list never waits on a slow edge round-trip.
    if (canManage) {
      const [status, types, log] = await Promise.all([
        hrService.getErganiStatus(workspaceId).catch(() => null),
        hrService.listErganiLeaveTypes().catch(() => []),
        hrService.erganiFilingState(workspaceId, 'absence').catch(() => null),
      ]);
      setErganiOn(!!status?.has_password && !!status?.enabled);
      setLeaveTypes(types);
      setErganiByAbsence(log ? new Map(log.submissions.filter((s) => s.entity_id).map((s) => [s.entity_id as string, s])) : null);
    }
  }, [workspaceId, canManage, toast]);
  useEffect(() => { void load(); }, [load]);

  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, empName(e)])), [employees]);
  const pending = absences.filter((a) => a.status === 'pending').length;
  const fields = useMemo<HubTableField<Absence>[]>(() => {
    const who = (a: Absence) => a.employee?.contact?.name || nameById.get(a.employee_id) || null;
    return [
      { id: 'employee', sortValue: who, searchText: who, filterValue: who, filterLabel: 'Employee' },
      { id: 'type', filterValue: (a) => a.absence_type, filterLabel: 'Type', filterOptionLabel: (v) => ABSENCE_TYPE_LABELS[v as AbsenceType] ?? v },
      { id: 'from', sortValue: (a) => a.start_date },
      { id: 'status', filterValue: (a) => a.status, filterLabel: 'Status', filterOptionLabel: humanizeLabel },
    ];
  }, [nameById]);
  const t = useHubTable(absences, fields);
  useEffect(() => { setPage(1); }, [t.search, t.filters]);
  const sortHead = (id: string, label: string) => (
    <HubSortButton active={t.sort?.columnId === id ? t.sort.direction : undefined} onClick={() => t.toggleSort(id)}>{label}</HubSortButton>
  );

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    if (!workspaceId) return;
    setBusyId(id);
    try { decision === 'approve' ? await hrService.approveAbsence(workspaceId, id) : await hrService.rejectAbsence(workspaceId, id); toast({ title: decision === 'approve' ? 'Approved' : 'Rejected' }); load(); }
    catch (e) { toast({ title: 'Action failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  if (loading) return <Skeleton className="h-64 w-full" />;

  return (
    <div className="space-y-4">
      <SectionHeader icon={CalendarDays} title="Time Off" subtitle={loadFailed ? 'Requests could not be loaded' : pending ? `${pending} pending approval` : 'All caught up'} actions={canManage && workspaceId && employees.length > 0 ? <LogAbsenceDialog workspaceId={workspaceId} employees={employees} onDone={load} /> : undefined} />
      <Card>
        <CardContent className="p-0">
          {absences.length > 0 && (
            <HubToolbar
              search={t.search}
              onSearchChange={t.setSearch}
              searchPlaceholder="Search employees"
              filters={<>
                <HubFilterSelect label="Status" value={t.filters.status ?? HUB_FILTER_ALL} options={t.filterOptions.status} onChange={(v) => t.setFilter('status', v)} />
                <HubFilterSelect label="Type" value={t.filters.type ?? HUB_FILTER_ALL} options={t.filterOptions.type} onChange={(v) => t.setFilter('type', v)} />
                <HubFilterSelect label="Employee" value={t.filters.employee ?? HUB_FILTER_ALL} options={t.filterOptions.employee} onChange={(v) => t.setFilter('employee', v)} />
                <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
              </>}
            />
          )}
          {absences.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No time off recorded"
              hint={canManage ? 'Holiday, sick leave and unpaid absence — logged here, then approved and filed.' : undefined}
              action={canManage && workspaceId && employees.length > 0
                ? <LogAbsenceDialog workspaceId={workspaceId} employees={employees} onDone={load} />
                : undefined}
            />
          ) : t.rows.length === 0 ? (
            <EmptyState icon={CalendarDays} variant="filtered" title="No time off matches your filters" action={<Button size="sm" variant="outline" onClick={t.reset}><X className="h-3.5 w-3.5" /> Clear Filters</Button>} />
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>{sortHead('employee', 'Employee')}</TableHead><TableHead>Type</TableHead><TableHead>{sortHead('from', 'From')}</TableHead><TableHead>To</TableHead><TableHead className="text-right">Days</TableHead><TableHead>Status</TableHead>{erganiOn && <TableHead>Ergani</TableHead>}<TableHead /></TableRow></TableHeader>
              <TableBody>
                {paginate(t.rows, page).map((a) => {
                  const filing = erganiByAbsence?.get(a.id);
                  return (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.employee?.contact?.name || nameById.get(a.employee_id) || '—'}</TableCell>
                    <TableCell>{ABSENCE_TYPE_LABELS[a.absence_type]}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDate(a.start_date)}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{formatDate(a.end_date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.working_days ?? '—'}</TableCell>
                    <TableCell><Badge variant={statusBadgeVariant(a.status)} className="capitalize">{a.status}</Badge></TableCell>
                    {erganiOn && (
                      <TableCell>
                        {erganiByAbsence === null
                          ? <Badge variant="warning" title="The Ergani filing log could not be read, so filing is disabled until it loads.">Unknown</Badge>
                          : filing?.status === 'submitted'
                          ? <Badge variant="success" title={`Protocol ${filing.protocol}`}>Filed · {filing.protocol}</Badge>
                          : filing?.status === 'failed'
                            ? <Badge variant="error" title={filing.error ?? ''}>Failed</Badge>
                            : filing?.status === 'cancelled'
                              ? <Badge variant="neutral">Cancelled</Badge>
                              : a.status === 'approved'
                                ? <FileLeaveDialog workspaceId={workspaceId!} absence={a} leaveTypes={leaveTypes} onDone={load} />
                                : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      {canManage && a.status === 'pending' && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" disabled={busyId === a.id} onClick={() => decide(a.id, 'approve')} title="Approve"><Check className="h-4 w-4 text-primary" /></Button>
                          <Button size="sm" variant="ghost" disabled={busyId === a.id} onClick={() => decide(a.id, 'reject')} title="Reject"><X className="h-4 w-4" /></Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          <TablePagination page={page} total={t.rows.length} onPageChange={setPage} label="requests" />
        </CardContent>
      </Card>
    </div>
  );
}

function LogAbsenceDialog({ workspaceId, employees, onDone }: { workspaceId: string; employees: Employee[]; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({ employeeId: '', type: 'vacation' as AbsenceType, start: '', end: '', note: '' });
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const reset = () => setF({ employeeId: '', type: 'vacation', start: '', end: '', note: '' });

  const submit = async () => {
    if (!f.employeeId) { toast({ title: 'Pick an employee', variant: 'destructive' }); return; }
    if (!f.start || !f.end) { toast({ title: 'Dates are required', variant: 'destructive' }); return; }
    if (f.end < f.start) { toast({ title: 'End must be after start', variant: 'destructive' }); return; }
    setSaving(true);
    try { await hrService.recordAbsence(workspaceId, { employee_id: f.employeeId, absence_type: f.type, start_date: f.start, end_date: f.end, note: f.note.trim() || undefined }); toast({ title: 'Time off logged', description: 'Pending approval.' }); setOpen(false); reset(); onDone(); }
    catch (e) { toast({ title: 'Could not log', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />Log Time Off</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Log Time Off</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-employee-id`}>Employee *</Label>
            <SearchableSelect id={`${uid}-employee-id`} value={f.employeeId} onChange={(v) => upd('employeeId', v)} placeholder="Select employee" searchPlaceholder="Search employees…" options={employees.map((e) => ({ value: e.id, label: empName(e) }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-type`}>Type</Label>
            <Select value={f.type} onValueChange={(v) => upd('type', v)}>
              <SelectTrigger id={`${uid}-type`}><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(ABSENCE_TYPE_LABELS) as AbsenceType[]).map((t) => <SelectItem key={t} value={t}>{ABSENCE_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor={`${uid}-start`}>From *</Label><Input id={`${uid}-start`} type="date" value={f.start} onChange={(e) => upd('start', e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor={`${uid}-end`}>To *</Label><Input id={`${uid}-end`} type="date" value={f.end} onChange={(e) => upd('end', e.target.value)} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Working days are computed automatically (weekends and public holidays excluded).</p>
          <div className="space-y-1"><Label htmlFor={`${uid}-note`}>Note</Label><Textarea id={`${uid}-note`} rows={2} value={f.note} onChange={(e) => upd('note', e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Log Time Off</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** File an approved absence to Ergani as a leave declaration (picks the exact Ergani leave code). */
function FileLeaveDialog({ workspaceId, absence, leaveTypes, onDone }: { workspaceId: string; absence: Absence; leaveTypes: ErganiLeaveType[]; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState<string>(absence.ergani_leave_code || DEFAULT_LEAVE_CODE[absence.absence_type] || 'ΑΔΑΛ');

  const submit = async () => {
    if (!code) { toast({ title: 'Pick a leave type', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const res = await hrService.submitLeave(workspaceId, { absence_id: absence.id, ergani_leave_code: code });
      toast({ title: 'Filed to Ergani', description: `Protocol ${res.result.protocol}` });
      setOpen(false); onDone();
    } catch (e) {
      toast({ title: 'Ergani filing failed', description: (e as Error).message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 text-xs"><Send className="h-3.5 w-3.5" />File</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>File Leave to Ergani</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Files this approved absence ({formatDate(absence.start_date)} to {formatDate(absence.end_date)}) as an official leave declaration
            under your workspace's Ergani account. Pick the exact ministry leave type.
          </p>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-code`}>Ergani Leave Type *</Label>
            <Select value={code} onValueChange={setCode}>
              <SelectTrigger id={`${uid}-code`}><SelectValue placeholder="Select leave code" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {leaveTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} · {t.description_en || t.description_el}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <ExternalLink className="h-3 w-3" /> A protocol number is returned and stored on success; Ergani validation errors are shown here.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}File to Ergani</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
