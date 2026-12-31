import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlarmClock, ArrowRightCircle, FileText, X, ListChecks, Kanban, List, Plus, Trash2, UserPlus } from 'lucide-react';

import { CrmNameTile } from './CrmRecordPage';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import { useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { FilterBar, useFilters, type FilterGroupDef, type FilterValues, type FilterValuesUpdater } from '@/components/core/filters';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { HubCellEmpty, HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { formatDate, fromLocalISODate, todayLocalISO } from '@/utils/datetime';
import { displayValue } from '@/utils/labelCase';
import {
  LEAD_SOURCE_LABEL, LEAD_STATUS_LABEL, type LeadSource, type LeadStatus,
} from '@/modules/crm/leadVocabulary';
import { leadUrl } from '@/modules/crm/routes';
import { crmLeadsService, type Lead } from '@/services/crmLeadsService';
import { LeadFormFields, EMPTY_LEAD_FORM, formToLeadInput, type LeadFormState } from './LeadFormFields';
import { LeadsBoard } from './LeadsBoard';
import { CRM_LEAD_STATUSES, type LeadListSource, type LeadStatusOption, type ListedLead } from './leadListSource';
import { ConvertLeadDialog } from './ConvertLeadDialog';
import { LostReasonDialog } from '@/components/business/crm/LostReasonDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useTeammates } from '@/pages/Inbox/components/AssigneePicker';
import { CrmBulkBar, type BulkSelectAction } from './CrmBulkBar';
import { LEAD_FOLLOW_UP_PRESETS, followUpPresetDate, leadFollowUpState } from './LeadFollowUp';

type LeadsView = 'list' | 'board';
const VIEW_KEY = 'crm.leads.view';
const STATUS_KEY = 'crm.leads.status';
const OWNER_KEY = 'crm.leads.owner';
const FOLLOW_UP_KEY = 'crm.leads.followUp';

function readStored(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { return; }
}
/** A stored teammate is not restored: they may have left, and the list would open empty. */
const remembered = (statuses: readonly LeadStatusOption[]) => [
  ['status', STATUS_KEY, ['open', 'closed', ...statuses.map((s) => s.value)]],
  ['owner', OWNER_KEY, ['mine', 'unassigned']],
  ['followUp', FOLLOW_UP_KEY, ['due', 'upcoming', 'none']],
] as const;
function readStoredFilters(statuses: readonly LeadStatusOption[], stored: (key: string) => string): FilterValues {
  return Object.fromEntries(remembered(statuses).flatMap(([key, storageKey, allowed]) => {
    const v = readStored(stored(storageKey));
    return v && (allowed as readonly string[]).includes(v) ? [[key, v]] : [];
  }));
}
function storeFilters(values: FilterValues, stored: (key: string) => string): void {
  for (const [key, storageKey] of remembered([])) writeStored(stored(storageKey), typeof values[key] === 'string' ? values[key] as string : '');
}
const NO_COUNTS: Map<string, number> = new Map();

/** The one leads list. `source` lists another module's leads in it; without one it is the CRM's own. */
export const LeadsPanel: React.FC<{ workspaceId: string | null; source?: LeadListSource }> = ({ workspaceId, source }) => {
  const statuses = source?.statuses ?? CRM_LEAD_STATUSES;
  const stored = (key: string) => (source ? `${key}.${source.key}` : key);
  const listSource = source?.list;
  const viewParam = source ? 'layout' : 'view';
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlView = searchParams.get(viewParam);
  const view: LeadsView = urlView === 'board' || urlView === 'list'
    ? urlView
    : readStored(stored(VIEW_KEY)) === 'board' ? 'board' : 'list';
  const [leads, setLeads] = useState<ListedLead[]>([]);
  const leadCf = useCustomFieldColumns('lead', leads);
  const [quoteCounts, setQuoteCounts] = useState<Map<string, number>>(new Map());
  const [taskSummary, setTaskSummary] = useState<Map<string, { open: number; nextDue: string | null }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { user } = useAuth();
  const myId = user?.id ?? null;
  const teammates = useTeammates(workspaceId);
  const ownerName = useMemo(() => new Map(teammates.map((t) => [t.user_id, t.label])), [teammates]);
  const [initialFilters] = useState(() => readStoredFilters(statuses, stored));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<LeadFormState>(EMPTY_LEAD_FORM);
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState<Lead | null>(null);
  const [losing, setLosing] = useState<Lead | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) { setLeads([]); setLoading(false); return; }
    setLoading(true);
    try {
      if (listSource) {
        setLeads(await listSource(workspaceId));
        setLoadError(null);
        return;
      }
      const [rows, counts, tasks] = await Promise.all([
        crmLeadsService.list(workspaceId), crmLeadsService.quoteCounts(workspaceId), crmLeadsService.openTaskSummary(workspaceId),
      ]);
      setLeads(rows);
      setQuoteCounts(counts);
      setTaskSummary(tasks);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, listSource]);

  useEffect(() => { void load(); }, [load]);

  const setView = (v: LeadsView) => {
    writeStored(stored(VIEW_KEY), v);
    const next = new URLSearchParams(searchParams);
    next.set(viewParam, v);
    setSearchParams(next, { replace: true });
  };

  const openSet = useMemo(() => new Set<string>(statuses.filter((s) => s.open).map((s) => s.value)), [statuses]);
  const today = todayLocalISO();
  const needsAttention = useCallback((l: ListedLead) => {
    if (!openSet.has(l.status)) return false;
    const fu = leadFollowUpState(l.follow_up_on, true);
    const nextTask = taskSummary.get(l.id)?.nextDue ?? null;
    return fu === 'overdue' || fu === 'today' || (!!nextTask && nextTask <= today);
  }, [taskSummary, today, openSet]);
  const dueCount = useMemo(() => leads.filter(needsAttention).length, [leads, needsAttention]);

  const leadCfGroup = useCustomFieldFilters('lead', leads).group;
  const groups = useMemo<FilterGroupDef[]>(() => [{
    key: 'lead', label: 'Lead', icon: UserPlus,
    fields: [
      { key: 'q', label: 'Search', type: 'text', accessor: (l: ListedLead) => [l.name, l.email, l.phone, l.company_name, l.title, l.request] },
      // The board's columns ARE the statuses, so only the list filters by one.
      ...(view === 'list' ? [{
        key: 'status', label: 'Status', type: 'select' as const,
        accessor: (l: ListedLead) => [l.status, openSet.has(l.status) ? 'open' : 'closed'],
        options: [
          { value: 'open', label: 'Open' },
          { value: 'closed', label: source ? 'Not Open' : 'Closed (Won, Lost or Converted)' },
          ...statuses.map((s) => ({ value: s.value, label: s.label })),
        ],
      }] : []),
      {
        key: 'owner', label: 'Owner', type: 'select',
        accessor: (l: ListedLead) => (l.owner_user_id ? [l.owner_user_id, l.owner_user_id === myId ? 'mine' : null] : ['unassigned']),
        options: [
          { value: 'mine', label: 'Mine' },
          { value: 'unassigned', label: 'Unassigned' },
          ...teammates.filter((t) => t.user_id !== myId).map((t) => ({ value: t.user_id, label: t.label })),
        ],
      },
      ...(source ? [] : [{
        key: 'followUp', label: 'Follow-Up', type: 'select' as const,
        accessor: (l: ListedLead) => [
          needsAttention(l) ? 'due' : null,
          leadFollowUpState(l.follow_up_on, openSet.has(l.status)) === 'upcoming' ? 'upcoming' : null,
          openSet.has(l.status) && !l.follow_up_on ? 'none' : null,
        ],
        options: [
          { value: 'due', label: 'Needs Attention Today', count: dueCount },
          { value: 'upcoming', label: 'Follow-Up Upcoming' },
          { value: 'none', label: 'Open, No Follow-Up' },
        ],
      }]),
    ],
  }, ...(leadCfGroup && !source ? [leadCfGroup] : [])], [view, myId, teammates, needsAttention, dueCount, leadCfGroup, openSet, statuses, source]);
  const { values: filterValues, setValues, filtered: shown, previewCount, activeCount } =
    useFilters<ListedLead>(leads, groups, { initial: initialFilters });
  const setFilterValues = (next: FilterValuesUpdater) => {
    setValues(next);
    setPage(1);
    if (typeof next !== 'function') storeFilters(next, stored);
  };
  const filtered = activeCount > 0;

  const curPage = clampPage(page, shown.length);
  const shownIds = useMemo(() => new Set(shown.map((l) => l.id)), [shown]);
  const selectedIds = useMemo(() => [...selected].filter((id) => shownIds.has(id)), [selected, shownIds]);
  const allSelected = shown.length > 0 && selectedIds.length === shown.length;
  const toggleOne = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const bulkActions: BulkSelectAction[] = [
    { key: 'status', label: 'Set Status', placeholder: 'Status',
      options: (['new', 'contacted', 'quoted'] as const).map((s) => ({ value: s, label: LEAD_STATUS_LABEL[s] })) },
    { key: 'owner', label: 'Assign Owner', placeholder: 'Owner',
      options: [{ value: '__none', label: 'Unassigned' }, ...teammates.map((t) => ({ value: t.user_id, label: t.label }))] },
    { key: 'follow_up', label: 'Set Follow-Up', placeholder: 'When',
      options: [...LEAD_FOLLOW_UP_PRESETS.map((p) => ({ value: String(p.days), label: p.label })), { value: 'clear', label: 'Clear Follow-Up' }] },
  ];

  const runBulk = async <T,>(fn: () => Promise<T>, done: string | ((result: T) => string)) => {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    try {
      const result = await fn();
      toast({ title: typeof done === 'string' ? done : done(result) });
      setSelected(new Set());
      await load();
    } catch (e) {
      toast({ title: 'Could not update the leads', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBulkBusy(false);
    }
  };

  const applyBulk = async (key: string, value: string) => {
    const n = selectedIds.length;
    const noun = `${n} lead${n === 1 ? '' : 's'}`;
    if (key === 'status') {
      await runBulk(() => crmLeadsService.setStatusMany(selectedIds, value as 'new' | 'contacted' | 'quoted'), (moved) => `${moved} lead${moved === 1 ? '' : 's'} moved to ${LEAD_STATUS_LABEL[value as LeadStatus]}`);
    } else if (key === 'owner') {
      await runBulk(() => crmLeadsService.setOwner(selectedIds, value === '__none' ? null : value), `${noun} reassigned`);
    } else if (key === 'follow_up') {
      const on = value === 'clear' ? null : followUpPresetDate(Number(value));
      await runBulk(() => crmLeadsService.setFollowUp(selectedIds, on), on ? `Follow-up set on ${noun}` : `Follow-up cleared on ${noun}`);
    }
  };

  const deleteBulk = async () => {
    const n = selectedIds.length;
    if (!window.confirm(`Delete ${n} lead${n === 1 ? '' : 's'}? This cannot be undone.`)) return;
    await runBulk(() => crmLeadsService.removeMany(selectedIds), `${n} lead${n === 1 ? '' : 's'} deleted`);
  };
  const open = (l: ListedLead) => (source ? source.open(l) : navigate(leadUrl(l.id)));

  const newCustomFields = useCreateFormCustomFields('lead');
  const openNew = () => { setForm(EMPTY_LEAD_FORM); newCustomFields.reset(); setCreating(true); };

  const save = async () => {
    if (!workspaceId || !form.name.trim() || saving) return;
    const missingCf = newCustomFields.missing();
    if (missingCf.length) {
      toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const lead = await crmLeadsService.create(workspaceId, formToLeadInput(form), newCustomFields.value);
      setCreating(false);
      navigate(leadUrl(lead.id));
    } catch (e) {
      toast({ title: 'Could not save lead', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (l: ListedLead) => {
    if (!window.confirm(`Delete the lead "${l.name}"? This cannot be undone.`)) return;
    try {
      await (source ? source.remove(l) : crmLeadsService.remove(l.id));
      await load();
    } catch (e) {
      toast({ title: 'Could not delete lead', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const move = async (lead: ListedLead, to: string, lostReason?: string | null) => {
    if (!source) {
      if (to === 'converted') { setConverting(lead as Lead); return; }
      if (lead.status === 'converted') {
        toast({ title: 'This lead is already a customer', description: 'Continue on its contact or deal.' });
        return;
      }
      if (to === 'lost' && lostReason === undefined) { setLosing(lead as Lead); return; }
    }
    const previous = leads;
    setLeads((rows) => rows.map((r) => (r.id === lead.id ? { ...r, status: to, lost_reason: to === 'lost' ? lostReason ?? null : null } : r)));
    try {
      if (source) await source.setStatus(lead, to);
      else await crmLeadsService.setStatus(lead.id, to as Exclude<LeadStatus, 'converted'>, lostReason);
    } catch (e) {
      setLeads(previous);
      toast({ title: 'Could not move the lead', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const cfColumns = source ? [] : leadCf.columns;
  const canEdit = source?.canEdit ?? true;

  return (
    <div className="space-y-3">
        {source && !loading && !loadError && leads.length > 0 && source.summary(leads)}
        <div className="flex flex-wrap items-center gap-2">
          <FilterBar groups={groups} values={filterValues} onChange={setFilterValues} previewCount={previewCount}
            searchPlaceholder="Search leads" title="Filter leads" />
          {source?.toolbar}
          <div className="ml-auto flex gap-1">
            {view === 'list' && !source && leadCf.picker}
            <Button size="sm" variant={view === 'list' ? 'secondary' : 'ghost'} onClick={() => setView('list')}><List className="h-4 w-4 mr-1" />List</Button>
            <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => setView('board')}><Kanban className="h-4 w-4 mr-1" />Board</Button>
            {source ? source.newAction : <Button size="sm" onClick={openNew} disabled={!workspaceId}><Plus className="h-4 w-4" />New Lead</Button>}
          </div>
        </div>

        {!loading && loadError ? (
          <HubEmptyState
            variant="error"
            title="Could not load the leads"
            description={loadError}
            action={<Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>}
          />
        ) : !loading && shown.length === 0 ? (
          <HubEmptyState
            variant={leads.length > 0 && filtered ? 'filtered' : 'empty'}
            icon={UserPlus}
            title={leads.length > 0 && filtered ? 'No leads match' : 'No leads yet'}
            description={leads.length > 0 && filtered
              ? 'Your search or filters excluded every lead.'
              : source?.emptyText ?? 'Record an enquiry here instead of creating a contact for it.'}
            action={leads.length > 0 && filtered
              ? <Button size="sm" variant="outline" onClick={() => setFilterValues({})}><X />Clear Filters</Button>
              : source ? source.newAction : <Button size="sm" onClick={openNew} disabled={!workspaceId}><Plus className="h-4 w-4 mr-1" />New Lead</Button>}
          />
        ) : view === 'board' ? (
          <LeadsBoard leads={shown} statuses={source?.statuses} readOnly={!canEdit} quoteCounts={source ? NO_COUNTS : quoteCounts} today={today} onOpen={open} onMove={(l, to) => void move(l, to)} />
        ) : (
          <>
          {selectedIds.length > 0 && (
            <CrmBulkBar
              count={selectedIds.length} actions={bulkActions} busy={bulkBusy}
              onApply={applyBulk} onDelete={deleteBulk} onClear={() => setSelected(new Set())}
            />
          )}
          <div className="table-frame">
          <Table>
            <TableHeader>
              <TableRow>
                {!source && <TableHead className="w-10">
                  <Checkbox checked={allSelected} aria-label="Select all leads"
                    onCheckedChange={(v) => setSelected(v ? new Set(shown.map((l) => l.id)) : new Set())} />
                </TableHead>}
                <TableHead>Name</TableHead>
                <TableHead>{source?.interestHeader ?? 'Interest'}</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Owner</TableHead>
                {!source && <>
                  <TableHead className="text-right">Est. Value</TableHead>
                  <TableHead className="text-right">Quotes</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                  <TableHead>Follow-up</TableHead>
                </>}
                <TableHead>Received</TableHead>
                {cfColumns.map((d) => <TableHead key={d.id} className={leadCf.isNumeric(d) ? 'text-right' : undefined}>{d.label}</TableHead>)}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginate(shown, curPage).map((l) => {
                const fu = leadFollowUpState(l.follow_up_on, openSet.has(l.status));
                const quotes = quoteCounts.get(l.id) ?? 0;
                const status = statuses.find((s) => s.value === l.status);
                return (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => open(l)} data-state={selected.has(l.id) ? 'selected' : undefined}>
                    {!source && <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox checked={selected.has(l.id)} onCheckedChange={() => toggleOne(l.id)} aria-label={`Select ${l.name}`} />
                    </TableCell>}
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <CrmNameTile name={l.name} />
                        <div className="min-w-0">
                          <div className="font-medium">{l.name}</div>
                          <div className="text-sm text-muted-foreground">{[l.email, l.phone].filter(Boolean).join(' · ') || '—'}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate" title={l.request ?? undefined}>{source ? source.interest(l) : l.title ?? <HubCellEmpty />}</TableCell>
                    <TableCell>{LEAD_SOURCE_LABEL[l.source as LeadSource] ?? displayValue(l.source)}</TableCell>
                    <TableCell onClick={source && canEdit ? (e) => e.stopPropagation() : undefined}>
                      {source && canEdit ? (
                        <Select value={l.status} onValueChange={(v) => void move(l, v)}>
                          <SelectTrigger className="h-9 w-44" aria-label={`Status of ${l.name}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{statuses.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                        </Select>
                      ) : <Badge variant={status?.variant ?? 'neutral'}>{status?.label ?? displayValue(l.status)}</Badge>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {l.owner_user_id ? (ownerName.get(l.owner_user_id) ?? 'Former Member') : <HubCellEmpty />}
                    </TableCell>
                    {!source && <>
                    <TableCell className="text-right tabular-nums">{formatMoney(l.estimated_value, l.currency, { decimals: 0, maxDecimals: 0 })}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {quotes > 0 ? <span className="inline-flex items-center gap-1"><FileText className="h-3.5 w-3.5" />{quotes}</span> : <HubCellEmpty />}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {taskSummary.get(l.id) ? (
                        <span className={`inline-flex items-center gap-1 ${(taskSummary.get(l.id)!.nextDue ?? '9999') < today ? 'text-[hsl(var(--error))]' : ''}`}
                          title={taskSummary.get(l.id)!.nextDue ? `Next due ${formatDate(fromLocalISODate(taskSummary.get(l.id)!.nextDue!))}` : 'No due date'}>
                          <ListChecks className="h-3.5 w-3.5" />{taskSummary.get(l.id)!.open}
                        </span>
                      ) : <HubCellEmpty />}
                    </TableCell>
                    <TableCell className={fu === 'overdue' ? 'text-[hsl(var(--error))]' : fu === 'today' ? 'text-[hsl(var(--warning))]' : undefined}
                      title={l.follow_up_note ?? undefined}>
                      {l.follow_up_on ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          {fu === 'overdue' || fu === 'today' ? <AlarmClock className="h-3.5 w-3.5" /> : null}
                          {formatDate(fromLocalISODate(l.follow_up_on))}
                        </span>
                      ) : <HubCellEmpty />}
                    </TableCell>
                    </>}
                    <TableCell className="whitespace-nowrap">{formatDate(l.created_at, source ? { withTime: true } : undefined)}</TableCell>
                    {cfColumns.map((d) => <TableCell key={d.id} className={leadCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}>{leadCf.cell(l, d)}</TableCell>)}
                    <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {source?.rowActions(l)}
                      {!source && l.status !== 'converted' && (
                        <Button size="sm" variant="outline" onClick={() => setConverting(l as Lead)}>
                          <ArrowRightCircle className="h-4 w-4 mr-1" />Convert
                        </Button>
                      )}
                      {canEdit && <Button size="icon" variant="ghost" aria-label="Delete lead" onClick={() => void remove(l)}><Trash2 className="h-4 w-4" /></Button>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <TablePagination page={curPage} total={shown.length} onPageChange={setPage} label="leads" />
          </div>
          </>
        )}

      <Dialog open={creating} onOpenChange={(o) => { if (!o) setCreating(false); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New lead</DialogTitle>
            <DialogDescription>A lead stays out of your contacts until you convert it.</DialogDescription>
          </DialogHeader>
          <LeadFormFields form={form} onChange={setForm} />
          {newCustomFields.section}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving || !form.name.trim()}>{saving ? 'Saving…' : 'Create Lead'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConvertLeadDialog lead={converting} onClose={() => { setConverting(null); void load(); }} />
      {losing && (
        <LostReasonDialog
          subject="lead"
          onClose={() => setLosing(null)}
          onConfirm={(reason) => { const l = losing; setLosing(null); void move(l, 'lost', reason); }}
        />
      )}
    </div>
  );
};
