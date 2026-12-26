import React from 'react';

import { cn } from '@/lib/utils';

interface HubStageBarProps {
  stages: readonly string[];
  /** How many stages are finished, counted from the left. */
  done: number;
  /** Squares only, for use on a picture. */
  compact?: boolean;
  className?: string;
}

/** STAGE BAR: one square per step, filled up to where the record stands. */
export const HubStageBar: React.FC<HubStageBarProps> = ({ stages, done, compact, className }) => {
  const label = done > 0 ? `${stages[done - 1]}, step ${done} of ${stages.length}` : `Not started, ${stages.length} steps`;
  if (compact) {
    return (
      <span role="img" aria-label={label} className={cn('flex gap-[3px]', className)}>
        {stages.map((s, i) => (
          <span key={s} className={cn('h-2.5 w-2.5', i < done ? 'bg-[hsl(var(--on-photo-accent))]' : 'bg-[hsl(var(--on-photo-track))]')} />
        ))}
      </span>
    );
  }
  return (
    <div
      role="img"
      aria-label={label}
      className={cn('grid grid-cols-3 gap-x-1 gap-y-3 sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none', className)}
    >
      {stages.map((s, i) => (
        <div
          key={s}
          className={cn('flex min-w-0 flex-col gap-1.5 text-[13px]', i === done - 1 ? 'font-semibold text-foreground' : 'text-muted-foreground')}
        >
          <span className={cn('h-3 rounded-[2px]', i < done ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--track))]')} />
          <span className="truncate">{s}</span>
        </div>
      ))}
    </div>
  );
};
