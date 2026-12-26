import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { useUrlTab } from '@/hooks/useUrlTab';
import { HubSegmented } from './HubSegmented';

export interface HubSubView {
  id: string;
  label: string;
  icon?: LucideIcon;
  count?: number;
  /** Leave the view out (a permission or module the viewer lacks). */
  hidden?: boolean;
  content: React.ReactNode;
}

interface HubSubViewsProps {
  views: HubSubView[];
  'aria-label': string;
  /** URL parameter holding the active view; the first visible view is the landing one. */
  param?: string;
  trailing?: React.ReactNode;
  className?: string;
}

/** One pane, several views: a joined switch and only the selected view mounted. */
export const HubSubViews: React.FC<HubSubViewsProps> = ({
  views, 'aria-label': ariaLabel, param = 'view', trailing, className = 'space-y-4',
}) => {
  const visible = views.filter((v) => !v.hidden);
  const ids = visible.map((v) => v.id);
  const [active, select] = useUrlTab(ids, ids[0] ?? '', param);
  const current = visible.find((v) => v.id === active) ?? visible[0];
  if (!current) return null;
  if (visible.length === 1) {
    return (
      <div className={className}>
        {trailing && <div className="flex justify-end">{trailing}</div>}
        {current.content}
      </div>
    );
  }
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <HubSegmented
          aria-label={ariaLabel}
          value={current.id}
          onChange={select}
          options={visible.map(({ id, label, icon: Icon, count }) => ({
            value: id,
            label: (
              <>
                {Icon && <Icon className="h-4 w-4" />}{label}
                {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
              </>
            ),
          }))}
        />
        {trailing}
      </div>
      {current.content}
    </div>
  );
};
