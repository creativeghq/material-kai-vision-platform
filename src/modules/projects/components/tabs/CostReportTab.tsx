/** Costs: is this job making money. Receivables and payables live in Invoicing and Purchases. */
import React, { useState } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { JobCostCard } from '../JobCostCard';
import { CostCodesCard } from '../CostCodesCard';
import { ProjectStockCard } from '../ProjectStockCard';
import { Boxes, Calculator, ListTree } from 'lucide-react';
import { HubSubViews } from '@/components/core/hub';

export const CostReportTab: React.FC<{
  projectId: string;
  onOpenSection: (tab: string) => void;
  showCvr: boolean;
}> = ({ projectId, onOpenSection, showCvr }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [currency, setCurrency] = useState('EUR');

  return (
    <HubSubViews
      aria-label="Cost sections"
      views={[
        { id: 'summary', label: 'Job Cost', icon: Calculator, content: <JobCostCard projectId={projectId} workspaceId={activeWorkspaceId} onCurrency={setCurrency} /> },
        { id: 'codes', label: 'By Cost Code', icon: ListTree, content: <CostCodesCard projectId={projectId} currency={currency} showCvr={showCvr} /> },
        { id: 'stock', label: 'Stock', icon: Boxes, content: <ProjectStockCard projectId={projectId} onOpenSection={onOpenSection} /> },
      ]}
    />
  );
};
