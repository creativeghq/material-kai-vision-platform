/** Interior design estimate: the chosen package, then every package for the same area. */

import { Sofa } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { INTERIOR_PROPERTY_LABELS, type InteriorCostResult } from '@/lib/calculators/interiorDesignCost';
import { formatMoney, formatNumber } from '@/utils/decimal';

export function InteriorCostResultCard({ result }: { result: InteriorCostResult }) {
  const { selected } = result;
  const money = (v: number) => formatMoney(v, result.currency, { decimals: 0, maxDecimals: 0 });
  return (
    <Card className="dashboard-card border-primary/30">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Sofa className="h-4 w-4 text-primary" />
          {INTERIOR_PROPERTY_LABELS[result.propertyType]} · {formatNumber(result.areaM2)} m²
        </div>
        {selected ? (
          <>
            <div>
              <div className="text-2xl font-semibold tabular-nums">from {money(selected.total)}</div>
              <div className="text-sm text-muted-foreground">
                {selected.label} project · {selected.weeksMin}–{selected.weeksMax} weeks of design
                {result.discountPct > 0 && ` · includes ${result.discountPct}% off for the area`}
              </div>
            </div>
            <div className="divide-y divide-border/40">
              {result.packages.map((p) => (
                <div key={p.key} className="flex items-start justify-between gap-4 py-2 text-sm">
                  <div className="min-w-0">
                    <div className={p.key === selected.key ? 'font-medium text-primary' : 'font-medium'}>{p.label}</div>
                    <div className="text-xs text-muted-foreground">{p.includes}</div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-medium">from {money(p.total)}</div>
                    <div className="text-xs text-muted-foreground">{money(p.ratePerM2)}/m²</div>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm">A house or villa is priced individually, so there is no rate per m² to show.</p>
        )}
        <p className="text-[11px] text-muted-foreground">
          A rough guide. The final price depends on the scope of work. Construction and furniture are not included.
        </p>
      </CardContent>
    </Card>
  );
}
