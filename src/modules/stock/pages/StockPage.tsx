import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Warehouse as WarehouseIcon, ScanLine, LayoutDashboard, Boxes, ArrowLeftRight, ClipboardList, TrendingUp, Ship, Truck, Coins, MapPin, Layers, FolderOpen, BadgePercent, Hourglass, FileSignature, AlertTriangle, Route, PackageCheck, ScrollText, ListChecks } from 'lucide-react';
import { HubEmptyState, HubSectionTabs, type HubSectionGroup } from '@/components/core/hub';
import type { Capability } from '@/auth/capabilities';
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
  { items: [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }] },
  { label: 'Stock', icon: Boxes, items: [
    { id: 'inventory', label: 'Inventory', icon: Boxes },
    { id: 'locations', label: 'Locations', icon: MapPin },
    { id: 'lots', label: 'Lots & Tones', icon: Layers },
    { id: 'movements', label: 'Movements', icon: ArrowLeftRight },
  ] },
  { label: 'Inbound', icon: Ship, items: [
    { id: 'inbound', label: 'Shipments', icon: Ship },
    { id: 'supplier', label: 'Supplier Movements', icon: ArrowLeftRight },
    { id: 'differences', label: 'Receiving Differences', icon: AlertTriangle },
    { id: 'folders', label: 'Import Folders', icon: FolderOpen },
  ] },
  { label: 'Dispatch', icon: Truck, items: [
    { id: 'dispatch', label: 'Board', icon: PackageCheck },
    { id: 'vans', label: 'Van Runs', icon: Route },
    { id: 'transit', label: 'In Transit', icon: Truck },
  ] },
  { label: 'Resupply', icon: TrendingUp, items: [
    { id: 'resupply', label: 'Forecast', icon: TrendingUp },
    { id: 'contracts', label: 'Contracts, Holds & Processing', icon: FileSignature },
  ] },
  { label: 'Stock Counts', icon: ClipboardList, items: [
    { id: 'counts', label: 'Stocktakes', icon: ListChecks },
    { id: 'apografi', label: 'Year-End Inventory (Απογραφή)', icon: ScrollText },
  ] },
  { label: 'Valuation', icon: Coins, items: [
    { id: 'valuation', label: 'Value', icon: Coins },
    { id: 'ageing', label: 'Ageing', icon: Hourglass },
    { id: 'rebates', label: 'Rebates', icon: BadgePercent },
  ] },
];

/** Who may open a section beyond `warehouse.manage`. A launcher chip carries the same gate. */
const SECTION_NEEDS: Record<string, Capability[]> = {
  supplier: ['movement.record'],
  differences: ['movement.record', 'finance.operate'],
  vans: ['movement.record'],
  transit: ['movement.record'],
};

const SECTION_IDS = STOCK_SECTIONS.flatMap((g) => g.items.map((i) => i.id));

export default function StockPage() {
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const allowed = (id: string) => !SECTION_NEEDS[id] || SECTION_NEEDS[id].some((c) => can(c));
  // A second level used to live in `?view=`; an old `?tab=valuation&view=lots` opens `lots`.
  const wanted = [searchParams.get('view'), searchParams.get('tab')].find((id) => id && SECTION_IDS.includes(id)) ?? 'overview';
  const tab = allowed(wanted)
    ? wanted
    : STOCK_SECTIONS.find((g) => g.items.some((i) => i.id === wanted))?.items.find((i) => allowed(i.id))?.id ?? 'overview';
  const groups = STOCK_SECTIONS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.id)) }));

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
          groups={groups}
          activeId={tab}
          onSelect={setTab}
          trailing={<div className="hidden items-center gap-3 lg:flex">{extras}</div>}
        />
        {onOverview && <div className="mt-3 flex flex-wrap items-center gap-3 lg:hidden">{extras}</div>}
      </div>

      {onOverview ? <StockOverviewSection workspaceId={ws} onNavigate={setTab} /> : (<>
        <PageHeader icon={WarehouseIcon} title="Warehouse" subtitle="Inventory, movements, dispatch, resupply & stocktake"
          actions={<div className="flex flex-wrap items-center gap-3 lg:hidden">{extras}</div>} />

          <div className="min-w-0 px-4 pb-8 pt-4 sm:px-6">
            <TabsContent value="inventory" className="mt-0"><WarehousePanel workspaceId={ws} /></TabsContent>
            <TabsContent value="locations" className="mt-0"><LocationsPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="lots" className="mt-0"><StockPoolsPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="movements" className="mt-0"><MovementsSection workspaceId={ws} /></TabsContent>
            <TabsContent value="inbound" className="mt-0"><InboundSection workspaceId={ws} /></TabsContent>
            <TabsContent value="supplier" className="mt-0"><InboundMovementsPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="differences" className="mt-0"><ReceivingDifferencesPanel workspaceId={ws} canFile={can('finance.operate')} /></TabsContent>
            <TabsContent value="folders" className="mt-0"><ImportFoldersPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="dispatch" className="mt-0"><DispatchBoard workspaceId={ws} readOnly={!can('warehouse.manage')} /></TabsContent>
            <TabsContent value="vans" className="mt-0"><VanRunsCard workspaceId={ws} /></TabsContent>
            <TabsContent value="transit" className="mt-0"><MovementsInTransitCard workspaceId={ws} /></TabsContent>
            <TabsContent value="resupply" className="mt-0"><ResupplySection workspaceId={ws} /></TabsContent>
            <TabsContent value="contracts" className="mt-0"><VerticalGapsPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="counts" className="mt-0"><StockCountsSection workspaceId={ws} /></TabsContent>
            <TabsContent value="apografi" className="mt-0"><ApografiPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="valuation" className="mt-0"><StockValuationSection workspaceId={ws} /></TabsContent>
            <TabsContent value="ageing" className="mt-0"><StockAgeingPanel workspaceId={ws} /></TabsContent>
            <TabsContent value="rebates" className="mt-0"><RebatesPanel workspaceId={ws} /></TabsContent>
          </div>
      </>)}
    </Tabs>
  );
}
