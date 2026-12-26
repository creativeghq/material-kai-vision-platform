import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { HubSectionTabs } from '@/components/core/hub';
import { useUrlTab } from '@/hooks/useUrlTab';
import { RecordBody } from './RecordBody';

export interface RecordView {
  id: string;
  label: string;
  icon: LucideIcon;
  hidden?: boolean;
  content: React.ReactNode;
}

/** The tab row plus body for a record whose sections are plain views, held in `?view=`. */
export const RecordSections: React.FC<{ views: RecordView[]; aside?: React.ReactNode; 'aria-label': string }> = ({
  views, aside, 'aria-label': ariaLabel,
}) => {
  const visible = views.filter((v) => !v.hidden);
  const [active, select] = useUrlTab(visible.map((v) => v.id), visible[0].id, 'view');
  return (
    <>
      <HubSectionTabs aria-label={ariaLabel} activeId={active} onSelect={select}
        groups={[{ items: visible.map(({ id, label, icon }) => ({ id, label, icon })) }]} />
      <RecordBody aside={aside}>{visible.find((v) => v.id === active)?.content}</RecordBody>
    </>
  );
};
