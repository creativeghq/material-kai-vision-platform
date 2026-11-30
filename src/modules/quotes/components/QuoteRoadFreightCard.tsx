import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Truck, RefreshCw, Plus } from 'lucide-react';
import { formatMoney } from '@/utils/decimal';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { quotesService, type RoadFreightEstimate, type QuoteUpsell } from '../services/QuotesService';

const kgFormat = new Intl.NumberFormat('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formatKg = (v: number | null | undefined) => (v == null ? '—' : `${kgFormat.format(v)} kg`);
const errorText = (err: unknown) => (err as { message?: string } | null)?.message ?? String(err);

const STATUS_MESSAGE: Record<string, string> = {
  no_weight: 'None of the lines has a weight on file, so there is nothing to price.',
  no_rate: 'There is no freight price on file for this origin at this weight.',
  over_capacity: "The load is heavier than the carrier's largest band. Ask the carrier for a full-truck price.",
};

function rateLabel(e: RoadFreightEstimate): string {
  const r = e.rate;
  if (!r) return '—';
  if (r.basis === 'per_kg') return `${formatMoney(r.net, e.currency, { decimals: 2 })} per kg`;
  const band = r.kg_max ? `${r.kg_min ?? 0}–${r.kg_max} kg band` : 'flat';
  return `${formatMoney(r.net, e.currency, { decimals: 2 })} per shipment (${band})`;
}

function appliedOf(rows: QuoteUpsell[]): QuoteUpsell | null {
  return rows.find((r) => (r.metadata as Record<string, unknown> | null)?.kind === 'road_freight') ?? null;
}

export const QuoteRoadFreightCard: React.FC<{
  quoteId: string;
  editable: boolean;
  onApplied: () => void;
}> = ({ quoteId, editable, onApplied }) => {
  const { toast } = useToast();
  const [origin, setOrigin] = useState<string>('');
  const [estimate, setEstimate] = useState<RoadFreightEstimate | null>(null);
  const [applied, setApplied] = useState<QuoteUpsell | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextOrigin: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const [est, upsells] = await Promise.all([
        quotesService.roadFreightEstimate(quoteId, nextOrigin),
        quotesService.getQuoteUpsells(quoteId),
      ]);
      setEstimate(est);
      setApplied(appliedOf(upsells));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [quoteId]);

  useEffect(() => {
    void (async () => {
      const upsells = await quotesService.getQuoteUpsells(quoteId).catch(() => [] as QuoteUpsell[]);
      const prior = appliedOf(upsells);
      const priorOrigin = ((prior?.metadata as { freight?: { origin?: string } } | null)?.freight?.origin) ?? '';
      setOrigin(priorOrigin);
      await load(priorOrigin || null);
    })();
  }, [quoteId, load]);

  const changeOrigin = (v: string) => {
    setOrigin(v);
    void load(v);
  };

  const appliedPrice = (applied?.metadata as { custom_price?: number } | null)?.custom_price ?? null;
  const appliedOrigin = (applied?.metadata as { freight?: { origin?: string } } | null)?.freight?.origin ?? null;
  const isStale = useMemo(() => {
    if (!applied || !estimate || estimate.amount == null) return false;
    return appliedOrigin !== estimate.origin || Number(appliedPrice) !== Number(estimate.amount);
  }, [applied, estimate, appliedOrigin, appliedPrice]);

  const apply = async () => {
    if (!origin) return;
    setApplying(true);
    try {
      const res = await quotesService.applyRoadFreight(quoteId, origin);
      toast({
        title: applied ? 'Transport updated' : 'Transport added',
        description: `${res.name}: ${formatMoney(res.estimate.amount, res.estimate.currency, { decimals: 2 })} for ${formatKg(res.estimate.total_kg)}.`,
      });
      onApplied();
      await load(origin);
    } catch (err) {
      toast({ title: 'Could not add transport', description: errorText(err), variant: 'destructive' });
    } finally {
      setApplying(false);
    }
  };

  const origins = estimate?.origins ?? [];

  return (
    <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2 text-primary"><Truck className="h-4 w-4" /> Road Transport</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Transport at cost, from the weight of the lines and the carrier's price on file. Added as an extra on this quote.
          </p>
        </div>
        {applied && (
          isStale
            ? <Badge variant="warning">Out of date: on quote at {formatMoney(appliedPrice, estimate?.currency ?? 'EUR', { decimals: 2 })}</Badge>
            : <Badge variant="success">On this quote</Badge>
        )}
      </div>

      {loading && !estimate ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : origins.length === 0 ? (
        <HubEmptyState
          icon={Truck}
          title="No road freight prices on file"
          description="Add a carrier's price list to Knowledge Base → Pricing and it becomes available here."
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1 min-w-[220px]">
              <Label htmlFor="road-freight-origin">Ships From</Label>
              <Select value={origin} onValueChange={changeOrigin}>
                <SelectTrigger id="road-freight-origin"><SelectValue placeholder="Choose the origin" /></SelectTrigger>
                <SelectContent>
                  {origins.map((o) => (
                    <SelectItem key={o.country} value={o.country}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {editable && origin && estimate?.amount != null && (
              <Button onClick={apply} disabled={applying || loading || (applied != null && !isStale)}>
                {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : applied ? <RefreshCw className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {applied ? 'Update transport' : 'Add transport to quote'}
              </Button>
            )}
            {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>

          {estimate && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-sm border border-hairline p-3">
                  <p className="text-[11px] text-muted-foreground">Total Weight</p>
                  <p className="text-sm font-semibold tabular-nums">{formatKg(estimate.total_kg)}</p>
                </div>
                <div className="rounded-sm border border-hairline p-3">
                  <p className="text-[11px] text-muted-foreground">Carrier</p>
                  <p className="text-sm font-medium truncate" title={estimate.rate?.carrier}>{estimate.rate?.carrier ?? '—'}</p>
                </div>
                <div className="rounded-sm border border-hairline p-3">
                  <p className="text-[11px] text-muted-foreground">Rate</p>
                  <p className="text-sm font-medium">{rateLabel(estimate)}</p>
                </div>
                <div className="rounded-sm border border-hairline p-3">
                  <p className="text-[11px] text-muted-foreground">Transport (Net, at Cost)</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {estimate.amount != null ? formatMoney(estimate.amount, estimate.currency, { decimals: 2 }) : '—'}
                  </p>
                </div>
              </div>

              {estimate.status === 'choose_origin' && (
                <p className="text-xs text-muted-foreground">Choose where the goods ship from to price the transport.</p>
              )}
              {STATUS_MESSAGE[estimate.status] && (
                <p className="text-sm text-amber-800 dark:text-amber-300">{STATUS_MESSAGE[estimate.status]}</p>
              )}
              {estimate.warnings.length > 0 && (
                <ul className="text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
                  {estimate.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              )}

              {estimate.lines.length === 0 ? (
                <p className="text-xs text-muted-foreground">This quote has no lines yet.</p>
              ) : (
                <div className="table-scroll rounded-sm border border-hairline">
                  <table className="w-full text-sm">
                    <thead className="bg-surface-sunken">
                      <tr className="text-[11px] font-semibold text-muted-foreground">
                        <th className="px-3 py-2 text-left">Line</th>
                        <th className="px-3 py-2 text-left">Size</th>
                        <th className="px-3 py-2 text-right">Quantity</th>
                        <th className="px-3 py-2 text-right">kg per m²</th>
                        <th className="px-3 py-2 text-right">Weight</th>
                        <th className="px-3 py-2 text-left">Weight Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {estimate.lines.map((l) => (
                        <tr key={l.item_id} className="border-t border-hairline">
                          <td className="px-3 py-2">{l.name ?? '—'}</td>
                          <td className="px-3 py-2">{l.size ?? '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{l.quantity}{l.unit ? ` ${l.unit}` : ''}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{l.kg_per_m2 ?? '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatKg(l.kg)}</td>
                          <td className="px-3 py-2">
                            {l.excluded_reason
                              ? <Badge variant="warning">{l.excluded_reason}</Badge>
                              : <span className="text-xs text-muted-foreground">{l.weight_source}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
