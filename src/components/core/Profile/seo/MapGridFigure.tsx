import React from 'react';

import { cn } from '@/lib/utils';
import type { MapPoint } from '@/services/seo/linkAndMapService';

const tone = (p: MapPoint) => p.status !== 'ok' ? 'border border-dashed border-hairline text-muted-foreground'
  : p.rank === null ? 'bg-muted text-muted-foreground'
  : p.rank <= 3 ? 'bg-primary text-primary-foreground'
  : p.rank <= 10 ? 'bg-primary/40 text-foreground' : 'bg-primary/20 text-foreground';

const words = (p: MapPoint) => p.status !== 'ok' ? 'Google did not answer here, so the position is unknown'
  : `${p.rank === null ? 'Not in the first 20' : `Position ${p.rank}`}${p.first ? `. First here: ${p.first}` : ''}`;

/** One square per point searched, north at the top, the business in the middle. */
export const MapGridFigure: React.FC<{ size: number; points: MapPoint[] }> = ({ size, points }) => (
  <div className="space-y-2">
    <div className="mx-auto grid w-full max-w-md gap-1.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }} role="list" aria-label="Position at each point, north at the top">
      {points.map((p) => (
        <div
          key={`${p.row}-${p.col}`}
          role="listitem"
          title={words(p)}
          aria-label={words(p)}
          className={cn('grid aspect-square place-items-center rounded-sm text-sm font-semibold tabular-nums', tone(p),
            p.row === (size - 1) / 2 && p.col === (size - 1) / 2 && 'ring-2 ring-[hsl(var(--accent-text))]')}
        >
          {p.status !== 'ok' ? '?' : p.rank ?? '—'}
        </div>
      ))}
    </div>
    <p className="text-center text-xs text-muted-foreground">North at the top, the business in the ringed square. — = not in the first 20, ? = no answer.</p>
  </div>
);

export const mapLeaders = (points: MapPoint[]): [string, number][] => {
  const n = new Map<string, number>();
  for (const p of points) if (p.first) n.set(p.first, (n.get(p.first) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5);
};
