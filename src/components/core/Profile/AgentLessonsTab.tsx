/** Profile → Agent Lessons (#640). What this workspace's agents have learned, the evidence, and retiring one. */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Loader2, Plus } from 'lucide-react';

import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Switch } from '@/components/core/ui/switch';
import { Label } from '@/components/core/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { HubEmptyState } from '@/components/core/hub';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { formatDate } from '@/utils/datetime';
import { LESSON_SIGNAL_LABELS, lessonAgentName, lessonAgentOptions } from './agentLessonLabels';

interface Lesson {
  id: string;
  agent_id: string;
  kind: string;
  content: string;
  status: string;
  source: string;
  evidence_turn_ids: string[];
  created_at: string;
  retired_at: string | null;
  retired_by: string | null;
}

interface Evidence {
  turn_id: string;
  started_at: string;
  is_mine: boolean;
  conversation_id: string | null;
  question: string | null;
  signals: string[] | null;
}

interface Effect { lesson_id: string; applied_turns: number; recurrences: number; verdict: string }

const KIND_LABELS: Record<string, string> = { competence: 'Competence', method: 'Method' };

/** `not_measurable` and an unknown verdict both read as "cannot tell", never as a pass. */
const effectBadge = (e: Effect | undefined) => {
  if (!e) return <span className="text-muted-foreground">—</span>;
  if (e.verdict === 'recurring') {
    return <Badge variant="error" title={`The same tool failed again on ${e.recurrences} turns that carried this lesson`}>Still Failing</Badge>;
  }
  if (e.verdict === 'holding') {
    return <Badge variant="success" title={`Applied on ${e.applied_turns} turns with no repeat of the failure`}>Holding</Badge>;
  }
  if (e.verdict === 'too_early') {
    return <Badge variant="neutral" title={`Applied on ${e.applied_turns} turns so far`}>Too Early</Badge>;
  }
  return <span className="text-muted-foreground" title="No tool failure behind this lesson, so there is nothing to count">Not Measurable</span>;
};

export const AgentLessonsTab: React.FC = () => {
  const { activeWorkspaceId, workspaceRole } = useWorkspace();
  const { toast } = useToast();
  const canRetire = workspaceRole === 'owner' || workspaceRole === 'admin';

  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRetired, setShowRetired] = useState(false);
  const [evidenceFor, setEvidenceFor] = useState<Lesson | null>(null);
  const [evidence, setEvidence] = useState<Evidence[] | null>(null);
  const [retiring, setRetiring] = useState<Lesson | null>(null);
  const [busy, setBusy] = useState(false);
  const [effects, setEffects] = useState<Record<string, Effect>>({});
  const [adding, setAdding] = useState(false);
  const [newAgent, setNewAgent] = useState('kai');
  const [newKind, setNewKind] = useState('method');
  const [newContent, setNewContent] = useState('');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    const { data, error: readErr } = await supabase
      .from('agent_lessons')
      .select('id, agent_id, kind, content, status, source, evidence_turn_ids, created_at, retired_at, retired_by')
      .eq('workspace_id', activeWorkspaceId)
      .in('status', showRetired ? ['active', 'retired'] : ['active'])
      .order('created_at', { ascending: false });
    setError(readErr ? readErr.message : null);
    setLessons((data ?? []) as Lesson[]);
    // A failed read leaves the column at "—", which claims nothing.
    const { data: eff } = await supabase.rpc('agent_lesson_effectiveness', { p_workspace_id: activeWorkspaceId });
    setEffects(Object.fromEntries(((eff ?? []) as Effect[]).map((e) => [e.lesson_id, e])));
  }, [activeWorkspaceId, showRetired]);

  useEffect(() => { void load(); }, [load]);

  const openEvidence = async (lesson: Lesson) => {
    setEvidenceFor(lesson);
    setEvidence(null);
    const { data, error: readErr } = await supabase.rpc('get_agent_lesson_evidence', { p_lesson_id: lesson.id });
    if (readErr) {
      toast({ title: 'Could not load the evidence', description: readErr.message, variant: 'destructive' });
      setEvidenceFor(null);
      return;
    }
    setEvidence((data ?? []) as Evidence[]);
  };

  const retire = async () => {
    if (!retiring) return;
    setBusy(true);
    const { error: rpcErr } = await supabase.rpc('retire_agent_lesson', { p_lesson_id: retiring.id });
    setBusy(false);
    if (rpcErr) {
      toast({ title: 'Could not retire the lesson', description: rpcErr.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Lesson retired', description: 'Your agents no longer apply it.' });
    setRetiring(null);
    void load();
  };

  const addLesson = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    const { error: rpcErr } = await supabase.rpc('add_agent_lesson', {
      p_workspace_id: activeWorkspaceId, p_agent_id: newAgent, p_kind: newKind, p_content: newContent,
    });
    setBusy(false);
    if (rpcErr) {
      toast({ title: 'Could not save the lesson', description: rpcErr.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Lesson saved', description: 'It applies from the next conversation.' });
    setAdding(false);
    setNewContent('');
    void load();
  };

  const addButton = canRetire ? (
    <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
      <Plus className="mr-1.5 h-4 w-4" /> Add lesson
    </Button>
  ) : null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>What Your Agents Have Learned</CardTitle>
          <CardDescription>
            Working rules your agents picked up from conversations that went wrong, replies you rated and
            drafts you rewrote, plus any you write yourself. They apply to every teammate&apos;s conversations
            here and are never shared with another workspace.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="agent-lessons-retired" checked={showRetired} onCheckedChange={setShowRetired} />
          <Label htmlFor="agent-lessons-retired">Show retired</Label>
          {addButton}
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
        {lessons === null ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading lessons…
          </div>
        ) : lessons.length === 0 ? (
          <HubEmptyState
            icon={GraduationCap}
            title="Nothing learned yet"
            description="A lesson appears after a conversation where a tool failed, a reply was rated down, or the agent could not help. Rate replies in the Agent Hub to teach your agents faster, or write a rule yourself."
            action={addButton ?? <Button asChild variant="outline"><Link to="/agent-hub">Open Agent Hub</Link></Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lesson</TableHead>
                <TableHead>Agent</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Learned</TableHead>
                <TableHead>Working</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lessons.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="min-w-[280px] whitespace-normal">{l.content}</TableCell>
                  <TableCell className="whitespace-nowrap">{lessonAgentName(l.agent_id)}</TableCell>
                  <TableCell><Badge variant="neutral">{KIND_LABELS[l.kind] ?? l.kind}</Badge></TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(l.created_at)}
                    {l.source !== 'reflection' && <span className="ml-1.5 text-xs text-muted-foreground">written by a person</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {l.status === 'active' ? effectBadge(effects[l.id]) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>
                    {l.status === 'active'
                      ? <Badge variant="success">Active</Badge>
                      : <Badge variant="neutral">{l.retired_by ? 'Retired' : 'Retired By Review'}</Badge>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {l.evidence_turn_ids.length > 0 && (
                      <Button variant="ghost" size="sm" onClick={() => void openEvidence(l)}>
                        Evidence ({l.evidence_turn_ids.length})
                      </Button>
                    )}
                    {canRetire && l.status === 'active' && (
                      <Button variant="ghost" size="sm" onClick={() => setRetiring(l)}>Retire</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={!!evidenceFor} onOpenChange={(open) => { if (!open) setEvidenceFor(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Evidence</DialogTitle>
            <DialogDescription>{evidenceFor?.content}</DialogDescription>
          </DialogHeader>
          {evidence === null ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : evidence.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              The conversations this lesson came from are no longer on record.
            </p>
          ) : (
            <ul className="divide-y divide-hairline">
              {evidence.map((e) => (
                <li key={e.turn_id} className="space-y-1.5 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{formatDate(e.started_at, { withTime: true })}</span>
                    {(e.signals ?? []).map((s) => (
                      <Badge key={s} variant={s === 'rated_up' ? 'success' : 'warning'}>{LESSON_SIGNAL_LABELS[s] ?? s}</Badge>
                    ))}
                  </div>
                  {e.is_mine ? (
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm">
                        {e.question ?? ((e.signals ?? []).includes('draft_edited') ? 'A reply you rewrote before sending' : 'Your conversation')}
                      </p>
                      {e.conversation_id && (
                        <Button asChild variant="outline" size="sm">
                          <Link to={`/agent-hub?conversation=${e.conversation_id}`}>Open</Link>
                        </Button>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {(e.signals ?? []).includes('draft_edited')
                        ? 'A reply a teammate rewrote before sending.'
                        : 'A teammate\u2019s conversation. Its content stays private to them.'}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={adding} onOpenChange={(open) => { if (!busy) setAdding(open); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a Lesson</DialogTitle>
            <DialogDescription>
              One working rule, written as an instruction: when something happens, what the agent should always or never do.
            </DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Agent" htmlFor="lesson-agent">
              <Select value={newAgent} onValueChange={setNewAgent}>
                <SelectTrigger id="lesson-agent"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {lessonAgentOptions().map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Kind" htmlFor="lesson-kind" hint="A method is how you want the work done; a competence is something the agent gets wrong.">
              <Select value={newKind} onValueChange={setNewKind}>
                <SelectTrigger id="lesson-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="method">Method</SelectItem>
                  <SelectItem value="competence">Competence</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          <FormField label="Lesson" htmlFor="lesson-content" hint={`${newContent.trim().length} of 400 characters`}>
            <Textarea
              id="lesson-content"
              rows={3}
              maxLength={400}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="WHEN drafting a quote ALWAYS state the unit of sale on every line"
            />
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button>
            <Button disabled={busy || newContent.trim().length < 12} onClick={() => void addLesson()}>
              {busy ? 'Saving…' : 'Save lesson'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!retiring} onOpenChange={(open) => { if (!open) setRetiring(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retire this lesson?</AlertDialogTitle>
            <AlertDialogDescription>
              {retiring?.content} Your agents stop applying it, and it is not learned again from the same conversations.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(ev) => { ev.preventDefault(); void retire(); }}>
              {busy ? 'Retiring…' : 'Retire'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
