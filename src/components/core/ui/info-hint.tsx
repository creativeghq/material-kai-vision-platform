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

/** The (i) beside a figure: hover on desktop, tap or Enter to toggle. A span, since tiles are often buttons. */
export const InfoHint: React.FC<InfoHintProps> = ({ text, label, className }) => {
  const [open, setOpen] = React.useState(false);
  const toggle = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setOpen((o) => !o);
  };
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label={`About ${label}`}
          aria-expanded={open}
          onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') toggle(e);
            else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
          }}
          className={cn(
            'relative inline-flex shrink-0 cursor-help after:absolute after:-inset-3 after:content-[""] sm:after:hidden rounded-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            className,
          )}
        >
          <Info className="h-3.5 w-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs leading-snug">{text}</TooltipContent>
    </Tooltip>
  );
};
