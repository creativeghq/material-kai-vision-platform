import React from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

import { InfoHint } from '@/components/core/ui/info-hint';
import { useStripAffordance } from '@/hooks/useStripAffordance';
import { cn } from '@/lib/utils';
import { HubMosaicNumber } from './HubMosaicNumber';

export interface HubFigure {
  label: string;
  value: React.ReactNode;
  icon?: LucideIcon;
  note?: React.ReactNode;
  help?: string;
  tone?: 'default' | 'muted' | 'attention' | 'bad';
  action?: React.ReactNode;
  onClick?: () => void;
  /** A figure that filters the list below: is it the one shown now? */
  pressed?: boolean;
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
    <span className={cn('block break-words font-medium tabular-nums leading-none tracking-tight', compact ? 'text-lg sm:text-[1.375rem]' : 'text-xl sm:text-2xl', TONE[f.tone ?? 'default'])}>
      {f.value}
    </span>
  );
  return (
    <div className={cn('min-w-0', compact ? 'flex-[1_0_auto] border-l border-hairline pl-4 sm:flex-initial first:border-l-0 first:pl-0 sm:shrink sm:first:border-l sm:first:pl-4' : 'border-t border-hairline pt-2 sm:pt-3')}>
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
        {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="min-w-0">{f.label}</span>
        {f.help && <InfoHint text={f.help} label={f.label} />}
      </dt>
      <dd className={cn('mt-1 sm:mt-1.5', compact && 'flex items-baseline gap-1.5 sm:block')}>
        {f.onClick
          ? <button type="button" onClick={f.onClick} aria-pressed={f.pressed} className="rounded-xs text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{value}</button>
          : value}
        {f.note && <p className={cn('text-xs leading-snug text-muted-foreground sm:mt-1.5 sm:text-sm', compact ? 'max-w-[10rem] sm:max-w-none' : 'mt-1')}>{f.note}</p>}
        {f.action && <div className="sm:mt-1.5">{f.action}</div>}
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
    className={cn('grid gap-x-4 gap-y-3 sm:gap-x-6 sm:gap-y-5', figures.length === 6 && 'grid-cols-2 sm:grid-cols-3', className)}
    style={figures.length === 6 ? undefined : { gridTemplateColumns: 'repeat(auto-fit, minmax(min(8rem, 100%), 1fr))' }}
  >
    {figures.map((f) => <Figure key={f.label} figure={f} />)}
  </dl>
);

/** The figures a page opens with: ruled columns on a desk, one row you swipe on a phone. */
export const HubOpeningFigures: React.FC<{ figures: HubFigure[]; 'aria-label'?: string; className?: string }> = ({ className, ...rest }) => rest.figures.length === 0 ? null : (
  <div className={className}>
    <HubFigures {...rest} className="hidden sm:grid" />
    <div className="sm:hidden"><HubHeaderFigures {...rest} /></div>
  </div>
);

/** LEAD: the one number a page is about on the left, the rest in ruled columns on the right. */
export const HubLead: React.FC<{
  lead: Omit<HubFigure, 'value'> & { value: string };
  figures?: HubFigure[];
  /** The page's own title above the number. Omit when a `PageHeader` already names the page. */
  title?: string;
  children?: React.ReactNode;
  className?: string;
}> = ({ lead, figures = [], title, children, className }) => (
  <section aria-label={lead.label} className={cn('flex flex-wrap items-end gap-x-14 gap-y-3 pb-2 sm:gap-y-6', className)}>
    <div className="min-w-0 flex-[1_1_18rem]">
      {title && <h1 className="mb-4 text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-tight tracking-tight">{title}</h1>}
      <p className="mb-2 flex items-center gap-1.5 text-sm text-muted-foreground sm:text-base">
        {lead.icon && <lead.icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
        {lead.label}
        {lead.help && <InfoHint text={lead.help} label={lead.label} />}
      </p>
      {lead.onClick
        ? <button type="button" onClick={lead.onClick} aria-pressed={lead.pressed} aria-label={`${lead.label}: ${lead.value}`} className="block max-w-full rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><HubMosaicNumber value={lead.value} className="max-h-11 w-auto max-w-full sm:max-h-16" /></button>
        : <HubMosaicNumber value={lead.value} className="max-h-11 w-auto max-w-full sm:max-h-16" />}
      {lead.note && <p className="mt-2 text-sm text-muted-foreground sm:mt-3">{lead.note}</p>}
      {lead.action && <div className="mt-3">{lead.action}</div>}
    </div>
    {(figures.length > 0 || children) && (
      <div className="min-w-0 flex-[2_1_100%] sm:flex-[2_1_26rem]">
        <HubOpeningFigures figures={figures} />
        {children}
      </div>
    )}
  </section>
);

/** The same numbers on the title's own row. Use for the two to four totals a page opens with. */
export const HubHeaderFigures: React.FC<{ figures: HubFigure[]; 'aria-label'?: string; className?: string }> = ({ figures, 'aria-label': ariaLabel, className }) => {
  const ref = React.useRef<HTMLDListElement | null>(null);
  const overflow = useStripAffordance(ref);
  return (
    <dl
      ref={ref}
      aria-label={ariaLabel}
      tabIndex={overflow === 'none' ? undefined : 0}
      data-overflow={overflow}
      className={cn('flex items-start gap-x-4 overflow-x-auto border-y border-hairline py-2.5 sm:border-0 sm:py-0.5 [scrollbar-width:none] empty:hidden sm:flex-wrap sm:gap-x-6 sm:gap-y-3 sm:overflow-visible [&::-webkit-scrollbar]:hidden', className)}
    >
      {figures.map((f) => <Figure key={f.label} figure={f} compact />)}
    </dl>
  );
};

/** Puts a tab's own totals on the page's title row, from wherever they are loaded. */
export const HubFiguresInHeader: React.FC<{ figures: HubFigure[] }> = ({ figures }) => {
  const [slot, setSlot] = React.useState<Element | null>(null);
  React.useEffect(() => { setSlot(document.querySelector('[data-header-figures]')); }, []);
  return slot ? createPortal(<HubHeaderFigures figures={figures} />, slot) : null;
};
