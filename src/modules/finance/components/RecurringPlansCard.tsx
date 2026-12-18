import React, { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Pause, Play, Plus, Repeat, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import {
  HubEmptyState, HubToolbar, HubFilterSelect, HubResetFilters, HubSortButton, HubCellEmpty, useHubTable,
  HUB_FILTER_ALL, type HubTableField, type HubSort,
} from '@/components/core/hub';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { formatMoney, parseDecimal } from '@/utils/decimal';
import { humanizeLabel } from '@/utils/humanize';
import { PnlExclusionToggle } from '@/modules/finance/components/PnlExclusionToggle';
import {
  financeService,
  type PlannedPaymentCategory, type RecurringCadence, type RecurringExpense,
} from '@/modules/finance/services/financeService';
import { financeCategoriesService } from '@/modules/finance/services/financeCategoriesService';

const CADENCES: RecurringCadence[] = ['weekly', 'monthly', 'quarterly', 'yearly'];
const PLAN_CATEGORIES: PlannedPaymentCategory[] = [
  'rent', 'utility', 'tax', 'salary', 'loan', 'supplier_bill', 'expense', 'other',
];

const cadenceLabel = (c: RecurringCadence, every: number) =>
  every > 1 ? `Every ${every} ${c.replace('ly', '')}s` : humanizeLabel(c);

const planTotal = (r: RecurringExpense) => Number(r.subtotal_net) + Number(r.vat_amount);

const FIELDS: HubTableField<RecurringExpense>[] = [
  { id: 'what', sortValue: (r) => r.description, searchText: (r) => r.description },
  {
    id: 'bucket', sortValue: (r) => r.plan_category, filterValue: (r) => r.plan_category,
    filterLabel: 'Bucket', filterOptionLabel: humanizeLabel,
  },
  {
    id: 'cadence', sortValue: (r) => r.cadence, filterValue: (r) => r.cadence,
    filterLabel: 'How often', filterOptionLabel: humanizeLabel,
  },
  { id: 'amount', sortValue: planTotal },
  { id: 'next', sortValue: (r) => (r.is_active ? r.next_run_at : null) },
  {
    id: 'state', filterValue: (r) => (r.is_active ? 'active' : 'paused'), filterLabel: 'State',
    filterOptionLabel: humanizeLabel,
  },
];

const SortHead: React.FC<{
  id: string; label: string; sort?: HubSort; onSort: (id: string) => void; className?: string; align?: 'right';
}> = ({ id, label, sort, onSort, className, align }) => (
  <TableHead
    className={[className, align === 'right' ? 'text-right' : ''].filter(Boolean).join(' ') || undefined}
    aria-sort={sort?.columnId === id ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
  >
    <HubSortButton active={sort?.columnId === id ? sort.direction : undefined} align={align} onClick={() => onSort(id)}>
      {label}
    </HubSortButton>
  </TableHead>
);

/**
 * Money that leaves on a schedule and was being typed in every month.
 *
 * The SAME templates the Expenses tab creates; the difference is what a due run produces. Here it
 * is a planned payment — a reminder that books nothing until someone settles it. Expenses asks for
 * a supplier bill instead, a real cost with no human in it, so that choice is made only there.
 */
export const RecurringPlansCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const uid = useId();
  const { toast } = useToast();
  const { canOperateFinance } = usePermissions();
  const [rows, setRows] = useState<RecurringExpense[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [category, setCategory] = useState<PlannedPaymentCategory>('rent');
  const [cadence, setCadence] = useState<RecurringCadence>('monthly');
  const [every, setEvery] = useState('1');
  const [startOn, setStartOn] = useState(todayLocalISO);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setRows(await financeService.listRecurringExpenses(workspaceId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // Deliberately NOT cleared: an empty list under an error strip reads as "you have none",
      // and the way out of that is a create button that makes a duplicate of what is already there.
      setRows((prev) => prev ?? []);
    }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  // Only the plan-producing templates. The bill ones belong to Expenses, where they are created.
  const plans = useMemo(() => (rows ?? []).filter((r) => r.creates === 'plan'), [rows]);
  const t = useHubTable(plans, FIELDS);

  const create = async () => {
    const parsed = parseDecimal(amount);
    if (parsed == null || parsed <= 0) {
      toast({ title: 'Amount must be positive', variant: 'destructive' }); return;
    }
    if (!title.trim()) {
      toast({ title: 'Give it a name', description: 'e.g. "Office rent".', variant: 'destructive' }); return;
    }
    setSaving(true);
    try {
      // A finance category is required by the table; a plan does not use it, so the workspace's
      // own default expense category stands in rather than asking for an answer nobody needs.
      const cats = await financeCategoriesService.list(workspaceId).catch(() => []);
      const fallback = cats.find((c) => !c.is_system && (c.kind === 'expense' || c.kind === 'both'))
        ?? cats.find((c) => c.kind === 'expense' || c.kind === 'both')
        ?? cats[0];
      if (!fallback) {
        throw new Error('Add an expense category first, in Finance → Settings.');
      }
      await financeService.createRecurringExpense({
        workspaceId,
        creates: 'plan',
        planCategory: category,
        categoryId: fallback.id,
        description: title.trim(),
        currency,
        subtotalNet: parsed,
        vatAmount: 0,
        cadence,
        intervalCount: Math.max(1, Math.round(Number(every)) || 1),
        dueDays: 0,
        nextRunAt: startOn,
      });
      toast({ title: 'Recurring plan added', description: `The next one appears on ${formatDate(startOn)}.` });
      setOpen(false);
      setTitle(''); setAmount('');
      await load();
    } catch (e) {
      toast({ title: 'Could not add it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (r: RecurringExpense) => {
    setBusy(r.id);
    try {
      await financeService.setRecurringExpenseActive(r.id, !r.is_active);
      await load();
    } catch (e) {
      toast({ title: 'Failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const remove = async (r: RecurringExpense) => {
    if (!window.confirm(
      `Remove "${r.description ?? 'this recurring plan'}"? It stops creating planned payments. `
      + 'The ones it already created are kept.',
    )) return;
    setBusy(r.id);
    try {
      await financeService.deleteRecurringExpense(r.id);
      toast({ title: 'Removed', description: 'Plans it already created are untouched.' });
      await load();
    } catch (e) {
      toast({ title: 'Failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  if (rows === null) return null;

  return (
    <>
      <Card>
        <CardHeader className="border-b border-hairline px-5 py-3 flex-row items-start justify-between gap-3 space-y-0">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Repeat className="h-4 w-4 text-muted-foreground" /> Recurring
            </CardTitle>
            <p className="pt-1 text-[11px] text-muted-foreground">
              Money that leaves on a schedule. Each one appears as a planned payment when it falls
              due — nothing is booked and no money moves until you settle it.
            </p>
          </div>
          {canOperateFinance && (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add recurring
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {error && (
            <div className="flex items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
              <span>Could not read them — <span className="opacity-80">{error}</span>.</span>
              <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
            </div>
          )}
          {error ? null : plans.length === 0 ? (
            <HubEmptyState
              icon={Repeat}
              title="Nothing recurring yet"
              description="Rent, utilities, an accountant's retainer — anything that leaves on a schedule. Add it once and it shows up in Planning each period instead of being typed again."
              action={canOperateFinance
                ? <Button size="sm" onClick={() => setOpen(true)}><Plus className="mr-1 h-3.5 w-3.5" /> Add recurring</Button>
                : undefined}
            />
          ) : (
            <>
              {plans.length > 8 && (
                <HubToolbar
                  search={t.search}
                  onSearchChange={t.setSearch}
                  searchPlaceholder="Search recurring"
                  filters={<>
                    <HubFilterSelect label="Bucket" value={t.filters.bucket ?? HUB_FILTER_ALL} options={t.filterOptions.bucket} onChange={(v) => t.setFilter('bucket', v)} />
                    <HubFilterSelect label="How often" value={t.filters.cadence ?? HUB_FILTER_ALL} options={t.filterOptions.cadence} onChange={(v) => t.setFilter('cadence', v)} />
                    <HubFilterSelect label="State" value={t.filters.state ?? HUB_FILTER_ALL} options={t.filterOptions.state} onChange={(v) => t.setFilter('state', v)} />
                    <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
                  </>}
                />
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead id="what" label="What" sort={t.sort} onSort={t.toggleSort} />
                    <SortHead id="cadence" label="How often" sort={t.sort} onSort={t.toggleSort} className="hidden sm:table-cell" />
                    <SortHead id="amount" label="Amount" sort={t.sort} onSort={t.toggleSort} align="right" />
                    <SortHead id="next" label="Next" sort={t.sort} onSort={t.toggleSort} className="hidden md:table-cell" />
                    <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {t.rows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={5}>
                        <HubEmptyState
                          variant="filtered"
                          title="Nothing matches these filters"
                          action={<HubResetFilters count={t.activeFilterCount} onReset={t.reset} />}
                        />
                      </TableCell>
                    </TableRow>
                  )}
                  {t.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="max-w-[20rem] break-words font-medium">{r.description ?? <HubCellEmpty />}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {humanizeLabel(r.plan_category)}
                          {!r.is_active && ' · paused'}
                        </div>
                        {r.creates === 'bill' && canOperateFinance && (
                          <div className="mt-1"><PnlExclusionToggle kind="recurring_expense" id={r.id} compact checked={(r as any).exclude_from_pnl === true} /></div>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-xs sm:table-cell">{cadenceLabel(r.cadence, r.interval_count)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                        {formatMoney(planTotal(r), r.currency)}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">
                        {r.is_active ? formatDate(r.next_run_at) : <HubCellEmpty />}
                      </TableCell>
                      <TableCell className="text-right">
                        {canOperateFinance && (
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm" variant="ghost" className="h-7 w-7 p-0"
                              disabled={busy === r.id}
                              title={r.is_active ? 'Pause — it stops creating plans' : 'Resume'}
                              onClick={() => void toggle(r)}
                            >
                              {busy === r.id
                                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                : r.is_active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                            </Button>
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                              disabled={busy === r.id}
                              title="Remove — plans it already created are kept"
                              onClick={() => void remove(r)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add a recurring plan</DialogTitle>
            <DialogDescription>
              It creates a planned payment each period. Nothing is booked and no money moves until
              you settle it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-title">What is it</Label>
              <Input id="rec-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Office rent" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="rec-amount">Amount</Label>
                <Input id="rec-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-currency`}>Currency</Label>
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger id={`${uid}-currency`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['EUR', 'USD', 'GBP'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-category`}>Bucket</Label>
                <Select value={category} onValueChange={(v) => setCategory(v as PlannedPaymentCategory)}>
                  <SelectTrigger id={`${uid}-category`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PLAN_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{humanizeLabel(c)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-start">First One On</Label>
                <Input id="rec-start" type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-cadence`}>How often</Label>
                <Select value={cadence} onValueChange={(v) => setCadence(v as RecurringCadence)}>
                  <SelectTrigger id={`${uid}-cadence`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CADENCES.map((c) => <SelectItem key={c} value={c}>{humanizeLabel(c)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rec-every">Every</Label>
                <Input id="rec-every" inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value)} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void create()} disabled={saving}>
              {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
