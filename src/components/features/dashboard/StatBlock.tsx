import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

import { InfoHint } from '@/components/core/ui/info-hint';

export interface StatBreakdownRow {
  label: string;
  value: number | string;
  /** Draw attention to a row that needs action (overdue, rejected…). */
  alert?: boolean;
  /**
   * Where this row's records live. A breakdown row is a claim about a specific slice ("3
   * confirmed orders"), so it opens THAT slice — the block's own link only reaches the whole
   * list. Build it with the helpers in `officeLinks.ts`; a hand-written query string is a URL
   * every route resolves and no list reads.
   */
  to?: string;
}

interface StatBlockProps {
  icon: React.ComponentType<{ className?: string }>;
  /** Block heading — Title Case, it reads as a section heading. */
  title: string;
  help: string;
  /** Headline figure, already formatted. Money is formatted upstream. */
  value: React.ReactNode;
  /** One-line caption under the figure — Title Case: it labels the number, it is
   *  not a sentence about it (design system, Heading Pattern). */
  caption?: string;
  /** Always render the SAME number of rows — see the note on height below. */
  rows?: StatBreakdownRow[];
  linkTo: string;
  linkLabel?: string;
  loading?: boolean;
}

/**
 * StatBlock — an operational panel: what the number is, what it is made of, and
 * a way into the detail.
 */
const ROW_SLOTS = 3;

export const StatBlock: React.FC<StatBlockProps> = ({
  icon: Icon,
  title,
  help,
  value,
  caption,
  rows = [],
  linkTo,
  linkLabel = 'View details',
  loading = false,
}) => {
  // Pad (or trim) to a constant slot count so every block is the same height.
  const slots: (StatBreakdownRow | null)[] = [
    ...rows.slice(0, ROW_SLOTS),
    ...Array.from({ length: Math.max(0, ROW_SLOTS - rows.length) }, () => null),
  ];

  return (
    <div className="rounded-xl border border-hairline bg-background/40 p-3.5 flex flex-col">
      <div className="flex items-center gap-2 mb-2.5">
        <span className="w-6 h-6 rounded-md bg-primary/10 grid place-items-center shrink-0">
          <Icon className="h-3.5 w-3.5 text-primary" />
        </span>
        <span className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground truncate">
          {title}
        </span>
        <InfoHint text={help} label={title} className="ml-auto" />
      </div>

      {loading ? (
        /* Same 28px box the resolved figure occupies — not a thin bar. */
        <div className="h-7 w-2/3 rounded bg-primary/10 animate-pulse" />
      ) : (
        <p className="text-2xl leading-none font-display tabular-nums" style={{ fontWeight: 700 }}>
          {value}
        </p>
      )}

      {/* Reserved whether or not a caption is passed, so blocks stay aligned. */}
      <p className="text-[11px] text-muted-foreground mt-1.5 min-h-[1rem] truncate">
        {loading ? '' : (caption ?? '')}
      </p>

      <div className="mt-2.5 space-y-1">
        {slots.map((row, i) => {
          if (!row || loading) {
            /* Empty slot — holds the row's height and nothing else. Hidden from assistive tech;
               there is nothing to announce. */
            return <div key={i} className="h-[1.05rem]" aria-hidden="true" />;
          }
          const body = (
            <>
              <span className="text-[11px] text-muted-foreground truncate transition-colors group-hover/row:text-foreground">
                {row.label}
              </span>
              <span
                className={`text-[11px] tabular-nums shrink-0 ${row.alert ? 'text-amber' : 'text-foreground/80'}`}
              >
                {row.value}
              </span>
            </>
          );
          const cls = 'flex items-center justify-between gap-2 h-[1.05rem]';
          /* A row with a destination is a link; one without stays inert text. Same box either
             way — the hover affordance must not change the block's height. */
          return row.to ? (
            <Link key={i} to={row.to} className={`${cls} group/row -mx-1 px-1 rounded transition-colors hover:bg-primary/[0.08]`}>
              {body}
            </Link>
          ) : (
            <div key={i} className={cls}>{body}</div>
          );
        })}
      </div>

      <Link
        to={linkTo}
        className="mt-3 inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
      >
        {linkLabel}
        <ArrowRight className="h-3 w-3" />
      </Link>
    </div>
  );
};
