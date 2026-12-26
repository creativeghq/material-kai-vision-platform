import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { HubIconTile } from './HubIconTile';

interface HubSectionProps {
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  title: React.ReactNode;
  /** Quiet text on the right of the heading. */
  note?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** SECTION: an icon heading over open content, with no box around it. */
export const HubSection: React.FC<HubSectionProps> = ({ icon: Icon, title, note, actions, children, className }) => (
  <section className={cn('min-w-0', className)}>
    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <h2 className="flex min-w-0 items-start gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">
        <span aria-hidden="true" className="inline-flex h-[1.25em] shrink-0 items-center text-[hsl(var(--accent-text))]">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0">{title}</span>
      </h2>
      {note && <span className={cn('text-sm text-muted-foreground', actions && 'mr-auto')}>{note}</span>}
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
);

interface HubListRowProps {
  icon: LucideIcon;
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** Right side: a time, an amount, a small action. */
  end?: React.ReactNode;
  attention?: boolean;
  className?: string;
}

/** LIST ROW: icon tile, two lines, something on the right, a hairline under it. */
export const HubListRow: React.FC<HubListRowProps> = ({ icon, title, detail, end, attention, className }) => (
  <div className={cn('flex min-h-[3.75rem] items-center gap-3.5 border-b border-hairline py-2', className)}>
    <HubIconTile icon={icon} tone={attention ? 'attention' : 'neutral'} />
    <div className="min-w-0 flex-1">
      <div className="truncate text-base leading-snug text-foreground">{title}</div>
      {detail && <div className="truncate text-sm text-muted-foreground">{detail}</div>}
    </div>
    {end && <div className="shrink-0 text-right text-sm text-muted-foreground">{end}</div>}
  </div>
);
