import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, Loader2, RefreshCw, FilePlus, List, PackageCheck } from 'lucide-react';
import { HubCellEmpty, HubLead, HubSegmented, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import { deliveryNoteUrl } from '@/modules/finance/routes';
import { EvidencePhotos } from './EvidencePhotos';
import { inboundMovementService } from '../services/inboundMovementService';
import { daysLeft, differingLines, type ReceiptDifference } from '../inboundReceiptRules';

const fmt = (n: number | null) => (n == null ? '—' : String(Number(n)));

const noteState = (d: ReceiptDifference) => (!d.receiving_note ? 'none' : d.receiving_note.filed ? 'filed' : 'draft');

const FIELDS: HubTableField<ReceiptDifference>[] = [
  { id: 'supplier', sortValue: (d) => d.supplier, filterValue: (d) => d.supplier, filterLabel: 'Supplier',
    searchText: (d) => `${d.supplier ?? ''} ${d.document ?? ''} ${differingLines(d).map((l) => l.description ?? l.item_code ?? '').join(' ')}` },
  { id: 'deadline', sortValue: (d) => d.deadline_at },
  { id: 'note', filterValue: noteState, filterLabel: 'Receiving Note',
    filterOptionLabel: (v) => ({ none: 'Not Drafted', draft: 'Draft', filed: 'Filed' }[v] ?? v) },
];

export const ReceivingDifferencesPanel: React.FC<{ workspaceId: string; canFile: boolean }> = ({ workspaceId, canFile }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [openOnly, setOpenOnly] = useState(true);
  const [rows, setRows] = useState<ReceiptDifference[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    try { setRows(await inboundMovementService.differences(workspaceId, openOnly)); setFailed(null); }
    catch (e) { setRows([]); setFailed((e as Error).message); toast({ title: 'Could not load differences', description: (e as Error).message, variant: 'destructive' }); }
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

  const columns: HubColumn<ReceiptDifference>[] = [
    { id: 'supplier', header: 'Supplier', cell: (d) => (
      <>
        <div className="font-medium">{d.supplier ?? '—'}</div>
        {d.payment_held && <Badge variant="warning" className="mt-0.5">Payment Held</Badge>}
      </>
    ) },
    { id: 'document', header: 'Document', cell: (d) => d.document ?? <HubCellEmpty /> },
    { id: 'lines', header: 'Lines', cell: (d) => (
      <div className="min-w-[14rem] text-xs">
        {differingLines(d).map((l) => (
          <div key={l.line_number}>
            {l.description ?? l.item_code ?? `Line ${l.line_number}`}: expected {fmt(l.expected)}, good {fmt(l.good)}
            {l.damaged > 0 ? `, ${fmt(l.damaged)} damaged` : ''}
          </div>
        ))}
        <EvidencePhotos subject="inbound_document" subjectId={d.inbound_document_id} workspaceId={workspaceId} canAdd />
      </div>
    ) },
    { id: 'deadline', header: 'Deadline', cell: (d) => {
      const left = daysLeft(d.deadline_at);
      return (
        <>
          <div>{formatDate(d.deadline_at)}</div>
          {!d.receiving_note?.filed && (
            <Badge variant={left <= 3 ? 'error' : left <= 7 ? 'warning' : 'neutral'}>{left < 0 ? `${-left} days late` : `${left} days left`}</Badge>
          )}
        </>
      );
    } },
    { id: 'note', header: 'Receiving Note', cell: (d) => (d.receiving_note ? (
      <Link className="hover:underline" to={deliveryNoteUrl(d.receiving_note.id)}>
        {d.receiving_note.number ?? 'Draft'} · {d.receiving_note.filed ? 'Filed' : humanizeLabel(d.receiving_note.status)}
      </Link>
    ) : <HubCellEmpty />) },
    { id: 'claim', header: 'Claim', cell: (d) => (d.supplier_claim ? <Badge variant="neutral">{humanizeLabel(d.supplier_claim.status)}</Badge> : <HubCellEmpty />) },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (d) => (canFile ? (
      <div className="flex justify-end gap-1">
        {busy === d.inbound_document_id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        {!d.receiving_note && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void openNote(d)}><FilePlus className="h-4 w-4" />Draft receiving note</Button>
        )}
        {!d.supplier_claim && (
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void openClaim(d)}><FilePlus className="h-4 w-4" />Draft claim</Button>
        )}
      </div>
    ) : <span className="text-xs text-muted-foreground">Finance files these</span>) },
  ];

  const known = rows !== null && !failed;
  const all = rows ?? [];
  const dueSoon = all.filter((d) => !d.receiving_note?.filed && daysLeft(d.deadline_at) <= 7).length;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: openOnly ? 'Open Differences' : 'All Differences', icon: ClipboardList, value: figure(all.length, known),
          note: 'What was counted and did not match the supplier’s document. It is stated on a receiving note within 15 days of the receipt.',
        }}
        figures={[
          { label: 'Due Within 7 Days', value: figure(dueSoon, known), tone: known && dueSoon > 0 ? 'attention' : 'default' },
          { label: 'Payment Held', value: figure(all.filter((d) => d.payment_held).length, known), note: 'Until the difference is settled' },
          { label: 'Without A Receiving Note', value: figure(all.filter((d) => !d.receiving_note).length, known) },
        ]}
      />
      <StockList
        key={openOnly ? 'open' : 'all'}
        rows={all} rowId={(d) => d.receipt_id} columns={columns} fields={FIELDS} noun="differences" loading={rows === null}
        failed={failed ? `${failed}. This is not a statement that everything matched.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Supplier, document or item"
        leading={<HubSegmented aria-label="Which differences" value={openOnly ? 'open' : 'all'} onChange={(v) => setOpenOnly(v === 'open')} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />}
        actions={<Button size="icon" variant="ghost" aria-label="Reload" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>}
        empty={{
          icon: ClipboardList, title: openOnly ? 'No open differences' : 'No differences recorded',
          description: 'Differences appear here when a counted delivery does not match the supplier’s document.',
          action: openOnly
            ? <Button size="sm" variant="outline" onClick={() => setOpenOnly(false)}><List className="h-4 w-4" />Show all</Button>
            : <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=supplier"><PackageCheck className="h-4 w-4" />Open supplier movements</Link></Button>,
        }}
      />
    </div>
  );
};
