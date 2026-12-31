import React, { useId, useEffect, useState } from 'react';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Loader2, Plus, Ship, RefreshCw, PackageCheck, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { supabase } from '@/integrations/supabase/client';
import { stockService, type InboundShipment } from '../services/stockService';
import { ordersService, type OrderItem } from '@/modules/finance/services/ordersService';
import { ReceiveOrderLinesDialog } from '@/modules/finance/components/ReceiveOrderLinesDialog';

// Normalized milestone order → progress + label/colour.
const STAGES = ['pending', 'booked', 'gate_in', 'loaded', 'departed', 'in_transit', 'arrived', 'discharged', 'gate_out', 'delivered'];
const STAGE_LABEL: Record<string, string> = {
  pending: 'Pending', booked: 'Booked', gate_in: 'Gate In', loaded: 'Loaded', departed: 'Departed',
  in_transit: 'In Transit', arrived: 'Arrived', discharged: 'Discharged', gate_out: 'Gate Out', delivered: 'Delivered', unknown: 'Unknown',
};
const TYPE_LABEL: Record<string, string> = { container: 'Container', bl: 'Bill of Lading', booking: 'Booking' };
const progressPct = (status: string) => {
  const i = STAGES.indexOf(status);
  return i < 0 ? 0 : Math.round((i / (STAGES.length - 1)) * 100);
};
const statusTone = (status: string) =>
  status === 'delivered' ? 'success' as const
    : status === 'arrived' || status === 'discharged' || status === 'gate_out' ? 'warning' as const
    : 'neutral' as const;

const ARRIVED = ['arrived', 'discharged', 'gate_out', 'delivered'];

const FIELDS: HubTableField<InboundShipment>[] = [
  { id: 'reference', sortValue: (s) => s.reference,
    searchText: (s) => `${s.reference} ${s.carrier ?? ''} ${s.origin ?? ''} ${s.destination ?? ''} ${s.order?.order_number ?? ''}` },
  { id: 'status', sortValue: (s) => STAGES.indexOf(s.status), filterValue: (s) => s.status, filterLabel: 'Status', filterOptionLabel: (v) => STAGE_LABEL[v] ?? v },
  { id: 'carrier', sortValue: (s) => s.carrier, filterValue: (s) => s.carrier, filterLabel: 'Carrier' },
  { id: 'eta', sortValue: (s) => s.eta },
];

export const InboundSection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<InboundShipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The shipment being received, with its PO's lines — received line by line, not all at once. */
  const [receiving, setReceiving] = useState<{ shipment: InboundShipment; orderNumber: string | null; items: OrderItem[] } | null>(null);

  const load = async () => {
    setLoading(true);
    try { setRows(await stockService.listShipments(workspaceId)); setFailed(null); }
    catch (err: any) { setFailed(err?.message ?? 'unknown error'); toast({ title: 'Failed to load shipments', description: err?.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [workspaceId]);

  const refresh = async (s: InboundShipment) => {
    setBusy(s.id);
    try { await stockService.refreshShipment(workspaceId, s.id); toast({ title: 'Shipment refreshed' }); await load(); }
    catch (err: any) { toast({ title: 'Refresh failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const receive = async (s: InboundShipment) => {
    if (!s.order_id) return;
    setBusy(s.id);
    try {
      const { order, items } = await ordersService.get(s.order_id);
      setReceiving({ shipment: s, orderNumber: order.order_number ?? null, items });
    } catch (err: any) {
      toast({ title: 'Could not open the purchase order', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const afterReceive = async (s: InboundShipment) => {
    try {
      const { items } = await ordersService.get(s.order_id as string);
      const outstanding = items.some((i) => i.update_warehouse !== false && i.product_id
        && Number(i.quantity ?? 0) - Number(i.quantity_shipped ?? 0) > 0);
      // Close only when nothing is left to arrive on this PO; otherwise the next container still needs it.
      if (!outstanding) {
        await stockService.closeShipment(workspaceId, s.id);
        toast({ title: 'Purchase order fully received', description: `Shipment ${s.reference} closed.` });
      } else if (confirm(`Some of the purchase order is still outstanding. Close shipment ${s.reference} anyway (nothing more is coming on it)?`)) {
        await stockService.closeShipment(workspaceId, s.id);
      }
    } catch (err: any) {
      toast({ title: 'Received — but the shipment could not be closed', description: err?.message, variant: 'destructive' });
    }
    await load();
  };
  const remove = async (s: InboundShipment) => {
    if (!confirm(`Stop tracking ${s.reference}?`)) return;
    setBusy(s.id);
    try { await stockService.removeShipment(workspaceId, s.id); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const columns: HubColumn<InboundShipment>[] = [
    { id: 'reference', header: 'Reference', cell: (s) => {
      const open = expanded === s.id;
      return (
        <div className="min-w-[12rem]">
          <button type="button" className="flex items-center gap-1 font-medium" aria-expanded={open} onClick={() => setExpanded(open ? null : s.id)}>
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <span className="font-mono">{s.reference}</span>
          </button>
          <div className="ml-[1.125rem] text-xs text-muted-foreground">{TYPE_LABEL[s.tracking_type] ?? s.tracking_type}</div>
          {open && (
            <div className="ml-[1.125rem] mt-2 space-y-1 text-xs">
              {s.last_event && <p>Latest: {s.last_event}</p>}
              {s.milestones.length === 0 ? <p className="text-muted-foreground"><NoneYet>No milestone detail yet.</NoneYet></p> : (
                <ol className="space-y-0.5">
                  {s.milestones.map((m, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="w-20 shrink-0 text-muted-foreground">{m.date ? formatDate(m.date) : '—'}</span>
                      <span>{m.name}{m.location ? ` · ${m.location}` : ''}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      );
    } },
    { id: 'carrier', header: 'Carrier', cell: (s) => s.carrier ?? <HubCellEmpty /> },
    { id: 'route', header: 'Route', cell: (s) => [s.origin, s.destination].filter(Boolean).join(' to ') || <HubCellEmpty /> },
    { id: 'status', header: 'Status', cell: (s) => (
      <>
        <Badge variant={statusTone(s.status)}>{STAGE_LABEL[s.status] ?? s.status}</Badge>
        <div className="mt-1 h-1.5 w-28 overflow-hidden bg-[hsl(var(--track))]"><div className="h-full bg-[hsl(var(--accent-text))]" style={{ width: `${progressPct(s.status)}%` }} /></div>
      </>
    ) },
    { id: 'eta', header: 'Expected', cell: (s) => (s.eta ? formatDate(s.eta) : <HubCellEmpty />) },
    { id: 'order', header: 'Purchase Order', cell: (s) => s.order?.order_number ?? (s.order_id ? 'Linked' : <HubCellEmpty />) },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (s) => (
      <div className="flex items-center justify-end gap-1">
        {ARRIVED.includes(s.status) && s.order_id && s.is_active && (
          <Button size="sm" variant="outline" disabled={busy === s.id} onClick={() => receive(s)}><PackageCheck className="h-4 w-4" />Receive</Button>
        )}
        <Button size="sm" variant="ghost" title="Refresh" aria-label="Refresh" disabled={busy === s.id} onClick={() => refresh(s)}>{busy === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}</Button>
        <Button size="sm" variant="ghost" title="Stop tracking" aria-label="Stop tracking" disabled={busy === s.id} onClick={() => remove(s)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
      </div>
    ) },
  ];

  const known = !loading && !failed;
  const waiting = rows.filter((s) => ARRIVED.includes(s.status) && s.order_id && s.is_active).length;
  const trackButton = <Button size="sm" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Track Shipment</Button>;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Shipments On The Way', icon: Ship,
          value: figure(rows.filter((s) => !ARRIVED.includes(s.status)).length, known),
          note: 'Containers and bills of lading, received into stock when they arrive.',
        }}
        figures={[
          { label: 'Ready To Receive', value: figure(waiting, known), tone: known && waiting > 0 ? 'attention' : 'default', note: 'Arrived, with a purchase order still open' },
          { label: 'Arrived', value: figure(rows.filter((s) => ARRIVED.includes(s.status)).length, known) },
          { label: 'Without A Purchase Order', value: figure(rows.filter((s) => !s.order_id).length, known), note: 'Cannot be received from here' },
        ]}
      />
      <StockList
        rows={rows} rowId={(s) => s.id} columns={columns} fields={FIELDS} noun="shipments" loading={loading}
        failed={failed ? `${failed}. This is not a statement that nothing is on the way.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Reference, carrier or order"
        actions={rows.length > 0 && trackButton}
        empty={{
          icon: Ship, title: 'No shipments tracked yet',
          description: 'Add a container or BL number and the shipment is followed from the port to your door, with milestones as it moves.',
          action: trackButton,
        }}
      />
      <AddShipmentDialog open={addOpen} onOpenChange={setAddOpen} workspaceId={workspaceId} onAdded={async () => { setAddOpen(false); await load(); }} />
      {receiving && (
        <ReceiveOrderLinesDialog
          open
          orderId={receiving.shipment.order_id as string}
          orderNumber={receiving.orderNumber}
          items={receiving.items}
          onOpenChange={(v) => { if (!v) setReceiving(null); }}
          onReceived={() => { const sh = receiving.shipment; setReceiving(null); void afterReceive(sh); }}
        />
      )}
    </div>
  );
};

interface PurchaseOrderOpt { id: string; order_number: string | null; supplier: { name: string } | null }

const AddShipmentDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string; onAdded: () => void }> = ({ open, onOpenChange, workspaceId, onAdded }) => {
  const uid = useId();
  const { toast } = useToast();
  const [reference, setReference] = useState('');
  const [type, setType] = useState('container');
  const [carrier, setCarrier] = useState('');
  const [orderId, setOrderId] = useState<string>('none');
  const [pos, setPos] = useState<PurchaseOrderOpt[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setReference(''); setType('container'); setCarrier(''); setOrderId('none'); return; }
    (async () => {
      const { data } = await supabase.from('orders').select('id, order_number, supplier:crm_companies!orders_supplier_company_id_fkey(name)')
        .eq('workspace_id', workspaceId).eq('order_type', 'purchase')
        .in('status', ['draft', 'confirmed', 'partially_fulfilled']).order('created_at', { ascending: false }).limit(500);
      setPos((data ?? []) as unknown as PurchaseOrderOpt[]);
    })();
  }, [open, workspaceId]);

  const submit = async () => {
    if (!reference.trim()) { toast({ title: 'Enter a container / BL number', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      await stockService.addShipment(workspaceId, {
        reference: reference.trim(), tracking_type: type,
        carrier: carrier.trim() || undefined, order_id: orderId !== 'none' ? orderId : undefined,
      });
      toast({ title: 'Tracking started' });
      onAdded();
    } catch (err: any) {
      toast({ title: 'Could not track', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Track an Inbound Shipment</DialogTitle><DialogDescription>A container, bill of lading or booking, followed from the port to your door.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1"><Label htmlFor={`${uid}-reference`}>Reference</Label><Input id={`${uid}-reference`} autoFocus value={reference} onChange={(e) => setReference(e.target.value)} placeholder="MSCU1234567" /></div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-type`}>Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id={`${uid}-type`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="container">Container</SelectItem>
                  <SelectItem value="bl">Bill of Lading</SelectItem>
                  <SelectItem value="booking">Booking</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1"><Label htmlFor={`${uid}-carrier`}>Carrier / Line (optional)</Label><Input id={`${uid}-carrier`} value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="e.g. MSC, Maersk" /></div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-order-id`}>Link to purchase order (optional)</Label>
            <SearchableSelect
              id={`${uid}-order-id`} value={orderId === 'none' ? '' : orderId} onChange={(v) => setOrderId(v || 'none')}
              noneLabel="Not linked" searchPlaceholder="Search order or supplier…"
              options={pos.map((p) => ({ value: p.id, label: p.order_number ?? 'No number', hint: p.supplier?.name }))}
            />
            <p className="text-xs text-muted-foreground">Linking lets you receive what arrived on this shipment straight into stock.</p>
          </div>
          <p className="text-xs text-muted-foreground">Tracking runs on your own ShipsGo account (set it up in Profile → Keys). The platform doesn't charge credits for it.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ship className="h-4 w-4" />}Start Tracking</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
