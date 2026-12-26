import React from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

import { InfoHint } from '@/components/core/ui/info-hint';
import { cn } from '@/lib/utils';

export interface HubFigure {
  label: string;
  value: React.ReactNode;
  icon?: LucideIcon;
  note?: React.ReactNode;
  help?: string;
  tone?: 'default' | 'muted' | 'attention' | 'bad';
  action?: React.ReactNode;
  onClick?: () => void;
}

const TONE: Record<NonNullable<HubFigure['tone']>, string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  attention: 'text-[hsl(var(--accent-text))]',
  bad: 'text-[hsl(var(--text-failed))]',
};

const Figure: React.FC<{ figure: HubFigure; compact?: boolean }> = ({ figure: f, compact }) => {
  const Icon = f.icon;
  const value = (
    <span className={cn('block break-words font-medium tabular-nums leading-none tracking-tight', compact ? 'text-[1.375rem]' : 'text-2xl', TONE[f.tone ?? 'default'])}>
      {f.value}
    </span>
  );
  return (
    <div className={cn('min-w-0', compact ? 'border-l border-hairline pl-4 first:border-l-0 first:pl-0 sm:first:border-l sm:first:pl-4' : 'border-t border-hairline pt-3')}>
      <dt className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="min-w-0">{f.label}</span>
        {f.help && <InfoHint text={f.help} label={f.label} />}
      </dt>
      <dd className="mt-1.5">
        {f.onClick
          ? <button type="button" onClick={f.onClick} className="rounded-xs text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{value}</button>
          : value}
        {f.note && <p className="mt-1.5 text-sm leading-snug text-muted-foreground">{f.note}</p>}
        {f.action && <div className="mt-1.5">{f.action}</div>}
      </dd>
    </div>
  );
};

/** FIGURES: a row of numbers on the page itself, separated by rules. Never a box per number. */
export const HubFigures: React.FC<{ figures: HubFigure[]; 'aria-label'?: string; className?: string }> = ({
  figures, 'aria-label': ariaLabel, className,
}) => figures.length === 0 ? null : (
  <dl
    aria-label={ariaLabel}
    className={cn('grid gap-x-6 gap-y-5', className)}
    style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(10rem, 100%), 1fr))' }}
  >
    {figures.map((f) => <Figure key={f.label} figure={f} />)}
  </dl>
);

/** The same numbers on the title's own row. Use for the two to four totals a page opens with. */
export const HubHeaderFigures: React.FC<{ figures: HubFigure[] }> = ({ figures }) => figures.length === 0 ? null : (
  <dl className="flex flex-wrap items-start gap-x-6 gap-y-3">
    {figures.map((f) => <Figure key={f.label} figure={f} compact />)}
  </dl>
);

/** Puts a tab's own totals on the page's title row, from wherever they are loaded. */
export const HubFiguresInHeader: React.FC<{ figures: HubFigure[] }> = ({ figures }) => {
  const [slot, setSlot] = React.useState<Element | null>(null);
  React.useEffect(() => { setSlot(document.querySelector('[data-header-figures]')); }, []);
  return slot ? createPortal(<HubHeaderFigures figures={figures} />, slot) : null;
};
