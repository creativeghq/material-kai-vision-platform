import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, QrCode, RefreshCw, Truck } from 'lucide-react';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { GroupQrDialog, type GroupQr } from '@/modules/finance/components/GroupQrDialog';
import { deliveryNotesService } from '@/modules/finance/services/deliveryNotesService';
import { deliveryNoteUrl, financeTabUrl, FINANCE_TAB } from '@/modules/finance/routes';
import { movementScanService } from '../services/movementScanService';
import { vanRuns, type VanRun } from '../movementScanRules';

const FIELDS: HubTableField<VanRun>[] = [
  { id: 'vehicle', sortValue: (r) => r.vehicle, filterValue: (r) => r.vehicle, filterLabel: 'Vehicle',
    searchText: (r) => `${r.vehicle ?? ''} ${r.movements.map((m) => `${m.label ?? ''} ${m.counterparty ?? ''}`).join(' ')}` },
  { id: 'date', sortValue: (r) => r.date },
  { id: 'count', sortValue: (r) => r.movements.length },
];

export const VanRunsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [runs, setRuns] = useState<VanRun[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [qr, setQr] = useState<GroupQr | null>(null);

  const load = useCallback(async () => {
    try { setRuns(vanRuns((await movementScanService.loadIndex(workspaceId)).own)); setFailed(null); }
    catch (e) { setRuns([]); setFailed((e as Error).message); toast({ title: 'Could not load the van runs', description: (e as Error).message, variant: 'destructive' }); }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  const group = async (r: VanRun) => {
    setBusy(r.key);
    try {
      const g = await deliveryNotesService.groupQr(r.movements.map((m) => m.id));
      setQr({
        url: g.group_qr_url, count: g.count, expiresAt: g.expires_at,
        title: [r.vehicle, r.date ? formatDate(r.date) : null].filter(Boolean).join(' · ') || undefined,
        notes: r.movements.map((m) => [m.label, m.counterparty, m.ship_to].filter(Boolean).join(' · ')),
      });
    } catch (e) {
      toast({ title: 'Group QR not created', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const columns: HubColumn<VanRun>[] = [
    { id: 'vehicle', header: 'Vehicle', cell: (r) => (r.vehicle ? <span className="font-medium">{r.vehicle}</span> : <Badge variant="warning">No Plate</Badge>) },
    { id: 'date', header: 'Transport Date', cell: (r) => (r.date ? formatDate(r.date) : <HubCellEmpty />) },
    { id: 'notes', header: 'Delivery Notes', cell: (r) => r.movements.map((m) => (
      <div key={m.id}>
        <Link className="hover:underline" to={deliveryNoteUrl(m.id)}>{m.label ?? '—'}</Link>
        <span className="text-muted-foreground"> {m.counterparty ?? ''}</span>
      </div>
    )) },
    { id: 'count', header: 'Stops', align: 'right', cell: (r) => r.movements.length },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
      <Button
        size="sm" variant="outline" disabled={!!busy || r.movements.length < 2} onClick={() => void group(r)}
        title={r.movements.length < 2 ? 'One note needs no group: the driver scans its own QR' : undefined}
      >
        {busy === r.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}Group QR
      </Button>
    ) },
  ];

  const known = runs !== null && !failed;
  const all = runs ?? [];

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Van Runs', icon: Truck, value: figure(all.length, known),
          note: 'Issued delivery notes by day and vehicle. The driver scans one group QR to load or deliver them all.',
        }}
        figures={[
          { label: 'Delivery Notes', value: figure(all.reduce((n, r) => n + r.movements.length, 0), known) },
          { label: 'Without A Plate', value: figure(all.filter((r) => !r.vehicle).length, known), tone: known && all.some((r) => !r.vehicle) ? 'attention' : 'default' },
        ]}
      />
      <StockList
        rows={all} rowId={(r) => r.key} columns={columns} fields={FIELDS} noun="van runs" loading={runs === null}
        failed={failed ? `${failed}. This is not a statement that no van is waiting.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Plate, note or customer"
        actions={<Button size="icon" variant="ghost" aria-label="Reload" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>}
        empty={{
          icon: Truck, title: 'No van is waiting',
          description: 'A delivery note appears here once it is issued and sent to myDATA. Create one from an order.',
          action: <Button size="sm" variant="outline" asChild><Link to={financeTabUrl(FINANCE_TAB.deliveryNotes)}><Truck className="h-4 w-4" />Open delivery notes</Link></Button>,
        }}
      />
      <GroupQrDialog qr={qr} onClose={() => setQr(null)} />
    </div>
  );
};
