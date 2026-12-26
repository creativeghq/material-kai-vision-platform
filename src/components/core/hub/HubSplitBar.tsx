import React from 'react';

import { cn } from '@/lib/utils';

export interface HubSplitPart {
  label: string;
  /** Sizes the piece. Zero or less is left out of the bar and kept in the legend. */
  value: number;
  display: React.ReactNode;
  tone: 'accent' | 'strong' | 'soft';
}

const FILL = { accent: 'bg-[hsl(var(--accent-text))]', strong: 'bg-[hsl(var(--track-strong))]', soft: 'bg-[hsl(var(--track))]' } as const;

/** SPLIT BAR: one figure broken into its parts, each piece as wide as its share. */
export const HubSplitBar: React.FC<{ parts: HubSplitPart[]; className?: string }> = ({ parts, className }) => (
  <div className={className}>
    <div aria-hidden="true" className="flex h-[22px] gap-1">
      {parts.some((p) => p.value > 0) ? (
        parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.label} className={cn('min-w-[4px] rounded-[3px]', FILL[p.tone])} style={{ flex: `${p.value} 1 0` }} />
        ))
      ) : (
        <span className="flex-1 rounded-[3px] bg-[hsl(var(--track))]" />
      )}
    </div>
    <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
      {parts.map((p) => (
        <div key={p.label} className="flex flex-1 basis-24 flex-col-reverse justify-end">
          <dt className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-[2px]', FILL[p.tone])} />
            {p.label}
          </dt>
          <dd className="text-[1.0625rem] font-medium tabular-nums">{p.display}</dd>
        </div>
      ))}
    </dl>
  </div>
);
