import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, PackageCheck, Truck, RefreshCw, Inbox, FileText, Megaphone, Store, FilterX } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { FinanceSheet } from '@/modules/finance/components/FinanceSheet';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { supplierClaimsService, type SupplierInboundOrder } from '@/services/supplierClaimsService';
import { FilterBar, optionsFromRows, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { BrandAmbassadorsPanel } from '@/components/features/profile/BrandAmbassadorsPanel';
import { HubEmptyState, HubPhoneOpening, HubTabNav } from '@/components/core/hub';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useUrlTab } from '@/hooks/useUrlTab';

const PORTAL_VIEWS = ['orders', 'ambassadors'] as const;
const ORDERS_PER_PAGE = 10;

/**
 * Supplier portal. A claimed supplier sees the purchase
 * orders sent to their identity across ALL buyer workspaces and can acknowledge /
 * mark shipped. Backed by the operator-claim flow; the RPCs enforce the claim.
 *
 * Renders in two places: standalone at /supplier-portal, and embedded as a Finance tab.
 * `embedded` drops the page chrome (own padding, width clamp, and H1) so it sits in the
 * finance tab body like every sibling tab instead of looking like a second page.
 */
export default function SupplierPortalPage({ embedded = false }: { embedded?: boolean }) {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [orders, setOrders] = useState<SupplierInboundOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [notClaimed, setNotClaimed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [view, setView] = useUrlTab(PORTAL_VIEWS, 'orders', 'view');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true); setNotClaimed(false); setFailed(false);
    try {
      setOrders(await supplierClaimsService.getInboundOrders(activeWorkspaceId));
    } catch (e: any) {
      if (String(e?.message || '').includes('has not claimed')) setNotClaimed(true);
      else { setFailed(true); toast({ title: 'Failed to load orders', description: e?.message, variant: 'destructive' }); }
    } finally { setLoading(false); }
  }, [activeWorkspaceId, toast]);

  useEffect(() => { load(); }, [load]);

  // Incoming POs span every buyer, so give the list a search + status filter.
  const filterGroups = useMemo<FilterGroupDef[]>(() => [{
    key: 'general', label: 'General', icon: Inbox,
    fields: [
      { key: 'q', type: 'text', label: 'Search', placeholder: 'PO number / buyer…', accessor: (o: SupplierInboundOrder) => [o.order_number, o.buyer_name] },
      { key: 'status', type: 'multi', label: 'Status', options: optionsFromRows(orders, (o) => o.supplier_status), accessor: (o: SupplierInboundOrder) => o.supplier_status },
    ],
  }], [orders]);
  const { values: filterValues, setValues: setFilterValues, filtered: ordersView, previewCount } =
    useFilters<SupplierInboundOrder>(orders, filterGroups);
  useEffect(() => { setPage((p) => clampPage(p, ordersView.length, ORDERS_PER_PAGE)); }, [ordersView.length]);

  const act = async (orderId: string, status: 'acknowledged' | 'shipped') => {
    if (!activeWorkspaceId) return;
    setBusyId(orderId);
    try {
      await supplierClaimsService.updateInboundOrder(activeWorkspaceId, orderId, { status });
      toast({ title: status === 'shipped' ? 'Marked shipped' : 'Acknowledged' });
      await load();
    } catch (e: any) {
      toast({ title: 'Failed', description: e?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  };

  const refresh = (
    <Button size="sm" variant="outline" onClick={load} disabled={loading}>
      <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />Refresh
    </Button>
  );

  const body = (
    <div className="space-y-4">
      {!embedded && (
        <div>
          <HubPhoneOpening icon={Inbox} title="Incoming Orders" meta={['Purchase orders sent to you across every buyer.']} />
          <h1 className="hidden sm:block text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">Incoming Orders</h1>
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">Purchase orders sent to you across every buyer.</p>
        </div>
      )}

      {!notClaimed && (
        <HubTabNav page
          aria-label="Supplier portal sections"
          activeId={view}
          onSelect={setView}
          items={[
            { id: 'orders', label: 'Incoming Orders', icon: Inbox, count: orders.length },
            { id: 'ambassadors', label: 'Ambassadors', icon: Megaphone },
          ]}
        />
      )}
      {view === 'ambassadors' && !notClaimed ? (
        <BrandAmbassadorsPanel mode="supplier" workspaceId={activeWorkspaceId} />
      ) : (
      <FinanceSheet
        filters={orders.length > 0 && (
          <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount} title="Filter incoming orders" />
        )}
        actions={refresh}
      >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : notClaimed ? (
        <HubEmptyState
          icon={Store}
          title="No supplier identity yet"
          description="This workspace hasn't claimed a supplier identity yet. Once an operator approves your claim, purchase orders sent to you will appear here."
        />
      ) : failed ? (
        <HubEmptyState
          variant="error"
          title="Could not load incoming orders"
          description="This is a loading problem. It does not mean there are none."
          action={<Button size="sm" variant="outline" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Try Again</Button>}
        />
      ) : orders.length === 0 ? (
        <HubEmptyState icon={Inbox} title="No incoming orders yet" description="Purchase orders buyers send to you appear here on their own." />
      ) : ordersView.length === 0 ? (
        <HubEmptyState
          variant="filtered"
          title="No orders match the filter"
          action={<Button size="sm" variant="outline" onClick={() => setFilterValues({})}><FilterX />Clear Filters</Button>}
        />
      ) : (<>{paginate(ordersView, page, ORDERS_PER_PAGE).map((o) => (
        <article key={o.order_id} className="border-b border-hairline py-5 first:pt-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-medium">
              PO {o.order_number} <span className="font-normal text-muted-foreground">· {o.buyer_name}</span>
            </h3>
            <span className="flex shrink-0 items-center gap-2">
              {o.supplier_status && <Badge variant={o.supplier_status === 'shipped' ? 'success' : 'neutral'} className="capitalize">{o.supplier_status}</Badge>}
              <span className="text-base font-semibold tabular-nums">{formatMoney(o.total, o.currency)}</span>
            </span>
          </div>
            <div className="space-y-1">
              {o.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-3 text-sm">
                  <span>{l.description} × {l.quantity}</span>
                  <span className="text-muted-foreground tabular-nums">{formatMoney(l.line_total, o.currency)}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-3">
              <Button size="sm" variant="outline" className="h-8" disabled={busyId === o.order_id || o.supplier_status === 'acknowledged' || o.supplier_status === 'shipped'} onClick={() => act(o.order_id, 'acknowledged')}>
                <PackageCheck className="h-3.5 w-3.5" /> Acknowledge
              </Button>
              <Button size="sm" className="h-8" disabled={busyId === o.order_id || o.supplier_status === 'shipped'} onClick={() => act(o.order_id, 'shipped')}>
                {busyId === o.order_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <><Truck className="h-3.5 w-3.5" /> Mark Shipped</>}
              </Button>
              {/* In-app handoff: the buyer's PO already materialized a draft sales order in THIS
                  workspace — fulfil it with the normal order machinery, don't retype it. */}
              {o.linked_order_id && (
                <Button size="sm" variant="ghost" className="h-8" asChild>
                  <Link to={`/finance/orders/${o.linked_order_id}`}>
                    <FileText className="h-3.5 w-3.5" /> Open Draft Order
                  </Link>
                </Button>
              )}
              {o.supplier_eta && <span className="text-xs text-muted-foreground ml-auto">ETA {formatDate(o.supplier_eta)}</span>}
            </div>
        </article>
      ))}
      <TablePagination page={page} total={ordersView.length} pageSize={ORDERS_PER_PAGE} onPageChange={setPage} label="orders" />
      </>)}
      </FinanceSheet>
      )}
    </div>
  );

  return embedded ? body : <div className="p-6 max-w-4xl mx-auto">{body}</div>;
}
