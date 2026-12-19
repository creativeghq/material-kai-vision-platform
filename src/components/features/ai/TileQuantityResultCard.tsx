/** Tiles to order for an area: the quantity, what it covers and its cost when a price was given. */

import { Grid3x3 } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import type { TileQuantityResult } from '@/lib/calculators/tileQuantity';
import { formatMoney, formatNumber } from '@/utils/decimal';

export function TileQuantityResultCard({ result }: { result: TileQuantityResult }) {
  const { size, price, totalLow, totalHigh } = result;
  const n = (v: number, maxDecimals = 2) => formatNumber(v, { maxDecimals });
  const rows: Array<[string, string]> = [
    ['Net Area', `${n(result.netM2)} m²`],
    ['Overage', `${n(result.overagePct)}%`],
    ['Area to Order', `${n(result.orderM2)} m²`],
    ['Tiles per m²', n(result.piecesPerM2)],
  ];
  return (
    <Card className="dashboard-card border-primary/30">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Grid3x3 className="h-4 w-4 text-primary" />
          {n(size.widthCm)}×{n(size.lengthCm)} cm{size.hexagon ? ' hexagon' : ''}
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="text-2xl font-semibold tabular-nums">{n(result.pieces, 0)} tiles</div>
          {price && totalLow !== null && totalHigh !== null && (
            <div className="text-xl font-semibold tabular-nums">
              {formatMoney(totalLow, price.currency, { decimals: 0, maxDecimals: 0 })}
              {totalHigh > totalLow && `–${formatMoney(totalHigh, price.currency, { decimals: 0, maxDecimals: 0 })}`}
            </div>
          )}
        </div>
        <div className="divide-y divide-border/40">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 py-2 text-sm">
              <span className="text-muted-foreground">{label}</span>
              <span className="tabular-nums">{value}</span>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {result.overagePct === 0 && 'Nothing is spare for cuts or breakages. '}
          Tiles are sold in full boxes, so the final order may be slightly larger.
        </p>
      </CardContent>
    </Card>
  );
}
