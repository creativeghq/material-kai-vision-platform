import React from 'react';
import { ListOrdered } from 'lucide-react';

import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { OrderedListManager, type OrderedListConfig } from '../components/OrderedListManager';
import { quotesService, type TimelineStep } from '../services/QuotesService';

const CONFIG: OrderedListConfig<TimelineStep> = {
  noun: 'timeline step',
  nounTitle: 'Timeline Step',
  icon: ListOrdered,
  sectionTitle: 'Timeline Steps',
  sectionSubtitle: 'Define the stages of your project timeline',
  emptyDescription: 'Timeline steps are what the customer sees as their job progresses — survey booked, materials ordered, fitting scheduled. Define them once and every quote uses them.',
  namePlaceholder: 'e.g., Materials Ordered',
  load: () => quotesService.getTimelineSteps(false),
  create: ({ price: _price, ...step }) => quotesService.createTimelineStep(step),
  update: (id, { price: _price, ...step }) => quotesService.updateTimelineStepDefinition(id, step),
  remove: (id) => quotesService.deleteTimelineStepDefinition(id),
  reorder: (order) => quotesService.reorderTimelineSteps(order),
};

/** One platform-wide list: every workspace reads it, only a platform operator changes it. */
export const TimelineStepsManagement: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const { isPlatformOperator } = useWorkspace();
  const list = (
    <OrderedListManager config={CONFIG} embedded={embedded} canCreate={isPlatformOperator} canEdit={() => isPlatformOperator} />
  );
  if (embedded) return list;
  return (
    <div className="min-h-screen">
      <GlobalAdminHeader icon={ListOrdered} title="Timeline Steps Management" description="Manage project timeline steps for quote tracking" />
      {list}
    </div>
  );
};
