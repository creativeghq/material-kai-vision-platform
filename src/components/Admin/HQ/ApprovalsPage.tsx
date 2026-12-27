import React from 'react';
import {
  Building2, ClipboardCheck, KeyRound, ShieldCheck, Ship, ShoppingBag, Store,
} from 'lucide-react';

import { FreightQuoteRequestsPanel } from '../Approvals/FreightQuoteRequestsPanel';
import { SupplierClaimsPanel } from '../Approvals/SupplierClaimsPanel';
import { CatalogAccessRequestsTab } from '@/components/features/network/CatalogAccessRequests';
import { FactoryRegistrationsTab } from '../FactoryRegistrationsTab';
import { MarketplaceApprovalsTab } from '../MarketplaceApprovalsTab';
import { ResellerApplicationsTab } from '../ResellerApplicationsTab';
import { useAdminAttention } from './adminAttention';
import { HqTabbedPage } from './HqTabbedPage';

const ApprovalsPage: React.FC = () => {
  const { data } = useAdminAttention();
  const a = data?.approvals;
  return (
    <HqTabbedPage
      icon={ClipboardCheck}
      title="Approvals"
      subtitle="Every request waiting on an operator decision. Counts are what is still pending."
      tabs={[
        { id: 'registrations', label: 'Brand Registrations', icon: Building2, count: a?.registrations, render: () => <FactoryRegistrationsTab /> },
        { id: 'access', label: 'Access Requests', icon: KeyRound, count: a?.access, render: () => <CatalogAccessRequestsTab /> },
        { id: 'resellers', label: 'Resellers', icon: Store, count: a?.resellers, render: () => <ResellerApplicationsTab /> },
        { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag, count: a?.marketplace, render: () => <MarketplaceApprovalsTab /> },
        { id: 'supplier-claims', label: 'Supplier Claims', icon: ShieldCheck, count: a?.supplier_claims, render: () => <SupplierClaimsPanel /> },
        { id: 'freight-quotes', label: 'Freight Quotes', icon: Ship, count: a?.freight_quotes, render: () => <FreightQuoteRequestsPanel /> },
      ]}
    />
  );
};

export default ApprovalsPage;
