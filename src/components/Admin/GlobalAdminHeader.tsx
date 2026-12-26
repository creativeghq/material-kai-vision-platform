import React from 'react';
import { Settings } from 'lucide-react';

import type { HubFigure } from '@/components/core/hub';
import { PageHeader } from '@/components/shared/PageHeader';

interface GlobalAdminHeaderProps {
  title: string;
  description?: React.ReactNode;
  breadcrumbs?: { label: string; path?: string }[];
  icon?: React.ComponentType<{ className?: string }>;
  figures?: HubFigure[];
  actions?: React.ReactNode;
}

export const GlobalAdminHeader: React.FC<GlobalAdminHeaderProps> = ({ title, description, breadcrumbs, icon, figures, actions }) => (
  <PageHeader
    icon={icon ?? Settings}
    title={title}
    subtitle={description}
    breadcrumbs={breadcrumbs?.map((c) => ({ label: c.label, to: c.path }))}
    figures={figures}
    actions={actions}
  />
);
