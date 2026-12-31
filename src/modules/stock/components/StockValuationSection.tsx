/**
 * What the stock is worth, and what it cost to sell (#421).
 *
 * Both figures say plainly which part of the warehouse they cover. An inventory value that
 * silently omits the shelves it could not price is worse than no figure, because it looks like one
 * — and an issue with no cost makes that sale's margin UNKNOWN, never zero.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Coins, Loader2, RotateCw, Save } from 'lucide-react';
import { HubDataTable, HubLead, HubSection, HubCellEmpty, HubEmptyState, type HubFigure } from '@/components/core/hub';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { formatMoney } from '@/modules/finance/services/financeService';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { figure } from '../figure';
import { useToast } from '@/hooks/use-toast';
import { formatDate, todayLocalISO, localISODateOffset } from '@/utils/datetime';
import {
  stockValuationService, valuationIsPartial, METHOD_LABEL,
  type InventoryValue, type CogsResult, type ValuationMethod,
} from '@/modules/stock/services/stockValuationService';
import { getErrorMessage } from '@/utils/errorText';

const METHODS: ValuationMethod[] = ['weighted_average', 'fifo', 'standard'];

export const StockValuationSection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [value, setValue] = useState<InventoryValue | null>(null);
  const [cogs, setCogs] = useState<CogsResult | null>(null);
  const [history, setHistory] = useState<{ effective_from: string; method: ValuationMethod; note: string | null }[]>([]);
  const [from, setFrom] = useState(() => localISODateOffset(-30));
  const [to, setTo] = useState(() => todayLocalISO());
  const [nextMethod, setNextMethod] = useState<ValuationMethod>('weighted_average');
  const [effectiveFrom, setEffectiveFrom] = useState(() => todayLocalISO());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [v, c, h] = await Promise.all([
        stockValuationService.inventoryValue(workspaceId),
        stockValuationService.cogs(workspaceId, `${from}T00:00:00Z`, `${to}T23:59:59Z`),
        stockValuationService.methodHistory(workspaceId).catch(() => []),
      ]);
      setValue(v); setCogs(c); setHistory(h); setFailed(false);
      if (h[0]?.method) setNextMethod(h[0].method);
    } catch {
      setValue(null); setCogs(null); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId, from, to]);

  useEffect(() => { void load(); }, [load]);

  const saveMethod = async () => {
    if (!confirm(
      `Switch costing to ${METHOD_LABEL[nextMethod]} from ${effectiveFrom}?

`
      + 'Every issue on or after that date is re-valued at the new method, including sales already invoiced, '
      + 'so cost of sales and margins for that period change.',
    )) return;
    setSaving(true);
    try {
      await stockValuationService.setMethod(workspaceId, nextMethod, effectiveFrom);
      setMethodOpen(false);
      await load();
      toast({ title: 'Costing method recorded' });
    } catch (err: unknown) {
      toast({
        title: 'Could not record the method',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally { setSaving(false); }
  };

  const known = !loading && !failed;
  const valueKnown = known && value && value.status !== 'no_stock';
  const cogsKnown = known && cogs && cogs.status !== 'no_movements';
  const recordButton = <Button size="sm" onClick={() => setMethodOpen(true)}><CalendarClock className="h-4 w-4" />Change Costing Method</Button>;

  const figures: HubFigure[] = [
    {
      label: 'Cost Of Goods Sold',
      value: cogsKnown ? formatMoney(cogs.cogs) : '—',
      tone: cogsKnown && valuationIsPartial(cogs) ? 'attention' : 'default',
      note: cogsKnown || (known && cogs) ? <CostNote reason={cogs.reason} method={cogs.method} valuedWith={cogs.valued_with} /> : undefined,
    },
    {
      label: 'Items With A Cost', value: figure(value?.valued_items, known),
      note: 'Items on hand that carry a purchase cost',
    },
    {
      label: 'Items Without A Cost', value: figure(value?.unvalued_items, known),
      tone: known && (value?.unvalued_items ?? 0) > 0 ? 'attention' : 'default',
      note: 'Left out of the value until a cost is known',
    },
  ];

  if (failed && !loading) {
    return (
      <HubEmptyState
        variant="error" title="The valuation could not be worked out"
        description="Something went wrong just now. That is not a statement that the stock is worth nothing."
        action={<Button size="sm" variant="outline" onClick={() => void load()}><RotateCw className="h-4 w-4" />Try Again</Button>}
      />
    );
  }

  return (
    <div className="space-y-8">
      <HubLead
        lead={{
          label: 'Inventory Value', icon: Coins,
          value: valueKnown ? formatMoney(value.value) : '—',
          help: 'Taken from the cost that travelled with each movement, so a cost that changes today does not rewrite the margin on an older sale.',
          note: known && value ? (
            <>
              {valuationIsPartial(value) && <span className="font-medium text-[hsl(var(--accent-text))]">This is part of the warehouse. </span>}
              <CostNote reason={value.reason} method={value.method} valuedWith={value.valued_with} />
            </>
          ) : undefined,
        }}
        figures={figures}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Cost of goods sold between</span>
        <Input type="date" className="h-8 w-36 text-xs" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-muted-foreground">and</span>
        <Input type="date" className="h-8 w-36 text-xs" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>

      <HubSection icon={CalendarClock} title="Costing Method" note="Kept with a date, because it decides what every past issue cost" actions={history.length > 0 ? recordButton : undefined}>
        <HubDataTable
          rows={history} rowId={(h) => `${h.effective_from}:${h.method}`} loading={loading && history.length === 0}
          columns={[
            { id: 'method', header: 'Method', cell: (h) => <span className="font-medium">{METHOD_LABEL[h.method]}</span> },
            { id: 'from', header: 'In Force From', cell: (h) => formatDate(h.effective_from) },
            { id: 'note', header: 'Note', cell: (h) => h.note || <HubCellEmpty /> },
          ]}
          empty={<HubEmptyState icon={CalendarClock} title="No costing method recorded" description="Until one is recorded, stock is valued at the weighted average." action={recordButton} />}
        />
      </HubSection>

      <Dialog open={methodOpen} onOpenChange={setMethodOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Change Costing Method</DialogTitle>
            <DialogDescription>
              Every issue on or after the date is valued again, including sales already invoiced, so margins for that period change.
            </DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Method">
              <Select value={nextMethod} onValueChange={(v) => setNextMethod(v as ValuationMethod)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {METHODS.map((m) => <SelectItem key={m} value={m}>{METHOD_LABEL[m]}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="In Force From">
              <Input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </FormField>
          </FormGrid>
          <DialogFooter>
            <Button onClick={saveMethod} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Record Method
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const CostNote: React.FC<{ reason: string; method?: ValuationMethod; valuedWith?: ValuationMethod }> = ({ reason, method, valuedWith }) => (
  <>
    {reason}
    {valuedWith && ` Valued at ${METHOD_LABEL[valuedWith]}.`}
    {method && valuedWith && method !== valuedWith && ` Your recorded method is ${METHOD_LABEL[method]}, which is not applied yet.`}
  </>
);
