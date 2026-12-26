import React from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plane, Receipt } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { TravelWorkspace } from '@/modules/travel/components/TravelWorkspace';

/** Travel for anyone in the workspace, sales reps included: trips, bookings and fare search. */
const TravelPage: React.FC = () => {
  const { activeWorkspaceId, loading } = useWorkspace();
  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Plane}
        title="Travel"
        subtitle="Plan trips, get them approved, record what you booked and see who travels where."
        actions={(
          <Button asChild variant="outline" size="sm">
            <Link to="/trip-expenses"><Receipt className="mr-2 h-4 w-4" /> My expenses</Link>
          </Button>
        )}
      />
      <div className="page-container pt-6 pb-6">
        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : !activeWorkspaceId ? (
          <HubEmptyState icon={Plane} title="No active workspace" description="Join or create a workspace to plan travel." />
        ) : (
          <TravelWorkspace workspaceId={activeWorkspaceId} page />
        )}
      </div>
    </div>
  );
};

export default TravelPage;
