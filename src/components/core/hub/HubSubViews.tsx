import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { useUrlTab } from '@/hooks/useUrlTab';
import { HubTabNav } from './HubTabNav';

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

/** One pane, several views: an underline strip and only the selected view mounted. */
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
      <HubTabNav
        aria-label={ariaLabel}
        activeId={current.id}
        onSelect={select}
        trailing={trailing}
        items={visible.map(({ id, label, icon, count }) => ({ id, label, icon, count }))}
      />
      {current.content}
    </div>
  );
};
