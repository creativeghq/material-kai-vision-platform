import { NoneYet } from '@/components/core/hub/NoneYet';
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Eye, Link2, XCircle as CancelIcon } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { cn } from '@/lib/utils';
import { formatDuration, isStuck } from '@/services/backgroundAgents';
import type { AgentRun, BackgroundAgent } from '@/services/backgroundAgents';

export type AgentAlert = {
  key:    string;
  agent:  BackgroundAgent;
  kind:   'disabled' | 'never-ran' | 'last-failed';
  detail: string;
};

const ALERT_LABEL: Record<AgentAlert['kind'], string> = { disabled: 'Disabled', 'never-ran': 'Never Ran', 'last-failed': 'Last Run Failed' };

export type RunLane = 'needs_you' | 'working' | 'done';

const LANES: readonly { lane: RunLane; label: string; badge: 'warning' | 'info' | 'success'; empty: string }[] = [
  { lane: 'needs_you', label: 'Needs You', badge: 'warning', empty: 'Nothing is waiting on you' },
  { lane: 'working',   label: 'Working',   badge: 'info',    empty: 'No agent is running' },
  { lane: 'done',      label: 'Done',      badge: 'success', empty: 'No finished runs yet' },
];

/** A stuck run is still `processing` in the table, but nothing will move it unless someone acts. */
export function runLane(run: AgentRun): RunLane {
  if (isStuck(run)) return 'needs_you';
  switch (run.status) {
    case 'failed':     return 'needs_you';
    case 'pending':
    case 'processing': return 'working';
    case 'completed':
    case 'cancelled':  return 'done';
  }
}

const DONE_PAGE = 25;

function relTime(iso: string | null): string {
  if (!iso) return '—';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export const AgentRunBoard: React.FC<{
  runs: AgentRun[];
  alerts: AgentAlert[];
  agentMap: Map<string, BackgroundAgent>;
  taskTitle: (run: AgentRun) => string;
  onOpenRun: (runId: string) => void;
  onOpenAgent: (agent: BackgroundAgent) => void;
  onCancel: (runId: string) => void;
}> = ({ runs, alerts, agentMap, taskTitle, onOpenRun, onOpenAgent, onCancel }) => {
  const [doneShown, setDoneShown] = useState(DONE_PAGE);

  const byLane = useMemo(() => {
    const m: Record<RunLane, AgentRun[]> = { needs_you: [], working: [], done: [] };
    for (const r of runs) m[runLane(r)].push(r);
    return m;
  }, [runs]);

  return (
    <div className="grid grid-flow-col auto-cols-[minmax(272px,1fr)] gap-3 overflow-x-auto pb-2">
      {LANES.map(({ lane, label, badge, empty }) => {
        const laneRuns = lane === 'done' ? byLane.done.slice(0, doneShown) : byLane[lane];
        const laneAlerts = lane === 'needs_you' ? alerts : [];
        const count = byLane[lane].length + laneAlerts.length;
        return (
          <section
            key={lane}
            aria-label={label}
            className="flex min-w-0 flex-col rounded-md border border-hairline bg-surface-sunken"
          >
            <header className="flex items-center gap-2 border-b border-hairline px-3 py-2">
              <Badge variant={badge} className="text-xs">{label}</Badge>
              <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
            </header>
            <div className="flex flex-col gap-2 p-2">
              {count === 0 && (
                <p className="px-1 py-6 text-center text-xs text-muted-foreground"><NoneYet>{empty}</NoneYet></p>
              )}

              {laneAlerts.map((al) => (
                <div
                  key={al.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenAgent(al.agent)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenAgent(al.agent); } }}
                  className="panel-interactive cursor-pointer rounded-md border border-hairline bg-card p-3 text-left"
                >
                  <div className="mb-1.5">
                    <Badge variant={al.kind === 'disabled' ? 'neutral' : al.kind === 'last-failed' ? 'error' : 'warning'} className="text-xs">
                      {ALERT_LABEL[al.kind]}
                    </Badge>
                  </div>
                  <p className="text-sm font-semibold leading-snug">{al.agent.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{al.detail}</p>
                </div>
              ))}

              {laneRuns.map((run) => {
                const agent = agentMap.get(run.agent_id);
                const stuck = isStuck(run);
                const active = run.status === 'pending' || run.status === 'processing';
                return (
                  <div
                    key={run.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenRun(run.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenRun(run.id); } }}
                    className={cn(
                      'panel-interactive cursor-pointer rounded-md border border-hairline bg-card p-3 text-left',
                      stuck && 'border-[hsl(var(--warning)/0.5)]',
                    )}
                  >
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                      {agent && <Badge variant="outline" className="text-xs">{agent.name}</Badge>}
                      {stuck && (
                        <Badge variant="warning" className="gap-1 text-xs">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />Stuck
                        </Badge>
                      )}
                      {run.status === 'failed' && <Badge variant="error" className="text-xs">Failed</Badge>}
                      {run.status === 'cancelled' && <Badge variant="neutral" className="text-xs">Cancelled</Badge>}
                      {run.status === 'pending' && <Badge variant="neutral" className="text-xs">Queued</Badge>}
                      {run.parent_run_id && (
                        <Badge variant="outline" className="gap-1 text-xs">
                          <Link2 className="h-3 w-3" aria-hidden="true" />Chain
                        </Badge>
                      )}
                    </div>
                    <p className="line-clamp-2 text-sm font-semibold leading-snug">{taskTitle(run)}</p>
                    {run.status === 'failed' && run.error_message && (
                      <p className="mt-1 line-clamp-2 text-xs text-[hsl(var(--error))]">{run.error_message}</p>
                    )}
                    <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {active ? `Heartbeat ${relTime(run.last_heartbeat)}` : relTime(run.completed_at ?? run.created_at)}
                      </span>
                      {!active && <span className="tabular-nums">· {formatDuration(run.duration_ms)}</span>}
                      <span className="ml-auto flex items-center gap-0.5">
                        {active && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            title="Cancel task"
                            aria-label="Cancel task"
                            onClick={(e) => { e.stopPropagation(); onCancel(run.id); }}
                          >
                            <CancelIcon className="h-3 w-3 text-[hsl(var(--error))]" />
                          </Button>
                        )}
                        {agent && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            title="All runs for this agent"
                            aria-label="All runs for this agent"
                            onClick={(e) => { e.stopPropagation(); onOpenAgent(agent); }}
                          >
                            <Eye className="h-3 w-3" />
                          </Button>
                        )}
                      </span>
                    </div>
                  </div>
                );
              })}

              {lane === 'done' && byLane.done.length > doneShown && (
                <Button variant="ghost" size="sm" className="text-xs" onClick={() => setDoneShown((n) => n + DONE_PAGE)}>
                  Show {Math.min(DONE_PAGE, byLane.done.length - doneShown)} More
                </Button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
};
