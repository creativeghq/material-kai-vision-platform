import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { CloudDownload, Layers, Loader2, PackageCheck, Plus, ScanLine, Send, Trash2, Truck, Wifi, WifiOff, ArrowRight, Ban, Camera, RefreshCw, Search, Undo2 } from 'lucide-react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { PageHeader } from '@/components/shared/PageHeader';
import { QrScanButton } from '@/components/shared/QrScanButton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Skeleton } from '@/components/core/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  MYDATA_PACKAGING_TYPES, MYDATA_PACKAGING_TYPE_OTHER, MYDATA_TRANSPORT_TYPES,
} from '@/services/fiscal/fiscalVocabulary';
import { movementStatusLabel } from '@/modules/finance/services/deliveryLifecycleService';
import { movementScanService, type SubmitOutcome } from '../services/movementScanService';
import { inboundMovementService } from '../services/inboundMovementService';
import { EvidencePhotos } from '../components/EvidencePhotos';
import { GroupOwnLegs } from '../components/GroupOwnLegs';
import { ProofOfDeliveryForm } from '../components/ProofOfDeliveryForm';
import { StockProposalCard } from '../components/StockProposalCard';
import type { DeliveryOutcome } from '../evidenceRules';
import {
  canCollect, collectionActions, collectionBlocksReceipt, confirmableMembers, fullCounts, groupMembers, isNetworkFailure, ownLegProblems, ownScanActions, resolveScan,
  type InboundMovementEntry, type OutboxItem, type OwnScanAction, type PackagingRow, type ScanIndex, type ScanResolution,
} from '../movementScanRules';
import {
  COLLECTION_LABEL, COLLECTION_TONE, RECEIPT_STATE_LABEL, RECEIPT_STATE_TONE, REJECTION_REASON_MAX, countDiffers, receiptActions,
} from '../inboundReceiptRules';

const selectClass = 'h-12 w-full rounded-sm border border-hairline bg-background px-2 text-base';
const newToken = () => crypto.randomUUID();
const PROOF_OUTCOME = { FULL: 'delivered', PARTIAL: 'partial', NONE: 'failed' } as const;

type FollowUp =
  | { kind: 'stock'; docId: string; label: string }
  | { kind: 'proof'; noteIds: string[]; label: string; outcome: DeliveryOutcome };

export default function MovementScanPage() {
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { can } = usePermissions();
  const { toast } = useToast();
  const ws = activeWorkspaceId ?? '';

  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [index, setIndex] = useState<ScanIndex | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [pasted, setPasted] = useState('');
  const [hit, setHit] = useState<ScanResolution | null>(null);
  const [busy, setBusy] = useState(false);
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);

  const [action, setAction] = useState<OwnScanAction | 'confirm' | 'reject' | 'collect' | null>(null);
  const [counts, setCounts] = useState<Record<number, { counted: string; damaged: string }>>({});
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState('');
  const [transportType, setTransportType] = useState(2);
  const [outcome, setOutcome] = useState<'FULL' | 'PARTIAL' | 'NONE'>('FULL');
  const [noRecipient, setNoRecipient] = useState(false);
  const [packaging, setPackaging] = useState<PackagingRow[]>([]);
  const [reason, setReason] = useState('');

  const refreshIndex = useCallback(async () => {
    if (!ws) return;
    setIndex(movementScanService.cachedIndex(ws));
    setOutbox(movementScanService.outbox(ws));
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try { setIndex(await movementScanService.loadIndex(ws)); } catch { /* the cached copy stands in */ }
  }, [ws]);

  const flush = useCallback(async () => {
    if (!ws || !movementScanService.outbox(ws).length) return;
    const r = await movementScanService.flush(ws);
    setOutbox(movementScanService.outbox(ws));
    if (r.sent) toast({ title: `${countOf(r.sent, 'waiting leg')} filed with AADE` });
    for (const f of r.failed) toast({ title: `${f.label}: not filed`, description: f.reason, variant: 'destructive' });
    if (r.sent || r.failed.length) await refreshIndex();
  }, [ws, toast, refreshIndex]);

  useEffect(() => { void refreshIndex().then(() => flush()); }, [refreshIndex, flush]);
  useEffect(() => {
    const up = () => { setOnline(true); void flush(); };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, [flush]);

  const resetForm = () => {
    setAction(null); setOutcome('FULL'); setNoRecipient(false); setPackaging([]); setReason(''); setCounts({});
  };

  const show = (r: ScanResolution) => {
    resetForm();
    setFollowUp(null);
    setHit(r);
    if (r.kind === 'own' || r.kind === 'inbound') setVehicle(r.entry.vehicle_number ?? '');
  };

  /** A supplier's movement that the 05:00 sync has not brought yet is fetched on the spot. */
  const fetchFromAade = async (raw: string) => {
    setFetching(true);
    setFetchError(null);
    try {
      const r = await movementScanService.fetchFromAade(ws, raw);
      const fresh = await movementScanService.loadIndex(ws);
      setIndex(fresh);
      if (r.target?.kind === 'group') {
        show({ kind: 'group', raw, members: groupMembers(r.target.members.map((m) => m.qrUrl), fresh), expiresAt: r.target.expiresAt });
        return;
      }
      const again = resolveScan(raw, fresh);
      if (again.kind !== 'unknown') { show(again); return; }
      setFetchError(r.target?.kind === 'unknown'
        ? r.target.reason
        : 'AADE returned the document, but it is not a movement addressed to this workspace, or it is older than 60 days.');
    } catch (e) {
      setFetchError(isNetworkFailure(e, navigator.onLine) ? 'No connection. Scan it again once you are online.' : (e as Error).message);
    } finally {
      setFetching(false);
    }
  };

  const onScan = (raw: string) => {
    const r = resolveScan(raw, index);
    show(r);
    setFetchError(null);
    if (r.kind === 'unknown' && r.isAade && navigator.onLine) void fetchFromAade(r.raw);
    return true;
  };

  const openConfirm = (e: InboundMovementEntry) => {
    setCounts(Object.fromEntries((e.lines ?? []).filter((l) => l.line_number != null).map((l) => [
      l.line_number as number, { counted: String(l.quantity ?? ''), damaged: '0' },
    ])));
    setAction('confirm');
  };
  const countRows = (e: InboundMovementEntry) => (e.lines ?? []).filter((l) => l.line_number != null).map((l) => ({
    line_number: l.line_number as number,
    expected: l.quantity,
    counted: Number(counts[l.line_number as number]?.counted ?? NaN),
    damaged: Number(counts[l.line_number as number]?.damaged || 0),
  }));

  const report = (label: string, r: SubmitOutcome) => {
    if (r.status === 'filed') toast({ title: `${label} filed with AADE`, description: r.mark ? `MARK ${r.mark}` : undefined });
    else if (r.status === 'queued') toast({ title: `${label} kept on this phone`, description: r.reason });
    else toast({ title: r.status === 'refused' ? `${label} not filed` : 'AADE did not give a clear answer', description: r.reason, variant: 'destructive' });
  };

  const file = async () => {
    if (!hit || hit.kind === 'unknown' || hit.kind === 'group' || !action) return;
    const base = {
      clientToken: newToken(), workspaceId: ws, subjectId: hit.entry.id,
      label: hit.entry.label ?? 'Movement', eventTimestamp: new Date().toISOString(), issuedOffline: false,
    };
    let item: OutboxItem;
    let what: string;
    if (hit.kind === 'own' && (action === 'load' || action === 'deliver')) {
      item = {
        ...base, kind: 'own',
        own: action === 'load'
          ? { eventType: 'RegisterTransfer', details: { vehicle_number: vehicle.trim(), transport_type: String(transportType) }, packaging: [] }
          : {
            eventType: 'ConfirmOutcome', outcome,
            details: { delivered_without_recipient: noRecipient },
            packaging: outcome === 'PARTIAL' ? packaging : [],
          },
      };
      what = action === 'load' ? 'Loading' : 'Delivery';
    } else if (hit.kind === 'inbound' && action === 'confirm') {
      const rows = countRows(hit.entry);
      item = {
        ...base, kind: 'inbound',
        inbound: { kind: 'confirm', counts: rows.map((r) => ({ line_number: r.line_number, counted_qty: r.counted, damaged_qty: r.damaged })) },
      };
      what = countDiffers(rows) ? 'Receipt with a difference' : 'Receipt';
    } else if (hit.kind === 'inbound' && action === 'reject') {
      item = { ...base, kind: 'inbound', inbound: { kind: 'reject', reason: reason.trim() } };
      what = 'Rejection';
    } else if (hit.kind === 'inbound' && action === 'collect') {
      item = { ...base, kind: 'inbound', inbound: { kind: 'collect', vehicle: vehicle.trim(), transportType } };
      what = 'Collection';
    } else return;
    setBusy(true);
    try {
      const r = await movementScanService.submit(item);
      report(what, r);
      if (r.status === 'filed' && action === 'confirm') setFollowUp({ kind: 'stock', docId: item.subjectId, label: item.label });
      if (r.status === 'filed' && action === 'deliver') {
        setFollowUp({ kind: 'proof', noteIds: [item.subjectId], label: item.label, outcome: PROOF_OUTCOME[outcome] });
      }
      setHit(null);
      resetForm();
    } finally {
      setBusy(false);
      setOutbox(movementScanService.outbox(ws));
      await refreshIndex();
    }
  };

  const confirmAll = async (entries: InboundMovementEntry[]) => {
    if (!confirm(`File with AADE that all ${entries.length} movements arrived in full?`)) return;
    setBusy(true);
    let filed = 0;
    const other: string[] = [];
    try {
      for (const e of entries) {
        const r = await movementScanService.submit({
          clientToken: newToken(), workspaceId: ws, subjectId: e.id, label: e.label ?? 'Movement',
          eventTimestamp: new Date().toISOString(), issuedOffline: false, kind: 'inbound',
          inbound: { kind: 'confirm', counts: fullCounts(e.lines) },
        });
        if (r.status === 'filed') filed += 1;
        else other.push(`${e.label ?? 'Movement'}: ${r.reason}`);
      }
      toast({
        title: `${filed} of ${entries.length} receipts filed with AADE`,
        description: other.join(' · ') || undefined,
        variant: other.length ? 'destructive' : undefined,
      });
      setHit(null);
    } finally {
      setBusy(false);
      setOutbox(movementScanService.outbox(ws));
      await refreshIndex();
    }
  };

  const settleLeg = async (entry: InboundMovementEntry, eventId: string, what: string, act: 'file' | 'discard' | 'check') => {
    if (act === 'discard' && !confirm(`Withdraw the ${what.toLowerCase()}? Nothing was filed with AADE.`)) return;
    setBusy(true);
    try {
      if (act === 'file') {
        const r = await inboundMovementService.transmit(eventId);
        report(what, r.ok ? { status: 'filed', mark: r.mark }
          : r.outcome === 'refused' ? { status: 'refused', reason: (r.errors ?? []).join(' · ') || 'AADE refused it.' }
            : { status: 'unclear', reason: `${r.error ?? ''} Check it with AADE before sending again.`.trim() });
      } else if (act === 'discard') {
        await inboundMovementService.discard(eventId);
        toast({ title: `${what} withdrawn`, description: 'Nothing had been filed with AADE.' });
      } else {
        const r = await inboundMovementService.reconcile(entry.id);
        toast({
          title: r.resolved.length ? 'AADE holds it' : r.released.length ? 'AADE has no record of it' : 'Nothing to resolve yet',
          description: r.resolved.length ? `MARK ${r.resolved[0].mark}` : r.released.length ? 'It can be filed again.' : r.note ?? 'Try again in a couple of minutes.',
        });
      }
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(false);
      try {
        const fresh = await movementScanService.loadIndex(ws);
        setIndex(fresh);
        show(resolveScan(entry.qr_url, fresh));
      } catch { /* the cached copy stands in */ }
    }
  };

  const legButtons = (entry: InboundMovementEntry, eventId: string, what: string, acts: ('file' | 'discard' | 'check')[]) => (
    <div className="grid grid-cols-2 gap-2">
      {acts.includes('file') && <Button className="h-12" disabled={busy || !online} onClick={() => void settleLeg(entry, eventId, what, 'file')}><Send className="h-4 w-4" />Send to AADE Again</Button>}
      {acts.includes('discard') && <Button variant="outline" className="h-12" disabled={busy || !online} onClick={() => void settleLeg(entry, eventId, what, 'discard')}><Undo2 className="h-4 w-4" />Withdraw</Button>}
      {acts.includes('check') && <Button className="col-span-2 h-12" disabled={busy || !online} onClick={() => void settleLeg(entry, eventId, what, 'check')}><RefreshCw className="h-4 w-4" />Check with AADE</Button>}
    </div>
  );

  const discardQueued = (token: string) => {
    if (!confirm('Delete this leg from the phone? It has not reached AADE.')) return;
    const rest = movementScanService.outbox(ws).filter((i) => i.clientToken !== token || i.eventId);
    movementScanService.saveOutbox(ws, rest);
    setOutbox(rest);
  };

  if (wsLoading) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;

  const header = (
    <PageHeader
      icon={ScanLine}
      title="Scan a Movement"
      subtitle="Load, deliver or receive goods by scanning the document's QR"
      breadcrumbs={[{ label: 'Warehouse', to: '/warehouse' }, { label: 'Scan' }]}
    />
  );

  if (!can('movement.record')) {
    return (
      <div className="min-h-screen">
        {header}
        <div className="p-6">
          <div className="rounded-[var(--radius-panel)] border border-hairline bg-card p-8 text-center text-sm text-muted-foreground">
            Recording movements needs the warehouse, accountant, admin or owner role in this workspace.
          </div>
        </div>
      </div>
    );
  }

  const problems = hit?.kind === 'own' && (action === 'load' || action === 'deliver')
    ? ownLegProblems(action, { vehicle, transportType, outcome, packaging })
    : hit?.kind === 'inbound' && action === 'collect' ? ownLegProblems('load', { vehicle, transportType }) : [];
  const countProblems = hit?.kind === 'inbound' && action === 'confirm'
    ? countRows(hit.entry).flatMap((r) => {
      if (!Number.isFinite(r.counted) || r.counted < 0) return [`Line ${r.line_number}: enter the counted quantity.`];
      if (!(r.damaged >= 0) || r.damaged > r.counted) return [`Line ${r.line_number}: damaged cannot exceed what was counted.`];
      return [];
    }) : [];
  const differs = hit?.kind === 'inbound' && action === 'confirm' && countDiffers(countRows(hit.entry));
  const reasonTooLong = reason.trim().length > REJECTION_REASON_MAX;

  return (
    <div className="min-h-screen">
      {header}
      <div className="mx-auto max-w-xl space-y-4 p-4 sm:p-6">
        <Card>
          <CardContent className="space-y-3 pt-6">
            <QrScanButton onScan={onScan} label="Scan the document QR" prompt="Point the camera at the QR on the delivery note" className="w-full h-14 text-base" />
            <div className="flex gap-2">
              <Input
                value={pasted} onChange={(e) => setPasted(e.target.value)}
                placeholder="or paste the QR link" className="h-12" aria-label="QR link"
              />
              <Button variant="outline" className="h-12" disabled={!pasted.trim()} onClick={() => { onScan(pasted); setPasted(''); }}><Search className="h-4 w-4" />Look Up</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {online
                ? <Badge variant="success"><Wifi className="mr-1 h-3 w-3" />Online</Badge>
                : <Badge variant="warning"><WifiOff className="mr-1 h-3 w-3" />Offline</Badge>}
              {index && <span>{index.own.length + index.inbound.length} movements known · as of {formatDate(index.as_of, { withTime: true })}</span>}
            </div>
          </CardContent>
        </Card>

        {outbox.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><WifiOff className="h-5 w-5 text-primary" /> Waiting on This Phone</CardTitle>
              <CardDescription>Recorded while the connection was down. They are filed with AADE as soon as it returns.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {outbox.map((i) => (
                <div key={i.clientToken} className="flex items-center gap-2 text-sm">
                  <span className="flex-1">{i.label} · {formatDate(i.eventTimestamp, { withTime: true })}</span>
                  <Badge variant="warning">{i.eventId ? 'Recorded, Not Filed' : 'Not Sent'}</Badge>
                  {!i.eventId && (
                    <Button size="icon" variant="ghost" aria-label="Delete from phone" onClick={() => discardQueued(i.clientToken)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              <Button variant="outline" className="h-12 w-full" disabled={!online || busy} onClick={() => void flush()}>
                <Send className="h-4 w-4" /> Send Now
              </Button>
            </CardContent>
          </Card>
        )}

        {hit?.kind === 'unknown' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {fetching ? <Loader2 className="h-5 w-5 text-primary animate-spin" /> : null}
                {fetching ? 'Fetching from myAADE' : 'Not in Your Records'}
              </CardTitle>
              <CardDescription>
                {!hit.isAade
                  ? 'This QR is not an AADE link. It is probably the invoicing provider’s own page; find the document in Warehouse → Inbound.'
                  : fetching
                    ? 'Asking AADE for this movement under your ΑΦΜ.'
                    : fetchError ?? (online
                      ? 'This AADE movement has not arrived from myDATA yet.'
                      : 'This AADE movement has not arrived from myDATA yet. Connect, then fetch it.')}
              </CardDescription>
            </CardHeader>
            {hit.isAade && !fetching && (
              <CardContent>
                <Button variant="outline" className="h-12 w-full" disabled={!online} onClick={() => void fetchFromAade(hit.raw)}>
                  <CloudDownload className="h-4 w-4" /> Fetch It from myAADE
                </Button>
              </CardContent>
            )}
          </Card>
        )}

        {hit?.kind === 'group' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-primary" /> Group of {hit.members.length} Movements</CardTitle>
              <CardDescription>
                One AADE QR for several delivery notes{hit.expiresAt ? ` · valid until ${formatDate(hit.expiresAt, { withTime: true })}` : ''}.
                Each movement is answered on its own.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {hit.members.map((m) => (
                <div key={m.qrUrl} className="flex items-center gap-2 rounded-sm border border-hairline p-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{m.entry?.label ?? 'Not in your records'}</div>
                    <div className="truncate text-xs text-muted-foreground">{m.entry?.counterparty ?? '—'}</div>
                  </div>
                  {m.entry?.kind === 'inbound' && (
                    <Badge variant={RECEIPT_STATE_TONE[m.entry.receipt.state]}>{RECEIPT_STATE_LABEL[m.entry.receipt.state]}</Badge>
                  )}
                  {m.entry?.kind === 'own' && <Badge variant="neutral">{movementStatusLabel(m.entry.lifecycle.status_code)}</Badge>}
                  {m.entry && (
                    <Button size="sm" variant="ghost" className="h-10" onClick={() => show(m.entry!.kind === 'own'
                      ? { kind: 'own', entry: m.entry as Extract<ScanResolution, { kind: 'own' }>['entry'] }
                      : { kind: 'inbound', entry: m.entry as InboundMovementEntry })}><ArrowRight className="h-4 w-4" />Open</Button>
                  )}
                </div>
              ))}
              <GroupOwnLegs
                members={hit.members} workspaceId={ws}
                onDone={(a, done) => {
                  setHit(null);
                  setOutbox(movementScanService.outbox(ws));
                  if (a === 'deliver' && done.length) {
                    setFollowUp({ kind: 'proof', noteIds: done.map((e) => e.id), label: `${done.length} deliveries`, outcome: 'delivered' });
                  }
                  void refreshIndex();
                }}
              />
              {confirmableMembers(hit.members).length > 0 && (
                <Button className="h-12 w-full" disabled={busy || !online} onClick={() => void confirmAll(confirmableMembers(hit.members))}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
                  Everything Arrived ({confirmableMembers(hit.members).length})
                </Button>
              )}
              <p className="text-xs text-muted-foreground">“Everything arrived” records every line as counted in full. If anything is short or damaged, open that movement and count it.</p>
            </CardContent>
          </Card>
        )}

        {hit?.kind === 'own' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Truck className="h-5 w-5 text-primary" /> {hit.entry.label ?? 'Our Movement'}</CardTitle>
              <CardDescription>
                {[hit.entry.counterparty, hit.entry.ship_to].filter(Boolean).join(' · ') || 'Our delivery note'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2 text-sm">
                State <Badge variant="neutral">{movementStatusLabel(hit.entry.lifecycle.status_code)}</Badge>
              </div>
              {!action && (
                ownScanActions(hit.entry.lifecycle, hit.entry.transported_by).length ? (
                  <div className="grid grid-cols-1 gap-2">
                    {ownScanActions(hit.entry.lifecycle, hit.entry.transported_by).map((a) => (
                      <Button key={a} variant="outline" className="h-14 text-base" onClick={() => setAction(a)}>
                        {a === 'load' ? <><Truck className="h-5 w-5" />Loaded on the Vehicle</> : <><PackageCheck className="h-5 w-5" />Delivered</>}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {hit.entry.transported_by === 'carrier'
                      ? 'A carrier takes this one, so the carrier records loading and delivery with AADE. If your own vehicle takes it, change Transported By in Warehouse → Dispatch → Lifecycle.'
                      : 'Nothing can be recorded against this movement in its current state.'}
                  </p>
                )
              )}
              {!action && [5, 7, 8].includes(hit.entry.lifecycle.status_code) && (
                <Button variant="outline" className="h-12 w-full" disabled={!online} onClick={() => {
                  const e = hit.entry;
                  setFollowUp({
                    kind: 'proof', noteIds: [e.id], label: e.label ?? 'Movement',
                    outcome: e.lifecycle.carrier_failed ? 'failed' : e.lifecycle.carrier_partial ? 'partial' : 'delivered',
                  });
                  setHit(null);
                }}><Camera className="h-4 w-4" />Add Proof of Delivery</Button>
              )}

              {action === 'load' && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="scan-vehicle" className="text-xs">Vehicle Plate</Label>
                    <Input id="scan-vehicle" className="h-12 text-base" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="scan-vehicle-type" className="text-xs">Vehicle Type</Label>
                    <select id="scan-vehicle-type" className={selectClass} value={transportType} onChange={(e) => setTransportType(Number(e.target.value))}>
                      {MYDATA_TRANSPORT_TYPES.map((t) => <option key={t.code} value={t.code}>{t.en}</option>)}
                    </select>
                  </div>
                </div>
              )}

              {action === 'deliver' && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="scan-outcome" className="text-xs">What Was Delivered</Label>
                    <select id="scan-outcome" className={selectClass} value={outcome} onChange={(e) => setOutcome(e.target.value as 'FULL' | 'PARTIAL' | 'NONE')}>
                      <option value="FULL">Everything</option>
                      <option value="PARTIAL">Part of the load</option>
                      <option value="NONE">Nothing</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={noRecipient} onCheckedChange={(v) => setNoRecipient(v === true)} />
                    Delivered without the recipient present
                  </label>
                  {outcome === 'PARTIAL' && (
                    <div className="space-y-2">
                      <span className="font-semibold text-foreground text-xs">Packages Delivered</span>
                      {packaging.map((p, i) => (
                        <div key={i} className="space-y-1 rounded-sm border border-hairline p-4">
                          <div className="flex gap-2">
                            <select
                              aria-label="Package type" className={selectClass} value={p.packagingType}
                              onChange={(e) => setPackaging((rows) => rows.map((r, j) => (j === i ? { ...r, packagingType: Number(e.target.value) } : r)))}
                            >
                              {MYDATA_PACKAGING_TYPES.map((t) => <option key={t.code} value={t.code}>{t.en}</option>)}
                            </select>
                            <Input
                              aria-label="Count" type="number" inputMode="numeric" min={1} className="h-12 w-24 text-base" value={p.quantity}
                              onChange={(e) => setPackaging((rows) => rows.map((r, j) => (j === i ? { ...r, quantity: Number(e.target.value) } : r)))}
                            />
                            <Button size="icon" variant="ghost" className="h-12 w-12" aria-label="Remove"
                              onClick={() => setPackaging((rows) => rows.filter((_, j) => j !== i))}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                          {p.packagingType === MYDATA_PACKAGING_TYPE_OTHER && (
                            <Input
                              aria-label="Package type name" className="h-12 text-base" value={p.otherPackagingTypeTitle ?? ''}
                              onChange={(e) => setPackaging((rows) => rows.map((r, j) => (j === i ? { ...r, otherPackagingTypeTitle: e.target.value } : r)))}
                            />
                          )}
                        </div>
                      ))}
                      <Button variant="ghost" className="h-12 w-full" onClick={() => setPackaging((rows) => [...rows, { packagingType: 1, quantity: 1 }])}>
                        <Plus className="h-4 w-4" /> Add a Package Line
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {action && (
                <div className="space-y-2">
                  {problems.map((p) => <p key={p} className="text-xs text-destructive">{p}</p>)}
                  <p className="text-xs text-muted-foreground">This files with AADE under your ΑΦΜ and cannot be withdrawn once filed.</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" className="h-12" onClick={resetForm}>Cancel</Button>
                    <Button className="h-12" disabled={busy || problems.length > 0} onClick={() => void file()}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}File with AADE
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {hit?.kind === 'inbound' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><PackageCheck className="h-5 w-5 text-primary" /> {hit.entry.label ?? 'Supplier Movement'}</CardTitle>
              <CardDescription>
                {hit.entry.counterparty ?? 'Supplier'} · {countOf(hit.entry.line_count, 'line')} · issued {formatDate(hit.entry.issue_date)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2 text-sm">
                {hit.entry.cancelled
                  ? <Badge variant="neutral">Cancelled by Supplier</Badge>
                  : <Badge variant={RECEIPT_STATE_TONE[hit.entry.receipt.state]}>{RECEIPT_STATE_LABEL[hit.entry.receipt.state]}</Badge>}
                {hit.entry.receipt.mark && <span className="text-xs text-muted-foreground">MARK {hit.entry.receipt.mark}</span>}
                {hit.entry.collection && (
                  <Badge variant={COLLECTION_TONE[hit.entry.collection.state]}>
                    {COLLECTION_LABEL[hit.entry.collection.state]}
                  </Badge>
                )}
              </div>
              {!action && (() => {
                const acts = receiptActions({ cancelled: hit.entry.cancelled, has_qr: true, mark: hit.entry.mark, receipt: hit.entry.receipt });
                const leg = hit.entry.collection;
                if (leg && !hit.entry.cancelled && collectionBlocksReceipt(leg)) {
                  return (
                    <div className="space-y-2">
                      {leg.transmission_error && <p className="text-xs text-destructive">{leg.transmission_error}</p>}
                      <p className="text-sm">
                        {leg.state === 'filing' ? 'The collection is being filed with AADE right now.'
                          : 'The collection is not settled with AADE. Settle it first; the receipt comes after it.'}
                      </p>
                      {legButtons(hit.entry, leg.event_id, 'Collection', collectionActions(leg))}
                    </div>
                  );
                }
                const receipt = hit.entry.receipt;
                if (receipt.event_id && (acts.includes('file') || acts.includes('check'))) {
                  return (
                    <div className="space-y-2">
                      {receipt.transmission_error && <p className="text-xs text-destructive">{receipt.transmission_error}</p>}
                      {legButtons(hit.entry, receipt.event_id, receipt.event_type === 'Rejection' ? 'Rejection' : 'Receipt',
                        acts.filter((a): a is 'file' | 'discard' | 'check' => a !== 'confirm' && a !== 'reject'))}
                    </div>
                  );
                }
                if (acts.includes('confirm')) {
                  const entry = hit.entry;
                  return (
                    <div className="grid grid-cols-1 gap-2">
                      {canCollect(entry) && (
                        <Button variant="outline" className="h-14 text-base" onClick={() => setAction('collect')}>
                          <Truck className="h-5 w-5" />Our Vehicle Is Collecting It
                        </Button>
                      )}
                      <Button variant="outline" className="h-14 text-base" onClick={() => openConfirm(entry)}>
                        <PackageCheck className="h-5 w-5" />Count and Confirm Receipt
                      </Button>
                      <Button variant="ghost" className="h-12" onClick={() => setAction('reject')}><Ban className="h-4 w-4" />Reject the Delivery</Button>
                    </div>
                  );
                }
                return (
                  <p className="text-sm text-muted-foreground">
                    {hit.entry.receipt.state === 'confirmed' ? 'The receipt is filed. Put the goods in stock below.' : 'Nothing is left to file on this movement.'}
                  </p>
                );
              })()}
              {online && action !== 'collect' && !hit.entry.cancelled && (
                <EvidencePhotos subject="inbound_document" subjectId={hit.entry.id} workspaceId={ws} canAdd size="lg" />
              )}
              {action === 'collect' && (
                <div className="space-y-3">
                  <p className="text-sm">
                    Our own vehicle picks these goods up, so we are the carrier: AADE expects us to register the transfer
                    before the goods move.
                  </p>
                  <div className="space-y-1">
                    <Label htmlFor="scan-collect-vehicle" className="text-xs">Vehicle Plate</Label>
                    <Input id="scan-collect-vehicle" className="h-12 text-base" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="scan-collect-type" className="text-xs">Vehicle Type</Label>
                    <select id="scan-collect-type" className={selectClass} value={transportType} onChange={(e) => setTransportType(Number(e.target.value))}>
                      {MYDATA_TRANSPORT_TYPES.map((t) => <option key={t.code} value={t.code}>{t.en}</option>)}
                    </select>
                  </div>
                </div>
              )}
              {action === 'confirm' && (
                <div className="space-y-3">
                  {(hit.entry.lines ?? []).length === 0 ? (
                    <p className="text-sm text-muted-foreground">The lines of this movement are not on the phone; it is confirmed without a count.</p>
                  ) : (hit.entry.lines ?? []).filter((l) => l.line_number != null).map((l) => {
                    const n = l.line_number as number;
                    const c = counts[n] ?? { counted: '', damaged: '0' };
                    const set = (patch: Partial<typeof c>) => setCounts((all) => ({ ...all, [n]: { ...c, ...patch } }));
                    return (
                      <div key={n} className="space-y-2 rounded-sm border border-hairline p-4">
                        <div className="text-sm font-medium">{l.item_description ?? l.item_code ?? `Line ${n}`}</div>
                        <div className="text-xs text-muted-foreground">
                          {l.item_code ? `${l.item_code} · ` : ''}Expected {l.quantity ?? '—'}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label htmlFor={`count-${n}`} className="text-xs">Counted</Label>
                            <Input id={`count-${n}`} type="number" inputMode="decimal" min={0} className="h-12 text-base"
                              value={c.counted} onChange={(e) => set({ counted: e.target.value })} />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`damaged-${n}`} className="text-xs">Damaged</Label>
                            <Input id={`damaged-${n}`} type="number" inputMode="decimal" min={0} className="h-12 text-base"
                              value={c.damaged} onChange={(e) => set({ damaged: e.target.value })} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {countProblems.map((p) => <p key={p} className="text-xs text-destructive">{p}</p>)}
                  <p className="text-sm">
                    {differs
                      ? 'The count differs from the document. AADE is told the delivery was received (a receiver confirms or rejects the whole movement); the difference is kept, and finance has 15 days to file a receiving note for it from Warehouse → Inbound.'
                      : 'This files with AADE, under your ΑΦΜ, that the goods arrived in full.'}
                  </p>
                </div>
              )}
              {action === 'reject' && (
                <div className="space-y-1">
                  <Label htmlFor="scan-reason" className="text-xs">Reason (the supplier sees it)</Label>
                  <Textarea id="scan-reason" rows={3} className="text-base" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <div className={reasonTooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                    {reason.trim().length}/{REJECTION_REASON_MAX}
                  </div>
                </div>
              )}
              {(action === 'confirm' || action === 'reject' || action === 'collect') && (
                <div className="space-y-2">
                  {problems.map((p) => <p key={p} className="text-xs text-destructive">{p}</p>)}
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" className="h-12" onClick={resetForm}>Cancel</Button>
                    <Button
                      className="h-12" variant={action === 'reject' ? 'destructive' : 'default'}
                      disabled={busy || problems.length > 0 || countProblems.length > 0
                        || (action === 'reject' && (!reason.trim() || reasonTooLong))}
                      onClick={() => void file()}
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      {action === 'confirm' ? 'File the Receipt' : action === 'collect' ? 'File the Collection' : 'File the Rejection'}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {online && hit?.kind === 'inbound' && hit.entry.receipt.state === 'confirmed' && (
          <StockProposalCard key={hit.entry.id} docId={hit.entry.id} label={hit.entry.label ?? 'Supplier movement'} onClose={() => setHit(null)} />
        )}
        {followUp?.kind === 'stock' && (
          <StockProposalCard key={followUp.docId} docId={followUp.docId} label={followUp.label} onClose={() => setFollowUp(null)} />
        )}
        {followUp?.kind === 'proof' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><PackageCheck className="h-5 w-5 text-primary" /> Proof of Delivery</CardTitle>
              <CardDescription>{followUp.label}. Kept in your records; it is not sent to AADE.</CardDescription>
            </CardHeader>
            <CardContent>
              <ProofOfDeliveryForm
                key={followUp.noteIds.join()} noteIds={followUp.noteIds} workspaceId={ws}
                initialOutcome={followUp.outcome} onDone={() => setFollowUp(null)}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
