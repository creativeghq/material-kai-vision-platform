import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Warehouse as WarehouseIcon, ScanLine, LayoutDashboard, Boxes, ArrowLeftRight, ClipboardList, TrendingUp, Ship, Truck, Coins, MapPin, Layers, FolderOpen, BadgePercent, Hourglass, FileSignature, AlertTriangle, Route, PackageCheck, ScrollText } from 'lucide-react';
import { HubEmptyState, HubSectionTabs, HubSubViews, type HubSectionGroup } from '@/components/core/hub';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { PageHeader } from '@/components/shared/PageHeader';
import { WorkspaceQuotaBadge } from '@/components/core/WorkspaceQuotaBadge';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Button } from '@/components/core/ui/button';
import { WarehousePanel } from '@/modules/finance/components/WarehousePanel';
import { DispatchBoard } from '@/modules/finance/components/DispatchBoard';
import { StockOverviewSection } from '../components/StockOverviewSection';
import { MovementsSection } from '../components/MovementsSection';
import { StockCountsSection } from '../components/StockCountsSection';
import { ResupplySection } from '../components/ResupplySection';
import { VerticalGapsPanel } from '../components/VerticalGapsPanel';
import { InboundSection } from '../components/InboundSection';
import { InboundMovementsPanel } from '../components/InboundMovementsPanel';
import { VanRunsCard } from '../components/VanRunsCard';
import { MovementsInTransitCard } from '../components/MovementsInTransitCard';
import { ReceivingDifferencesPanel } from '../components/ReceivingDifferencesPanel';
import { StockValuationSection } from '../components/StockValuationSection';
import { StockPoolsPanel } from '../components/StockPoolsPanel';
import { ImportFoldersPanel } from '../components/ImportFoldersPanel';
import { RebatesPanel } from '../components/RebatesPanel';
import { StockAgeingPanel } from '../components/StockAgeingPanel';
import { ApografiPanel } from '../components/ApografiPanel';
import { LocationsPanel } from '../components/LocationsPanel';

const STOCK_SECTIONS: HubSectionGroup[] = [
  { items: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'inventory', label: 'Inventory', icon: Boxes },
    { id: 'locations', label: 'Locations', icon: MapPin },
    { id: 'valuation', label: 'Valuation', icon: Coins },
    { id: 'resupply', label: 'Resupply', icon: TrendingUp },
    { id: 'inbound', label: 'Inbound', icon: Ship },
    { id: 'dispatch', label: 'Dispatch', icon: Truck },
    { id: 'movements', label: 'Movements', icon: ArrowLeftRight },
    { id: 'counts', label: 'Stock Counts', icon: ClipboardList },
  ] },
];
const TABS = STOCK_SECTIONS.flatMap((g) => g.items.map((i) => i.id));

export default function StockPage() {
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get('tab') || 'overview';
  const tab = TABS.includes(raw) ? raw : 'overview';

  const setTab = (v: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('tab', v);
    p.delete('view');
    setSearchParams(p, { replace: true });
  };

  const ws = activeWorkspaceId ?? '';

  const onOverview = tab === 'overview';
  const extras = (
    <>
      <WorkspaceQuotaBadge table="products" quotaKey="max_materials" label="materials" notEq={{ column: 'item_type', value: 'service' }} />
      {can('movement.record') && (
        <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="h-4 w-4" />Scan</Link></Button>
      )}
    </>
  );

  if (wsLoading) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;

  // The nav link is hidden for non-warehouse users, but direct navigation could still land here.
  if (!can('warehouse.manage')) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={WarehouseIcon} title="Warehouse" subtitle="Inventory management" />
        <div className="p-6">
          <HubEmptyState
            icon={WarehouseIcon}
            title="You don’t have access to the Warehouse for this workspace"
            description="Ask a workspace owner or admin."
          />
        </div>
      </div>
    );
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className={onOverview ? 'page-flush' : 'min-h-screen'}>
      <div className={onOverview ? 'page-gutter pt-3' : 'px-4 pt-3 sm:px-6'}>
        <HubSectionTabs
          aria-label="Warehouse sections"
          groups={STOCK_SECTIONS}
          activeId={tab}
          onSelect={setTab}
          trailing={<div className="hidden items-center gap-3 lg:flex">{extras}</div>}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3 lg:hidden">{extras}</div>
      </div>

      {onOverview ? <StockOverviewSection workspaceId={ws} onNavigate={setTab} /> : (<>
        <PageHeader icon={WarehouseIcon} title="Warehouse" subtitle="Inventory, movements, dispatch, resupply & stocktake" />

          <div className="min-w-0 space-y-7 px-4 pb-8 sm:px-6">
            <TabsContent value="inventory" className="mt-0 space-y-6">
              <WarehousePanel workspaceId={ws} />
            </TabsContent>
            <TabsContent value="locations" className="mt-0 space-y-6">
              <LocationsPanel workspaceId={ws} />
            </TabsContent>
            <TabsContent value="valuation" className="mt-0 space-y-6">
              <HubSubViews
                aria-label="Valuation views"
                views={[
                  { id: 'value', label: 'Value', icon: Coins, content: <StockValuationSection workspaceId={ws} /> },
                  { id: 'lots', label: 'Lots & Tones', icon: Layers, content: <StockPoolsPanel workspaceId={ws} /> },
                  { id: 'folders', label: 'Import Folders', icon: FolderOpen, content: <ImportFoldersPanel workspaceId={ws} /> },
                  { id: 'rebates', label: 'Rebates', icon: BadgePercent, content: <RebatesPanel workspaceId={ws} /> },
                  { id: 'ageing', label: 'Ageing', icon: Hourglass, content: <StockAgeingPanel workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="resupply" className="mt-0 space-y-6">
              <HubSubViews
                aria-label="Resupply views"
                views={[
                  { id: 'forecast', label: 'Forecast', icon: TrendingUp, content: <ResupplySection workspaceId={ws} /> },
                  { id: 'contracts', label: 'Contracts, Holds & Processing', icon: FileSignature, content: <VerticalGapsPanel workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="inbound" className="mt-0 space-y-6">
              <HubSubViews
                aria-label="Inbound views"
                views={[
                  { id: 'shipments', label: 'Shipments', icon: Ship, content: <InboundSection workspaceId={ws} /> },
                  { id: 'supplier', label: 'Supplier Movements', icon: ArrowLeftRight, hidden: !can('movement.record'), content: <InboundMovementsPanel workspaceId={ws} /> },
                  { id: 'differences', label: 'Receiving Differences', icon: AlertTriangle, hidden: !(can('movement.record') || can('finance.operate')), content: <ReceivingDifferencesPanel workspaceId={ws} canFile={can('finance.operate')} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="dispatch" className="mt-0 space-y-6">
              <HubSubViews
                aria-label="Dispatch views"
                views={[
                  { id: 'board', label: 'Board', icon: PackageCheck, content: <DispatchBoard workspaceId={ws} readOnly={!can('finance.manage')} /> },
                  { id: 'vans', label: 'Van Runs', icon: Route, hidden: !can('movement.record'), content: <VanRunsCard workspaceId={ws} /> },
                  { id: 'transit', label: 'In Transit', icon: Truck, hidden: !can('movement.record'), content: <MovementsInTransitCard workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="movements" className="mt-0 space-y-6">
              <MovementsSection workspaceId={ws} />
            </TabsContent>
            <TabsContent value="counts" className="mt-0 space-y-6">
              <HubSubViews
                aria-label="Stock count views"
                views={[
                  { id: 'stocktakes', label: 'Stocktakes', icon: ClipboardList, content: <StockCountsSection workspaceId={ws} /> },
                  { id: 'apografi', label: 'Year-End Inventory (Απογραφή)', icon: ScrollText, content: <ApografiPanel workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
          </div>
      </>)}
    </Tabs>
  );
}
