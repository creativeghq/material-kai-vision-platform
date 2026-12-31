import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, PackagePlus, PackageMinus, Trash2, AlertTriangle, Search, Package, X, ArrowLeftRight, Store, Coins, Tag, Boxes, Upload, ReceiptText, Warehouse as WarehouseIcon } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle , DialogDescription } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { supabase } from '@/integrations/supabase/client';
import { warehouseService, type WarehouseItem, type Warehouse, type ProductFiscalFields } from '@/services/warehouseService';
import { stockService, type OpeningStockLine } from '@/modules/stock/services/stockService';
import {
  marketplaceService, type ActiveListingSummary, type ListingCondition, type DeliveryOption,
  type MarketPriceCheck,
} from '@/services/marketplaceService';
import { AddDealerProductDialog } from '@/components/business/marketplace/AddDealerProductDialog';
import { parseDecimal, parseDecimalOr } from '@/utils/decimal';
import { FilterBar, useFilters, optionsFromRows, type FilterGroupDef } from '@/components/core/filters';
import { TaricCombobox } from '@/components/core/TaricCombobox';

import { SupplierIntakeLauncher } from '@/modules/finance/components/PendingProductsCard';
import { IntakeLinesDialog, RunEnrichmentButton } from '@/modules/stock/components/IntakeAdditionsPanel';
import { StockList } from '@/modules/stock/components/StockList';
import { figure } from '@/modules/stock/figure';
import type { IntakeAddition } from '@/modules/stock/intakeApprovalRules';
import { useStockPictures } from '@/modules/stock/hooks/useStockPictures';
import { localISODateOffset } from '@/utils/datetime';
import {
  HubCellEmpty, HubLead, HubMaterialImage, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** Product codes the item dialogs edit. They live on the PRODUCT, which invoices and the POS read. */
const FISCAL_EDIT_KEYS = ['barcode', 'cpv_code', 'taric_code', 'mydata_income_classification_type', 'mydata_income_classification_category'] as const;
type FiscalKey = typeof FISCAL_EDIT_KEYS[number];

/** How many approvals the additions read returns at most. At the limit, an unmatched item is unknown. */
const ADDITIONS_LIMIT = 500;

/** One line of Inventory. `item` is null when an approved supplier line no longer has a stock row. */
interface InventoryRow {
  id: string;
  name: string;
  item: WarehouseItem | null;
  additions: IntakeAddition[];
  addedFrom: 'Supplier Invoice' | 'Other' | null;
}

const ALL_WAREHOUSES = 'all';

const isLow = (i: WarehouseItem) => i.reorder_point > 0 && i.qty_on_hand <= i.reorder_point;
const stockLevel = (i: WarehouseItem) => (i.qty_on_hand <= 0 ? 'Out of Stock' : isLow(i) ? 'Low Stock' : 'In Stock');

const INVENTORY_FIELDS: HubTableField<InventoryRow>[] = [
  { id: 'name', sortValue: (r) => r.name, searchText: (r) => [r.name, r.item?.sku, r.item?.supplier_product_code].filter(Boolean).join(' ') },
  { id: 'sku', sortValue: (r) => r.item?.sku ?? null },
  { id: 'location', sortValue: (r) => r.item?.location ?? null },
  { id: 'from', sortValue: (r) => r.addedFrom, filterValue: (r) => r.addedFrom ?? 'Not Known', filterLabel: 'Added From' },
  { id: 'level', filterValue: (r) => (r.item ? stockLevel(r.item) : null), filterLabel: 'Stock Level' },
  { id: 'onhand', sortValue: (r) => r.item?.qty_on_hand ?? null },
  { id: 'reserved', sortValue: (r) => r.item?.qty_reserved ?? null },
  { id: 'reorder', sortValue: (r) => r.item?.reorder_point ?? null },
];

export const WarehousePanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [items, setItems] = useState<WarehouseItem[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [selectedWh, setSelectedWh] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [addWhOpen, setAddWhOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // Active marketplace listings keyed by warehouse_item_id — drives the "Listed" row badge.
  const [listings, setListings] = useState<Record<string, ActiveListingSummary>>({});
  const [listingsKnown, setListingsKnown] = useState(false);
  const [listItem, setListItem] = useState<WarehouseItem | null>(null);
  // Editing the catalog-depth fields (codes / myDATA classification) of an item.
  const [editItem, setEditItem] = useState<WarehouseItem | null>(null);

  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  /** What intake approved. null = could not be read, so where an item came from is unknown. */
  const [additions, setAdditions] = useState<IntakeAddition[] | null>(null);
  const [linesFor, setLinesFor] = useState<InventoryRow | null>(null);

  // Stock filters, on the shared filter model. `listings` is keyed by item id, so the
  // marketplace dimension is an accessor over the loaded map rather than a column on the row.
  const filterGroups = useMemo<FilterGroupDef[]>(() => {
    const maxQty = items.reduce((m, i) => Math.max(m, Number(i.qty_on_hand) || 0), 0);
    return [
      {
        key: 'item', label: 'Item', icon: Package,
        fields: [
          {
            key: 'unit', type: 'multi', label: 'Unit',
            options: optionsFromRows(items, (i: WarehouseItem) => i.unit),
            accessor: (r: InventoryRow) => r.item?.unit,
          },
          {
            key: 'location', type: 'text', label: 'Location', placeholder: 'e.g. Aisle 3',
            accessor: (r: InventoryRow) => r.item?.location,
          },
        ],
      },
      {
        key: 'quantity', label: 'Quantity', icon: Boxes,
        fields: [
          {
            key: 'qty', type: 'range', label: 'On Hand',
            min: 0, max: Math.max(Math.ceil(maxQty / 10) * 10, 10),
            accessor: (r: InventoryRow) => r.item?.qty_on_hand,
          },
        ],
      },
      {
        key: 'marketplace', label: 'Marketplace', icon: Store,
        fields: [
          {
            key: 'listed', type: 'bool', label: 'Listing',
            trueLabel: 'Listed', falseLabel: 'Not listed',
            accessor: (r: InventoryRow) => !!r.item && !!listings[r.item.id],
          },
        ],
      },
    ];
  }, [items, listings]);

  const rows = useMemo<InventoryRow[]>(() => {
    const byItem = new Map<string, IntakeAddition[]>();
    const gone: IntakeAddition[] = [];
    for (const a of additions ?? []) {
      if (a.warehouse_item_id && a.qty_on_hand != null) byItem.set(a.warehouse_item_id, [...(byItem.get(a.warehouse_item_id) ?? []), a]);
      else gone.push(a);
    }
    const complete = additions != null && additions.length < ADDITIONS_LIMIT;
    return [
      ...items.map((item): InventoryRow => {
        const own = byItem.get(item.id) ?? [];
        return { id: item.id, name: item.name, item, additions: own, addedFrom: own.length > 0 ? 'Supplier Invoice' : complete ? 'Other' : null };
      }),
      ...gone.map((a): InventoryRow => ({ id: a.pending_item_id, name: a.product_name ?? a.name, item: null, additions: [a], addedFrom: 'Supplier Invoice' })),
    ];
  }, [items, additions]);

  const { values: filterValues, setValues: setFilterValues, reset: resetFilters, filtered: visibleRows, previewCount, activeCount } =
    useFilters<InventoryRow>(rows, filterGroups);

  /** `quiet` = refresh after an action: rows stay on screen, no spinner, no default-warehouse write. */
  const load = async (whId?: string, quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      // Ensure at least the default "Main" warehouse exists, then load the list.
      if (!quiet) await warehouseService.ensureDefaultWarehouse(workspaceId);
      const whs = await warehouseService.listWarehouses(workspaceId);
      setWarehouses(whs);
      const active = whId || selectedWh || (whs.length > 1 ? ALL_WAREHOUSES : whs[0]?.id ?? '');
      setSelectedWh(active);
      setItems(active ? await warehouseService.listItems(workspaceId, active === ALL_WAREHOUSES ? undefined : active) : []);
      setLoadFailed(null);
      try { setAdditions((await warehouseService.intakeRecentAdditions(workspaceId, ADDITIONS_LIMIT)).rows); }
      catch { setAdditions(null); }
      // Best-effort: a listings read failure must never block the warehouse view.
      try { setListings(await marketplaceService.activeListingsByItem(workspaceId)); setListingsKnown(true); }
      catch { setListings({}); setListingsKnown(false); }
    } catch (err: any) {
      setItems([]);
      setLoadFailed(err?.message ?? 'The read failed');
      toast({ title: 'Failed to load stock', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { if (workspaceId) void load(); /* eslint-disable-next-line */ }, [workspaceId]);

  /** Receive / issue / transfer go through one dialog: quantity, a reason, and (transfer) the target. */
  const [moving, setMoving] = useState<{ item: WarehouseItem; mode: StockMoveMode } | null>(null);
  const move = (item: WarehouseItem, direction: 'in' | 'out') => setMoving({ item, mode: direction });
  const transfer = (item: WarehouseItem) => {
    if (!warehouses.some((w) => w.id !== item.warehouse_id)) { toast({ title: 'No other warehouse', description: 'Create a second warehouse first.' }); return; }
    setMoving({ item, mode: 'transfer' });
  };

  const remove = async (item: WarehouseItem) => {
    const held = Number(item.qty_on_hand) || 0;
    if (!confirm(held > 0
      ? `Delete ${item.name} from the warehouse?\n\nIt still holds ${held} ${item.unit ?? ''} on hand. Deleting the row removes that quantity from stock with no movement recorded — issue or transfer it first if it physically exists.`
      : `Delete ${item.name} from the warehouse?`)) return;
    try { await warehouseService.deleteItem(item.id); await load(selectedWh, true); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const unlist = async (item: WarehouseItem) => {
    const l = listings[item.id];
    if (!l || !confirm(`Withdraw "${item.name}" from the marketplace? Reserved stock is released.`)) return;
    try { await marketplaceService.withdraw(l.id); toast({ title: 'Listing withdrawn' }); await load(selectedWh, true); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  // Record a marketplace sale: decrements on-hand (stock movement) AND syncs the listing's
  // remaining qty — the correct path vs a plain "Issue", which would leave the listing stale.
  const sellListing = async (item: WarehouseItem) => {
    const l = listings[item.id];
    if (!l) return;
    const raw = window.prompt(`How many "${item.name}" did you sell on the marketplace? (listed: ${l.qty_remaining})`, String(l.qty_remaining));
    if (raw === null) return;
    const qty = parseDecimal(raw) ?? NaN;  // EU-format aware ("100,5" → 100.5)
    if (!Number.isFinite(qty) || qty <= 0) { toast({ title: 'Invalid quantity', variant: 'destructive' }); return; }
    try { await marketplaceService.markSold(l.id, qty); toast({ title: 'Sale recorded — stock updated' }); await load(selectedWh, true); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const [pageItems, setPageItems] = useState<WarehouseItem[]>([]);
  const onShown = useCallback((shown: InventoryRow[]) => setPageItems(shown.flatMap((r) => (r.item ? [r.item] : []))), []);
  const pictures = useStockPictures(pageItems);

  const showAll = selectedWh === ALL_WAREHOUSES;
  /** Where new stock goes. With every warehouse on screen it is the default one, and the dialogs name it. */
  const target = warehouses.find((w) => w.id === selectedWh) ?? warehouses.find((w) => w.is_default) ?? warehouses[0];

  const columns: HubColumn<InventoryRow>[] = [
    { id: 'name', header: 'Item', cell: (r) => {
      const listed = r.item ? listings[r.item.id] : undefined;
      return (
        <div className="flex items-center gap-3">
          <HubMaterialImage src={r.item ? pictures[r.item.id] : undefined} className="h-9 w-9 shrink-0 rounded-xs" iconClassName="h-4 w-4" />
          <span className="font-medium">
            {r.name} {r.item && <span className="text-xs font-normal text-muted-foreground">/ {r.item.unit}</span>}
            {listed && (
              <span className="ml-2 inline-flex items-center text-xs font-normal text-foreground"><Store className="mr-1 h-3 w-3" />listed €{listed.price}</span>
            )}
            {!r.item && <span className="block text-xs font-normal text-muted-foreground">Approved, but it has no stock row now</span>}
          </span>
        </div>
      );
    } },
    { id: 'sku', header: 'SKU', cell: ({ item }) => (
      <span className="font-mono text-xs">
        {item?.sku ?? <HubCellEmpty />}
        {item && (item.serial_number || item.supplier_product_code) && (
          <span className="block font-sans text-muted-foreground">
            {[item.serial_number && `s/n:${item.serial_number}`, item.supplier_product_code && `sup:${item.supplier_product_code}`].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
    ) },
    ...(showAll ? [{ id: 'warehouse', header: 'Warehouse', cell: (r: InventoryRow) => warehouses.find((w) => w.id === r.item?.warehouse_id)?.name ?? <HubCellEmpty /> }] : []),
    { id: 'location', header: 'Location', cell: (r) => r.item?.location ?? <HubCellEmpty /> },
    { id: 'from', header: 'Added From', cell: (r) => (r.additions.length > 0 ? (
      <button type="button" className="text-left text-primary hover:underline" onClick={() => setLinesFor(r)}>
        Supplier Invoice{r.additions.length > 1 ? ` × ${r.additions.length}` : ''}
      </button>
    ) : r.addedFrom ?? <span className="text-muted-foreground" title="Where this came from could not be read">Not Known</span>) },
    { id: 'onhand', header: 'On Hand', align: 'right', cell: ({ item }) => (item ? (
      <span className="font-medium tabular-nums">
        {item.qty_on_hand}
        {isLow(item) && <span className="ml-2 inline-flex items-center text-xs text-primary"><AlertTriangle className="mr-1 h-3 w-3" />low</span>}
      </span>
    ) : <HubCellEmpty />) },
    { id: 'reserved', header: 'Reserved', align: 'right', cell: ({ item }) => item?.qty_reserved ?? <HubCellEmpty /> },
    { id: 'reorder', header: 'Reorder', align: 'right', cell: ({ item }) => item?.reorder_point ?? <HubCellEmpty /> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => {
      const it = r.item;
      const listed = it ? listings[it.id] : undefined;
      const available = it ? it.qty_on_hand - it.qty_reserved : 0;
      return (
        <div className="flex items-center justify-end">
          {it && (
            <>
              <Button size="sm" variant="ghost" title="Receive stock" aria-label="Receive stock" onClick={() => move(it, 'in')}><PackagePlus className="h-4 w-4" /></Button>
              <Button size="sm" variant="ghost" title="Issue stock" aria-label="Issue stock" onClick={() => move(it, 'out')}><PackageMinus className="h-4 w-4" /></Button>
            </>
          )}
          <HubMoreMenu compact label="More Actions">
            {r.additions.length > 0 && <DropdownMenuItem onSelect={() => setLinesFor(r)}><ReceiptText />Invoice Lines and Undo</DropdownMenuItem>}
            {it && <DropdownMenuItem onSelect={() => void transfer(it)}><ArrowLeftRight />Transfer to Another Warehouse</DropdownMenuItem>}
            {it && <DropdownMenuItem onSelect={() => setEditItem(it)}><Tag />Edit Codes and myDATA Classification</DropdownMenuItem>}
            {it && listed && <DropdownMenuItem onSelect={() => void sellListing(it)}><Coins />Record a Marketplace Sale</DropdownMenuItem>}
            {it && listed && <DropdownMenuItem onSelect={() => void unlist(it)}><Store />Withdraw from the Marketplace (€{listed.price}, {listed.qty_remaining} {it.unit})</DropdownMenuItem>}
            {it && !listed && <DropdownMenuItem disabled={available <= 0} onSelect={() => setListItem(it)}><Store />{available > 0 ? 'List to Marketplace' : 'No Available Stock to List'}</DropdownMenuItem>}
            {it && <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove(it)}><Trash2 />Delete</DropdownMenuItem>}
          </HubMoreMenu>
        </div>
      );
    } },
  ];

  const known = !loading && !loadFailed;
  const lowCount = items.filter(isLow).length;

  return (
    <div className="space-y-6">
      <SupplierIntakeLauncher workspaceId={workspaceId} warehouses={warehouses} onChanged={() => load(selectedWh, true)}>
        {({ summary, loadError, openQueue }) => (
          <HubLead
            lead={{ label: 'Stock Items', icon: Boxes, value: figure(items.length, known), note: showAll ? `In ${warehouses.length} warehouses.` : target ? `In ${target.name}.` : undefined }}
            figures={[
              { label: 'Low Stock', value: figure(lowCount, known), tone: known && lowCount > 0 ? 'attention' : 'default', help: 'On hand at or below the reorder point.' },
              { label: 'Listed on Marketplace', value: figure(items.filter((i) => listings[i.id]).length, known && listingsKnown) },
              {
                label: 'From Supplier Invoices',
                value: figure(summary?.lines, !loadError),
                tone: summary && summary.lines > 0 ? 'attention' : 'default',
                note: loadError ? 'The queue could not be read'
                  : !summary ? undefined
                    : summary.lines === 0 ? 'Nothing waiting to review'
                      : `Lines waiting from ${summary.suppliers} supplier${summary.suppliers === 1 ? '' : 's'}${summary.cost ? `, ${summary.cost}` : ''}${summary.otherCurrencies ? ' and other currencies' : ''}`,
                action: (
                  <Button size="sm" variant="outline" onClick={openQueue}>
                    <PackagePlus className="h-4 w-4" />{summary && summary.lines > 0 ? 'Review Queue' : 'Open Queue'}
                  </Button>
                ),
              },
            ]}
          />
        )}
      </SupplierIntakeLauncher>

      <StockList
        rows={visibleRows} rowId={(r) => r.id} columns={columns} fields={INVENTORY_FIELDS} noun="items" loading={loading}
        failed={loadFailed ? `${loadFailed}. This is not a statement that the warehouse is empty.` : null}
        onRetry={() => void load(selectedWh)}
        onShown={onShown}
        outerFilter={activeCount > 0 ? { total: rows.length, onReset: resetFilters } : undefined}
        searchPlaceholder="Name, SKU or supplier code"
        leading={<>
          {warehouses.length > 0 && (
            <Select value={selectedWh} onValueChange={(v) => load(v)}>
              <SelectTrigger className="w-44" aria-label="Warehouse"><SelectValue /></SelectTrigger>
              <SelectContent>
                {warehouses.length > 1 && <SelectItem value={ALL_WAREHOUSES}>All Warehouses</SelectItem>}
                {warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}{w.is_default ? ' (default)' : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {items.length > 0 && (
            <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount} title="Filter stock" />
          )}
        </>}
        actions={<>
          <RunEnrichmentButton workspaceId={workspaceId} onDone={() => load(selectedWh, true)} />
          <Button size="sm" onClick={() => setAddOpen(true)} disabled={!target}><Plus /> Add Item</Button>
          <HubMoreMenu>
            <DropdownMenuItem onSelect={() => setImportOpen(true)} disabled={!target}><Upload />Import Opening Stock</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setAddWhOpen(true)}><WarehouseIcon />Add Warehouse</DropdownMenuItem>
          </HubMoreMenu>
        </>}
        empty={{
          icon: WarehouseIcon, title: 'No stock items yet',
          description: 'Stock arrives when you approve lines from supplier invoices, receive a purchase order, import opening stock, or add an item here.',
          action: <Button size="sm" onClick={() => setAddOpen(true)} disabled={!target}><Plus /> Add Item</Button>,
        }}
      />

      <IntakeLinesDialog
        name={linesFor?.name ?? ''} rows={linesFor?.additions ?? null}
        onClose={() => setLinesFor(null)}
        onUndone={async () => { setLinesFor(null); await load(selectedWh, true); }}
      />

      {moving && (
        <StockMoveDialog
          item={moving.item} mode={moving.mode}
          targets={warehouses.filter((w) => w.id !== moving.item.warehouse_id)}
          onClose={() => setMoving(null)}
          onDone={async () => { setMoving(null); await load(selectedWh, true); }}
        />
      )}
      <AddItemDialog open={addOpen} onOpenChange={setAddOpen} workspaceId={workspaceId} warehouseId={target?.id ?? ''} warehouseName={target?.name ?? ''} onAdded={async () => { setAddOpen(false); await load(selectedWh, true); }} />
      <EditItemCatalogDialog item={editItem} onOpenChange={(v) => { if (!v) setEditItem(null); }} onSaved={async () => { setEditItem(null); await load(selectedWh, true); }} />
      <AddWarehouseDialog open={addWhOpen} onOpenChange={setAddWhOpen} workspaceId={workspaceId} onAdded={async (id) => { setAddWhOpen(false); await load(id); }} />
      <ImportOpeningStockDialog open={importOpen} onOpenChange={setImportOpen} workspaceId={workspaceId} warehouseId={target?.id ?? ''}
        warehouseName={target?.name ?? ''} onImported={async () => { setImportOpen(false); await load(selectedWh, true); }} />
      <ListToMarketplaceDialog
        item={listItem}
        workspaceId={workspaceId}
        warehouseLocation={warehouses.find((w) => w.id === listItem?.warehouse_id)?.location ?? null}
        onOpenChange={(v) => { if (!v) setListItem(null); }}
        onListed={async () => { setListItem(null); await load(selectedWh, true); }}
      />
    </div>
  );
};

/**
 * Stock is product-backed: every warehouse item links to a real catalog `products`
 * row (which already carries its embeddings). You either pick an existing product or
 * create a new one through the SAME MIVAA ingest core as XML import / dealer add
 * (facet canonicalization → Voyage text_embedding_1024 → vector DB) — never a
 * free-text orphan that bypasses the product pipeline.
 */
/**
 * Opening-balance import — paste "SKU, Qty[, Name, ReorderPoint]" rows to seed a warehouse.
 * Rows matched to a catalog product by SKU get linked automatically; unmatched SKUs create a
 * plain stock row. Each row sets the on-hand via an audited 'adjust' movement server-side
 * (`import_opening_stock`), so re-pasting the same sheet is a reconcile, not a double-count.
 */
const ImportOpeningStockDialog: React.FC<{
  open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string; warehouseId: string;
  warehouseName: string; onImported: () => void;
}> = ({ open, onOpenChange, workspaceId, warehouseId, warehouseName, onImported }) => {
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const parsed = useMemo<{ lines: OpeningStockLine[]; bad: number }>(() => {
    const out: OpeningStockLine[] = [];
    let bad = 0;
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      // skip an optional header row
      if (/^\s*sku\b/i.test(line) && /qty|quantity/i.test(line)) continue;
      const cols = line.split(/[,\t;]/).map((c) => c.trim());
      const sku = cols[0] || '';
      const qty = parseDecimal(cols[1] ?? '');
      if (!sku || qty == null || !Number.isFinite(qty)) { bad++; continue; }
      const l: OpeningStockLine = { sku, qty };
      if (cols[2]) l.name = cols[2];
      if (cols[3]) { const rp = parseDecimal(cols[3]); if (rp != null) l.reorder_point = rp; }
      out.push(l);
    }
    return { lines: out, bad };
  }, [text]);

  const run = async () => {
    if (!warehouseId || parsed.lines.length === 0) return;
    setBusy(true);
    try {
      const res = await stockService.importOpeningStock(workspaceId, warehouseId, parsed.lines);
      toast({
        title: 'Opening stock imported',
        description: `${res.created} created · ${res.updated} updated${res.error_count ? ` · ${res.error_count} skipped` : ''}.`,
      });
      setText('');
      onImported();
    } catch (err: any) {
      toast({ title: 'Import failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import opening stock{warehouseName ? ` → ${warehouseName}` : ''}</DialogTitle>
          <DialogDescription>
            One row per line: <code>SKU, Qty</code> (optionally <code>, Name, ReorderPoint</code>). Commas, tabs or
            semicolons work — paste straight from a spreadsheet. SKUs are matched to catalog products automatically.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          rows={10} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'SKU, Qty, Name, Reorder\nSKU-001, 120, Product name, 20\nSKU-002, 45'}
          className="font-mono text-xs"
        />
        <div className="text-xs text-muted-foreground">
          {parsed.lines.length} valid row{parsed.lines.length === 1 ? '' : 's'}
          {parsed.bad > 0 && <span className="text-primary"> · {parsed.bad} unparseable line{parsed.bad === 1 ? '' : 's'} skipped</span>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy || parsed.lines.length === 0}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Import {parsed.lines.length || ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

interface CatalogProduct { id: string; name: string; sku: string | null; unit: string }

const productUnit = (row: any): string =>
  (row?.metadata?.unit || row?.properties?.unit || 'pcs') as string;

const AddItemDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string; warehouseId: string; warehouseName: string; onAdded: () => void }> = ({ open, onOpenChange, workspaceId, warehouseId, warehouseName, onAdded }) => {
  const { toast } = useToast();
  const { can } = usePermissions();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<CatalogProduct | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const [unit, setUnit] = useState('pcs');
  const [qty, setQty] = useState('0');
  const [reorder, setReorder] = useState('0');
  const [location, setLocation] = useState('');
  // Catalog depth
  const [barcode, setBarcode] = useState('');
  const [serial, setSerial] = useState('');
  const [cpv, setCpv] = useState('');
  const [taric, setTaric] = useState('');
  const [clsType, setClsType] = useState('');
  const [clsCategory, setClsCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const searchSeq = useRef(0);

  // Reset when the dialog closes.
  useEffect(() => {
    if (!open) {
      setQuery(''); setResults([]); setSelected(null);
      setUnit('pcs'); setQty('0'); setReorder('0'); setLocation('');
      setBarcode(''); setSerial(''); setCpv(''); setTaric(''); setClsType(''); setClsCategory('');
    }
  }, [open]);

  // Debounced catalog search (name or SKU) within the workspace.
  useEffect(() => {
    if (!open || selected) return;
    const q = query.trim();
    if (q.length < 2) { setResults([]); return; }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const { data, error } = await supabase
          .from('products')
          .select('id, name, external_sku, metadata, properties')
          .eq('workspace_id', workspaceId)
          // Warehouse stock is for the workspace's OWN products, never operator-catalog
          // reference items (supply_mode='reference_only' are cost-basis references, not held stock).
          .or('supply_mode.is.null,supply_mode.neq.reference_only')
          .or(`name.ilike.%${q}%,external_sku.ilike.%${q}%`)
          .order('name')
          .limit(10);
        if (error) throw error;
        if (seq !== searchSeq.current) return; // stale response
        setResults((data ?? []).map((r: any) => ({
          id: r.id, name: r.name, sku: r.external_sku ?? null, unit: productUnit(r),
        })));
      } catch (err: any) {
        toast({ title: 'Search failed', description: err?.message, variant: 'destructive' });
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, selected, workspaceId, toast]);

  const pick = (p: CatalogProduct) => { setSelected(p); setUnit(p.unit || 'pcs'); };

  // A product was just created via the embedding pipeline — fetch it and select it.
  const onProductCreated = async (productId: string) => {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('id, name, external_sku, metadata, properties')
        .eq('id', productId)
        .single();
      if (error) throw error;
      pick({ id: data.id, name: data.name, sku: data.external_sku ?? null, unit: productUnit(data) });
    } catch (err: any) {
      toast({ title: 'Created, but failed to load', description: err?.message, variant: 'destructive' });
    }
  };

  const submit = async () => {
    if (!selected) { toast({ title: 'Pick a product first', variant: 'destructive' }); return; }
    try {
      setBusy(true);
      await warehouseService.createItem({
        workspaceId, warehouse_id: warehouseId, product_id: selected.id, name: selected.name,
        sku: selected.sku || undefined, unit: unit.trim() || 'pcs',
        qty_on_hand: parseDecimalOr(qty, 0), reorder_point: parseDecimalOr(reorder, 0),
        location: location.trim() || undefined,
        serial_number: serial.trim() || null,
      });
      // Barcode / CPV / TARIC / myDATA classification are fiscal identity: they live on the
      // PRODUCT, which is what invoice-builder and the POS read when they build a line.
      // Writing them onto the stock row (as this dialog used to) meant they reached nothing.
      // Only what the operator typed. Blank would otherwise write NULL over the codes the product
      // already carries, which invoice-builder and the POS read.
      const filled: ProductFiscalFields = {};
      if (barcode.trim()) filled.barcode = barcode.trim();
      if (cpv.trim()) filled.cpv_code = cpv.trim();
      if (taric) filled.taric_code = taric;
      if (clsType.trim()) filled.mydata_income_classification_type = clsType.trim();
      if (clsCategory.trim()) filled.mydata_income_classification_category = clsCategory.trim();
      if (Object.keys(filled).length > 0) await warehouseService.updateProductFiscal(selected.id, filled);
      onAdded();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Add Stock Item</DialogTitle><DialogDescription>Goes into {warehouseName}.</DialogDescription></DialogHeader>

          {!selected ? (
            <div className="space-y-3">
              <FormField label="Find a product">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search catalog by name or SKU…" />
                </div>
              </FormField>
              <div className="min-h-[3rem] max-h-64 overflow-y-auto rounded-md border border-hairline divide-y divide-hairline">
                {searching ? (
                  <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
                ) : results.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    {query.trim().length < 2 ? 'Type at least 2 characters to search.' : 'No matching products.'}
                  </div>
                ) : results.map((p) => (
                  <button key={p.id} type="button" onClick={() => pick(p)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-muted/40">
                    <Package className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="flex-1 truncate text-sm">{p.name}</span>
                    {p.sku && <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-muted-foreground">Not in the catalog yet?</span>
                {can('pricing.manage') ? (
                  <Button size="sm" variant="outline" onClick={() => setNewOpen(true)}>
                    <Plus className="h-4 w-4" /> Create New Product
                  </Button>
                ) : <span className="text-xs text-muted-foreground">Ask an owner or admin to add it.</span>}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-md border border-hairline bg-muted/20 px-3 py-2">
                <Package className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="truncate text-sm font-medium">{selected.name}</div>
                  {selected.sku && <div className="font-mono text-xs text-muted-foreground">{selected.sku}</div>}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)} title="Choose a different product"><X className="h-4 w-4" /></Button>
              </div>
              <FormSection title="Stock">
                <FormGrid cols={3}>
                  <FormField label="On Hand"><Input type="text" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></FormField>
                  <FormField label="Reorder Pt"><Input type="text" inputMode="decimal" value={reorder} onChange={(e) => setReorder(e.target.value)} /></FormField>
                  <FormField label="Unit"><Input value={unit} onChange={(e) => setUnit(e.target.value)} /></FormField>
                  <FormField label="Location" optional className="sm:col-span-3"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Aisle 3 / Shelf B" /></FormField>
                </FormGrid>
              </FormSection>
              <details className="rounded-md border border-hairline px-3 py-2">
                <summary className="cursor-pointer text-xs text-muted-foreground select-none">Codes &amp; myDATA classification (optional)</summary>
                <FormGrid className="pt-3">
                  <FormField label="Barcode"><Input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="EAN / UPC" /></FormField>
                  <FormField label="Serial Number (S/N)"><Input value={serial} onChange={(e) => setSerial(e.target.value)} /></FormField>
                  <FormField label="CPV code"><Input value={cpv} onChange={(e) => setCpv(e.target.value)} placeholder="procurement" /></FormField>
                  <FormField label="TARIC code"><TaricCombobox value={taric} onChange={setTaric} triggerClassName="w-full h-10" /></FormField>
                  <FormField label="myDATA class. type"><Input value={clsType} onChange={(e) => setClsType(e.target.value)} placeholder="e.g. E3_561_001" /></FormField>
                  <FormField label="myDATA class. category"><Input value={clsCategory} onChange={(e) => setClsCategory(e.target.value)} placeholder="e.g. category1_1" /></FormField>
                </FormGrid>
              </details>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy || !selected}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add to Warehouse'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AddDealerProductDialog open={newOpen} onOpenChange={setNewOpen} onCreated={onProductCreated} />
    </>
  );
};

// Create an additional warehouse.
const AddWarehouseDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string; onAdded: (id: string) => void }> = ({ open, onOpenChange, workspaceId, onAdded }) => {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!open) { setName(''); setCode(''); setLocation(''); } }, [open]);

  const submit = async () => {
    if (!name.trim()) { toast({ title: 'Name is required', variant: 'destructive' }); return; }
    try {
      setBusy(true);
      const wh = await warehouseService.createWarehouse({ workspaceId, name: name.trim(), code: code.trim() || undefined, location: location.trim() || undefined });
      toast({ title: 'Warehouse created' });
      onAdded(wh.id);
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Add Warehouse</DialogTitle><DialogDescription className="sr-only">Warehouse stock item form.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <FormField label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Athens depot" /></FormField>
          <FormGrid>
            <FormField label="Code" optional><Input value={code} onChange={(e) => setCode(e.target.value)} /></FormField>
            <FormField label="Location" optional><Input value={location} onChange={(e) => setLocation(e.target.value)} /></FormField>
          </FormGrid>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// Edit an existing item's catalog-depth fields (codes + myDATA classification).
const EditItemCatalogDialog: React.FC<{ item: WarehouseItem | null; onOpenChange: (v: boolean) => void; onSaved: () => void }> = ({ item, onOpenChange, onSaved }) => {
  const { toast } = useToast();
  const open = !!item;
  const [barcode, setBarcode] = useState('');
  const [serial, setSerial] = useState('');
  const [cpv, setCpv] = useState('');
  const [taric, setTaric] = useState('');
  const [clsType, setClsType] = useState('');
  const [clsCategory, setClsCategory] = useState('');
  // Operational fields — editable after creation (were create-only before).
  const [reorderPoint, setReorderPoint] = useState('');
  /** The product's codes as read. Null until read; 'failed' means Save must not touch them. */
  const [fiscalRead, setFiscalRead] = useState<Record<FiscalKey, string> | 'failed' | null>(null);
  const [location, setLocation] = useState('');
  const [unit, setUnit] = useState('');
  const [busy, setBusy] = useState(false);

  // Fiscal fields are loaded from the linked PRODUCT, not the stock row — that is where the
  // invoice builder and POS read them from, so it is where they must be edited.
  useEffect(() => {
    if (!item) return;
    setSerial(item.serial_number ?? '');
    setReorderPoint(String(item.reorder_point ?? 0)); setLocation(item.location ?? ''); setUnit(item.unit ?? '');
    setBarcode(''); setCpv(''); setTaric(''); setClsType(''); setClsCategory('');
    setFiscalRead(null);
    if (!item.product_id) return;
    let live = true;
    (async () => {
      const { data, error } = await supabase
        .from('products')
        .select('barcode, cpv_code, taric_code, mydata_income_classification_type, mydata_income_classification_category')
        .eq('id', item.product_id).maybeSingle();
      if (!live) return;
      if (error || !data) { setFiscalRead('failed'); return; }
      const read: Record<FiscalKey, string> = {
        barcode: data.barcode ?? '',
        cpv_code: data.cpv_code ?? '',
        taric_code: data.taric_code ?? '',
        mydata_income_classification_type: data.mydata_income_classification_type ?? '',
        mydata_income_classification_category: data.mydata_income_classification_category ?? '',
      };
      setFiscalRead(read);
      setBarcode(read.barcode);
      setCpv(read.cpv_code);
      setTaric(read.taric_code);
      setClsType(read.mydata_income_classification_type);
      setClsCategory(read.mydata_income_classification_category);
    })();
    return () => { live = false; };
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!item) return;
    try {
      setBusy(true);
      const rp = reorderPoint.trim() === '' ? 0 : parseDecimal(reorderPoint);
      if (rp == null || !Number.isFinite(rp) || rp < 0) {
        toast({ title: 'Invalid reorder point', description: `“${reorderPoint}” is not a quantity.`, variant: 'destructive' });
        return;
      }
      await warehouseService.updateItemCatalog(item.id, {
        serial_number: serial.trim() || null,
        reorder_point: rp,
        location: location.trim() || null,
        unit: unit.trim() || 'pcs',
      });
      if (item.product_id && fiscalRead && fiscalRead !== 'failed') {
        const now: Record<FiscalKey, string> = {
          barcode: barcode.trim(), cpv_code: cpv.trim(), taric_code: taric,
          mydata_income_classification_type: clsType.trim(),
          mydata_income_classification_category: clsCategory.trim(),
        };
        const changed: ProductFiscalFields = {};
        for (const k of FISCAL_EDIT_KEYS) if (now[k] !== fiscalRead[k]) changed[k] = now[k] || null;
        if (Object.keys(changed).length > 0) await warehouseService.updateProductFiscal(item.product_id, changed);
      }
      toast(fiscalRead === 'failed'
        ? { title: 'Item updated — product codes not saved', description: 'They could not be read, so they were left as they are. Reopen to edit them.', variant: 'destructive' }
        : { title: 'Item updated' });
      onSaved();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (!item) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Edit item — {item.name}</DialogTitle><DialogDescription className="sr-only">Warehouse stock item form.</DialogDescription></DialogHeader>
        <div className="space-y-5">
          <FormSection title="Stock">
            <FormGrid>
              <FormField label="Reorder Point"><Input type="text" inputMode="decimal" value={reorderPoint} onChange={(e) => setReorderPoint(e.target.value)} placeholder="0" /></FormField>
              <FormField label="Unit"><Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="pcs" /></FormField>
              <FormField label="Location" optional className="sm:col-span-2"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="aisle / bin" /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Codes">
            <FormGrid>
              <FormField label="Barcode" optional><Input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="EAN / UPC" /></FormField>
              <FormField label="Serial Number (S/N)" optional><Input value={serial} onChange={(e) => setSerial(e.target.value)} /></FormField>
              <FormField label="CPV code" optional><Input value={cpv} onChange={(e) => setCpv(e.target.value)} placeholder="procurement" /></FormField>
              <FormField label="TARIC code" optional><TaricCombobox value={taric} onChange={setTaric} triggerClassName="w-full h-10" /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="myDATA classification">
            <FormGrid>
              <FormField label="Type" optional><Input value={clsType} onChange={(e) => setClsType(e.target.value)} placeholder="e.g. E3_561_001" /></FormField>
              <FormField label="Category" optional><Input value={clsCategory} onChange={(e) => setClsCategory(e.target.value)} placeholder="e.g. category1_1" /></FormField>
            </FormGrid>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/**
 * "List to Marketplace". Auto-fills title / category / photos / specs / suggested price
 * from the warehouse item's linked catalog product, so the seller realistically only confirms
 * price (and maybe qty). Creating the listing reserves `qty_reserved` via the RPC.
 */
const CONDITIONS: { value: ListingCondition; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'open_box', label: 'Open box' },
  { value: 'remnant', label: 'Remnant / Offcut'},
  { value: 'lot', label: 'Mixed Lot' },
];
const DELIVERY: { value: DeliveryOption; label: string }[] = [
  { value: 'pickup', label: 'Pickup Only' },
  { value: 'ship', label: 'Shipping' },
  { value: 'both', label: 'Pickup or Shipping' },
];

const ListToMarketplaceDialog: React.FC<{
  item: WarehouseItem | null;
  workspaceId: string;
  warehouseLocation: string | null;
  onOpenChange: (v: boolean) => void;
  onListed: () => void;
}> = ({ item, workspaceId, warehouseLocation, onOpenChange, onListed }) => {
  const { toast } = useToast();
  const open = !!item;
  const available = item ? item.qty_on_hand - item.qty_reserved : 0;

  const [loadingMeta, setLoadingMeta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [specs, setSpecs] = useState<Record<string, unknown>>({});
  const [comps, setComps] = useState<{ n: number; min: number | null; median: number | null; max: number | null } | null>(null);
  // Marketplace price cap (market_median × (1 + cap%)) — resolved by the price monitor.
  const [pc, setPc] = useState<MarketPriceCheck | null>(null);
  const [pcLoading, setPcLoading] = useState(false);

  const [price, setPrice] = useState('');
  const [priceTouched, setPriceTouched] = useState(false);
  const [qty, setQty] = useState('');
  const [condition, setCondition] = useState<ListingCondition>('new');
  const [batchLot, setBatchLot] = useState('');
  const [city, setCity] = useState('');
  const [delivery, setDelivery] = useState<DeliveryOption>('pickup');
  const [expiry, setExpiry] = useState('');

  useEffect(() => {
    if (!item) return;
    // reset
    setLoadingMeta(true); setPriceTouched(false); setBusy(false);
    setTitle(item.name); setDescription(''); setCategory(null); setImageUrls([]); setSpecs({}); setComps(null);
    setPrice(''); setQty(String(available));
    setCondition('new'); setBatchLot('');
    setCity(warehouseLocation || item.location || '');
    setDelivery('pickup');
    setExpiry(localISODateOffset(60));

    let cancelled = false;
    (async () => {
      try {
        if (item.product_id) {
          const a = await marketplaceService.buildAutofill(item.product_id);
          if (cancelled) return;
          if (a.title) setTitle(a.title);
          setCategory(a.material_category);
          setImageUrls(a.image_urls);
          setSpecs(a.specs);
          if (a.price_anchor) setPrice(String(a.price_anchor));
          const c = await marketplaceService.priceComps(a.material_category, item.unit, workspaceId);
          if (cancelled) return;
          setComps({ n: c.n, min: c.min_price, median: c.median_price, max: c.max_price });
        } else {
          const c = await marketplaceService.priceComps(null, item.unit, workspaceId);
          if (cancelled) return;
          setComps({ n: c.n, min: c.min_price, median: c.median_price, max: c.max_price });
        }
      } catch {
        /* autofill is best-effort; the seller can still fill the form */
      } finally {
        if (!cancelled) setLoadingMeta(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  // If no catalog price anchor, suggest the comps median (until the user types their own).
  useEffect(() => {
    if (!priceTouched && !price && comps?.median != null) setPrice(String(Math.round(comps.median)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comps]);

  // Market price-cap check (debounced) — runs the price monitor whenever the seller sets a price and
  // tells them if it's within the Operator cap (market_median × (1 + cap%)). Advisory here; the
  // create_marketplace_listing RPC enforces the same ceiling server-side.
  useEffect(() => {
    if (!item) { setPc(null); return; }
    const p = parseDecimal(price);
    if (p == null || p <= 0) { setPc(null); return; }
    let cancelled = false;
    setPcLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await marketplaceService.priceCheck({
          workspaceId, productId: item.product_id, productName: title || item.name, price: p,
        });
        if (!cancelled) setPc(res);
      } catch {
        if (!cancelled) setPc(null); // advisory only — the RPC still enforces on submit
      } finally {
        if (!cancelled) setPcLoading(false);
      }
    }, 600);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [price, item?.id]);

  const overCap = !!pc && !pc.allowed && !pc.unverified;

  const submit = async () => {
    if (!item) return;
    const p = parseDecimal(price); const q = parseDecimal(qty);
    if (p == null || p <= 0) { toast({ title: 'Set a price', variant: 'destructive' }); return; }
    if (q == null || q <= 0) { toast({ title: 'Set a quantity', variant: 'destructive' }); return; }
    if (q > available) { toast({ title: `Only ${available} ${item.unit} available to list`, variant: 'destructive' }); return; }
    if (overCap) {
      toast({ title: 'Price exceeds the marketplace cap', description: `Max €${pc!.max_allowed} (${pc!.cap_pct}% over the market median €${Math.round(pc!.market_median ?? 0)}). Lower the price to list.`, variant: 'destructive' });
      return;
    }
    try {
      setBusy(true);
      await marketplaceService.createListing({
        warehouseItemId: item.id, price: p, qty: q,
        condition, batchLot: batchLot.trim() || null,
        locationCity: city.trim() || null, deliveryOption: delivery,
        expiresAt: expiry ? new Date(`${expiry}T23:59:59Z`).toISOString() : null,
        title: title.trim() || item.name, description: description.trim() || null,
        materialCategory: category, specs, imageUrls,
      });
      toast({ title: 'Listed to marketplace' });
      onListed();
    } catch (err: any) {
      toast({ title: 'Failed to list', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  if (!item) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>List “{item.name}” to Marketplace</DialogTitle><DialogDescription className="sr-only">Warehouse stock item form.</DialogDescription></DialogHeader>
        <div className="space-y-5">
          {imageUrls.length > 0 && (
            <div className="flex gap-2 overflow-x-auto">
              {imageUrls.slice(0, 4).map((u) => (
                <img key={u} src={u} alt="" className="h-16 w-16 rounded-md object-cover border border-hairline" />
              ))}
            </div>
          )}

          <FormSection title="Listing">
            <FormGrid>
              <FormField label="Title" className="sm:col-span-2"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></FormField>
              <FormField label="Condition">
                <Select value={condition} onValueChange={(v) => setCondition(v as ListingCondition)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{CONDITIONS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Batch / Lot" optional><Input value={batchLot} onChange={(e) => setBatchLot(e.target.value)} /></FormField>
              <FormField label="Description" optional className="sm:col-span-2"><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Anything a buyer should know" /></FormField>
            </FormGrid>
          </FormSection>

          <FormSection title="Price and Quantity">
            <div className="rounded-md border border-hairline bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              {loadingMeta ? (
                <span className="flex items-center gap-2"><Loader2 className="h-3 w-3 animate-spin" /> Checking comparable surplus…</span>
              ) : comps && comps.n > 0 ? (
                <>Similar surplus: <span className="text-foreground font-medium">€{comps.min}–€{comps.max}</span> (median €{Math.round(comps.median ?? 0)}) across {comps.n} listing{comps.n === 1 ? '' : 's'}.</>
              ) : (
                <><NoneYet>No comparable surplus listed yet — you set the market.</NoneYet></>
              )}
            </div>

            <FormGrid>
              <FormField label="Price (€)">
                <Input type="text" inputMode="decimal" value={price} onChange={(e) => { setPriceTouched(true); setPrice(e.target.value); }} />
              </FormField>
              <FormField label={`Qty (${item.unit})`} hint={`${available} available`}>
                <Input type="text" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
              </FormField>
            </FormGrid>

            {(pcLoading || pc) && (
              <div className={`rounded-md border px-3 py-2 text-xs ${pcLoading || !pc || pc.unverified ? 'border-hairline text-muted-foreground' : pc.allowed ? 'border-hairline text-foreground' : 'border-destructive/50 text-destructive'}`}>
                {pcLoading ? (
                  <span className="flex items-center gap-2"><Loader2 className="h-3 w-3 animate-spin" /> Checking market price…</span>
                ) : pc!.unverified ? (
                  <><NoneYet>No market price found for this item — it will be listed without a cap check.</NoneYet></>
                ) : pc!.allowed ? (
                  <>✓ Within cap · market median €{Math.round(pc!.market_median ?? 0)} · max €{pc!.max_allowed} ({pc!.cap_pct}% over market)</>
                ) : (
                  <>✗ Over the {pc!.cap_pct}% cap · market median €{Math.round(pc!.market_median ?? 0)} · max allowed €{pc!.max_allowed}. Lower the price to list.</>
                )}
              </div>
            )}
          </FormSection>

          <FormSection title="Delivery">
            <FormGrid cols={3}>
              <FormField label="Location"><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Athens" /></FormField>
              <FormField label="Delivery">
                <Select value={delivery} onValueChange={(v) => setDelivery(v as DeliveryOption)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{DELIVERY.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Listing Expires"><Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || available <= 0 || overCap}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'List It'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

type StockMoveMode = 'in' | 'out' | 'transfer';

const STOCK_MOVE_COPY: Record<StockMoveMode, { title: string; verb: string; reasonRequired: boolean; placeholder: string }> = {
  in: { title: 'Receive Stock', verb: 'Receive', reasonRequired: false, placeholder: 'e.g. found on count, returned by customer' },
  out: { title: 'Issue Stock', verb: 'Issue', reasonRequired: true, placeholder: 'e.g. damaged, used on site, sample' },
  transfer: { title: 'Transfer Stock', verb: 'Transfer', reasonRequired: false, placeholder: '' },
};

/** One stock move with a recorded reason. An issue needs one: the ledger must say why goods left. */
const StockMoveDialog: React.FC<{
  item: WarehouseItem; mode: StockMoveMode; targets: Warehouse[];
  onClose: () => void; onDone: () => void | Promise<void>;
}> = ({ item, mode, targets, onClose, onDone }) => {
  const { toast } = useToast();
  const copy = STOCK_MOVE_COPY[mode];
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState('');
  const [target, setTarget] = useState(targets[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const submit = async () => {
    const q = parseDecimal(qty);
    if (q == null || !(q > 0)) { toast({ title: 'Enter a quantity above 0', variant: 'destructive' }); return; }
    if (mode !== 'in' && q > Number(item.qty_on_hand ?? 0)) {
      toast({ title: `Only ${item.qty_on_hand} ${item.unit ?? ''} on hand`, variant: 'destructive' }); return;
    }
    if (copy.reasonRequired && !reason.trim()) { toast({ title: 'Say why it is being issued', variant: 'destructive' }); return; }
    if (mode === 'transfer' && !target) { toast({ title: 'Pick the warehouse to transfer to', variant: 'destructive' }); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      if (mode === 'transfer') {
        await warehouseService.transfer(item.id, target, q);
        toast({ title: `Transferred to ${targets.find((w) => w.id === target)?.name ?? 'the other warehouse'}` });
      } else {
        await warehouseService.recordMovement(item.id, mode, q, reason.trim() || undefined);
        toast({ title: mode === 'in' ? 'Stock received' : 'Stock issued' });
      }
      await onDone();
    } catch (err: any) {
      toast({ title: `${copy.verb} failed`, description: err?.message, variant: 'destructive' });
    } finally { inFlight.current = false; setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{item.name} · {item.qty_on_hand} {item.unit ?? ''} on hand</DialogDescription>
        </DialogHeader>
        <FormGrid>
          <FormField label="Quantity">
            <Input type="text" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
          </FormField>
          {mode === 'transfer' && (
            <FormField label="To Warehouse">
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger><SelectValue placeholder="Pick a warehouse" /></SelectTrigger>
                <SelectContent>
                  {targets.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          )}
          {mode !== 'transfer' && (
            <FormField label={copy.reasonRequired ? 'Reason' : 'Reason (optional)'}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={copy.placeholder} />
            </FormField>
          )}
        </FormGrid>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{copy.verb}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
