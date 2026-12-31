/** Expenses booked against this project (#285). */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Link2, Link2Off, Receipt, RefreshCw, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { Input } from '@/components/core/ui/input';
import { foldForSearch } from '@/components/core/filters/types';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { formatMoney, parseDecimal } from '@/utils/decimal';
import { humanizeLabel } from '@/utils/humanize';
import {
  tripExpenseService, TRIP_EXPENSE_CATEGORIES, type TripExpenseItem,
} from '@/modules/finance/services/tripExpenseService';
import { formatDate, todayLocalISO } from '@/utils/datetime';

const money = (n: number | null | undefined, c: string | null | undefined) => formatMoney(n, c ?? 'EUR');

const approvalTone = (s: string) =>
  s === 'approved' ? 'text-foreground' : s === 'rejected' ? 'text-destructive' : 'text-primary';

export const ProjectExpensesCard: React.FC<{
  projectId: string;
  projectName: string;
  workspaceId: string;
  onChanged?: () => void;
}> = ({ projectId, projectName, workspaceId, onChanged }) => {
  const { toast } = useToast();
  const [items, setItems] = useState<TripExpenseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);

  const load = useCallback(async () => {
    try { setLoading(true); setItems(await tripExpenseService.listByProject(projectId)); setFailed(false); }
    catch (err: any) {
      setFailed(true);
      toast({ title: 'Failed to load expenses', description: err?.message, variant: 'destructive' });
    }
    finally { setLoading(false); }
  }, [projectId, toast]);
  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => {
    const sum = (status: string) => {
      const by = new Map<string, number>();
      for (const i of items) {
        if (i.commitment === 'planned' ? status !== 'planned' : i.approval_status !== status) continue;
        const c = i.currency || 'EUR';
        by.set(c, (by.get(c) ?? 0) + Number(i.amount));
      }
      return [...by].map(([c, v]) => money(v, c)).join(' + ');
    };
    return { approved: sum('approved'), pending: sum('pending'), planned: sum('planned') };
  }, [items]);

  const refresh = async () => { await load(); onChanged?.(); };

  const unlink = async (item: TripExpenseItem) => {
    if (!confirm('Remove this expense from the project? The claim itself is kept.')) return;
    try { await tripExpenseService.assignToProject(item.id, null); await refresh(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  return (
    <Card>
      <CardHeader className="border-b border-hairline py-3 flex-row items-center justify-between space-y-0 gap-3 flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" /> Expenses
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {failed ? 'Expenses could not be loaded — totals unknown' : (
              <>
                {totals.approved ? `${totals.approved} approved` : 'Nothing approved yet'}
                {totals.pending && <> · {totals.pending} awaiting approval</>}
                {totals.planned && <> · {totals.planned} planned, not spent</>}
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setLinking(true)}>
            <Link2 className="h-3.5 w-3.5 mr-1" /> Link existing
          </Button>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Add expense
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        ) : failed ? (
          <div className="space-y-2 p-5 text-sm text-primary">
            <p>The expenses on this project could not be loaded. They are unknown, not none.</p>
            <Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <HubEmptyState
            icon={Receipt}
            title="No expenses on this project"
            description="Add a claim here, or link card spend that has already been imported."
            action={<Button size="sm" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5 mr-1" /> Add expense</Button>}
          />
        ) : (
          <div className="divide-y divide-hairline">
            {items.map((i) => (
              <div key={i.id} className="flex items-center gap-3 p-4">
                <div className="w-20 shrink-0 text-xs text-muted-foreground">{formatDate(i.expense_date)}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{i.description || humanizeLabel(i.category || 'expense')}</p>
                  <p className="text-xs text-muted-foreground">
                    {i.vendor ? `${i.vendor} · ` : ''}{humanizeLabel(i.category || '')}
                    {i.billable && <> · rebillable</>}
                  </p>
                </div>
                <span className={`shrink-0 text-xs ${approvalTone(i.approval_status)}`}>
                  {i.commitment === 'planned' ? 'Planned · ' : ''}{humanizeLabel(i.approval_status)}
                </span>
                <span className="w-24 shrink-0 text-right tabular-nums">{money(Number(i.amount), i.currency)}</span>
                <button
                  type="button" title="Remove from project"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => unlink(i)}
                >
                  <Link2Off className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {adding && (
        <AddProjectExpenseDialog
          projectId={projectId} projectName={projectName} workspaceId={workspaceId}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); void refresh(); }}
        />
      )}
      {linking && (
        <LinkExpenseDialog
          projectId={projectId} workspaceId={workspaceId}
          onClose={() => setLinking(false)}
          onLinked={() => { setLinking(false); void refresh(); }}
        />
      )}
    </Card>
  );
};


const AddProjectExpenseDialog: React.FC<{
  projectId: string; projectName: string; workspaceId: string;
  onClose: () => void; onSaved: () => void;
}> = ({ projectId, projectName, workspaceId, onClose, onSaved }) => {
  const { toast } = useToast();
  const [date, setDate] = useState(() => todayLocalISO());
  const [category, setCategory] = useState<string>('transport');
  const [description, setDescription] = useState('');
  const [vendor, setVendor] = useState('');
  const [amount, setAmount] = useState('');
  const [billable, setBillable] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const amt = parseDecimal(amount);
    if (!amt || amt <= 0) { toast({ title: 'Enter a valid amount', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      // Every claim needs a card to sit on; one per project is reused rather than created per
      // expense, so the reviewer sees a single card instead of a queue of one-line cards.
      const reportId = await tripExpenseService.ensureProjectCard(workspaceId, projectId, projectName);
      await tripExpenseService.addItem({
        report_id: reportId,
        expense_date: date,
        category,
        description: description.trim() || null,
        vendor: vendor.trim() || null,
        amount: amt,
        billable,
        project_id: projectId,
      });
      onSaved();
    } catch (err: any) {
      toast({ title: 'Could not add expense', description: err?.message, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add an expense to this project</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <FormGrid>
            <FormField label="Date" htmlFor="pe-date">
              <Input id="pe-date" type="date" className="h-9" value={date} onChange={(e) => setDate(e.target.value)} />
            </FormField>
            <FormField label="Amount (incl. VAT)" htmlFor="pe-amount">
              <Input id="pe-amount" inputMode="decimal" className="h-9" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </FormField>
          </FormGrid>
          <FormField label="Category" htmlFor="pe-category">
            <select id="pe-category" className="h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm"
              value={category} onChange={(e) => setCategory(e.target.value)}>
              {TRIP_EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{humanizeLabel(c)}</option>)}
            </select>
          </FormField>
          <FormField label="Description" htmlFor="pe-description">
            <Input id="pe-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Taxi to site" />
          </FormField>
          <FormField label="Vendor" htmlFor="pe-vendor" optional>
            <Input id="pe-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="e.g. Athens Taxi" />
          </FormField>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={billable} onCheckedChange={(v) => setBillable(!!v)} />
            Rebillable to the client
          </label>
          <p className="text-xs text-muted-foreground">
            Counts towards this project&apos;s cost once approved in Expenses — whether or not it is
            rebillable.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Add expense'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const LinkExpenseDialog: React.FC<{
  projectId: string; workspaceId: string; onClose: () => void; onLinked: () => void;
}> = ({ projectId, workspaceId, onClose, onLinked }) => {
  const { toast } = useToast();
  const [candidates, setCandidates] = useState<TripExpenseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const words = foldForSearch(search).split(/\s+/).filter(Boolean);
  const shown = candidates.filter((c) => {
    const text = foldForSearch(`${c.description ?? ''} ${c.vendor ?? ''} ${humanizeLabel(c.category || 'expense')} ${c.amount} ${c.expense_date}`);
    return words.every((w) => text.includes(w));
  });

  useEffect(() => {
    (async () => {
      try { setCandidates(await tripExpenseService.listUnassigned(workspaceId)); }
      catch (err: any) { toast({ title: 'Failed to load expenses', description: err?.message, variant: 'destructive' }); }
      finally { setLoading(false); }
    })();
  }, [workspaceId, toast]);

  const link = async (item: TripExpenseItem) => {
    setBusy(item.id);
    try { await tripExpenseService.assignToProject(item.id, projectId); onLinked(); }
    catch (err: any) {
      toast({ title: 'Could not link', description: err?.message, variant: 'destructive' });
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Link an existing expense</DialogTitle></DialogHeader>
        {loading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        ) : candidates.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            <NoneYet>No unassigned expenses. Imported card spend appears here once it lands.</NoneYet>
          </p>
        ) : (
          <>
          <Input type="search" aria-label="Search expenses" placeholder="Search description, vendor or amount" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="max-h-80 overflow-auto rounded-md border border-hairline divide-y divide-hairline">
            {shown.length === 0 && (
              <HubEmptyState variant="filtered" className="py-6" title="No expenses match your search"
                action={<Button size="sm" variant="outline" onClick={() => setSearch('')}><X className="h-4 w-4" />Clear search</Button>} />
            )}
            {shown.map((c) => (
              <div key={c.id} className="flex items-center gap-2 p-3">
                <div className="w-20 shrink-0 text-xs text-muted-foreground">{formatDate(c.expense_date)}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{c.description || humanizeLabel(c.category || 'expense')}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.vendor ? `${c.vendor} · ` : ''}{c.commitment === 'planned' ? 'Planned · ' : ''}{humanizeLabel(c.approval_status)}
                  </p>
                </div>
                <span className="shrink-0 tabular-nums text-sm">{money(Number(c.amount), c.currency)}</span>
                <Button size="sm" onClick={() => link(c)} disabled={busy === c.id}>
                  {busy === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Link'}
                </Button>
              </div>
            ))}
          </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ProjectExpensesCard;
