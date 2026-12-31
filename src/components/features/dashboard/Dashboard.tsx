import React from 'react';

import { HubLowerBand } from '@/components/core/hub';
import { useAuth } from '@/contexts/AuthContext';
import { useDisplayProfile } from '@/hooks/useDisplayProfile';
import { usePermissions } from '@/hooks/usePermissions';
import { BackOffice } from './BackOffice';
import { LatestWidgets } from './LatestWidgets';
import { TodayPanel } from './TodayPanel';
import { seesOrders } from './officeLinks';
import { useOrderBoard } from './useDashboardDay';

/** DASHBOARD: today on the sheet, the back office on the darker band under it. */
export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const person = useDisplayProfile(user?.id)?.fullName?.trim().split(/\s+/)[0] ?? '';
  const { can } = usePermissions();
  const board = useOrderBoard(seesOrders(can));
  return (
    <div className="page-flush">
      <div className="page-gutter space-y-8 pb-8 pt-7">
        <TodayPanel person={person.includes('@') ? '' : person} board={board} />
      </div>
      <HubLowerBand showLabel="Show the back office" hideLabel="Hide the back office" storageKey="mk-dashboard-back-office">
        <div className="space-y-10">
          <BackOffice orders={board.data} />
          <LatestWidgets />
        </div>
      </HubLowerBand>
    </div>
  );
};
