/**
 * Background Agents — Monitoring Dashboard
 *
 * Registered agents (edit schedule/model/config, enable or disable) and their run history.
 * Admins can inspect run details, stream live logs, and cancel stuck runs.
 */

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FilterX,
  RefreshCw, CheckCircle, XCircle, Clock, Loader2,
  ChevronDown, ChevronRight, XCircle as CancelIcon, Eye,
  AlertTriangle, Link2, Pencil,
} from 'lucide-react';
import { Button }  from '@/components/core/ui/button';
import { Badge }   from '@/components/core/ui/badge';
import { Switch }  from '@/components/core/ui/switch';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { FilterBar, applyFilters, useFilters } from '@/components/core/filters';
import { AgentLogsViewer }     from './AgentLogsViewer';
import { AgentRunHistoryDrawer } from './AgentRunHistoryDrawer';
import { EditBackgroundAgentDialog } from './EditBackgroundAgentDialog';
import { buildAgentRunFilters } from './backgroundAgentFilters';
import { AgentRunBoard, type AgentAlert } from './AgentRunBoard';
import {
  listAgents, listAllRuns, countRuns, getRun, cancelRun,
  formatDuration, isStuck,
  setAgentEnabled, fetchAgentTypeCatalog, listLlmModelIds,
} from '@/services/backgroundAgents';
import type { AgentRun, AgentRunTotals, AgentTypeCatalogEntry, BackgroundAgent } from '@/services/backgroundAgents';
import { useToast } from '@/hooks/use-toast';
import { statusTone } from '@/utils/statusTone';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { DataFields } from '@/components/shared/DataFields';
import { HubFigures } from '@/components/core/hub';

const STATUS_ICON: Record<string, React.ReactNode> = {
  completed:  <CheckCircle className="h-4 w-4 text-foreground"                 />,
  failed:     <XCircle     className="h-4 w-4 text-[hsl(var(--text-failed))]"                   />,
  processing: <Loader2     className="h-4 w-4 text-muted-foreground animate-spin"     />,
  pending:    <Clock       className="h-4 w-4 text-[hsl(var(--accent-text))]"                />,
  cancelled:  <XCircle     className="h-4 w-4 text-muted-foreground"                  />,
};

type StatusFilter = 'all' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'stuck';

function relTime(iso: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function BackgroundAgentsPage() {
  const { toast } = useToast();

  const [agents,       setAgents]       = useState<BackgroundAgent[]>([]);
  const [runs,         setRuns]         = useState<AgentRun[]>([]);
  const [runTotals,    setRunTotals]    = useState<AgentRunTotals | null>(null);
  const [loading,     setLoading]      = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expanded,     setExpanded]     = useState<string | null>(null);
  const [historyAgent, setHistoryAgent] = useState<BackgroundAgent | null>(null);
  const [editAgent,    setEditAgent]    = useState<BackgroundAgent | null>(null);
  const [togglingId,   setTogglingId]   = useState<string | null>(null);
  const [catalog,      setCatalog]      = useState<AgentTypeCatalogEntry[] | null>(null);
  const [models,       setModels]       = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [agentList, runList, totals] = await Promise.all([
        listAgents(),
        listAllRuns(150),
        countRuns(),
      ]);
      setAgents(agentList);
      setRuns(runList);
      setRunTotals(totals);
    } catch (err: any) {
      toast({ title: 'Failed to load', description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    fetchAgentTypeCatalog().then(setCatalog).catch(() => setCatalog(null));
    listLlmModelIds().then(setModels).catch(() => setModels([]));
  }, []);

  const handleToggleEnabled = async (agent: BackgroundAgent, enabled: boolean) => {
    setTogglingId(agent.id);
    try {
      await setAgentEnabled(agent.id, enabled);
      setAgents(prev => prev.map(a => (a.id === agent.id ? { ...a, enabled } : a)));
      toast({ title: `${agent.name} ${enabled ? 'enabled' : 'disabled'}` });
    } catch (err: any) {
      toast({ title: 'Could not update the agent', description: err.message, variant: 'destructive' });
    } finally {
      setTogglingId(null);
    }
  };

  /** `?run=<id>` — the destination of the "task finished" bell notification. */
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkRunId = searchParams.get('run');
  const view: 'list' | 'board' = searchParams.get('view') === 'board' ? 'board' : 'list';
  const setView = useCallback((next: 'list' | 'board') => {
    setSearchParams(sp => {
      const copy = new URLSearchParams(sp);
      if (next === 'board') copy.set('view', 'board'); else copy.delete('view');
      return copy;
    }, { replace: true });
  }, [setSearchParams]);

  const showStatus = (s: StatusFilter) => { setStatusFilter(s); setView('list'); };

  const openRunInList = useCallback((runId: string) => {
    setView('list');
    setStatusFilter('all');
    setExpanded(runId);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById(`agent-run-${runId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }));
  }, [setView]);
  const deepLinkedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!deepLinkRunId || loading) return;
    if (deepLinkedRef.current === deepLinkRunId) return;
    deepLinkedRef.current = deepLinkRunId;

    let cancelled = false;
    (async () => {
      if (!runs.some(r => r.id === deepLinkRunId)) {
        let fetched: AgentRun | null = null;
        try {
          fetched = await getRun(deepLinkRunId);
        } catch (err: any) {
          toast({ title: 'Could not open that task', description: err.message, variant: 'destructive' });
          return;
        }
        if (cancelled) return;
        if (!fetched) {
          toast({
            title: 'That task is no longer available',
            description: 'Completed runs are kept for 7 days, then deleted.',
          });
          return;
        }
        setRuns(prev => (prev.some(r => r.id === fetched!.id) ? prev : [fetched!, ...prev]));
      }
      if (cancelled) return;
      // A status tab (or a saved filter) can exclude the very run we were sent to open.
      setStatusFilter('all');
      setView('list');
      setExpanded(deepLinkRunId);
      // The row mounts on the next paint; scroll once it is there.
      requestAnimationFrame(() => {
        document.getElementById(`agent-run-${deepLinkRunId}`)
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    })();
    return () => { cancelled = true; };
  }, [deepLinkRunId, loading, runs, toast, setView]);

  /** Collapsing the deep-linked run drops `?run=` so a refresh doesn't re-open it. */
  const toggleExpanded = useCallback((runId: string) => {
    setExpanded(prev => {
      const next = prev === runId ? null : runId;
      if (next === null && runId === deepLinkRunId) {
        setSearchParams(sp => {
          const copy = new URLSearchParams(sp);
          copy.delete('run');
          return copy;
        }, { replace: true });
      }
      return next;
    });
  }, [deepLinkRunId, setSearchParams]);

  const handleCancel = async (runId: string) => {
    try {
      await cancelRun(runId);
      setRuns(prev => prev.map(r =>
        r.id === runId ? { ...r, status: 'cancelled' } : r,
      ));
      toast({ title: 'Task cancelled' });
      countRuns().then(setRunTotals).catch(() => setRunTotals(null));
    } catch (err: any) {
      toast({ title: 'Cancel failed', description: err.message, variant: 'destructive' });
    }
  };

  const agentMap = useMemo(() => new Map(agents.map(a => [a.id, a])), [agents]);

  const getTaskTitle = (run: AgentRun): string => {
    const prompt = run.input_data?.task_prompt as string | undefined;
    if (prompt) return prompt.length > 80 ? prompt.slice(0, 80) + '…' : prompt;
    return agentMap.get(run.agent_id)?.name ?? 'Background Task';
  };

  const filterGroups = useMemo(() => buildAgentRunFilters(runs, agents), [runs, agents]);
  const { values: filterValues, setValues: setFilterValues, filtered: scoped, previewCount } =
    useFilters<AgentRun>(runs, filterGroups);

  // Status is the tab strip, every other dimension is the modal — so the tab counters below
  // are computed over the modal-narrowed set and the two can never disagree.
  const filtered = useMemo(() => {
    if (statusFilter === 'stuck') return scoped.filter(isStuck);
    if (statusFilter === 'processing') return scoped.filter(r => r.status === 'processing' || r.status === 'pending');
    if (statusFilter !== 'all') return scoped.filter(r => r.status === statusFilter);
    return scoped;
  }, [scoped, statusFilter]);

  /** All agent-level alerts, narrowed by the same filter values — used for tab counters. */
  const allAlerts: AgentAlert[] = useMemo(() => {
    const alerts: AgentAlert[] = [];
    agents.forEach(a => {
      if (!a.enabled && (a.trigger_type === 'cron' || a.trigger_type === 'event')) {
        alerts.push({ key: `${a.id}-disabled`, agent: a, kind: 'disabled',
          detail: `${a.trigger_type} agent is disabled — it will never fire` });
      }
      if (a.enabled && a.trigger_type === 'cron' && !a.last_run_at) {
        alerts.push({ key: `${a.id}-never-ran`, agent: a, kind: 'never-ran',
          detail: `cron ${a.schedule ?? '—'} has never fired` });
      }
      // "last-failed" is already visible as the real failed run in the list.
    });
    // An alert has no run row, so match it through a run-shaped stand-in — that way the
    // agent / trigger / date constraints apply to alerts exactly as they do to runs.
    return alerts.filter(al => applyFilters(
      [{
        agent_id:      al.agent.id,
        input_data:    { task_prompt: `${al.agent.name} — ${al.detail}` },
        error_message: al.detail,
        model_used:    null,
        created_at:    al.agent.last_run_at ?? al.agent.created_at,
        started_at:    al.agent.last_run_at,
      }],
      filterGroups,
      filterValues,
    ).length > 0);
  }, [agents, filterGroups, filterValues]);

  /** Alerts are not runs, so they are listed under All only and never counted as a run. */
  const agentAlerts: AgentAlert[] = useMemo(
    () => (statusFilter === 'all' ? allAlerts : []),
    [allAlerts, statusFilter],
  );

  const stats = useMemo(() => ({
    total:     scoped.length,
    running:   scoped.filter(r => r.status === 'processing' || r.status === 'pending').length,
    completed: scoped.filter(r => r.status === 'completed').length,
    failed:    scoped.filter(r => r.status === 'failed').length,
    cancelled: scoped.filter(r => r.status === 'cancelled').length,
    stuck:     scoped.filter(isStuck).length,
  }), [scoped]);

  const totalTile = (n: number | undefined) => (n === undefined ? '—' : formatNumber(n));

  return (
    <div className="space-y-4 sm:space-y-6">

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Scheduled and event-driven agents, and every run they made.</p>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>


      <Card>
        <CardHeader>
          <CardTitle>Agents</CardTitle>
          <CardDescription>Choose when each agent runs, which model it uses, and see its last runs.</CardDescription>
        </CardHeader>
        <CardContent>
          {agents.length === 0 ? (
            <HubEmptyState
              title={loading ? 'Loading agents…' : 'No background agents'}
              description={loading ? undefined : 'Agents are registered by the features that own them (Tech Radar, Job Research) or seeded with the runner.'}
              action={loading ? undefined : <Button size="sm" variant="outline" onClick={load}>Refresh</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Schedule</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Last Run</TableHead>
                  <TableHead>Enabled</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {agents.map(a => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <p className="text-sm font-medium">{a.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{a.agent_type}</p>
                    </TableCell>
                    <TableCell className="text-xs capitalize">{a.trigger_type}</TableCell>
                    <TableCell className="font-mono text-xs">{a.schedule ?? '—'}</TableCell>
                    <TableCell className="font-mono text-xs">{a.model || '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {relTime(a.last_run_at)}
                      {a.last_run_status && (
                        <span className={`ml-1 capitalize ${statusTone(a.last_run_status)}`}>· {a.last_run_status}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={a.enabled}
                        disabled={togglingId === a.id}
                        aria-label={`${a.enabled ? 'Disable' : 'Enable'} ${a.name}`}
                        onCheckedChange={(v) => void handleToggleEnabled(a, v)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => setEditAgent(a)}>
                          <Pencil className="h-3 w-3" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setHistoryAgent(a)}>
                          Runs
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <HubFigures
        figures={[
          { label: 'Total Runs', value: totalTile(runTotals?.total), note: 'Last 7 days', help: 'Every background agent run on record, counted on the server. Finished runs are deleted after 7 days, so this covers the last 7 days plus anything still running. Ignores the filters below.', onClick: () => showStatus('all') },
          { label: 'Running', value: totalTile(runTotals?.running), help: 'Every run that is pending or processing right now, counted on the server. Ignores the filters below.', onClick: () => showStatus('processing') },
          { label: 'Failed', value: totalTile(runTotals?.failed), note: 'Last 7 days', help: 'Every run on record that ended failed, counted on the server. Failed runs are deleted after 7 days. Ignores the filters below.', onClick: () => showStatus('failed') },
          { label: 'Stuck', value: totalTile(runTotals?.stuck), help: 'Every processing run with no heartbeat for more than 8 minutes, counted on the server. Ignores the filters below.', onClick: () => showStatus('stuck') },
          { label: 'Agent Alerts', value: loading ? '—' : formatNumber(allAlerts.length), note: 'Agents, not runs', help: 'Scheduled or event agents that will not run: disabled, or a cron agent that has never fired. Narrowed by the filters below, listed under All, and never counted as a run.', onClick: () => showStatus('all') },
        ]}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <HubSegmented
          aria-label="Layout"
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: 'List' },
            { value: 'board', label: 'Board' },
          ]}
        />

        {view === 'list' && (
          <HubSegmented
            aria-label="Run status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: `All (${stats.total})` },
              { value: 'processing', label: `Running (${stats.running})` },
              { value: 'completed', label: `Completed (${stats.completed})` },
              { value: 'failed', label: `Failed (${stats.failed})` },
              { value: 'cancelled', label: `Cancelled (${stats.cancelled})` },
              { value: 'stuck', label: `Stuck (${stats.stuck})` },
            ] as const satisfies readonly { value: StatusFilter; label: string }[]}
          />
        )}

        <FilterBar
          groups={filterGroups}
          values={filterValues}
          onChange={setFilterValues}
          previewCount={previewCount}
          title="Filter background runs"
          searchPlaceholder="Search task, agent, error…"
        />
      </div>

      {/* Task list */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading tasks…
        </div>
      ) : view === 'board' ? (
        <AgentRunBoard
          runs={scoped}
          alerts={allAlerts}
          agentMap={agentMap}
          taskTitle={getTaskTitle}
          onOpenRun={openRunInList}
          onOpenAgent={setHistoryAgent}
          onCancel={(id) => void handleCancel(id)}
        />
      ) : filtered.length === 0 && agentAlerts.length === 0 ? (
        <HubEmptyState
          variant="filtered"
          title="No runs match"
          description="Adjust the filters, or trigger an agent to see its runs here."
          action={statusFilter !== 'all' ? <Button variant="outline" size="sm" onClick={() => setStatusFilter('all')}><FilterX className="mr-1.5 h-4 w-4" />Show All Runs</Button> : undefined}
        />
      ) : (
        <div className="space-y-2">
          {/* Agent-level health rows — styled identically to task rows */}
          {agentAlerts.map(al => {
            const toneClass =
              al.kind === 'disabled'
                ? 'text-muted-foreground'
                : 'text-[hsl(var(--accent-text))]';
            const statusLabel =
              al.kind === 'disabled' ? 'disabled' : 'never ran';
            return (
              <div key={al.key} className="border rounded-lg overflow-hidden">
                <div
                  role="button"
                  tabIndex={0}
                  className="w-full flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/40 text-left cursor-pointer"
                  onClick={() => setHistoryAgent(al.agent)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setHistoryAgent(al.agent); } }}
                  title="View run history"
                >
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 opacity-0" />

                  <span className="shrink-0">
                    {al.kind === 'disabled'
                      ? <XCircle className="h-4 w-4 text-muted-foreground" />
                      : <AlertTriangle className="h-4 w-4 text-[hsl(var(--accent-text))]" />}
                  </span>

                  <span className="min-w-[10rem] flex-1 truncate text-sm font-medium">
                    {al.agent.name}
                    <span className="text-muted-foreground font-normal"> — {al.detail}</span>
                  </span>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-xs capitalize ${toneClass}`}>{statusLabel}</span>

                    <span className="text-xs text-muted-foreground capitalize">
                      {al.agent.trigger_type}
                    </span>

                    {al.agent.schedule && (
                      <Badge variant="outline" className="text-xs font-mono">
                        {al.agent.schedule}
                      </Badge>
                    )}

                    <span className="text-xs text-muted-foreground">—</span>
                    <span className="text-xs text-muted-foreground">
                      {relTime(al.agent.last_run_at)}
                    </span>

                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      title="View agent history"
                      onClick={(e) => { e.stopPropagation(); setHistoryAgent(al.agent); }}
                    >
                      <Eye className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}

          {filtered.map((run) => {
            const agent      = agentMap.get(run.agent_id);
            const isExpanded = expanded === run.id;
            const isLive     = run.status === 'processing';
            const stuck      = isStuck(run);

            return (
              <div id={`agent-run-${run.id}`} key={run.id} className={`border rounded-lg overflow-hidden ${stuck ? 'border-hairline' : ''}`}>
                <div
                  role="button"
                  tabIndex={0}
                  className="w-full flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/40 text-left cursor-pointer"
                  onClick={() => toggleExpanded(run.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpanded(run.id); } }}
                >
                  {isExpanded
                    ? <ChevronDown  className="h-4 w-4 text-muted-foreground shrink-0" />
                    : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />}

                  <span className="shrink-0">{STATUS_ICON[run.status] ?? STATUS_ICON.pending}</span>

                  <span className="min-w-[10rem] flex-1 truncate text-sm font-medium">
                    {getTaskTitle(run)}
                  </span>

                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={`text-xs capitalize ${statusTone(run.status)}`}>
                      {run.status}
                    </span>

                    {stuck && (
                      <span className="text-xs inline-flex items-center text-[hsl(var(--accent-text))]">
                        <AlertTriangle className="h-3 w-3 mr-1" />stuck
                      </span>
                    )}

                    {run.recovery_attempts > 0 && (
                      <Badge variant="outline" className="text-xs">
                        recovered {run.recovery_attempts}×
                      </Badge>
                    )}

                    {agent && (
                      <Badge variant="outline" className="text-xs">
                        {agent.name}
                      </Badge>
                    )}

                    {run.delegated_to_python && (
                      <Badge variant="secondary" className="text-xs">Python</Badge>
                    )}

                    {run.parent_run_id && (
                      <Badge variant="outline" className="text-xs">
                        <Link2 className="h-3 w-3 mr-1" />chain
                      </Badge>
                    )}

                    <span className="text-xs text-muted-foreground">
                      {formatDuration(run.duration_ms)}
                    </span>

                    <span className="text-xs text-muted-foreground">
                      {formatDate(run.created_at, { withTime: true })}
                    </span>

                    {(run.status === 'pending' || run.status === 'processing') && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 ml-1"
                        title="Cancel task"
                        onClick={(e) => { e.stopPropagation(); handleCancel(run.id); }}
                      >
                        <CancelIcon className="h-3 w-3 text-[hsl(var(--text-failed))]" />
                      </Button>
                    )}

                    {agent && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        title="All runs for this agent"
                        onClick={(e) => { e.stopPropagation(); setHistoryAgent(agent); }}
                      >
                        <Eye className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 space-y-3 border-t bg-muted/20">
                    {run.input_data?.task_prompt && (
                      <div className="pt-3">
                        <p className="text-xs font-semibold text-muted-foreground mb-1">Task</p>
                        <p className="text-sm whitespace-pre-wrap">{run.input_data.task_prompt as string}</p>
                      </div>
                    )}

                    {/* Metadata grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-muted-foreground">
                      <div><span className="font-semibold">In:</span> {formatNumber(run.input_tokens)} tok</div>
                      <div><span className="font-semibold">Out:</span> {formatNumber(run.output_tokens)} tok</div>
                      {run.credits_debited > 0 && (
                        <div><span className="font-semibold">Credits:</span> {run.credits_debited.toFixed(2)}</div>
                      )}
                      {run.model_used && (
                        <div className="truncate"><span className="font-semibold">Model:</span> {run.model_used}</div>
                      )}
                      {run.triggered_by && (
                        <div className="capitalize"><span className="font-semibold">Trigger:</span> {run.triggered_by}</div>
                      )}
                      {run.trigger_event_type && (
                        <div className="truncate"><span className="font-semibold">Event:</span> {run.trigger_event_type}</div>
                      )}
                      {run.parent_run_id && (
                        <div className="truncate">
                          <span className="font-semibold">Parent run:</span>{' '}
                          <code className="text-xs">{run.parent_run_id.slice(0, 8)}…</code>
                        </div>
                      )}
                      {run.python_job_id && (
                        <div className="truncate">
                          <span className="font-semibold">Python job:</span>{' '}
                          <code className="text-xs">{run.python_job_id.slice(0, 8)}…</code>
                        </div>
                      )}
                      <div>
                        <span className="font-semibold">Heartbeat:</span> {relTime(run.last_heartbeat)}
                      </div>
                      {run.started_at && (
                        <div><span className="font-semibold">Started:</span> {relTime(run.started_at)}</div>
                      )}
                    </div>

                    {run.error_message && (
                      <div className="text-xs text-[hsl(var(--error))] bg-[hsl(var(--error-bg))] rounded-sm p-2">
                        {run.error_message}
                      </div>
                    )}

                    {run.output_data && Object.keys(run.output_data).length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground mb-1">Output</p>
                        {typeof (run.output_data as any).report === 'string' ? (
                          <div className="text-sm whitespace-pre-wrap bg-background rounded border p-3 max-h-64 overflow-y-auto">
                            {(run.output_data as any).report}
                          </div>
                        ) : (
                          <DataFields data={run.output_data} raw className="text-xs bg-background rounded-sm border border-hairline p-3 overflow-auto max-h-64" />
                        )}
                      </div>
                    )}

                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">
                        Logs {isLive && <span className="text-muted-foreground ml-1">● live</span>}
                      </p>
                      <AgentLogsViewer runId={run.id} live={isLive} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <EditBackgroundAgentDialog
        agent={editAgent}
        catalog={catalog}
        models={models}
        onClose={() => setEditAgent(null)}
        onSaved={load}
      />

      <AgentRunHistoryDrawer
        agent={historyAgent}
        open={!!historyAgent}
        onClose={() => setHistoryAgent(null)}
      />

    </div>
  );
}
