/** AI Assessment — one panel, three subjects (#397). */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Gauge, Loader2, RefreshCw, ListPlus, X, Check, AlertTriangle, ArrowRight, Blocks,
  CheckCircle2, CircleSlash, FileText, HelpCircle, History, List, ListChecks, ListFilter, Radar, Undo2,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { HubEmptyState, HubFigures, HubLead, HubSection, type HubFigure } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { CreditTopUpDialog, type CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatDate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import {
  ASSESSMENT_DIMENSIONS,
  ASSESSMENT_DIMENSION_LABELS,
  ASSESSMENT_DIMENSION_BLURBS,
  ASSESSMENT_VERDICT_LABELS,
  ACTION_EFFORT_LABELS,
  type AssessmentSubject,
  type AssessmentDimension,
  type AssessmentVerdict,
  type SignalSeverity,
} from '@/services/assessment/assessmentVocabulary';
import { assessmentDestinationHref } from '@/services/assessment/assessmentDestinations';
import {
  assessmentService,
  AssessmentBlocked,
  type AssessmentSnapshot,
  type AssessmentRecord,
  type AssessmentAction,
  type AssessmentSignal,
} from '@/services/assessment/assessmentService';

interface Props {
  subject: AssessmentSubject;
  /** The project id, the workspace id, or the property id. Finance never shows it in a URL. */
  subjectId: string;
  /** Whether this viewer may spend credits and act on the result. */
  canRun: boolean;
  /** What the subject is called, for the empty state's copy. */
  subjectName?: string;
}

/**
 * Verdict → badge variant. Light/dark pairs come from the Badge's semantic variants rather than
 * raw palette shades, which are a light/dark PAIR and get written as one set of classes by
 * accident (the Inbox source chip, 1.23:1 on cream).
 */
const VERDICT_VARIANT: Record<AssessmentVerdict, 'success' | 'warning' | 'error' | 'neutral'> = {
  on_track: 'success',
  at_risk: 'warning',
  off_track: 'error',
  stalled: 'error',
  not_enough_data: 'neutral',
};

const SEVERITY_VARIANT: Record<SignalSeverity, 'error' | 'warning' | 'neutral' | 'info'> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'neutral',
  info: 'info',
};

const VERDICT_BLURB: Record<AssessmentVerdict, string> = {
  on_track: 'Nothing here needs attention today.',
  at_risk: 'Working, but something will bite if it is left.',
  off_track: 'Something is wrong now, not later.',
  stalled: 'Nothing has moved on this for over a month.',
  not_enough_data: 'Too little is recorded to judge this. That is a finding, not a pass.',
};

/** What the paid button offers, per subject. The copy is the only thing that differs. */
const RUN_COPY: Record<AssessmentSubject, { first: string; again: string; empty: string }> = {
  project: {
    first: 'Assess this project', again: 'Re-assess',
    empty: 'The scores above are already derived. An assessment adds the verdict in words and a ranked list of what to do first.',
  },
  finance: {
    first: 'Assess the books', again: 'Re-assess',
    empty: 'The scores above are already derived from your ledgers. An assessment adds the verdict in words and a ranked list of what to fix first.',
  },
  real_estate: {
    first: 'Assess this listing', again: 'Re-assess',
    empty: 'The scores above are already derived. An assessment adds the verdict in words and a ranked list of what to fix first.',
  },
};

const STATUS_ICON = {
  ok: CheckCircle2,
  attention: AlertTriangle,
  no_data: HelpCircle,
  not_applicable: CircleSlash,
} as const;

const SCORE_HELP = 'Scored 0 to 100 from the measured signals of this dimension; only a signal that needs attention lowers it. Signals with no data or that do not apply are left out, and a dimension with none left is not judged.';

/** One dimension as a figure. Nothing to judge it on shows a WORD, never a 0: a 0 is a score. */
const scoreFigure = (
  subject: AssessmentSubject,
  dimension: AssessmentDimension,
  d: { score: number | null; attention_signals: number; reason: string | null } | undefined,
): HubFigure => {
  const score = d?.score ?? null;
  const attention = d?.attention_signals ?? 0;
  return {
    label: ASSESSMENT_DIMENSION_LABELS[subject][dimension],
    help: `${ASSESSMENT_DIMENSION_BLURBS[subject][dimension]} ${SCORE_HELP}`,
    value: score === null ? <span className="text-base">Not judged</span> : Math.round(score),
    tone: score === null ? 'muted' : 'default',
    note: score === null
      ? (d?.reason ? humanizeLabel(d.reason) : 'Nothing measurable here yet')
      : attention > 0 ? `${attention} thing${attention === 1 ? '' : 's'} to look at` : undefined,
  };
};

const SignalRow: React.FC<{
  signal: AssessmentSignal; subject: AssessmentSubject; subjectId: string;
}> = ({ signal, subject, subjectId }) => {
  const Icon = STATUS_ICON[signal.status] ?? HelpCircle;
  const href = assessmentDestinationHref(subject, subjectId, signal.destination);
  const tone =
    signal.status === 'attention'
      ? (signal.severity === 'critical' || signal.severity === 'high'
        ? 'text-[hsl(var(--text-failed))]'
        : 'text-[hsl(var(--accent-text))]')
      : 'text-muted-foreground';
  return (
    <li className="flex items-start gap-2.5 border-b border-hairline py-2.5">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-base leading-snug text-foreground">{signal.title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {signal.status === 'attention' ? humanizeLabel(signal.severity) : humanizeLabel(signal.status)}
          {signal.reason ? ` · ${humanizeLabel(signal.reason)}` : ''}
        </p>
      </div>
      {href && (
        <Link to={href} className="shrink-0 text-sm font-medium text-primary hover:underline">Open</Link>
      )}
    </li>
  );
};

export const AssessmentPanel: React.FC<Props> = ({ subject, subjectId, canRun, subjectName }) => {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<AssessmentSnapshot | null>(null);
  /** Out of credits is an offer, not a wall — see CreditTopUpDialog. */
  const [topUpRequest, setTopUpRequest] = useState<CreditTopUpRequest | null>(null);
  const [report, setReport] = useState<AssessmentRecord | null>(null);
  const [actions, setActions] = useState<AssessmentAction[]>([]);
  const [history, setHistory] = useState<AssessmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setBlocked(null);
    try {
      // The signals are free and live; the report is the stored snapshot. Loaded together so the
      // screen can say how far apart they are.
      const [snap, latest, past] = await Promise.all([
        assessmentService.preview(subject, subjectId).catch((e) => {
          if (e instanceof AssessmentBlocked) { setBlocked(e.message); return null; }
          throw e;
        }),
        assessmentService.latest(subject, subjectId),
        assessmentService.history(subject, subjectId),
      ]);
      setSnapshot(snap);
      setReport(latest);
      setHistory(past);
      setActions(latest ? await assessmentService.actionsFor(latest.id) : []);
    } catch (e) {
      toast({ title: 'Could not load the assessment', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [subject, subjectId, toast]);

  useEffect(() => { void load(); }, [load]);

  const runAssessment = async () => {
    setRunning(true);
    try {
      const out = await assessmentService.run(subject, subjectId);
      if (out.already_running) {
        toast({ title: 'Already running', description: 'An assessment is already in flight. Nothing was charged twice.' });
      } else {
        toast({
          title: 'Assessment complete',
          description: `${ASSESSMENT_VERDICT_LABELS[(out.verdict ?? 'not_enough_data') as AssessmentVerdict]} · ${out.actions_stored ?? 0} ${(out.actions_stored ?? 0) === 1 ? 'action' : 'actions'}${out.credits_used ? ` · ${out.credits_used} credits` : ''}`,
        });
      }
      await load();
    } catch (e) {
      if (e instanceof AssessmentBlocked) {
        // Out of credits opens the top-up offer rather than a destructive toast — it is the one
        // refusal here the user can clear themselves, in about ten seconds.
        if (e.code === 'insufficient_credits') {
          setTopUpRequest({ action: 'run this assessment' });
          return;
        }
        setBlocked(e.message);
        toast({ title: 'Not available', description: e.message, variant: 'destructive' });
      } else {
        toast({ title: 'The assessment failed', description: (e as Error).message, variant: 'destructive' });
      }
    } finally {
      setRunning(false);
    }
  };

  const addAsTask = async (action: AssessmentAction) => {
    setBusyAction(action.id);
    try {
      const out = await assessmentService.applyAction(action.id, action.due_hint);
      if (!out.ok) {
        // `project_tasks` is the only task table there is. Saying so beats a button that appears
        // to work and changes nothing.
        toast({ title: 'No task list for this', description: out.error, variant: 'destructive' });
        return;
      }
      // Said out loud rather than reported as a fresh success: a retry after a dropped connection
      // returns the task that already exists, and the operator needs to know that is what happened.
      toast({ title: out.already ? 'Already on the task list' : 'Added to tasks', description: action.title });
      setActions((prev) => prev.map((a) => (a.id === action.id
        ? { ...a, state: 'task_created', task_id: out.task_id } : a)));
    } catch (e) {
      toast({ title: 'Could not add the task', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const setActionState = async (action: AssessmentAction, state: 'open' | 'done' | 'dismissed') => {
    setBusyAction(action.id);
    try {
      await assessmentService.resolveAction(action.id, state);
      setActions((prev) => prev.map((a) => (a.id === action.id ? { ...a, state } : a)));
    } catch (e) {
      toast({ title: 'Could not update the action', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const dimensions = snapshot?.dimensions ?? report?.scores?.dimensions ?? null;
  const signals = snapshot?.signals ?? report?.signals ?? [];
  const shownSignals = useMemo(
    () => (showAll ? signals : signals.filter((s) => s.status === 'attention' || s.status === 'no_data')),
    [signals, showAll],
  );
  const verdict = (snapshot?.verdict ?? report?.verdict ?? null) as AssessmentVerdict | null;
  const openActions = actions.filter((a) => a.state === 'open');
  const copy = RUN_COPY[subject];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (blocked) {
    return (
      <HubEmptyState
        icon={Gauge}
        title="AI Assessment is not available here"
        description={blocked}
        action={<Button asChild variant="secondary"><Link to="/profile?tab=modules"><Blocks className="h-4 w-4" />Open Modules</Link></Button>}
      />
    );
  }

  // Nothing was read: an empty signal list here is unknown, never "every check passed".
  if (!snapshot && !report) {
    return (
      <HubEmptyState
        variant="error"
        icon={Gauge}
        title="The assessment could not be loaded"
        action={<Button variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" />Try again</Button>}
      />
    );
  }

  const runButton = canRun && (
    <Button onClick={() => void runAssessment()} disabled={running}>
      {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
      {report ? copy.again : copy.first}
    </Button>
  );
  const verdictNote = (
    <span className="block space-y-1.5">
      {verdict && <span className="flex flex-wrap items-center gap-2"><Badge variant={VERDICT_VARIANT[verdict]}>{ASSESSMENT_VERDICT_LABELS[verdict]}</Badge> {VERDICT_BLURB[verdict]}</span>}
      {snapshot && <span className="block">{snapshot.judged_dimensions} of {ASSESSMENT_DIMENSIONS.length} areas judged · signals as of {formatDate(snapshot.as_of)}</span>}
    </span>
  );
  const figures = ASSESSMENT_DIMENSIONS.map((d) => scoreFigure(subject, d, dimensions?.[d]));

  return (
    <div className="space-y-10">
      <div>
        {snapshot?.overall_score != null ? (
          <HubLead
            lead={{ label: 'Overall Score, Out of 100', icon: Gauge, value: String(Math.round(snapshot.overall_score)), note: verdictNote }}
            figures={figures}
          />
        ) : (
          <div className="space-y-5">
            <div className="text-sm text-muted-foreground">{verdictNote}</div>
            <HubFigures aria-label="Assessment scores" figures={figures} />
          </div>
        )}
        {canRun && (
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
            {runButton}
            <Button variant="outline" onClick={() => void load()} disabled={running}>
              <RefreshCw className="h-4 w-4" />
              Refresh signals
            </Button>
            <p className="min-w-0 flex-1 basis-80 text-sm text-muted-foreground">
              The scores come from your data and cost nothing. An assessment adds the written verdict and the ranked plan: one AI turn, charged in credits.
            </p>
          </div>
        )}
      </div>

      {report ? (
        <HubSection
          icon={FileText}
          title={report.headline || 'Assessment'}
          note={`Written ${formatDate(report.completed_at ?? report.created_at)}${report.model ? ` · ${report.model}` : ''}${report.credits_used ? ` · ${report.credits_used} credits` : ''}`}
        >
          <div className="max-w-[80ch] space-y-3">
            {report.narrative
              ? report.narrative.split(/\n{2,}/).map((p, i) => (
                <p key={i} className="text-base leading-relaxed text-foreground">{p}</p>
              ))
              : <p className="text-sm text-muted-foreground">This report has no narrative.</p>}
          </div>
        </HubSection>
      ) : (
        <HubSection icon={FileText} title="Written Assessment">
          <p className="max-w-[80ch] text-sm text-muted-foreground">
            {subjectName ? `No assessment has been written for ${subjectName} yet. ` : <NoneYet>{'No assessment has been written yet. '}</NoneYet>}{copy.empty}
          </p>
        </HubSection>
      )}

      {/* ── what to do ──────────────────────────────────────────────────── */}
      {report && (
        <HubSection
          icon={ListChecks}
          title="What to Do Next"
          note={`${openActions.length} open of ${actions.length}${subject === 'project' ? ' · adding one creates a real task on this project' : ''}`}
        >
            {actions.length === 0 ? (
              <HubEmptyState
                icon={CheckCircle2}
                title="Nothing was recommended"
                description="The assessment found nothing worth acting on. That is a result, not an empty list."
              />
            ) : (
              <ul>
                {actions.map((a) => {
                  const href = assessmentDestinationHref(subject, subjectId, a.destination);
                  const resolved = a.state === 'done' || a.state === 'dismissed';
                  return (
                    <li key={a.id} className="border-b border-hairline py-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">{a.priority}</span>
                            <span className={`text-base ${resolved ? 'text-muted-foreground line-through' : 'text-foreground'}`}>
                              {a.title}
                            </span>
                            {a.impact && <Badge variant={SEVERITY_VARIANT[a.impact]}>{humanizeLabel(a.impact)}</Badge>}
                            {a.effort && <Badge variant="neutral">{ACTION_EFFORT_LABELS[a.effort]}</Badge>}
                          </div>
                          {a.rationale && <p className="mt-1 max-w-[80ch] text-sm leading-snug text-muted-foreground">{a.rationale}</p>}
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
                            <span className="text-muted-foreground">{ASSESSMENT_DIMENSION_LABELS[subject][a.dimension]}</span>
                            {a.due_hint && <span className="text-muted-foreground">by {formatDate(a.due_hint)}</span>}
                            {href && (
                              <Link to={href} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                                Go there <ArrowRight className="h-3 w-3" />
                              </Link>
                            )}
                            {a.task_id && subject === 'project' && (
                              <Link to={`/projects/${subjectId}?tab=tasks`} className="font-medium text-primary hover:underline">
                                On the task list
                              </Link>
                            )}
                          </div>
                        </div>
                        {canRun && !resolved && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            {/* Only a project action can become a task — there is no task table
                                for the books or a listing, and a button that silently does
                                nothing is worse than no button. */}
                            {a.state === 'open' && subject === 'project' && (
                              <Button variant="outline" size="sm" disabled={busyAction === a.id} onClick={() => void addAsTask(a)}>
                                <ListPlus className="mr-1.5 h-3.5 w-3.5" />
                                Add as task
                              </Button>
                            )}
                            <Button
                              variant="ghost" size="sm" disabled={busyAction === a.id}
                              onClick={() => void setActionState(a, 'done')}
                              aria-label={`Mark "${a.title}" done`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost" size="sm" disabled={busyAction === a.id}
                              onClick={() => void setActionState(a, 'dismissed')}
                              aria-label={`Dismiss "${a.title}"`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                        {resolved && canRun && (
                          <Button variant="ghost" size="sm" disabled={busyAction === a.id} onClick={() => void setActionState(a, 'open')}>
                            <Undo2 className="h-3.5 w-3.5" />
                            Reopen
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
        </HubSection>
      )}

      {/* ── the signals themselves ──────────────────────────────────────── */}
      <HubSection
        icon={Radar}
        title="Signals"
        note={(['attention', 'ok', 'no_data', 'not_applicable'] as const).map((k, i) => `${signals.filter((s) => s.status === k).length} ${['needing attention', 'fine', 'not recorded', 'not applicable'][i]}`).join(' · ')}
        actions={(
          <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
            {showAll ? <ListFilter className="h-4 w-4" /> : <List className="h-4 w-4" />}
            {showAll ? 'Only what matters' : 'Show all'}
          </Button>
        )}
      >
          {shownSignals.length === 0 ? (
            <HubEmptyState
              icon={CheckCircle2}
              title="Every check passed"
              description="Nothing here is flagged and nothing is unrecorded."
            />
          ) : (
            ASSESSMENT_DIMENSIONS.map((d) => {
              const rows = shownSignals.filter((s) => s.dimension === d);
              if (rows.length === 0) return null;
              return (
                <div key={d} className="mb-6 last:mb-0">
                  <h3 className="mb-1 text-sm font-medium text-muted-foreground">
                    {ASSESSMENT_DIMENSION_LABELS[subject][d]}
                  </h3>
                  <ul>
                    {rows.map((s) => (
                      <SignalRow key={s.code} signal={s} subject={subject} subjectId={subjectId} />
                    ))}
                  </ul>
                </div>
              );
            })
          )}
      </HubSection>

      {/* ── history, failures included ──────────────────────────────────── */}
      {history.length > 1 && (
        <HubSection icon={History} title="Past Runs">
            <div className="table-scroll">
              <table className="w-full text-sm">
                <thead className="bg-surface-sunken">
                  <tr className="text-left text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-2">Run</th>
                    <th className="px-4 py-2">Verdict</th>
                    <th className="px-4 py-2 text-right">Score</th>
                    <th className="px-4 py-2 text-right">Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-t border-hairline">
                      <td className="px-4 py-2 text-muted-foreground">{formatDate(h.created_at)}</td>
                      <td className="px-4 py-2">
                        {/* A failed run is shown, with its reason. Hiding it leaves a gap in the
                            history with no explanation attached to it. */}
                        {h.run_status === 'complete' && h.verdict
                          ? <Badge variant={VERDICT_VARIANT[h.verdict]}>{ASSESSMENT_VERDICT_LABELS[h.verdict]}</Badge>
                          : <span className="text-xs text-[hsl(var(--text-failed))]">
                            {humanizeLabel(h.run_status)}{h.error_message ? ` — ${h.error_message}` : ''}
                          </span>}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {h.overall_score == null ? '—' : Math.round(h.overall_score)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {h.credits_used == null ? '—' : h.credits_used}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </HubSection>
      )}

      <CreditTopUpDialog
        open={!!topUpRequest}
        request={topUpRequest ?? undefined}
        onClose={() => setTopUpRequest(null)}
      />
    </div>
  );
};
