/** The room's bill of materials and "Add to quote" (#656). Quantities and prices come from SQL; this only formats them. */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, ListChecks, Loader2, Package } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { sceneStudioService, type SceneQuantity } from '@/services/sceneStudioService';
import { formatNumber } from '@/utils/decimal';

const qty = (n: number) => formatNumber(n, { maxDecimals: 2 });

export const SceneQuote: React.FC<{
  sceneId: string;
  workspaceId: string;
  /** Changes whenever a finish or a placed product changes, so an open list re-reads. */
  contentKey: string;
  onAddProduct(): void;
}> = ({ sceneId, workspaceId, contentKey, onAddProduct }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<SceneQuantity[] | null>(null);
  const [quotes, setQuotes] = useState<Array<{ id: string; name: string }> | null>(null);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try { setRows(await sceneStudioService.materialQuantities(sceneId)); } catch (e) {
      setRows(null);
      setFailure(e instanceof Error ? e.message : String(e));
    }
  }, [sceneId]);

  useEffect(() => { if (open) void load(); }, [open, load, contentKey]);
  useEffect(() => {
    if (!open || quotes) return;
    sceneStudioService.openQuotes(workspaceId).then(setQuotes).catch(() => setQuotes([]));
  }, [open, quotes, workspaceId]);

  const setWaste = async (productId: string, pct: number) => {
    try {
      await sceneStudioService.setProductWaste(sceneId, productId, Math.min(100, Math.max(0, pct)));
      await load();
    } catch (e) {
      toast({ title: 'The waste could not be changed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  const add = async () => {
    if (!quoteId) return;
    setBusy(true);
    try {
      const r = await sceneStudioService.addToQuote(sceneId, quoteId);
      setAdded(quoteId);
      toast({
        title: `${r.lines_added} line${r.lines_added === 1 ? '' : 's'} added to the quote`,
        description: r.lines_without_price ? `${r.lines_without_price} without a price: they are marked call for price.` : 'Every line is priced.',
      });
    } catch (e) {
      toast({ title: 'The room could not be added to the quote', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2 border-t border-hairline pt-3">
      <Button size="sm" variant="outline" className="w-full gap-1.5" onClick={() => setOpen((o) => !o)}>
        <ListChecks className="h-3.5 w-3.5" />{open ? 'Hide Bill of Materials' : 'Bill of Materials and Quote'}
      </Button>
      {open && (
        <div className="space-y-2">
          {failure && <p className="text-[11px] text-destructive">The quantities could not be read: {failure}</p>}
          {!rows && !failure && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          {rows && rows.length === 0 && (
            <HubEmptyState
              icon={Package}
              title="No products in this room"
              description="Lay a product on a floor or wall, or place one, and it is counted here."
              action={<Button size="sm" variant="outline" onClick={onAddProduct}>Add a product</Button>}
            />
          )}
          {rows && rows.length > 0 && (
            <div className="table-scroll">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 font-semibold">Product</th>
                    <th className="py-1 text-right font-semibold">Quantity</th>
                    <th className="py-1 text-right font-semibold">Waste %</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.product_id} className="border-t border-hairline align-top">
                      <td className="py-1 pr-2">
                        <div className="font-medium">{r.product_name}</div>
                        <div className="text-muted-foreground">
                          {r.faces ? `${r.faces} · ${qty(r.area_m2 ?? 0)} m² net` : null}
                          {r.faces && r.placed_count ? ' · ' : null}
                          {r.placed_count ? `placed ${r.placed_count}×` : null}
                        </div>
                      </td>
                      <td className="py-1 text-right tabular-nums">{qty(r.quantity)} {r.unit === 'sqm' ? 'm²' : 'pcs'}</td>
                      <td className="w-16 py-1 pl-2 text-right">
                        {r.unit === 'sqm' ? (
                          <Input
                            key={`${r.product_id}:${r.waste_pct}`}
                            type="number"
                            min={0}
                            max={100}
                            aria-label={`Waste for ${r.product_name}`}
                            className="h-7 text-right text-[11px] tabular-nums"
                            defaultValue={r.waste_pct ?? 0}
                            onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== r.waste_pct) void setWaste(r.product_id, v); }}
                          />
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows && rows.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs">Add to Quote</Label>
              <Select value={quoteId ?? undefined} onValueChange={(v) => { setQuoteId(v); setAdded(null); }}>
                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={quotes?.length === 0 ? 'No open quotes' : 'Choose an open quote'} /></SelectTrigger>
                <SelectContent>{(quotes ?? []).map((q) => <SelectItem key={q.id} value={q.id} className="text-xs">{q.name}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!quoteId || busy} onClick={() => void add()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}Add Everything to the Quote
              </Button>
              {added && <Link className="block text-[11px] underline" to={`/quotes/${added}`}>Open the quote</Link>}
              <p className="text-[11px] text-muted-foreground">Floors, walls and splashbacks are measured from the room, less doors and windows, plus the waste above. Prices come from your price list for the quote&apos;s customer.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
