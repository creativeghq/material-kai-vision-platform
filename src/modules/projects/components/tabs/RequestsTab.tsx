/**
 * Project requests (WS7 #285) — threaded questions / change requests / approvals.
 *
 * Notifications go out via Flows from the service; nothing here sends anything directly.
 */
import React, { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plus, MessageSquare, Send, Trash2, Check, X, Eye, EyeOff, FileText, AlertTriangle, Pencil } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Badge } from '@/components/core/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { humanizeLabel } from '@/utils/humanize';
import { statusTone } from '@/utils/statusTone';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import {
  projectRequestsService, REQUEST_KINDS, REQUEST_STATUSES, REQUEST_CLOSED_STATUSES,
  REVIEW_DECISIONS, CLOSING_REVIEW_DECISIONS, isTeamFacing, type ReviewDecision,
  type ProjectRequestWithMessages, type RequestKind, type RequestStatus, type SimilarRequest,
} from '../../services/projectRequestsService';
import {
  projectDocumentsService, type ProjectDocumentWithRevisions,
} from '../../services/projectDocumentsService';
import { projectsService, type CollaboratorRole } from '../../services/projectsService';
import { sceneQuoteNote } from '@/lib/scene/sceneQuoteResult';
import { sceneStudioService } from '@/services/sceneStudioService';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { AmendRequestDialog } from '../AmendRequestDialog';
import { ClientTimelinePanel } from '../ClientTimelinePanel';

export const RequestsTab: React.FC<{
  projectId: string;
  isOwner: boolean;
  /** Set for a guest; decides which kinds they may raise and whether they can sign an approval. */
  collabRole?: CollaboratorRole | null;
  /** `?request=` from the notification's action_url — the thread to open on arrival. */
  focusRequestId?: string | null;
  /** The guest's activity panel above the list; off where the page already shows it. */
  showUpdates?: boolean;
}> = ({ projectId, isOwner, collabRole = null, focusRequestId, showUpdates = !isOwner }) => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [requests, setRequests] = useState<ProjectRequestWithMessages[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [quoted, setQuoted] = useState<Record<string, { id: string; name: string }>>({});
  // #413: who owes the answer, and the amend dialog for a request already raised. A date slip
  // or a re-issued drawing revision used to mean raising a duplicate.
  const [assignees, setAssignees] = useState<Array<{ id: string; name: string }>>([]);
  const [amending, setAmending] = useState<ProjectRequestWithMessages | null>(null);

  // Platform members only: `project_requests.assignee_id` points at an auth user, so the HR
  // roster half of the task picker cannot own an RFI. Failure leaves the list empty and the
  // control simply is not offered.
  useEffect(() => {
    if (!activeWorkspaceId) return;
    let cancelled = false;
    projectsService.listTaskAssignees(activeWorkspaceId)
      .then((rows) => {
        if (!cancelled) setAssignees(rows.filter((r) => r.kind === 'member').map(({ id, name }) => ({ id, name })));
      })
      .catch(() => { if (!cancelled) setAssignees([]); });
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);

  const load = useCallback(async () => {
    try { setLoading(true); setRequests(await projectRequestsService.list(projectId)); }
    catch (err: any) { toast({ title: 'Failed to load requests', description: err?.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [projectId, toast]);
  useEffect(() => { void load(); }, [load]);

  // The four project_request_* notifications link to one thread by id. Opening it (and
  // un-hiding it when it has since been closed) is what makes that link land on the thing
  // it names rather than on a list the reader has to search.
  useEffect(() => {
    if (!focusRequestId) return;
    const target = requests.find((r) => r.id === focusRequestId);
    if (!target) return;
    setOpenId(focusRequestId);
    if (REQUEST_CLOSED_STATUSES.includes(target.status)) setShowClosed(true);
  }, [focusRequestId, requests]);

  const visible = useMemo(
    () => requests.filter((r) => showClosed || r.id === openId || !REQUEST_CLOSED_STATUSES.includes(r.status)),
    [requests, showClosed, openId],
  );
  const openCount = requests.filter((r) => !REQUEST_CLOSED_STATUSES.includes(r.status)).length;

  const send = async (request: ProjectRequestWithMessages) => {
    if (!reply.trim()) return;
    setSending(true);
    try {
      // isOwner distinguishes a team reply (which notifies the raiser) from a client's own reply.
      await projectRequestsService.addMessage(request, reply.trim(), !isOwner);
      if (isOwner && request.status === 'open') {
        await projectRequestsService.setStatus(request, 'answered');
      }
      setReply('');
      await load();
    } catch (err: any) {
      toast({ title: 'Could not send', description: err?.message, variant: 'destructive' });
    } finally { setSending(false); }
  };

  const setStatus = async (request: ProjectRequestWithMessages, status: RequestStatus) => {
    try { await projectRequestsService.setStatus(request, status); await load(); }
    catch (err: any) { toast({ title: 'Failed to update', description: err?.message, variant: 'destructive' }); }
  };

  const decide = async (request: ProjectRequestWithMessages, decision: 'approved' | 'declined') => {
    try { await projectRequestsService.setApproval(request, decision, !isOwner); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const acceptChoices = async (request: ProjectRequestWithMessages) => {
    try {
      await projectRequestsService.acceptChoices(request);
      await load();
      toast({ title: 'Choices Accepted', description: 'The 3D room and the client walkthrough now show them. Add to Quote puts them on the quote.' });
    } catch (err: any) { toast({ title: 'The choices could not be added', description: err?.message, variant: 'destructive' }); }
  };

  const addToQuote = async (sceneId: string) => {
    setQuoting(true);
    try {
      const r = await sceneStudioService.addToQuote(sceneId, null);
      setQuoted((q) => ({ ...q, [sceneId]: { id: r.quote_id, name: r.quote_name } }));
      toast({ title: r.quote_created ? `Draft Quote "${r.quote_name}" Created` : `Quote "${r.quote_name}" Updated`, description: sceneQuoteNote(r) });
    } catch (err: any) { toast({ title: 'The room could not be added to the quote', description: err?.message, variant: 'destructive' }); }
    finally { setQuoting(false); }
  };

  const review = async (request: ProjectRequestWithMessages, decision: ReviewDecision) => {
    try {
      await projectRequestsService.setReviewDecision(request, decision);
      await load();
      toast({
        title: humanizeLabel(decision),
        description: CLOSING_REVIEW_DECISIONS.includes(decision)
          ? `${request.reference ?? 'The submittal'} is closed.`
          : `${request.reference ?? 'The submittal'} stays open for the next revision.`,
      });
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  const remove = async (request: ProjectRequestWithMessages) => {
    if (!confirm('Delete this request and its replies?')) return;
    try { await projectRequestsService.remove(request.id); await load(); }
    catch (err: any) { toast({ title: 'Failed to delete', description: err?.message, variant: 'destructive' }); }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-4">
    {showUpdates && <ClientTimelinePanel projectId={projectId} />}
    <Card className="dashboard-card">
      <CardHeader className="border-b border-hairline px-5 py-3 flex-row items-center justify-between space-y-0 gap-3 flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <MessageSquare className="h-4 w-4 text-primary" /> Requests
          </CardTitle>
          <p className="text-xs text-muted-foreground">{openCount} open of {requests.length}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox checked={showClosed} onCheckedChange={(v) => setShowClosed(!!v)} /> Show closed
          </label>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Raise request
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {visible.length === 0 ? (
          requests.length === 0 ? (
            <HubEmptyState
              icon={MessageSquare}
              title="No requests yet"
              description="A request is a question, a change or an approval raised on this project, with its replies kept in one thread."
              action={<Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" /> Raise request</Button>}
            />
          ) : (
            <HubEmptyState
              variant="filtered"
              icon={MessageSquare}
              title="Nothing open"
              description="Every request on this project is closed."
              action={<Button variant="outline" onClick={() => setShowClosed(true)}>Show closed</Button>}
            />
          )
        ) : (
          <div className="divide-y divide-hairline">
            {visible.map((r) => {
              const expanded = openId === r.id;
              return (
                <div
                  key={r.id}
                  ref={(el) => { if (el && expanded && r.id === focusRequestId) el.scrollIntoView({ block: 'center' }); }}
                  className="p-4"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => { setOpenId(expanded ? null : r.id); setReply(''); }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {/* The register number, when it has one. Team-facing kinds are numbered
                            because an RFI has to mean the same thing to the architect who never
                            logs in here; a client question does not. */}
                        {r.reference && (
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">{r.reference}</span>
                        )}
                        <p className="font-medium">{r.title}</p>
                        <span className="text-[11px] text-muted-foreground">{humanizeLabel(r.kind)}</span>
                        {r.revision > 0 && (
                          <span className="text-[11px] text-muted-foreground">rev {r.revision}</span>
                        )}
                        {r.review_decision && (
                          <Badge variant={
                            r.review_decision === 'rejected' ? 'error'
                              : r.review_decision === 'revise_and_resubmit' ? 'warning' : 'success'
                          }>
                            {humanizeLabel(r.review_decision)}
                          </Badge>
                        )}
                        {r.approval_decision && (
                          <span className={`text-[11px] ${r.approval_decision === 'approved' ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}`}>
                            {humanizeLabel(r.approval_decision)}
                          </span>
                        )}
                        {!r.client_visible && <span className="text-[11px] text-muted-foreground">· internal</span>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {r.raised_by_name || 'Someone'} · {formatDate(r.created_at)}
                        {r.messages.length > 0 && ` · ${r.messages.length} repl${r.messages.length === 1 ? 'y' : 'ies'}`}
                      </p>
                      {/* The sheet the question is about. `is_current` is the load-bearing half:
                          an answer given against a superseded drawing may be an answer about the
                          wrong drawing, and the reader can only know that if we say so. */}
                      {r.drawing && (
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <FileText className="h-3 w-3 shrink-0" />
                          <span className="font-mono tabular-nums">
                            {r.drawing.drawing_number || r.drawing.title}
                          </span>
                          <span>rev {r.drawing.rev_label}</span>
                          {!r.drawing.is_current && (
                            <span className="flex items-center gap-1 text-amber-800 dark:text-amber-400">
                              <AlertTriangle className="h-3 w-3" /> superseded since
                            </span>
                          )}
                        </p>
                      )}
                      {/* Who owes the answer. Without it the overdue line below is a deadline
                          nobody is on the hook for. */}
                      <p className="text-xs text-muted-foreground">
                        {r.assignee_id
                          ? `Owner: ${assignees.find((a) => a.id === r.assignee_id)?.name ?? 'a teammate'}`
                          : 'Nobody owns this yet'}
                      </p>
                      {r.due_at && (
                        /* Overdue is a fact about an unanswered request, so it is only said while
                           one is still open — a resolved RFI that was late is history, not a task. */
                        <p className={`text-xs ${
                          !REQUEST_CLOSED_STATUSES.includes(r.status) && r.due_at < todayLocalISO()
                            ? 'text-destructive'
                            : 'text-muted-foreground'
                        }`}>
                          {!REQUEST_CLOSED_STATUSES.includes(r.status) && r.due_at < todayLocalISO()
                            ? `Answer was needed by ${formatDate(r.due_at)}`
                            : `Answer needed by ${formatDate(r.due_at)}`}
                        </p>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-2">
                      {isOwner ? (
                        <select
                          className="h-8 rounded-md border border-border/60 bg-background px-2 text-xs"
                          value={r.status} onChange={(e) => setStatus(r, e.target.value as RequestStatus)}
                        >
                          {REQUEST_STATUSES.map((s) => <option key={s} value={s}>{humanizeLabel(s)}</option>)}
                        </select>
                      ) : (
                        <span className={`text-xs ${statusTone(r.status)}`}>{humanizeLabel(r.status)}</span>
                      )}
                      {isOwner && !REQUEST_CLOSED_STATUSES.includes(r.status) && (
                        <button type="button" title="Amend owner, due date or drawing revision"
                          className="text-muted-foreground hover:text-foreground" onClick={() => setAmending(r)}>
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {isOwner && (
                        <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => remove(r)}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-3 space-y-3 pl-1">
                      {r.body && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.body}</p>}

                      {r.messages.length > 0 && (
                        <div className="space-y-2">
                          {r.messages.map((m) => (
                            <div key={m.id} className={`rounded-md border border-white/10 p-3 ${m.is_from_client ? '' : 'bg-white/5'}`}>
                              <p className="text-[11px] text-muted-foreground">
                                {m.author_name || (m.is_from_client ? 'Client' : 'Team')} · {formatDate(m.created_at, { withTime: true })}
                              </p>
                              <p className="mt-1 whitespace-pre-wrap text-sm">{m.body}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {(isOwner || collabRole === 'client' || collabRole === 'editor') && r.kind === 'approval_request' && !r.approval_decision && (
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" onClick={() => decide(r, 'approved')}>
                            <Check className="h-3.5 w-3.5 mr-1" /> Approve
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => decide(r, 'declined')}>
                            <X className="h-3.5 w-3.5 mr-1" /> Decline
                          </Button>
                        </div>
                      )}

                      {isOwner && r.client_choices && !r.client_choices.choices_applied_at && !REQUEST_CLOSED_STATUSES.includes(r.status) && (
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void acceptChoices(r)}>
                            <Check className="h-3.5 w-3.5 mr-1" /> Accept Choices
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => void setStatus(r, 'wont_do')}>
                            <X className="h-3.5 w-3.5 mr-1" /> Decline
                          </Button>
                        </div>
                      )}

                      {isOwner && r.client_choices?.choices_applied_at && r.client_choices.view?.walkthrough_floor_plan_id && (() => {
                        const sceneId = r.client_choices.view.walkthrough_floor_plan_id;
                        return (
                          <div className="flex flex-wrap items-center gap-2">
                            <Button size="sm" variant="outline" disabled={quoting} onClick={() => void addToQuote(sceneId)}>
                              {quoting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <FileText className="h-3.5 w-3.5 mr-1" />} Add to Quote
                            </Button>
                            {quoted[sceneId]
                              ? <Link className="text-xs underline" to={`/quotes/${quoted[sceneId].id}`}>Open {quoted[sceneId].name}</Link>
                              : <span className="text-xs text-muted-foreground">Puts the 3D room on this project&apos;s draft quote, or updates it there.</span>}
                          </div>
                        );
                      })()}

                      {/* A submittal is closed by RECORDING THE VERDICT, never by the status
                          dropdown: the database refuses a resolved submittal with no decision, and
                          the verdict is the only thing anybody needs from it later — whether the
                          thing may be installed. `revise_and_resubmit` reopens and bumps the
                          revision rather than closing, which is the state worth chasing. */}
                      {isOwner && r.kind === 'submittal' && (
                        <div className="flex flex-wrap gap-2">
                          {REVIEW_DECISIONS.map((d) => (
                            <Button
                              key={d}
                              size="sm"
                              variant={r.review_decision === d ? 'secondary' : 'outline'}
                              onClick={() => void review(r, d)}
                            >
                              {humanizeLabel(d)}
                            </Button>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <Input
                          value={reply} onChange={(e) => setReply(e.target.value)}
                          placeholder="Write a reply…"
                          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(r); } }}
                        />
                        <Button size="sm" onClick={() => send(r)} disabled={sending || !reply.trim()}>
                          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {creating && (
        <NewRequestDialog
          projectId={projectId} isOwner={isOwner} collabRole={collabRole} assignees={assignees}
          onClose={() => setCreating(false)}
          onSaved={() => { setCreating(false); void load(); }}
        />
      )}

      {amending && (
        <AmendRequestDialog
          request={amending} projectId={projectId} assignees={assignees}
          onClose={() => setAmending(null)}
          onSaved={() => { setAmending(null); void load(); }}
        />
      )}
    </Card>
    </div>
  );
};


const NewRequestDialog: React.FC<{
  projectId: string; isOwner: boolean; collabRole: CollaboratorRole | null;
  assignees: Array<{ id: string; name: string }>;
  onClose: () => void; onSaved: () => void;
}> = ({ projectId, isOwner, collabRole, assignees, onClose, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  // #413: `assignee_id` existed on the row and on the service and was omitted from the create
  // payload, so no RFI ever had an owner — while the list rendered overdue state with nobody to
  // chase.
  const [assigneeId, setAssigneeId] = useState('');
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<RequestKind>('question');
  const [clientVisible, setClientVisible] = useState(true);
  const [dueAt, setDueAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [revisionId, setRevisionId] = useState('');
  const [docs, setDocs] = useState<ProjectDocumentWithRevisions[]>([]);
  const [similar, setSimilar] = useState<SimilarRequest[]>([]);
  const [similarFailed, setSimilarFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // The drawing register, for the citation picker. Best-effort: a project with no drawings, or a
  // failed read, simply does not offer one — it must never stop somebody raising the question.
  useEffect(() => {
    let alive = true;
    projectDocumentsService.list(projectId)
      .then((d) => { if (alive) setDocs(d); })
      .catch(() => { if (alive) setDocs([]); });
    return () => { alive = false; };
  }, [projectId]);

  /**
   * Look for the same question already on the register, as the title is typed.
   *
   * Debounced, and only once there is enough of a title to mean anything — running on every
   * keystroke would rank against two characters and show five unrelated hits, which trains people
   * to ignore the panel entirely. It is advisory: nothing here can stop the save.
   */
  useEffect(() => {
    const q = title.trim();
    if (q.length < 6) { setSimilar([]); setSimilarFailed(false); return; }
    let alive = true;
    const t = setTimeout(() => {
      void projectRequestsService.findSimilar(projectId, q, revisionId || null)
        .then((rows) => { if (alive) { setSimilar(rows); setSimilarFailed(false); } })
        .catch(() => { if (alive) { setSimilar([]); setSimilarFailed(true); } });
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [projectId, title, revisionId]);

  // A collaborator cannot open an approval request — the DB insert policy refuses it, so it is
  // not offered either. RFIs and submittals are withheld from them for a different reason: those
  // go UP to the design team on the project's behalf, and a client raising one would put a
  // numbered commitment into the register that nobody on the team agreed to.
  const guestDesigner = collabRole === 'architect' || collabRole === 'subcontractor';
  const kinds = isOwner
    ? REQUEST_KINDS
    : REQUEST_KINDS.filter((k) => k !== 'approval_request' && (!isTeamFacing(k) || (guestDesigner && (k === 'rfi' || k === 'submittal'))));

  const teamFacing = isTeamFacing(kind);

  const save = async () => {
    if (!title.trim()) { toast({ title: 'Title required', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await projectRequestsService.create({
        project_id: projectId,
        title: title.trim(),
        body: body.trim() || null,
        kind,
        // A team-facing request is internal by default and the checkbox is not offered for it —
        // an RFI is a question about a problem in the architect's information, and publishing the
        // project's open problems to the customer is not what raising one means.
        client_visible: teamFacing && !guestDesigner ? false : (isOwner ? clientVisible : true),
        due_at: dueAt || null,
        drawing_revision_id: revisionId || null,
        assignee_id: assigneeId || null,
      });
      onSaved();
    } catch (err: any) {
      toast({ title: 'Failed to raise request', description: err?.message, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Raise a request</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-title`} className="text-xs">Title</Label>
            <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What do you need?" />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-body`} className="text-xs">Details</Label>
            <textarea id={`${uid}-body`}
              className="min-h-24 w-full rounded-md border border-border/60 bg-background p-2 text-sm"
              value={body} onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-kind`} className="text-xs">Type</Label>
            <select id={`${uid}-kind`} className="h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm"
              value={kind} onChange={(e) => setKind(e.target.value as RequestKind)}>
              {kinds.map((k) => <option key={k} value={k}>{humanizeLabel(k)}</option>)}
            </select>
          </div>

          {/* Who owes the answer. Same rule as the drawing picker: offered only when there is
              somebody to offer, because an empty select teaches people the control does nothing. */}
          {assignees.length > 0 && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-assignee-id`} className="text-xs">Owner</Label>
              <select id={`${uid}-assignee-id`}
                className="h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm"
                value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}
              >
                <option value="">Nobody yet</option>
                {assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}

          {/* The sheet the question is about. Offered only when the register has one — an empty
              picker is a control that teaches people it does nothing. */}
          {docs.length > 0 && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-revision-id`} className="text-xs">About which drawing</Label>
              <select id={`${uid}-revision-id`}
                className="h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm"
                value={revisionId} onChange={(e) => setRevisionId(e.target.value)}
              >
                <option value="">Not about a specific drawing</option>
                {docs.map((d) => (
                  <optgroup key={d.id} label={`${d.drawing_number ? `${d.drawing_number} — ` : ''}${d.title}`}>
                    {/* Every issue, not just the current one: a question is asked against the sheet
                        in somebody's hand, which on site is regularly not the latest. */}
                    {(d.revisions || []).map((rev) => (
                      <option key={rev.id} value={rev.id}>
                        rev {rev.rev_label}{rev.is_current ? ' (current)' : ' — superseded'}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}

          {/* Already asked? Advisory, dismissible, and never in the way of the button. The commonest
              real duplicate is the same problem in different words by someone holding the same
              sheet, which is why naming a drawing widens the search rather than narrowing it. */}
          {similarFailed && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-800 dark:text-amber-400" />
              Could not check for similar requests. Look through the register before raising this one.
            </p>
          )}
          {similar.length > 0 && !dismissed && (
            <div className="rounded-md border border-amber-800/30 bg-amber-500/[0.08] p-3 dark:border-amber-400/25">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-800 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-amber-900 dark:text-amber-300">
                    {similar.length === 1 ? 'This may already have been asked' : 'These may already have been asked'}
                  </p>
                  <ul className="mt-2 space-y-2">
                    {similar.map((h) => (
                      <li key={h.id} className="text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {h.reference && (
                            <span className="font-mono tabular-nums text-muted-foreground">{h.reference}</span>
                          )}
                          <span className="font-medium">{h.title}</span>
                          <span className={statusTone(h.status)}>{humanizeLabel(h.status)}</span>
                          {h.same_drawing && h.drawing_number && (
                            <span className="text-muted-foreground">· {h.drawing_number} rev {h.rev_label}</span>
                          )}
                        </div>
                        {/* On a resolved hit the last reply IS the answer being asked for again,
                            so it is shown here rather than behind a click. */}
                        {h.last_answer && (
                          <p className="mt-0.5 line-clamp-2 text-muted-foreground">{h.last_answer}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="mt-2 text-xs underline text-muted-foreground hover:text-foreground"
                    onClick={() => setDismissed(true)}
                  >
                    Mine is a different question
                  </button>
                </div>
              </div>
            </div>
          )}
          {teamFacing && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-due-at`} className="text-xs">Answer Needed By</Label>
              <Input id={`${uid}-due-at`} type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
              <p className="text-[11px] text-muted-foreground">
                Optional, but it is what turns this from a question into something somebody can be
                late on. {kind === 'rfi' ? 'The number is assigned when you raise it.' : ''}
              </p>
            </div>
          )}
          {isOwner && !teamFacing && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={clientVisible} onCheckedChange={(v) => setClientVisible(!!v)} />
              {clientVisible
                ? <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> Visible to the client</span>
                : <span className="flex items-center gap-1"><EyeOff className="h-3.5 w-3.5" /> Internal only</span>}
            </label>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Raise request'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RequestsTab;
