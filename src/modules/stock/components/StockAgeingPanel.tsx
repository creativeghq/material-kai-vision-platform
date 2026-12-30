/**
 * Stock ageing and the obsolescence provision (#438).
 *
 * A pallet that has not moved in two years is a perfectly valid row with a perfectly valid
 * quantity, so nothing raises. Tile ranges are discontinued by the FACTORY, not by us — which is
 * the earliest signal there is, and everything else only tells you once the stock has already sat.
 */
import { Link } from 'react-router-dom';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, CalendarClock, Hourglass, Loader2, Save } from 'lucide-react';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { figure } from '../figure';
import { StockList } from './StockList';
import { formatMoney } from '@/modules/finance/services/financeService';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import {
  ageingService, describeAge, provisionIsIncomplete, poolsNeedingAttention,
  type AgeingPosition, type AgeingRow, type ProvisionBand,
} from '@/modules/stock/services/ageingService';
import { getErrorMessage } from '@/utils/errorText';

/** A starting policy an operator can edit, not a rule the platform decides. */
const SUGGESTED = [
  { days_from: 0, days_to: 180, percent: 0 },
  { days_from: 180, days_to: 365, percent: 25 },
  { days_from: 365, days_to: null as number | null, percent: 75 },
];

const needsAttention = (r: AgeingRow) => r.discontinued_on != null || (r.provision_percent ?? 0) > 0;

const FIELDS: HubTableField<AgeingRow>[] = [
  { id: 'item', sortValue: (r) => r.item, searchText: (r) => `${r.item ?? ''} ${r.lot} ${r.tone} ${r.calibre}` },
  { id: 'state', filterValue: (r) => (r.discontinued_on ? 'discontinued' : needsAttention(r) ? 'provision' : 'fine'), filterLabel: 'State',
    filterOptionLabel: (v) => (v === 'discontinued' ? 'Discontinued' : v === 'provision' ? 'Carries A Provision' : 'No Provision') },
  { id: 'history', sortValue: (r) => r.days_since_last_sale },
  { id: 'quantity', sortValue: (r) => r.quantity },
  { id: 'value', sortValue: (r) => r.value },
  { id: 'provision', sortValue: (r) => (r.provision_percent == null ? null : r.provision) },
];

const COLUMNS: HubColumn<AgeingRow>[] = [
  { id: 'item', header: 'Item', cell: (r) => (
    <span className="font-medium">
      {r.item ?? '—'}
      {r.discontinued_on && <Badge variant="error" className="ml-2">Discontinued {formatDate(r.discontinued_on)}</Badge>}
      {r.is_remainder && <Badge variant="neutral" className="ml-2">Remainder</Badge>}
    </span>
  ) },
  { id: 'lot', header: 'Lot / Tone', cell: (r) => [r.lot, r.tone, r.calibre].filter(Boolean).join(' / ') || <HubCellEmpty /> },
  { id: 'history', header: 'History', cell: (r) => describeAge(r) },
  { id: 'quantity', header: 'Quantity', align: 'right', cell: (r) => r.quantity },
  { id: 'value', header: 'Value', align: 'right', cell: (r) => (r.value == null ? <HubCellEmpty /> : formatMoney(r.value)) },
  { id: 'provision', header: 'Provision', align: 'right', cell: (r) => (r.provision_percent == null ? <HubCellEmpty /> : `${formatMoney(r.provision)} (${r.provision_percent}%)`) },
];

export const StockAgeingPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [position, setPosition] = useState<AgeingPosition | null>(null);
  const [bands, setBands] = useState<ProvisionBand[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [from, setFrom] = useState(() => todayLocalISO());

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [p, b] = await Promise.all([
        ageingService.position(workspaceId),
        ageingService.bands(workspaceId).catch(() => [] as ProvisionBand[]),
      ]);
      setPosition(p); setBands(b); setFailed(false);
    } catch {
      setPosition(null); setBands([]); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const adoptPolicy = async () => {
    setBusy(true);
    try {
      await ageingService.setPolicy(workspaceId, from, SUGGESTED);
      setPolicyOpen(false);
      await load();
      toast({ title: 'Provision policy in force' });
    } catch (err: unknown) {
      toast({
        title: 'Could not set the policy',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  // Worst first, then the rest of the shelves, so the list is every lot and not only the bad ones.
  const rows = useMemo(() => {
    const worst = poolsNeedingAttention(position);
    const ids = new Set(worst.map((r) => r.pool_id));
    return [...worst, ...(position?.rows ?? []).filter((r) => !ids.has(r.pool_id))];
  }, [position]);

  const known = !loading && !failed && !!position && position.status !== 'no_stock' && position.status !== 'not_found';
  const noPolicy = position?.status === 'no_policy';

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Provision For Old Stock', icon: Hourglass,
          value: known && !noPolicy && position.provision != null ? formatMoney(position.provision) : '—',
          note: !loading && !failed && position ? (
            <span className={provisionIsIncomplete(position) ? 'text-[hsl(var(--accent-text))]' : undefined}>{position.reason}</span>
          ) : undefined,
          action: noPolicy ? <Button size="sm" onClick={() => setPolicyOpen(true)}><CalendarClock className="h-4 w-4" />Set a provision policy</Button> : undefined,
        }}
        figures={[
          { label: 'Stock Value', value: known && position.value != null ? formatMoney(position.value) : '—' },
          { label: 'Never Sold', value: figure(position?.never_sold_pools, known), note: 'Lots with no sale on record' },
          { label: 'Without A Cost', value: figure(position?.unvalued_pools, known), tone: known && (position.unvalued_pools ?? 0) > 0 ? 'attention' : 'default', note: 'Left out of both sums' },
        ]}
      />
      <StockList
        rows={rows} rowId={(r) => r.pool_id} columns={COLUMNS} fields={FIELDS} noun="lots" loading={loading}
        failed={failed ? 'The ageing could not be worked out just now. That is not a statement that nothing needs writing down.' : null}
        onRetry={() => void load()}
        searchPlaceholder="Item, lot or tone"
        empty={{
          icon: Hourglass, title: 'Nothing on the shelves to age',
          description: 'Each lot shows here with the time since it last sold, once stock has been received.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=inventory"><Boxes className="h-4 w-4" />Open inventory</Link></Button>,
        }}
        note={bands.length > 0 ? `Policy: ${bands.map((b) => `${b.days_from} to ${b.days_to ?? 'more'} days ${b.percent}%`).join(', ')}.` : undefined}
      />

      <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Provision Policy</DialogTitle>
            <DialogDescription>
              Nothing for the first 6 months, 25% from 6 months, 75% from 12 months. A starting point to edit, not a rule the platform decides for you.
            </DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="In Force From" hint="Dated, because changing it changes what past reports said">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </FormField>
          </FormGrid>
          <DialogFooter>
            <Button onClick={adoptPolicy} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Put in force
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
