import React, { useCallback, useEffect, useState } from 'react';
import { ListChecks, Loader2, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Input } from '@/components/core/ui/input';
import { HubEmptyState, HubPanel } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatDate, fromLocalISODate, todayLocalISO } from '@/utils/datetime';
import { crmLeadsService, type Lead, type LeadTask } from '@/services/crmLeadsService';

export const LeadTasksPanel: React.FC<{ lead: Pick<Lead, 'id' | 'workspace_id'>; canEdit: boolean; refreshKey?: number }> = ({ lead, canEdit, refreshKey }) => {
  const { toast } = useToast();
  const [tasks, setTasks] = useState<LeadTask[] | null>(null);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setTasks(await crmLeadsService.listTasks(lead.id)); }
    catch (e) {
      setTasks([]);
      toast({ title: 'Could not load tasks', description: (e as Error).message, variant: 'destructive' });
    }
  }, [lead.id, toast]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const act = async (fn: () => Promise<unknown>, failTitle: string) => {
    setBusy(true);
    try { await fn(); await load(); }
    catch (e) { toast({ title: failTitle, description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const add = () => {
    if (!title.trim()) return;
    void act(async () => {
      await crmLeadsService.addTask(lead, title, due || null);
      setTitle('');
      setDue('');
    }, 'Could not add the task');
  };

  const today = todayLocalISO();
  const open = (tasks ?? []).filter((t) => !t.done).length;

  return (
    <HubPanel title={open ? `Tasks (${open} open)` : 'Tasks'}>
      {tasks === null ? (
        <div className="flex justify-center py-3"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
      ) : tasks.length === 0 && !canEdit ? (
        <HubEmptyState icon={ListChecks} title="No tasks" description="This lead had no tasks." />
      ) : (
        <ul className="divide-y divide-hairline">
          {tasks.map((t) => {
            const overdue = !t.done && !!t.due_date && t.due_date < today;
            const dueToday = !t.done && t.due_date === today;
            return (
              <li key={t.id} className="flex items-start gap-2 py-1.5">
                <Checkbox className="mt-0.5" checked={t.done} disabled={!canEdit || busy} aria-label={`Mark "${t.title}" ${t.done ? 'not done' : 'done'}`}
                  onCheckedChange={(v) => void act(() => crmLeadsService.updateTask(t.id, { done: v === true }), 'Could not update the task')} />
                <div className="min-w-0 flex-1">
                  <div className={`text-sm ${t.done ? 'text-muted-foreground line-through' : ''}`}>{t.title}</div>
                  {t.due_date && (
                    <div className={`text-[11px] ${overdue ? 'text-[hsl(var(--error))]' : dueToday ? 'text-[hsl(var(--warning))]' : 'text-muted-foreground'}`}>
                      Due {formatDate(fromLocalISODate(t.due_date))}{overdue ? ' · overdue' : dueToday ? ' · today' : ''}
                    </div>
                  )}
                </div>
                {canEdit && (
                  <Button size="icon" variant="ghost" className="h-6 w-6" aria-label={`Delete "${t.title}"`} disabled={busy}
                    onClick={() => { if (confirm('Delete this task?')) void act(() => crmLeadsService.deleteTask(t.id), 'Could not delete the task'); }}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (
        <div className="mt-2 space-y-1.5">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task, e.g. Send samples"
            onKeyDown={(e) => { if (e.key === 'Enter') add(); }} disabled={busy} />
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="Due Date" value={due} min={today} onChange={(e) => setDue(e.target.value)} className="h-8 flex-1" disabled={busy} />
            <Button size="sm" variant="outline" onClick={add} disabled={busy || !title.trim()}><Plus className="mr-1 h-3.5 w-3.5" />Add</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">A task with a due date reminds the lead owner at 09:00 that day. Open tasks move to the deal when the lead converts.</p>
        </div>
      )}
    </HubPanel>
  );
};
