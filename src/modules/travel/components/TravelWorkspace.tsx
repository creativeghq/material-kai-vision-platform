import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Plane } from 'lucide-react';

import { HubTabNav } from '@/components/core/hub';
import { FlightSearchPanel } from './FlightSearchPanel';
import { TravelItinerary } from './TravelItinerary';

const TABS = ['trips', 'search'] as const;
type TravelTab = typeof TABS[number];

/** Trips and fare search, one surface for everyone who travels: the /travel page and Finance → Travel. */
export const TravelWorkspace: React.FC<{
  workspaceId: string;
  ownCardHref?: (cardId: string) => string;
  /** On /travel these are the page's own sections; inside Finance they sit under its menu. */
  page?: boolean;
}> = ({ workspaceId, ownCardHref, page }) => {
  const [params, setParams] = useSearchParams();
  const raw = params.get('view');
  const view: TravelTab = (TABS as readonly string[]).includes(raw ?? '') ? raw as TravelTab : 'trips';
  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('view', id);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-8">
      <HubTabNav
        page={page}
        aria-label="Travel"
        activeId={view}
        onSelect={select}
        items={[
          { id: 'trips', label: 'Trips', icon: CalendarDays },
          { id: 'search', label: 'Find a Flight', icon: Plane },
        ]}
      />
      {view === 'trips'
        ? <TravelItinerary workspaceId={workspaceId} ownCardHref={ownCardHref} onPlanTrip={() => select('search')} />
        : <FlightSearchPanel workspaceId={workspaceId} />}
    </div>
  );
};
