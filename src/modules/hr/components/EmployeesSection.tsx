import { countOf } from '@/utils/countOf';
import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { CustomFieldsPanel, useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, ExternalLink, Loader2, Pencil, Users, Mail, Send, Check, X } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { ContractsSection } from '@/components/features/contracts/ContractsSection';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { workspaceManagementService } from '@/services/workspaceManagementService';
import {
  hrService, type Employee, type Department, type EmploymentType, type EmployeeStatus, type PayBasis,
  type ErganiSubmission, EMPLOYMENT_TYPE_LABELS, EMPLOYEE_STATUS_LABELS, PAY_BASIS_LABELS,
} from '../services/hrService';
import { SectionHeader, EmptyState } from './_shared';
import { ErganiFilingDialog } from './ErganiFilingDialog';
import { parseDecimal } from '@/utils/decimal';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { FilterBar, scopedFilterValue, useFilters } from '@/components/core/filters';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { buildEmployeeFilters } from './hrFilters';
import { Badge } from '@/components/core/ui/badge';
import { statusBadgeVariant } from '@/utils/recordDisplay';
import { HubCellEmpty, HubCellLink, HubSortButton, useHubTable, type HubTableField } from '@/components/core/hub';

const empName = (e: Employee) => e.contact?.name || [e.contact?.first_name, e.contact?.last_name].filter(Boolean).join(' ') || 'Unnamed';

export function EmployeesSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const employeeCf = useCustomFieldColumns('employee', employees);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [page, setPage] = useState(1);
  // Ergani Ε3 (hire announcement) state — whether the workspace can file, and who already has been.
  const [erganiOn, setErganiOn] = useState(false);
  // null = the filing state could not be read: unknown, so no File button (a duplicate legal filing).
  const [hireFilings, setHireFilings] = useState<Map<string, ErganiSubmission> | null>(new Map());

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const [e, d] = await Promise.all([hrService.listEmployees(workspaceId), hrService.listDepartments(workspaceId)]);
      setEmployees(e.employees); setDepartments(d.departments);
      setPage((p) => clampPage(p, e.employees.length));
    } catch (err) { toast({ title: 'Failed to load employees', description: (err as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }

    // Secondary enrichment (edge round-trip) — loaded AFTER the roster is on screen so the
    // direct-DB list never waits on it.
    if (canManage) {
      const [status, state] = await Promise.all([
        hrService.getErganiStatus(workspaceId).catch(() => null),
        hrService.erganiFilingState(workspaceId, 'employee').catch(() => null),
      ]);
      setErganiOn(!!status?.has_password && !!status?.enabled);
      setHireFilings(state ? new Map(state.submissions.filter((s) => s.entity_id).map((s) => [s.entity_id as string, s])) : null);
    }
  }, [workspaceId, canManage, toast]);
  useEffect(() => { void load(); }, [load]);

  const deptName = useCallback((id: string | null) => departments.find((d) => d.id === id)?.name ?? '—', [departments]);

  const employeeCfGroup = useCustomFieldFilters('employee', employees).group;
  const filterGroups = useMemo(
    () => [...buildEmployeeFilters(employees, departments), ...(employeeCfGroup ? [employeeCfGroup] : [])],
    [employees, departments, employeeCfGroup]);
  const { values: filterValues, setValues: setFilterValues, filtered, previewCount, activeCount, reset: resetFilters } =
    useFilters<Employee>(employees, filterGroups);
  // A narrowed roster is a different list — restart at the first page.
  useEffect(() => { setPage(1); }, [filterValues]);
  const sortFields = useMemo<HubTableField<Employee>[]>(() => [
    { id: 'name', sortValue: empName },
    { id: 'position', sortValue: (e) => e.contact?.position },
    { id: 'department', sortValue: (e) => (e.department_id ? deptName(e.department_id) : null) },
    { id: 'type', sortValue: (e) => (e.employment_type ? EMPLOYMENT_TYPE_LABELS[e.employment_type] : null) },
    { id: 'status', sortValue: (e) => EMPLOYEE_STATUS_LABELS[e.status] },
    { id: 'absence', sortValue: (e) => e.total_absence_days },
    { id: 'leave', sortValue: (e) => e.remaining_leave_days },
  ], [deptName]);
  const t = useHubTable(filtered, sortFields);
  const sortHead = (id: string, label: string, align?: 'right') => (
    <HubSortButton active={t.sort?.columnId === id ? t.sort.direction : undefined} align={align} onClick={() => t.toggleSort(id)}>{label}</HubSortButton>
  );
  const ariaSort = (id: string) => (t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined);
  const scopedDepartmentId = scopedFilterValue(filterValues, 'department');
  const scopedEmploymentType = scopedFilterValue(filterValues, 'employment_type');
  const newEmployeeScope = {
    departmentId: departments.some((d) => d.id === scopedDepartmentId) ? scopedDepartmentId : undefined,
    employmentType: scopedEmploymentType && scopedEmploymentType in EMPLOYMENT_TYPE_LABELS
      ? scopedEmploymentType as EmploymentType
      : undefined,
  };

  if (loading) return <Skeleton className="h-64 w-full" />;

  return (
    <div className="space-y-4">
      <SectionHeader icon={Users} title="Employees" subtitle={countOf(employees.length, 'person', 'people')} actions={canManage && workspaceId ? <AddEmployeeDialog workspaceId={workspaceId} departments={departments} onDone={load} {...newEmployeeScope} /> : undefined} />
      {employees.length > 0 && (
        <FilterBar
          groups={filterGroups}
          values={filterValues}
          onChange={setFilterValues}
          previewCount={previewCount}
          title="Filter employees"
          searchPlaceholder="Search employees…"
        >{employeeCf.picker}</FilterBar>
      )}
      <Card>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <EmptyState
              icon={Users}
              variant={activeCount > 0 ? 'filtered' : 'empty'}
              title={activeCount > 0 ? 'No employees match your filters' : 'No employees yet'}
              hint={activeCount > 0
                ? `${employees.length} ${employees.length === 1 ? 'person is' : 'people are'} on the roster — the current constraints exclude all of them.`
                : canManage ? 'The roster the rest of HR reads: payroll, schedules, time off and Ergani filings all start from a person being here.' : undefined}
              // Filtered-empty offers the way back to the full list, never "Add employee" —
              // inviting somebody with a 400-person roster and a department filter set to add a
              // 401st is how the same person ends up on the payroll twice.
              action={activeCount > 0
                ? <Button size="sm" variant="outline" onClick={resetFilters}><X className="h-4 w-4" />Clear Filters</Button>
                : canManage && workspaceId
                  ? <AddEmployeeDialog workspaceId={workspaceId} departments={departments} onDone={load} />
                  : undefined}
            />
          ) : (
            <Table>
              <TableHeader><TableRow>
                <TableHead aria-sort={ariaSort('name')}>{sortHead('name', 'Name')}</TableHead>
                <TableHead className="hidden md:table-cell" aria-sort={ariaSort('position')}>{sortHead('position', 'Position')}</TableHead>
                <TableHead className="hidden lg:table-cell" aria-sort={ariaSort('department')}>{sortHead('department', 'Department')}</TableHead>
                <TableHead className="hidden lg:table-cell" aria-sort={ariaSort('type')}>{sortHead('type', 'Type')}</TableHead>
                <TableHead aria-sort={ariaSort('status')}>{sortHead('status', 'Status')}</TableHead>
                <TableHead className="hidden md:table-cell text-right" aria-sort={ariaSort('absence')}>{sortHead('absence', 'Absence', 'right')}</TableHead>
                <TableHead className="hidden sm:table-cell text-right" aria-sort={ariaSort('leave')}>{sortHead('leave', 'Leave left', 'right')}</TableHead>
                {erganiOn && <TableHead className="hidden md:table-cell">Ε3</TableHead>}
                {employeeCf.columns.map((d) => <TableHead key={d.id} className={employeeCf.isNumeric(d) ? 'text-right' : undefined}>{d.label}</TableHead>)}
                <TableHead />
              </TableRow></TableHeader>
              <TableBody>
                {paginate(t.rows, page).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        {canManage
                          ? <button type="button" onClick={() => setEditing(e)} className="block max-w-[16rem] truncate text-left font-semibold text-primary hover:underline" title={empName(e)}>{empName(e)}</button>
                          : e.crm_contact_id
                            ? <HubCellLink to={`/crm/contacts/${e.crm_contact_id}`} className="block max-w-[16rem] truncate">{empName(e)}</HubCellLink>
                            : <span className="block max-w-[16rem] truncate" title={empName(e)}>{empName(e)}</span>}
                        {e.on_leave_today && <Badge variant="warning" className="shrink-0">On Leave</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{e.contact?.position ? <span className="block max-w-[14rem] truncate" title={e.contact.position}>{e.contact.position}</span> : <HubCellEmpty />}</TableCell>
                    <TableCell className="hidden lg:table-cell">{e.department_id ? deptName(e.department_id) : <HubCellEmpty />}</TableCell>
                    <TableCell className="hidden lg:table-cell">{e.employment_type ? EMPLOYMENT_TYPE_LABELS[e.employment_type] : <HubCellEmpty />}</TableCell>
                    <TableCell><Badge variant={statusBadgeVariant(e.status)}>{EMPLOYEE_STATUS_LABELS[e.status]}</Badge></TableCell>
                    <TableCell className="hidden md:table-cell text-right tabular-nums">{e.total_absence_days}</TableCell>
                    <TableCell className="hidden sm:table-cell text-right tabular-nums">{e.remaining_leave_days}</TableCell>
                    {erganiOn && (
                      <TableCell className="hidden md:table-cell">
                        {hireFilings === null
                          ? <Badge variant="warning" title="The Ergani filing log could not be read, so filing is disabled until it loads.">Unknown</Badge>
                          : hireFilings.get(e.id)?.status === 'submitted'
                          ? <Badge variant="success" title={`Protocol ${hireFilings.get(e.id)?.protocol}`}>Filed · {hireFilings.get(e.id)?.protocol}</Badge>
                          : canManage && workspaceId
                            ? <ErganiFilingDialog
                                trigger={<Button size="sm" variant="outline" className="h-7 text-xs"><Send className="h-3.5 w-3.5" />File Ε3</Button>}
                                title="File Hire Announcement"
                                description="Built from Ergani’s live Ε3 template using this employee’s record. Review the values, complete anything left blank, then file. Codes you fill in repeatedly can be saved on the employee so they prefill next time."
                                loadPreview={() => hrService.submitHire(workspaceId, { employee_id: e.id, preview: true })}
                                submit={(document) => hrService.submitHire(workspaceId, { employee_id: e.id, document })}
                                onDone={load}
                              />
                            : <HubCellEmpty />}
                      </TableCell>
                    )}
                    {employeeCf.columns.map((d) => <TableCell key={d.id} className={employeeCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}>{employeeCf.cell(e, d)}</TableCell>)}
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {canManage && workspaceId && <InviteButton workspaceId={workspaceId} employee={e} onDone={load} />}
                        {canManage && <Button variant="ghost" size="sm" onClick={() => setEditing(e)} title="Edit"><Pencil className="h-4 w-4" /></Button>}
                        {e.crm_contact_id && <Button asChild variant="ghost" size="sm"><Link to={`/crm/contacts/${e.crm_contact_id}`} title="Open CRM contact"><ExternalLink className="h-4 w-4" /></Link></Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <TablePagination page={page} total={filtered.length} onPageChange={setPage} label="employees" />
        </CardContent>
      </Card>

      {editing && workspaceId && (
        <EditEmployeeDialog workspaceId={workspaceId} employee={editing} departments={departments} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
}

function AddEmployeeDialog({ workspaceId, departments, onDone, departmentId, employmentType }: { workspaceId: string; departments: Department[]; onDone: () => void; departmentId?: string; employmentType?: EmploymentType }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const blankForm = () => ({ name: '', email: '', position: '', department_id: departmentId ?? '', employment_type: employmentType ?? 'full_time' as EmploymentType, start_date: '', allowance: '20', pay_basis: 'monthly' as PayBasis, salary: '', hourly: '', weekly: '40', vat: '', amka: '', children: '0', workStart: '', workEnd: '' });
  const [f, setF] = useState(blankForm);

  // App Launcher deep-link: /hr?tab=employees&new=employee opens this Add-employee dialog.
  useEffect(() => {
    if (searchParams.get('new') === 'employee') {
      setOpen(true);
      const p = new URLSearchParams(searchParams);
      p.delete('new');
      setSearchParams(p, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const newCustomFields = useCreateFormCustomFields('employee');
  const reset = () => { setF(blankForm()); setWorkDays([1, 2, 3, 4, 5]); newCustomFields.reset(); };

  const submit = async () => {
    if (!f.name.trim()) { toast({ title: 'Name is required', variant: 'destructive' }); return; }
    const missingCf = newCustomFields.missing();
    if (missingCf.length) { toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await hrService.createEmployee(workspaceId, {
        contact: { name: f.name.trim(), email: f.email.trim() || undefined, position: f.position.trim() || undefined, vat_number: f.vat.trim() || undefined },
        employment_type: f.employment_type, start_date: f.start_date || null,
        annual_leave_allowance_days: Number(f.allowance) || 0,
        department_id: f.department_id || null, pay_basis: f.pay_basis,
        monthly_salary: f.pay_basis === 'monthly' ? parseDecimal(f.salary) : null,
        hourly_rate: f.pay_basis === 'hourly' ? parseDecimal(f.hourly) : null,
        weekly_hours: f.pay_basis === 'hourly' ? parseDecimal(f.weekly) : null,
        amka: f.amka.trim() || null, dependent_children: Number(f.children) || 0,
        work_start_time: f.workStart || null, work_end_time: f.workEnd || null, work_days: workDays,
        custom_fields: newCustomFields.value,
      });
      toast({ title: 'Employee added' }); setOpen(false); reset(); onDone();
    } catch (e) { toast({ title: 'Could not add employee', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); reset(); }}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />Add Employee</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Employee</DialogTitle>
          <DialogDescription>Create a new employee record with role, employment type and compensation.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <FormSection title="Person">
            <FormGrid>
              <FormField label="Full Name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => upd('name', e.target.value)} placeholder="Jane Doe" /></FormField>
              <FormField label="Email" optional><Input type="email" value={f.email} onChange={(e) => upd('email', e.target.value)} /></FormField>
              <FormField label="Position" optional><Input value={f.position} onChange={(e) => upd('position', e.target.value)} placeholder="Designer" /></FormField>
              <FormField label="VAT number" optional hint="For Ergani."><Input value={f.vat} onChange={(e) => upd('vat', e.target.value)} className="font-mono" maxLength={9} placeholder="9 digits" /></FormField>
              <FormField label="AMKA" optional hint="Social security no. — for Ergani."><Input value={f.amka} onChange={(e) => upd('amka', e.target.value)} className="font-mono" maxLength={11} placeholder="11 digits" /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Employment">
            <FormGrid>
              <FormField label="Department" optional>
                <Select value={f.department_id || 'none'} onValueChange={(v) => upd('department_id', v === 'none' ? '' : v)}>
                  <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">—</SelectItem>{departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Employment Type">
                <Select value={f.employment_type} onValueChange={(v) => upd('employment_type', v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((t) => <SelectItem key={t} value={t}>{EMPLOYMENT_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Start date" optional><Input type="date" value={f.start_date} onChange={(e) => upd('start_date', e.target.value)} /></FormField>
              <FormField label="Leave (Days)"><Input type="number" min={0} value={f.allowance} onChange={(e) => upd('allowance', e.target.value)} /></FormField>
            </FormGrid>
            <WorkingTimeFields start={f.workStart} end={f.workEnd} days={workDays} onStart={(v) => upd('workStart', v)} onEnd={(v) => upd('workEnd', v)} onToggleDay={(n) => setWorkDays((d) => d.includes(n) ? d.filter((x) => x !== n) : [...d, n].sort())} />
          </FormSection>
          <FormSection title="Pay">
            <FormGrid>
              <FormField label="Pay basis">
                <Select value={f.pay_basis} onValueChange={(v) => upd('pay_basis', v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(PAY_BASIS_LABELS) as PayBasis[]).map((b) => <SelectItem key={b} value={b}>{PAY_BASIS_LABELS[b]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              {f.pay_basis === 'monthly'
                ? <FormField label="Monthly Salary"><Input type="text" inputMode="decimal" value={f.salary} onChange={(e) => upd('salary', e.target.value)} placeholder="0" /></FormField>
                : <>
                    <FormField label="Hourly Rate"><Input type="text" inputMode="decimal" value={f.hourly} onChange={(e) => upd('hourly', e.target.value)} placeholder="0" /></FormField>
                    <FormField label="Weekly Hours" hint="→ hours/day"><Input type="text" inputMode="decimal" value={f.weekly} onChange={(e) => upd('weekly', e.target.value)} placeholder="40" /></FormField>
                  </>}
              <FormField label="Dependent Children" hint="Tax credit."><Input type="number" min={0} value={f.children} onChange={(e) => upd('children', e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
          {newCustomFields.section}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Add Employee</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InviteButton({ workspaceId, employee, onDone }: { workspaceId: string; employee: Employee; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const { activeWorkspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [email, setEmail] = useState(employee.contact?.email ?? '');

  const submit = async () => {
    if (!email.trim()) { toast({ title: 'Email is required', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const r = await hrService.inviteEmployee(workspaceId, employee.id, email.trim());
      if (r.requires_invite) {
        await workspaceManagementService.inviteByEmail({
          workspaceId, workspaceName: activeWorkspace?.name ?? 'the workspace', role: 'employee',
          email: email.trim(), crmContactId: r.crm_contact_id ?? undefined,
        });
        toast({ title: 'Workspace invitation sent', description: 'They already have an account — their portal opens once they accept.' });
      } else {
        toast({ title: 'Portal invite sent', description: 'They’ll get an email to set a password.' });
      }
      setOpen(false); onDone();
    } catch (e) { toast({ title: 'Invite failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="ghost" size="sm" title="Invite to employee portal"><Mail className="h-4 w-4" /></Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Invite {empName(employee)} to the portal</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">They’ll get a login limited to their own HR self-service — their profile, onboarding, time-off requests and documents. They cannot see other employees, sales, finance or CRM.</p>
          <div className="space-y-1"><Label htmlFor={`${uid}-email`}>Work Email *</Label><Input id={`${uid}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Send Invite</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditEmployeeDialog({ workspaceId, employee, departments, onClose, onDone }: { workspaceId: string; employee: Employee; departments: Department[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<EmployeeStatus>(employee.status);
  const [deptId, setDeptId] = useState(employee.department_id ?? '');
  const [payBasis, setPayBasis] = useState<PayBasis>(employee.pay_basis ?? 'monthly');
  const [salary, setSalary] = useState(employee.monthly_salary != null ? String(employee.monthly_salary) : '');
  const [hourly, setHourly] = useState(employee.hourly_rate != null ? String(employee.hourly_rate) : '');
  const [weekly, setWeekly] = useState(employee.weekly_hours != null ? String(employee.weekly_hours) : '40');
  const [allowance, setAllowance] = useState(String(employee.annual_leave_allowance_days ?? 0));
  const [vat, setVat] = useState(employee.contact?.vat_number ?? '');
  const [amka, setAmka] = useState(employee.amka ?? '');
  const [children, setChildren] = useState(String(employee.dependent_children ?? 0));
  const [workStart, setWorkStart] = useState(employee.work_start_time ? String(employee.work_start_time).slice(0, 5) : '');
  const [workEnd, setWorkEnd] = useState(employee.work_end_time ? String(employee.work_end_time).slice(0, 5) : '');
  const [workDays, setWorkDays] = useState<number[]>(employee.work_days ?? [1, 2, 3, 4, 5]);
  const [pin, setPin] = useState('');

  const submit = async () => {
    setSaving(true);
    try {
      await hrService.updateEmployee(workspaceId, {
        employee_id: employee.id, status, department_id: deptId || null, pay_basis: payBasis,
        monthly_salary: payBasis === 'monthly' ? parseDecimal(salary) : null,
        hourly_rate: payBasis === 'hourly' ? parseDecimal(hourly) : null,
        weekly_hours: payBasis === 'hourly' ? parseDecimal(weekly) : null,
        annual_leave_allowance_days: Number(allowance) || 0,
        amka: amka.trim() || null, dependent_children: Number(children) || 0,
        work_start_time: workStart || null, work_end_time: workEnd || null, work_days: workDays,
        contact: { vat_number: vat.trim() || null },
      });
      if (pin.trim()) await hrService.setEmployeePin(workspaceId, employee.id, pin.trim());
      toast({ title: 'Employee updated' }); onDone();
    } catch (e) { toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{empName(employee)}</DialogTitle></DialogHeader>
        <div className="space-y-5">
          <FormSection title="Employment">
            <FormGrid>
              <FormField label="Status">
                <Select value={status} onValueChange={(v) => setStatus(v as EmployeeStatus)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(EMPLOYEE_STATUS_LABELS) as EmployeeStatus[]).map((s) => <SelectItem key={s} value={s}>{EMPLOYEE_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Department" optional>
                <Select value={deptId || 'none'} onValueChange={(v) => setDeptId(v === 'none' ? '' : v)}>
                  <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">—</SelectItem>{departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Annual Leave (Days)"><Input type="number" min={0} value={allowance} onChange={(e) => setAllowance(e.target.value)} /></FormField>
            </FormGrid>
            <WorkingTimeFields start={workStart} end={workEnd} days={workDays} onStart={setWorkStart} onEnd={setWorkEnd} onToggleDay={(n) => setWorkDays((d) => d.includes(n) ? d.filter((x) => x !== n) : [...d, n].sort())} />
          </FormSection>
          <FormSection title="Pay">
            <FormGrid>
              <FormField label="Pay basis">
                <Select value={payBasis} onValueChange={(v) => setPayBasis(v as PayBasis)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(PAY_BASIS_LABELS) as PayBasis[]).map((b) => <SelectItem key={b} value={b}>{PAY_BASIS_LABELS[b]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              {payBasis === 'monthly'
                ? <FormField label="Monthly Salary"><Input type="text" inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} /></FormField>
                : <FormField label="Hourly Rate"><Input type="text" inputMode="decimal" value={hourly} onChange={(e) => setHourly(e.target.value)} /></FormField>}
              {payBasis === 'hourly' && (
                <FormField label="Weekly Hours" hint="→ hours/day"><Input type="text" inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} placeholder="40" /></FormField>
              )}
              <FormField label="Dependent Children" hint="Tax credit."><Input type="number" min={0} value={children} onChange={(e) => setChildren(e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Ergani and Kiosk">
            <FormGrid>
              <FormField label="VAT number" optional hint="For Ergani."><Input value={vat} onChange={(e) => setVat(e.target.value)} className="font-mono" maxLength={9} placeholder="9 digits" /></FormField>
              <FormField label="AMKA" optional hint="Social security no. — for Ergani."><Input value={amka} onChange={(e) => setAmka(e.target.value)} className="font-mono" maxLength={11} placeholder="11 digits" /></FormField>
              <FormField label="Kiosk PIN" optional hint="4–8 digits; blank = unchanged."><Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="font-mono" maxLength={8} placeholder="••••" inputMode="numeric" /></FormField>
            </FormGrid>
          </FormSection>
        </div>
        <CustomFieldsPanel recordType="employee" recordId={employee.id} record={employee as unknown as Record<string, unknown>} placement="all" asCard className="mt-4" />
        {/* Employment contracts for this employee (HR context — admin-only via RLS). */}
        <div className="border-t border-hairline mt-4 pt-4">
          <ContractsSection workspaceId={workspaceId} context="hr" subject={{ hr_employee_id: employee.id }} heading="Employment contracts" defaultCounterparty={{ name: empName(employee), email: employee.contact?.email }} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const WEEKDAYS: [string, number][] = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 7]];
function WorkingTimeFields({ start, end, days, onStart, onEnd, onToggleDay }: {
  start: string; end: string; days: number[]; onStart: (v: string) => void; onEnd: (v: string) => void; onToggleDay: (n: number) => void;
}) {
  return (
    <div className="space-y-2 rounded-md border border-hairline p-3">
      <span className="font-semibold text-xs text-muted-foreground">Working time <span className="normal-case">(drives lateness alerts + kiosk)</span></span>
      <FormGrid>
        <FormField label="Start"><Input type="time" value={start} onChange={(e) => onStart(e.target.value)} /></FormField>
        <FormField label="End"><Input type="time" value={end} onChange={(e) => onEnd(e.target.value)} /></FormField>
      </FormGrid>
      <div className="flex gap-1 flex-wrap">
        {WEEKDAYS.map(([lbl, n]) => (
          <button type="button" key={n} aria-pressed={days.includes(n)} onClick={() => onToggleDay(n)}
            className={`px-2.5 py-1 text-xs border transition-colors ${days.includes(n) ? 'border-[hsl(var(--accent-text))] bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : 'border-border text-muted-foreground hover:bg-muted'}`}>
            {lbl}
          </button>
        ))}
      </div>
    </div>
  );
}
