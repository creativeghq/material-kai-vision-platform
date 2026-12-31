import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { inboxComposeEmailUrl } from '@/pages/Inbox/composeLink';
import { formatDate as formatDateValue } from '@/utils/datetime';
import {
  Building2,
  User as UserIcon,
  Calendar,
  Activity,
  ClipboardList,
  Loader2,
  Mail,
  Phone,
  CheckCircle,
  Circle,
  Clock,
  AlertTriangle,
  Home,
  Tags,
  Diamond,
  ArrowRight,
} from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubNotice, HubSection } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Progress } from '@/components/core/ui/progress';
import {
  projectsService,
  type ProjectCoverCandidate,
  type ProjectWithClient,
  type ProjectRoom,
  type ProjectEvent,
  type ProjectMember,
} from '../../services/projectsService';
import { ProjectCoverPanel } from '../ProjectCoverPanel';
import { assigneeKey, NO_ASSIGNEE, useProjectTasks } from '../tasks/useProjectTasks';
import { FLAG_SECTION, ProjectMoneyCard, flagText, type ProjectFlag } from '../ProjectMoneyCard';
import { ProjectActivityList } from './TimelineTab';
import { listProjectActivity } from '../../services/projectActivityService';
import { GetStartedCard } from '../GetStartedCard';
import type { ProjectSetup } from '../../services/projectsService';
import { goToSectionLabel, type ProjectTab } from '../../projectSections';
import { PROJECT_STATUS_LABELS } from '../../projectStatus';
import { cn } from '@/lib/utils';
import { humanizeLabel } from '@/utils/humanize';
import { ProjectVisitsPanel } from '../ProjectVisitsPanel';
import { ProjectTeamPanel } from '../ProjectTeamPanel';
import { budgetFigures } from '../../utils/projectPresentation';

interface OverviewTabProps {
  project: ProjectWithClient;
  /** When false (collaborator viewing a shared project), hide budget + task internals. */
  isOwner?: boolean;
  /** Newest moodboard image, resolved by the page so the header and the cover panel agree. */
  coverCandidate?: ProjectCoverCandidate | null;
  /**
   * Patch the parent's copy of the project after an edit here. Without it the page header keeps
   * rendering the value this tab just changed until a reload — the kind of disagreement between
   * two views of one fact that reads as a bug.
   */
  onProjectPatched?: (patch: Partial<ProjectWithClient>) => void;
  canFinance?: boolean;
  canEditProject?: boolean;
  onOpenSection?: (tab: string) => void;
  /** Present for a manager; drives the Get Started checklist. */
  setup?: ProjectSetup | null;
  onInvite?: () => void;
  /** Where the cover goes: above the page's tabs. */
  coverHost?: HTMLElement | null;
  team?: { members: ProjectMember[]; canManage: boolean; onChanged: () => void };
}

import { formatMoney } from '@/utils/decimal';
import { useToast } from '@/hooks/use-toast';
import { useEntitlements } from '@/hooks/useEntitlements';
import { PropertyLinkField } from '@/modules/finance/components/PropertyLinkField';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { projectCategoriesService, type ProjectCategory } from '../../services/projectCategoriesService';

const RECENT_EVENTS = 8;
const STAGES = ['planning', 'in_progress', 'completed'] as const;

/** Callers branch on `null`, so this keeps the null return rather than the canonical dash. */
const formatDate = (d: string | null) => (d ? formatDateValue(d) : null);

const daysUntil = (date: string | null) => {
  if (!date) return null;
  const target = new Date(date);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

export const OverviewTab: React.FC<OverviewTabProps> = ({ project, isOwner = true, coverCandidate = null, onProjectPatched, canFinance = false, canEditProject = isOwner, onOpenSection, setup = null, onInvite, coverHost, team }) => {
  const { toast } = useToast();
  // Buildings are only a sensible answer where the workspace actually has them. A permanently
  // empty picker reads as a broken control rather than a neutral one.
  const { isModuleAvailable } = useEntitlements();
  const realEstate = isModuleAvailable('real-estate');
  const [savingProperty, setSavingProperty] = useState(false);
  const [categories, setCategories] = useState<ProjectCategory[]>([]);
  const [savingCategory, setSavingCategory] = useState(false);
  const [rooms, setRooms] = useState<ProjectRoom[]>([]);
  const [roomsFailed, setRoomsFailed] = useState(false);
  const [roomBudget, setRoomBudget] = useState<Awaited<ReturnType<typeof projectsService.getRoomBudgetSummary>>>(
    { rooms: [], unassigned: { actual_amount: 0, item_count: 0 } },
  );
  const [roomBudgetFailed, setRoomBudgetFailed] = useState(false);
  const taskState = useProjectTasks(project.id);
  const { tasks } = taskState;

  useEffect(() => {
    projectsService.listRooms(project.id)
      .then((r) => { setRooms(r); setRoomsFailed(false); })
      .catch((err) => { console.error('[OverviewTab] rooms failed to load:', err); setRoomsFailed(true); });
    // A failed rollup is "spend unknown", never "nothing spent" — an empty array renders every
    // room at zero against its budget, which reads as good news (#358 PQ-6).
    projectsService.getRoomBudgetSummary(project.id)
      .then((rows) => { setRoomBudget(rows); setRoomBudgetFailed(false); })
      .catch((err) => { console.error('[OverviewTab] room budget rollup failed:', err); setRoomBudgetFailed(true); });
  }, [project.id]);

  // Per-room budget card replaces the simple rooms-badge card when any room has either
  // a budget set OR has accepted-quote spend (so the rollup is non-zero on at least one row).
  const hasMeaningfulRoomBudget = roomBudget.rooms.some(r => r.room.budget_amount || r.actual_amount > 0)
    || roomBudget.unassigned.actual_amount > 0;

  const { budget, actual, pct, overBudget } = budgetFigures(project);
  const days = daysUntil(project.deadline);

  const taskStats = useMemo(() => {
    const all = tasks.flatMap(t => [t, ...t.subtasks]);
    return {
      todo: all.filter(t => t.status === 'todo').length,
      in_progress: all.filter(t => t.status === 'in_progress').length,
      done: all.filter(t => t.status === 'done').length,
      blocked: all.filter(t => t.status === 'blocked').length,
      total: all.length,
    };
  }, [tasks]);

  const upcomingTasks = useMemo(() => {
    const all = tasks.flatMap(t => [t, ...t.subtasks]);
    return all
      .filter(t => t.status !== 'done' && t.due_date)
      .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''))
      .slice(0, 3);
  }, [tasks]);

  const milestones = useMemo(() => tasks
    .flatMap(t => [t, ...t.subtasks])
    .filter(t => t.is_milestone)
    .sort((a, b) => (a.due_date ?? a.end_date ?? '9999').localeCompare(b.due_date ?? b.end_date ?? '9999')), [tasks]);

  const openTasks = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tasks.flatMap(x => [x, ...x.subtasks])) {
      const key = assigneeKey(t);
      if (key === NO_ASSIGNEE || t.status === 'done') continue;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
    return m;
  }, [tasks]);

  useEffect(() => {
    if (!isOwner) return;
    projectCategoriesService.list(project.workspace_id)
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [isOwner, project.workspace_id]);

  const clientName = project.client_company?.name
    || project.client_contact?.name
    || [project.client_contact?.first_name, project.client_contact?.last_name].filter(Boolean).join(' ').trim()
    || null;
  const clientEmail: string | null = (project.client_company as any)?.email ?? project.client_contact?.email ?? null;
  const clientPhone: string | null = (project.client_company as any)?.phone ?? (project.client_contact as any)?.phone ?? null;

  const [events, setEvents] = useState<ProjectEvent[] | null>(null);
  const [eventsFailed, setEventsFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    listProjectActivity(project.id, RECENT_EVENTS)
      .then((rows) => { if (!cancelled) { setEvents(rows); setEventsFailed(false); } })
      .catch(() => { if (!cancelled) setEventsFailed(true); });
    return () => { cancelled = true; };
  }, [project.id]);

  const [lead, setLead] = useState<{ flag: ProjectFlag; currency: string } | null>(null);
  const leadTab = lead ? FLAG_SECTION[lead.flag.key] : undefined;
  const overdueTasks = tasks.flatMap(t => [t, ...t.subtasks]).filter(t => t.status !== 'done' && (daysUntil(t.due_date) ?? 0) < 0).length;

  const label = isOwner && budget > 0 ? (
    <>
      <div className="text-2xl font-medium leading-tight tracking-tight tabular-nums">{formatMoney(budget, project.budget_currency, { decimals: 0, maxDecimals: 0 })}</div>
      <div className="text-sm">
        {actual === null || pct === null ? 'Budget, spend unknown' : `Budget, ${pct}% spent or on order${overBudget ? ', over' : ''}`}
      </div>
    </>
  ) : clientName ? <div className="text-lg font-medium">{clientName}</div> : null;
  const stage = STAGES.findIndex((x) => x === project.status);

  return (
    <div className="space-y-8">
      {coverHost && createPortal(
        <ProjectCoverPanel
          project={project}
          isOwner={canEditProject}
          candidate={coverCandidate}
          onProjectPatched={onProjectPatched}
          label={label}
          stages={stage < 0 ? null : { names: STAGES.map((x) => PROJECT_STATUS_LABELS[x]), done: stage + 1 }}
        />, coverHost)}

      <div className="columns-ruled items-start lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <div className="min-w-0 space-y-10">
          {canEditProject && setup && onOpenSection && onInvite && (
            <GetStartedCard
              project={project}
              setup={setup}
              onOpenSection={(t: ProjectTab) => onOpenSection(t)}
              onInvite={onInvite}
              onClientSet={(patch) => onProjectPatched?.(patch)}
            />
          )}

          <HubSection
            icon={Activity}
            title="Activity"
            actions={onOpenSection && (events?.length ?? 0) > 0
              ? <Button variant="outline" size="sm" onClick={() => onOpenSection('timeline')}><ArrowRight className="h-4 w-4" />All activity</Button>
              : undefined}
          >
            {eventsFailed ? (
              <p className="text-sm text-muted-foreground">Activity could not be loaded.</p>
            ) : events === null ? (
              <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : events.length === 0 ? (
              <p className="text-sm text-muted-foreground"><NoneYet>Nothing has happened on this project yet.</NoneYet></p>
            ) : (
              <ProjectActivityList projectId={project.id} events={events} />
            )}
          </HubSection>

          {canFinance && onOpenSection && <ProjectMoneyCard projectId={project.id} onOpenSection={onOpenSection} onLead={setLead} />}

          {/* Rooms summary — switches between simple badge list and per-room budget rollup
              based on whether any room actually has budget/spend data to show. */}
          {rooms.length > 0 && !hasMeaningfulRoomBudget && (
            <HubSection icon={Home} title="Rooms" note={String(rooms.length)}>
                <div className="flex flex-wrap gap-2">
                  {rooms.map(r => (
                    <Badge key={r.id} variant="outline">
                      {r.name}
                      {r.room_type && <span className="ml-1.5 text-xs text-muted-foreground capitalize">· {humanizeLabel(r.room_type)}</span>}
                    </Badge>
                  ))}
                </div>
            </HubSection>
          )}

          {roomsFailed && (
            <Card>
              <CardContent className="py-6 text-sm text-primary">
                Rooms could not be loaded. Open the Rooms tab to try again.
              </CardContent>
            </Card>
          )}

          {roomBudgetFailed && isOwner && (
            <Card>
              <CardContent className="py-6 text-sm text-primary">
                Budget by room could not be loaded. Spend against each room is unknown — this is not
                the same as nothing having been spent.
              </CardContent>
            </Card>
          )}

          {hasMeaningfulRoomBudget && isOwner && !roomBudgetFailed && (
            <HubSection icon={Home} title="Budget by Room">
                <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                  {roomBudget.rooms.map(({ room, actual_amount, item_count }) => {
                    const budget = Number(room.budget_amount) || 0;
                    const pct = budget > 0 ? Math.min(100, Math.round((actual_amount / budget) * 100)) : 0;
                    const over = budget > 0 && actual_amount > budget;
                    return (
                      <div key={room.id} className="min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="truncate">
                            {room.name}
                            {room.room_type && <span className="ml-1.5 text-xs text-muted-foreground capitalize">· {humanizeLabel(room.room_type)}</span>}
                          </span>
                          <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
                            {formatMoney(actual_amount, project.budget_currency)}
                            {budget > 0 && <> / {formatMoney(budget, project.budget_currency)}</>}
                          </span>
                        </div>
                        {budget > 0 && (
                          <Progress value={pct} className={over ? '[&>div]:bg-destructive' : ''} />
                        )}
                        {item_count > 0 && (
                          <p className="text-xs text-muted-foreground">{item_count} {item_count === 1 ? 'item' : 'items'}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {/* Accepted-quote LINE totals; the project figure is SUM(grand_total) with upsells,
                    cash discount and VAT, so naming what is missing keeps the breakdown honest. */}
                {roomBudget.unassigned.actual_amount > 0 && (
                  <div className="mt-3 flex items-center justify-between border-t border-hairline pt-3 text-sm">
                    <span className="text-muted-foreground">Not assigned to a room</span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formatMoney(roomBudget.unassigned.actual_amount, project.budget_currency)}
                      {roomBudget.unassigned.item_count > 0 && (
                        <> · {roomBudget.unassigned.item_count} {roomBudget.unassigned.item_count === 1 ? 'item' : 'items'}</>
                      )}
                    </span>
                  </div>
                )}
                <p className="mt-3 text-xs text-muted-foreground">
                  Quoted per room: accepted-quote line totals, excluding VAT, upsells and any cash
                  discount. This is not job cost, which is what the project budget is measured against.
                </p>
            </HubSection>
          )}

          <ProjectVisitsPanel project={project} isOwner={isOwner} />
        </div>

        <div className="min-w-0 space-y-4">
          {lead ? (
            <HubNotice
              label="Needs you"
              title={flagText(lead.flag, lead.currency)}
              action={leadTab && onOpenSection
                ? <Button onClick={() => onOpenSection(leadTab)}><ArrowRight className="h-4 w-4" />{goToSectionLabel(leadTab as ProjectTab)}</Button>
                : undefined}
            />
          ) : days !== null && days < 0 && project.status !== 'completed' && project.status !== 'archived' ? (
            <HubNotice label="Needs you" title={`The deadline passed ${days === -1 ? 'yesterday' : `${Math.abs(days)} days ago`}.`} />
          ) : overdueTasks > 0 ? (
            <HubNotice
              label="Needs you"
              title={`${overdueTasks} ${overdueTasks === 1 ? 'task is' : 'tasks are'} past the due date.`}
              action={onOpenSection ? <Button onClick={() => onOpenSection('tasks')}><ArrowRight className="h-4 w-4" />{goToSectionLabel('tasks')}</Button> : undefined}
            />
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2.5"><ClipboardList className="h-5 w-5 text-primary" />Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground"><Calendar className="h-4 w-4" />Deadline</span>
                <span className="text-right">
                  {formatDate(project.deadline) ?? '—'}
                  {days !== null && (
                    <span className={cn('block text-muted-foreground', days < 0 && 'text-destructive')}>
                      {days < 0 ? `${Math.abs(days)} days overdue` : days === 0 ? 'Today' : `${days} days left`}
                    </span>
                  )}
                </span>
              </div>
              <div className="min-w-0 space-y-1 border-t border-hairline pt-3">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  {project.client_company ? <Building2 className="h-3.5 w-3.5" /> : <UserIcon className="h-3.5 w-3.5" />}
                  Client
                </p>
                {clientName ? (
                  <>
                    <p className="text-sm font-medium">{clientName}</p>
                    {clientEmail && (
                      <Link
                        to={inboxComposeEmailUrl({ to: clientEmail, contactId: project.client_company ? null : project.client_contact_id })}
                        className="flex items-center gap-1.5 truncate text-sm text-muted-foreground hover:text-foreground"
                        title="Write from the Inbox"
                      >
                        <Mail className="h-3.5 w-3.5 shrink-0" />{clientEmail}
                      </Link>
                    )}
                    {clientPhone && (
                      <a href={`tel:${clientPhone}`} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                        <Phone className="h-3.5 w-3.5 shrink-0" />{clientPhone}
                      </a>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground"><NoneYet>No client assigned yet.</NoneYet></p>
                )}
              </div>

              {/* Owner-only: a collaborator sees the delivery, not how the business files it. */}
              {isOwner && (
                <div className="space-y-1.5 border-t border-hairline pt-3">
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Tags className="h-3.5 w-3.5" />Category
                  </p>
                  <Select
                    value={project.category_id ?? 'none'}
                    disabled={savingCategory || !canEditProject}
                    onValueChange={async (v) => {
                      const nextId = v === 'none' ? null : v;
                      setSavingCategory(true);
                      try {
                        await projectsService.updateProject(project.id, { category_id: nextId });
                        onProjectPatched?.({
                          category_id: nextId,
                          category: nextId
                            ? (() => {
                                const c = categories.find((x) => x.id === nextId);
                                return c ? { id: c.id, key: c.key, label: c.label } : null;
                              })()
                            : null,
                        });
                        toast({ title: nextId ? 'Category updated' : 'Category cleared' });
                      } catch (e) {
                        toast({ title: 'Failed to update the category', description: (e as Error).message, variant: 'destructive' });
                      } finally { setSavingCategory(false); }
                    }}
                  >
                    <SelectTrigger aria-label="Category" className="h-9"><SelectValue placeholder="No category" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No category</SelectItem>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* The building this job is at (#378 N4). Self-hiding without the module: a
                  permanently empty control reads as broken, not as neutral. */}
              {canEditProject && realEstate && project.workspace_id && (
                <div className="border-t border-hairline pt-3">
                  <PropertyLinkField
                    workspaceId={project.workspace_id}
                    propertyId={project.property_id ?? null}
                    disabled={savingProperty}
                    compact
                    onChange={async (propertyId) => {
                      setSavingProperty(true);
                      try {
                        await projectsService.updateProject(project.id, { property_id: propertyId });
                        toast({ title: propertyId ? 'Project attached to the property' : 'Project detached from its property' });
                      } catch (e) {
                        toast({ title: 'Failed to update the property', description: (e as Error).message, variant: 'destructive' });
                      } finally { setSavingProperty(false); }
                    }}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          {taskStats.total > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="flex items-center gap-2.5"><CheckCircle className="h-5 w-5 text-primary" />Tasks</CardTitle>
                {onOpenSection && (
                  <Button variant="outline" size="sm" onClick={() => onOpenSection('tasks')}>
                    <ArrowRight className="h-4 w-4" />Open
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="text-muted-foreground">{taskStats.done} of {taskStats.total} done</span>
                    <span className="tabular-nums font-semibold">{Math.round((taskStats.done / taskStats.total) * 100)}%</span>
                  </div>
                  <Progress value={(taskStats.done / taskStats.total) * 100} aria-label="Tasks done" />
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <Stat label="Todo" value={taskStats.todo} icon={<Circle className="h-3.5 w-3.5" />} />
                  <Stat label="Active" value={taskStats.in_progress} icon={<Clock className="h-3.5 w-3.5" />} />
                  <Stat label="Done" value={taskStats.done} icon={<CheckCircle className="h-3.5 w-3.5" />} />
                  <Stat label="Blocked" value={taskStats.blocked} icon={<AlertTriangle className="h-3.5 w-3.5" />} />
                </div>
                {upcomingTasks.length > 0 && (
                  <div className="pt-2 border-t border-hairline">
                    <p className="text-xs text-muted-foreground mb-2">Next due</p>
                    <ul className="space-y-1.5">
                      {upcomingTasks.map(t => {
                        const d = daysUntil(t.due_date);
                        return (
                          <li key={t.id} className="flex items-center gap-2 text-sm">
                            <Circle className="h-3 w-3 text-muted-foreground shrink-0" />
                            <span className="truncate flex-1">{t.title}</span>
                            <span className={`text-xs shrink-0 ${d !== null && d < 0 ? 'text-destructive' : d !== null && d <= 3 ? 'text-primary' : 'text-muted-foreground'}`}>
                              {d === null ? '' : d < 0 ? `${Math.abs(d)}d over` : d === 0 ? 'Today' : `${d}d`}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {milestones.length > 0 && (
                  <div className="pt-2 border-t border-hairline">
                    <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Diamond className="h-3 w-3" />Milestones</span>
                      <span className="tabular-nums">{milestones.filter(m => m.status === 'done').length}/{milestones.length} reached</span>
                    </div>
                    <div className="flex gap-1" aria-hidden="true">
                      {milestones.map(m => (
                        <span key={m.id} title={m.title} className={`h-3 flex-1 rounded-[2px] ${m.status === 'done' ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--track))]'}`} />
                      ))}
                    </div>
                    {milestones.find(m => m.status !== 'done') && (
                      <p className="mt-1.5 truncate text-xs">
                        Next: {milestones.find(m => m.status !== 'done')!.title}
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {team && (
            <ProjectTeamPanel
              project={project}
              members={team.members}
              canManage={team.canManage}
              openTasks={openTasks}
              assignees={taskState.assignees}
              assigneesFailed={taskState.assigneesFailed}
              onChanged={team.onChanged}
            />
          )}
        </div>
      </div>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: number; icon: React.ReactNode }> = ({ label, value, icon }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-center gap-1.5">
      {icon}
      <span className="text-lg font-medium tabular-nums">{value}</span>
    </div>
    <p className="text-xs text-muted-foreground">{label}</p>
  </div>
);
