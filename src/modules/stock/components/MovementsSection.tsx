import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, Boxes, History, Loader2, PackagePlus, PackageMinus, SlidersHorizontal, X } from 'lucide-react';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { figure } from '../figure';
import { StockList } from './StockList';
import { stockService, type StockMovement } from '../services/stockService';
import { humanizeLabel } from '@/utils/humanize';
import { formatDate } from '@/utils/datetime';

const DIR_META: Record<string, { icon: React.ElementType; label: string; cls: string }> = {
  in: { icon: PackagePlus, label: 'Received', cls: 'text-foreground' },
  out: { icon: PackageMinus, label: 'Issued', cls: 'text-foreground' },
  adjust: { icon: SlidersHorizontal, label: 'Adjusted', cls: 'text-muted-foreground' },
};

const fmtWhen = (iso: string) => {
  try { return formatDate(iso, { withTime: true }); } catch { return iso; }
};

const FIELDS: HubTableField<StockMovement>[] = [
  { id: 'item', sortValue: (r) => r.item?.name,
    searchText: (r) => `${r.item?.name ?? ''} ${r.item?.sku ?? ''} ${r.reason ?? ''} ${humanizeLabel(r.source_type ?? 'manual')}` },
  { id: 'when', sortValue: (r) => r.occurred_at },
  { id: 'type', filterValue: (r) => r.direction, filterLabel: 'Type', filterOptionLabel: (v) => DIR_META[v]?.label ?? v },
  { id: 'quantity', sortValue: (r) => r.quantity },
  { id: 'source', filterValue: (r) => r.source_type ?? 'manual', filterLabel: 'Source', filterOptionLabel: (v) => humanizeLabel(v) },
];

const COLUMNS: HubColumn<StockMovement>[] = [
  { id: 'item', header: 'Item', cell: (r) => <span className="font-medium">{r.item?.name ?? '—'}</span> },
  { id: 'sku', header: 'SKU', cell: (r) => (r.item?.sku ? <span className="whitespace-nowrap font-mono text-xs">{r.item.sku}</span> : <HubCellEmpty />) },
  { id: 'when', header: 'When', cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{fmtWhen(r.occurred_at)}</span> },
  { id: 'type', header: 'Type', cell: (r) => {
    const meta = DIR_META[r.direction] ?? DIR_META.adjust;
    const Icon = meta.icon;
    return <span className={`inline-flex items-center gap-1.5 ${meta.cls}`}><Icon className="h-4 w-4 text-primary" />{meta.label}</span>;
  } },
  { id: 'reason', header: 'Reason', cell: (r) => r.reason ?? <HubCellEmpty /> },
  { id: 'source', header: 'Source', cell: (r) => humanizeLabel(r.source_type ?? 'manual') },
  { id: 'quantity', header: 'Quantity', align: 'right', cell: (r) => (
    <span className="font-medium">{r.quantity}{r.item?.unit ? <span className="text-xs text-muted-foreground"> {r.item.unit}</span> : null}</span>
  ) },
];

export const MovementsSection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const page = await stockService.pageMovements(workspaceId, { limit: 500, from: from || undefined, to: to || undefined });
        if (!cancelled) { setRows(page.rows); setHasMore(page.hasMore); setLoadError(null); }
      } catch (err: any) {
        if (!cancelled) { setRows([]); setHasMore(false); setLoadError(err?.message ?? 'unknown error'); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [workspaceId, toast, from, to, reloadKey]);

  const loadOlder = async () => {
    const last = rows[rows.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const page = await stockService.pageMovements(workspaceId, { limit: 500, before: last.occurred_at, from: from || undefined, to: to || undefined });
      setRows((prev) => [...prev, ...page.rows]);
      setHasMore(page.hasMore);
    } catch (err: any) {
      toast({ title: 'Could not load older movements', description: err?.message, variant: 'destructive' });
    } finally { setLoadingMore(false); }
  };

  const known = !loading && !loadError;
  const count = (d: string) => figure(rows.filter((r) => r.direction === d).length, known);
  const dated = !!(from || to);

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Stock Movements', icon: ArrowLeftRight, value: figure(rows.length, known),
          note: hasMore ? 'The newest ones are loaded. Load older to see the rest.' : dated ? 'In the dates you chose.' : 'Every change to a quantity, newest first.',
        }}
        figures={[
          { label: 'Received', value: count('in'), icon: PackagePlus },
          { label: 'Issued', value: count('out'), icon: PackageMinus },
          { label: 'Adjusted', value: count('adjust'), icon: SlidersHorizontal },
        ]}
      />
      <StockList
        rows={rows} rowId={(r) => r.id} columns={COLUMNS} fields={FIELDS} noun="movements" loading={loading}
        failed={loadError ? `${loadError}. This is not a statement that nothing moved.` : null}
        onRetry={() => setReloadKey((k) => k + 1)}
        searchPlaceholder="Item, reason or source"
        leading={<>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" aria-label="From date" title="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" aria-label="To date" title="To" />
        </>}
        actions={hasMore && (
          <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadOlder()}>
            {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}Load older
          </Button>
        )}
        empty={dated ? {
          icon: ArrowLeftRight, title: 'No movements in these dates', description: 'Clear the dates to see every movement.',
          action: <Button size="sm" variant="outline" onClick={() => { setFrom(''); setTo(''); }}><X className="h-4 w-4" />Clear dates</Button>,
        } : {
          icon: ArrowLeftRight, title: 'No stock movements yet',
          description: 'A movement is written each time stock is received, issued, transferred or corrected by a count.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=inventory"><Boxes className="h-4 w-4" />Open inventory</Link></Button>,
        }}
      />
    </div>
  );
};
