import * as React from 'react';

import { cn } from '@/lib/utils';
import { Label } from '@/components/core/ui/label';
import { Select, SelectTrigger } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';

/** A titled group of fields. A form with eight or more fields is split into these. */
const FormSection = ({
  title,
  description,
  action,
  className,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) => (
  <section className={cn('space-y-2', className)}>
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
    {children}
  </section>
);

/** 4 auto-fits to the CONTAINER: sm:/md: measure the window, and a dialog is narrower than its window. */
const GRID_COLS = {
  1: 'grid gap-3',
  2: 'grid gap-3 sm:grid-cols-2',
  3: 'grid gap-3 sm:grid-cols-3',
  4: 'grid gap-3 grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]',
  6: 'grid gap-3 sm:grid-cols-6',
} as const;

const FormGrid = ({
  cols = 2,
  className,
  children,
}: {
  cols?: keyof typeof GRID_COLS;
  className?: string;
  children: React.ReactNode;
}) => <div className={cn(GRID_COLS[cols], className)}>{children}</div>;

const OptionalTag = () => <span className="ml-1 font-normal text-muted-foreground">(optional)</span>;

/** `Select` draws no element of its own, so the label's id has to land on its trigger. */
const withTriggerId = (select: React.ReactElement<{ children?: React.ReactNode }>, id: string) =>
  React.cloneElement(select, undefined, React.Children.map(select.props.children, (child) =>
    React.isValidElement<{ id?: string }>(child) && child.type === SelectTrigger ? React.cloneElement(child, { id: child.props.id ?? id }) : child));

/**
 * Label above control, optional hint below. Without `htmlFor`, a single child with no `id` gets a
 * generated one so the label still targets it.
 */
const FormField = ({
  label,
  htmlFor,
  hint,
  optional,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  optional?: boolean;
  className?: string;
  children: React.ReactNode;
}) => {
  const generated = React.useId();
  let control = children;
  let target = htmlFor;
  if (!target && React.isValidElement<{ id?: string }>(children) && typeof children.type !== 'symbol') {
    target = children.props.id ?? generated;
    if (children.type === Select) control = withTriggerId(children as React.ReactElement<{ children?: React.ReactNode }>, target);
    else if (!children.props.id) control = React.cloneElement(children, { id: generated });
  }
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <Label htmlFor={target} className="text-xs">
        {label}
        {optional && <OptionalTag />}
      </Label>
      {control}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
};

/** SETTING ROW: an on/off choice with its name and what it does. Rows stack with a rule between them. */
const FormSwitchRow = ({
  label,
  detail,
  checked,
  onCheckedChange,
  disabled,
  className,
}: {
  label: React.ReactNode;
  detail?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
  className?: string;
}) => {
  const id = React.useId();
  return (
    <div className={cn('setting-row flex items-center justify-between gap-6', className)}>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-foreground">{label}</label>
        {detail && <p id={`${id}-detail`} className="mt-0.5 max-w-[70ch] text-xs text-muted-foreground">{detail}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-describedby={detail ? `${id}-detail` : undefined} />
    </div>
  );
};

export { FormSwitchRow, FormSection, FormGrid, FormField, OptionalTag };
