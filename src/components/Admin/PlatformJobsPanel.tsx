import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

import { describeCron } from '@/components/Admin/BackgroundAgents/cronSchedule';
import {
  HubEmptyState, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar, HUB_FILTER_ALL, useHubTable, type HubTableField,
} from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Switch } from '@/components/core/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, paginate } from '@/components/core/ui/table-pagination';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { setAgentEnabled } from '@/services/backgroundAgents';
import { formatDate, timeAgo } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

type JobState = 'succeeded' | 'failed' | 'no_answer' | 'interrupted' | 'running' | 'waiting' | 'off';

interface JobRow {
  key: string; name: string; description: string; area: string; risk: 'standard' | 'money' | 'legal'; kind: 'job' | 'agent';
  schedule: string | null; enabled: boolean; can_switch: boolean; only_when_needed: boolean; retries: boolean;
  next_run_at: string | null; last_checked_at: string | null; state: JobState; last_run_at: string | null;
  duration_ms: number | null; result: string | null; runs_7d: number; failures_7d: number; credits_7d: number | null;
}
interface JobRun { id: string; started_at: string; duration_ms: number | null; result: string | null; attempt: number; state: JobState }

const STATE: Record<JobState, { label: string; tone: 'success' | 'warning' | 'error' | 'info' | 'neutral'; rank: number }> = {
  failed: { label: 'Failed', tone: 'error', rank: 0 },
  interrupted: { label: 'Stopped Halfway', tone: 'error', rank: 1 },
  no_answer: { label: 'No Answer', tone: 'warning', rank: 2 },
  running: { label: 'Running', tone: 'info', rank: 3 },
  succeeded: { label: 'Worked', tone: 'success', rank: 4 },
  waiting: { label: 'Not Run Yet', tone: 'neutral', rank: 5 },
  off: { label: 'Off', tone: 'neutral', rank: 6 },
};
const stateOf = (s: string) => STATE[s as JobState] ?? { label: 'Unknown', tone: 'warning' as const, rank: 2 };

const duration = (ms: number | null) =>
  ms == null ? '—' : ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 60000).toFixed(1)}m`;
const scheduleLabel = (j: JobRow) => (j.schedule ? describeCron(j.schedule) ?? j.schedule : 'When asked');

const FIELDS: HubTableField<JobRow>[] = [
  { id: 'job', sortValue: (j) => j.name, searchText: (j) => `${j.name} ${j.key} ${j.description}` },
  { id: 'area', sortValue: (j) => j.area, filterValue: (j) => j.area, filterLabel: 'Area' },
  { id: 'last_run', sortValue: (j) => j.last_run_at },
  { id: 'state', sortValue: (j) => stateOf(j.state).rank, filterValue: (j) => j.state, filterLabel: 'Result', filterOptionLabel: (v) => stateOf(v).label },
  { id: 'runs', sortValue: (j) => j.runs_7d },
  { id: 'failed', sortValue: (j) => j.failures_7d },
  { id: 'next', sortValue: (j) => j.next_run_at },
];

/** Every scheduled job and background agent: what it does, whether it really worked, and when it runs next. */
export const PlatformJobsPanel: React.FC = () => {
  const { toast } = useToast();
  const [jobs, setJobs] = useState<JobRow[] | null>(null);
  const [tick, setTick] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<JobRow | null>(null);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_platform_jobs');
    if (e) { setError(e.message); return; }
    const d = data as unknown as { engine_last_tick: string | null; jobs: JobRow[] };
    setError(null);
    setTick(d.engine_last_tick);
    setJobs(d.jobs);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60000);
    return () => clearInterval(t);
  }, [load]);

  const ranked = useMemo(() => [...(jobs ?? [])].sort((a, b) => stateOf(a.state).rank - stateOf(b.state).rank || a.name.localeCompare(b.name)), [jobs]);
  const table = useHubTable(ranked, FIELDS);
  const failing = ranked.filter((j) => stateOf(j.state).rank < 2).length;
  const stopped = !!jobs && (!tick || Date.now() - new Date(tick).getTime() > 10 * 60000);

  const toggle = async (j: JobRow, on: boolean) => {
    setBusy(j.key);
    try {
      await setAgentEnabled(j.key.slice('agent:'.length), on);
      await load();
    } catch (e) {
      toast({ title: 'The switch was not saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const head = (id: string, label: string, right = false) => {
    const active = table.sort?.columnId === id ? table.sort.direction : undefined;
    return (
      <TableHead className={right ? 'text-right' : undefined} aria-sort={active ? (active === 'asc' ? 'ascending' : 'descending') : undefined}>
        <HubSortButton active={active} align={right ? 'right' : undefined} onClick={() => table.toggleSort(id)}>{label}</HubSortButton>
      </TableHead>
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              Background Jobs
              {failing > 0 && <Badge variant="error">{failing} failing</Badge>}
            </CardTitle>
            <CardDescription>
              Everything the platform does on its own. A job counts as worked only when it answered that it worked. Money and legal jobs have no off switch.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Refresh
          </Button>
        </div>
        {stopped && (
          <p role="alert" className="text-sm text-[hsl(var(--error))]">
            The job engine has not run {tick ? `since ${formatDate(tick, { withTime: true })}` : 'yet'}, so no job is starting.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-[hsl(var(--error))]">Could not load the jobs: {error}</p>}
      </CardHeader>
      <CardContent className="p-0">
        <HubToolbar
          search={table.search}
          onSearchChange={table.setSearch}
          searchPlaceholder="Search jobs"
          filters={
            <>
              <HubFilterSelect label="Result" value={table.filters.state ?? HUB_FILTER_ALL} options={table.filterOptions.state} onChange={(v) => table.setFilter('state', v)} />
              <HubFilterSelect label="Area" value={table.filters.area ?? HUB_FILTER_ALL} options={table.filterOptions.area} onChange={(v) => table.setFilter('area', v)} />
              <HubResetFilters count={table.activeFilterCount} onReset={table.reset} />
            </>
          }
        />
        {jobs && table.rows.length === 0 ? (
          <HubEmptyState variant="filtered" title="No job matches these filters" action={<Button variant="outline" size="sm" onClick={table.reset}><X className="mr-2 h-4 w-4" aria-hidden="true" /> Clear filters</Button>} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {head('job', 'Job')}
                {head('area', 'Area')}
                <TableHead>Schedule</TableHead>
                {head('state', 'Result')}
                {head('last_run', 'Last Run')}
                {head('runs', 'Runs 7d', true)}
                {head('failed', 'Failed 7d', true)}
                {head('next', 'Next Run')}
                <TableHead>On</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((j) => (
                <TableRow key={j.key}>
                  <TableCell className="min-w-[240px] max-w-[380px]">
                    <button
                      type="button"
                      onClick={() => setOpen(j)}
                      className="block text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {j.name}
                    </button>
                    <div className="line-clamp-2 text-xs text-muted-foreground">{j.description}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{j.area}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{scheduleLabel(j)}</TableCell>
                  <TableCell className="whitespace-nowrap"><Badge variant={stateOf(j.state).tone}>{stateOf(j.state).label}</Badge></TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {j.last_run_at ? `${timeAgo(j.last_run_at)} · ${duration(j.duration_ms)}` : j.only_when_needed && j.last_checked_at ? 'Nothing to do so far' : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{j.runs_7d}</TableCell>
                  <TableCell className="text-right tabular-nums">{j.failures_7d}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{j.next_run_at ? formatDate(j.next_run_at, { withTime: true }) : '—'}</TableCell>
                  <TableCell>
                    {j.can_switch
                      ? <Switch checked={j.enabled} disabled={busy === j.key} onCheckedChange={(on) => void toggle(j, on)} aria-label={`${j.name} on or off`} />
                      : <span className="text-sm text-muted-foreground">Always</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <JobHistoryDialog job={open} onClose={() => setOpen(null)} />
    </Card>
  );
};

const JobHistoryDialog: React.FC<{ job: JobRow | null; onClose: () => void }> = ({ job, onClose }) => {
  const [runs, setRuns] = useState<JobRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const key = job?.key;

  useEffect(() => {
    if (!key) return;
    let live = true;
    setRuns(null); setError(null); setPage(1);
    void supabase.rpc('admin_platform_job_runs', { p_key: key, p_limit: 200 }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) setError(e.message); else setRuns(data as unknown as JobRun[]);
    });
    return () => { live = false; };
  }, [key]);

  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[80vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{job?.name}</DialogTitle>
          <DialogDescription>
            {job?.description} {job && `${scheduleLabel(job)}.`}{' '}
            {job?.kind === 'job' && (job.retries ? 'If it fails it is tried once more after 5 minutes.' : 'It is never repeated on its own after a failure.')}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-[hsl(var(--error))]">Could not load the history: {error}</p>}
        {!error && !runs && <p className="py-8 text-center text-sm text-muted-foreground">Loading history…</p>}
        {runs?.length === 0 && <HubEmptyState title="No runs yet" description="The first run appears here as soon as it finishes." />}
        {runs && runs.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Started</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead>Answer</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginate(runs, page).map((r) => (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {formatDate(r.started_at, { withTime: true })}{r.attempt > 1 ? ' · second try' : ''}
                    </TableCell>
                    <TableCell className="whitespace-nowrap"><Badge variant={stateOf(r.state).tone}>{stateOf(r.state).label}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{duration(r.duration_ms)}</TableCell>
                    <TableCell className="min-w-[220px] break-all text-xs text-muted-foreground">{r.result || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination page={page} total={runs.length} onPageChange={setPage} label="runs" className="px-0" />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
