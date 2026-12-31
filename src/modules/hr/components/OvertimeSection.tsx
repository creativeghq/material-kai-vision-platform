import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Plus, Loader2, Timer, Send, Trash2, Pencil, CheckCircle2, Undo2, Check, X } from 'lucide-react';
import { EditOvertimeDialog } from './EditOvertimeDialog';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { hrService, OVERTIME_KINDS, OVERTIME_KIND_LABELS, type Employee, type Overtime, type OvertimeKind } from '../services/hrService';
import { SectionHeader, EmptyState, FILING_STATUS_LABELS, filingVariant } from './_shared';
import { Badge } from '@/components/core/ui/badge';
import { HUB_FILTER_ALL, HubCellEmpty, HubCellLink, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar, useHubTable, type HubTableField } from '@/components/core/hub';
import { ErganiFilingDialog } from './ErganiFilingDialog';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { formatDate } from '@/utils/datetime';

const empName = (e: Employee) => e.contact?.name || 'Unnamed';

export function OvertimeSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [entries, setEntries] = useState<Overtime[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [erganiOn, setErganiOn] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  // #409: a mistyped entry could only be DELETED. Once filed it is locked in `submitted` by
  // the CHECK, and the way out of that is Ergani -> Cancel.
  const [editing, setEditing] = useState<Overtime | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const [o, e] = await Promise.all([hrService.listOvertime(workspaceId), hrService.listEmployees(workspaceId)]);
      setEntries(o.overtime); setEmployees(e.employees); setSelected(new Set());
      setPage((p) => clampPage(p, o.overtime.length));
    } catch (err) {
      toast({ title: 'Failed to load overtime', description: (err as Error).message, variant: 'destructive' });
    } finally { setLoading(false); }
    if (canManage) {
      const st = await hrService.getErganiStatus(workspaceId).catch(() => null);
      setErganiOn(!!st?.has_password && !!st?.enabled);
    }
  }, [workspaceId, canManage, toast]);
  useEffect(() => { void load(); }, [load]);

  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, empName(e)])), [employees]);
  const fields = useMemo<HubTableField<Overtime>[]>(() => {
    const who = (o: Overtime) => o.employee?.contact?.name || nameById.get(o.employee_id) || null;
    return [
      { id: 'employee', sortValue: who, searchText: who, filterValue: who, filterLabel: 'Employee' },
      { id: 'date', sortValue: (o) => o.work_date },
      { id: 'hours', sortValue: (o) => Number(o.hours ?? 0) },
      { id: 'reason', searchText: (o) => o.reason },
      { id: 'kind', filterValue: (o) => o.kind ?? 'unset', filterLabel: 'Kind', filterOptionLabel: (v) => OVERTIME_KIND_LABELS[v as OvertimeKind] ?? 'Not Set' },
      { id: 'payroll', filterValue: (o) => (o.approved_at ? 'approved' : 'pending'), filterLabel: 'Payroll', filterOptionLabel: (v) => (v === 'approved' ? 'Approved' : 'Not Approved') },
      { id: 'status', sortValue: (o) => o.status, filterValue: (o) => o.status, filterLabel: 'Status', filterOptionLabel: (v) => FILING_STATUS_LABELS[v] ?? v },
    ];
  }, [nameById]);
  const t = useHubTable(entries, fields);
  useEffect(() => { setPage(1); }, [t.search, t.filters]);
  const sortHead = (id: string, label: string, align?: 'right') => (
    <HubSortButton active={t.sort?.columnId === id ? t.sort.direction : undefined} align={align} onClick={() => t.toggleSort(id)}>{label}</HubSortButton>
  );
  const ariaSort = (id: string) => (t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined);
  const draftIds = useMemo(() => entries.filter((e) => e.status !== 'submitted').map((e) => e.id), [entries]);
  const pendingHours = useMemo(
    () => entries.filter((e) => e.status !== 'submitted').reduce((sum, e) => sum + Number(e.hours ?? 0), 0),
    [entries],
  );

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const remove = async (id: string) => {
    if (!confirm('Delete this overtime record?')) return;
    if (!workspaceId) return;
    setBusyId(id);
    try { await hrService.deleteOvertime(workspaceId, id); toast({ title: 'Overtime deleted' }); load(); }
    catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  const setApproval = async (o: Overtime, approved: boolean) => {
    if (!workspaceId) return;
    setBusyId(o.id);
    try {
      const r = await hrService.approveOvertime(workspaceId, o.id, approved);
      toast({
        title: approved ? 'Overtime approved for payroll' : 'Approval withdrawn',
        description: r.payroll_run_exists ? `A ${o.work_date.slice(0, 7)} payroll draft already exists. Open it in Payroll and press Recalculate to pick this change up.` : undefined,
      });
      load();
    } catch (e) { toast({ title: 'Could not change approval', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  if (loading) return <Skeleton className="h-64 w-full" />;

  const selectedIds = [...selected];

  return (
    <div className="space-y-4">
      <SectionHeader icon={Timer}
        title="Overtime"
        subtitle={pendingHours > 0 ? `${pendingHours.toFixed(2)} h not yet filed` : 'Filed to Ergani as Ε8 (αναγγελία υπερωρίας)'}
        actions={canManage && workspaceId && employees.length > 0 ? (
          <div className="flex gap-2">
            {erganiOn && selectedIds.length > 0 && (
              <ErganiFilingDialog
                trigger={<Button size="sm" variant="outline"><Send className="h-4 w-4" />File {selectedIds.length} to Ergani</Button>}
                title="File Overtime"
                description="One Ε8 carrying every selected entry, built from Ergani’s live template. Review the values, complete anything left blank, then file."
                loadPreview={() => hrService.submitOvertime(workspaceId, { overtime_ids: selectedIds, preview: true })}
                submit={(document) => hrService.submitOvertime(workspaceId, { overtime_ids: selectedIds, document })}
                onDone={load}
              />
            )}
            <OvertimeDialog workspaceId={workspaceId} employees={employees} onDone={load} />
          </div>
        ) : undefined}
      />
      <Card>
        <CardContent className="p-0">
          {entries.length > 8 && (
            <HubToolbar
              search={t.search}
              onSearchChange={t.setSearch}
              searchPlaceholder="Search employee or reason"
              filters={<>
                <HubFilterSelect label="Employee" value={t.filters.employee ?? HUB_FILTER_ALL} options={t.filterOptions.employee} onChange={(v) => t.setFilter('employee', v)} />
                <HubFilterSelect label="Kind" value={t.filters.kind ?? HUB_FILTER_ALL} options={t.filterOptions.kind} onChange={(v) => t.setFilter('kind', v)} />
                <HubFilterSelect label="Payroll" value={t.filters.payroll ?? HUB_FILTER_ALL} options={t.filterOptions.payroll} onChange={(v) => t.setFilter('payroll', v)} />
                <HubFilterSelect label="Status" value={t.filters.status ?? HUB_FILTER_ALL} options={t.filterOptions.status} onChange={(v) => t.setFilter('status', v)} />
                <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
              </>}
            />
          )}
          {entries.length > 0 && t.rows.length === 0 ? (
            <EmptyState icon={Timer} variant="filtered" title="No overtime matches your filters" action={<Button size="sm" variant="outline" onClick={t.reset}><X className="h-4 w-4" />Clear Filters</Button>} />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={Timer}
              title="No overtime recorded"
              hint="Log the hours worked beyond the schedule, then file them as an Ε8."
              action={canManage && workspaceId && employees.length > 0
                ? <OvertimeDialog workspaceId={workspaceId} employees={employees} onDone={load} />
                : undefined}
            />
          ) : (
            <Table>
              <TableHeader><TableRow>
                {canManage && erganiOn && (
                  <TableHead className="w-10">
                    <Checkbox
                      checked={draftIds.length > 0 && draftIds.every((id) => selected.has(id))}
                      onCheckedChange={(v) => setSelected(v ? new Set(draftIds) : new Set())}
                      aria-label="Select all unfiled overtime"
                    />
                  </TableHead>
                )}
                <TableHead aria-sort={ariaSort('employee')}>{sortHead('employee', 'Employee')}</TableHead>
                <TableHead aria-sort={ariaSort('date')}>{sortHead('date', 'Date')}</TableHead>
                <TableHead className="hidden md:table-cell">From</TableHead><TableHead className="hidden md:table-cell">To</TableHead>
                <TableHead className="text-right" aria-sort={ariaSort('hours')}>{sortHead('hours', 'Hours', 'right')}</TableHead>
                <TableHead className="hidden sm:table-cell">Kind</TableHead>
                <TableHead className="hidden lg:table-cell">Reason</TableHead>
                <TableHead>Payroll</TableHead>
                <TableHead aria-sort={ariaSort('status')}>{sortHead('status', 'Status')}</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {paginate(t.rows, page).map((o) => (
                  <TableRow key={o.id}>
                    {canManage && erganiOn && (
                      <TableCell>
                        {o.status !== 'submitted' && (
                          <Checkbox checked={selected.has(o.id)} onCheckedChange={() => toggle(o.id)} aria-label={`Select overtime on ${formatDate(o.work_date)}`} />
                        )}
                      </TableCell>
                    )}
                    <TableCell className="font-medium">
                      {o.employee?.contact
                        ? <HubCellLink to={`/crm/contacts/${o.employee.contact.id}`} className="block max-w-[14rem] truncate">{o.employee.contact.name}</HubCellLink>
                        : nameById.get(o.employee_id) ? <span className="block max-w-[14rem] truncate">{nameById.get(o.employee_id)}</span> : <HubCellEmpty />}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDate(o.work_date)}</TableCell>
                    <TableCell className="hidden md:table-cell tabular-nums">{o.start_time?.slice(0, 5)}</TableCell>
                    <TableCell className="hidden md:table-cell tabular-nums">{o.end_time?.slice(0, 5)}</TableCell>
                    <TableCell className="text-right tabular-nums">{Number(o.hours ?? 0).toFixed(2)}</TableCell>
                    <TableCell className="hidden sm:table-cell text-sm">{o.kind ? OVERTIME_KIND_LABELS[o.kind] : <Badge variant="warning">Not Set</Badge>}{o.on_public_holiday && <span className="block text-xs text-muted-foreground">Public holiday</span>}</TableCell>
                    <TableCell className="hidden lg:table-cell text-sm text-muted-foreground"><span className="block max-w-[220px] truncate" title={o.reason}>{o.reason}</span></TableCell>
                    <TableCell>{o.approved_at ? <Badge variant="success">Approved</Badge> : <Badge variant="neutral">Not Approved</Badge>}</TableCell>
                    <TableCell>
                      <Badge variant={filingVariant(o.status)}>{FILING_STATUS_LABELS[o.status] ?? o.status}</Badge>
                      {o.ergani_protocol && <span className="block text-xs text-muted-foreground font-mono">{o.ergani_protocol}</span>}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {canManage && !o.approved_at && o.kind && (
                        <Button size="sm" variant="ghost" disabled={busyId === o.id} onClick={() => setApproval(o, true)} title="Approve for payroll" aria-label="Approve for payroll">
                          <CheckCircle2 className="h-4 w-4" />
                        </Button>
                      )}
                      {canManage && o.approved_at && (
                        <Button size="sm" variant="ghost" disabled={busyId === o.id} onClick={() => setApproval(o, false)} title="Withdraw approval" aria-label="Withdraw approval">
                          <Undo2 className="h-4 w-4" />
                        </Button>
                      )}
                      {canManage && o.status !== 'submitted' && !o.approved_at && (
                        <Button size="sm" variant="ghost" disabled={busyId === o.id} onClick={() => setEditing(o)} title="Edit">
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                      {canManage && o.status !== 'submitted' && !o.approved_at && (
                        <Button size="sm" variant="ghost" disabled={busyId === o.id} onClick={() => remove(o.id)} title="Delete">
                          {busyId === o.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 text-destructive" />}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <TablePagination page={page} total={t.rows.length} onPageChange={setPage} label="entries" />
        </CardContent>
      </Card>

      {editing && workspaceId && (
        <EditOvertimeDialog
          workspaceId={workspaceId} entry={editing}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); load(); }}
        />
      )}
    </div>
  );
}

function OvertimeDialog({ workspaceId, employees, onDone }: { workspaceId: string; employees: Employee[]; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({ employeeId: '', date: '', start: '', end: '', reason: '', note: '', kind: '' });
  const [holiday, setHoliday] = useState(false);
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const reset = () => { setF({ employeeId: '', date: '', start: '', end: '', reason: '', note: '', kind: '' }); setHoliday(false); };

  // Mirrors the SQL generated column so the operator sees the same number the row will carry.
  const hours = useMemo(() => {
    if (!f.start || !f.end || f.end <= f.start) return null;
    const [sh, sm] = f.start.split(':').map(Number);
    const [eh, em] = f.end.split(':').map(Number);
    return ((eh * 60 + em) - (sh * 60 + sm)) / 60;
  }, [f.start, f.end]);

  const save = async () => {
    if (!f.employeeId) { toast({ title: 'Pick an employee', variant: 'destructive' }); return; }
    if (!f.date) { toast({ title: 'Date is required', variant: 'destructive' }); return; }
    if (!f.start || !f.end || f.end <= f.start) { toast({ title: 'End time must be after start time', variant: 'destructive' }); return; }
    if (!f.kind) { toast({ title: 'Pick additional work or overtime', variant: 'destructive' }); return; }
    if (!f.reason.trim()) { toast({ title: 'Reason is required', description: 'Ergani rejects an overtime declaration without a justification.', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await hrService.createOvertime(workspaceId, {
        employee_id: f.employeeId, work_date: f.date, start_time: f.start, end_time: f.end,
        reason: f.reason.trim(), note: f.note.trim() || null,
        kind: f.kind as OvertimeKind, on_public_holiday: holiday,
      });
      toast({ title: 'Overtime recorded' });
      setOpen(false); reset(); onDone();
    } catch (e) {
      toast({ title: 'Could not record overtime', description: (e as Error).message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />Log Overtime</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Log Overtime</DialogTitle></DialogHeader>
        <div className="space-y-5">
          <FormSection title="When" description={hours == null ? 'Overtime is declared within a single work date.' : `${hours.toFixed(2)} hours.`}>
            <FormGrid cols={1}>
              <FormField label="Employee" htmlFor={`${uid}-employee-id`}>
                <SearchableSelect id={`${uid}-employee-id`} value={f.employeeId} onChange={(v) => upd('employeeId', v)} placeholder="Select employee" searchPlaceholder="Search employees…" options={employees.map((e) => ({ value: e.id, label: empName(e) }))} />
              </FormField>
            </FormGrid>
            <FormGrid cols={3}>
              <FormField label="Date"><Input type="date" value={f.date} onChange={(e) => upd('date', e.target.value)} /></FormField>
              <FormField label="From"><Input type="time" value={f.start} onChange={(e) => upd('start', e.target.value)} /></FormField>
              <FormField label="To"><Input type="time" value={f.end} onChange={(e) => upd('end', e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Classification">
            <FormGrid cols={2}>
              <FormField label="Kind" htmlFor={`${uid}-kind`} hint="Decides the pay premium set in Payroll Settings.">
                <Select value={f.kind} onValueChange={(v) => upd('kind', v)}>
                  <SelectTrigger id={`${uid}-kind`}><SelectValue placeholder="Select kind" /></SelectTrigger>
                  <SelectContent>{OVERTIME_KINDS.map((k) => <SelectItem key={k} value={k}>{OVERTIME_KIND_LABELS[k]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <div className="flex items-center gap-2 sm:pt-6">
                <Checkbox id={`${uid}-holiday`} checked={holiday} onCheckedChange={(v) => setHoliday(v === true)} />
                <Label htmlFor={`${uid}-holiday`} className="text-xs">Public Holiday</Label>
              </div>
              <FormField label="Reason" className="sm:col-span-2">
                <Input value={f.reason} onChange={(e) => upd('reason', e.target.value)} placeholder="e.g. Urgent customer delivery" />
              </FormField>
              <FormField label="Note" optional className="sm:col-span-2"><Textarea rows={2} value={f.note} onChange={(e) => upd('note', e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Record Overtime</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
