import React from 'react';
import { Package } from 'lucide-react';

import { cn } from '@/lib/utils';

/** A material picture, or a quiet tile when the record has none. Never a stand-in photo. */
export const HubMaterialImage: React.FC<{ src?: string | null; className?: string; iconClassName?: string }> = ({
  src, className, iconClassName,
}) => {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [src]);
  return src && !failed ? (
    <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className={cn('object-cover', className)} />
  ) : (
    <span aria-hidden="true" className={cn('grid place-items-center bg-[hsl(var(--material-empty))] text-muted-foreground', className)}>
      <Package className={cn('h-6 w-6', iconClassName)} />
    </span>
  );
};

export interface HubWallTile {
  id: string;
  imageUrl?: string | null;
  title: string;
  value: React.ReactNode;
  /** Progress squares or a small line under the value. */
  extra?: React.ReactNode;
}

/** Column spans for 1 to 6 tiles on a 12-column wall; the first is the largest. */
const SPANS: Record<number, string[]> = {
  1: ['lg:col-span-12 lg:row-span-2'],
  2: ['lg:col-span-7 lg:row-span-2', 'lg:col-span-5 lg:row-span-2'],
  3: ['lg:col-span-7 lg:row-span-2', 'lg:col-span-5', 'lg:col-span-5'],
  4: ['lg:col-span-6 lg:row-span-2', 'lg:col-span-6', 'lg:col-span-3', 'lg:col-span-3'],
  5: ['lg:col-span-5 lg:row-span-2', 'lg:col-span-4', 'lg:col-span-3', 'lg:col-span-4', 'lg:col-span-3'],
  6: ['lg:col-span-5 lg:row-span-2', 'lg:col-span-4', 'lg:col-span-3', 'lg:col-span-3', 'lg:col-span-2', 'lg:col-span-2'],
};

/** MATERIAL WALL: picks one of up to six records. Only where no list of the same records is on the page. */
export const HubMaterialWall: React.FC<{
  tiles: HubWallTile[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
}> = ({ tiles, selectedId, onSelect }) => {
  const shown = tiles.slice(0, 6);
  const spans = SPANS[shown.length] ?? [];
  return (
    <div className="grid auto-rows-[140px] grid-cols-2 gap-[5px] lg:auto-rows-[162px] lg:grid-cols-12">
      {shown.map((t, i) => {
        const big = i === 0;
        const on = t.id === selectedId;
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(t.id)}
            className={cn(
              'on-photo group relative overflow-hidden rounded-xs text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              (big || (i === shown.length - 1 && shown.length % 2 === 0)) && 'col-span-2',
              spans[i],
            )}
          >
            <HubMaterialImage
              src={t.imageUrl}
              iconClassName={big ? 'h-12 w-12' : 'h-8 w-8'}
              className="absolute inset-0 h-full w-full transition-transform duration-500 motion-safe:group-hover:scale-105"
            />
            <span
              className={cn(
                'absolute flex max-w-[calc(100%-20px)] flex-col rounded-[3px] bg-[hsl(var(--photo-label))]',
                big ? 'bottom-4 left-4 gap-2 px-5 py-4' : 'bottom-2.5 left-2.5 gap-1.5 px-3 py-2',
              )}
            >
              <span className={cn('truncate text-white/90', big ? 'text-[17px]' : 'text-sm')}>{t.title}</span>
              <span className={cn('font-medium leading-none tracking-tight tabular-nums', big ? 'text-[34px]' : 'text-[19px]')}>{t.value}</span>
              {t.extra}
            </span>
            {on && <span aria-hidden="true" className="absolute inset-0 rounded-xs border-4 border-primary" />}
          </button>
        );
      })}
    </div>
  );
};
