/** /projects: the open projects as slabs, then every project as a table or a grid of covers. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleDot, ClipboardList, FilterX, FolderKanban, Layers, LayoutGrid, List as ListIcon, ListPlus, ListTodo, MoreHorizontal, Plus, ScanLine, Tags } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/core/ui/sheet';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { usePermissions } from '@/hooks/usePermissions';

import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Progress } from '@/components/core/ui/progress';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  HubCellEmpty,
  HubCellLink,
  HubDataTable,
  HubEmptyState,
  HubMaterialImage,
  HubSectionTabs,
  HubSegmented,
  type HubColumn,
  type HubSegment,
  type HubSort,
} from '@/components/core/hub';
import { FilterBar, scopedFilterValue, useFilters } from '@/components/core/filters';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { cn } from '@/lib/utils';
import { formatMoney } from '@/utils/decimal';
import { timeAgo } from '@/utils/datetime';
import { buildProjectFilters, clientName } from '../components/projectFilters';
import { CreateProjectModal } from '../components/CreateProjectModal';
import { projectSectionPath } from '../projectSections';
import { ProjectCategoryManager } from '../components/ProjectCategoryManager';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { getErrorMessage } from '@/utils/errorText';
import { ProjectCard, projectCoverSrc } from '../components/ProjectCard';
import { projectsHeadline, runningProjects } from '../utils/runningProjects';
import { PROJECT_STATUS_BADGE, PROJECT_STATUS_LABELS, PROJECT_STATUS_ORDER } from '../projectStatus';
import {
  projectsService,
  type ProjectCoverCandidate,
  type ProjectWithClient,
} from '../services/projectsService';
import { resolveProjectCover } from '../utils/projectCover';
import {
  DEADLINE_TONE_CLASS,
  budgetFigures,
  describeDeadline,
  projectClientLabel,
  projectCoverInput,
} from '../utils/projectPresentation';

type ProjectsView = 'grid' | 'list';
type SortKey = 'updated' | 'deadline' | 'name' | 'budget' | 'created' | 'client' | 'status' | 'moodboards' | 'quotes';
type SortDirection = 'asc' | 'desc';

/** The grid's sort menu. The table sorts by column instead, through the same comparator. */
const GRID_SORTS: ReadonlyArray<{ id: string; label: string; key: SortKey; direction: SortDirection }> = [
  { id: 'updated:desc', label: 'Recently Active', key: 'updated', direction: 'desc' },
  { id: 'deadline:asc', label: 'Deadline, soonest first', key: 'deadline', direction: 'asc' },
  { id: 'name:asc', label: 'Name, A to Z', key: 'name', direction: 'asc' },
  { id: 'budget:desc', label: 'Most Budget Used', key: 'budget', direction: 'desc' },
  { id: 'created:desc', label: 'Newest First', key: 'created', direction: 'desc' },
];

const VIEW_OPTIONS: readonly HubSegment<ProjectsView>[] = [
  { value: 'list', label: <><ListIcon className="h-4 w-4" aria-hidden="true" />List</>, title: 'List' },
  { value: 'grid', label: <><LayoutGrid className="h-4 w-4" aria-hidden="true" />Grid</>, title: 'Grid' },
];

const STATUS_VIEWS = { open: ['planning', 'in_progress', 'on_hold'], completed: ['completed'] } as const;
const STATUS_TABS = [{
  items: [
    { id: 'open', label: 'Open', icon: CircleDot },
    { id: 'completed', label: 'Completed', icon: CheckCircle2 },
    { id: 'all', label: 'All', icon: Layers },
  ],
}];

function statusView(status: unknown): string {
  const v = Array.isArray(status) ? [...status].sort().join() : '';
  if (!v) return 'all';
  if (v === [...STATUS_VIEWS.open].sort().join()) return 'open';
  return v === 'completed' ? 'completed' : 'custom';
}

const VIEW_PREF = 'projects.view';
const SORT_PREF = 'projects.sort';

function readPref(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable — the choice just does not persist */ }
}

/** Compare on one key. Missing values (no deadline, no client) sort LAST whichever way round. */
function hasValue(p: ProjectWithClient, key: SortKey): boolean {
  if (key === 'deadline') return !!p.deadline;
  if (key === 'client') return !!projectClientLabel(p).label;
  if (key === 'budget') return budgetFigures(p).pct !== null;
  return true;
}

function compareProjects(a: ProjectWithClient, b: ProjectWithClient, key: SortKey): number {
  switch (key) {
    case 'name': return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    case 'client': return (projectClientLabel(a).label ?? '').localeCompare(projectClientLabel(b).label ?? '');
    case 'status': return PROJECT_STATUS_ORDER.indexOf(a.status) - PROJECT_STATUS_ORDER.indexOf(b.status);
    case 'budget': return (budgetFigures(a).pct ?? 0) - (budgetFigures(b).pct ?? 0);
    case 'deadline': return (a.deadline ?? '').localeCompare(b.deadline ?? '');
    case 'moodboards': return a.moodboard_count - b.moodboard_count;
    case 'quotes': return a.accepted_quote_count - b.accepted_quote_count;
    case 'created': return a.created_at.localeCompare(b.created_at);
    case 'updated':
    default:
      return a.last_activity_at.localeCompare(b.last_activity_at);
  }
}

function clientHref(p: ProjectWithClient): string | undefined {
  if (p.client_company?.id) return `/crm/companies/${p.client_company.id}`;
  if (p.client_contact?.id) return `/crm/contacts/${p.client_contact.id}`;
  return undefined;
}

function sortProjects(rows: ProjectWithClient[], key: SortKey, direction: SortDirection): ProjectWithClient[] {
  const dir = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = hasValue(a, key);
    const bv = hasValue(b, key);
    if (av !== bv) return av ? -1 : 1;
    return compareProjects(a, b, key) * dir || a.name.localeCompare(b.name);
  });
}

export const ProjectsListPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectWithClient[]>([]);
  const [covers, setCovers] = useState<Map<string, ProjectCoverCandidate>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [fromDrawings, setFromDrawings] = useState(false);
  const [managingCategories, setManagingCategories] = useState(false);
  const [managingFields, setManagingFields] = useState(false);
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeWorkspaceId } = useWorkspace();

  const [view, setView] = useState<ProjectsView>(() => (readPref(VIEW_PREF) === 'grid' ? 'grid' : 'list'));
  const [gridSortId, setGridSortId] = useState<string>(() => {
    const saved = readPref(SORT_PREF);
    return GRID_SORTS.some((s) => s.id === saved) ? (saved as string) : GRID_SORTS[0].id;
  });
  const [tableSort, setTableSort] = useState<HubSort>({ columnId: 'updated', direction: 'desc' });

  // App Launcher deep-link: /projects?new=project opens the New Project modal.
  useEffect(() => {
    if (searchParams.get('new') === 'project') {
      setShowCreate(true);
      const p = new URLSearchParams(searchParams);
      p.delete('new');
      setSearchParams(p, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await projectsService.listProjects();
      // The moodboard rung of the cover ladder, one RPC for every project on the page. Losing it
      // degrades a card to its library scene, so it must never take the list down with it.
      const top = new Map<string, ProjectCoverCandidate>();
      try {
        const m = await projectsService.coverCandidates(data.map((p) => p.id), 1);
        for (const [id, list] of m) if (list[0]) top.set(id, list[0]);
      } catch (err) {
        console.warn('[ProjectsListPage] moodboard covers unavailable:', err);
      }
      setProjects(data);
      setCovers(top);
    } catch (err) {
      console.error('Failed to load projects:', err);
      toast({ title: 'Could not load projects', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const projectCfGroup = useCustomFieldFilters('project', projects).group;
  const filterGroups = useMemo(
    () => [...buildProjectFilters(projects), ...(projectCfGroup ? [projectCfGroup] : [])], [projects, projectCfGroup]);
  // Archived is seeded off so the default view matches the old "Show archived" behaviour.
  const { values: filterValues, setValues: setFilterValues, filtered: visible, previewCount, activeCount } =
    useFilters<ProjectWithClient>(projects, filterGroups, { initial: { archived: false } });
  const scopedClient = useMemo(() => {
    const id = scopedFilterValue(filterValues, 'client');
    if (!id) return undefined;
    const row = projects.find((p) => p.client_company_id === id || p.client_contact_id === id);
    if (!row) return undefined;
    const isCompany = row.client_company_id === id;
    return {
      client_company_id: isCompany ? id : null,
      client_contact_id: isCompany ? null : id,
      name: clientName(row) || 'Unnamed client',
    };
  }, [filterValues, projects]);

  const gridSort = GRID_SORTS.find((s) => s.id === gridSortId) ?? GRID_SORTS[0];
  const sortKey: SortKey = view === 'grid' ? gridSort.key : (tableSort.columnId as SortKey);
  const sortDirection: SortDirection = view === 'grid' ? gridSort.direction : tableSort.direction;
  const sorted = useMemo(() => sortProjects(visible, sortKey, sortDirection), [visible, sortKey, sortDirection]);

  const coverFor = useCallback(
    (p: ProjectWithClient) => resolveProjectCover(projectCoverInput(p), covers.get(p.id) ?? null),
    [covers],
  );

  const columns = useMemo<HubColumn<ProjectWithClient>[]>(() => [
    {
      id: 'name',
      header: 'Project',
      sortable: true,
      cell: (p) => (
        <div className="flex min-w-0 max-w-[26rem] items-center gap-3">
          <HubMaterialImage src={projectCoverSrc(coverFor(p), 'thumbnail')} className="h-10 w-10 shrink-0 rounded-xs" iconClassName="h-4 w-4" />
          <div className="min-w-0">
            <HubCellLink to={`/projects/${p.id}`} className="block truncate">
              <span title={p.name}>{p.name}</span>
            </HubCellLink>
            {(p.category?.label || p.is_mine === false) && (
              <div className="truncate text-sm text-muted-foreground">
                {[p.category?.label, p.is_mine === false ? `Owned by ${p.owner_name ?? 'someone else'}` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
        </div>
      ),
    },
    {
      id: 'client',
      header: 'Client',
      sortable: true,
      hideBelow: 'md',
      cell: (p) => {
        const label = projectClientLabel(p).label;
        if (!label) return <HubCellEmpty />;
        const href = clientHref(p);
        return href ? (
          <HubCellLink to={href} className="block max-w-[16rem] truncate font-normal">
            <span title={label}>{label}</span>
          </HubCellLink>
        ) : (
          <span className="block max-w-[16rem] truncate" title={label}>{label}</span>
        );
      },
    },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      cell: (p) => <Badge variant={PROJECT_STATUS_BADGE[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>,
    },
    {
      id: 'budget',
      header: 'Budget Used',
      sortable: true,
      align: 'right',
      hideBelow: 'lg',
      cell: (p) => {
        const f = budgetFigures(p);
        if (f.budget <= 0) return <HubCellEmpty />;
        return (
          <div className="ml-auto w-36">
            <div className={cn('flex justify-between gap-2 text-xs tabular-nums', f.overBudget && 'font-semibold text-destructive')}>
              <span>{f.actual === null ? '—' : formatMoney(f.actual, p.budget_currency)}</span>
              <span className={f.overBudget ? undefined : 'text-muted-foreground'}>{f.pct === null ? '—' : `${f.pct}%`}</span>
            </div>
            <Progress value={f.pct ?? 0} className={cn('mt-1 h-1', f.overBudget && '[&>div]:bg-destructive')} />
          </div>
        );
      },
    },
    {
      id: 'deadline',
      header: 'Deadline',
      sortable: true,
      hideBelow: 'sm',
      cell: (p) => {
        const d = describeDeadline(p.deadline);
        return d ? <span className={cn('text-sm', DEADLINE_TONE_CLASS[d.tone])}>{d.label}</span> : <HubCellEmpty />;
      },
    },
    { id: 'moodboards', header: 'Boards', sortable: true, align: 'right', hideBelow: 'xl', cell: (p) => p.moodboard_count },
    { id: 'quotes', header: 'Quotes', sortable: true, align: 'right', hideBelow: 'xl', cell: (p) => p.accepted_quote_count },
    {
      id: 'updated',
      header: 'Activity',
      sortable: true,
      hideBelow: 'lg',
      cell: (p) => <span className="text-sm text-muted-foreground">{timeAgo(p.last_activity_at)}</span>,
    },
  ], [coverFor]);

  const archivedHidden = filterValues.archived === false;
  const running = useMemo(() => runningProjects(projects), [projects]);
  const countLabel = loading
    ? 'Loading…'
    : sorted.length === projects.length
      ? `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`
      : `${sorted.length} of ${projects.length} projects`;

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        icon={FolderKanban}
        title={projectsHeadline(running)}
        subtitle={running.length > 0 ? 'Projects' : 'One place per engagement — rooms, moodboards, quotes, tasks and the money behind them'}
        actions={
          <>
            <Button variant="outline" onClick={() => navigate('/projects/my-tasks')}>
              <ListTodo className="h-4 w-4" />
              My Tasks
            </Button>
            {can('projects.use') && <Button variant="outline" onClick={() => { setFromDrawings(true); setShowCreate(true); }}>
              <ScanLine className="h-4 w-4" />
              Start from Drawings
            </Button>}
            {can('projects.use') && <Button onClick={() => { setFromDrawings(false); setShowCreate(true); }}>
              <Plus className="h-4 w-4" />
              New Project
            </Button>}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => navigate('/blueprints')}>
                  <ClipboardList className="mr-2 h-4 w-4" />
                  Blueprints
                </DropdownMenuItem>
                {activeWorkspaceId && (
                  <DropdownMenuItem onSelect={() => setManagingCategories(true)}>
                    <Tags className="mr-2 h-4 w-4" />
                    Categories
                  </DropdownMenuItem>
                )}
                {activeWorkspaceId && can('workspace.manage') && (
                  <DropdownMenuItem onSelect={() => setManagingFields(true)}>
                    <ListPlus className="mr-2 h-4 w-4" />
                    Custom Fields
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <main className="space-y-8 px-4 pb-8 pt-1 sm:px-6">
        <section aria-label="All projects">
          <div className="mb-3.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <HubSectionTabs
              aria-label="Which projects to show"
              className="flex-[1_1_300px]"
              groups={STATUS_TABS}
              activeId={statusView(filterValues.status)}
              onSelect={(v) => {
                const next = { ...filterValues };
                delete next.status;
                if (v === 'open' || v === 'completed') next.status = [...STATUS_VIEWS[v]];
                setFilterValues(next);
              }}
            />
            <HubSegmented
              options={VIEW_OPTIONS}
              value={view}
              onChange={(v) => { setView(v); writePref(VIEW_PREF, v); }}
              aria-label="View projects as"
            />
          </div>
          <div className="mb-3.5 flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <FilterBar
                groups={filterGroups}
                values={filterValues}
                onChange={setFilterValues}
                previewCount={previewCount}
                title="Filter projects"
                searchPlaceholder="Search projects…"
                className="min-w-0 flex-1"
              />
            )}
            {view === 'grid' && projects.length > 1 && (
              <Select value={gridSortId} onValueChange={(v) => { setGridSortId(v); writePref(SORT_PREF, v); }}>
                <SelectTrigger className="w-60" aria-label="Sort projects">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GRID_SORTS.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="dashboard-card overflow-hidden p-0">
                  <Skeleton className="aspect-[16/9] w-full rounded-none" />
                  <div className="space-y-2 p-4">
                    <Skeleton className="h-3 w-1/3" />
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <div className="dashboard-card">{projects.length > 0 && activeCount > 0 ? (
              <HubEmptyState
                variant="filtered"
                icon={FolderKanban}
                title="No projects match your filters"
                description="Widen the search or clear a filter to see the rest."
                action={<Button variant="outline" onClick={() => setFilterValues({})}><FilterX className="h-4 w-4" />Clear Filters</Button>}
              />
            ) : (
              <HubEmptyState
                icon={FolderKanban}
                title="No projects yet"
                description={can('projects.use') ? 'A project is one engagement — its rooms, moodboards, quotes, tasks and budget, kept together and shareable with the client.' : 'A project appears here when someone adds you to it.'}
                action={can('projects.use') && (
                  <Button onClick={() => setShowCreate(true)}>
                    <Plus className="h-4 w-4" />
                    New Project
                  </Button>
                )}
              />
            )}</div>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {sorted.map((p) => (
                <ProjectCard key={p.id} project={p} cover={coverFor(p)} />
              ))}
            </div>
          ) : (
            <HubDataTable
              rows={sorted}
              columns={columns}
              rowId={(p) => p.id}
              onRowClick={(p) => navigate(`/projects/${p.id}`)}
              sort={tableSort}
              onSortChange={setTableSort}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-sm text-muted-foreground">
            <span className="tabular-nums">{countLabel}</span>
            {archivedHidden && projects.some((p) => p.status === 'archived') && (
              <button
                type="button"
                className="hover:text-foreground hover:underline"
                onClick={() => setFilterValues({ ...filterValues, archived: undefined })}
              >
                Archived Projects Are Hidden — Show Them
              </button>
            )}
          </div>
        </section>
      </main>

      {showCreate && (
        <CreateProjectModal
          open={showCreate}
          onClose={() => setShowCreate(false)}
          onSuccess={(id) => navigate(fromDrawings ? projectSectionPath(id, 'takeoff') : `/projects/${id}`)}
          initialCategoryId={scopedFilterValue(filterValues, 'category')}
          initialKind={fromDrawings ? 'construction' : undefined}
          initialClient={scopedClient}
          lockClient={false}
        />
      )}

      <Sheet open={managingFields} onOpenChange={setManagingFields}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>Project Custom Fields</SheetTitle>
            <SheetDescription>Fields every project in this workspace can carry.</SheetDescription>
          </SheetHeader>
          <div className="mt-4"><CustomFieldsManager module="projects" /></div>
        </SheetContent>
      </Sheet>

      {managingCategories && activeWorkspaceId && (
        <ProjectCategoryManager
          workspaceId={activeWorkspaceId}
          onClose={() => setManagingCategories(false)}
          /* A rename or delete changes what every card and the filter facet show, so reload
             rather than patching the rows the manager happened to touch. */
          onChanged={() => { void load(); }}
        />
      )}
    </div>
  );
};
