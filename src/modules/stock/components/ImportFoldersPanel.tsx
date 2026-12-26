/**
 * Import folders — freight, duty and demurrage, apportioned over a container (#422).
 *
 * Weight is the default basis for tile. Allocating by value puts the freight on the light,
 * expensive decor pieces and under-costs the heavy floor tile, which is wrong in the one direction
 * that flatters the cheap lines. A basis that cannot be measured is refused, not swapped.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { humanizeLabel } from '@/utils/humanize';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { ArrowRight, Coins, FolderOpen, Plus, X } from 'lucide-react';
import { HubCellEmpty, HubDataTable, HubLead, HubSection, type HubColumn, type HubTableField } from '@/components/core/hub';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Input } from '@/components/core/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { formatMoney } from '@/modules/finance/services/financeService';
import { parseDecimal } from '@/utils/decimal';

const COST_STAGE_LABEL: Record<string, string> = { forecast: 'Forecast', actual: 'Actual' };
const titleWord = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
import {
  landedCostService, BASIS_LABEL, allocationIsForecast, allocationRefused, onCostVariance,
  type ImportFolder, type FolderCost, type FolderAllocation, type AllocationBasis,
} from '@/modules/stock/services/landedCostService';

const BASES: AllocationBasis[] = ['weight', 'volume', 'value', 'quantity', 'equal'];
const KINDS = ['freight', 'duty', 'customs', 'clearance', 'demurrage', 'insurance', 'handling', 'inland', 'other'];

const FIELDS: HubTableField<ImportFolder>[] = [
  { id: 'reference', sortValue: (f) => f.reference, searchText: (f) => `${f.reference} ${f.container_number ?? ''}` },
  { id: 'container', sortValue: (f) => f.container_number },
  { id: 'status', sortValue: (f) => f.status, filterValue: (f) => f.status, filterLabel: 'Status', filterOptionLabel: (v) => humanizeLabel(v) },
  { id: 'basis', filterValue: (f) => f.allocation_basis, filterLabel: 'Basis', filterOptionLabel: (v) => BASIS_LABEL[v as AllocationBasis] ?? v },
  { id: 'expected', sortValue: (f) => f.expected_arrival },
  { id: 'arrived', sortValue: (f) => f.arrived_on },
];

export const ImportFoldersPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [folders, setFolders] = useState<ImportFolder[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [costs, setCosts] = useState<FolderCost[]>([]);
  const [allocation, setAllocation] = useState<FolderAllocation | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newRef, setNewRef] = useState('');
  const [newBasis, setNewBasis] = useState<AllocationBasis>('weight');
  const [cost, setCost] = useState({ kind: 'freight', stage: 'forecast' as 'forecast' | 'actual', amount: '' });
  const [orders, setOrders] = useState<{ id: string; order_number: string | null; supplier_name: string | null }[]>([]);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [attachId, setAttachId] = useState('');
  const [newOpen, setNewOpen] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [fs, os] = await Promise.all([
        landedCostService.listFolders(workspaceId),
        landedCostService.attachableOrders(workspaceId).then((o) => ({ ok: true, o }), () => ({ ok: false, o: [] as Awaited<ReturnType<typeof landedCostService.attachableOrders>> })),
      ]);
      setFolders(fs); setOrders(os.o); setOrdersFailed(!os.ok); setFailed(false);
    } catch {
      setFolders([]); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const openFolder = async (id: string) => {
    setOpenId(id);
    setFolderError(null);
    try {
      const [c, a] = await Promise.all([
        landedCostService.listCosts(id),
        landedCostService.allocation(id),
      ]);
      setCosts(c); setAllocation(a);
    } catch (err) {
      setCosts([]); setAllocation(null);
      setFolderError((err as Error)?.message ?? 'unknown error');
    }
  };

  const create = async () => {
    if (!newRef.trim()) return;
    setBusy(true);
    try {
      const f = await landedCostService.createFolder({
        workspace_id: workspaceId, reference: newRef.trim(), allocation_basis: newBasis,
      });
      setNewRef('');
      setNewOpen(false);
      await load();
      await openFolder(f.id);
    } catch (err: unknown) {
      toast({
        title: 'Could not create the folder',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const addCost = async () => {
    if (!openId || !cost.amount.trim()) return;
    setBusy(true);
    try {
      await landedCostService.addCost({
        folder_id: openId, kind: cost.kind, stage: cost.stage,
        amount: parseDecimal(cost.amount) ?? NaN, incurred_on: todayLocalISO(),
      });
      setCost((c) => ({ ...c, amount: '' }));
      await openFolder(openId);
    } catch (err: unknown) {
      toast({
        title: 'Could not add the cost',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const attach = async () => {
    if (!openId || !attachId) return;
    setBusy(true);
    try {
      await landedCostService.attachOrder(openId, attachId);
      setAttachId('');
      await openFolder(openId);
    } catch (err: unknown) {
      toast({
        title: 'Could not attach that order',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const variance = onCostVariance(allocation);
  const openFolderRow = folders.find((f) => f.id === openId) ?? null;
  const folderCurrency = openFolderRow?.currency ?? 'EUR';

  const columns: HubColumn<ImportFolder>[] = [
    { id: 'reference', header: 'Reference', cell: (f) => <span className="font-medium">{f.reference}</span> },
    { id: 'container', header: 'Container', cell: (f) => f.container_number ?? <HubCellEmpty /> },
    { id: 'status', header: 'Status', cell: (f) => <Badge variant="neutral">{humanizeLabel(f.status)}</Badge> },
    { id: 'basis', header: 'Basis', cell: (f) => BASIS_LABEL[f.allocation_basis] },
    { id: 'expected', header: 'Expected', cell: (f) => (f.expected_arrival ? formatDate(f.expected_arrival) : <HubCellEmpty />) },
    { id: 'arrived', header: 'Arrived', cell: (f) => (f.arrived_on ? formatDate(f.arrived_on) : <HubCellEmpty />) },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (f) => (
      <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); void openFolder(f.id); }}><ArrowRight className="h-4 w-4" />Open</Button>
    ) },
  ];

  const known = !loading && !failed;
  const count = (st: ImportFolder['status']) => figure(folders.filter((f) => f.status === st).length, known);
  const newButton = <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" />New folder</Button>;

  return (
    <div className="space-y-8">
      <HubLead
        lead={{
          label: 'Import Folders', icon: FolderOpen, value: figure(folders.length, known),
          note: 'One folder is one container. Freight and duty are added to it and shared over the goods inside.',
        }}
        figures={[
          { label: 'On The Way', value: count('open') },
          { label: 'Received', value: count('received') },
          { label: 'Closed', value: count('closed') },
        ]}
      />

      <StockList
        rows={folders} rowId={(f) => f.id} columns={columns} fields={FIELDS} noun="folders" loading={loading}
        onRowClick={(f) => void openFolder(f.id)}
        failed={failed ? 'The import folders could not be read just now. That is not a statement that there are none.' : null}
        onRetry={() => void load()}
        searchPlaceholder="Reference or container"
        actions={folders.length > 0 && newButton}
        empty={{
          icon: FolderOpen, title: 'No import folders',
          description: 'Until a container exists, freight and duty have nowhere to land and never reach the cost of the goods.',
          action: newButton,
        }}
      />

      {openId && (
        <HubSection
          icon={FolderOpen}
          title={`${openFolderRow?.reference ?? 'Import Folder'}${openFolderRow?.container_number ? ` · ${openFolderRow.container_number}` : ''}`}
          actions={<Button size="sm" variant="ghost" onClick={() => { setOpenId(null); setFolderError(null); }}><X className="h-4 w-4" />Close</Button>}
        >
          <div className="space-y-5">
            {folderError && (
              <p className="text-sm text-destructive">This folder&rsquo;s costs could not be read ({folderError}). That is not a statement that it has none.</p>
            )}
            {ordersFailed && <p className="text-sm text-primary">Purchase orders could not be read, so none can be attached right now.</p>}
            {allocation && (
              <p className={allocationRefused(allocation) ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
                {allocationIsForecast(allocation) ? 'Forecast. ' : ''}{allocation.reason}
                {variance != null && ` Actual against forecast: ${variance >= 0 ? '+' : ''}${formatMoney(variance, folderCurrency)}.`}
              </p>
            )}

            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Purchase Order In This Container" htmlFor="attach-order">
                <SearchableSelect
                  id="attach-order" value={attachId} onChange={setAttachId} className="w-64"
                  placeholder="Choose an order" searchPlaceholder="Search order or supplier…"
                  options={orders.map((o) => ({ value: o.id, label: o.order_number ?? 'No number', hint: o.supplier_name }))}
                />
              </FormField>
              <Button variant="outline" onClick={attach} disabled={busy || !attachId}><Plus className="h-4 w-4" />Attach order</Button>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Cost">
                <Select value={cost.kind} onValueChange={(v) => setCost((c) => ({ ...c, kind: v }))}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {KINDS.map((k) => <SelectItem key={k} value={k}>{humanizeLabel(k)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Stage">
                <Select value={cost.stage} onValueChange={(v) => setCost((c) => ({ ...c, stage: v as 'forecast' | 'actual' }))}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="forecast">Forecast</SelectItem>
                    <SelectItem value="actual">Actual Invoice</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Amount">
                <Input type="number" className="w-32" value={cost.amount} onChange={(e) => setCost((c) => ({ ...c, amount: e.target.value }))} />
              </FormField>
              <Button variant="outline" onClick={addCost} disabled={busy || !cost.amount.trim()}><Coins className="h-4 w-4" />Add cost</Button>
            </div>

            {costs.length > 0 && (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {costs.map((c) => (
                  <li key={c.id} className="tabular-nums">
                    {COST_STAGE_LABEL[c.stage] ?? c.stage} · {titleWord(c.kind)} · {formatMoney(c.amount, c.currency)}
                    {c.invoice_reference ? ` · ${c.invoice_reference}` : ''}
                  </li>
                ))}
              </ul>
            )}

            {(allocation?.allocation?.length ?? 0) > 0 && (
              <HubDataTable
                rows={allocation?.allocation ?? []} rowId={(l) => l.order_item_id}
                columns={[
                  { id: 'line', header: 'Line', cell: (l) => l.description ?? <HubCellEmpty /> },
                  { id: 'quantity', header: 'Quantity', align: 'right', cell: (l) => l.quantity },
                  { id: 'measure', header: 'Basis', align: 'right', cell: (l) => l.measure ?? <HubCellEmpty /> },
                  { id: 'on_cost', header: 'On-Cost', align: 'right', cell: (l) => (l.on_cost == null ? <HubCellEmpty /> : formatMoney(l.on_cost, folderCurrency)) },
                  { id: 'per_unit', header: 'Per Unit', align: 'right', cell: (l) => (l.on_cost_per_unit == null ? <HubCellEmpty /> : formatMoney(l.on_cost_per_unit, folderCurrency)) },
                ]}
              />
            )}
          </div>
        </HubSection>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Import Folder</DialogTitle>
            <DialogDescription>One container. Its freight, duty and other costs are shared over the goods inside it.</DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Reference">
              <Input value={newRef} onChange={(e) => setNewRef(e.target.value)} placeholder="CNT-2026-01" />
            </FormField>
            <FormField label="Apportion By">
              <Select value={newBasis} onValueChange={(v) => setNewBasis(v as AllocationBasis)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BASES.map((b) => <SelectItem key={b} value={b}>{BASIS_LABEL[b]}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          <DialogFooter>
            <Button onClick={create} disabled={busy || !newRef.trim()}><Plus className="h-4 w-4" />Create folder</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
