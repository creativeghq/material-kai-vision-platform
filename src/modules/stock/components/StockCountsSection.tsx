import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Boxes, CheckCircle2, ClipboardCheck, ClipboardList, Eye, EyeOff, Loader2, PackagePlus, Plus, Snowflake, X, XCircle,
} from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField } from '@/components/core/ui/form-layout';
import { Badge } from '@/components/core/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { parseDecimal } from '@/utils/decimal';
import { warehouseService, type Warehouse } from '@/services/warehouseService';
import { stockService, type CountableItem, type StockCount, type StockCountLine } from '../services/stockService';
import {
  locationService, countNeedsFreezing, countHasDrifted, type CountDrift,
} from '@/modules/stock/services/locationService';
import { FilterBar, scopedFilterValue, useFilters } from '@/components/core/filters';
import { buildStockCountFilters } from './stockCountFilters';
import { formatDate } from '@/utils/datetime';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { StockList } from './StockList';
import { FoundItemDialog } from './FoundItemDialog';
import { figure } from '../figure';

const STATUS_META: Record<string, { tone: 'warning' | 'success' | 'neutral'; label: string }> = {
  draft: { tone: 'warning', label: 'Draft' },
  posted: { tone: 'success', label: 'Posted' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};

const COUNT_FIELDS: HubTableField<StockCount>[] = [
  { id: 'created', sortValue: (c) => c.created_at },
  { id: 'warehouse', sortValue: (c) => c.warehouse?.name ?? null, searchText: (c) => `${c.warehouse?.name ?? ''} ${c.note ?? ''}` },
  { id: 'status', sortValue: (c) => c.status },
  { id: 'adjusted', sortValue: (c) => c.adjusted_lines },
];

export const StockCountsSection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [counts, setCounts] = useState<StockCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [openCountId, setOpenCountId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // App Launcher deep-link: /warehouse?tab=counts&new=count opens the New Stock Count dialog.
  useEffect(() => {
    if (searchParams.get('new') === 'count') {
      setNewOpen(true);
      const p = new URLSearchParams(searchParams);
      p.delete('new');
      setSearchParams(p, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const load = async () => {
    setLoading(true);
    try { setCounts(await stockService.listCounts(workspaceId)); setFailed(null); }
    catch (err: any) {
      setFailed(err?.message ?? 'The read failed');
      toast({ title: 'Failed to load counts', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [workspaceId]);

  const filterGroups = useMemo(() => buildStockCountFilters(counts), [counts]);
  const { values: filterValues, setValues: setFilterValues, reset: resetFilters, filtered, previewCount, activeCount } =
    useFilters<StockCount>(counts, filterGroups);

  if (openCountId) {
    return (
      <CountSheet
        countId={openCountId} workspaceId={workspaceId}
        warehouseName={counts.find((c) => c.id === openCountId)?.warehouse?.name ?? null}
        onClose={() => setOpenCountId(null)} onChanged={load}
      />
    );
  }

  const known = !loading && !failed;
  const drafts = counts.filter((c) => c.status === 'draft').length;
  const lastPosted = counts.map((c) => c.posted_at).filter(Boolean).sort().at(-1);

  const columns: HubColumn<StockCount>[] = [
    { id: 'created', header: 'Created', cell: (c) => formatDate(c.created_at) },
    { id: 'warehouse', header: 'Warehouse', cell: (c) => c.warehouse?.name ?? <HubCellEmpty /> },
    { id: 'status', header: 'Status', cell: (c) => {
      const meta = STATUS_META[c.status] ?? STATUS_META.draft;
      return <Badge variant={meta.tone}>{meta.label}</Badge>;
    } },
    { id: 'note', header: 'Note', cell: (c) => <span className="block max-w-[20rem] truncate" title={c.note ?? undefined}>{c.note ?? <HubCellEmpty />}</span> },
    { id: 'adjusted', header: 'Adjusted', align: 'right', cell: (c) => c.adjusted_lines ?? <HubCellEmpty /> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (c) => (
      <Button size="sm" variant="outline" onClick={() => setOpenCountId(c.id)}>
        <ClipboardList className="h-4 w-4" />{c.status === 'draft' ? 'Open' : 'View'}
      </Button>
    ) },
  ];

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Counts in Progress', icon: ClipboardList, value: figure(drafts, known),
          note: 'A new count opens filled with what the platform has in stock. You only write what you find.',
        }}
        figures={[
          { label: 'Posted', value: figure(counts.filter((c) => c.status === 'posted').length, known) },
          { label: 'Last Posted', value: known && lastPosted ? formatDate(lastPosted) : '—' },
        ]}
      />
      <StockList
        rows={filtered} rowId={(c) => c.id} columns={columns} fields={COUNT_FIELDS} noun="counts" loading={loading}
        failed={failed ? `${failed}. This is not a statement that nothing was counted.` : null}
        onRetry={() => void load()}
        outerFilter={activeCount > 0 ? { total: counts.length, onReset: resetFilters } : undefined}
        searchPlaceholder="Warehouse or note"
        leading={counts.length > 0 && (
          <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount} title="Filter stock counts" />
        )}
        actions={<Button size="sm" onClick={() => setNewOpen(true)}><Plus /> New Count</Button>}
        empty={{
          icon: ClipboardList, title: 'No stock counts yet',
          description: 'A count lists everything the platform has in a warehouse. You write what is really on the shelf and post the difference.',
          action: <Button size="sm" onClick={() => setNewOpen(true)}><Plus /> Start a Count</Button>,
        }}
      />
      <NewCountDialog open={newOpen} onOpenChange={setNewOpen} workspaceId={workspaceId}
        initialWarehouseName={scopedFilterValue(filterValues, 'warehouse')}
        onCreated={async (id) => { setNewOpen(false); await load(); setOpenCountId(id); }} />
    </div>
  );
};

const ALL_LOCATIONS = '__all__';
const NO_LOCATION = '__none__';

const NewCountDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string; initialWarehouseName?: string; onCreated: (id: string) => void }> = ({ open, onOpenChange, workspaceId, initialWarehouseName, onCreated }) => {
  const uid = useId();
  const { toast } = useToast();
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [whId, setWhId] = useState('');
  const [items, setItems] = useState<CountableItem[] | null>(null);
  const [itemsFailed, setItemsFailed] = useState(false);
  const [location, setLocation] = useState(ALL_LOCATIONS);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setNote(''); return; }
    (async () => {
      try {
        await warehouseService.ensureDefaultWarehouse(workspaceId);
        const whs = await warehouseService.listWarehouses(workspaceId);
        setWarehouses(whs);
        setWhId(whs.find((w) => w.name === initialWarehouseName)?.id || whs.find((w) => w.is_default)?.id || whs[0]?.id || '');
      } catch (err: any) { toast({ title: 'Failed to load warehouses', description: err?.message, variant: 'destructive' }); }
    })();
  }, [open, workspaceId, initialWarehouseName, toast]);

  useEffect(() => {
    if (!open || !whId) return;
    let live = true;
    setItems(null); setItemsFailed(false); setLocation(ALL_LOCATIONS);
    stockService.countableItems(workspaceId, whId)
      .then((r) => { if (live) setItems(r); }, () => { if (live) setItemsFailed(true); });
    return () => { live = false; };
  }, [open, whId, workspaceId]);

  const locations = useMemo(() => [...new Set((items ?? []).map((i) => i.location?.trim()).filter((l): l is string => !!l))].sort(), [items]);
  const inScope = (i: CountableItem) => location === ALL_LOCATIONS
    || (location === NO_LOCATION ? !i.location?.trim() : i.location?.trim() === location);
  const chosen = (items ?? []).filter(inScope);
  const scopeNote = location === ALL_LOCATIONS ? '' : location === NO_LOCATION ? 'No Location Set' : location;

  const submit = async () => {
    if (!whId) { toast({ title: 'Pick a warehouse', variant: 'destructive' }); return; }
    try {
      setBusy(true);
      const id = await stockService.openCount(workspaceId, {
        warehouseId: whId,
        note: [scopeNote, note.trim()].filter(Boolean).join(' — ') || undefined,
        outOfScope: (items ?? []).filter((i) => !inScope(i)).map((i) => i.id),
      });
      toast({ title: 'Count opened', description: 'Every item is on the sheet. Write what you find.' });
      onCreated(id);
    } catch (err: any) { toast({ title: 'Failed to start count', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New Stock Count</DialogTitle>
          <DialogDescription>The sheet opens with everything the platform has here and the quantity it expects. Nothing in stock changes until you post it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="Warehouse" htmlFor={`${uid}-wh`}>
            <Select value={whId} onValueChange={setWhId}>
              <SelectTrigger id={`${uid}-wh`}><SelectValue placeholder="Choose a warehouse" /></SelectTrigger>
              <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}{w.is_default ? ' (default)' : ''}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          {locations.length > 0 && (
            <FormField label="Location" htmlFor={`${uid}-loc`}>
              <Select value={location} onValueChange={setLocation}>
                <SelectTrigger id={`${uid}-loc`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_LOCATIONS}>All Locations</SelectItem>
                  {locations.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                  {(items ?? []).some((i) => !i.location?.trim()) && <SelectItem value={NO_LOCATION}>No Location Set</SelectItem>}
                </SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Note (optional)" htmlFor={`${uid}-note`}>
            <Input id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Q3 physical count" />
          </FormField>
          <p className="text-sm">
            {itemsFailed ? 'How many items are here could not be read. The sheet will still open with all of them.'
              : !items ? 'Reading the stock…'
                : items.length === 0 ? 'The platform has no stock in this warehouse, so the sheet opens empty. Approve supplier lines or import opening stock first, or add what you find.'
                  : `${chosen.length.toLocaleString('en-US')} item${chosen.length === 1 ? '' : 's'} will be on the sheet.`}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={busy || !whId || (!items && !itemsFailed)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />} Start Count
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const CountSheet: React.FC<{ countId: string; workspaceId: string; warehouseName: string | null; onClose: () => void; onChanged: () => void }> = ({ countId, workspaceId, warehouseName, onClose, onChanged }) => {
  const { toast } = useToast();
  const [count, setCount] = useState<StockCount | null>(null);
  const [lines, setLines] = useState<StockCountLine[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** Expected quantities show by default; hiding them gives a blind count. */
  const [reveal, setReveal] = useState(true);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [foundOpen, setFoundOpen] = useState(false);
  /** Where each item sits. Empty when it could not be read; the sheet works without it. */
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // What moved since the freeze: without it a sale made during the count reads as a miscount.
  const [drift, setDrift] = useState<CountDrift | null>(null);

  const refreshDrift = useCallback(async (id: string) => {
    try { setDrift(await locationService.countDrift(id)); } catch { setDrift(null); }
  }, []);

  const warehouseId = count?.warehouse_id;
  useEffect(() => {
    if (!warehouseId) return;
    let live = true;
    stockService.countableItems(workspaceId, warehouseId)
      .then((r) => { if (live) setPlaces(Object.fromEntries(r.filter((i) => i.location).map((i) => [i.id, i.location as string]))); }, () => undefined);
    return () => { live = false; };
  }, [workspaceId, warehouseId]);

  const freeze = async () => {
    setBusy(true);
    try {
      const res = await locationService.freezeCount(countId);
      toast({ title: res.status === 'frozen' ? 'Count frozen' : 'Already frozen', description: res.reason });
      await refreshDrift(countId);
    } catch (err: any) {
      toast({ title: 'Could not freeze the count', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  useEffect(() => {
    void refreshDrift(countId);
    (async () => {
      setLoading(true);
      try {
        const res = await stockService.getCount(workspaceId, countId);
        const all = res.lines.length < 1000 ? res.lines : await stockService.countLines(countId);
        setCount(res.count);
        setFailed(null);
        setLines(all);
        setDrafts(Object.fromEntries(all.map((l) => [l.id, l.counted_qty == null ? '' : String(l.counted_qty)])));
      } catch (err: any) { setFailed(err?.message ?? 'The read failed'); }
      finally { setLoading(false); }
    })();
  }, [countId, workspaceId, refreshDrift, attempt]);

  const readOnly = count?.status !== 'draft';
  const blind = !readOnly && !reveal;
  const uncounted = lines.filter((l) => (drafts[l.id] ?? '').trim() === '').length;

  /**
   * The latest persisted lines, readable after an `await`.
   *
   * `flushPendingEdits` waits on in-flight blur saves and must then compare drafts against what
   * those saves stored. A closure over `lines` captures the value from the render that created
   * it, so it would re-send edits that had just landed.
   */
  const linesRef = useRef<StockCountLine[]>(lines);
  useEffect(() => { linesRef.current = lines; }, [lines]);

  /** Blur saves currently in flight, so Post can wait for them rather than race them. */
  const inFlight = useRef<Set<Promise<unknown>>>(new Set());

  /**
   * Persist one line. Returns false if the value did not reach the database.
   *
   * ON FAILURE THE INPUT IS ROLLED BACK. It used to keep the typed value, and `variance()` reads
   * `drafts` — so a failed save left the screen showing `92` and a variance of `−8` while the
   * durable line held neither. A stock count is the mechanism for correcting drift in a conserved
   * quantity; showing a correction that was never stored is the worst possible lie for it to tell.
   */
  const saveLine = async (line: StockCountLine): Promise<boolean> => {
    if (readOnly) return true;
    const raw = drafts[line.id] ?? '';
    const parsed = raw.trim() === '' ? null : parseDecimal(raw);
    if (raw.trim() !== '' && (parsed == null || parsed < 0)) { toast({ title: 'Invalid quantity', variant: 'destructive' }); return false; }
    // No change vs persisted → skip the round-trip.
    if ((line.counted_qty ?? null) === (parsed ?? null)) return true;
    const p = (async () => {
      try {
        const updated = await stockService.updateCountLine(workspaceId, line.id, { counted_qty: parsed });
        setLines((prev) => prev.map((l) => (l.id === line.id ? updated : l)));
        return true;
      } catch (err: any) {
        toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
        setDrafts((d) => ({ ...d, [line.id]: line.counted_qty == null ? '' : String(line.counted_qty) }));
        return false;
      }
    })();
    inFlight.current.add(p);
    try { return await p; } finally { inFlight.current.delete(p); }
  };

  /** Make the durable count match what is on screen. Returns false if anything failed. */
  const flushPendingEdits = async (): Promise<boolean> => {
    // Blur saves already running: let them finish before diffing, or the diff re-sends them.
    await Promise.allSettled([...inFlight.current]);
    const stale = linesRef.current.filter((l) => {
      const raw = drafts[l.id] ?? '';
      const parsed = raw.trim() === '' ? null : parseDecimal(raw);
      return (l.counted_qty ?? null) !== (parsed ?? null);
    });
    if (stale.length === 0) return true;
    const results = await Promise.all(stale.map((l) => saveLine(l)));
    return results.every(Boolean);
  };

  const post = async () => {
    if (!count) return;
    if (!confirm(
      'Post this count? It records adjustment movements for every counted line that differs from the system.'
      + (uncounted > 0 ? `\n\n${uncounted} of ${countOf(lines.length, 'line has', 'lines have')} no count and will be posted as not counted — no adjustment is made for them.` : ''),
    )) return;
    try {
      setBusy(true);
      // Before the post, not after: an unsaved line posts as "not counted" and produces no
      // adjustment, so the physical shortfall is never recorded.
      if (!(await flushPendingEdits())) {
        toast({
          title: 'Not posted — some counted quantities did not save',
          description: 'The count is unchanged. Check the highlighted lines and try again.',
          variant: 'destructive',
        });
        return;
      }
      const res = await stockService.postCount(workspaceId, count.id);
      toast({ title: `Count posted — ${countOf(res.adjusted_lines, 'item')} adjusted` });
      onChanged();
      onClose();
    } catch (err: any) { toast({ title: 'Post failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const cancel = async () => {
    if (!count) return;
    if (!confirm('Cancel this count? No stock is changed.')) return;
    try {
      setBusy(true);
      await stockService.cancelCount(workspaceId, count.id);
      toast({ title: 'Count cancelled' });
      onChanged();
      onClose();
    } catch (err: any) { toast({ title: 'Cancel failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const variance = (line: StockCountLine): number | null => {
    const raw = drafts[line.id] ?? '';
    if (raw.trim() === '') return null;
    const parsed = parseDecimal(raw);
    if (parsed == null) return null;
    // Rounded: 2.2 - 2 is 0.20000000000000018 in floating point.
    return Math.round((parsed - Number(line.system_qty)) * 1000) / 1000;
  };

  const fields = useMemo<HubTableField<StockCountLine>[]>(() => [
    { id: 'name', sortValue: (l) => l.name, searchText: (l) => `${l.name} ${l.sku ?? ''}` },
    { id: 'sku', sortValue: (l) => l.sku },
    { id: 'location', sortValue: (l) => places[l.warehouse_item_id] ?? null, filterValue: (l) => places[l.warehouse_item_id] ?? null, filterLabel: 'Location' },
    { id: 'counted', filterValue: (l) => (l.counted_qty == null ? 'Not Counted' : 'Counted'), filterLabel: 'Progress' },
    { id: 'expected', sortValue: (l) => Number(l.system_qty) },
  ], [places]);

  const columns: HubColumn<StockCountLine>[] = [
    { id: 'name', header: 'Item', cell: (l) => <>{l.name} <span className="text-xs text-muted-foreground">/ {l.unit}</span></> },
    { id: 'sku', header: 'SKU', cell: (l) => (l.sku ? <span className="font-mono text-xs">{l.sku}</span> : <HubCellEmpty />) },
    { id: 'location', header: 'Location', cell: (l) => places[l.warehouse_item_id] ?? <HubCellEmpty /> },
    ...(blind ? [] : [{ id: 'expected', header: 'Expected', align: 'right' as const, cell: (l: StockCountLine) => <span className="tabular-nums">{l.system_qty}</span> }]),
    { id: 'counted', header: 'Counted', align: 'right', cell: (l) => (readOnly ? (l.counted_qty ?? <HubCellEmpty />) : (
      <Input
        type="text" inputMode="decimal" value={drafts[l.id] ?? ''} aria-label={`Counted quantity of ${l.name}`}
        onChange={(e) => setDrafts((d) => ({ ...d, [l.id]: e.target.value }))}
        onBlur={() => saveLine(l)}
        className="ml-auto h-9 w-24 text-right"
      />
    )) },
    ...(blind ? [] : [{ id: 'difference', header: 'Difference', align: 'right' as const, cell: (l: StockCountLine) => {
      const v = variance(l);
      return v == null ? <HubCellEmpty /> : (
        <span className={`tabular-nums ${v === 0 ? 'text-muted-foreground' : v < 0 ? 'text-destructive' : ''}`}>{v > 0 ? `+${v}` : v}</span>
      );
    } }]),
  ];

  const known = !loading && !failed;
  const different = lines.filter((l) => { const v = variance(l); return v != null && v !== 0; }).length;

  return (
    <div className="space-y-6">
      <Button size="sm" variant="ghost" onClick={onClose}><ArrowLeft className="h-4 w-4" />All Counts</Button>
      <HubLead
        lead={{
          label: `Count Sheet${warehouseName ? `: ${warehouseName}` : ''}`, icon: ClipboardCheck,
          value: known ? `${lines.length - uncounted}/${lines.length}` : '—',
          note: count?.note ?? 'Items counted, out of all on the sheet.',
        }}
        figures={[
          { label: 'Status', value: count ? (STATUS_META[count.status]?.label ?? count.status) : '—' },
          { label: 'Still to Count', value: figure(uncounted, known) },
          { label: 'Different', value: blind ? '—' : figure(different, known), note: blind ? 'Hidden with the expected quantities' : undefined, tone: known && !blind && different > 0 ? 'attention' : 'default' },
        ]}
      />
      {drift && !readOnly && (
        <p className={`text-sm ${countNeedsFreezing(drift) || countHasDrifted(drift) ? 'text-primary' : 'text-muted-foreground'}`}>{drift.reason}</p>
      )}
      <StockList
        rows={lines} rowId={(l) => l.id} columns={columns} fields={fields} noun="lines" loading={loading}
        failed={failed} onRetry={() => setAttempt((n) => n + 1)}
        searchPlaceholder="Item or SKU"
        actions={!readOnly && count ? <>
          {countNeedsFreezing(drift) && (
            <Button size="sm" variant="outline" onClick={freeze} disabled={busy}><Snowflake className="h-4 w-4" /> Freeze Before Counting</Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setFoundOpen(true)}><PackagePlus className="h-4 w-4" /> Add a Found Item</Button>
          <Button size="sm" onClick={post} disabled={busy || lines.length === 0}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Post Count
          </Button>
          <HubMoreMenu>
            <DropdownMenuItem onSelect={() => setReveal((r) => !r)}>{reveal ? <EyeOff /> : <Eye />}{reveal ? 'Hide Expected' : 'Show Expected'}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void cancel()} disabled={busy}><XCircle />Cancel Count</DropdownMenuItem>
          </HubMoreMenu>
        </> : undefined}
        empty={{
          icon: Boxes, title: 'The platform has no stock here',
          description: 'Stock appears after supplier lines are approved or opening stock is imported in Inventory. Then a new count opens filled.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=inventory"><Boxes className="h-4 w-4" />Open Inventory</Link></Button>,
        }}
        note={readOnly ? undefined : 'Lines you leave empty are posted as not counted, and their stock stays as it is.'}
      />
      {count && (
        <FoundItemDialog
          open={foundOpen} onOpenChange={setFoundOpen} workspaceId={workspaceId}
          onPick={async (p) => {
            const line = await stockService.addFoundLine(workspaceId, count, p);
            setLines((prev) => (prev.some((l) => l.id === line.id) ? prev : [line, ...prev]));
            setDrafts((d) => ({ ...d, [line.id]: d[line.id] ?? '' }));
            toast({ title: `${line.name} is on the sheet`, description: 'Write the quantity you found.' });
          }}
        />
      )}
    </div>
  );
};
