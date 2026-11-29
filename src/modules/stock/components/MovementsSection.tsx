import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, PackagePlus, PackageMinus, SlidersHorizontal, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { stockService, type StockMovement } from '../services/stockService';
import { formatDate } from '@/utils/datetime';

const DIR_META: Record<string, { icon: React.ElementType; label: string; cls: string }> = {
  in: { icon: PackagePlus, label: 'Received', cls: 'text-emerald-600 dark:text-emerald-400' },
  out: { icon: PackageMinus, label: 'Issued', cls: 'text-red-500 dark:text-red-400' },
  adjust: { icon: SlidersHorizontal, label: 'Adjusted', cls: 'text-amber-600 dark:text-amber-400' },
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

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) => `${r.item?.name ?? ''} ${r.item?.sku ?? ''} ${r.reason ?? ''} ${r.source_type ?? ''}`.toLowerCase().includes(s));
  }, [rows, q]);

  // Narrowing the filter shrinks the row set — without this a deep page goes blank.
  useEffect(() => { setPage((p) => clampPage(p, visible.length)); }, [visible.length]);

  return (
    <Card>
      <CardHeader className="border-b border-border/60 px-5 py-3 flex flex-row items-center justify-between gap-2">
        <CardTitle>Stock Movements</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" aria-label="From date" title="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" aria-label="To date" title="To" />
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
            action={<Button size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}>Retry</Button>}
          />
        ) : (
          <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="px-4 py-2 text-left">When</th>
                <th className="px-4 py-2 text-left">Item</th>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-right">Qty</th>
                <th className="px-4 py-2 text-left">Reason</th>
                <th className="px-4 py-2 text-left">Source</th>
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
                  <tr key={r.id} className="border-b border-border/30">
                    <td className="px-4 py-2 whitespace-nowrap text-xs text-muted-foreground">{fmtWhen(r.occurred_at)}</td>
                    <td className="px-4 py-2 font-medium">
                      {r.item?.name ?? '—'}
                      {r.item?.sku && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{r.item.sku}</span>}
                    </td>
                    <td className="px-4 py-2"><span className={`text-sm inline-flex items-center ${meta.cls}`}><Icon className="h-3 w-3 mr-1" />{meta.label}</span></td>
                    <td className="px-4 py-2 text-right font-medium">{r.quantity}{r.item?.unit ? <span className="text-xs text-muted-foreground"> {r.item.unit}</span> : null}</td>
                    <td className="px-4 py-2 text-muted-foreground">{r.reason ?? '—'}</td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">{r.source_type ?? 'manual'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {!loading && !loadError && <TablePagination page={page} total={visible.length} onPageChange={setPage} label="movements" />}
        {!loading && !loadError && hasMore && (
          <div className="flex items-center justify-between gap-2 border-t border-hairline px-4 py-2 text-[11px] text-muted-foreground">
            <span>Showing the newest {rows.length} movements{from || to ? ' in this date range' : ''}. Search covers only what is loaded.</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={loadingMore} onClick={() => void loadOlder()}>
              {loadingMore ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : null} Load older
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
