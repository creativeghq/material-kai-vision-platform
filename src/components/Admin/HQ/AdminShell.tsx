import React, { useMemo } from 'react';

import { HubSectionTabs, type HubSectionGroup } from '@/components/core/hub/HubSectionTabs';
import { Layout } from '@/components/core/Layout';

import { useAdminAttention } from './adminAttention';
import { ADMIN_NAV } from './adminNav';

/** Operator HQ chrome: the admin sections over the page. Pages own their PageHeader and top tabs. */
export const AdminShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data } = useAdminAttention();

  const groups = useMemo<HubSectionGroup[]>(
    () => ADMIN_NAV.map((g) => ({
      label: g.label,
      items: g.items.map((d) => ({
        id: d.id,
        label: d.label,
        to: d.path,
        icon: d.icon,
        count: data && d.count ? d.count(data) : undefined,
      })),
    })),
    [data],
  );

  return (
    <div className="flex min-h-full flex-col">
      <HubSectionTabs groups={groups} aria-label="Admin sections" className="mx-4 mt-1 w-auto sm:mx-6" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};

/** Layout + the admin sections — the element every operator route renders inside. */
export const AdminLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Layout>
    <AdminShell>{children}</AdminShell>
  </Layout>
);
