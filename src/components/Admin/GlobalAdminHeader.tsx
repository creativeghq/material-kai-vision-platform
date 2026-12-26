import React from 'react';
import { Activity, Brain, Settings } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { usePermissions } from '@/hooks/usePermissions';
import { PageHeader } from '@/components/shared/PageHeader';

interface GlobalAdminHeaderProps {
  title: string;
  description?: React.ReactNode;
  breadcrumbs?: { label: string; path?: string }[];
  badge?: string;
  icon?: React.ComponentType<{ className?: string }>;
  actions?: React.ReactNode;
}

/** `PageHeader` plus the operator's two jump buttons, which a tenant must never see. */
export const GlobalAdminHeader: React.FC<GlobalAdminHeaderProps> = ({ title, description, breadcrumbs, badge, icon, actions }) => {
  const { isOperator } = usePermissions();
  return (
    <PageHeader
      icon={icon ?? Settings}
      title={title}
      subtitle={description}
      breadcrumbs={breadcrumbs?.map((c) => ({ label: c.label, to: c.path }))}
      actions={
        <>
          {badge && badge !== title && <Badge variant="neutral">{badge}</Badge>}
          {isOperator && (
            <>
              <Button asChild variant="ghost" size="sm"><Link to="/"><Brain className="h-4 w-4" />Main</Link></Button>
              <Button asChild variant="ghost" size="sm"><Link to="/admin"><Activity className="h-4 w-4" />Admin</Link></Button>
            </>
          )}
          {actions}
        </>
      }
    />
  );
};
