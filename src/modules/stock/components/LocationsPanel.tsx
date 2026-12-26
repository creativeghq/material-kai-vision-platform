/**
 * Bins, their barcodes and the rules that direct stock into them (#428).
 *
 * A location barcode is distinct from an item barcode on purpose — scanning a bin and scanning a
 * product are different questions. And a suggestion with no stated rule is a dropdown with extra
 * steps: the next receipt will land somewhere else and nobody will know why.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Plus, ScanLine, Check, Route } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { formatDate } from '@/utils/datetime';
import { figure } from '../figure';
import { StockList } from './StockList';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { warehouseService } from '@/services/warehouseService';
import {
  locationService, LOCATION_KIND_LABEL, putawayDirects, putawayIsScannable,
  type WarehouseLocation, type PutawayRule, type LocationKind, type PutawaySuggestion,
} from '@/modules/stock/services/locationService';

const KINDS: LocationKind[] = ['bin', 'bulk', 'pick_face', 'staging', 'quarantine', 'van'];

const FIELDS: HubTableField<WarehouseLocation>[] = [
  { id: 'code', sortValue: (l) => l.code, searchText: (l) => `${l.code} ${l.barcode ?? ''} ${l.path ?? ''}` },
  { id: 'kind', sortValue: (l) => LOCATION_KIND_LABEL[l.kind], filterValue: (l) => l.kind, filterLabel: 'Kind',
    filterOptionLabel: (k) => LOCATION_KIND_LABEL[k as LocationKind] ?? k },
  { id: 'barcode', filterValue: (l) => (l.barcode ? 'yes' : 'no'), filterLabel: 'Barcode',
    filterOptionLabel: (v) => (v === 'yes' ? 'Has a Barcode' : 'No Barcode') },
  { id: 'path', sortValue: (l) => l.path },
  { id: 'next', sortValue: (l) => l.next_count_due },
];

export const LocationsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [locations, setLocations] = useState<WarehouseLocation[]>([]);
  const [rules, setRules] = useState<PutawayRule[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'location' | 'putaway' | null>(null);
  const [draft, setDraft] = useState({ warehouse_id: '', code: '', barcode: '', kind: 'bin' as LocationKind, path: '' });
  const [items, setItems] = useState<{ id: string; name: string }[]>([]);
  const [ruleDraft, setRuleDraft] = useState({ item_id: '', location_id: '', sequence: '100' });
  const [suggestion, setSuggestion] = useState<PutawaySuggestion | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [ls, rs, whRes, wis] = await Promise.all([
        locationService.list(workspaceId),
        locationService.rules(workspaceId),
        supabase.from('warehouses').select('id, name').eq('workspace_id', workspaceId),
        warehouseService.listItems(workspaceId),
      ]);
      if (whRes.error) throw whRes.error;
      const whs = (whRes.data ?? []) as { id: string; name: string }[];
      setLocations(ls); setRules(rs);
      setWarehouses(whs);
      const whName = new Map(whs.map((w) => [w.id, w.name]));
      setItems(wis.map((i) => ({
        id: i.id,
        name: [i.name, i.sku ? `(${i.sku})` : '', whs.length > 1 ? `· ${whName.get(i.warehouse_id ?? '') ?? ''}` : ''].filter(Boolean).join(' '),
      })));
      setFailed(false);
    } catch {
      setLocations([]); setRules([]); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!draft.warehouse_id || !draft.code.trim()) return;
    setBusy(true);
    try {
      await locationService.create({
        workspace_id: workspaceId,
        warehouse_id: draft.warehouse_id,
        code: draft.code.trim(),
        barcode: draft.barcode.trim() || null,
        kind: draft.kind,
        path: draft.path.trim() || null,
      });
      setDraft((d) => ({ ...d, code: '', barcode: '', path: '' }));
      setDialog(null);
      await load();
    } catch (err: unknown) {
      toast({
        title: 'Could not create the location',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  /**
   * "Where would this go?" — the question a rule exists to answer.
   *
   * Shown with the RULE that chose it, because an operator cannot otherwise tell a considered
   * answer from a default, and a default is what this ticket exists to replace.
   */
  const preview = async (itemId: string) => {
    setRuleDraft((r) => ({ ...r, item_id: itemId }));
    if (!itemId) { setSuggestion(null); return; }
    try { setSuggestion(await locationService.suggestPutaway(itemId)); }
    catch { setSuggestion(null); }
  };

  const saveRule = async () => {
    if (!ruleDraft.item_id || !ruleDraft.location_id) return;
    setBusy(true);
    try {
      const item = items.find((i) => i.id === ruleDraft.item_id);
      const { data: wi } = await supabase
        .from('warehouse_items')
        .select('product_id, warehouse_id')
        .eq('id', ruleDraft.item_id)
        .maybeSingle();
      await locationService.saveRule({
        workspace_id: workspaceId,
        warehouse_id: (wi as { warehouse_id?: string } | null)?.warehouse_id ?? null,
        product_id: (wi as { product_id?: string } | null)?.product_id ?? null,
        location_id: ruleDraft.location_id,
        sequence: Number(ruleDraft.sequence) || 100,
        basis: 'fixed',
        is_active: true,
      });
      toast({ title: `Putaway rule saved${item ? ` for ${item.name}` : ''}` });
      await load();
      await preview(ruleDraft.item_id);
    } catch (err: unknown) {
      toast({
        title: 'Could not save the rule',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const unscannable = locations.filter((l) => l.is_active && !l.barcode).length;
  const unpathed = locations.filter((l) => l.is_active && !l.path).length;

  const columns = useMemo<HubColumn<WarehouseLocation>[]>(() => {
    const whName = new Map(warehouses.map((w) => [w.id, w.name]));
    return [
      { id: 'code', header: 'Code', cell: (l) => <span className="whitespace-nowrap font-medium tabular-nums">{l.code}</span> },
      { id: 'warehouse', header: 'Warehouse', cell: (l) => whName.get(l.warehouse_id) ?? <HubCellEmpty /> },
      { id: 'kind', header: 'Kind', cell: (l) => <Badge variant="neutral">{LOCATION_KIND_LABEL[l.kind]}</Badge> },
      { id: 'barcode', header: 'Barcode', cell: (l) => (l.barcode
        ? <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums"><ScanLine className="h-4 w-4 text-primary" />{l.barcode}</span>
        : <span className="text-muted-foreground">No barcode</span>) },
      { id: 'path', header: 'Walking Path', cell: (l) => l.path ?? <HubCellEmpty /> },
      { id: 'next', header: 'Next Count', cell: (l) => (l.next_count_due ? formatDate(l.next_count_due) : <HubCellEmpty />) },
    ];
  }, [warehouses]);

  const known = !loading && !failed;
  const addButton = (
    <Button size="sm" onClick={() => setDialog('location')}><Plus className="h-4 w-4" />Add location</Button>
  );

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Locations', icon: MapPin, value: figure(locations.length, known),
          note: 'Bins, bays and vans. A van is a location here: stock written down as a note overstates the shelves.',
        }}
        figures={[
          { label: 'Without A Barcode', value: figure(unscannable, known), tone: known && unscannable > 0 ? 'attention' : 'default', note: 'A putaway there cannot be scan-verified' },
          { label: 'Without A Walking Path', value: figure(unpathed, known), tone: known && unpathed > 0 ? 'attention' : 'default', note: 'With no walking path, a pick list cannot be ordered through them' },
          { label: 'Putaway Rules', value: figure(rules.length, known), note: 'The most specific rule wins: product, then category, then everything' },
        ]}
      />
      <StockList
        rows={locations} rowId={(l) => l.id} columns={columns} fields={FIELDS} noun="locations" loading={loading}
        failed={failed ? 'The locations could not be read just now. That is not a statement that there are none.' : null}
        onRetry={() => void load()}
        searchPlaceholder="Code, barcode or path"
        empty={{
          icon: MapPin, title: 'No locations',
          description: 'Add the bins of this warehouse, so received goods get a place and a pick list can follow the aisle.',
          action: addButton,
        }}
        actions={<>
          <Button size="sm" variant="outline" onClick={() => setDialog('putaway')}><Route className="h-4 w-4" />Where does this go?</Button>
          {locations.length > 0 && addButton}
        </>}
      />

      <Dialog open={dialog === 'location'} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Location</DialogTitle>
            <DialogDescription>A bin, bay or van that holds stock inside a warehouse.</DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Warehouse">
              <Select value={draft.warehouse_id} onValueChange={(v) => setDraft((d) => ({ ...d, warehouse_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  {warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Kind">
              <Select value={draft.kind} onValueChange={(v) => setDraft((d) => ({ ...d, kind: v as LocationKind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => <SelectItem key={k} value={k}>{LOCATION_KIND_LABEL[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Code">
              <Input value={draft.code} onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value }))} placeholder="A-01-02" />
            </FormField>
            <FormField label="Location Barcode" optional>
              <Input value={draft.barcode} onChange={(e) => setDraft((d) => ({ ...d, barcode: e.target.value }))} />
            </FormField>
            <FormField label="Walking Path" optional>
              <Input value={draft.path} onChange={(e) => setDraft((d) => ({ ...d, path: e.target.value }))} placeholder="A/01/02" />
            </FormField>
          </FormGrid>
          <DialogFooter>
            <Button onClick={create} disabled={busy || !draft.warehouse_id || !draft.code.trim()}><Plus className="h-4 w-4" />Add location</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'putaway'} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Where Does This Go?</DialogTitle>
            <DialogDescription>Choose an item to see where it is sent today, and which rule decides it.</DialogDescription>
          </DialogHeader>
          <FormGrid>
            <FormField label="Item">
              <SearchableSelect
                value={ruleDraft.item_id} onChange={(v) => void preview(v)} className="w-full"
                placeholder="Choose an item" searchPlaceholder="Search items…"
                options={items.map((i) => ({ value: i.id, label: i.name }))}
              />
            </FormField>
            <FormField label="Send It To">
              <Select value={ruleDraft.location_id} onValueChange={(v) => setRuleDraft((r) => ({ ...r, location_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Choose a bin" /></SelectTrigger>
                <SelectContent>
                  {locations.map((l) => <SelectItem key={l.id} value={l.id}>{l.code}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          {suggestion && (
            <p className={putawayDirects(suggestion) ? 'text-sm text-muted-foreground' : 'text-sm text-primary'}>
              {suggestion.reason}
              {putawayDirects(suggestion) && !putawayIsScannable(suggestion)
                ? ' Add a location barcode and the putaway can be confirmed by scanning.'
                : ''}
            </p>
          )}
          <DialogFooter>
            <Button onClick={saveRule} disabled={busy || !ruleDraft.item_id || !ruleDraft.location_id}><Check className="h-4 w-4" />Make that the rule</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
