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

/** KPI TILE — one number, its label, and how it moved. */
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

  const hint = <InfoHint text={help} label={label} className="mt-0.5" />;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className={cn('text-xs font-semibold text-muted-foreground', onClick && 'pr-5')}>{label}</p>
        {!onClick && hint}
      </div>

      {category && (
        <p className="mt-1 text-[10px] font-semibold tracking-wide text-muted-foreground">
          {category}
        </p>
      )}

      <p className="mt-1 text-2xl font-semibold tabular-nums leading-none tracking-tight text-foreground">
        {value}
      </p>

      {delta && (
        <p
          className={cn(
            'mt-1.5 flex items-center gap-1 text-xs font-semibold tabular-nums',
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

      {note && <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{note}</p>}

      {chart && <div className="mt-2.5">{chart}</div>}
    </>
  );

  if (onClick) {
    return (
      <div className={cn('relative', className)}>
        <button
          type="button"
          onClick={onClick}
          className="panel-interactive h-full w-full rounded-[var(--radius-panel)] border border-hairline bg-card p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {body}
        </button>
        <span className="absolute right-3.5 top-3.5 flex">{hint}</span>
      </div>
    );
  }

  return (
    <div className={cn('rounded-[var(--radius-panel)] border border-hairline bg-card p-3.5', className)}>{body}</div>
  );
};

/**
 * The dashboard grid. Auto-fits tiles at a ~220px minimum rather than pinning a
 * column count per breakpoint: a report page can hold 3 tiles or 11, and a fixed
 * `lg:grid-cols-4` leaves an orphan on its own row for every count that is not a
 * multiple of four.
 */
export const HubStatGrid: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div
    className={cn('grid gap-3', className)}
    style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}
  >
    {children}
  </div>
);
