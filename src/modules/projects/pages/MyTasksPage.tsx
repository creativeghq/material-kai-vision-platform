import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckSquare, ListTodo, Loader2, MessageSquare, Diamond, AlertTriangle, CalendarClock, CalendarDays, CalendarX, CheckCircle2, Eye, EyeOff, FolderKanban, Hourglass, RefreshCw, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { HubEmptyState, HubSection, HubSegmented, type HubSegment } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/core/ui/sheet';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { warrantyClaimService, taskGateBlocks } from '@/modules/crm/services/warrantyClaimService';
import { projectsService, type MyTask, type TaskStatus } from '../services/projectsService';
import { TASK_PRIORITY_RANK, TASK_STATUSES, TASK_STATUS_LABEL, isTaskPriority } from '../taskVocabulary';
import { DueLabel, PriorityTag, daysFromToday } from '../components/tasks/taskBits';
import { TaskComments } from '../components/tasks/TaskDrawer';

type Scope = 'mine' | 'assigned';

const SCOPES: readonly HubSegment<Scope>[] = [
  { value: 'mine', label: 'All My Work', title: 'Assigned to you, plus unassigned tasks in your projects' },
  { value: 'assigned', label: 'Assigned to Me', title: 'Only tasks someone gave you' },
];

const GROUPS = [
  { key: 'overdue', label: 'Overdue', icon: AlertTriangle },
  { key: 'today', label: 'Today', icon: CalendarClock },
  { key: 'week', label: 'Next 7 Days', icon: CalendarDays },
  { key: 'later', label: 'Later', icon: Hourglass },
  { key: 'undated', label: 'No Date', icon: CalendarX },
  { key: 'done', label: 'Done', icon: CheckCircle2 },
] as const satisfies readonly { key: string; label: string; icon: LucideIcon }[];
type GroupKey = (typeof GROUPS)[number]['key'];

function groupOf(t: MyTask): GroupKey {
  if (t.status === 'done') return 'done';
  const d = daysFromToday(t.due_date ?? t.end_date);
  if (d === null) return 'undated';
  if (d < 0) return 'overdue';
  if (d === 0) return 'today';
  if (d <= 7) return 'week';
  return 'later';
}

/** Every task that is the caller's across all projects in the workspace, grouped by when it is due. */
export const MyTasksPage: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState<MyTask[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<Scope>('mine');
  const [showDone, setShowDone] = useState(false);
  const [discussing, setDiscussing] = useState<MyTask | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setRows(await projectsService.listMyTasks(activeWorkspaceId));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [activeWorkspaceId]);
  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => (rows ?? []).filter((t) => scope === 'mine' || t.assigned_to_me), [rows, scope]);
  const grouped = useMemo(() => {
    const m = new Map<GroupKey, MyTask[]>();
    const rank = (t: MyTask) => (isTaskPriority(t.priority) ? TASK_PRIORITY_RANK[t.priority] : 9);
    for (const t of visible) {
      const g = groupOf(t);
      if (!m.has(g)) m.set(g, []);
      m.get(g)!.push(t);
    }
    for (const list of m.values()) list.sort((a, b) => rank(a) - rank(b));
    return m;
  }, [visible]);
  const openCount = visible.filter((t) => t.status !== 'done').length;

  const setStatus = async (t: MyTask, status: TaskStatus) => {
    if (status === 'done') {
      try {
        const gate = await warrantyClaimService.taskGate(t.id);
        if (taskGateBlocks(gate)) {
          toast({ title: 'Mandatory steps outstanding', description: gate.reason, variant: 'destructive' });
          return;
        }
      } catch (err) {
        toast({ title: 'Could not check the task', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
        return;
      }
    }
    setRows((prev) => prev?.map((r) => (r.id === t.id ? { ...r, status } : r)) ?? prev);
    try {
      await projectsService.setMyTaskStatus(t.id, status);
    } catch (err) {
      toast({ title: 'Failed to update task', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
      void load();
    }
  };

  /** A project you own opens on the task; one you were only assigned into opens the discussion here. */
  const open = (t: MyTask) => {
    if (t.owns_project) navigate(`/projects/${t.project_id}?tab=tasks&task=${t.id}`);
    else setDiscussing(t);
  };

  const overdue = grouped.get('overdue')?.length ?? 0;
  const today = grouped.get('today')?.length ?? 0;
  const headline = rows === null || openCount === 0 ? 'My Tasks'
    : `${openCount} open ${openCount === 1 ? 'task' : 'tasks'}${overdue > 0 ? `, ${overdue} overdue` : today > 0 ? `, ${today} due today` : ''}.`;

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        icon={ListTodo}
        title={headline}
        subtitle="Everything on your plate, across every project"
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'My Tasks' }]}
      />
      <main className="space-y-8 px-4 pb-8 pt-1 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <HubSegmented options={SCOPES} value={scope} onChange={setScope} aria-label="Which tasks" />
          <Button variant="outline" size="sm" className="ml-auto" onClick={() => setShowDone((v) => !v)}>
            {showDone ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            {showDone ? 'Hide Done' : 'Show Done'}
          </Button>
        </div>

        {failed ? (
          <div className="dashboard-card p-6 text-sm text-primary">
            Your tasks could not be loaded. This is not the same as having none — try again.
            <Button variant="outline" size="sm" className="ml-3" onClick={() => void load()}><RefreshCw className="h-4 w-4" />Retry</Button>
          </div>
        ) : rows === null ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : openCount === 0 && !showDone ? (
          <div className="dashboard-card">
            <HubEmptyState
              icon={CheckSquare}
              title="Nothing on your plate"
              description={scope === 'assigned'
                ? 'Nobody has assigned you a task. Unassigned tasks in your own projects are under "All My Work".'
                : 'Tasks assigned to you, and unassigned tasks in projects you run, collect here.'}
              action={<Button onClick={() => navigate('/projects')}><FolderKanban className="h-4 w-4" />Open Projects</Button>}
            />
          </div>
        ) : (
          GROUPS.filter((g) => (g.key !== 'done' || showDone) && (grouped.get(g.key)?.length ?? 0) > 0).map((g) => (
            <HubSection key={g.key} icon={g.icon} title={g.label} note={String(grouped.get(g.key)!.length)}>
              <ul>
                {grouped.get(g.key)!.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-b border-hairline py-3 sm:flex-nowrap">
                    <Select value={t.status} onValueChange={(v) => void setStatus(t, v as TaskStatus)}>
                      <SelectTrigger aria-label={`Status of ${t.title}`} className="h-9 w-[132px] shrink-0"><SelectValue /></SelectTrigger>
                      <SelectContent>{TASK_STATUSES.map((s) => <SelectItem key={s} value={s}>{TASK_STATUS_LABEL[s]}</SelectItem>)}</SelectContent>
                    </Select>
                    <div className="order-first min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
                      <button
                        type="button"
                        onClick={() => open(t)}
                        className={cn('block max-w-full truncate text-left text-base hover:underline', t.status === 'done' && 'text-muted-foreground line-through')}
                      >
                        {t.is_milestone && <Diamond className="mr-1 inline h-3 w-3" aria-label="Milestone" />}
                        {t.title}
                      </button>
                      <p className="truncate text-sm text-muted-foreground">
                        {t.owns_project
                          ? <Link to={`/projects/${t.project_id}?tab=tasks`} className="hover:text-foreground hover:underline">{t.project_name}</Link>
                          : t.project_name}
                        {t.parent_title && <> · {t.parent_title}</>}
                        {!t.assigned_to_me && <> · unassigned</>}
                      </p>
                    </div>
                    <PriorityTag priority={t.priority} />
                    {t.comment_count > 0 && (
                      <span className="flex items-center gap-0.5 text-xs tabular-nums text-muted-foreground">
                        <MessageSquare className="h-3 w-3" aria-hidden="true" />{t.comment_count}
                      </span>
                    )}
                    <DueLabel date={t.due_date ?? t.end_date} done={t.status === 'done'} className="w-24 text-right text-sm" />
                  </li>
                ))}
              </ul>
            </HubSection>
          ))
        )}
      </main>

      <Sheet open={!!discussing} onOpenChange={(v) => { if (!v) { setDiscussing(null); void load(); } }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {discussing && (
            <>
              <SheetHeader className="space-y-1">
                <SheetDescription className="text-xs">{discussing.project_name}</SheetDescription>
                <SheetTitle className="font-sans">{discussing.title}</SheetTitle>
              </SheetHeader>
              <div className="mt-4">
                <TaskComments taskId={discussing.id} onChanged={() => {}} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default MyTasksPage;
