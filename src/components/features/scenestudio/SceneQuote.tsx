/** The room's bill of materials and "Add to quote" (#656). Quantities and prices come from SQL; this only formats them. */
import React, { useId, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, ListChecks, Loader2, Package } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { sceneQuoteNote } from '@/lib/scene/sceneQuoteResult';
import { sceneStudioService, type AcceptedChoice, type SceneQuantity } from '@/services/sceneStudioService';
import { formatMoney, formatNumber } from '@/utils/decimal';

const PROJECT = 'project';

const qty = (n: number) => formatNumber(n, { maxDecimals: 2 });

export const SceneQuote: React.FC<{
  sceneId: string;
  workspaceId: string;
  inProject: boolean;
  /** Changes whenever a finish or a placed product changes, so an open list re-reads. */
  contentKey: string;
  onAddProduct(): void;
}> = ({ sceneId, workspaceId, inProject, contentKey, onAddProduct }) => {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<SceneQuantity[] | null>(null);
  const [choices, setChoices] = useState<AcceptedChoice[]>([]);
  const [quotes, setQuotes] = useState<Array<{ id: string; name: string }> | null>(null);
  const [quoteId, setQuoteId] = useState<string | null>(inProject ? PROJECT : null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      const [materials, accepted] = await Promise.all([sceneStudioService.materialQuantities(sceneId), sceneStudioService.acceptedChoices(sceneId)]);
      setRows(materials);
      setChoices(accepted.filter((c) => c.price_total !== 0 && !c.from_price_list));
    } catch (e) {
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
      const r = await sceneStudioService.addToQuote(sceneId, quoteId === PROJECT ? null : quoteId);
      setAdded(r.quote_id);
      toast({
        title: `${r.lines_added} line${r.lines_added === 1 ? '' : 's'} of this room on "${r.quote_name}"`,
        description: sceneQuoteNote(r),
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
          {rows && rows.length === 0 && choices.length === 0 && (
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
                      <td className="py-1 text-right tabular-nums">{qty(r.quantity)} {r.unit === 'sqm' ? 'm²' : 'pcs'}{r.unit === 'sqm' && r.placed_count ? <div>+ {r.placed_count} pcs</div> : null}</td>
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
          {choices.length > 0 && (
            <div className="space-y-1 text-[11px]">
              <div className="font-semibold text-muted-foreground">Chosen by the Client</div>
              {choices.map((c) => (
                <div key={c.id} className="flex items-baseline justify-between gap-2 border-t border-hairline py-1">
                  <span>{c.part}: {c.label}{!c.shown && <span className="block text-muted-foreground">Not quoted: the room has changed since.</span>}</span>
                  <span className="shrink-0 tabular-nums">{c.price_total > 0 ? '+' : ''}{formatMoney(c.price_total, c.currency)}</span>
                </div>
              ))}
            </div>
          )}
          {rows && (rows.length > 0 || choices.length > 0) && (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-quote-id`} className="text-xs">Add to Quote</Label>
              <Select value={quoteId ?? undefined} onValueChange={(v) => { setQuoteId(v); setAdded(null); }}>
                <SelectTrigger id={`${uid}-quote-id`} className="h-8 text-xs"><SelectValue placeholder={quotes?.length === 0 ? 'No draft quotes' : 'Choose a draft quote'} /></SelectTrigger>
                <SelectContent>{inProject && <SelectItem value={PROJECT} className="text-xs">This Project&apos;s Draft Quote</SelectItem>}{(quotes ?? []).map((q) => <SelectItem key={q.id} value={q.id} className="text-xs">{q.name}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!quoteId || busy} onClick={() => void add()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}Add Everything to the Quote
              </Button>
              {added && <Link className="block text-[11px] underline" to={`/quotes/${added}`}>Open the quote</Link>}
              <p className="text-[11px] text-muted-foreground">Floors, walls, splashbacks, roofs and outside walls are measured from the room, less doors and windows, plus the waste above. Prices come from your price list for the quote&apos;s customer. Adding the room again updates its lines.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
