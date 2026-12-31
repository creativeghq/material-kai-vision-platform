import { countOf } from '@/utils/countOf';
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles, ShoppingCart, TrendingUp, TrendingDown, Minus, AlertTriangle, ArrowLeftRight, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { CreditTopUpDialog, type CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import { stockService, type ForecastCandidate } from '../services/stockService';
import { ContainerFillNotice } from '@/modules/stock/components/ContainerFillNotice';

const TrendBadge: React.FC<{ t: ForecastCandidate['trend'] }> = ({ t }) => {
  if (t === 'accelerating') return <span className="inline-flex items-center text-xs text-primary"><TrendingUp className="h-3 w-3 mr-1" />Rising</span>;
  if (t === 'slowing') return <span className="inline-flex items-center text-xs text-muted-foreground"><TrendingDown className="h-3 w-3 mr-1" />Slowing</span>;
  return <span className="inline-flex items-center text-xs text-muted-foreground"><Minus className="h-3 w-3 mr-1" />Steady</span>;
};

const isFlagged = (c: ForecastCandidate) => c.stockout_before_reorder || c.below_reorder;

const FIELDS: HubTableField<ForecastCandidate>[] = [
  { id: 'item', sortValue: (c) => c.name, searchText: (c) => `${c.name} ${c.sku ?? ''}` },
  { id: 'need', filterValue: (c) => (isFlagged(c) ? 'yes' : 'no'), filterLabel: 'Need',
    filterOptionLabel: (v) => (v === 'yes' ? 'Will Run Short' : 'Covered') },
  { id: 'supplier', filterValue: (c) => (c.has_supplier ? 'yes' : 'no'), filterLabel: 'Supplier',
    filterOptionLabel: (v) => (v === 'yes' ? 'Has a Supplier' : 'No Supplier') },
  { id: 'velocity', sortValue: (c) => c.velocity_per_day },
  { id: 'cover', sortValue: (c) => c.days_of_cover },
  { id: 'lead', sortValue: (c) => c.lead_time_days },
  { id: 'priority', sortValue: (c) => c.priority },
];

export const ResupplySection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<ForecastCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiRan, setAiRan] = useState(false);
  const [reordering, setReordering] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  /** Out of credits is an offer, not a wall — see CreditTopUpDialog. */
  const [topUpRequest, setTopUpRequest] = useState<CreditTopUpRequest | null>(null);

  // Flagged = will run short (stockout risk or below reorder point) AND has a supplier to order from.
  const flagged = rows.filter((c) => c.has_supplier && (c.stockout_before_reorder || c.below_reorder));

  const load = async () => {
    setLoading(true);
    try { setRows(await stockService.forecast(workspaceId)); setAiRan(false); setLoadError(null); }
    catch (err: any) {
      setRows([]); setLoadError(err?.message ?? 'unknown error');
      toast({ title: 'Failed to load forecast', description: err?.message, variant: 'destructive' });
    }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [workspaceId]);

  const runAi = async () => {
    if (!confirm('Run the AI resupply forecast? This costs 5 credits.')) return;
    setAiBusy(true);
    try {
      const res = await stockService.aiForecast(workspaceId);
      // The offer, not a dead-end toast: 5 credits is the smallest thing in the app to be
      // refused for, and the forecast is one click away once they are bought.
      if ((res as any)?.code === 'insufficient_credits') { setTopUpRequest({ action: 'run the resupply forecast', required: 5 }); return; }
      // Prefer the AI-ranked list when present; else keep the deterministic order.
      setRows(res.recommendations.length ? res.recommendations : res.candidates);
      setAiRan(res.recommendations.length > 0);
      toast({ title: 'AI forecast ready', description: `${countOf(res.recommendations.length, 'prioritised recommendation')}.` });
    } catch (err: any) {
      toast({ title: 'AI forecast failed', description: err?.message, variant: 'destructive' });
    } finally { setAiBusy(false); }
  };

  /** Synchronous in-flight latch (#355 WH-3). */
  const inFlightReorders = useRef<Set<string>>(new Set());
  const bulkRunning = useRef(false);

  const reorder = async (c: ForecastCandidate) => {
    if (inFlightReorders.current.has(c.warehouse_item_id) || bulkRunning.current) return;
    if (!confirm(`Draft a replenishment PO for "${c.name}"${c.recommended_order_qty ? ` (${c.recommended_order_qty} ${c.unit})` : ''}? This costs 2 credits.`)) return;
    // Latched after the confirm and before the first await — the queued second click reaches
    // here with the id already present and returns.
    if (inFlightReorders.current.has(c.warehouse_item_id)) return;
    inFlightReorders.current.add(c.warehouse_item_id);
    setReordering(c.warehouse_item_id);
    try {
      const r = await stockService.reorder(workspaceId, c.warehouse_item_id, c.recommended_order_qty ? { quantity: c.recommended_order_qty } : {});
      if (!r.ok) { toast({ title: 'Could not reorder', description: r.message, variant: 'destructive' }); return; }
      const channel = r.supplier_is_app_user ? 'in-app supplier (portal)' : 'supplier (email)';
      // Name the round-up when it happened. Quantity is the number the supplier will be asked
      // for, and it is no longer necessarily the number we asked this function for (#332 step 2).
      const moqNote = r.moq_rounded ? ` Raised from ${r.quantity_requested} — supplier minimum ${r.moq}.` : '';
      toast({
        title: r.moq_rounded ? 'Reorder drafted at the supplier minimum' : 'Reorder Drafted',
        description: `${r.quantity} ${c.unit} of ${r.item_name} from ${r.supplier_name ?? 'supplier'} → ${channel}.${moqNote}`,
      });
    } catch (err: any) { toast({ title: 'Reorder failed', description: err?.message, variant: 'destructive' }); }
    finally { inFlightReorders.current.delete(c.warehouse_item_id); setReordering(null); }
  };

  // Draft a replenishment PO for every flagged item in one go (each is an independent, credit-metered
  // reorder → its supplier's draft PO). Sequential so a mid-run failure stops cleanly.
  const reorderAll = async () => {
    if (flagged.length === 0 || bulkRunning.current) return;
    if (!confirm(`Draft replenishment POs for ${countOf(flagged.length, 'flagged item')}? This costs 2 credits each (${flagged.length * 2} total).`)) return;
    if (bulkRunning.current) return;
    bulkRunning.current = true;
    setBulkBusy(true);
    let drafted = 0;
    const skipped: string[] = [];
    try {
      for (const c of flagged) {
        setReordering(c.warehouse_item_id);
        try {
          const r = await stockService.reorder(workspaceId, c.warehouse_item_id, c.recommended_order_qty ? { quantity: c.recommended_order_qty } : {});
          if (r.ok) drafted++; else skipped.push(`${c.name}: ${(r as { message?: string }).message ?? 'not drafted'}`);
        } catch (err: any) { skipped.push(`${c.name}: ${err?.message ?? 'error'}`); }
      }
      // Name what was NOT drafted, or the operator re-runs the whole batch and duplicates the rest.
      toast({
        title: `${countOf(drafted, 'PO')} drafted${skipped.length ? ` · ${skipped.length} not drafted` : ''}`,
        description: skipped.length ? skipped.slice(0, 6).join(' · ') + (skipped.length > 6 ? ` · +${skipped.length - 6} more` : '') : undefined,
        variant: skipped.length ? 'destructive' : undefined,
      });
    } finally { bulkRunning.current = false; setBulkBusy(false); setReordering(null); }
  };

  const columns: HubColumn<ForecastCandidate>[] = [
    ...(aiRan ? [{ id: 'priority', header: 'Rank', cell: (c: ForecastCandidate) => c.priority ?? <HubCellEmpty /> }] : []),
    { id: 'item', header: 'Item', cell: (c) => (
      <span className="font-medium">
        {c.name}
        {c.stockout_before_reorder && (
          <span className="ml-2 inline-flex items-center text-xs text-destructive"><AlertTriangle className="mr-1 h-3 w-3" />Runs out before a delivery</span>
        )}
      </span>
    ) },
    { id: 'sku', header: 'SKU', cell: (c) => (c.sku ? <span className="whitespace-nowrap font-mono text-xs">{c.sku}</span> : <HubCellEmpty />) },
    { id: 'trend', header: 'Trend', cell: (c) => <TrendBadge t={c.trend} /> },
    { id: 'velocity', header: 'Used Per Day', align: 'right', cell: (c) => `${c.velocity_per_day} ${c.unit}` },
    { id: 'cover', header: 'Days Of Cover', align: 'right', cell: (c) => c.days_of_cover ?? <HubCellEmpty /> },
    { id: 'lead', header: 'Delivery Days', align: 'right', cell: (c) => c.lead_time_days ?? <HubCellEmpty /> },
    ...(aiRan ? [{ id: 'advice', header: 'Recommendation', cell: (c: ForecastCandidate) => (
      <div className="max-w-[22rem] text-xs text-muted-foreground">
        {c.recommended_order_qty != null && <span className="font-medium text-foreground">Order {c.recommended_order_qty} {c.unit}</span>}
        {c.order_by_days != null && <span className="ml-1 inline-flex items-center"><Clock className="mr-0.5 h-3 w-3" />within {c.order_by_days} days</span>}
        {c.reason && <div>{c.reason}</div>}
      </div>
    ) }] : []),
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (c) => (
      <Button size="sm" variant="outline" disabled={!c.has_supplier || bulkBusy || reordering === c.warehouse_item_id} title={c.has_supplier ? 'Draft a purchase order' : 'No supplier configured for this product'} onClick={() => reorder(c)}>
        {reordering === c.warehouse_item_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />}Reorder
      </Button>
    ) },
  ];

  const known = !loading && !loadError;

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Items That Will Run Short', icon: TrendingUp, value: figure(rows.filter(isFlagged).length, known),
          note: 'How fast each item is used, against how long its supplier takes to deliver.',
        }}
        figures={[
          { label: 'Items With History', value: figure(rows.length, known), note: 'Only these can be forecast' },
          { label: 'Out Before A Delivery', value: figure(rows.filter((c) => c.stockout_before_reorder).length, known), tone: known && rows.some((c) => c.stockout_before_reorder) ? 'attention' : 'default' },
          { label: 'Without A Supplier', value: figure(rows.filter((c) => !c.has_supplier).length, known), note: 'Cannot be reordered from here' },
        ]}
      />
      {/* #439: weight binds long before volume on tile, so the flagged lines are weighed first. */}
      {flagged.length > 0 && (
        <ContainerFillNotice
          workspaceId={workspaceId}
          lines={flagged
            .filter((c) => c.product_id)
            .map((c) => ({
              product_id: c.product_id as string,
              quantity: c.recommended_order_qty ?? Math.max(c.reorder_point - c.available, 0),
            }))}
        />
      )}
      <StockList
        key={aiRan ? 'ranked' : 'plain'}
        rows={rows} rowId={(c) => c.warehouse_item_id} columns={columns} fields={FIELDS} noun="items" loading={loading}
        failed={loadError ? `${loadError}. This is not a statement that nothing needs restocking.` : null}
        onRetry={() => void load()}
        searchPlaceholder="Item or SKU"
        actions={rows.length > 0 && <>
          {flagged.length > 0 && (
            <Button size="sm" variant="outline" disabled={bulkBusy || loading} onClick={reorderAll}>
              {bulkBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />}Reorder All Flagged ({flagged.length})
            </Button>
          )}
          <Button size="sm" disabled={aiBusy || loading} onClick={runAi}>
            {aiBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}AI Forecast (5 Credits)
          </Button>
        </>}
        empty={{
          icon: TrendingUp, title: 'Not enough movement history yet',
          description: 'Once items are sold or issued, the forecast ranks what to restock first.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=movements"><ArrowLeftRight className="h-4 w-4" />Open Movements</Link></Button>,
        }}
      />
      <CreditTopUpDialog open={!!topUpRequest} request={topUpRequest ?? undefined} onClose={() => setTopUpRequest(null)} />
    </div>
  );
};
