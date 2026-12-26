import React from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';

import { cn } from '@/lib/utils';
import { InfoHint } from '@/components/core/ui/info-hint';

export interface HubStatDelta {
  /** Already-formatted, e.g. "43.75%" or "+1.2k". This does not format numbers. */
  value: string;
  direction: 'up' | 'down' | 'flat';
  /**
   * Whether `up` is good. Defaults to true. Set false for cost, churn, latency —
   * a rising bounce rate is not a green arrow, and colouring by DIRECTION alone
   * is how a dashboard ends up congratulating you on your error rate.
   */
  upIsGood?: boolean;
  /** Period the delta is measured against, e.g. "vs last month". */
  caption?: string;
}

interface HubStatTileProps {
  label: string;
  /** The number. Pre-formatted (currency, unit, thousands separators). */
  value: React.ReactNode;
  /** Small qualifier under the label — "OFFLINE SOURCE", "LEAD", "VIEWS". */
  category?: string;
  delta?: HubStatDelta;
  /** What the figure is and how it is derived. Required: every figure carries its (i). */
  help: string;
  /** Sparkline / mini chart slot, rendered below the number. */
  chart?: React.ReactNode;
  /** One line under the number saying why it has no delta or what to read it against. */
  note?: string;
  onClick?: () => void;
  className?: string;
}

/** KPI: one number, its label, and how it moved. Only a chart earns a box; a plain number sits on the page under a rule. */
export const HubStatTile: React.FC<HubStatTileProps> = ({
  label,
  value,
  category,
  delta,
  help,
  chart,
  note,
  onClick,
  className,
}) => {
  const good = delta ? (delta.upIsGood ?? true) === (delta.direction === 'up') : false;
  const DeltaIcon = delta?.direction === 'up' ? ArrowUp : delta?.direction === 'down' ? ArrowDown : Minus;

  const boxed = Boolean(chart);
  const frame = boxed
    ? 'rounded-[var(--radius-panel)] border border-hairline bg-card p-5'
    : 'border-t border-hairline pb-1 pt-3';
  const hint = <InfoHint text={help} label={label} className="mt-0.5" />;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className={cn('text-sm text-muted-foreground', onClick && 'pr-5')}>{label}</p>
        {!onClick && hint}
      </div>

      {category && (
        <p className="mt-1 text-xs text-muted-foreground">
          {category}
        </p>
      )}

      <p className="mt-2 text-2xl font-medium tabular-nums leading-none tracking-tight text-foreground">
        {value}
      </p>

      {delta && (
        <p
          className={cn(
            'mt-2.5 flex items-center gap-1 text-sm font-medium tabular-nums',
            delta.direction === 'flat'
              ? 'text-muted-foreground'
              : good
                ? 'text-[hsl(var(--delta-good))]'
                : 'text-[hsl(var(--text-failed))]',
          )}
        >
          <DeltaIcon className="h-3 w-3" aria-hidden="true" />
          {delta.direction !== 'flat' && <span className="sr-only">{delta.direction === 'up' ? 'Up' : 'Down'}</span>}
          {delta.value}
          {delta.caption && (
            <span className="font-normal text-muted-foreground">{delta.caption}</span>
          )}
        </p>
      )}

      {note && <p className="mt-2 text-xs leading-snug text-muted-foreground">{note}</p>}

      {chart && <div className="mt-2.5">{chart}</div>}
    </>
  );

  if (onClick) {
    return (
      <div className={cn('relative', className)}>
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'h-full w-full text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            frame,
            boxed ? 'panel-interactive' : 'hover:border-foreground',
          )}
        >
          {body}
        </button>
        <span className={cn('absolute flex', boxed ? 'right-5 top-5' : 'right-0 top-3')}>{hint}</span>
      </div>
    );
  }

  return (
    <div className={cn(frame, className)}>{body}</div>
  );
};

/**
 * The dashboard grid. Auto-fits tiles at a ~170px minimum rather than pinning a
 * column count per breakpoint: a report page can hold 3 tiles or 11, and a fixed
 * `lg:grid-cols-4` leaves an orphan on its own row for every count that is not a
 * multiple of four.
 */
export const HubStatGrid: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div
    className={cn('grid gap-x-6 gap-y-5', className)}
    style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}
  >
    {children}
  </div>
);
