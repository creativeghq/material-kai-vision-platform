import React, { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Loader2, Play, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { edgeErrorMessage } from '@/utils/edgeError';
import { timeAgo } from '@/utils/datetime';
import { Panel } from './HarnessPanels';
import { getErrorMessage } from '@/utils/errorText';

interface BenchCase { id: string; name: string; source_article_id: string | null; language_code: string | null; baseline_run_id: string | null; baseline_score: number | null; created_at: string }
interface BenchRun {
  id: string; case_id: string; status: 'running' | 'completed' | 'failed'; overall_score: number | null; word_count: number | null;
  baseline_score: number | null; delta: number | null; regressed: boolean | null; credits_used: number | null; error: string | null;
  started_at: string; finished_at: string | null;
}
interface BenchList { cases: BenchCase[]; runs: BenchRun[]; regression_points: number }

async function bench<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('seo-api', { body: { action: 'writer_bench', ...body } });
  if (error) throw new Error(await edgeErrorMessage(error, 'Writer benchmark unavailable'));
  if (data?.success === false) throw new Error(String(data.error ?? 'Writer benchmark failed'));
  return data.data as T;
}

const RunVerdict: React.FC<{ run: BenchRun }> = ({ run }) => {
  if (run.status === 'running') return <Badge variant="info"><Loader2 className="h-3 w-3 animate-spin" /> Running</Badge>;
  if (run.status === 'failed') return <Badge variant="error" title={run.error ?? undefined}>Failed</Badge>;
  if (run.regressed) return <Badge variant="error">Regressed</Badge>;
  if (run.delta == null) return <Badge variant="neutral">Baseline</Badge>;
  return <Badge variant="success">Holding</Badge>;
};

export const WriterBenchPanel: React.FC = () => {
  const { toast } = useToast();
  const [list, setList] = useState<BenchList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [articleId, setArticleId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await bench<BenchList>({ op: 'list' }));
      setError(null);
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const anyRunning = !!list?.runs.some((r) => r.status === 'running');
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [anyRunning, load]);

  const act = async (key: string, body: Record<string, unknown>, done: string) => {
    setBusy(key);
    try {
      await bench(body);
      toast({ title: done });
      await load();
    } catch (e) {
      toast({ title: 'Could not do that', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const freeze = () => {
    const id = articleId.trim();
    if (!id) return;
    void act('freeze', { op: 'freeze', article_id: id }, 'Case frozen').then(() => setArticleId(''));
  };

  const freezeForm = (
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-9 w-80" placeholder="Completed article id" value={articleId} onChange={(e) => setArticleId(e.target.value)} />
      <Button variant="outline" onClick={freeze} disabled={!articleId.trim() || busy !== null}>
        {busy === 'freeze' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-1 h-4 w-4" />}
        Freeze as case
      </Button>
    </div>
  );

  return (
    <Panel
      title="Writer Benchmark"
      description={`Replays frozen write inputs with the current prompts, then scores them with the analyzer. A run ${list?.regression_points ?? 3}+ points below its case baseline opens an Agent Ops case for Stark and Veritas. Also runnable from the Agent Ops toolkit in chat. On demand only; each run is billed like a real write.`}
      actions={freezeForm}
    >
      {error && <p className="mb-3 text-sm text-[hsl(var(--error))]">{error}</p>}
      {!list && !error && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
      {list && list.cases.length === 0 && (
        <HubEmptyState
          icon={FlaskConical}
          title="No benchmark cases yet"
          description="Freeze a completed article above: its plan, brief, research and sources become a case you can replay after every prompt edit."
        />
      )}
      {list && list.cases.length > 0 && (
        <div className="space-y-6">
          {list.cases.map((c) => {
            const runs = list.runs.filter((r) => r.case_id === c.id);
            return (
              <div key={c.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{c.name}</div>
                    <div className="text-xs text-muted-foreground">
                      Baseline {c.baseline_score == null ? '—' : `${c.baseline_score}/100`}
                      {c.language_code ? ` · ${c.language_code}` : ''} · frozen {timeAgo(c.created_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="secondary" onClick={() => void act(`run:${c.id}`, { op: 'run', case_id: c.id }, 'Run started')} disabled={busy !== null || runs.some((r) => r.status === 'running')}>
                      {busy === `run:${c.id}` ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1 h-3.5 w-3.5" />}
                      Run
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Delete case" onClick={() => { if (confirm('Delete this test case?')) void act(`del:${c.id}`, { op: 'delete_case', case_id: c.id }, 'Case deleted'); }} disabled={busy !== null}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {runs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Not run yet. The first completed run becomes the baseline.</p>
                ) : (
                  <div className="table-scroll">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Started</TableHead>
                          <TableHead>Verdict</TableHead>
                          <TableHead className="text-right">Score</TableHead>
                          <TableHead className="text-right">Change</TableHead>
                          <TableHead className="text-right">Words</TableHead>
                          <TableHead className="text-right">Credits</TableHead>
                          <TableHead />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {runs.slice(0, 8).map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="whitespace-nowrap">{timeAgo(r.started_at)}</TableCell>
                            <TableCell>
                              <RunVerdict run={r} />
                              {r.status === 'failed' && r.error && <div className="mt-0.5 max-w-sm truncate text-xs text-muted-foreground" title={r.error}>{r.error}</div>}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{r.overall_score ?? '—'}</TableCell>
                            <TableCell className="text-right tabular-nums">{r.delta == null ? '—' : `${r.delta > 0 ? '+' : ''}${r.delta}`}</TableCell>
                            <TableCell className="text-right tabular-nums">{r.word_count ?? '—'}</TableCell>
                            <TableCell className="text-right tabular-nums">{r.credits_used ?? '—'}</TableCell>
                            <TableCell className="text-right">
                              {r.status === 'completed' && c.baseline_run_id !== r.id && (
                                <Button size="sm" variant="ghost" onClick={() => void act(`base:${r.id}`, { op: 'set_baseline', run_id: r.id }, 'Baseline updated')} disabled={busy !== null}>
                                  Make baseline
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
};
