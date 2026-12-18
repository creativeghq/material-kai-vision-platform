import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PackageCheck, Plus, ScanLine, Send, Trash2, Truck, Wifi, WifiOff } from 'lucide-react';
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
import {
  ownLegProblems, ownScanActions, resolveScan,
  type OutboxItem, type OwnScanAction, type PackagingRow, type ScanIndex, type ScanResolution,
} from '../movementScanRules';
import { RECEIPT_STATE_LABEL, RECEIPT_STATE_TONE, REJECTION_REASON_MAX, receiptActions } from '../inboundReceiptRules';

const selectClass = 'h-12 w-full rounded-sm border border-hairline bg-background px-2 text-base';
const newToken = () => crypto.randomUUID();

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

  const [action, setAction] = useState<OwnScanAction | 'confirm' | 'reject' | null>(null);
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
    if (r.sent) toast({ title: `${r.sent} waiting leg(s) filed with AADE` });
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
    setAction(null); setOutcome('FULL'); setNoRecipient(false); setPackaging([]); setReason('');
  };

  const onScan = (raw: string) => {
    const r = resolveScan(raw, index);
    resetForm();
    setHit(r);
    if (r.kind === 'own') setVehicle(r.entry.vehicle_number ?? '');
    return true;
  };

  const report = (label: string, r: SubmitOutcome) => {
    if (r.status === 'filed') toast({ title: `${label} filed with AADE`, description: r.mark ? `MARK ${r.mark}` : undefined });
    else if (r.status === 'queued') toast({ title: `${label} kept on this phone`, description: r.reason });
    else toast({ title: r.status === 'refused' ? `${label} not filed` : 'AADE did not give a clear answer', description: r.reason, variant: 'destructive' });
  };

  const file = async () => {
    if (!hit || hit.kind === 'unknown' || !action) return;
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
    } else if (hit.kind === 'inbound' && (action === 'confirm' || action === 'reject')) {
      item = { ...base, kind: 'inbound', inbound: action === 'confirm' ? { kind: 'confirm' } : { kind: 'reject', reason: reason.trim() } };
      what = action === 'confirm' ? 'Receipt' : 'Rejection';
    } else return;
    setBusy(true);
    try {
      report(what, await movementScanService.submit(item));
      setHit(null);
      resetForm();
    } finally {
      setBusy(false);
      setOutbox(movementScanService.outbox(ws));
      await refreshIndex();
    }
  };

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
          <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">
            Recording movements needs the warehouse, accountant, admin or owner role in this workspace.
          </div>
        </div>
      </div>
    );
  }

  const problems = hit?.kind === 'own' && (action === 'load' || action === 'deliver')
    ? ownLegProblems(action, { vehicle, transportType, outcome, packaging }) : [];
  const reasonTooLong = reason.trim().length > REJECTION_REASON_MAX;

  return (
    <div className="min-h-screen">
      {header}
      <div className="mx-auto max-w-xl space-y-4 p-3 sm:p-6">
        <Card>
          <CardContent className="space-y-3 pt-6">
            <QrScanButton onScan={onScan} label="Scan the document QR" prompt="Point the camera at the QR on the delivery note" className="w-full h-14 text-base" />
            <div className="flex gap-2">
              <Input
                value={pasted} onChange={(e) => setPasted(e.target.value)}
                placeholder="or paste the QR link" className="h-12" aria-label="QR link"
              />
              <Button variant="outline" className="h-12" disabled={!pasted.trim()} onClick={() => { onScan(pasted); setPasted(''); }}>Look up</Button>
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
              <CardTitle className="flex items-center gap-2"><WifiOff className="h-4 w-4" /> Waiting on This Phone</CardTitle>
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
                <Send className="mr-2 h-4 w-4" /> Send now
              </Button>
            </CardContent>
          </Card>
        )}

        {hit?.kind === 'unknown' && (
          <Card>
            <CardHeader>
              <CardTitle>Not in Your Records</CardTitle>
              <CardDescription>
                {hit.isAade
                  ? 'This AADE movement is not one of ours and has not arrived from myDATA yet. Ask finance to run Fetch from myAADE, then scan it again.'
                  : 'This QR is not an AADE link. It is probably the invoicing provider’s own page; find the document in Warehouse → Inbound.'}
              </CardDescription>
            </CardHeader>
          </Card>
        )}

        {hit?.kind === 'own' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Truck className="h-4 w-4" /> {hit.entry.label ?? 'Our Movement'}</CardTitle>
              <CardDescription>
                {[hit.entry.counterparty, hit.entry.ship_to].filter(Boolean).join(' · ') || 'Our delivery note'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2 text-sm">
                State <Badge variant="neutral">{movementStatusLabel(hit.entry.lifecycle.status_code)}</Badge>
              </div>
              {!action && (
                ownScanActions(hit.entry.lifecycle).length ? (
                  <div className="grid grid-cols-1 gap-2">
                    {ownScanActions(hit.entry.lifecycle).map((a) => (
                      <Button key={a} variant="outline" className="h-14 text-base" onClick={() => setAction(a)}>
                        {a === 'load' ? <><Truck className="mr-2 h-5 w-5" />Loaded on the vehicle</> : <><PackageCheck className="mr-2 h-5 w-5" />Delivered</>}
                      </Button>
                    ))}
                  </div>
                ) : <p className="text-sm text-muted-foreground">Nothing can be recorded against this movement in its current state.</p>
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
                        <div key={i} className="space-y-1 rounded-sm border border-hairline p-2">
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
                        <Plus className="mr-2 h-4 w-4" /> Add a package line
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
                      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}File with AADE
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
              <CardTitle className="flex items-center gap-2"><PackageCheck className="h-4 w-4" /> {hit.entry.label ?? 'Supplier Movement'}</CardTitle>
              <CardDescription>
                {hit.entry.counterparty ?? 'Supplier'} · {hit.entry.line_count} line(s) · issued {formatDate(hit.entry.issue_date)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2 text-sm">
                {hit.entry.cancelled
                  ? <Badge variant="neutral">Cancelled by Supplier</Badge>
                  : <Badge variant={RECEIPT_STATE_TONE[hit.entry.receipt.state]}>{RECEIPT_STATE_LABEL[hit.entry.receipt.state]}</Badge>}
                {hit.entry.receipt.mark && <span className="text-xs text-muted-foreground">MARK {hit.entry.receipt.mark}</span>}
              </div>
              {!action && (() => {
                const acts = receiptActions({ cancelled: hit.entry.cancelled, has_qr: true, mark: hit.entry.mark, receipt: hit.entry.receipt });
                if (acts.includes('confirm')) {
                  return (
                    <div className="grid grid-cols-1 gap-2">
                      <Button variant="outline" className="h-14 text-base" onClick={() => setAction('confirm')}>
                        <PackageCheck className="mr-2 h-5 w-5" />Everything arrived
                      </Button>
                      <Button variant="ghost" className="h-12" onClick={() => setAction('reject')}>Reject the delivery</Button>
                    </div>
                  );
                }
                return (
                  <p className="text-sm text-muted-foreground">
                    {acts.length ? 'Finish this one in Warehouse → Inbound.' : 'Nothing is left to do on this movement.'}
                  </p>
                );
              })()}
              {action === 'confirm' && (
                <p className="text-sm">
                  This files with AADE, under your ΑΦΜ, that the goods arrived in full. If something is short or damaged,
                  confirm and raise the difference with the supplier, or reject the whole delivery.
                </p>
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
              {(action === 'confirm' || action === 'reject') && (
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" className="h-12" onClick={resetForm}>Cancel</Button>
                  <Button
                    className="h-12" variant={action === 'reject' ? 'destructive' : 'default'}
                    disabled={busy || (action === 'reject' && (!reason.trim() || reasonTooLong))}
                    onClick={() => void file()}
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    {action === 'confirm' ? 'File the receipt' : 'File the rejection'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
