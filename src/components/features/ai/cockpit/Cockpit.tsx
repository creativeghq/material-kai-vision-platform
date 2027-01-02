import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlarmClock, Bot, CalendarClock, Check, CircleHelp, FileText, FolderKanban, History, Inbox, ListTodo,
  MessageSquareText, RefreshCw, ShieldCheck, ShoppingCart, Sparkles, Target, X, type LucideIcon,
} from 'lucide-react';

import { useAdminAttention } from '@/components/Admin/HQ/adminAttention';
import { attentionRows } from '@/components/Admin/HQ/attentionRows';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState, HubListRow, HubLoadFailed, HubOpeningFigures, HubSection, type HubFigure } from '@/components/core/hub';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import {
  INBOX_LINK, PROJECTS_LINK, orderLink, ordersLink, quotesLink, receivablesLink,
} from '@/components/features/dashboard/officeLinks';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { CRM_TAB, crmTabUrl, leadUrl } from '@/modules/crm/routes';
import { SUBJECT_LABEL, type ApprovalSubject } from '@/modules/finance/approvalRules';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { PROJECT_STATUS_BADGE, PROJECT_STATUS_LABELS } from '@/modules/projects/projectStatus';
import { projectsService } from '@/modules/projects/services/projectsService';
import { quoteUrl } from '@/modules/quotes/routes';
import { formatDate, timeAgo } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';
import { humanizeLabel } from '@/utils/humanize';
import { useCockpit, type CockpitData } from './useCockpit';

const agentName = (id: string) => AGENTS.find((a) => a.id === id)?.name ?? 'JARVIS';

interface CockpitProps {
  /** Starts a new conversation with this message. */
  onAsk: (prompt: string) => void;
  onOpenConversation: (id: string) => void;
  onClose: () => void;
}

const RowLink: React.FC<{ to: string; children: React.ReactNode }> = ({ to, children }) => (
  <Link to={to} className="rounded-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{children}</Link>
);

const AskButton: React.FC<{ about: string; onClick: () => void }> = ({ about, onClick }) => (
  <Button variant="ghost" size="sm" onClick={onClick} aria-label={`Ask JARVIS about ${about}`}>
    <Sparkles className="h-4 w-4" /><span className="hidden sm:inline">Ask JARVIS</span>
  </Button>
);

const SeeAll: React.FC<{ to: string; label: string }> = ({ to, label }) => (
  <Link to={to} className="text-sm text-[hsl(var(--accent-text))] hover:underline">{label}</Link>
);

const PlatformRows: React.FC = () => {
  const { data, error } = useAdminAttention();
  const rows = attentionRows(data, null).filter((r) => !r.voided);
  if (error) return <p className="text-sm text-muted-foreground">Platform checks could not be loaded.</p>;
  if (!data) return null;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing on the platform is waiting for you.</p>;
  return (
    <>
      {rows.slice(0, 4).map((r) => (
        <HubListRow key={r.id} icon={ShieldCheck} attention={r.severity === 'critical'} title={<RowLink to={r.to}>{r.title}</RowLink>} detail={r.detail} />
      ))}
      {rows.length > 4 && <div className="pt-3"><SeeAll to="/admin" label={`See all ${rows.length}`} /></div>}
    </>
  );
};

function cockpitFigures(d: CockpitData): HubFigure[] {
  const tone = (n: number): HubFigure['tone'] => (n > 0 ? 'attention' : 'default');
  const due = d.tasks.overdue + d.tasks.due_today;
  const figures: Array<HubFigure | false | undefined> = [
    { label: 'Agents Waiting', icon: Bot, value: d.agents_waiting.count, tone: tone(d.agents_waiting.count) },
    d.inbox && { label: 'Replies Owed', icon: Inbox, value: d.inbox.waiting, tone: tone(d.inbox.waiting), note: `last ${d.inbox.window_days} days` },
    d.orders && { label: 'Orders to Act On', icon: ShoppingCart, value: d.orders.count, tone: tone(d.orders.count) },
    d.leads && { label: 'Follow-Ups Due', icon: AlarmClock, value: d.leads.follow_ups_due, tone: tone(d.leads.follow_ups_due), note: `${d.leads.open} open leads` },
    { label: 'Tasks Due', icon: ListTodo, value: due, tone: tone(due), note: `${d.tasks.open} open` },
    d.projects && { label: 'Open Projects', icon: FolderKanban, value: d.projects.open },
    d.quotes && { label: 'Quotes Out', icon: FileText, value: d.quotes.awaiting, note: `${d.quotes.drafts} drafts` },
  ];
  return figures.filter((f): f is HubFigure => !!f);
}

const Block: React.FC<{ icon: LucideIcon; title: string; note?: string; all?: { to: string; label: string }; children: React.ReactNode }> = ({ icon, title, note, all, children }) => (
  <HubSection icon={icon} title={title} note={note} actions={all && <SeeAll {...all} />}>{children}</HubSection>
);

/** COCKPIT: what the agents know about the business on one page, and what to do about it. */
export const Cockpit: React.FC<CockpitProps> = ({ onAsk, onOpenConversation, onClose }) => {
  const { data: d, loading, failed, refresh } = useCockpit();
  const { can } = usePermissions();
  const { toast } = useToast();
  const [finishing, setFinishing] = useState<string | null>(null);

  const finishTask = async (id: string, title: string) => {
    setFinishing(id);
    try {
      await projectsService.setMyTaskStatus(id, 'done');
      toast({ title: 'Task Done', description: title });
      refresh();
    } catch (err) {
      toast({ title: 'Could not finish the task', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setFinishing(null);
    }
  };

  return (
    <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-8 pt-4 sm:px-5 sm:pt-5">
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="text-[length:var(--text-page-title)] font-medium leading-tight tracking-tight">Cockpit</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {!d ? 'What needs you, across everything your agents can reach.'
                : d.needs_you === 0 ? 'Nothing is waiting for you right now.'
                  : `${d.needs_you} ${d.needs_you === 1 ? 'thing is' : 'things are'} waiting for you.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onAsk('Brief me on my day: what needs me first, and why?')}>
              <Sparkles className="h-4 w-4" />Brief Me
            </Button>
            <Button variant="ghost" size="icon" onClick={refresh} disabled={loading} aria-label="Refresh" title="Refresh">
              <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close Cockpit" title="Back to the Conversation">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {!d && failed && <HubLoadFailed what="Cockpit" onRetry={refresh} />}
        {!d && !failed && (
          <div aria-busy="true" aria-label="Loading Cockpit" className="grid gap-8 lg:grid-cols-2">
            {[0, 1, 2, 3].map((n) => <div key={n} className="h-44 animate-pulse rounded-md bg-card" />)}
          </div>
        )}
        {d && (
          <>
            <HubOpeningFigures figures={cockpitFigures(d)} aria-label="What is open" />
            <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-2">
              <div className="min-w-0 space-y-10">
                {d.agents_waiting.count > 0 && (
                  <Block icon={CircleHelp} title="Agents Waiting on You">
                    {d.agents_waiting.items.map((a) => (
                      <HubListRow
                        key={a.conversation_id}
                        icon={a.kind === 'approval' ? ShieldCheck : CircleHelp}
                        attention
                        title={a.title ?? a.conversation ?? 'An agent asked you something'}
                        detail={`${agentName(a.agent_id)} · ${timeAgo(a.asked_at)}`}
                        end={<Button variant="outline" size="sm" onClick={() => onOpenConversation(a.conversation_id)}><MessageSquareText className="h-4 w-4" />Answer</Button>}
                      />
                    ))}
                  </Block>
                )}

                {d.approvals.count > 0 && (
                  <Block icon={ShieldCheck} title="Approvals" all={can('finance.operate') ? { to: `${financeTabUrl(FINANCE_TAB.settings)}&section=approvals`, label: 'Review' } : undefined}>
                    {d.approvals.items.map((a) => (
                      <HubListRow
                        key={a.id}
                        icon={ShieldCheck}
                        attention
                        title={SUBJECT_LABEL[a.subject as ApprovalSubject] ?? 'Approval'}
                        detail={[a.request_reason, timeAgo(a.requested_at)].filter(Boolean).join(' · ')}
                      />
                    ))}
                  </Block>
                )}

                {d.appointments_today.length > 0 && (
                  <Block icon={CalendarClock} title="Today" all={{ to: '/profile?tab=schedule&section=appointments', label: 'Appointments' }}>
                    {d.appointments_today.map((a) => (
                      <HubListRow key={a.id} icon={CalendarClock} title={a.client_name || a.service_name || 'Appointment'} detail={a.client_name ? a.service_name : undefined} end={a.appointment_time?.slice(0, 5)} />
                    ))}
                  </Block>
                )}

                {d.orders && d.orders.count > 0 && (
                  <Block icon={ShoppingCart} title="Orders to Act On" all={can('finance.manage') ? { to: ordersLink(), label: `All ${d.orders.count}` } : undefined}>
                    {d.orders.items.map((o) => {
                      const name = o.order_number ? `order ${o.order_number}` : 'this order';
                      return (
                        <HubListRow
                          key={o.order_id}
                          icon={ShoppingCart}
                          attention={o.severity === 'attention'}
                          title={<RowLink to={orderLink(o.order_id, can)}>{o.next_action}{o.customer_name ? ` for ${o.customer_name}` : ''}</RowLink>}
                          detail={[o.order_number, o.detail].filter(Boolean).join(' · ')}
                          end={<AskButton about={name} onClick={() => onAsk(`Look at ${name}. The next step is "${o.next_action}". Check what is missing and help me do it.`)} />}
                        />
                      );
                    })}
                  </Block>
                )}

                {d.inbox && d.inbox.waiting > 0 && (
                  <Block icon={Inbox} title="Replies Owed" all={{ to: INBOX_LINK, label: 'Open Inbox' }}>
                    {d.inbox.items.map((t) => (
                      <HubListRow
                        key={t.id}
                        icon={Inbox}
                        attention={t.draft_ready}
                        title={<RowLink to={`${INBOX_LINK}?thread=${t.id}`}>{t.subject || 'Conversation'}</RowLink>}
                        detail={t.draft_ready ? 'A reply is drafted and ready to send' : t.preview}
                        end={(
                          <span className="inline-flex items-center gap-1">
                            {timeAgo(t.waiting_since, { never: '' })}
                            <AskButton about={t.subject || 'this conversation'} onClick={() => onAsk(`Read the inbox conversation with ${t.subject || 'this customer'} (thread ${t.id}) and draft a reply. Show it to me before anything is sent.`)} />
                          </span>
                        )}
                      />
                    ))}
                  </Block>
                )}

                {d.leads && d.leads.items.length > 0 && (
                  <Block icon={Target} title="Leads to Follow Up" all={{ to: crmTabUrl(CRM_TAB.leads), label: `All ${d.leads.open}` }}>
                    {d.leads.items.map((l) => (
                      <HubListRow
                        key={l.id}
                        icon={Target}
                        attention={l.due}
                        title={<RowLink to={leadUrl(l.id)}>{l.name || l.title || 'Lead'}</RowLink>}
                        detail={[l.due && l.follow_up_on ? `Due ${formatDate(l.follow_up_on)}` : 'New', l.follow_up_note || l.title].filter(Boolean).join(' · ')}
                        end={<AskButton about={l.name || 'this lead'} onClick={() => onAsk(`Catch me up on the lead ${l.name || l.title} (lead ${l.id}) and draft the follow-up message. Show it to me before anything is sent.`)} />}
                      />
                    ))}
                  </Block>
                )}

                {d.tasks.items.length > 0 && (
                  <Block icon={ListTodo} title="My Tasks" note={`${d.tasks.open} open`}>
                    {d.tasks.items.map((t) => (
                      <HubListRow
                        key={t.id}
                        icon={ListTodo}
                        title={<RowLink to={`${PROJECTS_LINK}/${t.project_id}`}>{t.title}</RowLink>}
                        detail={[t.project_name, t.due_on ? `due ${formatDate(t.due_on)}` : null].filter(Boolean).join(' · ')}
                        end={(
                          <Button variant="ghost" size="sm" disabled={finishing !== null} onClick={() => void finishTask(t.id, t.title)} aria-label={`Mark ${t.title} as done`}>
                            <Check className="h-4 w-4" />Done
                          </Button>
                        )}
                      />
                    ))}
                  </Block>
                )}
              </div>

              <div className="min-w-0 space-y-10">
                {d.projects && (
                  <Block icon={FolderKanban} title="Open Projects" all={d.projects.open > 0 ? { to: PROJECTS_LINK, label: `All ${d.projects.open}` } : undefined}>
                    {d.projects.open === 0 && (
                      <HubEmptyState
                        icon={FolderKanban}
                        title="No open projects"
                        description="A project keeps the rooms, budget, quotes and tasks of one job together."
                        action={<Button variant="outline" onClick={() => onAsk('Help me set up a new project.')}><Sparkles className="h-4 w-4" />Start a Project</Button>}
                      />
                    )}
                    {d.projects.items.map((p) => (
                      <HubListRow
                        key={p.id}
                        icon={FolderKanban}
                        attention={p.tasks_overdue > 0}
                        title={<RowLink to={`${PROJECTS_LINK}/${p.id}`}>{p.name}</RowLink>}
                        detail={[
                          p.tasks_total > 0 ? `${p.tasks_done} of ${p.tasks_total} tasks done` : 'No tasks yet',
                          p.tasks_overdue > 0 ? `${p.tasks_overdue} overdue` : null,
                          p.deadline ? `due ${formatDate(p.deadline)}` : null,
                        ].filter(Boolean).join(' · ')}
                        end={(
                          <span className="inline-flex items-center gap-2">
                            <Badge variant={PROJECT_STATUS_BADGE[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
                            <AskButton about={p.name} onClick={() => onAsk(`Where does the project "${p.name}" (project ${p.id}) stand, and what should happen next?`)} />
                          </span>
                        )}
                      />
                    ))}
                  </Block>
                )}

                {d.quotes && d.quotes.items.length > 0 && (
                  <Block icon={FileText} title="Quotes in Play" all={{ to: quotesLink(), label: 'All Quotes' }}>
                    {d.quotes.items.map((q) => (
                      <HubListRow
                        key={q.id}
                        icon={FileText}
                        title={<RowLink to={quoteUrl(q.id)}>{q.label || 'Quote'}</RowLink>}
                        detail={[humanizeLabel(q.status), q.status !== 'draft' && q.expires_at ? `valid until ${formatDate(q.expires_at)}` : `changed ${timeAgo(q.updated_at)}`].join(' · ')}
                        end={<AskButton about={q.label || 'this quote'} onClick={() => onAsk(`Review quote ${q.label || q.id}: what is missing, and what should I do next to close it?`)} />}
                      />
                    ))}
                  </Block>
                )}

                {d.invoices && d.invoices.overdue > 0 && (
                  <Block icon={AlarmClock} title="Overdue Invoices" all={{ to: receivablesLink({ pastDue: true }), label: 'Open Receivables' }}>
                    <HubListRow
                      icon={AlarmClock}
                      attention
                      title={`${d.invoices.overdue} ${d.invoices.overdue === 1 ? 'invoice is' : 'invoices are'} past due`}
                      end={<AskButton about="overdue invoices" onClick={() => onAsk('Which invoices are overdue, and who should I chase first? Draft the reminders and show them to me before anything is sent.')} />}
                    />
                  </Block>
                )}

                <Block icon={Activity} title="Your Agents" note={`last ${d.activity_days} days`}>
                  {d.activity.length === 0 && <p className="text-sm text-muted-foreground">You have not asked an agent for anything this week.</p>}
                  {d.activity.map((a) => (
                    <div key={a.agent_id} className="flex min-h-[3.75rem] items-center gap-3.5 border-b border-hairline py-2">
                      <AgentAvatar agentId={a.agent_id} className="h-9 w-9 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-base leading-snug">{agentName(a.agent_id)}</div>
                        <div className="truncate text-sm text-muted-foreground">
                          {a.turns} {a.turns === 1 ? 'request' : 'requests'} · {a.tool_calls} {a.tool_calls === 1 ? 'action' : 'actions'}{a.failed > 0 ? ` · ${a.failed} failed` : ''}
                        </div>
                      </div>
                      <span className="shrink-0 text-sm text-muted-foreground">{timeAgo(a.last_at)}</span>
                    </div>
                  ))}
                </Block>

                {d.background.length > 0 && (
                  <Block icon={Bot} title="Background Agents">
                    {d.background.map((b) => (
                      <HubListRow
                        key={b.id}
                        icon={Bot}
                        attention={b.last_run_status === 'failed'}
                        title={b.name}
                        detail={b.last_run_at ? `Last ran ${timeAgo(b.last_run_at)}` : 'Has not run yet'}
                        end={b.last_run_status === 'failed' ? <Badge variant="error">Failed</Badge> : b.last_run_status === 'completed' ? <Badge variant="success">Completed</Badge> : undefined}
                      />
                    ))}
                  </Block>
                )}

                {can('platform.admin') && (
                  <Block icon={ShieldCheck} title="Platform" all={{ to: '/admin', label: 'Open Admin' }}><PlatformRows /></Block>
                )}

                {d.conversations.length > 0 && (
                  <Block icon={History} title="Pick Up Where You Left Off">
                    {d.conversations.map((c) => (
                      <HubListRow
                        key={c.id}
                        icon={MessageSquareText}
                        title={c.title}
                        detail={`${agentName(c.agent_id)} · ${timeAgo(c.last_message_at)}`}
                        end={<Button variant="ghost" size="sm" onClick={() => onOpenConversation(c.id)} aria-label={`Continue ${c.title}`}><MessageSquareText className="h-4 w-4" />Continue</Button>}
                      />
                    ))}
                  </Block>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
