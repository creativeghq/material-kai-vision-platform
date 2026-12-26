import React from 'react';

import { cn } from '@/lib/utils';
import { formatMoney } from '@/utils/decimal';

export const countOf = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const wholeMoney = (n: number, currency?: string): string => formatMoney(n, currency, { decimals: 0, maxDecimals: 0 });

/** SHEET: one list or table on the page itself, its filters on the left and its actions on the right. */
export const FinanceSheet: React.FC<{
  title?: React.ReactNode;
  note?: React.ReactNode;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}> = ({ title, note, filters, actions, className, children }) => {
  const words = (title || note) ? (
    <div className="min-w-0 flex-[1_1_20rem]">
      {title && <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">{title}</h2>}
      {note && <div className={cn('max-w-[80ch] text-sm text-muted-foreground', title && 'mt-1.5')}>{note}</div>}
    </div>
  ) : null;
  const tools = actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>;
  return (
    <section className={cn('min-w-0 space-y-4', className)}>
      {(words || (!filters && tools)) && (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">{words}{!filters && tools}</div>
      )}
      {filters && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{filters}</div>
          {tools}
        </div>
      )}
      {children && <div className="min-w-0">{children}</div>}
    </section>
  );
};
