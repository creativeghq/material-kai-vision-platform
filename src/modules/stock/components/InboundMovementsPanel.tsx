import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, PackageCheck, RefreshCw, Truck, Ban, List, PackagePlus, Send, Undo2, X, ScanLine } from 'lucide-react';
import { HubCellEmpty, HubLead, HubSegmented, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Link } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { inboundMovementService } from '../services/inboundMovementService';
import { collectionActions, collectionBlocksReceipt } from '../movementScanRules';
import { EvidencePhotos } from './EvidencePhotos';
import { StockProposalCard } from './StockProposalCard';
import {
  COLLECTION_LABEL, COLLECTION_TONE, RECEIPT_STATE_LABEL, RECEIPT_STATE_TONE, REJECTION_REASON_MAX, countDiffers, documentLabel, receiptActions,
  type InboundMovement,
} from '../inboundReceiptRules';

type Ask = { kind: 'confirm' | 'reject'; movement: InboundMovement } | null;

const stateKey = (m: InboundMovement) => (m.cancelled ? 'cancelled' : m.receipt.state);

const FIELDS: HubTableField<InboundMovement>[] = [
  { id: 'supplier', sortValue: (m) => m.issuer_name, filterValue: (m) => m.issuer_name, filterLabel: 'Supplier',
    searchText: (m) => `${m.issuer_name ?? ''} ${m.issuer_vat ?? ''} ${documentLabel(m)} ${m.vehicle_number ?? ''} ${m.receipt.mark ?? ''}` },
  { id: 'dispatched', sortValue: (m) => m.dispatch_date ?? m.issue_date },
  { id: 'receipt', filterValue: stateKey, filterLabel: 'Receipt',
    filterOptionLabel: (v) => (v === 'cancelled' ? 'Cancelled by Supplier' : RECEIPT_STATE_LABEL[v as keyof typeof RECEIPT_STATE_LABEL] ?? v) },
  { id: 'lines', sortValue: (m) => m.lines.length },
];

/** Supplier movements we receive: the warehouse confirms or rejects each one with AADE. */
export const InboundMovementsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [scope, setScope] = useState<'awaiting' | 'recent'>('awaiting');
  const [rows, setRows] = useState<InboundMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [reason, setReason] = useState('');
  const [stockFor, setStockFor] = useState<InboundMovement | null>(null);
  const [counts, setCounts] = useState<Record<number, { counted: string; damaged: string }>>({});

  const openConfirm = (m: InboundMovement) => {
    setCounts(Object.fromEntries(m.lines.filter((l) => l.line_number != null).map((l) => [
      l.line_number as number, { counted: String(l.quantity ?? ''), damaged: '0' },
    ])));
    setAsk({ kind: 'confirm', movement: m });
  };
  const countRows = (m: InboundMovement) => m.lines.filter((l) => l.line_number != null).map((l) => ({
    line_number: l.line_number as number,
    expected: l.quantity,
    counted: Number(counts[l.line_number as number]?.counted ?? NaN),
    damaged: Number(counts[l.line_number as number]?.damaged || 0),
  }));

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await inboundMovementService.list(workspaceId, scope)); setFailed(null); }
    catch (err: any) { setFailed(err?.message ?? 'unknown error'); toast({ title: 'Could not load supplier movements', description: err?.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, scope, toast]);
  useEffect(() => { void load(); }, [load]);

  const file = async (eventId: string, label: string) => {
    const res = await inboundMovementService.transmit(eventId);
    if (res.ok) {
      toast({ title: `${label} filed with AADE`, description: res.mark ? `MARK ${res.mark}` : undefined });
    } else if (res.outcome === 'refused') {
      toast({ title: 'AADE refused it', description: (res.errors ?? []).join(' · '), variant: 'destructive' });
    } else {
      toast({ title: 'AADE did not give a clear answer', description: `${res.error ?? ''} Check it with AADE before sending again.`, variant: 'destructive' });
    }
    return res.ok;
  };

  const submit = async () => {
    if (!ask) return;
    const m = ask.movement;
    setBusy(m.id);
    try {
      const rec = ask.kind === 'confirm'
        ? await inboundMovementService.confirm(m.id, countRows(m).map((r) => ({
          line_number: r.line_number, counted_qty: r.counted, damaged_qty: r.damaged,
        })))
        : await inboundMovementService.record(m.id, { kind: 'reject', reason: reason.trim() });
      setAsk(null);
      setReason('');
      const filed = await file(rec.event_id, ask.kind === 'confirm' ? 'Receipt' : 'Rejection');
      if (filed && ask.kind === 'confirm') setStockFor(m);
    } catch (err: any) {
      toast({ title: 'Not filed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const act = async (m: InboundMovement, action: 'file' | 'discard' | 'check', leg: 'receipt' | 'collection' = 'receipt') => {
    const eventId = leg === 'collection' ? m.collection?.event_id : m.receipt.event_id;
    setBusy(m.id);
    try {
      if (action === 'file' && eventId) {
        await file(eventId, leg === 'collection' ? 'Collection' : m.receipt.event_type === 'Rejection' ? 'Rejection' : 'Receipt');
      }
      if (action === 'discard' && eventId) {
        await inboundMovementService.discard(eventId);
        toast({ title: 'Withdrawn', description: 'Nothing had been filed with AADE.' });
      }
      if (action === 'check') {
        const r = await inboundMovementService.reconcile(m.id);
        toast({
          title: r.resolved.length ? 'AADE holds it' : r.released.length ? 'AADE has no record of it' : 'Nothing to resolve yet',
          description: r.resolved.length ? `MARK ${r.resolved[0].mark}` : r.released.length ? 'It can be filed again.' : r.note ?? 'Try again in a couple of minutes.',
        });
      }
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const reasonTooLong = reason.trim().length > REJECTION_REASON_MAX;

  const columns: HubColumn<InboundMovement>[] = [
    { id: 'supplier', header: 'Supplier', cell: (m) => {
      const expanded = open === m.id;
      return (
        <div className="min-w-[14rem]">
          <button type="button" className="flex items-start gap-1 text-left font-medium" aria-expanded={expanded} title="Show lines" onClick={() => setOpen(expanded ? null : m.id)}>
            {expanded ? <ChevronDown className="mt-1 h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0" />}
            {m.issuer_name ?? '—'}
          </button>
          <div className="ml-[1.125rem] text-xs text-muted-foreground">{m.issuer_vat ?? ''}</div>
          {expanded && (
            <div className="ml-[1.125rem] mt-2 space-y-2">
              {m.lines.length === 0 ? <span className="text-xs text-muted-foreground">The document carries no lines.</span> : (
                <ul className="space-y-0.5 text-xs">
                  {m.lines.map((l, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="w-24 shrink-0 text-muted-foreground">{l.item_code ?? '—'}</span>
                      <span className="flex-1">{l.item_description ?? '—'}</span>
                      <span className="tabular-nums">{l.quantity ?? '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
              <EvidencePhotos subject="inbound_document" subjectId={m.id} workspaceId={workspaceId} canAdd />
            </div>
          )}
        </div>
      );
    } },
    { id: 'document', header: 'Document', cell: (m) => (
      <>
        <div>{documentLabel(m)}</div>
        <div className="text-xs text-muted-foreground">{[m.doc_type, m.vehicle_number].filter(Boolean).join(' · ')}</div>
      </>
    ) },
    { id: 'dispatched', header: 'Dispatched', cell: (m) => ((m.dispatch_date ?? m.issue_date) ? formatDate(m.dispatch_date ?? m.issue_date) : <HubCellEmpty />) },
    { id: 'lines', header: 'Lines', align: 'right', cell: (m) => m.lines.length },
    { id: 'receipt', header: 'Receipt', cell: (m) => {
      const blocked = !m.cancelled && collectionBlocksReceipt(m.collection);
      return (
        <>
          {m.cancelled ? <Badge variant="neutral">Cancelled by Supplier</Badge> : (
            <Badge variant={RECEIPT_STATE_TONE[m.receipt.state]}>{RECEIPT_STATE_LABEL[m.receipt.state]}</Badge>
          )}
          {m.collection && (
            <div className="mt-1"><Badge variant={COLLECTION_TONE[m.collection.state]}>{COLLECTION_LABEL[m.collection.state]}</Badge></div>
          )}
          {blocked && m.collection?.transmission_error && (
            <div className="max-w-xs text-xs text-destructive">{m.collection.transmission_error}</div>
          )}
          {m.receipt.mark && <div className="text-xs text-muted-foreground">MARK {m.receipt.mark}</div>}
          {m.receipt.state === 'recorded' && m.receipt.transmission_error && (
            <div className="max-w-xs text-xs text-destructive">{m.receipt.transmission_error}</div>
          )}
          {!m.required && m.receipt.state === 'awaiting' && !m.cancelled && (
            <div className="text-xs text-muted-foreground">Before the mandate; optional</div>
          )}
        </>
      );
    } },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (m) => {
      const blocked = !m.cancelled && collectionBlocksReceipt(m.collection);
      const actions = blocked ? [] : receiptActions(m);
      const legActions = blocked ? collectionActions(m.collection) : [];
      return (
        <div className="flex justify-end gap-1">
          {busy === m.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          {legActions.includes('file') && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'file', 'collection')}><Send className="h-4 w-4" />File collection</Button>
          )}
          {legActions.includes('discard') && (
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(m, 'discard', 'collection')}><Undo2 className="h-4 w-4" />Withdraw collection</Button>
          )}
          {legActions.includes('check') && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'check', 'collection')}><RefreshCw className="h-4 w-4" />Check with AADE</Button>
          )}
          {m.receipt.state === 'confirmed' && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setStockFor(m)}><PackagePlus className="h-4 w-4" />Put in stock</Button>
          )}
          {actions.includes('confirm') && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => openConfirm(m)}><PackageCheck className="h-4 w-4" />Confirm receipt</Button>
          )}
          {actions.includes('reject') && (
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setReason(''); setAsk({ kind: 'reject', movement: m }); }}><Ban className="h-4 w-4" />Reject</Button>
          )}
          {actions.includes('file') && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'file')}><Send className="h-4 w-4" />File with AADE</Button>
          )}
          {actions.includes('discard') && (
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(m, 'discard')}><Undo2 className="h-4 w-4" />Withdraw</Button>
          )}
          {actions.includes('check') && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'check')}><RefreshCw className="h-4 w-4" />Check with AADE</Button>
          )}
        </div>
      );
    } },
  ];

  const known = !loading && !failed;
  const awaiting = rows.filter((m) => !m.cancelled && m.receipt.state === 'awaiting').length;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Waiting For An Answer', icon: PackageCheck, value: figure(awaiting, known),
          note: 'From 1/1/2027 every supplier movement we receive is confirmed or rejected with AADE. Count the goods, answer here or on the phone scanner, then put what arrived in stock.',
        }}
        figures={[
          { label: 'Confirmed', value: scope === 'awaiting' ? '—' : figure(rows.filter((m) => m.receipt.state === 'confirmed').length, known), note: scope === 'awaiting' ? 'Shown with the last 60 days' : 'Last 60 days' },
          { label: 'Not Filed Yet', value: figure(rows.filter((m) => m.receipt.state === 'recorded').length, known), note: 'Answered here, not with AADE' },
          { label: 'Suppliers', value: figure(new Set(rows.map((m) => m.issuer_vat ?? m.issuer_name)).size, known) },
        ]}
      />
      <StockList
        key={scope}
        rows={rows} rowId={(m) => m.id} columns={columns} fields={FIELDS} noun="movements" loading={loading}
        failed={failed ? `${failed}. This is not a statement that nothing is waiting.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Supplier, document or plate"
        leading={<HubSegmented aria-label="Which movements" value={scope} onChange={setScope} options={[{ value: 'awaiting', label: 'Awaiting' }, { value: 'recent', label: 'Last 60 Days' }]} />}
        actions={<Button size="icon" variant="ghost" onClick={() => void load()} aria-label="Reload"><RefreshCw className="h-4 w-4" /></Button>}
        empty={scope === 'awaiting' ? {
          icon: PackageCheck, title: 'No supplier movement is waiting for an answer',
          description: 'Movements dispatched from 1/1/2027 appear here as they arrive from myDATA.',
          action: <Button size="sm" variant="outline" onClick={() => setScope('recent')}><List className="h-4 w-4" />Show the last 60 days</Button>,
        } : {
          icon: Truck, title: 'No supplier movements in the last 60 days',
          description: 'Supplier movement documents arrive with Fetch from myAADE in Finance.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="h-4 w-4" />Open the scanner</Link></Button>,
        }}
      />

      <Dialog open={!!stockFor} onOpenChange={(o) => { if (!o) setStockFor(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add the Delivery to Stock</DialogTitle>
            <DialogDescription>Choose the lines to book. Nothing is added until you confirm.</DialogDescription>
          </DialogHeader>
          {stockFor && (
            <StockProposalCard docId={stockFor.id} label={`${documentLabel(stockFor)} from ${stockFor.issuer_name ?? stockFor.issuer_vat ?? 'the supplier'}`}
              onClose={() => setStockFor(null)} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!ask} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ask?.kind === 'confirm' ? 'Confirm Receipt with AADE' : 'Reject the Movement'}</DialogTitle>
            <DialogDescription>
              {ask && `${documentLabel(ask.movement)} from ${ask.movement.issuer_name ?? ask.movement.issuer_vat ?? 'the supplier'}, `
                + `${countOf(ask.movement.lines.length, 'line')}.`}
            </DialogDescription>
          </DialogHeader>
          {ask?.kind === 'confirm' ? (
            <div className="space-y-3">
              {ask.movement.lines.length > 0 && (
                <div className="max-h-72 space-y-1 overflow-y-auto">
                  <div className="grid grid-cols-[1fr_5rem_5rem_5rem] gap-2 text-xs font-semibold text-muted-foreground">
                    <span>Item</span><span className="text-right">Expected</span><span>Counted</span><span>Damaged</span>
                  </div>
                  {ask.movement.lines.filter((l) => l.line_number != null).map((l) => {
                    const n = l.line_number as number;
                    return (
                      <div key={n} className="grid grid-cols-[1fr_5rem_5rem_5rem] items-center gap-2 text-xs">
                        <span className="truncate" title={l.item_description ?? ''}>{l.item_description ?? l.item_code ?? `Line ${n}`}</span>
                        <span className="text-right tabular-nums">{l.quantity ?? '—'}</span>
                        <Input
                          aria-label={`Counted, line ${n}`} type="number" inputMode="decimal" min={0} className="h-8"
                          value={counts[n]?.counted ?? ''}
                          onChange={(e) => setCounts((c) => ({ ...c, [n]: { ...c[n], counted: e.target.value } }))}
                        />
                        <Input
                          aria-label={`Damaged, line ${n}`} type="number" inputMode="decimal" min={0} className="h-8"
                          value={counts[n]?.damaged ?? ''}
                          onChange={(e) => setCounts((c) => ({ ...c, [n]: { ...c[n], damaged: e.target.value } }))}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              {countDiffers(countRows(ask.movement)) ? (
                <p className="text-sm text-[hsl(var(--warning))]">
                  The count differs from the supplier&apos;s document. The receipt is still confirmed with AADE (a receiver
                  cannot confirm in part); the difference goes to Receiving Differences, where finance has 15 days to
                  state it on a receiving note, and the supplier&apos;s invoice is held from payment until it is settled.
                </p>
              ) : (
                <p className="text-sm">
                  This files with AADE, under your ΑΦΜ, that the goods arrived in full. A filed receipt cannot be withdrawn.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <Label htmlFor="reject-reason">Reason (the supplier sees it)</Label>
              <Textarea id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
              <div className={reasonTooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {reason.trim().length}/{REJECTION_REASON_MAX}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)}><X className="h-4 w-4" />Cancel</Button>
            <Button
              variant={ask?.kind === 'reject' ? 'destructive' : 'default'}
              disabled={!!busy || (ask?.kind === 'reject' && (!reason.trim() || reasonTooLong))
                || (ask?.kind === 'confirm' && countRows(ask.movement).some((r) => !(r.counted >= 0) || r.damaged < 0 || r.damaged > r.counted))}
              onClick={() => void submit()}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {ask?.kind === 'confirm' ? 'File the receipt' : 'File the rejection'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
