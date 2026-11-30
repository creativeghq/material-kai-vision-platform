import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, PackageCheck, RefreshCw, Truck } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { inboundMovementService } from '../services/inboundMovementService';
import {
  RECEIPT_STATE_LABEL, RECEIPT_STATE_TONE, REJECTION_REASON_MAX, documentLabel, receiptActions,
  type InboundMovement,
} from '../inboundReceiptRules';

type Ask = { kind: 'confirm' | 'reject'; movement: InboundMovement } | null;

/** Supplier movements we receive: the warehouse confirms or rejects each one with AADE. */
export const InboundMovementsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [scope, setScope] = useState<'awaiting' | 'recent'>('awaiting');
  const [rows, setRows] = useState<InboundMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await inboundMovementService.list(workspaceId, scope)); }
    catch (err: any) { toast({ title: 'Could not load supplier movements', description: err?.message, variant: 'destructive' }); }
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
  };

  const submit = async () => {
    if (!ask) return;
    const m = ask.movement;
    setBusy(m.id);
    try {
      const rec = await inboundMovementService.record(m.id, ask.kind === 'confirm'
        ? { kind: 'confirm' } : { kind: 'reject', reason: reason.trim() });
      setAsk(null);
      setReason('');
      await file(rec.event_id, ask.kind === 'confirm' ? 'Receipt' : 'Rejection');
    } catch (err: any) {
      toast({ title: 'Not filed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const act = async (m: InboundMovement, action: 'file' | 'discard' | 'check') => {
    const eventId = m.receipt.event_id;
    setBusy(m.id);
    try {
      if (action === 'file' && eventId) await file(eventId, m.receipt.event_type === 'Rejection' ? 'Rejection' : 'Receipt');
      if (action === 'discard' && eventId) {
        await inboundMovementService.discard(eventId);
        toast({ title: 'Withdrawn', description: 'Nothing had been filed with AADE.' });
      }
      if (action === 'check') {
        const r = await inboundMovementService.reconcile(m.id);
        toast({
          title: r.resolved.length ? 'AADE holds it' : r.released.length ? 'AADE has no record of it' : 'Nothing to resolve yet',
          description: r.resolved.length ? `MARK ${r.resolved[0].mark}` : r.released.length ? 'It can be filed again.' : 'Try again in a couple of minutes.',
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

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><Truck className="h-4 w-4" /> Supplier Movements</CardTitle>
          <CardDescription>
            From 1/1/2027 every supplier movement we receive is confirmed or rejected with AADE. Count the goods,
            then answer here.
          </CardDescription>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant={scope === 'awaiting' ? 'secondary' : 'ghost'} onClick={() => setScope('awaiting')}>Awaiting</Button>
          <Button size="sm" variant={scope === 'recent' ? 'secondary' : 'ghost'} onClick={() => setScope('recent')}>Last 60 Days</Button>
          <Button size="icon" variant="ghost" onClick={() => void load()} aria-label="Reload"><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={PackageCheck}
            variant={scope === 'awaiting' ? 'filtered' : 'empty'}
            title={scope === 'awaiting' ? 'No supplier movement is waiting for an answer' : 'No supplier movements in the last 60 days'}
            description={scope === 'awaiting'
              ? 'Movements dispatched from 1/1/2027 appear here as they arrive from myDATA.'
              : 'Supplier movement documents arrive with Fetch from myAADE in Finance.'}
            action={scope === 'awaiting'
              ? <Button size="sm" variant="outline" onClick={() => setScope('recent')}>Show the last 60 days</Button>
              : undefined}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Supplier</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Dispatched</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead>Receipt</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => {
                const actions = receiptActions(m);
                const expanded = open === m.id;
                return (
                  <React.Fragment key={m.id}>
                    <TableRow>
                      <TableCell>
                        <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Show lines"
                          onClick={() => setOpen(expanded ? null : m.id)}>
                          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{m.issuer_name ?? '—'}</div>
                        <div className="text-xs text-muted-foreground">{m.issuer_vat ?? ''}</div>
                      </TableCell>
                      <TableCell>
                        <div>{documentLabel(m)}</div>
                        <div className="text-xs text-muted-foreground">{m.doc_type ?? ''}{m.vehicle_number ? ` · ${m.vehicle_number}` : ''}</div>
                      </TableCell>
                      <TableCell>{formatDate(m.dispatch_date ?? m.issue_date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{m.lines.length}</TableCell>
                      <TableCell>
                        {m.cancelled ? <Badge variant="neutral">Cancelled by Supplier</Badge> : (
                          <Badge variant={RECEIPT_STATE_TONE[m.receipt.state]}>{RECEIPT_STATE_LABEL[m.receipt.state]}</Badge>
                        )}
                        {m.receipt.mark && <div className="text-xs text-muted-foreground">MARK {m.receipt.mark}</div>}
                        {m.receipt.state === 'recorded' && m.receipt.transmission_error && (
                          <div className="max-w-xs text-xs text-destructive">{m.receipt.transmission_error}</div>
                        )}
                        {!m.required && m.receipt.state === 'awaiting' && !m.cancelled && (
                          <div className="text-xs text-muted-foreground">Before the mandate; optional</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {busy === m.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                          {actions.includes('confirm') && (
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setAsk({ kind: 'confirm', movement: m })}>Confirm receipt</Button>
                          )}
                          {actions.includes('reject') && (
                            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setReason(''); setAsk({ kind: 'reject', movement: m }); }}>Reject</Button>
                          )}
                          {actions.includes('file') && (
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'file')}>File with AADE</Button>
                          )}
                          {actions.includes('discard') && (
                            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(m, 'discard')}>Withdraw</Button>
                          )}
                          {actions.includes('check') && (
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m, 'check')}>Check with AADE</Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    {expanded && (
                      <TableRow>
                        <TableCell />
                        <TableCell colSpan={6} className="bg-surface-sunken">
                          {m.lines.length === 0 ? <span className="text-xs text-muted-foreground">The document carries no lines.</span> : (
                            <ul className="space-y-0.5 text-xs">
                              {m.lines.map((l, i) => (
                                <li key={i} className="flex gap-3">
                                  <span className="w-28 shrink-0 text-muted-foreground">{l.item_code ?? '—'}</span>
                                  <span className="flex-1">{l.item_description ?? '—'}</span>
                                  <span className="tabular-nums">{l.quantity ?? '—'}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={!!ask} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ask?.kind === 'confirm' ? 'Confirm Receipt with AADE' : 'Reject the Movement'}</DialogTitle>
            <DialogDescription>
              {ask && `${documentLabel(ask.movement)} from ${ask.movement.issuer_name ?? ask.movement.issuer_vat ?? 'the supplier'}, `
                + `${ask.movement.lines.length} line(s).`}
            </DialogDescription>
          </DialogHeader>
          {ask?.kind === 'confirm' ? (
            <p className="text-sm">
              This files with AADE, under your ΑΦΜ, that the goods arrived in full. A filed receipt cannot be withdrawn.
              If something is short or damaged, confirm and raise the difference with the supplier, or reject the whole movement.
            </p>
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
            <Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button>
            <Button
              variant={ask?.kind === 'reject' ? 'destructive' : 'default'}
              disabled={!!busy || (ask?.kind === 'reject' && (!reason.trim() || reasonTooLong))}
              onClick={() => void submit()}
            >
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {ask?.kind === 'confirm' ? 'File the receipt' : 'File the rejection'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
