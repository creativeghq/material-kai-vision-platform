import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlarmClock, ArrowRightCircle, FileText, ListChecks, Kanban, List, Plus, Trash2, UserPlus } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import { useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { FilterBar, useFilters } from '@/components/core/filters';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { HubCellEmpty, HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { formatDate, fromLocalISODate, todayLocalISO } from '@/utils/datetime';
import {
  LEAD_SOURCE_LABEL, LEAD_STATUSES, LEAD_STATUS_LABEL, LEAD_STATUS_VARIANT, type LeadStatus,
} from '@/modules/crm/leadVocabulary';
import { leadUrl } from '@/modules/crm/routes';
import { crmLeadsService, type Lead } from '@/services/crmLeadsService';
import { LeadFormFields, EMPTY_LEAD_FORM, formToLeadInput, type LeadFormState } from './LeadFormFields';
import { LeadsBoard } from './LeadsBoard';
import { ConvertLeadDialog } from './ConvertLeadDialog';
import { LostReasonDialog } from '@/components/business/crm/LostReasonDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useTeammates } from '@/pages/Inbox/components/AssigneePicker';
import { CrmBulkBar, type BulkSelectAction } from './CrmBulkBar';
import { LEAD_FOLLOW_UP_PRESETS, followUpPresetDate, leadFollowUpState } from './LeadFollowUp';

type StatusFilter = 'open' | 'closed' | 'all' | LeadStatus;

const OPEN: ReadonlySet<LeadStatus> = new Set(['new', 'contacted', 'quoted']);

type LeadsView = 'list' | 'board';
const VIEW_KEY = 'crm.leads.view';
const STATUS_KEY = 'crm.leads.status';
const OWNER_KEY = 'crm.leads.owner';
const FOLLOW_UP_KEY = 'crm.leads.followUp';

type OwnerFilter = 'all' | 'mine' | 'unassigned';
type FollowUpFilter = 'any' | 'due' | 'upcoming' | 'none';
const OWNER_FILTERS: readonly OwnerFilter[] = ['all', 'mine', 'unassigned'];
const FOLLOW_UP_FILTERS: readonly FollowUpFilter[] = ['any', 'due', 'upcoming', 'none'];
const pick = <T extends string>(allowed: readonly T[], v: string | null, fallback: T): T =>
  (allowed as readonly string[]).includes(v ?? '') ? (v as T) : fallback;

function readStored(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { return; }
}
function isStatusFilter(v: string | null): v is StatusFilter {
  return v === 'open' || v === 'closed' || v === 'all' || (LEAD_STATUSES as readonly string[]).includes(v ?? '');
}

export const LeadsPanel: React.FC<{ workspaceId: string | null }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlView = searchParams.get('view');
  const view: LeadsView = urlView === 'board' || urlView === 'list'
    ? urlView
    : readStored(VIEW_KEY) === 'board' ? 'board' : 'list';
  const [leads, setLeads] = useState<Lead[]>([]);
  const leadCf = useCustomFieldColumns('lead', leads);
  const [quoteCounts, setQuoteCounts] = useState<Map<string, number>>(new Map());
  const [taskSummary, setTaskSummary] = useState<Map<string, { open: number; nextDue: string | null }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilterState] = useState<StatusFilter>(() => {
    const stored = readStored(STATUS_KEY);
    return isStatusFilter(stored) ? stored : 'all';
  });
  const setStatusFilter = (v: StatusFilter) => { setStatusFilterState(v); writeStored(STATUS_KEY, v); };
  const [ownerFilter, setOwnerFilterState] = useState<OwnerFilter>(() => pick(OWNER_FILTERS, readStored(OWNER_KEY), 'all'));
  const setOwnerFilter = (v: OwnerFilter) => { setOwnerFilterState(v); writeStored(OWNER_KEY, v); };
  const [followUpFilter, setFollowUpFilterState] = useState<FollowUpFilter>(() => pick(FOLLOW_UP_FILTERS, readStored(FOLLOW_UP_KEY), 'any'));
  const setFollowUpFilter = (v: FollowUpFilter) => { setFollowUpFilterState(v); writeStored(FOLLOW_UP_KEY, v); };
  const { user } = useAuth();
  const myId = user?.id ?? null;
  const teammates = useTeammates(workspaceId);
  const ownerName = useMemo(() => new Map(teammates.map((t) => [t.user_id, t.label])), [teammates]);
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
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const setView = (v: LeadsView) => {
    writeStored(VIEW_KEY, v);
    const next = new URLSearchParams(searchParams);
    next.set('view', v);
    setSearchParams(next, { replace: true });
  };

  const matching = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((l) => [l.name, l.email, l.phone, l.company_name, l.title, l.request]
      .some((v) => v?.toLowerCase().includes(q)));
  }, [leads, search]);

  const leadCfGroup = useCustomFieldFilters('lead', leads).group;
  const cfGroups = useMemo(() => (leadCfGroup ? [leadCfGroup] : []), [leadCfGroup]);
  const { values: cfValues, setValues: setCfValues, filtered: cfMatching, previewCount: cfPreview, activeCount: cfActive, reset: resetCf } =
    useFilters<Lead>(matching, cfGroups);

  const visible = useMemo(() => cfMatching.filter((l) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'open') return OPEN.has(l.status);
    if (statusFilter === 'closed') return !OPEN.has(l.status);
    return l.status === statusFilter;
  }), [cfMatching, statusFilter]);

  const today = todayLocalISO();
  const needsAttention = useCallback((l: Lead) => {
    if (!OPEN.has(l.status)) return false;
    const fu = leadFollowUpState(l.follow_up_on, true);
    const nextTask = taskSummary.get(l.id)?.nextDue ?? null;
    return fu === 'overdue' || fu === 'today' || (!!nextTask && nextTask <= today);
  }, [taskSummary, today]);
  const scoped = useMemo(() => cfMatching.filter((l) => {
    if (ownerFilter === 'mine' && l.owner_user_id !== myId) return false;
    if (ownerFilter === 'unassigned' && l.owner_user_id) return false;
    const fu = leadFollowUpState(l.follow_up_on, OPEN.has(l.status));
    if (followUpFilter === 'due') return needsAttention(l);
    if (followUpFilter === 'upcoming') return fu === 'upcoming';
    if (followUpFilter === 'none') return OPEN.has(l.status) && !l.follow_up_on;
    return true;
  }), [cfMatching, ownerFilter, followUpFilter, myId, needsAttention]);
  const scopedVisible = useMemo(() => {
    const ids = new Set(visible.map((l) => l.id));
    return scoped.filter((l) => ids.has(l.id));
  }, [scoped, visible]);

  const shown = view === 'board' ? scoped : scopedVisible;
  const filtered = search.trim() !== '' || cfActive > 0 || ownerFilter !== 'all' || followUpFilter !== 'any'
    || (view === 'list' && statusFilter !== 'all');
  const dueCount = useMemo(() => leads.filter((l) => needsAttention(l) && (ownerFilter !== 'mine' || l.owner_user_id === myId)).length,
    [leads, ownerFilter, myId, needsAttention]);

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
    { key: 'status', label: 'Set status', placeholder: 'Status',
      options: (['new', 'contacted', 'quoted'] as const).map((s) => ({ value: s, label: LEAD_STATUS_LABEL[s] })) },
    { key: 'owner', label: 'Assign owner', placeholder: 'Owner',
      options: [{ value: '__none', label: 'Unassigned' }, ...teammates.map((t) => ({ value: t.user_id, label: t.label }))] },
    { key: 'follow_up', label: 'Set follow-up', placeholder: 'When',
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
  const open = (l: Lead) => navigate(leadUrl(l.id));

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

  const remove = async (l: Lead) => {
    if (!window.confirm(`Delete the lead "${l.name}"? This cannot be undone.`)) return;
    try {
      await crmLeadsService.remove(l.id);
      await load();
    } catch (e) {
      toast({ title: 'Could not delete lead', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const move = async (lead: Lead, to: LeadStatus, lostReason?: string | null) => {
    if (to === 'converted') { setConverting(lead); return; }
    if (lead.status === 'converted') return;
    if (to === 'lost' && lostReason === undefined) { setLosing(lead); return; }
    const previous = leads;
    setLeads((rows) => rows.map((r) => (r.id === lead.id ? { ...r, status: to, lost_reason: to === 'lost' ? lostReason ?? null : null } : r)));
    try {
      await crmLeadsService.setStatus(lead.id, to, lostReason);
    } catch (e) {
      setLeads(previous);
      toast({ title: 'Could not move the lead', description: (e as Error).message, variant: 'destructive' });
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Leads</CardTitle>
          <CardDescription>Enquiries that are not contacts yet. Convert one when it proceeds.</CardDescription>
        </div>
        <Button size="sm" onClick={openNew} disabled={!workspaceId}><Plus className="h-4 w-4 mr-1" />New lead</Button>
      </CardHeader>
      <CardContent className="space-y-3 pb-0">
        <div className="flex flex-wrap items-center gap-2 -mx-[var(--panel-pad)] border-y border-hairline bg-surface-sunken px-[var(--panel-pad)] py-2.5">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search leads…" className="max-w-xs" />
          {view === 'list' && (
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="closed">Closed (Won, Lost or Converted)</SelectItem>
                {LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{LEAD_STATUS_LABEL[s]}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select value={ownerFilter} onValueChange={(v) => setOwnerFilter(v as OwnerFilter)}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Owners</SelectItem>
              <SelectItem value="mine">Mine</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
            </SelectContent>
          </Select>
          <Select value={followUpFilter} onValueChange={(v) => setFollowUpFilter(v as FollowUpFilter)}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any Follow-Up</SelectItem>
              <SelectItem value="due">Needs Attention Today{dueCount ? ` (${dueCount})` : ''}</SelectItem>
              <SelectItem value="upcoming">Follow-Up Upcoming</SelectItem>
              <SelectItem value="none">Open, No Follow-Up</SelectItem>
            </SelectContent>
          </Select>
          {leadCfGroup && (
            <FilterBar groups={cfGroups} values={cfValues} onChange={setCfValues} previewCount={cfPreview}
              searchKey={null} title="Filter leads" />
          )}
          <div className="ml-auto flex gap-1">
            {view === 'list' && leadCf.picker}
            <Button size="sm" variant={view === 'list' ? 'secondary' : 'ghost'} onClick={() => setView('list')}><List className="h-4 w-4 mr-1" />List</Button>
            <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => setView('board')}><Kanban className="h-4 w-4 mr-1" />Board</Button>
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
              : 'Record an enquiry here instead of creating a contact for it.'}
            action={leads.length > 0 && filtered
              ? <Button size="sm" variant="outline" onClick={() => { setSearch(''); setStatusFilter('all'); setOwnerFilter('all'); setFollowUpFilter('any'); resetCf(); }}>Clear filters</Button>
              : <Button size="sm" onClick={openNew} disabled={!workspaceId}><Plus className="h-4 w-4 mr-1" />New lead</Button>}
          />
        ) : view === 'board' ? (
          <LeadsBoard leads={shown} quoteCounts={quoteCounts} today={today} onOpen={open} onMove={(l, to) => void move(l, to)} />
        ) : (
          <>
          {selectedIds.length > 0 && (
            <CrmBulkBar
              count={selectedIds.length} actions={bulkActions} busy={bulkBusy}
              onApply={applyBulk} onDelete={deleteBulk} onClear={() => setSelected(new Set())}
            />
          )}
          <div className="!mt-0 -mx-[var(--panel-pad)] overflow-hidden rounded-b-[var(--radius-panel)]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox checked={allSelected} aria-label="Select all leads"
                    onCheckedChange={(v) => setSelected(v ? new Set(shown.map((l) => l.id)) : new Set())} />
                </TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Interest</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Est. Value</TableHead>
                <TableHead className="text-right">Quotes</TableHead>
                <TableHead className="text-right">Tasks</TableHead>
                <TableHead>Follow-up</TableHead>
                <TableHead>Received</TableHead>
                {leadCf.columns.map((d) => <TableHead key={d.id} className={leadCf.isNumeric(d) ? 'text-right' : undefined}>{d.label}</TableHead>)}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginate(shown, curPage).map((l) => {
                const fu = leadFollowUpState(l.follow_up_on, OPEN.has(l.status));
                const quotes = quoteCounts.get(l.id) ?? 0;
                return (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => open(l)} data-state={selected.has(l.id) ? 'selected' : undefined}>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox checked={selected.has(l.id)} onCheckedChange={() => toggleOne(l.id)} aria-label={`Select ${l.name}`} />
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{l.name}</div>
                      <div className="text-xs text-muted-foreground">{[l.email, l.phone].filter(Boolean).join(' · ') || '—'}</div>
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate" title={l.request ?? undefined}>{l.title ?? <HubCellEmpty />}</TableCell>
                    <TableCell>{LEAD_SOURCE_LABEL[l.source]}</TableCell>
                    <TableCell><Badge variant={LEAD_STATUS_VARIANT[l.status]}>{LEAD_STATUS_LABEL[l.status]}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap">
                      {l.owner_user_id ? (ownerName.get(l.owner_user_id) ?? 'Former Member') : <HubCellEmpty />}
                    </TableCell>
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
                    <TableCell>{formatDate(l.created_at)}</TableCell>
                    {leadCf.columns.map((d) => <TableCell key={d.id} className={leadCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}>{leadCf.cell(l, d)}</TableCell>)}
                    <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {l.status !== 'converted' && (
                        <Button size="sm" variant="outline" onClick={() => setConverting(l)}>
                          <ArrowRightCircle className="h-4 w-4 mr-1" />Convert
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" aria-label="Delete lead" onClick={() => void remove(l)}><Trash2 className="h-4 w-4" /></Button>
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
      </CardContent>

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
            <Button onClick={() => void save()} disabled={saving || !form.name.trim()}>{saving ? 'Saving…' : 'Create lead'}</Button>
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
    </Card>
  );
};
