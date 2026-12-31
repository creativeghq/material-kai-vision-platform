import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Route, ScanLine } from 'lucide-react';
import { HubCellEmpty, HubCellLink, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { deliveryLifecycleService, movementStatusLabel } from '@/modules/finance/services/deliveryLifecycleService';
import { MovementLifecycleDialog } from '@/modules/finance/components/MovementLifecycleDialog';
import { deliveryNoteUrl } from '@/modules/finance/routes';
import { movementScanService } from '../services/movementScanService';
import { movementNeedsAttention, nextStepLabel, type OwnMovementEntry } from '../movementScanRules';

const FIELDS: HubTableField<OwnMovementEntry>[] = [
  { id: 'note', sortValue: (m) => m.label, searchText: (m) => `${m.label ?? ''} ${m.counterparty ?? ''}` },
  { id: 'customer', sortValue: (m) => m.counterparty, filterValue: (m) => m.counterparty, filterLabel: 'Customer' },
  { id: 'date', sortValue: (m) => m.transport_date },
  { id: 'state', filterValue: (m) => movementStatusLabel(m.lifecycle.status_code), filterLabel: 'State' },
];

export const MovementsInTransitCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<OwnMovementEntry[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<OwnMovementEntry | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const index = await movementScanService.loadIndex(workspaceId);
      setRows(index.own.filter((e) => movementNeedsAttention(e.lifecycle)));
      setFailed(null);
    } catch (e) {
      setRows([]);
      setFailed((e as Error).message);
      toast({ title: 'Could not load movements', description: (e as Error).message, variant: 'destructive' });
    }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  const readAade = async () => {
    setSyncing(true);
    try {
      const r = await deliveryLifecycleService.syncMovements((rows ?? []).map((m) => m.id));
      toast({ title: 'Checked with AADE', description: `${r.checked} movements checked, ${r.imported} new steps found.` });
    } catch (e) {
      toast({ title: 'Could not check with AADE', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSyncing(false);
      await load();
    }
  };

  const columns: HubColumn<OwnMovementEntry>[] = [
    { id: 'note', header: 'Note', cell: (m) => <HubCellLink to={deliveryNoteUrl(m.id)}>{m.label ?? 'Open note'}</HubCellLink> },
    { id: 'customer', header: 'Customer', cell: (m) => m.counterparty ?? <HubCellEmpty /> },
    { id: 'date', header: 'Transport Date', cell: (m) => (m.transport_date ? formatDate(m.transport_date) : <HubCellEmpty />) },
    { id: 'state', header: 'State', cell: (m) => (
      <>
        <Badge variant="neutral">{movementStatusLabel(m.lifecycle.status_code)}</Badge>
        {m.lifecycle.events_pending_transmission > 0 && (
          <Badge variant="warning" className="ml-1">{m.lifecycle.events_pending_transmission} Not Filed</Badge>
        )}
      </>
    ) },
    { id: 'next', header: 'Next Step', cell: (m) => nextStepLabel(m.lifecycle, m.transported_by) },
    { id: 'by', header: 'Transported By', cell: (m) => (m.transported_by === 'carrier' ? 'Carrier' : 'Own Vehicle') },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (m) => (
      <Button size="sm" variant="outline" onClick={() => setOpen(m)}><Route className="h-4 w-4" />Lifecycle</Button>
    ) },
  ];

  const known = rows !== null && !failed;
  const all = rows ?? [];
  const unfiled = all.filter((m) => m.lifecycle.events_pending_transmission > 0).length;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Movements In Transit', icon: Route, value: figure(all.length, known),
          note: 'Our delivery notes of the last 60 days that are not closed with AADE.',
        }}
        figures={[
          { label: 'With Steps Not Filed', value: figure(unfiled, known), tone: known && unfiled > 0 ? 'attention' : 'default' },
          { label: 'Customers', value: figure(new Set(all.map((m) => m.counterparty)).size, known) },
        ]}
      />
      <StockList
        rows={all} rowId={(m) => m.id} columns={columns} fields={FIELDS} noun="movements" loading={rows === null}
        failed={failed ? `${failed}. This is not a statement that nothing is in transit.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Note or customer"
        actions={<>
          <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="h-4 w-4" />Scan</Link></Button>
          <Button size="sm" variant="outline" disabled={syncing || !rows?.length} onClick={() => void readAade()}>
            <RefreshCw className={syncing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />Check with AADE
          </Button>
        </>}
        empty={{
          icon: Route, title: 'Nothing in transit',
          description: 'Every movement of the last 60 days is closed and filed, or none has been issued.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="h-4 w-4" />Open the Scanner</Link></Button>,
        }}
      />
      {open && (
        <MovementLifecycleDialog
          deliveryNoteId={open.id}
          deliveryNoteNumber={open.label}
          onClose={() => { setOpen(null); void load(); }}
        />
      )}
    </div>
  );
};
