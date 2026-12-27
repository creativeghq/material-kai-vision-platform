/**
 * Απογραφή — the year-end stocktake as a legal record (#452).
 *
 * Ν.4308/2014 άρθρο 4 §4 fixes the content and §5 makes third-party stock quantity-only: valuing
 * consigned goods puts somebody else's inventory on our balance sheet.
 */
import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Boxes, ClipboardList, Loader2, PackagePlus, Plus, ScrollText, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import {
  greekComplianceService, MEASUREMENT_LABEL, rollForwardIncomplete,
  type ApografiRecord, type ApografiLine, type RollForward,
} from '@/modules/finance/services/greekComplianceService';
import { figure } from '../figure';
import { StockList } from './StockList';

const STATUS_LABEL: Record<ApografiRecord['status'], string> = { draft: 'Draft', final: 'Final', transmitted: 'Transmitted' };
const KIND_LABEL: Record<ApografiRecord['kind'], string> = { opening: 'Opening', closing: 'Closing' };

const RECORD_FIELDS: HubTableField<ApografiRecord>[] = [
  { id: 'year', sortValue: (r) => r.fiscal_year },
  { id: 'counted', sortValue: (r) => r.counted_on },
  { id: 'reference', sortValue: (r) => r.reference_date },
  { id: 'status', filterValue: (r) => STATUS_LABEL[r.status], filterLabel: 'Status' },
];
const LINE_FIELDS: HubTableField<ApografiLine>[] = [
  { id: 'item', sortValue: (l) => l.description, searchText: (l) => l.description },
  { id: 'quantity', sortValue: (l) => l.quantity },
  { id: 'how', filterValue: (l) => MEASUREMENT_LABEL[l.measurement_method], filterLabel: 'How' },
  { id: 'total', sortValue: (l) => l.total_value },
];

const messageOf = (err: unknown) => (err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err));

export const ApografiPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [records, setRecords] = useState<ApografiRecord[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [lines, setLines] = useState<ApografiLine[] | null>(null);
  const [linesFailed, setLinesFailed] = useState(false);
  const [roll, setRoll] = useState<RollForward | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraft] = useState({
    countedOn: todayLocalISO(),
    referenceDate: `${new Date().getFullYear()}-12-31`,
  });

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      setRecords(await greekComplianceService.apografiRecords(workspaceId));
      setFailed(false);
    } catch {
      setRecords([]); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const open = async (id: string) => {
    setOpenId(id); setLines(null); setLinesFailed(false); setRoll(null);
    try {
      const [ls, r] = await Promise.all([
        greekComplianceService.apografiLines(id),
        greekComplianceService.rollForward(id),
      ]);
      setLines(ls); setRoll(r);
    } catch { setLines([]); setLinesFailed(true); }
  };

  const fill = async (id: string) => {
    setBusy(true);
    try {
      const n = await greekComplianceService.fillApografiFromStock(workspaceId, id);
      toast(n > 0
        ? { title: `${countOf(n, 'item')} copied from stock`, description: 'Quantities are what the platform has now. Stock was not changed.' }
        : { title: 'The platform has no stock to copy', description: 'Approve supplier lines or import opening stock in Inventory first.' });
    } catch (err: unknown) {
      toast({ title: 'Could not fill it from stock', description: messageOf(err), variant: 'destructive' });
    } finally { setBusy(false); }
    await open(id);
  };

  const create = async () => {
    setBusy(true);
    let id: string;
    try {
      id = await greekComplianceService.openApografi({
        workspaceId,
        countedOn: draft.countedOn,
        referenceDate: draft.referenceDate,
        fiscalYear: Number(draft.referenceDate.slice(0, 4)),
      });
    } catch (err: unknown) {
      toast({ title: 'Could not open the stocktake', description: messageOf(err), variant: 'destructive' });
      setBusy(false);
      return;
    }
    setNewOpen(false);
    await load();
    await fill(id);
  };

  const current = records.find((r) => r.id === openId);
  const newButton = <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" />Open stocktake</Button>;

  if (current) {
    const known = lines !== null && !linesFailed;
    const all = lines ?? [];
    const valued = all.filter((l) => !l.is_third_party && l.total_value != null).length;
    const fillButton = <Button size="sm" disabled={busy} onClick={() => void fill(current.id)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}Fill from stock</Button>;
    const lineColumns: HubColumn<ApografiLine>[] = [
      { id: 'item', header: 'Item', cell: (l) => <>{l.description}{l.is_third_party && <Badge variant="info" className="ml-2">Third Party</Badge>}</> },
      { id: 'how', header: 'How', cell: (l) => MEASUREMENT_LABEL[l.measurement_method] },
      { id: 'quantity', header: 'Quantity', align: 'right', cell: (l) => (
        <span className="tabular-nums">
          {l.quantity} {l.unit}
          {l.secondary_quantity != null && <span className="block text-xs text-muted-foreground">{l.secondary_quantity} {l.secondary_unit}</span>}
        </span>
      ) },
      // §5: consigned goods take no unit valuation at all, which is not the same as nobody typing one.
      { id: 'unit', header: 'Unit Value', align: 'right', cell: (l) => (l.is_third_party ? 'not ours to value' : l.unit_value ?? <HubCellEmpty />) },
      { id: 'total', header: 'Total', align: 'right', cell: (l) => (l.is_third_party ? <HubCellEmpty /> : l.total_value ?? <HubCellEmpty />) },
    ];
    return (
      <div className="space-y-6">
        <Button size="sm" variant="ghost" onClick={() => setOpenId(null)}><ArrowLeft className="h-4 w-4" />All stocktakes</Button>
        <HubLead
          lead={{ label: `Items in ${current.fiscal_year} ${KIND_LABEL[current.kind]}`, icon: ScrollText, value: figure(all.length, known) }}
          figures={[
            { label: 'Status', value: STATUS_LABEL[current.status] },
            { label: 'Counted On', value: formatDate(current.counted_on) },
            { label: 'Reference Date', value: formatDate(current.reference_date) },
            { label: 'With a Value', value: figure(valued, known), tone: known && valued < all.filter((l) => !l.is_third_party).length ? 'attention' : 'default' },
          ]}
        />
        {roll && <p className={`text-sm ${rollForwardIncomplete(roll) ? 'text-primary' : 'text-muted-foreground'}`}>{roll.reason}</p>}
        <StockList
          rows={all} rowId={(l) => l.id} columns={lineColumns} fields={LINE_FIELDS} noun="items" loading={lines === null || busy}
          failed={linesFailed ? 'The items could not be read just now. That is not a statement that the stocktake is empty.' : null}
          onRetry={() => void open(current.id)}
          empty={current.status === 'draft' ? {
            icon: Boxes, title: 'No items yet', description: 'Copy what the platform has in stock now, in every warehouse. Stock is not changed.', action: fillButton,
          } : {
            icon: Boxes, title: 'No items', description: 'This stocktake was closed without items.',
            action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=inventory"><Boxes className="h-4 w-4" />Open Inventory</Link></Button>,
          }}
        />
      </div>
    );
  }

  const known = !loading && !failed;
  const columns: HubColumn<ApografiRecord>[] = [
    { id: 'year', header: 'Fiscal Year', cell: (r) => `${r.fiscal_year} ${KIND_LABEL[r.kind]}` },
    { id: 'counted', header: 'Counted On', cell: (r) => formatDate(r.counted_on) },
    { id: 'reference', header: 'Reference Date', cell: (r) => formatDate(r.reference_date) },
    { id: 'status', header: 'Status', cell: (r) => <Badge variant={r.status === 'transmitted' ? 'success' : 'neutral'}>{STATUS_LABEL[r.status]}</Badge> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
      <Button size="sm" variant="outline" onClick={() => void open(r.id)}><ClipboardList className="h-4 w-4" />Open</Button>
    ) },
  ];

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Απογραφή', icon: ScrollText, value: figure(records.length, known),
          note: 'Year-end stocktakes: a legal record and a myDATA submission. Άρθρο 6 §2 lets the count date differ from the reference date.',
        }}
        figures={[
          { label: 'Drafts', value: figure(records.filter((r) => r.status === 'draft').length, known) },
          { label: 'Transmitted', value: figure(records.filter((r) => r.status === 'transmitted').length, known) },
        ]}
      />
      <StockList
        rows={records} rowId={(r) => r.id} columns={columns} fields={RECORD_FIELDS} noun="stocktakes" loading={loading}
        failed={failed ? 'The stocktakes could not be read just now. That is not a statement that none exist.' : null}
        onRetry={() => void load()}
        actions={records.length > 0 && newButton}
        empty={{
          icon: ScrollText, title: 'No stocktake on record',
          description: 'It opens filled with what the platform has in stock. Closing stock reaches AADE as category2_14 / E3_104.',
          action: newButton,
        }}
      />
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Open Stocktake</DialogTitle>
            <DialogDescription>It opens filled with the quantities the platform has now, in every warehouse. Stock is not changed.</DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Counted On" htmlFor="apo-counted">
              <Input id="apo-counted" type="date" value={draft.countedOn} onChange={(e) => setDraft((d) => ({ ...d, countedOn: e.target.value }))} />
            </FormField>
            <FormField label="Reference Date" htmlFor="apo-ref">
              <Input id="apo-ref" type="date" value={draft.referenceDate} onChange={(e) => setDraft((d) => ({ ...d, referenceDate: e.target.value }))} />
            </FormField>
          </FormGrid>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setNewOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button disabled={busy || !draft.countedOn || !draft.referenceDate} onClick={() => void create()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Open stocktake
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
