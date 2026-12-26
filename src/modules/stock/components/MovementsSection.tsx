import React, { useEffect, useMemo, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { ArrowLeftRight, Loader2, PackagePlus, PackageMinus, SlidersHorizontal, Search, RotateCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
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

export const MovementsSection: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(1);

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

  const [direction, setDirection] = useState('all');
  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => (direction === 'all' || r.direction === direction) && `${r.item?.name ?? ''} ${r.item?.sku ?? ''} ${r.reason ?? ''} ${r.source_type ?? ''}`.toLowerCase().includes(s));
  }, [rows, q, direction]);

  // Narrowing the filter shrinks the row set — without this a deep page goes blank.
  useEffect(() => { setPage((p) => clampPage(p, visible.length)); }, [visible.length]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2"><ArrowLeftRight className="h-5 w-5 text-primary" /> Stock Movements</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" aria-label="From date" title="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" aria-label="To date" title="To" />
          <Select value={direction} onValueChange={setDirection}>
            <SelectTrigger className="h-8 w-36 text-xs" aria-label="Movement type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {Object.entries(DIR_META).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item, reason, source…" className="h-8 w-52 pl-7 text-xs" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : loadError ? (
          <HubEmptyState
            title="Movements could not be read"
            description={`${loadError} — this is not a statement that nothing moved.`}
            action={<Button size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}><RotateCw className="h-4 w-4" />Retry</Button>}
          />
        ) : (
          <div className="table-scroll relative">
          <table className="w-full text-sm">
            <thead className="text-sm font-semibold text-muted-foreground">
              <tr className="border-b border-hairline">
                <th className="px-4 py-[0.8125rem] text-left">When</th>
                <th className="px-4 py-[0.8125rem] text-left">Item</th>
                <th className="px-4 py-[0.8125rem] text-left">Type</th>
                <th className="px-4 py-[0.8125rem] text-right">Qty</th>
                <th className="px-4 py-[0.8125rem] text-left">Reason</th>
                <th className="px-4 py-[0.8125rem] text-left">Source</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">{rows.length === 0 ? 'No stock movements yet.' : 'No movements match the filter.'}</td></tr>
              )}
              {paginate(visible, page).map((r) => {
                const meta = DIR_META[r.direction] ?? DIR_META.adjust;
                const Icon = meta.icon;
                return (
                  <tr key={r.id} className="border-b border-hairline">
                    <td className="px-4 py-[0.8125rem] whitespace-nowrap text-xs text-muted-foreground">{fmtWhen(r.occurred_at)}</td>
                    <td className="px-4 py-[0.8125rem] font-medium">
                      {r.item?.name ?? '—'}
                      {r.item?.sku && <span className="ml-2 whitespace-nowrap font-mono text-xs text-muted-foreground">{r.item.sku}</span>}
                    </td>
                    <td className="px-4 py-[0.8125rem]"><span className={`inline-flex items-center gap-1.5 text-sm ${meta.cls}`}><Icon className="h-4 w-4 text-primary" />{meta.label}</span></td>
                    <td className="px-4 py-[0.8125rem] text-right font-medium">{r.quantity}{r.item?.unit ? <span className="text-xs text-muted-foreground"> {r.item.unit}</span> : null}</td>
                    <td className="px-4 py-[0.8125rem] text-muted-foreground">{r.reason ?? '—'}</td>
                    <td className="px-4 py-[0.8125rem] text-xs text-muted-foreground">{humanizeLabel(r.source_type ?? 'manual')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {!loading && !loadError && <TablePagination page={page} total={visible.length} onPageChange={setPage} label="movements" />}
        {!loading && !loadError && hasMore && (
          <div className="flex items-center justify-between gap-2 border-t border-hairline px-4 py-2 text-xs text-muted-foreground">
            <span>Showing the newest {rows.length} movements{from || to ? ' in this date range' : ''}. Search covers only what is loaded.</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={loadingMore} onClick={() => void loadOlder()}>
              {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load older
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
