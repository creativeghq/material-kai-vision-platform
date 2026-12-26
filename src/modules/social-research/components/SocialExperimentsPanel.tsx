import React, { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Loader2, Plus, RefreshCw, X } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { socialResearchService, type SocialExperiment } from '../socialResearchService';
import {
  EXPERIMENT_WINNER_METRICS, EXPERIMENT_WINNER_METRIC_LABELS, type ExperimentWinnerMetric,
} from '../socialResearchVocabulary';

type OwnPost = Awaited<ReturnType<typeof socialResearchService.ownPosts>>[number];

const metricLabel = (m: string) => EXPERIMENT_WINNER_METRIC_LABELS[m as ExperimentWinnerMetric] ?? m;
const metricValue = (metric: string, v: number | null) =>
  v === null ? '—' : metric === 'engagement_rate' ? `${v.toFixed(2)}%` : v.toLocaleString();

function verdict(e: SocialExperiment): { label: string; variant: 'success' | 'info' | 'neutral' | 'warning' } {
  const r = e.result;
  if (r.state === 'waiting_to_publish') return { label: 'Waiting to Publish', variant: 'neutral' };
  if (r.state === 'no_reading') return { label: 'No Reading Yet', variant: 'neutral' };
  if (r.leader === null) return { label: 'Unknown', variant: 'warning' };
  const who = r.leader === 'tie' ? 'Tie' : `Variant ${r.leader.toUpperCase()}`;
  const lift = r.lift_pct !== null && r.leader !== 'tie' ? ` +${r.lift_pct}%` : '';
  return r.state === 'final'
    ? { label: `${r.leader === 'tie' ? 'Tie' : `${who} Won`}${lift}`, variant: 'success' }
    : { label: `${who} Ahead at ${r.checkpoint_hours}h${lift}`, variant: 'info' };
}

const postLabel = (p: OwnPost) => `${p.platform} · ${p.status} · ${(p.caption ?? 'No caption').slice(0, 60)}`;

export const SocialExperimentsPanel: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [tests, setTests] = useState<SocialExperiment[] | null>(null);
  const [own, setOwn] = useState<OwnPost[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: '', hypothesis: '', winner_metric: 'engagement_rate', post_a_id: '', post_b_id: '' });

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setTests(await socialResearchService.experiments(activeWorkspaceId));
    } catch (e) {
      toast({ title: 'Could not load the tests', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
      setTests([]);
    }
  }, [activeWorkspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const openCreate = async () => {
    if (!activeWorkspaceId) return;
    setCreating(true);
    setOwn(await socialResearchService.ownPosts(activeWorkspaceId).catch(() => []));
  };

  const act = async (key: string, work: () => Promise<unknown>, failTitle: string) => {
    setBusy(key);
    try {
      await work();
    } catch (e) {
      toast({ title: failTitle, description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      await load();
      setBusy(null);
    }
  };

  const create = () => {
    if (!activeWorkspaceId) return;
    void act('create', async () => {
      await socialResearchService.createExperiment(activeWorkspaceId, draft);
      setCreating(false);
      setDraft({ name: '', hypothesis: '', winner_metric: 'engagement_rate', post_a_id: '', post_b_id: '' });
    }, 'Test not created');
  };

  const read = (e: SocialExperiment) => void act(e.id, async () => {
    const r = await socialResearchService.readExperiment(e.id);
    const failed = r.readings_taken.filter((t) => t.status !== 'ok');
    if (failed.length) toast({ title: 'A reading failed', description: failed[0].note ?? 'The connected account did not return figures.', variant: 'destructive' });
    else if (!r.readings_taken.length) toast({ title: 'Nothing new to read', description: 'Readings are taken 1, 6, 24 and 48 hours after each variant is published.' });
  }, 'Figures not read');

  const newButton = <Button size="sm" onClick={() => void openCreate()}><Plus className="mr-1.5 h-3.5 w-3.5" /> New test</Button>;
  const canCreate = draft.name.trim() && draft.post_a_id && draft.post_b_id && draft.post_a_id !== draft.post_b_id;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base"><FlaskConical className="h-4 w-4 text-primary" /> A/B Tests</CardTitle>
          <CardDescription>
            Pair two of your own posts and compare them 1, 6, 24 and 48 hours after publishing. Figures are read from the connected account when you ask; the 48-hour reading decides the winner.
          </CardDescription>
        </div>
        {tests && tests.length > 0 && newButton}
      </CardHeader>
      <CardContent>
        {tests === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : tests.length === 0 ? (
          <HubEmptyState icon={FlaskConical} title="No A/B tests yet" description="Draft two versions of a post, then pair them here to see which one performs." action={newButton} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Test</TableHead>
                <TableHead>Decided By</TableHead>
                <TableHead className="text-right">Variant A</TableHead>
                <TableHead className="text-right">Variant B</TableHead>
                <TableHead>Verdict</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tests.map((e) => {
                const v = verdict(e);
                return (
                  <TableRow key={e.id}>
                    <TableCell className="max-w-xs">
                      <span className="block truncate text-sm font-medium font-sans">{e.name}</span>
                      {e.hypothesis && <span className="block truncate text-xs text-muted-foreground">{e.hypothesis}</span>}
                    </TableCell>
                    <TableCell>{metricLabel(e.winner_metric)}</TableCell>
                    <TableCell className="text-right tabular-nums">{metricValue(e.winner_metric, e.result.a)}</TableCell>
                    <TableCell className="text-right tabular-nums">{metricValue(e.winner_metric, e.result.b)}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1">
                        <Badge variant={v.variant}>{v.label}</Badge>
                        {e.status === 'closed' && <Badge variant="neutral">Closed</Badge>}
                      </span>
                    </TableCell>
                    <TableCell>
                      {e.status === 'open' && (
                        <span className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => read(e)}>
                            {busy === e.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />} Read
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busy !== null}
                            onClick={() => void act(`close-${e.id}`, () => socialResearchService.closeExperiment(e.id), 'Test not closed')}>
                            <X />Close
                          </Button>
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>New A/B Test</DialogTitle>
            <DialogDescription>
              Choose the two posts to compare. The test only pairs them: each one is still published or scheduled from its own draft.
            </DialogDescription>
          </DialogHeader>
          {own.length < 2 ? (
            <p className="text-sm text-muted-foreground">An A/B test needs two of your own posts. Draft both versions first, then come back.</p>
          ) : (
            <FormGrid cols={2}>
              <FormField label="Name" className="sm:col-span-2">
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Question hook vs. result hook" />
              </FormField>
              <FormField label="Hypothesis" optional className="sm:col-span-2">
                <Input value={draft.hypothesis} onChange={(e) => setDraft({ ...draft, hypothesis: e.target.value })} />
              </FormField>
              {(['post_a_id', 'post_b_id'] as const).map((k) => (
                <FormField key={k} label={k === 'post_a_id' ? 'Variant A' : 'Variant B'}>
                  <Select value={draft[k]} onValueChange={(v) => setDraft({ ...draft, [k]: v })}>
                    <SelectTrigger><SelectValue placeholder="Choose a post…" /></SelectTrigger>
                    <SelectContent>
                      {own.map((p) => <SelectItem key={p.id} value={p.id}>{postLabel(p)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
              ))}
              <FormField label="Decided By" className="sm:col-span-2">
                <Select value={draft.winner_metric} onValueChange={(v) => setDraft({ ...draft, winner_metric: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EXPERIMENT_WINNER_METRICS.map((m) => <SelectItem key={m} value={m}>{EXPERIMENT_WINNER_METRIC_LABELS[m]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormGrid>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}><X />Cancel</Button>
            <Button onClick={create} disabled={!canCreate || busy !== null}>
              {busy === 'create' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} Create test
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
