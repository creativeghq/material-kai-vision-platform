import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/** ICON TILE: says what kind of thing a row is. Borderless, so it never reads as a button. */
export const HubIconTile: React.FC<{
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  /** `attention` only when the row needs the reader. */
  tone?: 'neutral' | 'attention';
  className?: string;
}> = ({ icon: Icon, tone = 'neutral', className }) => (
  <span
    aria-hidden="true"
    className={cn(
      'flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-tile',
      tone === 'attention' ? 'text-primary' : 'text-foreground',
      className,
    )}
  >
    <Icon className="h-[18px] w-[18px]" />
  </span>
);
