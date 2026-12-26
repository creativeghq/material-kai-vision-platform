import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, ArrowRight, Boxes, ClipboardList, Coins, Inbox, Loader2, MapPin, PackageCheck, PackageX, RotateCw, Ship, ShoppingCart, Truck, Warehouse as WarehouseIcon } from 'lucide-react';

import { HubEmptyState, HubListRow, HubLowerBand, HubMaterialImage, HubMaterialWall, HubMosaicNumber, HubSection, HubSegmented, HubSplitBar } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import { useToast } from '@/hooks/use-toast';
import { deliveryNotesService } from '@/modules/finance/services/deliveryNotesService';
import { warehouseService, type Warehouse, type WarehouseItem } from '@/services/warehouseService';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { useStockPictures } from '../hooks/useStockPictures';
import { stockService, type InboundShipment, type LowStockItem, type StockOverview, type StockValuation } from '../services/stockService';

const fmtMoney = (n: number, ccy?: string) => {
  const sym = ccy === 'USD' ? '$' : ccy === 'GBP' ? '£' : '€';
  return `${sym}${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
};

const qty = (n: number, unit?: string) => `${formatNumber(Number(n))}${unit ? ` ${unit}` : ''}`;
const many = (n: number, one: string, more = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : more}`;

type StockLevel = 'fine' | 'low' | 'out';
type StockFilter = 'all' | 'low' | 'out';
type StockItem = Pick<WarehouseItem, 'qty_on_hand' | 'reorder_point'>;
const levelOf = (i: StockItem): StockLevel => (i.qty_on_hand <= 0 ? 'out' : i.reorder_point > 0 && i.qty_on_hand <= i.reorder_point ? 'low' : 'fine');

const LevelTag: React.FC<{ item: StockItem }> = ({ item }) => {
  const level = levelOf(item);
  if (level === 'out') return <Badge variant="error">Out of Stock</Badge>;
  if (level === 'low') return <Badge variant="warning">Low Stock</Badge>;
  return <Badge variant="success">In Stock</Badge>;
};

function headline(ov: StockOverview): string {
  if (ov.items === 0) return 'Nothing is on the shelves yet.';
  if (ov.out_of_stock > 0) return `${many(ov.out_of_stock, 'material has', 'materials have')} run out.`;
  if (ov.low_stock > 0) return `${many(ov.low_stock, 'material is', 'materials are')} running low.`;
  return 'Nothing is running low.';
}

const ARRIVED = new Set(['arrived', 'discharged', 'gate_out', 'delivered']);

interface OverviewData {
  items: WarehouseItem[] | null;
  warehouses: Warehouse[];
  shipments: InboundShipment[] | null;
  dispatch: number | null;
}

export const StockOverviewSection: React.FC<{ workspaceId: string; onNavigate?: (tab: string) => void }> = ({ workspaceId, onNavigate }) => {
  const { toast } = useToast();
  const [ov, setOv] = useState<StockOverview | null>(null);
  const [val, setVal] = useState<StockValuation | null>(null);
  const [low, setLow] = useState<LowStockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [lowPage, setLowPage] = useState(1);
  const [data, setData] = useState<OverviewData>({ items: null, warehouses: [], shipments: null, dispatch: null });
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<StockFilter>('all');
  const [page, setPage] = useState(1);
  /** Which reads failed. Each block reports its own failure; one failing read no longer blanks the tab. */
  const [failed, setFailed] = useState<{ overview?: string; valuation?: string; low?: string }>({});
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [overview, valuation, lowRes, items, whs, ships, queue] = await Promise.allSettled([
        stockService.overview(workspaceId), stockService.valuation(workspaceId), stockService.lowStock(workspaceId),
        warehouseService.listItems(workspaceId), warehouseService.listWarehouses(workspaceId),
        stockService.listShipments(workspaceId), deliveryNotesService.listDispatchQueue(workspaceId),
      ]);
      if (cancelled) return;
      const why = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? ((r.reason as Error)?.message ?? 'unknown error') : undefined);
      setOv(overview.status === 'fulfilled' ? overview.value : null);
      setVal(valuation.status === 'fulfilled' ? valuation.value : null);
      const lowItems = lowRes.status === 'fulfilled' ? lowRes.value.items : [];
      setLow(lowItems);
      setLowPage((p) => clampPage(p, lowItems.length));
      setData({
        items: items.status === 'fulfilled' ? items.value : null,
        warehouses: whs.status === 'fulfilled' ? whs.value : [],
        shipments: ships.status === 'fulfilled' ? ships.value.filter((x) => x.is_active) : null,
        dispatch: queue.status === 'fulfilled' ? queue.value.length : null,
      });
      setFailed({ overview: why(overview), valuation: why(valuation), low: why(lowRes) });
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [workspaceId, toast, reloadKey]);

  const [reordering, setReordering] = useState<string | null>(null);
  /** Synchronous latch (#355 WH-3): a click queued behind `confirm()` outruns state and would draft a second purchase order. */
  const inFlightReorders = useRef<Set<string>>(new Set());
  const reorder = async (it: LowStockItem) => {
    if (inFlightReorders.current.has(it.id)) return;
    if (!confirm(`Draft a replenishment purchase order for "${it.name}"? This costs 2 credits.`)) return;
    // Latched after the confirm and before the first await.
    if (inFlightReorders.current.has(it.id)) return;
    inFlightReorders.current.add(it.id);
    setReordering(it.id);
    try {
      const r = await stockService.reorder(workspaceId, it.id);
      if (!r.ok) {
        toast({ title: 'Could not reorder', description: r.message ?? 'No supplier configured for this product.', variant: 'destructive' });
        return;
      }
      const channel = r.supplier_is_app_user ? 'in-app supplier (portal)' : 'supplier (email)';
      // #332 step 2: the quantity may have been raised to the supplier's minimum, and only when
      // the product opted in via `enforce_moq`. Either way the operator is told which it was.
      const moqNote = r.moq_rounded ? ` Raised from ${r.quantity_requested} — supplier minimum ${r.moq}.` : '';
      toast({
        title: r.moq_rounded ? 'Reorder drafted at the supplier minimum' : 'Reorder Drafted',
        description: `${r.quantity} ${it.unit} of ${r.item_name} from ${r.supplier_name ?? 'supplier'} → ${channel}.${moqNote} Review & send in Finance → Orders.`,
      });
    } catch (err: any) {
      toast({ title: 'Reorder failed', description: err?.message, variant: 'destructive' });
    } finally {
      inFlightReorders.current.delete(it.id);
      setReordering(null);
    }
  };

  const stock = useMemo(() => [...(data.items ?? [])].sort((a, b) => b.qty_on_hand - a.qty_on_hand), [data.items]);
  const wall = useMemo(() => stock.filter((i) => i.qty_on_hand > 0).slice(0, 6), [stock]);
  const shown = useMemo(() => (filter === 'all' ? stock : stock.filter((i) => levelOf(i) === filter)), [stock, filter]);
  const rows = paginate(shown, clampPage(page, shown.length));
  const pictures = useStockPictures(useMemo(() => [...new Set([...wall, ...rows])], [wall, rows]));
  const warehouseName = (id: string | null) => data.warehouses.find((w) => w.id === id)?.name ?? null;

  if (loading) return <div className="page-gutter flex justify-center py-24"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (!ov) {
    return (
      <div className="page-gutter py-7">
        <HubEmptyState
          icon={AlertTriangle}
          title="The stock overview could not be read"
          description={`${failed.overview ?? 'No answer from the server'} — this is not a statement that the warehouse is empty.`}
          action={<Button variant="outline" onClick={() => setReloadKey((k) => k + 1)}><RotateCw className="h-4 w-4" />Retry</Button>}
        />
      </div>
    );
  }

  const go = (tab: string) => () => onNavigate?.(tab);
  const mixedCurrencies = (val?.currencies?.length ?? 0) > 1;
  const valueWithheld = ov.valuation_status === 'withheld';
  const missingCost = ov.items_missing_cost ?? 0;
  const value = valueWithheld || failed.valuation || ov.total_value == null || ov.valuation_status === 'no_stock' ? null : ov.total_value;
  const valueNote = [
    'Stock Value',
    missingCost > 0 && `${missingCost} missing cost`,
    mixedCurrencies && 'mixed currencies, not converted',
  ].filter(Boolean).join(' · ');
  const current = wall.find((i) => i.id === picked) ?? wall[0];
  const onHand = Number(ov.total_on_hand);
  const reserved = Number(ov.total_reserved);

  return (
    <>
      <div className="page-gutter page-head space-y-7 pb-8 pt-7">
        <div className="flex flex-wrap items-end gap-x-14 gap-y-7">
          <div className="min-w-0 flex-[1.7_1_min(28rem,100%)]">
            <p className="mb-2.5 text-base text-muted-foreground">Warehouse</p>
            <h1 className="mb-6 max-w-[22em] text-balance text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-[-0.035em]">{headline(ov)}</h1>
            {value !== null ? (
              <>
                <HubMosaicNumber value={fmtMoney(value, val?.currencies?.[0])} className="max-w-[440px]" />
                <p className="mt-4 text-base text-muted-foreground">{valueNote}</p>
              </>
            ) : (
              <>
                {ov.items > 0 && <HubMosaicNumber value={formatNumber(ov.items)} className="max-w-[440px]" />}
                <p className="mt-4 text-base text-muted-foreground">
                  {ov.items > 0 && 'Stock Items. '}
                  {valueWithheld ? 'Stock Value is shown to finance roles only.'
                    : failed.valuation ? `Stock Value could not be read (${failed.valuation}).`
                      : ov.items > 0 ? 'Stock Value is not known yet.'
                        : 'A material appears here with its picture and quantity once it is received.'}
                </p>
              </>
            )}
          </div>
          {ov.items > 0 && <div className="min-w-0 flex-[1_1_min(21rem,100%)]">
            <h2 className="mb-3 text-lg font-medium">Units on Hand: {formatNumber(onHand)}</h2>
            <HubSplitBar
              parts={[
                { label: 'Free', value: Math.max(onHand - reserved, 0), display: formatNumber(onHand - reserved), tone: 'accent' },
                { label: 'Units Reserved', value: reserved, display: formatNumber(reserved), tone: 'strong' },
              ]}
            />
            <p className="mt-3 text-sm text-muted-foreground">{many(ov.items, 'stock item')} in {many(ov.warehouses, 'warehouse')} · {formatNumber(ov.low_stock)} low stock · {formatNumber(ov.out_of_stock)} out of stock</p>
          </div>}
        </div>

        {current ? (
          <div className="flex flex-wrap items-stretch gap-5">
            <section aria-label="Largest stock" className="min-w-0 flex-[3_1_min(38rem,100%)]">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
                <h2 className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium tracking-tight">
                  <Boxes aria-hidden="true" className="h-5 w-5 text-primary" />On the Shelves
                </h2>
                <span className="text-sm text-muted-foreground">Largest quantity first</span>
              </div>
              <HubMaterialWall
                tiles={wall.map((i) => ({ id: i.id, imageUrl: pictures[i.id], title: i.name, value: qty(i.qty_on_hand, i.unit) }))}
                selectedId={current.id}
                onSelect={setPicked}
              />
            </section>

            <section aria-live="polite" className="on-photo flex min-w-0 flex-[1_1_min(17rem,100%)] flex-col gap-3 rounded-[1.5rem] bg-[hsl(var(--notice))] p-6 text-white">
              <h2 className="text-xl font-medium leading-tight">{current.name}</h2>
              <p className="flex items-center gap-2 text-sm text-white/80">
                <MapPin aria-hidden="true" className="h-4 w-4 shrink-0" />
                {[warehouseName(current.warehouse_id), current.location].filter(Boolean).join(' · ') || 'No location recorded'}
              </p>
              <div className="rounded-xs bg-[hsl(var(--on-photo-track))] px-[1.125rem] py-4">
                <p className="text-sm text-white">On Hand</p>
                <p className="text-[1.875rem] font-medium leading-tight tracking-tight tabular-nums text-white">{qty(current.qty_on_hand, current.unit)}</p>
              </div>
              <dl>
                {([
                  ['Reserved', qty(current.qty_reserved, current.unit)],
                  ['Free', qty(current.qty_on_hand - current.qty_reserved, current.unit)],
                  ['Reorder', current.reorder_point > 0 ? qty(current.reorder_point, current.unit) : '—'],
                  ['SKU', current.sku ?? '—'],
                ] as const).map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3 border-b border-[hsl(var(--on-photo-track))] py-2.5">
                    <dt className="text-sm text-white/80">{k}</dt>
                    <dd className="truncate text-base font-medium tabular-nums text-white">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-auto pt-2"><Button onClick={go('inventory')}><ArrowRight className="h-4 w-4" />Open inventory</Button></div>
            </section>
          </div>
        ) : data.items === null ? (
          <p className="text-base text-muted-foreground">The stock list could not be read. This is not a statement that the shelves are empty.</p>
        ) : (
          <HubEmptyState
            icon={WarehouseIcon}
            title={ov.pending_intake > 0 ? `${many(ov.pending_intake, 'supplier line')} waiting to be added` : 'No stock yet'}
            description={ov.pending_intake > 0
              ? 'They came in on supplier documents. Nothing enters stock until you approve it.'
              : 'Add a product with the quantity you hold, or import your opening stock.'}
            action={<Button onClick={go('inventory')}><ArrowRight className="h-4 w-4" />Open inventory</Button>}
          />
        )}
      </div>

      <HubLowerBand showLabel="Show the work" hideLabel="Hide the work" storageKey="mk-warehouse-work">
        <div className="space-y-12">
          <div className="columns-ruled lg:grid-cols-2">
            <HubSection
              icon={AlertTriangle}
              title="Low Stock"
              actions={low.length > 0 && onNavigate ? <Button size="sm" variant="ghost" onClick={go('inventory')}><ArrowRight className="h-4 w-4" />Manage in inventory</Button> : undefined}
            >
              {failed.low ? (
                <p className="text-sm text-destructive">The low-stock list could not be read ({failed.low}) — this is not a statement that nothing is low.</p>
              ) : low.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing below its reorder point.</p>
              ) : (
                <>
                  {paginate(low, lowPage).map((it) => (
                    <HubListRow
                      key={it.id}
                      icon={it.qty_on_hand <= 0 ? PackageX : AlertTriangle}
                      attention
                      title={it.name}
                      detail={[`${qty(it.qty_on_hand, it.unit)} on hand`, `reorder at ${qty(it.reorder_point)}`, it.sku].filter(Boolean).join(' · ')}
                      end={(
                        <Button size="sm" variant="outline" disabled={reordering === it.id} onClick={() => reorder(it)}>
                          {reordering === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />}Reorder
                        </Button>
                      )}
                    />
                  ))}
                  <TablePagination page={lowPage} total={low.length} onPageChange={setLowPage} label="items" />
                </>
              )}
            </HubSection>

            <HubSection icon={PackageCheck} title="Waiting for You">
              <HubListRow
                icon={Inbox} attention={ov.pending_intake > 0} title="Pending Intake"
                detail={ov.pending_intake > 0 ? `${many(ov.pending_intake, 'supplier line')} to review` : 'Nothing to review'}
                end={<Button size="sm" variant="outline" onClick={go('inventory')}><ArrowRight className="h-4 w-4" />Review</Button>}
              />
              <HubListRow
                icon={Truck} attention={!!data.dispatch} title="Dispatch"
                detail={data.dispatch === null ? 'The dispatch list could not be read' : data.dispatch > 0 ? `${many(data.dispatch, 'order')} to send` : 'No order to send'}
                end={<Button size="sm" variant="outline" onClick={go('dispatch')}><ArrowRight className="h-4 w-4" />Open</Button>}
              />
              <HubListRow
                icon={ClipboardList} attention={ov.open_counts > 0} title="Open Counts"
                detail={ov.open_counts > 0 ? `${many(ov.open_counts, 'count')} not posted yet` : 'No count in progress'}
                end={<Button size="sm" variant="outline" onClick={go('counts')}><ArrowRight className="h-4 w-4" />Open</Button>}
              />
              <HubListRow
                icon={ArrowLeftRight} title="Movements"
                detail={`${many(ov.movements_7d ?? 0, 'movement')} in the last 7 days`}
                end={<Button size="sm" variant="outline" onClick={go('movements')}><ArrowRight className="h-4 w-4" />Open</Button>}
              />
            </HubSection>
          </div>

          <div className="columns-ruled lg:grid-cols-2">
            <HubSection
              icon={Ship} title="On the Way"
              actions={<Button size="sm" variant="ghost" onClick={go('inbound')}><ArrowRight className="h-4 w-4" />Inbound</Button>}
            >
              {data.shipments === null ? <p className="text-sm text-muted-foreground">Shipments could not be read.</p>
                : data.shipments.length === 0 ? <p className="text-sm text-muted-foreground">No shipment is being tracked.</p>
                  : data.shipments.slice(0, 5).map((x) => (
                    <HubListRow
                      key={x.id} icon={ARRIVED.has(x.status) ? PackageCheck : Ship} attention={ARRIVED.has(x.status)} title={x.reference}
                      detail={[[x.origin, x.destination].filter(Boolean).join(' → '), x.order?.order_number].filter(Boolean).join(' · ') || x.carrier}
                      end={ARRIVED.has(x.status) ? 'Arrived, to receive' : x.eta ? formatDate(x.eta) : 'No date yet'}
                    />
                  ))}
            </HubSection>

            {val && (val.by_warehouse.length > 0 || val.items_missing_cost > 0) && (
              <HubSection
                icon={Coins} title="Stock Valuation" note={fmtMoney(val.total_value, val.currencies?.[0])}
                actions={<Button size="sm" variant="ghost" onClick={go('valuation')}><ArrowRight className="h-4 w-4" />Valuation</Button>}
              >
                {val.by_warehouse.map((w) => (
                  <HubListRow
                    key={w.warehouse_id ?? 'none'} icon={WarehouseIcon} title={w.warehouse_name} detail={many(w.items, 'item')}
                    end={<span className="text-base font-medium tabular-nums text-foreground">{fmtMoney(w.value, val.currencies?.[0])}</span>}
                  />
                ))}
                {val.items_missing_cost > 0 && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    {many(val.items_missing_cost, 'item')} with stock {val.items_missing_cost === 1 ? 'has' : 'have'} no cost on the stock movements — receive with a cost to value {val.items_missing_cost === 1 ? 'it' : 'them'}.
                  </p>
                )}
                {val.currencies.length > 1 && (
                  <p className="mt-2 text-sm text-muted-foreground">Mixed cost currencies ({val.currencies.join(', ')}) — totals are unconverted sums.</p>
                )}
              </HubSection>
            )}
          </div>

          {stock.length > 0 && (
            <HubSection
              icon={Boxes} title="Inventory"
              actions={(
                <HubSegmented<StockFilter>
                  aria-label="Stock level"
                  value={filter}
                  onChange={(v) => { setFilter(v); setPage(1); }}
                  options={[{ value: 'all', label: 'All' }, { value: 'low', label: 'Low Stock' }, { value: 'out', label: 'Out of Stock' }]}
                />
              )}
            >
              <div className="overflow-hidden rounded-[1.25rem] border border-hairline bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="hidden md:table-cell">Warehouse</TableHead>
                      <TableHead className="hidden sm:table-cell">Status</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Reserved</TableHead>
                      <TableHead className="hidden text-right lg:table-cell">Reorder</TableHead>
                      <TableHead className="text-right">On Hand</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 && (
                      <TableRow><TableCell colSpan={6}>
                        <HubEmptyState
                          variant="filtered" title="No material at this level"
                          action={<Button variant="outline" onClick={() => setFilter('all')}><RotateCw className="h-4 w-4" />Clear filter</Button>}
                        />
                      </TableCell></TableRow>
                    )}
                    {rows.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <HubMaterialImage src={pictures[i.id]} className="h-9 w-9 shrink-0 rounded-xs" iconClassName="h-4 w-4" />
                            <div className="min-w-0">
                              <div className="truncate font-medium">{i.name}</div>
                              <div className="truncate text-xs text-muted-foreground">{i.sku ?? '—'}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground md:table-cell">{[warehouseName(i.warehouse_id), i.location].filter(Boolean).join(' · ') || '—'}</TableCell>
                        <TableCell className="hidden sm:table-cell"><LevelTag item={i} /></TableCell>
                        <TableCell className="hidden text-right tabular-nums text-muted-foreground md:table-cell">{qty(i.qty_reserved)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums text-muted-foreground lg:table-cell">{i.reorder_point > 0 ? qty(i.reorder_point) : '—'}</TableCell>
                        <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{qty(i.qty_on_hand, i.unit)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="text-[1.0625rem] font-semibold">{many(shown.length, 'item')}</TableCell>
                      <TableCell colSpan={4} className="hidden sm:table-cell" />
                      <TableCell className="whitespace-nowrap text-right text-[1.0625rem] font-semibold tabular-nums">{filter === 'all' && value !== null ? fmtMoney(value, val?.currencies?.[0]) : ''}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
              <TablePagination page={page} total={shown.length} onPageChange={setPage} label="items" />
            </HubSection>
          )}
        </div>
      </HubLowerBand>
    </>
  );
};
