import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, Loader2, RefreshCw, FilePlus, List } from 'lucide-react';
import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import { deliveryNoteUrl } from '@/modules/finance/routes';
import { EvidencePhotos } from './EvidencePhotos';
import { inboundMovementService } from '../services/inboundMovementService';
import { daysLeft, differingLines, type ReceiptDifference } from '../inboundReceiptRules';

const fmt = (n: number | null) => (n == null ? '—' : String(Number(n)));

export const ReceivingDifferencesPanel: React.FC<{ workspaceId: string; canFile: boolean }> = ({ workspaceId, canFile }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [openOnly, setOpenOnly] = useState(true);
  const [rows, setRows] = useState<ReceiptDifference[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    try { setRows(await inboundMovementService.differences(workspaceId, openOnly)); }
    catch (e) { setRows([]); toast({ title: 'Could not load differences', description: (e as Error).message, variant: 'destructive' }); }
  }, [workspaceId, openOnly, toast]);
  useEffect(() => { void load(); }, [load]);

  const openNote = async (d: ReceiptDifference) => {
    setBusy(d.inbound_document_id);
    try {
      const id = await inboundMovementService.openReceivingNote(d.inbound_document_id);
      toast({ title: 'Receiving note drafted', description: 'Check it and issue it to file it with AADE.' });
      navigate(deliveryNoteUrl(id));
    } catch (e) {
      toast({ title: 'Could not draft the receiving note', description: (e as Error).message, variant: 'destructive' });
      setBusy(null);
    }
  };

  const openClaim = async (d: ReceiptDifference) => {
    setBusy(d.inbound_document_id);
    try {
      await inboundMovementService.openSupplierClaim(d.inbound_document_id);
      toast({ title: 'Supplier claim drafted', description: 'Submit it to the supplier; payment stays held until it is resolved.' });
      await load();
    } catch (e) {
      toast({ title: 'Could not draft the claim', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><ClipboardList className="h-5 w-5 text-primary" /> Receiving Differences</CardTitle>
          <CardDescription>
            What was counted against a supplier&apos;s movement and did not match. A difference is stated on a receiving
            note within 15 days of the receipt.
          </CardDescription>
        </div>
        <div className="flex items-center gap-1">
          <HubSegmented aria-label="Which differences" value={openOnly ? 'open' : 'all'} onChange={(v) => setOpenOnly(v === 'open')} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
          <Button size="icon" variant="ghost" aria-label="Reload" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {rows === null ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={ClipboardList}
            variant={openOnly ? 'filtered' : 'empty'}
            title={openOnly ? 'No open differences' : 'No differences recorded'}
            description="Differences appear here when a counted delivery does not match the supplier's document."
            action={openOnly ? <Button size="sm" variant="outline" onClick={() => setOpenOnly(false)}><List className="h-4 w-4" />Show all</Button> : undefined}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Lines</TableHead>
                <TableHead>Deadline</TableHead>
                <TableHead>Receiving Note</TableHead>
                <TableHead>Claim</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => {
                const left = daysLeft(d.deadline_at);
                return (
                  <TableRow key={d.receipt_id}>
                    <TableCell>
                      <div className="font-medium">{d.supplier ?? '—'}</div>
                      {d.payment_held && <Badge variant="warning" className="mt-0.5">Payment Held</Badge>}
                    </TableCell>
                    <TableCell>{d.document ?? '—'}</TableCell>
                    <TableCell className="text-xs">
                      {differingLines(d).map((l) => (
                        <div key={l.line_number}>
                          {l.description ?? l.item_code ?? `Line ${l.line_number}`}: expected {fmt(l.expected)}, good {fmt(l.good)}
                          {l.damaged > 0 ? `, ${fmt(l.damaged)} damaged` : ''}
                        </div>
                      ))}
                      <EvidencePhotos subject="inbound_document" subjectId={d.inbound_document_id} workspaceId={workspaceId} canAdd />
                    </TableCell>
                    <TableCell>
                      <div>{formatDate(d.deadline_at)}</div>
                      {!d.receiving_note?.filed && (
                        <Badge variant={left <= 3 ? 'error' : left <= 7 ? 'warning' : 'neutral'}>
                          {left < 0 ? `${-left} days late` : `${left} days left`}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {d.receiving_note ? (
                        <Link className="hover:underline" to={deliveryNoteUrl(d.receiving_note.id)}>
                          {d.receiving_note.number ?? 'Draft'} · {d.receiving_note.filed ? 'Filed' : humanizeLabel(d.receiving_note.status)}
                        </Link>
                      ) : '—'}
                    </TableCell>
                    <TableCell>{d.supplier_claim ? <Badge variant="neutral">{humanizeLabel(d.supplier_claim.status)}</Badge> : '—'}</TableCell>
                    <TableCell className="text-right">
                      {canFile ? (
                        <div className="flex justify-end gap-1">
                          {busy === d.inbound_document_id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                          {!d.receiving_note && (
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void openNote(d)}><FilePlus className="h-4 w-4" />Draft receiving note</Button>
                          )}
                          {!d.supplier_claim && (
                            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void openClaim(d)}><FilePlus className="h-4 w-4" />Draft claim</Button>
                          )}
                        </div>
                      ) : <span className="text-xs text-muted-foreground">Finance files these</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};
