import React from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/** LOWER BAND: the darker ground under a page's main sheet. `storageKey` remembers whether it is shut. */
export const HubLowerBand: React.FC<{
  showLabel: string;
  hideLabel: string;
  storageKey: string;
  /** Told the state on mount and on every change, so a page can skip reads for a closed band. */
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}> = ({ showLabel, hideLabel, storageKey, onOpenChange, children }) => {
  const [open, setOpen] = React.useState(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(storageKey); } catch { /* private mode */ }
    return saved !== 'closed';
  });
  React.useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(storageKey, next ? 'open' : 'closed'); } catch { /* private mode */ }
  };
  return (
    <div className="page-lower page-lower-first">
      <div className="relative z-[1] flex justify-center pt-3.5">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="inline-flex min-h-11 items-center gap-2.5 rounded-xl bg-[hsl(var(--page-lower))] px-6 text-sm text-foreground hover:text-[hsl(var(--accent-text))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown aria-hidden="true" className={cn('h-4 w-4 text-[hsl(var(--accent-text))] transition-transform', open && 'rotate-180')} />
          {open ? hideLabel : showLabel}
        </button>
      </div>
      {open && <div className="page-gutter pb-6 pt-6">{children}</div>}
    </div>
  );
};
