import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FINANCE_BASE, ORDERS_FILTER_KEY } from '@/modules/finance/routes';
import { Loader2, Plus, ShoppingCart, Coins, CalendarDays, ChevronDown, Package, FileClock } from 'lucide-react';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import {
  customFieldFilterSpecs, matchCustomFieldIds, useCustomFieldFilters, useCustomFieldMatchIds,
} from '@/components/business/custom-fields/customFieldFilters';
import { CustomFieldMatchNotice } from '@/components/business/custom-fields/CustomFieldMatchNotice';
import { FinanceSheet } from '@/modules/finance/components/FinanceSheet';
import { Button } from '@/components/core/ui/button';
import { OrderWorklistPanel } from '@/modules/finance/components/OrderWorklistPanel';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import {
  DELIVERY_STAGE_LABEL, purchaseOrderProgress, type PurchaseProgress,
} from '@/modules/finance/services/purchaseProgress';
import { formatMoney } from '@/modules/finance/services/financeService';
import { statusTone } from '@/modules/finance/utils/statusTone';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { entityTemplatesService } from '@/services/entityTemplatesService';
import { buildOrderPrefill, type OrderPrefill } from '@/services/templates/registry';
import { TablePagination, clampPage, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import { FilterBar, useFilterValues, type FilterGroupDef, type FilterValues } from '@/components/core/filters';
import { formatDate } from '@/utils/datetime';
import {
  ordersService, ORDER_STATUS_LABEL, ORDER_PAYMENT_LABEL, type OrderType, type OrderStatus,
  type OrderPaymentStatus, type OrderListRow, type OrderBalance,
} from '@/modules/finance/services/ordersService';
import { HubEmptyState } from '@/components/core/hub';
import { OrderDetailDialog } from '@/modules/finance/components/orders/OrderDetailDialog';
import { NewOrderModal } from '@/modules/finance/components/orders/NewOrderModal';
import { vatCodeOf, MATCH_META } from '@/modules/finance/components/orders/orderShared';

/**
 * Orders filter every dimension in SQL (`search_orders` RPC), so NO field carries an accessor —
 * they are read out of the values bag and passed as RPC params, and the list keeps the server's
 * exact count. Date and total ranges run in SQL too — `search_orders` gained parameters for them
 * rather than have the browser post-filter a page, which would have made the count and the
 * paging lie. Currency sits next to the total range because a min/max across mixed currencies
 * is meaningless on its own.
 */
const ORDER_FILTER_GROUPS: FilterGroupDef[] = [
  {
    key: 'general', label: 'General', icon: ShoppingCart,
    fields: [
      { key: 'q', type: 'text', label: 'Search', placeholder: 'Party or number' },
      {
        key: 'order_type', type: 'select', label: 'Type',
        options: [{ value: 'sales', label: 'Sales' }, { value: 'purchase', label: 'Purchase' }],
      },
      {
        key: 'status', type: 'select', label: 'Status',
        options: (Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((s) => ({ value: s, label: ORDER_STATUS_LABEL[s] })),
      },
      {
        // Collections segment — narrow the whole workspace to orders that still owe money.
        key: 'payment_status', type: 'select', label: 'Payment',
        description: 'Segment for collection — show only orders still to collect / pay.',
        options: (Object.keys(ORDER_PAYMENT_LABEL) as OrderPaymentStatus[]).map((s) => ({ value: s, label: ORDER_PAYMENT_LABEL[s] })),
      },
    ],
  },
  {
    key: 'amounts', label: 'Amounts', icon: Coins,
    fields: [
      { key: 'total', type: 'range', label: 'Order Total', min: 0, max: 50000 },
      {
        key: 'currency', type: 'select', label: 'Currency',
        description: 'Pair with a total range — amounts are not comparable across currencies.',
        options: [{ value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }, { value: 'GBP', label: 'GBP' }],
      },
    ],
  },
  {
    key: 'dates', label: 'Dates', icon: CalendarDays,
    fields: [{ key: 'created_at', type: 'dateRange', label: 'Created' }],
  },
];

/** Map the values bag onto the RPC's filter parameters — used by both the list and the preview. */
function orderSearchParams(v: FilterValues) {
  const totalRange = (v.total as { min?: number; max?: number } | undefined) ?? {};
  const created = (v.created_at as { from?: string; to?: string } | undefined) ?? {};
  return {
    orderType: (v.order_type as OrderType | undefined) || undefined,
    status: (v.status as OrderStatus | undefined) || undefined,
    paymentStatus: (v.payment_status as OrderPaymentStatus | undefined) || undefined,
    createdFrom: created.from,
    createdTo: created.to,
    totalMin: totalRange.min,
    totalMax: totalRange.max,
    currency: (v.currency as string | undefined) || undefined,
  };
}

/** Orders list + create — mounted as the first Finance → Documents tab. */
export const OrdersPanel: React.FC<{
  workspaceId: string; companyId?: string; contactId?: string; projectId?: string; projectName?: string;
  /** The embedded party's role, when mounted inside a CRM contact/company page. Gates which
      order kinds the New-order menu offers (customer → sell, supplier → buy). Omit on the
      global Finance list / project tab — there's no single party, so both kinds stay. */
  partyRoles?: { customer: boolean; supplier: boolean };
  /** One kind only: a project's Invoicing shows its sales orders and Purchases its purchase orders. */
  orderType?: OrderType;
  onChanged?: () => void;
}> = ({ workspaceId, companyId, contactId, projectId, projectName, partyRoles, orderType: fixedType, onChanged }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<OrderListRow[]>([]);
  const orderCf = useCustomFieldColumns('order', rows);
  // Outstanding € per order for the visible page (total − settled), so the list doubles as a
  // collections worklist. Keyed by order id; filled after each page load.
  /** Full derived settlement per order — outstanding AND the payment_status the ledger implies. */
  const [balanceById, setBalanceById] = useState<Map<string, OrderBalance | null>>(new Map());
  /** True when the settlement RPC failed. Unknown must never render as settled. */
  const [balancesFailed, setBalancesFailed] = useState(false);
  // Total MATCHING rows as counted by the server — the list itself only ever holds one page.
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  // Inside a CRM party (company/contact) the list is already scoped — hide the filter cluster.
  const embedded = !!(companyId || contactId || fixedType);
  const onRecord = !!(companyId || contactId || projectId);
  // Filters live in the URL on the standalone Finance list, so a filtered view is shareable AND
  // so another surface can link straight into one. The dashboard's Orders block addresses
  // `Confirmed` / `Draft` this way; without the URL half it would open the tab showing everything
  // and look exactly like it had worked. Never mirrored when embedded in a party/project tab —
  // the filter cluster is hidden there, so a param nothing can clear would be a trap.
  const { values: filterValues, setValues: setFilterValues } =
    useFilterValues({ urlKey: embedded ? undefined : ORDERS_FILTER_KEY });
  // `filterValues.q` is what the user is typing; `searchQ` is the debounced value the query
  // actually runs on, so a fast typist doesn't fire a round trip per keystroke.
  const search = (filterValues.q as string | undefined) ?? '';
  const orderCfGroup = useCustomFieldFilters('order', [], 'server').group;
  const orderGroups = useMemo(() => [...ORDER_FILTER_GROUPS, ...(orderCfGroup ? [orderCfGroup] : [])], [orderCfGroup]);
  const cfSpecs = useMemo(() => customFieldFilterSpecs(orderCfGroup, filterValues), [orderCfGroup, filterValues]);
  const cfMatch = useCustomFieldMatchIds(workspaceId, 'order', cfSpecs);
  const [searchQ, setSearchQ] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  // What the New-order dropdown chose: sales/purchase + whether it's a draft (pre-order).
  const [createPreset, setCreatePreset] = useState<{ orderType: OrderType; draft: boolean }>({ orderType: 'sales', draft: false });
  const [openId, setOpenId] = useState<string | null>(null);
  // Finance categories — for classifying an order (income for sales, expense for purchase). Loaded
  // once here and passed to the create + detail dialogs so an order carries a category like invoices do.
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const financeBase = FINANCE_BASE;

  useEffect(() => {
    if (!workspaceId) return;
    void financeCategoriesService.list(workspaceId).then(setCategories).catch(() => setCategories([]));
  }, [workspaceId]);

  const openCreate = (orderType: OrderType, draft: boolean) => { setCreatePreset({ orderType, draft }); setCreateOpen(true); };

  /**
   * Order template prefill (#322). Same reasoning as `reorderPrefill` right below: the template
   * fills the ordinary New-order form rather than inserting a row, so numbering, stock reservation,
   * three-way match and the order-created notification all still fire, and today's party and
   * prices are a decision rather than a copy.
   */
  const [templatePrefill, setTemplatePrefill] = useState<OrderPrefill | null>(null);

  // App Launcher deep-link: /finance?tab=doc_orders&new=order opens the New (sales) order flow;
  // `&template=<id>` seeds it from a saved order template.
  // Only in the standalone finance list — never when embedded in a project/party tab.
  useEffect(() => {
    if (embedded) return;
    if (searchParams.get('new') !== 'order') return;
    const templateId = searchParams.get('template');
    const p = new URLSearchParams(searchParams);
    p.delete('new');
    p.delete('template');
    setSearchParams(p, { replace: true });

    if (!templateId) {
      setTemplatePrefill(null);
      setCreatePreset({ orderType: 'sales', draft: false });
      setCreateOpen(true);
      return;
    }
    void (async () => {
      let pre: OrderPrefill | null = null;
      try {
        const tpl = await entityTemplatesService.get(templateId);
        pre = tpl ? await buildOrderPrefill(tpl.payload as never) : null;
      } catch {
        // A template that will not load must not block raising an order by hand.
        pre = null;
      }
      setTemplatePrefill(pre);
      setCreatePreset({ orderType: pre?.orderType ?? 'sales', draft: false });
      setCreateOpen(true);
    })();
  }, [embedded, searchParams, setSearchParams]);

  // Deep-link `?tab=doc_orders&order=<id>`: orders have their own page, so forward there instead
  // of opening a modal over the list. Notification action_urls stored in the DB carry this shape,
  // so the redirect has to stay for them to keep working.
  useEffect(() => {
    if (embedded) return;
    const target = searchParams.get('order');
    if (!target) return;
    navigate(`${financeBase}/orders/${target}`, { replace: true });
  }, [embedded, searchParams, navigate, financeBase]);

  // Role-aware New-order menu. No role context (global Finance list / project tab) or an
  // unclassified party → offer both kinds, unchanged. A customer-only party can't be a
  // supplier we buy from, so Purchase is hidden — and vice versa.
  const roleUnset = !partyRoles || (!partyRoles.customer && !partyRoles.supplier);
  const showSales = fixedType ? fixedType === 'sales' : roleUnset || !!partyRoles?.customer;
  const showPurchase = fixedType ? fixedType === 'purchase' : roleUnset || !!partyRoles?.supplier;
  const [progress, setProgress] = useState<Map<string, PurchaseProgress> | null>(null);

  // Everything — filters, free text, paging AND the party-name join — runs in SQL, so the browser
  // only ever holds one page and the filters always cover the WHOLE workspace, not a capped slice.
  const load = async () => {
    if (!workspaceId || cfMatch.pending) return;
    try {
      setLoading(true);
      const res = await ordersService.search({
        workspaceId, companyId, contactId, projectId,
        ...orderSearchParams(filterValues),
        ids: cfMatch.ids ? [...cfMatch.ids] : undefined,
        ...(fixedType ? { orderType: fixedType } : {}),
        search: searchQ || undefined,
        limit: TABLE_PAGE_SIZE,
        offset: (page - 1) * TABLE_PAGE_SIZE,
      });
      // A delete / refresh can shrink the set past the current page. Land on the new last page
      // instead of stranding the user on an empty one; the page change re-runs this load.
      const clamped = clampPage(page, res.count);
      if (clamped !== page) { setPage(clamped); return; }
      setRows(res.rows);
      setTotal(res.count);
      if (fixedType === 'purchase') {
        purchaseOrderProgress(res.rows.map((r) => r.id)).then(setProgress).catch(() => setProgress(null));
      }
      // Outstanding for just this page — one batched query. The figure is derived in SQL by
      // `get_order_settlements` (the same definition behind the payment badge), so this row can
      // never show "Paid" next to a non-zero balance again.
      try {
        const balances = await ordersService.orderBalances(res.rows.map((r) => r.id));
        // Keep the WHOLE balance. `payment_status` is derived by the same SQL that derives
        // `outstanding`, and it was being fetched and thrown away while the Payment column
        // rendered the CACHED orders.payment_status beside it — the exact 'Paid next to a
        // non-zero Outstanding' condition finance.order_payment_status_drift exists to detect.
        setBalanceById(new Map(res.rows.map((r) => [r.id, balances.get(r.id) ?? null] as const)));
        setBalancesFailed(false);
      } catch (balErr) {
        // NEVER map unknown to zero. The cell below treated a missing entry the same as a
        // settled one, so a single failed RPC — an RLS change, a timeout, a bad id batch —
        // rendered EVERY order green 'Settled' with no error at all, and the collections
        // worklist reported the whole ledger as collected.
        setBalanceById(new Map());
        setBalancesFailed(true);
        console.error('[OrdersPanel] orderBalances failed — outstanding is unknown, not zero:', balErr);
      }
    } catch (err: any) {
      toast({ title: 'Failed to load orders', description: err?.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };
  // One key for every server-side filter parameter, so adding a dimension to the group def can't
  // leave the query stale the way an ad-hoc dependency list would.
  const filterKey = JSON.stringify([orderSearchParams(filterValues), cfSpecs]);
  const cfIdsKey = cfMatch.ids ? [...cfMatch.ids].join(',') : 'none';
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [workspaceId, companyId, contactId, projectId, fixedType, filterKey, searchQ, page, cfIdsKey, cfMatch.pending]);
  // A narrowed set is a different list — restart at the first page.
  useEffect(() => { setPage(1); }, [filterKey]);

  // Debounce the search box. Page 1 is set in the SAME tick as the new term so the query never
  // fires once for the stale page and again for page 1.
  useEffect(() => {
    const t = setTimeout(() => { setSearchQ(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // A different party/project scope is a different result set — start it at the first page, and
  // drop any open order with it (this panel is embedded in the CRM party pages, so following the
  // detail modal's party link swaps the scope underneath an otherwise still-open modal).
  useEffect(() => { setPage(1); setOpenId(null); }, [companyId, contactId, projectId]);

  // The modal's live count comes from the server too (one row, exact total) — a client-side count
  // would only ever see the current page.
  const previewCount = async (v: FilterValues) => {
    const specs = customFieldFilterSpecs(orderCfGroup, v);
    const ids = specs.length && workspaceId ? (await matchCustomFieldIds(workspaceId, 'order', specs)).ids : undefined;
    const res = await ordersService.search({
      workspaceId, companyId, contactId, projectId,
      ...orderSearchParams(v),
      ids,
      search: (v.q as string | undefined)?.trim() || undefined,
      limit: 1, offset: 0,
    });
    return res.count;
  };

  return (
    <div className="space-y-8">
      <FinanceSheet
        title={fixedType === 'purchase' ? 'Purchase Orders' : fixedType === 'sales' ? 'Sales Orders' : onRecord ? 'Orders' : 'All Orders'}
        filters={!embedded && (
          <>
              <FilterBar
                groups={orderGroups}
                values={filterValues}
                onChange={(next) => { setFilterValues(next); setPage(1); }}
                previewCount={previewCount}
                searchPlaceholder="Party or number"
                title="Filter orders"
              >{orderCf.picker}</FilterBar>
            <CustomFieldMatchNotice match={cfMatch} noun="orders" />
          </>
        )}
        actions={(
          <>
            {/* Workspace-wide, so hidden on a company, contact or project record. */}
            {!onRecord && <OrderWorklistPanel workspaceId={workspaceId} />}
            {/* One entry point, one dropdown — the order kind is an explicit choice in the menu
                (a "pre-order" is just a sales order saved as a draft). */}
            {fixedType === 'purchase' ? (
              <Button size="sm" variant="outline" onClick={() => openCreate('purchase', true)}><Plus className="h-4 w-4 mr-1" /> New Purchase Order</Button>
            ) : <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm"><Plus className="h-4 w-4 mr-1" /> New Order <ChevronDown className="h-4 w-4 ml-1" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {showSales && (
                  <DropdownMenuItem onClick={() => openCreate('sales', false)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-2" /> Sales Order
                  </DropdownMenuItem>
                )}
                {showPurchase && (
                  <DropdownMenuItem onClick={() => openCreate('purchase', false)}>
                    <Package className="h-3.5 w-3.5 mr-2" /> Purchase Order
                  </DropdownMenuItem>
                )}
                {/* Pre-order is a sales draft — only offered where selling is offered. */}
                {showSales && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => openCreate('sales', true)}>
                      <FileClock className="h-3.5 w-3.5 mr-2" /> Pre-Order <span className="ml-1 text-xs text-muted-foreground">(Draft)</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>}
          </>
        )}
      >
          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : rows.length === 0 ? (
            searchQ ? (
              <HubEmptyState
                variant="filtered"
                icon={ShoppingCart}
                title={`No orders match “${searchQ}”`}
                description="Clear the search to see every order on this workspace."
                action={<Button size="sm" variant="outline" onClick={() => { setFilterValues((v) => ({ ...v, q: '' })); setSearchQ(''); }}>Clear Search</Button>}
              />
            ) : (
              <HubEmptyState
                icon={ShoppingCart}
                title={fixedType === 'purchase' ? 'No purchase orders yet' : fixedType === 'sales' ? 'No sales orders yet' : 'No orders yet'}
                description={fixedType === 'purchase'
                  ? 'Raise one here, or tick made-to-order items above and press Raise PO. Awarding a tender creates one too.'
                  : 'An accepted quote turns into an order automatically. You can also raise one directly — a sales order for what a customer owes you, a purchase order for what you owe a supplier.'}
                action={
                  <>
                    {showSales && <Button size="sm" onClick={() => openCreate('sales', false)}><Plus /> New Sales Order</Button>}
                    {showPurchase && <Button size="sm" variant="outline" onClick={() => openCreate('purchase', fixedType === 'purchase')}><Plus /> New Purchase Order</Button>}
                  </>
                }
              />
            )
          ) : (
            <>
            <div className="table-scroll">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-hairline">
                  <th className="px-4 py-3 text-left">Order</th>
                  <th className="px-4 py-3 text-left">Party</th>
                  {!fixedType && <th className="px-4 py-3 text-left">Type</th>}
                  <th className="px-4 py-3 text-left">{fixedType === 'purchase' ? 'Delivery' : 'Status'}</th>
                  {fixedType === 'purchase' && <th className="px-4 py-3 text-left">Billed</th>}
                  <th className="px-4 py-3 text-left">Payment</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right" title="Still to collect (sales) or pay (purchase) — total minus settled">Outstanding</th>
                  <th className="px-4 py-3 text-right">Created</th>
                  {orderCf.columns.map((d) => <th key={d.id} className={`px-4 py-2 ${orderCf.isNumeric(d) ? 'text-right' : 'text-left'}`}>{d.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-b border-hairline hover:bg-muted/30 cursor-pointer"
                    // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                    // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                    // row is invalid ARIA and yields a focus stop with no name.
                    onClick={() => setOpenId(r.id)}
                  >
                    <td className="px-4 py-3 font-mono text-xs">
                      <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }} className="text-left hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.order_number ?? r.id.slice(0, 8)}</button>
                    </td>
                    <td className="px-4 py-3">{r.party_name ?? '—'}</td>
                    {!fixedType && <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs capitalize text-muted-foreground">{r.order_type}</span>
                        {r.order_type === 'purchase' && r.three_way_match_status && (r.three_way_match_status === 'variance' || r.three_way_match_status === 'awaiting_bill') && (
                          <span className={`inline-flex items-center rounded-full border px-1.5 py-0 text-xs font-medium ${MATCH_META[r.three_way_match_status].cls}`} title="3-way match status">
                            {MATCH_META[r.three_way_match_status].label}
                          </span>
                        )}
                      </div>
                    </td>}
                    <td className="px-4 py-3">
                      <span className={`text-xs ${statusTone(r.status)}`}>
                        {fixedType === 'purchase' && progress?.get(r.id)
                          ? DELIVERY_STAGE_LABEL[progress.get(r.id)!.delivery_stage]
                          : ORDER_STATUS_LABEL[r.status]}
                      </span>
                    </td>
                    {fixedType === 'purchase' && (
                      <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {(() => {
                          const p = progress?.get(r.id);
                          if (!p) return '—';
                          if (p.billing_stage === 'not_billed') return 'Not billed';
                          if (p.billing_stage === 'billed') return 'Billed';
                          return `${formatMoney(p.billed_net, r.currency)} of ${formatMoney(p.order_net, r.currency)}`;
                        })()}
                      </td>
                    )}
                    {/* The DERIVED payment status, not the cached orders.payment_status column —
                        the derived one was already in hand and discarded. */}
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {balancesFailed
                        ? <span title="Settlement could not be loaded">—</span>
                        : ORDER_PAYMENT_LABEL[(balanceById.get(r.id)?.payment_status ?? r.payment_status) as keyof typeof ORDER_PAYMENT_LABEL]}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(Number(r.total), r.currency)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {(() => {
                        // Unknown is not settled (F2), a cancelled order is not debt (F24), and a
                        // NEGATIVE outstanding is an over-payment that get_order_settlements
                        // deliberately returns and both screens used to hide (F21).
                        if (balancesFailed) {
                          return <span className="text-xs text-muted-foreground" title="Could not load settlement — this is NOT a statement that the order is settled">—</span>;
                        }
                        const bal = balanceById.get(r.id);
                        const o = bal?.outstanding;
                        if (o == null) {
                          return <span className="text-xs text-muted-foreground" title="No settlement figure for this order">—</span>;
                        }
                        if (r.status === 'cancelled') {
                          return <span className="text-xs text-muted-foreground" title="Cancelled — not collectable">—</span>;
                        }
                        if (o < -0.005) {
                          return <span className="text-xs font-medium text-muted-foreground" title="More has been settled than this order is worth">Overpaid {formatMoney(Math.abs(o), r.currency)}</span>;
                        }
                        if (o <= 0.005) return <span className="text-xs text-foreground">Settled</span>;
                        return <span className={r.order_type === 'sales' ? 'text-primary font-medium' : 'text-[hsl(var(--text-failed))] font-medium'}>{formatMoney(o, r.currency)}</span>;
                      })()}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted-foreground">{formatDate(r.created_at)}</td>
                    {orderCf.columns.map((d) => <td key={d.id} className={`px-4 py-2 ${orderCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}`}>{orderCf.cell(r, d)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <TablePagination page={page} total={total} onPageChange={setPage} label="orders" />
            </>
          )}
      </FinanceSheet>

      <NewOrderModal
        workspaceId={workspaceId}
        lockedCompanyId={companyId}
        lockedContactId={contactId}
        initialProject={projectId ? { id: projectId, name: projectName ?? 'This project' } : undefined}
        preset={createPreset}
        // `vat_percent` → the form's `vat_code` happens here, where VAT_CATEGORIES lives; the
        // template adapter deliberately does not carry a second copy of that vocabulary.
        prefill={templatePrefill ? {
          currency: templatePrefill.currency,
          notes: templatePrefill.notes,
          customFields: templatePrefill.customFields,
          lines: templatePrefill.lines.map(({ vat_percent, ...rest }) => ({ ...rest, vat_code: vatCodeOf(vat_percent) })),
        } : undefined}
        categories={categories}
        open={createOpen}
        onOpenChange={(v) => { setCreateOpen(v); if (!v) setTemplatePrefill(null); }}
        onCreated={() => { setCreateOpen(false); setTemplatePrefill(null); void load(); onChanged?.(); }}
      />
      <OrderDetailDialog orderId={openId} categories={categories} open={openId !== null} onClose={() => setOpenId(null)} onChanged={() => { void load(); onChanged?.(); }} onOpenOrder={(id) => setOpenId(id)} />
    </div>
  );
};
