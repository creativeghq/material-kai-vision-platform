import React from 'react';
import { Info } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/core/ui/tooltip';

interface InfoHintProps {
  /** What the figure is and how it is derived — one or two plain sentences. */
  text: string;
  /** Names the figure for screen readers: "About {label}". */
  label: string;
  className?: string;
}

/** The (i) beside a figure. A span, not a button: tiles are often buttons themselves. */
export const InfoHint: React.FC<InfoHintProps> = ({ text, label, className }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span
        role="button"
        tabIndex={0}
        aria-label={`About ${label}`}
        onClick={(e) => { e.stopPropagation(); e.preventDefault(); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); } }}
        className={cn(
          'inline-flex shrink-0 cursor-help rounded-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        <Info className="h-3.5 w-3.5" />
      </span>
    </TooltipTrigger>
    <TooltipContent className="max-w-xs text-xs leading-snug">{text}</TooltipContent>
  </Tooltip>
);
