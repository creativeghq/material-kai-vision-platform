/**
 * ΨΔΑ Phase Β1 — record and read a movement's lifecycle (#407), mandatory 12/10/2026.
 *
 * Each leg is a separate filing with its own MARK, so this is a LEDGER with an add control, not a
 * status field. What may be recorded next comes from `nextEventsFor`, which encodes AADE's own
 * transition table — offering a leg AADE will refuse is a control whose only outcome is an error,
 * and on a phone at a site gate that is worse than offering nothing.
 */
import React, { useId, useCallback, useEffect, useState } from 'react';
import { Loader2, Truck, PackageCheck, Ban, Undo2, WifiOff, AlertTriangle, Send, RefreshCw } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { supabase } from '@/integrations/supabase/client';
import { normalizeVat } from '@/services/crm/vatNormalize';
import {
  MYDATA_TRANSPORT_TYPES, MYDATA_DELIVERY_STATUSES, transportTypeLabel,
} from '@/services/fiscal/fiscalVocabulary';
import {
  deliveryLifecycleService, movementStatusLabel, deliveryFilingState,
  type DeliveryLifecycle, type DeliveryEventRow, type MovementPartyRole, type DeliveryFilingState,
  type DeliveryTransmitResult,
} from '@/modules/finance/services/deliveryLifecycleService';
import { nextEventsFor, type DeliveryEventTypeName } from '@/modules/finance/deliveryLifecycleRules';

const EVENT_LABEL: Record<DeliveryEventTypeName, string> = {
  RegisterTransfer: 'Start / tranship',
  RegisterTransferReturn: 'Return leg',
  ConfirmOutcome: 'Declare outcome',
  Rejection: 'Recipient rejects',
  ConfirmReturn: 'Confirm the return',
};

const EVENT_ICON: Record<DeliveryEventTypeName, React.ElementType> = {
  RegisterTransfer: Truck,
  RegisterTransferReturn: Undo2,
  ConfirmOutcome: PackageCheck,
  Rejection: Ban,
  ConfirmReturn: Undo2,
};

const FILING_BADGE: Record<DeliveryFilingState, { label: string; variant: 'success' | 'warning' | 'error' | 'info' | 'neutral' }> = {
  filed: { label: 'filed', variant: 'success' },
  sending: { label: 'sending', variant: 'info' },
  unknown: { label: 'outcome unknown', variant: 'warning' },
  refused: { label: 'refused by AADE', variant: 'error' },
  not_sent: { label: 'not filed', variant: 'neutral' },
};

const ROLES: { key: MovementPartyRole; label: string }[] = [
  { key: 'sender', label: 'Sender (Us)' },
  { key: 'sender_third', label: 'Third-Party Sender' },
  { key: 'carrier', label: 'Carrier' },
  { key: 'recipient', label: 'Recipient' },
  { key: 'recipient_third', label: 'Third-Party Recipient' },
];

export const MovementLifecycleDialog: React.FC<{
  deliveryNoteId: string;
  deliveryNoteNumber: string | null;
  onClose: () => void;
}> = ({ deliveryNoteId, deliveryNoteNumber, onClose }) => {
  const uid = useId();
  const { toast } = useToast();
  const [life, setLife] = useState<DeliveryLifecycle | null>(null);
  const [events, setEvents] = useState<DeliveryEventRow[]>([]);
  const [ourVat, setOurVat] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<DeliveryEventTypeName | null>(null);

  const [role, setRole] = useState<MovementPartyRole>('carrier');
  const [outcome, setOutcome] = useState<'FULL' | 'PARTIAL' | 'NONE'>('FULL');
  const [vehicle, setVehicle] = useState('');
  const [transportType, setTransportType] = useState('2');
  const [carrierVat, setCarrierVat] = useState('');
  const [reason, setReason] = useState('');
  const [filing, setFiling] = useState<string | null>(null);
  const [aadeState, setAadeState] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [l, e, vat] = await Promise.all([
        deliveryLifecycleService.lifecycle(deliveryNoteId),
        deliveryLifecycleService.events(deliveryNoteId),
        supabase.from('delivery_notes').select('workspace_id').eq('id', deliveryNoteId).maybeSingle()
          .then(async ({ data }) => {
            if (!data?.workspace_id) return null;
            const { data: fs } = await supabase.from('finance_settings')
              .select('business_vat').eq('workspace_id', data.workspace_id).maybeSingle();
            return normalizeVat(fs?.business_vat) ?? null;
          }),
      ]);
      setLife(l); setEvents(e); setOurVat(vat); setFailed(false);
    } catch {
      // A failed read is UNKNOWN. Rendering "no legs recorded" out of an error would say this
      // movement has no obligations outstanding, which is the one reading that must not be wrong.
      setFailed(true);
    } finally { setLoading(false); }
  }, [deliveryNoteId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (adding) setRole(adding === 'ConfirmReturn' ? 'sender' : 'carrier'); }, [adding]);

  const reportFiling = (r: DeliveryTransmitResult) => {
    if (r.ok) {
      toast({ title: 'Filed with AADE', description: r.mark ? `MARK ${r.mark}` : undefined });
    } else if (r.outcome === 'refused') {
      toast({ title: 'AADE refused the leg', description: (r.errors ?? []).join(' · '), variant: 'destructive' });
    } else {
      toast({ title: 'Outcome unknown', description: `${r.error ?? ''} Check it with AADE before sending again.`, variant: 'destructive' });
    }
  };

  const transmit = async (eventId: string) => {
    setFiling(eventId);
    try {
      reportFiling(await deliveryLifecycleService.transmit(eventId));
    } catch (e) {
      toast({ title: 'Not filed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setFiling(null);
      await load();
    }
  };

  const reconcile = async () => {
    setFiling('reconcile');
    try {
      const r = await deliveryLifecycleService.reconcile(deliveryNoteId);
      toast({
        title: 'Checked with AADE',
        description: r.note ?? `${r.resolved.length} found filed, ${r.released.length} not on record (can be sent again).`,
      });
    } catch (e) {
      toast({ title: 'Could not check with AADE', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setFiling(null);
      await load();
    }
  };

  const readAadeStatus = async () => {
    setFiling('status');
    try {
      const st = await deliveryLifecycleService.aadeStatus(deliveryNoteId);
      setAadeState(st.statusCode != null ? movementStatusLabel(st.statusCode) : (st.statusRaw ?? '—'));
      await load();
    } catch (e) {
      toast({ title: 'Could not read the AADE status', description: (e as Error).message, variant: 'destructive' });
    } finally { setFiling(null); }
  };

  const changeBy = async (next: 'own' | 'carrier') => {
    try {
      await deliveryLifecycleService.setTransportedBy(deliveryNoteId, next);
      await load();
    } catch (e) {
      toast({ title: 'Not changed', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const record = async () => {
    if (!adding) return;
    setBusy(true);
    let recorded: string | null = null;
    try {
      const { event_id } = await deliveryLifecycleService.record({
        deliveryNoteId,
        eventType: adding,
        actorRole: role,
        outcome: adding === 'ConfirmOutcome' ? outcome : undefined,
        details: {
          vehicle_number: vehicle.trim() || null,
          transport_type: adding === 'RegisterTransfer' ? transportType : null,
          carrier_vat_number: carrierVat.trim() || null,
          rejection_reason: adding === 'Rejection' ? (reason.trim() || null) : null,
        },
      });
      recorded = event_id;
      setAdding(null); setVehicle(''); setCarrierVat(''); setReason('');
      await load();
    } catch (e) {
      // The refusals are AADE's own rules stated in words — surfaced verbatim rather than
      // reduced to "could not save", because the operator has to know which rule they hit.
      toast({ title: 'Could not record it', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
    if (recorded) await transmit(recorded);
  };

  const offered = nextEventsFor(life);
  const by = life?.transported_by ?? 'own';
  const pending = life?.events_pending_transmission ?? 0;
  const states = events.map((e) => deliveryFilingState(e));
  // Only a leg WE declared can be filed from here; another party's is theirs to file.
  const ours = (e: (typeof events)[number]) => {
    const actor = (e as { actor_vat?: string | null }).actor_vat;
    return !actor || normalizeVat(actor) === ourVat;
  };
  const nextToFile = events.find((e, i) => ours(e) && (states[i] === 'not_sent' || states[i] === 'refused'))?.id ?? null;
  const hasUnknown = states.includes('unknown');

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Truck className="h-4 w-4" /> Movement lifecycle — {deliveryNoteNumber ?? 'draft'}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : failed ? (
          <div className="flex items-center gap-2 rounded-md border border-hairline bg-surface-sunken p-3 text-sm text-muted-foreground">
            <AlertTriangle className="h-4 w-4" />
            The lifecycle could not be read — this is not a statement that there is nothing outstanding.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-sunken px-3 py-2 text-sm">
              <span>
                State{' '}
                <strong>{movementStatusLabel(life?.status_code)}</strong>
              </span>
              {life?.completed_at && (
                <span className="text-muted-foreground">Completed {formatDate(life.completed_at, { withTime: true })}</span>
              )}
              {pending > 0 && (
                <Badge variant="warning">
                  <WifiOff className="mr-1 h-3 w-3" />
                  {pending} leg{pending === 1 ? '' : 's'} not filed
                </Badge>
              )}
              <span className="ml-auto flex items-center gap-2">
                {aadeState && <span className="text-xs text-muted-foreground">AADE says <strong>{aadeState}</strong></span>}
                <Button size="sm" variant="ghost" disabled={filing !== null} onClick={() => void readAadeStatus()}>
                  {filing === 'status' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
                  AADE status
                </Button>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor={`${uid}-by`} className="text-xs">Transported By</Label>
              <Select value={by} onValueChange={(v) => void changeBy(v as 'own' | 'carrier')} disabled={events.length > 0}>
                <SelectTrigger id={`${uid}-by`} className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="own">Own Vehicle</SelectItem>
                  <SelectItem value="carrier">Carrier</SelectItem>
                </SelectContent>
              </Select>
              {by === 'carrier' && <span className="text-xs text-muted-foreground">The carrier files loading and delivery. AADE status brings them in here.</span>}
            </div>

            {hasUnknown && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-surface-sunken p-3 text-xs text-muted-foreground">
                <AlertTriangle className="h-4 w-4" />
                A filing did not come back with an answer, so AADE may already hold it. It is not sent again until AADE&apos;s own record is checked.
                <Button size="sm" variant="outline" className="ml-auto" disabled={filing !== null} onClick={() => void reconcile()}>
                  {filing === 'reconcile' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Check with AADE'}
                </Button>
              </div>
            )}

            {pending > 0 && (
              <p className="text-xs text-muted-foreground">
                Recording a leg while the connection is down is allowed and the movement carries a
                distinct marker for it — but the leg still has to reach AADE. These have not yet.
              </p>
            )}

            {events.length === 0 ? (
              <HubEmptyState
                icon={Truck}
                title="No legs recorded"
                description="From 1 January 2027 loading, transhipment and receipt are each filings in their own right, with their own MARK."
                action={offered.length > 0
                  ? <Button size="sm" onClick={() => setAdding(offered[0])}>Record {EVENT_LABEL[offered[0]].toLowerCase()}</Button>
                  : undefined}
              />
            ) : (
              <div className="divide-y divide-hairline rounded-md border border-hairline">
                {events.map((e, i) => {
                  const Icon = EVENT_ICON[e.event_type] ?? Truck;
                  const state = states[i];
                  const badge = FILING_BADGE[state];
                  return (
                    <div key={e.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="font-medium">{EVENT_LABEL[e.event_type] ?? e.event_type}</span>
                      {e.outcome && <Badge variant={e.outcome === 'FULL' ? 'success' : e.outcome === 'NONE' ? 'error' : 'warning'}>{e.outcome}</Badge>}
                      {e.vehicle_number && (
                        <span className="text-xs text-muted-foreground">
                          {e.vehicle_number}
                          {e.transport_type ? ` · ${transportTypeLabel(e.transport_type)}` : ''}
                        </span>
                      )}
                      {e.rejection_reason && <span className="text-xs text-muted-foreground">{e.rejection_reason}</span>}
                      <span className="ml-auto text-xs text-muted-foreground">
                        {formatDate(e.event_timestamp, { withTime: true })}
                      </span>
                      {e.issued_offline && state !== 'filed' && <Badge variant="warning">offline</Badge>}
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {e.id === nextToFile && (
                        <Button size="sm" variant="outline" disabled={filing !== null} onClick={() => void transmit(e.id)}>
                          {filing === e.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1 h-3.5 w-3.5" />}
                          {state === 'refused' ? 'File again' : 'File with AADE'}
                        </Button>
                      )}
                      {e.mark && <span className="basis-full text-xs tabular-nums text-muted-foreground">MARK {e.mark}</span>}
                      {(state === 'refused' || state === 'unknown') && e.transmission_error && (
                        <span className="basis-full text-xs text-muted-foreground">{e.transmission_error}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {adding ? (
              <div className="space-y-3 rounded-md border border-hairline p-3">
                <p className="text-sm font-medium">{EVENT_LABEL[adding]}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${uid}-role`} className="text-xs">Declared By</Label>
                    <select id={`${uid}-role`}
                      className="h-9 w-full rounded-md border border-hairline bg-background px-2 text-sm"
                      value={role} onChange={(e) => setRole(e.target.value as MovementPartyRole)}
                    >
                      {ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                    </select>
                  </div>
                  {adding === 'ConfirmOutcome' && (
                    <div className="space-y-1">
                      <Label htmlFor={`${uid}-outcome`} className="text-xs">Outcome</Label>
                      <select id={`${uid}-outcome`}
                        className="h-9 w-full rounded-md border border-hairline bg-background px-2 text-sm"
                        value={outcome} onChange={(e) => setOutcome(e.target.value as 'FULL' | 'PARTIAL' | 'NONE')}
                      >
                        <option value="FULL">FULL — everything arrived</option>
                        <option value="PARTIAL">PARTIAL — part of the load (carrier only)</option>
                        <option value="NONE">NONE — nothing was delivered</option>
                      </select>
                    </div>
                  )}
                  {adding === 'RegisterTransfer' && (
                    <>
                      <div className="space-y-1">
                        <Label htmlFor={`${uid}-vehicle`} className="text-xs">Vehicle</Label>
                        <Input id={`${uid}-vehicle`} value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="ΑΒΓ-1234" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${uid}-transport-type`} className="text-xs">Vehicle Type</Label>
                        <select id={`${uid}-transport-type`}
                          className="h-9 w-full rounded-md border border-hairline bg-background px-2 text-sm"
                          value={transportType} onChange={(e) => setTransportType(e.target.value)}
                        >
                          {MYDATA_TRANSPORT_TYPES.map((t) => (
                            <option key={t.code} value={String(t.code)}>{t.en}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${uid}-carrier-vat`} className="text-xs">Carrier VAT</Label>
                        <Input id={`${uid}-carrier-vat`} value={carrierVat} onChange={(e) => setCarrierVat(e.target.value)} />
                      </div>
                    </>
                  )}
                  {adding === 'Rejection' && (
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`${uid}-reason`} className="text-xs">Reason</Label>
                      <Input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={150} />
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
                  <Button size="sm" onClick={() => void record()} disabled={busy}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Record & file with AADE'}
                  </Button>
                </div>
              </div>
            ) : offered.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {offered.map((t) => {
                  const Icon = EVENT_ICON[t];
                  return (
                    <Button key={t} size="sm" variant="outline" onClick={() => setAdding(t)}>
                      <Icon className="mr-1 h-3.5 w-3.5" /> {EVENT_LABEL[t]}
                    </Button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {life?.status_code === 8
                  ? 'This movement is closed. Nothing further can be filed against it.'
                  : 'Nothing can be recorded against this movement in its current state.'}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

/** Exported for the guard test: every AADE status has a word, and there is no code 6. */
export const KNOWN_STATUS_CODES = MYDATA_DELIVERY_STATUSES.map((s) => s.code);
