import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { HubSubViews, HubIconTile } from '@/components/core/hub';
import { Plus, Loader2, ClipboardCheck, Circle, CheckCircle2, Trash2, Layers, Check, X } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { hrService, type OnboardingTask, type Employee } from '../services/hrService';
import { SectionHeader, EmptyState } from './_shared';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { formatDate, todayLocalISO } from '@/utils/datetime';

const empName = (e: Employee) => e.contact?.name || 'Unnamed';

export function OnboardingSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [tasks, setTasks] = useState<OnboardingTask[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [donePage, setDonePage] = useState(1);
  /** Checklists as templates (#322): apply a saved one to an employee, or keep one you have built. */
  const [applyTo, setApplyTo] = useState<{ id: string; name: string } | null>(null);
  const [saveFrom, setSaveFrom] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try { const [t, e] = await Promise.all([hrService.listOnboarding(workspaceId), hrService.listEmployees(workspaceId)]); setTasks(t.tasks); setEmployees(e.employees); }
    catch (err) { toast({ title: 'Failed to load onboarding', description: (err as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  const byEmployee = useMemo(() => {
    const m = new Map<string, { name: string; tasks: OnboardingTask[] }>();
    for (const t of tasks) {
      const name = t.employee?.contact?.name || employees.find((e) => e.id === t.employee_id)?.contact?.name || 'Employee';
      const cur = m.get(t.employee_id) ?? { name, tasks: [] };
      cur.tasks.push(t); m.set(t.employee_id, cur);
    }
    return [...m.entries()];
  }, [tasks, employees]);

  const toggle = async (id: string) => {
    if (!workspaceId) return;
    setBusy(id);
    try { await hrService.toggleOnboardingTask(workspaceId, id); load(); }
    catch (e) { toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const del = async (id: string) => {
    if (!workspaceId) return;
    try { await hrService.deleteOnboardingTask(workspaceId, id); load(); }
    catch (e) { toast({ title: 'Delete failed', description: (e as Error).message, variant: 'destructive' }); }
  };

  const renderCard = ([empId, { name, tasks: list }]: (typeof byEmployee)[number]) => {
            const done = list.filter((t) => t.status === 'done').length;
            const pct = list.length ? Math.round((done / list.length) * 100) : 0;
            return (
              <Card key={empId}>
                <CardContent className="p-[1.625rem]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3"><HubIconTile icon={ClipboardCheck} /><span className="truncate text-lg font-medium">{name}</span></div>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-muted-foreground">{done}/{list.length}</span>
                      {canManage && (
                        <>
                          <button onClick={() => setApplyTo({ id: empId, name })} title="Apply a checklist template to this employee" className="grid h-9 w-9 place-items-center rounded-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                            <Plus className="h-4 w-4" />
                          </button>
                          <button onClick={() => setSaveFrom({ id: empId, name })} title="Save this checklist as a reusable template" className="grid h-9 w-9 place-items-center rounded-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                            <Layers className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 h-2.5 overflow-hidden rounded-[2px] bg-[hsl(var(--track))]"><div className="h-full rounded-[2px] bg-primary" style={{ width: `${pct}%` }} /></div>
                  <div className="mt-3 space-y-1">
                    {list.map((t) => (
                      <div key={t.id} className="group flex min-h-[2.5rem] items-center gap-2.5">
                        <button disabled={!canManage || busy === t.id} onClick={() => toggle(t.id)} className="shrink-0 cursor-pointer disabled:cursor-default">
                          {t.status === 'done' ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Circle className="h-4 w-4 text-muted-foreground" />}
                        </button>
                        <span className={`text-sm flex-1 ${t.status === 'done' ? 'line-through text-muted-foreground' : ''}`}>{t.title}</span>
                        {t.due_date && (
                          <span
                            className={`text-xs shrink-0 ${t.status !== 'done' && t.due_date < todayLocalISO() ? 'text-destructive font-medium' : 'text-muted-foreground'}`}
                            title={t.status !== 'done' && t.due_date < todayLocalISO() ? 'Overdue' : 'Due Date'}
                          >
                            due {formatDate(t.due_date)}
                          </span>
                        )}
                        {canManage && <button onClick={() => del(t.id)} className="text-muted-foreground hover:text-destructive cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
  };
  const isComplete = (e: (typeof byEmployee)[number]) => e[1].tasks.every((t) => t.status === 'done');
  const inProgress = byEmployee.filter((e) => !isComplete(e));
  const completed = byEmployee.filter(isComplete);
  const cardGrid = (rows: typeof byEmployee, pg: number, setPg: (n: number) => void) => (
    <>
      <div className="grid gap-5 lg:grid-cols-2">{paginate(rows, clampPage(pg, rows.length, 10), 10).map(renderCard)}</div>
      <TablePagination page={clampPage(pg, rows.length, 10)} pageSize={10} total={rows.length} onPageChange={setPg} label="people" className="border-t-0 px-0" />
    </>
  );

  if (loading) return <Skeleton className="h-64 w-full" />;

  return (
    <div className="space-y-4">
      <SectionHeader icon={ClipboardCheck} title="Onboarding" subtitle={`${tasks.filter((t) => t.status === 'pending').length} pending tasks`} actions={canManage && workspaceId && employees.length > 0 ? <AddTaskDialog workspaceId={workspaceId} employees={employees} onDone={load} /> : undefined} />
      {byEmployee.length === 0 ? (
        <Card><CardContent><EmptyState icon={ClipboardCheck} title="No onboarding in progress" hint="Hiring a candidate seeds a default checklist automatically." /></CardContent></Card>
      ) : (
        <HubSubViews
          aria-label="Onboarding sections"
          views={[
            { id: 'active', label: 'In Progress', icon: Circle, count: inProgress.length, content: inProgress.length === 0
              ? <Card><CardContent><EmptyState icon={ClipboardCheck} title="Everyone is onboarded" hint="Every checklist is complete." /></CardContent></Card>
              : cardGrid(inProgress, activePage, setActivePage) },
            { id: 'done', label: 'Completed', icon: CheckCircle2, count: completed.length, hidden: completed.length === 0, content: cardGrid(completed, donePage, setDonePage) },
          ]}
        />
      )}

      {applyTo && (
        <TemplatePickerDialog
          entityType="hr_onboarding"
          open
          onOpenChange={(v) => { if (!v) { setApplyTo(null); void load(); } }}
          hrEmployeeId={applyTo.id}
        />
      )}
      {saveFrom && (
        <SaveAsTemplateDialog
          entityType="hr_onboarding"
          sourceId={saveFrom.id}
          open
          onOpenChange={(v) => { if (!v) setSaveFrom(null); }}
          defaultTitle={`${saveFrom.name} onboarding`}
        />
      )}
    </div>
  );
}

function AddTaskDialog({ workspaceId, employees, onDone }: { workspaceId: string; employees: Employee[]; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');

  const submit = async () => {
    if (!employeeId || !title.trim()) { toast({ title: 'Employee and task are required', variant: 'destructive' }); return; }
    setSaving(true);
    try { await hrService.addOnboardingTask(workspaceId, { employee_id: employeeId, title: title.trim(), due_date: due || undefined }); toast({ title: 'Task added' }); setOpen(false); setTitle(''); setDue(''); onDone(); }
    catch (e) { toast({ title: 'Could not add', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />Add task</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Add Onboarding Task</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-employee-id`}>Employee *</Label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger id={`${uid}-employee-id`}><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{empName(e)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label htmlFor={`${uid}-title`}>Task *</Label><Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Sign NDA" /></div>
          <div className="space-y-1"><Label htmlFor={`${uid}-due`}>Due Date</Label><Input id={`${uid}-due`} type="date" value={due} onChange={(e) => setDue(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Add task</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
