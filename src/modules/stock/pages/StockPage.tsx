import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Warehouse as WarehouseIcon, ScanLine, LayoutDashboard, Boxes, ArrowLeftRight, ClipboardList, TrendingUp, Ship, Truck, Coins, MapPin, Layers, FolderOpen, BadgePercent, Hourglass, FileSignature, AlertTriangle, Route, PackageCheck, ScrollText } from 'lucide-react';
import { HubSubViews } from '@/components/core/hub';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { PageHeader } from '@/components/shared/PageHeader';
import { WorkspaceQuotaBadge } from '@/components/core/WorkspaceQuotaBadge';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/core/ui/tabs';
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

// Warehouse module page (module slug stays 'stock' internally). Extracted from the Finance "Warehouse"
// tab into a first-class entitlement-gated module. Plain Radix tabs (no forceMount) so only the active
// panel renders — mirrors FinancePage; each tab loads its own data on open.
const TABS = ['overview', 'inventory', 'locations', 'valuation', 'resupply', 'inbound', 'dispatch', 'movements', 'counts'];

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

  if (wsLoading) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;

  // The nav link is hidden for non-warehouse users, but direct navigation could still land here.
  if (!can('warehouse.manage')) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={WarehouseIcon} title="Warehouse" subtitle="Inventory management" />
        <div className="p-6">
          <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">
            You don’t have access to the Warehouse for this workspace. Ask a workspace owner or admin.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={WarehouseIcon} title="Warehouse" subtitle="Inventory, movements, dispatch, resupply & stocktake"
        actions={can('movement.record') ? (
          <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="mr-1 h-4 w-4" />Scan</Link></Button>
        ) : undefined}
      />

      <div className="p-3 sm:p-6">
        {/* Materials plan cap ("X / Y materials") — services don't count, matching enforce_material_quota. */}
        <div className="mb-3 flex justify-end">
          <WorkspaceQuotaBadge table="products" quotaKey="max_materials" label="materials" notEq={{ column: 'item_type', value: 'service' }} />
        </div>
        <Tabs value={tab} onValueChange={setTab} orientation="vertical" className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <TabsList className="section-rail flex h-auto w-full shrink-0 flex-row flex-wrap gap-1 bg-transparent p-0 lg:w-56 lg:flex-col lg:flex-nowrap">
            <TabsTrigger value="overview" className="w-full justify-start"><LayoutDashboard className="h-4 w-4 mr-2" /> Overview</TabsTrigger>
            <TabsTrigger value="inventory" className="w-full justify-start"><Boxes className="h-4 w-4 mr-2" /> Inventory</TabsTrigger>
            <TabsTrigger value="locations" className="w-full justify-start"><MapPin className="h-4 w-4 mr-2" /> Locations</TabsTrigger>
            <TabsTrigger value="valuation" className="w-full justify-start"><Coins className="h-4 w-4 mr-2" /> Valuation</TabsTrigger>
            <TabsTrigger value="resupply" className="w-full justify-start"><TrendingUp className="h-4 w-4 mr-2" /> Resupply</TabsTrigger>
            <TabsTrigger value="inbound" className="w-full justify-start"><Ship className="h-4 w-4 mr-2" /> Inbound</TabsTrigger>
            <TabsTrigger value="dispatch" className="w-full justify-start"><Truck className="h-4 w-4 mr-2" /> Dispatch</TabsTrigger>
            <TabsTrigger value="movements" className="w-full justify-start"><ArrowLeftRight className="h-4 w-4 mr-2" /> Movements</TabsTrigger>
            <TabsTrigger value="counts" className="w-full justify-start"><ClipboardList className="h-4 w-4 mr-2" /> Stock Counts</TabsTrigger>
          </TabsList>

          <div className="min-w-0 flex-1 space-y-4">
            <TabsContent value="overview" className="mt-0 space-y-4">
              <StockOverviewSection workspaceId={ws} onNavigate={setTab} />
            </TabsContent>
            <TabsContent value="inventory" className="mt-0 space-y-4">
              <WarehousePanel workspaceId={ws} />
            </TabsContent>
            {/* #428 -- everything below the building: bins, their barcodes, and the rules
                that direct stock into them. */}
            <TabsContent value="locations" className="mt-0 space-y-4">
              <LocationsPanel workspaceId={ws} />
            </TabsContent>
            {/* #421 -- stock was a quantity and not a value, so neither the balance sheet
                nor a gross margin could be derived from it. */}
            <TabsContent value="valuation" className="mt-0 space-y-4">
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
            <TabsContent value="resupply" className="mt-0 space-y-4">
              <HubSubViews
                aria-label="Resupply views"
                views={[
                  { id: 'forecast', label: 'Forecast', icon: TrendingUp, content: <ResupplySection workspaceId={ws} /> },
                  { id: 'contracts', label: 'Contracts, Holds & Processing', icon: FileSignature, content: <VerticalGapsPanel workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="inbound" className="mt-0 space-y-4">
              <HubSubViews
                aria-label="Inbound views"
                views={[
                  { id: 'shipments', label: 'Shipments', icon: Ship, content: <InboundSection workspaceId={ws} /> },
                  { id: 'supplier', label: 'Supplier Movements', icon: ArrowLeftRight, hidden: !can('movement.record'), content: <InboundMovementsPanel workspaceId={ws} /> },
                  { id: 'differences', label: 'Receiving Differences', icon: AlertTriangle, hidden: !(can('movement.record') || can('finance.operate')), content: <ReceivingDifferencesPanel workspaceId={ws} canFile={can('finance.operate')} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="dispatch" className="mt-0 space-y-4">
              <HubSubViews
                aria-label="Dispatch views"
                views={[
                  { id: 'board', label: 'Board', icon: PackageCheck, content: <DispatchBoard workspaceId={ws} readOnly={!can('finance.manage')} /> },
                  { id: 'vans', label: 'Van Runs', icon: Route, hidden: !can('movement.record'), content: <VanRunsCard workspaceId={ws} /> },
                  { id: 'transit', label: 'In Transit', icon: Truck, hidden: !can('movement.record'), content: <MovementsInTransitCard workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
            <TabsContent value="movements" className="mt-0 space-y-4">
              <MovementsSection workspaceId={ws} />
            </TabsContent>
            <TabsContent value="counts" className="mt-0 space-y-4">
              <HubSubViews
                aria-label="Stock count views"
                views={[
                  { id: 'stocktakes', label: 'Stocktakes', icon: ClipboardList, content: <StockCountsSection workspaceId={ws} /> },
                  { id: 'apografi', label: 'Year-End Inventory (Απογραφή)', icon: ScrollText, content: <ApografiPanel workspaceId={ws} /> },
                ]}
              />
            </TabsContent>
          </div>
        </Tabs>
      </div>
    </div>
  );
}
