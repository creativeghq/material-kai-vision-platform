import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calculator } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { TileQuantityResultCard } from '@/components/features/ai/TileQuantityResultCard';
import {
  computeTileQuantity, layoutsForSize, tilePriceBand, TILE_LAYOUT_LABELS, TILE_OVERAGE_PCT,
} from '@/lib/calculators/tileQuantity';
import { TILE_LAYOUT_ICON_PATHS, type TileLayoutChoice } from '@/lib/calculators/tileLayoutIcons';
import { cn } from '@/lib/utils';
import { ToolsShell } from './toolsShared';

const parse = (raw: string) => Number(raw.trim().replace(',', '.'));

export default function TileCalculatorPage() {
  const [width, setWidth] = useState('60');
  const [length, setLength] = useState('120');
  const [quantity, setQuantity] = useState<{ by: 'area' | 'pieces'; value: string }>({ by: 'area', value: '20' });
  const [layout, setLayout] = useState<TileLayoutChoice>('straight');
  const [overage, setOverage] = useState(String(TILE_OVERAGE_PCT.straight));
  const [price, setPrice] = useState('');

  const size = useMemo(() => ({ widthCm: parse(width), lengthCm: parse(length) }), [width, length]);
  const layouts: TileLayoutChoice[] = [...(size.widthCm > 0 && size.lengthCm > 0 ? layoutsForSize(size) : []), 'other'];
  const result = useMemo(() => computeTileQuantity({
    size,
    areaM2: quantity.by === 'area' ? parse(quantity.value) : null,
    pieces: quantity.by === 'pieces' ? parse(quantity.value) : null,
    overagePct: overage.trim() === '' ? NaN : parse(overage),
    price: tilePriceBand(parse(price)),
  }), [size, quantity, overage, price]);

  const pick = (l: TileLayoutChoice) => {
    setLayout(l);
    if (l !== 'other') setOverage(String(TILE_OVERAGE_PCT[l]));
  };
  const netPieces = result ? String(Math.ceil(result.netM2 / result.pieceM2 - 1e-6)) : '';
  const netArea = result ? String(Math.round(result.netM2 * 100) / 100) : '';

  return (
    <ToolsShell>
      <div className="text-center mb-8">
        <h1 className="text-3xl font-semibold tracking-tight mb-2 flex items-center justify-center gap-2">
          <Calculator className="h-6 w-6 text-primary" />
          Tile calculator
        </h1>
        <p className="text-muted-foreground max-w-2xl mx-auto">
          Enter the area or the number of tiles and how they will be laid. The overage for cuts is added for you.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <Card className="dashboard-card lg:col-span-3">
          <CardHeader>
            <CardTitle>Your Tiles</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <FormGrid>
              <FormField label="Tile Width (cm)" htmlFor="tile-width">
                <Input id="tile-width" inputMode="decimal" value={width} onChange={(e) => setWidth(e.target.value)} />
              </FormField>
              <FormField label="Tile Length (cm)" htmlFor="tile-length">
                <Input id="tile-length" inputMode="decimal" value={length} onChange={(e) => setLength(e.target.value)} />
              </FormField>
              <FormField label="Area (m²)" htmlFor="tile-area">
                <Input
                  id="tile-area" inputMode="decimal" value={quantity.by === 'area' ? quantity.value : netArea}
                  onChange={(e) => setQuantity({ by: 'area', value: e.target.value })}
                />
              </FormField>
              <FormField label="Or Number of Tiles" htmlFor="tile-count">
                <Input
                  id="tile-count" inputMode="numeric" value={quantity.by === 'pieces' ? quantity.value : netPieces}
                  onChange={(e) => setQuantity({ by: 'pieces', value: e.target.value })}
                />
              </FormField>
            </FormGrid>
            <div className="space-y-2" role="group" aria-label="Laying pattern">
              <p className="text-xs font-medium">Laying Pattern</p>
              <div className="grid grid-cols-3 gap-2">
                {layouts.map((l) => (
                  <button
                    key={l} type="button" aria-pressed={layout === l} onClick={() => pick(l)}
                    className={cn(
                      'flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-sm border px-1 py-2.5 text-xs transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      layout === l ? 'border-primary bg-primary/10' : 'border-hairline hover:border-primary/40',
                    )}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6 fill-none stroke-current" strokeWidth={1.3}>
                      <path d={TILE_LAYOUT_ICON_PATHS[l]} />
                    </svg>
                    <span className="font-medium">{l === 'other' ? 'Other' : TILE_LAYOUT_LABELS[l]}</span>
                    <span className="text-muted-foreground tabular-nums">{l === 'other' ? '…%' : `${TILE_OVERAGE_PCT[l]}%`}</span>
                  </button>
                ))}
              </div>
            </div>
            <FormGrid>
              <FormField label="Overage (%)" htmlFor="tile-overage">
                <Input id="tile-overage" inputMode="decimal" value={overage} onChange={(e) => { setLayout('other'); setOverage(e.target.value); }} />
              </FormField>
              <FormField label="Price per m² (€, optional)" htmlFor="tile-price">
                <Input id="tile-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
              </FormField>
            </FormGrid>
          </CardContent>
        </Card>

        <div className="lg:col-span-2 space-y-4">
          {result ? (
            <TileQuantityResultCard result={result} />
          ) : (
            <Card className="dashboard-card">
              <CardContent className="p-6 text-sm text-muted-foreground text-center">
                Enter the tile size, an area and an overage from 0 to 100% to see the quantity.
              </CardContent>
            </Card>
          )}
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link to="/tools/tile-installation">See the Floor Laid in 3D</Link>
          </Button>
        </div>
      </div>
    </ToolsShell>
  );
}
