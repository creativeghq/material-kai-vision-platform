import React from 'react';
import { AlertTriangle, RefreshCw, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { useReadFailed } from '@/integrations/supabase/readFailures';
import { cn } from '@/lib/utils';

interface HubEmptyStateProps {
  icon?: LucideIcon;
  title: string;
  /** One sentence: why it is empty, or what to do about it. */
  description?: string;
  /** The action that fixes it — "Create contact", "Import", "Clear filters". */
  action?: React.ReactNode;
  /**
   * `filtered` renders the "your filters excluded everything" wording weight —
   * quieter, because nothing is wrong. `empty` is a genuinely new/blank surface.
   * `error` is a load that FAILED — never rendered as "none yet"; its action is Retry.
   */
  variant?: 'empty' | 'filtered' | 'error';
  className?: string;
}

/** EMPTY STATE. When something on this page did not load, `empty` says so instead of "none yet". */
export const HubEmptyState: React.FC<HubEmptyStateProps> = (props) => {
  const readFailed = useReadFailed();
  if (!readFailed || props.variant === 'filtered' || props.variant === 'error') return <EmptyStateView {...props} />;
  return (
    <EmptyStateView
      variant="error"
      className={props.className}
      title="This did not load"
      description="Part of this page could not be read, so we cannot say if there is anything here. Nothing was lost."
      action={<Button variant="outline" onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" /> Try again</Button>}
    />
  );
};

const EmptyStateView: React.FC<HubEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  variant = 'empty',
  className,
}) => {
  const Icon = icon ?? (variant === 'error' ? AlertTriangle : undefined);
  return (
  <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)} role={variant === 'error' ? 'alert' : undefined}>
    {Icon && (
      <div
        className={cn(
          'mb-3 flex h-12 w-12 items-center justify-center rounded-md',
          variant === 'filtered' ? 'bg-surface-sunken' : variant === 'error' ? 'bg-destructive/10' : 'bg-primary/10',
        )}
      >
        <Icon
          className={cn(
            'h-6 w-6',
            variant === 'filtered' ? 'text-muted-foreground' : variant === 'error' ? 'text-destructive' : 'text-primary',
          )}
          aria-hidden="true"
        />
      </div>
    )}
    <p className="font-sans text-base font-semibold text-foreground">{title}</p>
    {description && (
      <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
    )}
    {action && (
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2 [&_a]:h-9 [&_a]:px-3.5 [&_a]:text-sm [&_button]:h-9 [&_button]:px-3.5 [&_button]:text-sm">
        {action}
      </div>
    )}
  </div>
  );
};
