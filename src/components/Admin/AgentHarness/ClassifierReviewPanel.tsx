/**
 * A stronger model checks classifier verdicts as they are made, so confidence becomes a measured
 * number; a person's answer overrides the judge. Everything is derived in SQL; this file formats it.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  INBOX_CONVERSATION_INTENT_LABELS,
  type ClassifierOutcomeClassifier,
  type InboxConversationIntent,
} from '@/modules/messaging/inboxConversationIntents';
import { INBOX_DOCUMENT_KIND_LABELS, type InboxDocumentKind } from '@/modules/messaging/inboxDocumentKinds';

interface QueueRow {
  id: string;
  model_verdict: string;
  model_confidence: number;
  verdict_at: string;
  confidence_band: string;
  inputs: Record<string, unknown> & { options?: string[] };
  judge_verdict: string | null;
  judge_confidence: number | null;
}
interface Band { confidence_band: string; verdicts: number; correct: number; accuracy: number; mean_confidence: number; by_person: number }
interface JudgePlan { rate: number; reason: string; model?: string; spent_usd?: number; cap_usd?: number }
interface RouterThreshold { min_confidence: number; source: 'calibrated' | 'setting'; recommended: number | null; setting: number }

const JUDGE_STATE: Record<string, string> = {
  collecting: 'Checking every verdict until each band has enough checks',
  calibrated: 'Checking a sample: every band has enough checks',
  monthly_cap_reached: 'Stopped for this month: the spending cap is reached',
  disabled: 'Switched off',
};
interface Recommendation {
  decided: number;
  target_accuracy: number;
  min_decided_per_band: number;
  recommended_min_confidence: number | null;
  reason: string;
}

const CLASSIFIERS = [
  { value: 'agent_router', label: 'Specialist Router' },
  { value: 'inbox_conversation_intent', label: 'Conversation Intent' },
  { value: 'inbox_document_kind', label: 'Attachment Kind' },
] as const satisfies readonly { value: ClassifierOutcomeClassifier; label: string }[];

const titleCase = (s: string) => s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function verdictLabel(classifier: ClassifierOutcomeClassifier, v: string): string {
  if (classifier === 'inbox_conversation_intent') return INBOX_CONVERSATION_INTENT_LABELS[v as InboxConversationIntent] ?? titleCase(v);
  if (classifier === 'inbox_document_kind') return INBOX_DOCUMENT_KIND_LABELS[v as InboxDocumentKind] ?? titleCase(v);
  return v === 'none' ? 'Generalist (None)' : titleCase(v);
}

function subject(classifier: ClassifierOutcomeClassifier, inputs: QueueRow['inputs']): string {
  if (classifier === 'agent_router') return String(inputs.question ?? '—');
  if (classifier === 'inbox_conversation_intent') return String(inputs.summary ?? '—');
  return [inputs.name, inputs.reason].filter(Boolean).join(' — ') || '—';
}

const pct = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(Number(n) * 100)}%`);

export const ClassifierReviewPanel: React.FC = () => {
  const { toast } = useToast();
  const [classifier, setClassifier] = useState<ClassifierOutcomeClassifier>('agent_router');
  const [queue, setQueue] = useState<QueueRow[] | null>(null);
  const [bands, setBands] = useState<Band[]>([]);
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [router, setRouter] = useState<RouterThreshold | null>(null);
  const [judge, setJudge] = useState<JudgePlan | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const rpc = (fn: string, args: Record<string, unknown>) => supabase.rpc(fn as never, args as never);
    const [q, c, r, t, j] = await Promise.all([
      rpc('classifier_review_queue', { p_classifier: classifier, p_per_band: 5 }),
      rpc('classifier_calibration', { p_classifier: classifier, p_days: 90 }),
      rpc('classifier_threshold_recommendation', { p_classifier: classifier, p_days: 90 }),
      rpc('agent_router_min_confidence', {}),
      rpc('classifier_judge_sample_rate', { p_classifier: classifier }),
    ]);
    const failed = q.error ?? c.error ?? r.error ?? t.error ?? j.error;
    if (failed) setError(failed.message);
    setQueue((q.data ?? []) as unknown as QueueRow[]);
    setBands((c.data ?? []) as unknown as Band[]);
    setRec((r.data ?? null) as unknown as Recommendation | null);
    setRouter((t.data ?? null) as unknown as RouterThreshold | null);
    setJudge((j.data ?? null) as unknown as JudgePlan | null);
    setPicks({});
    setLoading(false);
  }, [classifier]);

  useEffect(() => { void load(); }, [load]);

  const decide = async (row: QueueRow, verdict: string) => {
    setBusy(row.id);
    const { error: err } = await supabase.rpc('decide_classifier_outcome' as never, { p_id: row.id, p_verdict: verdict } as never);
    setBusy(null);
    if (err) { toast({ title: 'Could not record that', description: err.message, variant: 'destructive' }); return; }
    setQueue((prev) => (prev ?? []).filter((r) => r.id !== row.id));
  };

  const recommended = rec?.recommended_min_confidence ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Check the Classifiers</CardTitle>
          <CardDescription>
            A stronger model re-reads every verdict as it is made, so each confidence band gets a measured accuracy
            and the router sets its own threshold. Nothing here needs you; a disagreement below is worth a look, and
            your answer overrides the judge.
          </CardDescription>
          {judge && (
            <p className="mt-2 text-xs text-muted-foreground">
              Judge{judge.model ? ` (${judge.model})` : ''}: {JUDGE_STATE[judge.reason] ?? titleCase(judge.reason)}
              {judge.rate > 0 && judge.rate < 1 ? ` (${pct(judge.rate)} of verdicts)` : ''}
              {judge.cap_usd != null ? `. Spent $${Number(judge.spent_usd ?? 0).toFixed(2)} of $${Number(judge.cap_usd).toFixed(2)} this month.` : '.'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <HubSegmented options={CLASSIFIERS} value={classifier} onChange={setClassifier} aria-label="Classifier" />
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} aria-label="Refresh">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Confidence Band</TableHead>
                <TableHead className="text-right">Checked</TableHead>
                <TableHead className="text-right">Right</TableHead>
                <TableHead className="text-right">Accuracy</TableHead>
                <TableHead className="text-right">Mean Confidence</TableHead>
                <TableHead className="text-right">By a Person</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bands.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground"><NoneYet>No verdict has been checked yet.</NoneYet></TableCell></TableRow>
              ) : bands.map((b) => (
                <TableRow key={b.confidence_band}>
                  <TableCell>{b.confidence_band}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.verdicts}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.correct}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(b.accuracy)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(b.mean_confidence)}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.by_person}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="space-y-2 rounded-sm border border-hairline bg-surface-sunken p-4 text-sm">
            <div className="font-medium">Recommended Threshold</div>
            <div className="text-2xl tabular-nums">{pct(recommended)}</div>
            <p className="text-muted-foreground">{rec?.reason ?? '—'}</p>
            {rec && (
              <p className="text-xs text-muted-foreground">
                Target {pct(rec.target_accuracy)} accuracy, at least {rec.min_decided_per_band} checks per band. {rec.decided} checked in 90 days.
              </p>
            )}
            {classifier === 'agent_router' && router && (
              <p className="pt-2">
                Router uses <span className="tabular-nums">{pct(router.min_confidence)}</span>
                {router.source === 'calibrated'
                  ? ': measured, applied automatically.'
                  : ': the configured default, until the bands have enough checks.'}
              </p>
            )}
          </div>
        </div>

        {loading && queue === null ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (queue ?? []).length === 0 ? (
          <HubEmptyState
            title="Nothing to look at"
            description="Verdicts appear here as the classifier makes them, disagreements with the judge first."
            action={<Button variant="outline" size="sm" onClick={() => void load()}>Refresh</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>What It Read</TableHead>
                <TableHead>Model Said</TableHead>
                <TableHead>Judge Said</TableHead>
                <TableHead className="text-right">Confidence</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="text-right">Your Answer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(queue ?? []).map((row) => {
                const options = Array.isArray(row.inputs.options) ? row.inputs.options : [];
                const pick = picks[row.id];
                return (
                  <TableRow key={row.id}>
                    <TableCell className="max-w-md"><span className="line-clamp-3 text-sm">{subject(classifier, row.inputs)}</span></TableCell>
                    <TableCell><Badge variant="neutral">{verdictLabel(classifier, row.model_verdict)}</Badge></TableCell>
                    <TableCell>
                      {row.judge_verdict == null ? <span className="text-muted-foreground">—</span> : (
                        <Badge variant={row.judge_verdict === row.model_verdict ? 'success' : 'warning'}>
                          {verdictLabel(classifier, row.judge_verdict)}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{pct(row.model_confidence)}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatDate(row.verdict_at)}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => void decide(row, row.model_verdict)}>
                          <Check className="mr-1 h-4 w-4" /> Right
                        </Button>
                        <Select value={pick ?? ''} onValueChange={(v) => setPicks((p) => ({ ...p, [row.id]: v }))}>
                          <SelectTrigger className="h-9 w-44"><SelectValue placeholder="Correct answer" /></SelectTrigger>
                          <SelectContent>
                            {options.filter((o) => o !== row.model_verdict).map((o) => (
                              <SelectItem key={o} value={o}>{verdictLabel(classifier, o)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button size="sm" variant="ghost" disabled={!pick || busy === row.id} onClick={() => pick && void decide(row, pick)}>
                          Save
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};
