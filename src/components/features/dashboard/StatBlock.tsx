import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

import { InfoHint } from '@/components/core/ui/info-hint';
import { HubIconTile } from '@/components/core/hub';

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
    <div className="flex min-w-0 flex-col">
      <div className="mb-3 flex items-center gap-2.5">
        <HubIconTile icon={Icon} />
        <h3 className="truncate text-base font-medium">{title}</h3>
        <InfoHint text={help} label={title} className="ml-auto" />
      </div>

      {loading ? (
        /* Same box the resolved figure occupies. */
        <div className="h-9 w-2/3 animate-pulse rounded-xs bg-card" />
      ) : (
        <p className="truncate text-4xl font-medium leading-none tracking-tight tabular-nums">
          {value}
        </p>
      )}

      {/* Reserved whether or not a caption is passed, so blocks stay aligned. */}
      <p className="mt-2 min-h-[1.25rem] truncate text-sm text-muted-foreground">
        {loading ? '' : (caption ?? '')}
      </p>

      <div className="mt-3">
        {slots.map((row, i) => {
          if (!row || loading) {
            /* Empty slot — holds the row's height and nothing else. Hidden from assistive tech;
               there is nothing to announce. */
            return <div key={i} className="h-10 border-t border-hairline" aria-hidden="true" />;
          }
          const body = (
            <>
              <span className="truncate text-sm text-muted-foreground transition-colors group-hover/row:text-foreground">
                {row.label}
              </span>
              <span
                className={`shrink-0 text-sm font-medium tabular-nums ${row.alert ? 'text-[hsl(var(--accent-text))]' : 'text-foreground'}`}
              >
                {row.value}
              </span>
            </>
          );
          const cls = 'flex h-10 items-center justify-between gap-2 border-t border-hairline';
          /* A row with a destination is a link; one without stays inert text. Same box either
             way — the hover affordance must not change the block's height. */
          return row.to ? (
            <Link key={i} to={row.to} className={`${cls} group/row transition-colors hover:text-foreground`}>
              {body}
            </Link>
          ) : (
            <div key={i} className={cls}>{body}</div>
          );
        })}
      </div>

      <Link
        to={linkTo}
        className="mt-3 inline-flex items-center gap-1.5 text-sm text-[hsl(var(--accent-text))] hover:underline"
      >
        {linkLabel}
        <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
};
