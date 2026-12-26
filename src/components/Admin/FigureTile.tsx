import React from 'react';

import { HubFigures, type HubStatDelta } from '@/components/core/hub';
import { cn } from '@/lib/utils';

interface FigureTileProps {
  label: string;
  value: React.ReactNode;
  category?: React.ReactNode;
  delta?: HubStatDelta;
  help?: string;
  onClick?: () => void;
}

/** One figure with its change against the previous window, for grids whose cells load separately. */
export const FigureTile: React.FC<FigureTileProps> = ({ label, value, category, delta, help, onClick }) => {
  const good = delta ? (delta.upIsGood ?? true) === (delta.direction === 'up') : false;
  return (
    <HubFigures
      figures={[{
        label,
        value,
        help,
        onClick,
        note: category || delta ? (
          <>
            {category}
            {delta && (
              <span className={cn('block tabular-nums', delta.direction !== 'flat' && (good ? 'text-[hsl(var(--delta-good))]' : 'text-[hsl(var(--text-failed))]'))}>
                {delta.direction !== 'flat' && (delta.direction === 'up' ? 'Up ' : 'Down ')}{delta.value} {delta.caption}
              </span>
            )}
          </>
        ) : undefined,
      }]}
    />
  );
};

export const FigureGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="grid gap-x-6 gap-y-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(12.5rem, 100%), 1fr))' }}>
    {children}
  </div>
);
