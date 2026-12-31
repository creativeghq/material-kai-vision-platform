/** What the agents are learning, per agent, and the lessons several workspaces reached on their own (#640). */
import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, GraduationCap, Loader2, RefreshCw } from 'lucide-react';

import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { formatDate } from '@/utils/datetime';
import { lessonAgentName as agentName } from '@/components/core/Profile/agentLessonLabels';
import { NoneYet } from '@/components/core/hub/NoneYet';

interface AgentRow {
  agent_id: string;
  turns: number;
  injected_turns: number;
  signals: Record<string, number>;
  trigger_signals: number;
  active: number;
  superseded: number;
  retired: number;
  retired_by_people: number;
  workspaces: number;
  runs_ok: number;
  runs_empty: number;
  runs_failed: number;
  last_run_at: string | null;
}

interface Pattern {
  lesson_id: string;
  agent_id: string;
  kind: string;
  content: string;
  workspaces: number;
  variants: string[];
}

interface PlatformFault { tool: string; error: string; n: number; workspaces: number; last_at: string }
interface RecurringLesson { lesson_id: string; agent_id: string; content: string; recurrences: number; applied_turns: number }

interface Overview {
  days: number;
  policy: { pattern_min_workspaces: number; min_gap_hours: number; idle_minutes: number };
  agents: AgentRow[];
  patterns: Pattern[];
  unembedded: number;
  platform_faults?: PlatformFault[];
  recurring?: RecurringLesson[];
}

const SIGNAL_LABELS: Array<[string, string]> = [
  ['tool_failure', 'tool failed'],
  ['rated_down', 'rated down'],
  ['hedged', 'hedged'],
  ['draft_edited', 'draft rewritten'],
  ['rated_up', 'rated up'],
  ['platform_fault', 'platform fault'],
];

export const AgentLessonsPanel: React.FC<{ days: number }> = ({ days }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: row, error: rpcError } = await supabase.rpc('agent_lessons_overview', { p_days: days });
    setError(rpcError ? (rpcError.message || 'Could not load the lessons overview.') : null);
    setData(rpcError ? null : (row as unknown as Overview));
    setLoading(false);
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  const agents = data?.agents ?? [];
  const patterns = data?.patterns ?? [];
  const minWorkspaces = data?.policy.pattern_min_workspaces ?? 2;
  const faults = data?.platform_faults ?? [];
  const recurring = data?.recurring ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>What the Agents Are Learning</CardTitle>
          <CardDescription>
            Outcome signals per agent, the reflection runs they triggered and the lessons each workspace now carries.
            A lesson stays inside the workspace that taught it; a pattern below is a proposal to edit the agent&apos;s prompt, never an automatic change.
          </CardDescription>
        </div>
        <Button aria-label="Refresh" variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" /> {error}
          </p>
        )}

        {!error && data && agents.length === 0 && (
          <HubEmptyState
            icon={GraduationCap}
            title="No agent turns in this window"
            description="Signals and lessons appear once agents are used. Widen the window to look further back."
            variant="filtered"
          />
        )}

        {agents.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead className="text-right">Turns</TableHead>
                <TableHead>Signals</TableHead>
                <TableHead>Reflection Runs</TableHead>
                <TableHead className="text-right">Active Lessons</TableHead>
                <TableHead className="text-right">Workspaces</TableHead>
                <TableHead className="text-right">Turns With Lessons</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {agents.map((a) => {
                const signals = SIGNAL_LABELS.filter(([k]) => a.signals[k]).map(([k, label]) => `${a.signals[k]} ${label}`);
                const runs = a.runs_ok + a.runs_empty + a.runs_failed;
                return (
                  <TableRow key={a.agent_id}>
                    <TableCell className="whitespace-nowrap font-medium">{agentName(a.agent_id)}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.turns}</TableCell>
                    <TableCell className="whitespace-normal text-sm text-muted-foreground">
                      {signals.length ? signals.join(' · ') : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {runs === 0 ? (
                        <span className="text-sm text-muted-foreground">
                          {a.trigger_signals > 0 ? 'None yet' : '—'}
                        </span>
                      ) : (
                        <span className="flex flex-wrap items-center gap-1.5">
                          {a.runs_ok > 0 && <Badge variant="success">{a.runs_ok} Learned</Badge>}
                          {a.runs_empty > 0 && <Badge variant="neutral">{a.runs_empty} Nothing To Save</Badge>}
                          {a.runs_failed > 0 && <Badge variant="error">{a.runs_failed} Failed</Badge>}
                          {a.last_run_at && <span className="text-xs text-muted-foreground">last {formatDate(a.last_run_at)}</span>}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {a.active}
                      {a.retired_by_people > 0 && (
                        <span className="ml-1.5 text-xs text-muted-foreground">({a.retired_by_people} retired by people)</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{a.active > 0 ? a.workspaces : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {a.active > 0 ? `${a.injected_turns} / ${a.turns}` : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {faults.length > 0 && (
          <div className="space-y-3">
            <div>
              <h4 className="text-sm font-semibold">Platform Faults</h4>
              <p className="text-sm text-muted-foreground">
                Tool failures caused by the platform itself: a missing key, an unpaid provider, a refused permission.
                Agents do not learn from these. They are ours to fix.
              </p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tool</TableHead>
                  <TableHead>Error</TableHead>
                  <TableHead className="text-right">Turns</TableHead>
                  <TableHead className="text-right">Workspaces</TableHead>
                  <TableHead>Last Seen</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {faults.map((f) => (
                  <TableRow key={`${f.tool}:${f.error}`}>
                    <TableCell className="whitespace-nowrap font-medium">{f.tool}</TableCell>
                    <TableCell className="whitespace-normal text-sm text-muted-foreground">{f.error}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.n}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.workspaces}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(f.last_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {recurring.length > 0 && (
          <div className="space-y-3">
            <div>
              <h4 className="text-sm font-semibold">Lessons That Are Not Working</h4>
              <p className="text-sm text-muted-foreground">
                The same tool kept failing on turns that carried the lesson. The next review is asked to rewrite or retire each one.
              </p>
            </div>
            <ul className="divide-y divide-hairline rounded-sm border border-hairline">
              {recurring.map((r) => (
                <li key={r.lesson_id} className="space-y-1 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="error">{r.recurrences} Repeat Failures</Badge>
                    <span className="text-sm font-medium">{agentName(r.agent_id)}</span>
                    <span className="text-xs text-muted-foreground">applied on {r.applied_turns} turns</span>
                  </div>
                  <p className="text-sm">{r.content}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {data && (
          <div className="space-y-3">
            <div>
              <h4 className="text-sm font-semibold">Cross-Workspace Patterns</h4>
              <p className="text-sm text-muted-foreground">
                The same lesson learned independently in {minWorkspaces} or more workspaces. That is a gap in the agent&apos;s own prompt.
              </p>
            </div>
            {patterns.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <NoneYet>No lesson has been reached by {minWorkspaces} workspaces yet.
                {data.unembedded > 0 && ` ${countOf(data.unembedded, 'active lesson has', 'active lessons have')} no embedding and cannot be compared.`}</NoneYet>
              </p>
            ) : (
              <ul className="divide-y divide-hairline rounded-sm border border-hairline">
                {patterns.map((p) => (
                  <li key={p.lesson_id} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="info">{p.workspaces} Workspaces</Badge>
                      <span className="text-sm font-medium">{agentName(p.agent_id)}</span>
                      <Button asChild variant="outline" size="sm" className="ml-auto">
                        <Link to="/admin/ai-configs">Edit Prompt</Link>
                      </Button>
                    </div>
                    <p className="text-sm">{p.content}</p>
                    {p.variants.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
                        {p.variants.map((v) => <li key={v}>{v}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
