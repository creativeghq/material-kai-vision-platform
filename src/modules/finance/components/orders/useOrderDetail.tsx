import { countOf } from '@/utils/countOf';
import { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { mydataExemptionLabel } from '@/lib/mydataExemptionCategories';
import type { SupplyKind } from '@/modules/finance/utils/vatExemptionRules';
import { Banknote, FileText, Receipt, CheckCircle2 } from 'lucide-react';
import { lineIdentityService } from '@/services/lineIdentityService';
import { sendDocumentToStore } from '@/services/commerce/storeConnectionsService';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { isApprovalRefusal, raiseProjectApproval } from '@/modules/projects/services/projectApprovals';
import { supabase } from '@/integrations/supabase/client';
import {
  formatMoney, financeService, type OrderProfitPosition, type ProfitAllocation,
} from '@/modules/finance/services/financeService';
import {
  salesDocumentKindFor, salesDocumentKindLabel, salesDocumentKindReason, type BuyerIdentity,
  type SalesDocumentKind,
} from '@/modules/finance/utils/salesDocumentKind';
import { auditOrderCosts } from '@/modules/finance/utils/orderCostAudit';
import { splitByVatRate, splitGrossLikeTotals } from '@/modules/finance/utils/vatSplit';
import type { FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { useEntitlements } from '@/hooks/useEntitlements';
import { activeCover, customerAssetsService, type OrderAssetRow } from '@/services/customerAssetsService';
import { edgeErrorMessage } from '@/utils/edgeError';
import { flowEventService } from '@/services/flows/flowEventService';
import { useConnectEmailGate } from '@/modules/email/hooks/useConnectEmailGate';
import { formatDate } from '@/utils/datetime';
import {
  ordersService, ORDER_STATUS_LABEL, propertyLabel, type OrderStatus, type OrderItem, type Order,
  type DeliveredValue, type LinePurchase, type ThreeWayMatch, type OrderLinkTarget,
} from '@/modules/finance/services/ordersService';
import { invoiceGenerationErrorMessage } from '@/modules/finance/utils/invoiceGateMessage';
import { deliveryNotesService } from '@/modules/finance/services/deliveryNotesService';
import { getErrorMessage } from '@/utils/errorText';
import {
  pctOf, vatCodeOf, DEFAULT_UNIT, type Line, blankLine, MenuGroup, type OrderFilingKind,
} from '@/modules/finance/components/orders/orderShared';

/**
 * Who the order is WITH, as a CRM record: the customer on a sale, the supplier on a purchase.
 * One derivation — the header link, the name fetch and any future consumer read the same ref,
 * so the party shown can never disagree with the party linked to.
 */
export const orderPartyRef = (o: Pick<Order, 'order_type' | 'customer_company_id' | 'customer_contact_id' | 'supplier_company_id' | 'supplier_contact_id'>):
  { kind: 'company' | 'contact'; id: string; role: 'customer' | 'supplier' } | null => {
  const isSales = o.order_type === 'sales';
  // Prefer the side the order type implies, but fall back to the other — an order created from
  // the wrong entry point still has exactly one party, and linking to it beats showing nothing.
  const companyId = (isSales ? o.customer_company_id : o.supplier_company_id) ?? o.customer_company_id ?? o.supplier_company_id;
  const contactId = (isSales ? o.customer_contact_id : o.supplier_contact_id) ?? o.customer_contact_id ?? o.supplier_contact_id;
  const role: 'customer' | 'supplier' = isSales ? 'customer' : 'supplier';
  if (companyId) return { kind: 'company', id: companyId, role };
  if (contactId) return { kind: 'contact', id: contactId, role };
  return null;
};

export type OrderDetailProps = {
  orderId: string | null;
  categories: FinanceCategory[];
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  onOpenOrder?: (id: string) => void;
};

export function useOrderDetail({ orderId, categories, open, onClose, onChanged, onOpenOrder }: OrderDetailProps) {
  const uid = useId();
  const { toast } = useToast();
  const { isModuleAvailable } = useEntitlements();
  const realEstate = isModuleAvailable('real-estate');
  const navigate = useNavigate();
  const financeBase = FINANCE_BASE;
  const { handleEmailSendError, connectEmailGate } = useConnectEmailGate();
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  // The buyer's VAT identity — an order row carries only the company/contact id, which is not
  // enough to tell a sole trader from a consumer. Feeds the shared sales-document rule.
  const [buyerIdentity, setBuyerIdentity] = useState<BuyerIdentity | null>(null);
  const [fin, setFin] = useState<Awaited<ReturnType<typeof ordersService.getOrderFinance>> | null>(null);
  const [saving, setSaving] = useState(false);
  // Bank accounts — used to label a payment row with the account name it moved through.
  const [bankAccounts, setBankAccounts] = useState<Awaited<ReturnType<typeof financeService.listBankAccounts>>>([]);
  // Order money splits cleanly by direction: money IN (from the customer) → RecordPaymentDialog;
  // money OUT (paying a supplier / any cost) → NewExpenseDialog (a supplier bill → Payables & P&L),
  // attached to the order + defaulted to the "Order" category. `expensePrefill` seeds it from a line/supplier.
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [sendingBack, setSendingBack] = useState<string | null>(null);
  const [expensePrefill, setExpensePrefill] = useState<{ amount?: number; vatAmount?: number; description?: string; categoryId?: string; supplier?: { companyId?: string | null; contactId?: string | null; name?: string | null } } | null>(null);
  // Attaching an expense that ALREADY exists (booked before the order, or arriving separately —
  // transport, customs, an installer). `setSupplierBillOrder` on an existing bill, not a new one.
  const [linkExpenseOpen, setLinkExpenseOpen] = useState(false);
  const [proformaOpen, setProformaOpen] = useState(false);
  const proformaLines = useMemo(() => items.map((it) => ({
    id: it.id, description: it.description, quantity: Number(it.quantity ?? 0),
    supplier_company_id: it.supplier_company_id ?? null,
  })), [items]);
  // Which expense to open the settlement ledger for — from the Expenses tab row OR from a payment
  // row that settles it. Both tabs hold half of the same fact ("this cost, that cash"), and until
  // this existed neither half could reach the other: the Expenses list named a bill you could not
  // open, and the Payments list showed cash that never said what it paid for.
  const [paymentsExpenseId, setPaymentsExpenseId] = useState<string | null>(null);
  // Money-in modal (received / customer refund). `{ amount }` seeds it; null = closed.
  // `expenseId` targets ONE attached expense rather than the order: paying a supplier bill used
  // to mean opening its ledger first, while Payables and Planning pay in one click.
  const [payInOpen, setPayInOpen] = useState<{ amount?: number; expenseId?: string; purchase?: { id: string; order_number: string | null; currency: string; supplier_company_id: string | null } } | null>(null);
  const [editing, setEditing] = useState(false);
  const [addingLines, setAddingLines] = useState(false);
  const [editItems, setEditItems] = useState<Line[]>([]);
  /** Which edit-row has the KB price drawer open (#347 phase 5.3). */
  const [priceLookupLine, setPriceLookupLine] = useState<number | null>(null);
  // Catalog list prices for the order's products → summarised as a discount total below.
  const [listPrices, setListPrices] = useState<Map<string, number>>(new Map());
  // Per-LINE supplier (who supplies this line / who we owe) → settable inline on any line.
  const [supplierNames, setSupplierNames] = useState<Map<string, string>>(new Map());
  const [supplierPick, setSupplierPick] = useState<{ itemId: string; productId: string | null; label: string; currentId: string | null } | null>(null);
  // Per-LINE warehouse identity (which catalog product / is it stock at all) — see LineStockDialog.
  const [stockPick, setStockPick] = useState<OrderItem | null>(null);
  const [lineEdit, setLineEdit] = useState<OrderItem | null>(null);
  /** Sold line → what was bought for it, as printed on the supplier's document. */
  const [linePurchases, setLinePurchases] = useState<Map<string, LinePurchase>>(new Map());
  const [deliveredEdit, setDeliveredEdit] = useState<OrderItem | null>(null);
  /** What the delivered part of each line is worth and how much of it is paid. Null = could not be read. */
  const [deliveredValue, setDeliveredValue] = useState<Map<string, DeliveredValue> | null>(null);
  // Per-LINE myDATA exemption cause. Only meaningful on a 0%-VAT sales line — see VatExemptionDialog.
  const [vatExemptPick, setVatExemptPick] = useState<OrderItem | null>(null);
  /** The customer's STANDING exemption cause, if they carry one. A line with none inherits it, so
   *  the gate must not nag about a line that is already justified by the party. Same fallback
   *  `generate_invoice_from_order` applies — read here only so the UI can say which is in force. */
  const [buyerVat, setBuyerVat] = useState<{
    exemption: number | null; country: string | null; vatNumber: string | null; validated: boolean | null;
  }>({ exemption: null, country: null, vatNumber: null, validated: null });
  const partyVatExemption = buyerVat.exemption;
  /** Our own country — the suggester applies Greek articles and must not do so for another issuer. */
  const [sellerCountry, setSellerCountry] = useState<string | null>(null);
  /** order_item_id → what the catalog says it is. Absent = no linked product, so unknowable here. */
  const [lineItemTypes, setLineItemTypes] = useState<Map<string, SupplyKind>>(new Map());
  // Per-LINE warranty: which lines of this order already have a registered unit in the customer's
  // installed base, keyed by order_item_id. The link has always been stored (`source_order_item_id`)
  // and never read, so a sold-and-covered line looked identical to one nobody had registered.
  const [lineAssets, setLineAssets] = useState<Map<string, OrderAssetRow>>(new Map());
  /** True when the read FAILED. Distinct from "nothing is registered" — see the note in `load`. */
  const [lineAssetsFailed, setLineAssetsFailed] = useState(false);
  const [certificateAsset, setCertificateAsset] = useState<string | null>(null);
  const [warrantyPick, setWarrantyPick] = useState<OrderItem | null>(null);
  // Catalog names for linked lines, so a linked line can SAY what it points at rather than just
  // being silently unlinkable.
  const [productNames, setProductNames] = useState<Map<string, string>>(new Map());
  // What we owe each supplier on this order (line cost grouped by supplier − money already paid out).
  const [supExposure, setSupExposure] = useState<Awaited<ReturnType<typeof ordersService.getOrderSupplierExposure>>>([]);
  const [supExposureFailed, setSupExposureFailed] = useState(false);
  // Audit trail of payment edits/deletes on this order (finance-manager-readable only).
  const [payAudit, setPayAudit] = useState<Awaited<ReturnType<typeof ordersService.listOrderPaymentAudit>>>([]);
  /** True when the audit read FAILED. Distinct from "there is no history" — see #297 finding 23. */
  const [payAuditFailed, setPayAuditFailed] = useState(false);
  const [showPayAudit, setShowPayAudit] = useState(false);
  // Purchase-order 3-way match (PO × goods received × supplier bill).
  const [match, setMatch] = useState<ThreeWayMatch | null>(null);
  // In-app handoff: whether this PO's supplier has a claimed platform identity to send to.
  const [handoff, setHandoff] = useState<{ available: boolean; supplierWorkspaceName?: string } | null>(null);
  /** What this order made and how much of it has been taken — from the ONE derivation, never
   *  recomputed here (the panel's own margin row is a display of the same lines, not a second
   *  answer to "how much may be taken"). */
  const [profitPos, setProfitPos] = useState<OrderProfitPosition | null>(null);
  const [profitAllocs, setProfitAllocs] = useState<ProfitAllocation[]>([]);
  const [allocateOpen, setAllocateOpen] = useState(false);
  // The order's own party (customer / supplier) name — the order row carries only the id, and the
  // header has to say WHO this order is with before it can offer to open their CRM record.
  const [partyName, setPartyName] = useState<string | null>(null);

  const load = async (id: string) => {
    try {
      setLoading(true); setLoadFailed(false);
      const res = await ordersService.get(id);
      const productIds = res.items.map((it) => it.product_id).filter(Boolean) as string[];
      const supplierIds = res.items.map((it) => it.supplier_company_id).filter(Boolean) as string[];
      const partyRef = orderPartyRef(res.order);
      // Everything the panel needs, in ONE wave. `getThreeWayMatch` used to be awaited after this
      // block, so opening an order cost two sequential round-trips where one would do — the
      // straggler depended on nothing in here.
      const [finance, lp, names, exposure, accounts, audit, buyer, party, prodNames, threeWay, handoffInfo, assetRows] = await Promise.all([
        ordersService.getOrderFinance(id),
        ordersService.getListPrices(productIds).catch(() => new Map<string, number>()),
        ordersService.getCompanyNames(supplierIds).catch(() => new Map<string, string>()),
        ordersService.getOrderSupplierExposure(id).then(
          (rows) => ({ ok: true as const, rows }),
          () => ({ ok: false as const, rows: [] as Awaited<ReturnType<typeof ordersService.getOrderSupplierExposure>> }),
        ),
        financeService.listBankAccounts(res.order.workspace_id).catch(() => []),
        // A failed audit read is recorded, not flattened to "no history" — see the note on
        // listOrderPaymentAudit.
        ordersService.listOrderPaymentAudit(id).then(
          (rows) => ({ ok: true as const, rows }),
          (e) => ({ ok: false as const, rows: [] as never[], error: e }),
        ),
        financeService.getBuyerIdentity({
          companyId: res.order.customer_company_id, contactId: res.order.customer_contact_id,
        }).catch(() => null),
        !partyRef ? Promise.resolve(null)
          : (partyRef.kind === 'company' ? ordersService.getCompanyNames([partyRef.id]) : ordersService.getContactNames([partyRef.id]))
              .then((m) => m.get(partyRef.id) ?? null).catch(() => null),
        ordersService.getProductNames(productIds).catch(() => new Map<string, string>()),
        res.order.order_type === 'purchase'
          ? ordersService.getThreeWayMatch(id).catch(() => null)
          : Promise.resolve(null),
        res.order.order_type === 'purchase' && !res.order.paired_order_id
          ? ordersService.supplierHandoffAvailable(id).catch(() => null)
          : Promise.resolve(null),
        // Only a sale puts a unit into a CUSTOMER's installed base; a purchase order has no
        // customer to register it against.
        //
        // A FAILED read is recorded, not flattened to "nothing registered" — same reason as the
        // payment audit above. Both look identical as an empty array, and here the wrong reading
        // is actively harmful: every line would offer "warranty" as though it were uncovered, and
        // clicking one would try to register a unit that already exists (23505).
        res.order.order_type === 'sales'
          ? customerAssetsService.listByOrder(id).then(
              (rows) => ({ ok: true as const, rows }),
              () => ({ ok: false as const, rows: [] as OrderAssetRow[] }),
            )
          : Promise.resolve({ ok: true as const, rows: [] as OrderAssetRow[] }),
      ]);
      setDeliveredValue(await ordersService.deliveredValue(id).catch(() => null));
      setLinePurchases(await ordersService.linePurchases(id).catch(() => new Map<string, LinePurchase>()));
      setProductNames(prodNames);
      setLineAssets(new Map(
        assetRows.rows.filter((a) => a.source_order_item_id).map((a) => [a.source_order_item_id as string, a]),
      ));
      setLineAssetsFailed(!assetRows.ok);
      setOrder(res.order); setItems(res.items); setFin(finance); setListPrices(lp); setSupplierNames(names); setSupExposure(exposure.rows); setSupExposureFailed(!exposure.ok);
      setBankAccounts(accounts);
      setPayAudit(audit.rows);
      setPayAuditFailed(!audit.ok);
      setBuyerIdentity(buyer); setPartyName(party);
      setMatch(threeWay);
      setHandoff(handoffInfo);
      await loadProfit(id, res.order.order_type, res.order.workspace_id);
    } catch (err: any) {
      setOrder((o) => (o?.id === id ? o : null)); setLoadFailed(true);
      toast({ title: 'Failed to load order', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };

  /**
   * The order's profit position + what has already been taken off it. Split out of `load` so
   * allocating (or undoing) refreshes just these two without re-fetching the whole panel.
   *
   * Purchase orders are skipped: a purchase has a cost, not a margin, and offering to "take
   * profit" on one would be inviting the operator to book the other side of a trade as earnings.
   */
  const loadProfit = async (id: string, orderType: string, workspaceId: string) => {
    if (orderType !== 'sales') { setProfitPos(null); setProfitAllocs([]); return; }
    const [pos, allocs] = await Promise.all([
      financeService.orderProfitPositions([id]).then((m) => m.get(id) ?? null).catch(() => null),
      financeService.listProfitAllocations(workspaceId, { orderId: id }).catch(() => []),
    ]);
    setProfitPos(pos);
    setProfitAllocs(allocs.filter((a) => !a.reversed_at));
  };

  const undoAllocation = async (allocationId: string) => {
    if (!order) return;
    setSaving(true);
    try {
      const amount = await financeService.reverseProfitAllocation(allocationId);
      toast({ title: amount > 0 ? `${formatMoney(amount, order.currency)} put back on the order` : 'Already reversed' });
      await loadProfit(order.id, order.order_type, order.workspace_id);
    } catch (err: any) {
      toast({ title: 'Could not undo', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!orderId) { setOrder(null); setItems([]); setFin(null); setExpenseOpen(false); setPayInOpen(null); setListPrices(new Map()); setSupplierNames(new Map()); setSupplierPick(null); setSupExposure([]); setSupExposureFailed(false); setMatch(null); setHandoff(null); setPartyName(null); setLineAssets(new Map()); setWarrantyPick(null); setProfitPos(null); setProfitAllocs([]); setAllocateOpen(false); return; }
    void load(orderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  /**
   * Statuses DERIVED from the delivered quantities, which a human must not set by hand.
   *
   * deliver_order_line and receive_order_into_warehouse both recompute the order's fulfilment from
   * the sum of quantity_delivered, so a manual value here is silently reverted by the next
   * delivery edit — and in the meantime an order can read 'Completed' with 0/10 delivered.
   */
  const DERIVED_ORDER_STATUSES = new Set<OrderStatus>(['partially_fulfilled', 'fulfilled']);

  const changeStatus = async (status: OrderStatus) => {
    if (!order) return;
    setSaving(true);
    try {
      await ordersService.setStatus(order.id, status);
      setOrder({ ...order, status });
      onChanged();
      toast({ title: `Marked ${ORDER_STATUS_LABEL[status]}` });
    } catch (err: any) {
      if (isApprovalRefusal(err)) {
        try {
          const r = await raiseProjectApproval({
            workspaceId: order.workspace_id, subject: 'project_purchase_order', table: 'orders',
            id: order.id, amount: Number(order.total), reason: `Purchase order ${order.order_number ?? ''}`.trim(),
          });
          toast({
            title: r === 'raised' ? 'Approval requested' : 'Already waiting for approval',
            description: 'An approver signs it under Finance → Approvals; then confirm the order again.',
          });
        } catch (raiseErr: any) {
          toast({ title: 'Failed', description: raiseErr?.message, variant: 'destructive' });
        }
        return;
      }
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // Set the order's finance category / expected payment date / note (classify + let it age pre-invoice).
  const saveMeta = async (patch: {
    categoryId?: string | null; expectedPaymentDate?: string | null; notes?: string | null;
    projectId?: string | null; coversOrderId?: string | null;
    tripReportId?: string | null; propertyId?: string | null;
  }) => {
    if (!order) return;
    // generate_invoice_from_order copies category_id and expected_payment_date -> invoices.due_at
    // at CREATION time only, so editing them after a document exists moves nothing: the invoice
    // keeps its due_at and the AR aging bucket disagrees with this screen. The fields are frozen
    // once a document exists (see `metaFrozen` where they render).
    if (metaFrozen && ('categoryId' in patch || 'expectedPaymentDate' in patch)) {
      toast({
        title: 'Already on a document',
        description: 'Category and expected payment date were copied to the invoice/bill when it was created. Change them there — editing here would leave the two disagreeing.',
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      await ordersService.updateMeta(order.id, patch);
      setOrder({
        ...order,
        ...('categoryId' in patch ? { category_id: patch.categoryId ?? null } : {}),
        ...('expectedPaymentDate' in patch ? { expected_payment_date: patch.expectedPaymentDate ?? null } : {}),
        ...('notes' in patch ? { notes: patch.notes ?? null } : {}),
        ...('projectId' in patch ? { project_id: patch.projectId ?? null } : {}),
        ...('coversOrderId' in patch ? { covers_order_id: patch.coversOrderId ?? null } : {}),
        ...('tripReportId' in patch ? { trip_report_id: patch.tripReportId ?? null } : {}),
        ...('propertyId' in patch ? { property_id: patch.propertyId ?? null } : {}),
      });
      onChanged();
    } catch (err: any) {
      toast({ title: 'Failed to update order', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  /**
   * The inline Project control's value. `project_id` is a plain FK with no display name on it, so
   * the label is resolved here rather than stored — a denormalized copy would be one more thing to
   * keep in step with a rename.
   *
   * Project ONLY. An earlier version fed this control the order's full link, which resolved
   * `covers_order_id` first and so printed a customer's order number underneath the word "Project".
   * The covers link is shown by the "Covered by" block instead, from the side that reads naturally.
   */
  const [projectValue, setProjectValue] = useState<OrderLinkTarget>({ kind: 'none' });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order?.project_id) { setProjectValue({ kind: 'none' }); return; }
      const { data } = await supabase.from('projects').select('id, name').eq('id', order.project_id).maybeSingle();
      if (cancelled) return;
      setProjectValue({
        kind: 'project', projectId: order.project_id,
        label: (data?.name as string | null) ?? 'Project',
      });
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.project_id]);

  /**
   * The expense card this order was won on, and the building it is for. Two more filing links,
   * resolved to a label exactly the way the project above is.
   *
   * The label read runs under RLS ON PURPOSE. `trip_reports_read` is (own card OR finance
   * manager), so a rep who opens an order filed against a COLLEAGUE'S trip gets no row back and
   * the control reads "Trip" instead of that colleague's destination and totals. Reaching for a
   * service-role read to "fix" the blank would turn a correct withholding into a disclosure.
   */
  const [tripValue, setTripValue] = useState<OrderLinkTarget>({ kind: 'none' });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order?.trip_report_id) { setTripValue({ kind: 'none' }); return; }
      const { data } = await supabase.from('trip_expense_reports')
        .select('id, title').eq('id', order.trip_report_id).maybeSingle();
      if (cancelled) return;
      setTripValue({
        kind: 'trip', reportId: order.trip_report_id,
        label: (data?.title as string | null) ?? 'Trip',
      });
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.trip_report_id]);

  const [propertyValue, setPropertyValue] = useState<OrderLinkTarget>({ kind: 'none' });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order?.property_id) { setPropertyValue({ kind: 'none' }); return; }
      const { data } = await supabase.from('properties')
        .select('id, title, address, reference_code').eq('id', order.property_id).maybeSingle();
      if (cancelled) return;
      const r = data as { title?: string | null; address?: string | null; reference_code?: string | null } | null;
      setPropertyValue({
        kind: 'property', propertyId: order.property_id,
        // The SHARED `propertyLabel`, not a local copy. The local copy this replaces ended
        // "|| 'Property'" where the canonical one ends "|| 'Untitled property'", so picking an
        // untitled building showed one word and reopening the order showed another — the same
        // control, the same building, two names, depending only on whether you had just chosen it.
        label: propertyLabel({
          title: r?.title ?? null, address: r?.address ?? null, reference_code: r?.reference_code ?? null,
        }),
      });
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.property_id]);

  /** An order is filed under ONE of these (`orders_one_filing_link`): pick the kind, then the record. */
  const filedUnder: OrderFilingKind = order?.project_id ? 'project' : order?.trip_report_id ? 'trip'
    : order?.property_id ? 'property' : 'general';
  const [pickedKind, setPickedKind] = useState<OrderFilingKind | null>(null);
  useEffect(() => { setPickedKind(null); }, [order?.id]);
  const filingKind = pickedKind ?? filedUnder;
  const filingValue: OrderLinkTarget = filingKind !== filedUnder ? { kind: 'none' }
    : filingKind === 'project' ? projectValue : filingKind === 'trip' ? tripValue
      : filingKind === 'property' ? propertyValue : { kind: 'none' };
  const fileOrderUnder = async (v: OrderLinkTarget) => {
    if (v.kind === 'project') setProjectValue(v);
    else if (v.kind === 'trip') setTripValue(v);
    else if (v.kind === 'property') setPropertyValue(v);
    else if (v.kind !== 'none') return;
    setPickedKind(v.kind === 'none' ? filingKind : v.kind);
    await saveMeta({
      projectId: v.kind === 'project' ? v.projectId : null,
      tripReportId: v.kind === 'trip' ? v.reportId : null,
      propertyId: v.kind === 'property' ? v.propertyId : null,
    });
  };
  const changeFilingKind = (kind: OrderFilingKind) => {
    setPickedKind(kind);
    if (kind === 'general' && filedUnder !== 'general') void fileOrderUnder({ kind: 'none' }).then(() => setPickedKind(null));
  };

  const [sourceQuoteNumber, setSourceQuoteNumber] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSourceQuoteNumber(null);
    if (!order?.source_quote_id) return;
    void supabase.from('quotes').select('quote_number').eq('id', order.source_quote_id).maybeSingle()
      .then(({ data }) => { if (!cancelled) setSourceQuoteNumber(data?.quote_number ?? null); });
    return () => { cancelled = true; };
  }, [order?.id, order?.source_quote_id]);

  /**
   * The reverse view: purchase orders raised to cover THIS sale. `raise_cover_purchase_orders` has
   * been writing `covers_order_id` since it shipped and nothing ever displayed it, so the POs it
   * created looked unrelated to the sale that caused them.
   */
  /** Bumped after linking a covering purchase order, so both effects below re-read. */
  const [reloadCovers, setReloadCovers] = useState(0);
  const [coveredBy, setCoveredBy] = useState<Array<{
    id: string; order_number: string | null; status: string; total: number; currency: string;
    supplier_company_id: string | null;
    supplier_reference: string | null;
    supplier_name: string | null;
    /** null = could not be read. Whether a supplier invoice (bill) is attached to the purchase. */
    has_invoice: boolean | null;
    /** null = the settlement could not be read. NOT zero — see the read below (#351 A3). */
    settled: number | null; outstanding: number | null;
  }>>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order || order.order_type !== 'sales') { setCoveredBy([]); return; }
      const { data } = await supabase.from('orders')
        .select('id, order_number, status, total, currency, supplier_company_id, supplier_reference')
        .eq('covers_order_id', order.id).neq('status', 'cancelled')
        .order('created_at', { ascending: false });
      const rows = (data ?? []) as Array<{ id: string; order_number: string | null; status: string; total: number; currency: string; supplier_company_id: string | null; supplier_reference: string | null }>;
      const supIds = [...new Set(rows.map((r) => r.supplier_company_id).filter((x): x is string => !!x))];
      const names = new Map<string, string>();
      if (supIds.length) {
        const { data: cos } = await supabase.from('crm_companies').select('id, name').in('id', supIds);
        for (const c of (cos ?? []) as Array<{ id: string; name: string }>) names.set(c.id, c.name);
      }
      // Which purchases already have the supplier's invoice attached (a live bill covering them).
      let invoiced: Set<string> | null = new Set();
      if (rows.length) {
        const { data: cov, error: covErr } = await supabase.from('vw_supplier_bill_order_coverage' as never)
          .select('order_id, supplier_bill_id').in('order_id', rows.map((r) => r.id));
        const covRows = (cov ?? []) as unknown as Array<{ order_id: string; supplier_bill_id: string }>;
        const billIds = [...new Set(covRows.map((c) => c.supplier_bill_id))];
        const { data: bills, error: billErr } = billIds.length
          ? await supabase.from('supplier_bills').select('id, status').in('id', billIds)
          : { data: [], error: null };
        if (covErr || billErr) {
          invoiced = null;
        } else {
          const live = new Set(((bills ?? []) as Array<{ id: string; status: string | null }>)
            .filter((b) => b.status !== 'cancelled' && b.status !== 'void').map((b) => b.id));
          for (const c of covRows) if (live.has(c.supplier_bill_id)) invoiced.add(c.order_id);
        }
      }
      // How much of that purchase is actually settled comes from `orderBalances` —
      // `get_order_settlements`, the one derivation. Re-summing allocations here would be the
      // sixth implementation of a money quantity that already has an answer.
      /**
       * A settlement that could not be read is UNKNOWN, not zero (#351 A3).
       *
       * The old fallback was `settled: 0` / `outstanding: total` — which is not "we do not know",
       * it is a local re-derivation, and the comment directly above warns that re-summing here
       * "would be the sixth implementation of a money quantity". A fully-paid covering PO rendered
       * as still owed, so the line menu offered "Mark the supplier paid" for goods already paid.
       */
      let bal: Map<string, { settled: number; outstanding: number }> | null = null;
      if (rows.length) {
        try {
          bal = await ordersService.orderBalances(rows.map((r) => r.id));
        } catch (balErr) {
          console.error('[orders] covering-PO settlement unavailable', balErr);
          bal = null;
        }
      } else {
        bal = new Map();
      }
      if (!cancelled) {
        setCoveredBy(rows.map((r) => ({
          ...r,
          supplier_name: r.supplier_company_id ? names.get(r.supplier_company_id) ?? null : null,
          has_invoice: invoiced ? invoiced.has(r.id) : null,
          // `null` means "not known", and the renderers below say so rather than printing a figure.
          settled: bal ? Number(bal.get(r.id)?.settled ?? 0) : null,
          outstanding: bal ? Number(bal.get(r.id)?.outstanding ?? Number(r.total)) : null,
        })));
      }
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.order_type, reloadCovers]);

  /**
   * Purchase orders that look like they bought the goods for this sale but say so nowhere. Only
   * fetched when NOTHING already covers the sale — once the link exists the question is answered,
   * and a panel that keeps suggesting more is noise.
   */
  const [coverSuggestions, setCoverSuggestions] = useState<Awaited<ReturnType<typeof ordersService.suggestCoveringOrders>>>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order || order.order_type !== 'sales' || coveredBy.length > 0) { setCoverSuggestions([]); return; }
      const rows = await ordersService.suggestCoveringOrders(order.id).catch(() => []);
      if (!cancelled) setCoverSuggestions(rows);
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.order_type, coveredBy.length, reloadCovers]);

  /**
   * The tabs, in reading order. EVERY tab an order of this type can have is offered, whether or
   * not it holds anything — each says so itself when empty.
   */
  const orderTabs = useMemo(() => {
    if (!order) return [] as string[];
    const t: string[] = ['details'];
    if (order.order_type === 'sales') t.push('suppliers');
    t.push('invoices', 'expenses', 'payments');
    if (order.order_type === 'purchase') t.push('match');
    t.push('customs', 'shipping');
    // `contracts.order_id` has existed since contracts shipped and `contracts-api` has always
    // accepted it; the panel was mounted on employees, projects and the standalone page only, so a
    // supply agreement governing THIS order sat invisible from it (#378 L4). Both directions are
    // real: a framework agreement behind a purchase, a signed sales contract behind an order.
    t.push('contracts');
    return t;
  }, [order]);

  /**
   * Controlled rather than `defaultValue`, so a panel can hand the operator off to the tab that
   * owns the action it is describing — a purchase order's Invoices tab pointing at Expenses, where
   * the supplier's bill actually lives. Falls back whenever the remembered tab is not on offer
   * (opening a different order, or one of the other type).
   */
  const [activeTab, setActiveTab] = useState<string | null>(null);
  useEffect(() => { setActiveTab(null); }, [orderId]);
  const currentTab = activeTab && orderTabs.includes(activeTab) ? activeTab : orderTabs[0];

  /**
   * The FORWARD view, and its control: the customer's sales order this purchase was made to serve.
   *
   * `raise_cover_purchase_orders` sets `covers_order_id` when the sale comes first, and the New
   * Order dialog sets it when the purchase is raised for a customer in one go. Neither helps the
   * ordinary case — a PO placed first, and only later revealed to have been bought for someone —
   * which had no path at all: the service could write the column, and nothing in the UI called it.
   */
  const [covers, setCovers] = useState<{ id: string; order_number: string | null; status: string; total: number; currency: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order?.covers_order_id) { setCovers(null); return; }
      const { data } = await supabase.from('orders')
        .select('id, order_number, status, total, currency')
        .eq('id', order.covers_order_id).maybeSingle();
      if (!cancelled) setCovers((data ?? null) as any);
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.covers_order_id]);

  /** What this SALE still owes a supplier — the one rule, used everywhere the figure appears. */
  const supplierOwedAfterCover = useCallback((s: { supplier_company_id: string; owed: number }) => {
    const pos = coveredBy.filter((c) => c.supplier_company_id === s.supplier_company_id);
    const known = pos.length > 0 && pos.every((c) => c.outstanding != null);
    // An unread settlement falls back to the LINE's own owed figure rather than to `total` — the
    // covering PO's outstanding is unknown, so deferring to it would state a number we do not
    // have (#351 A3).
    return { po: pos[0], owed: Math.max(0, known ? pos.reduce((a, c) => a + (c.outstanding ?? 0), 0) : s.owed) };
  }, [coveredBy]);

  // The customer's standing exemption cause. Read from whichever party the sale is with, in the
  // same order `generate_invoice_from_order` reads it — company first, then contact.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order || order.order_type !== 'sales') {
        setBuyerVat({ exemption: null, country: null, vatNumber: null, validated: null });
        return;
      }
      let reason: string | null = null;
      let country: string | null = null;
      let vatNumber: string | null = null;
      // Only crm_companies records a VIES verdict. A contact's VAT number is therefore never
      // treated as proof of business status — the safe direction: it declines to claim an
      // intra-community supply rather than claiming one that cannot be evidenced.
      let validated: boolean | null = null;
      if (order.customer_company_id) {
        const { data } = await supabase.from('crm_companies')
          .select('vat_exemption_reason, country_code, billing_country_code, vat_number, vat_validated')
          .eq('id', order.customer_company_id).maybeSingle();
        reason = (data?.vat_exemption_reason as string | null) ?? null;
        // Billing address wins: it is where the invoice is addressed, which is what decides VAT.
        country = (data?.billing_country_code as string | null) ?? (data?.country_code as string | null) ?? null;
        vatNumber = (data?.vat_number as string | null) ?? null;
        validated = (data?.vat_validated as boolean | null) ?? null;
      } else if (order.customer_contact_id) {
        const { data } = await supabase.from('crm_contacts')
          .select('vat_exemption_reason, country_code, billing_country_code, vat_number')
          .eq('id', order.customer_contact_id).maybeSingle();
        reason = (data?.vat_exemption_reason as string | null) ?? null;
        country = (data?.billing_country_code as string | null) ?? (data?.country_code as string | null) ?? null;
        vatNumber = (data?.vat_number as string | null) ?? null;
      }
      const n = reason != null && /^\d+$/.test(reason.trim()) ? parseInt(reason.trim(), 10) : NaN;
      if (!cancelled) {
        setBuyerVat({
          exemption: Number.isFinite(n) && n >= 1 && n <= 31 ? n : null,
          country, vatNumber, validated,
        });
      }
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.order_type, order?.customer_company_id, order?.customer_contact_id]);

  // Goods or services, per line, from the catalog. Only lines WITH a product can answer; the rest
  // fall back to the line's own off-warehouse flag at the call site.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ids = [...new Set(items.map((it) => it.product_id).filter(Boolean) as string[])];
      if (ids.length === 0) { setLineItemTypes(new Map()); return; }
      const { data } = await supabase.from('products').select('id, item_type').in('id', ids);
      const byProduct = new Map<string, SupplyKind>();
      for (const r of (data ?? []) as Array<{ id: string; item_type: string | null }>) {
        byProduct.set(r.id, r.item_type === 'service' ? 'services' : 'goods');
      }
      if (cancelled) return;
      const byLine = new Map<string, SupplyKind>();
      for (const it of items) {
        const k = it.product_id ? byProduct.get(it.product_id) : undefined;
        if (k) byLine.set(it.id, k);
      }
      setLineItemTypes(byLine);
    })();
    return () => { cancelled = true; };
  }, [items]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!order) { setSellerCountry(null); return; }
      const { data } = await supabase.from('finance_settings')
        .select('business_country_code').eq('workspace_id', order.workspace_id).maybeSingle();
      if (!cancelled) setSellerCountry((data?.business_country_code as string | null) ?? null);
    })();
    return () => { cancelled = true; };
  }, [order?.workspace_id, order?.id]);

  /** The picker's value — derived from `covers`, so it can never disagree with the block below it. */
  const coversValue: OrderLinkTarget = covers
    ? { kind: 'sales_order', orderId: covers.id, projectId: null, label: covers.order_number ?? covers.id.slice(0, 8) }
    : { kind: 'none' };

  /**
   * Point this purchase at the customer it was bought for — either an order they already have, or
   * a new one raised from these lines.
   */
  const linkToCustomer = async (v: OrderLinkTarget) => {
    if (!order) return;
    if (v.kind === 'none') { await saveMeta({ coversOrderId: null }); return; }
    if (v.kind === 'sales_order') {
      // A sale already knows its project; inheriting it keeps the purchase reported under the same
      // job. Only when this order has none — never overwrite a project someone chose deliberately.
      await saveMeta({
        coversOrderId: v.orderId,
        ...(filedUnder !== 'general' ? {} : (v.projectId ? { projectId: v.projectId } : {})),
      });
      // The link just answered "who supplies this line" for the sale. Best-effort: the link itself
      // is saved and must not be reported as failed because the courtesy stamp did not land.
      await ordersService.stampLineSuppliersFromCover(v.orderId).catch(() => 0);
      return;
    }
    if (v.kind !== 'customer') return;
    setSaving(true);
    try {
      // THE path that produced ORD-2026-0005: the picker offered the company's contact, this
      // wrote `customerContactId` only, and the resulting order was visible on neither the
      // contact's page (no Account tab for a company-linked contact) nor the company's (its
      // Orders panel filters on customer_company_id). Roll up first — see resolveBillingParty.
      const buyer = await financeService.resolveBillingParty({
        companyId: v.party.party_type === 'company' ? v.party.id : null,
        contactId: v.party.party_type === 'contact' ? v.party.id : null,
      });
      const mirrored = await ordersService.mirrorLinesForSale({
        workspaceId: order.workspace_id,
        items: items.map((it) => ({
          product_id: it.product_id ?? null,
          description: it.description,
          quantity: Number(it.quantity),
          unit_price: Number(it.unit_price),
          unit_cost: it.unit_cost != null ? Number(it.unit_cost) : null,
          measurement_unit_code: it.measurement_unit_code ?? null,
          vat_percent: Number(it.vat_percent ?? 0),
          vat_category: it.vat_category ?? null,
          supplier_company_id: it.supplier_company_id ?? null,
          update_warehouse: it.update_warehouse ?? true,
        })),
        companyId: buyer.companyId,
        contactId: buyer.contactId,
        supplierCompanyId: order.supplier_company_id ?? null,
      });
      const salesOrderId = await ordersService.create({
        workspaceId: order.workspace_id,
        orderType: 'sales',
        status: 'draft',
        currency: order.currency,
        projectId: order.project_id ?? null,
        customerCompanyId: buyer.companyId,
        customerContactId: buyer.contactId,
        notes: `Raised from purchase ${order.order_number ?? order.id.slice(0, 8)}.`,
        items: mirrored.items,
      });
      await ordersService.updateMeta(order.id, { coversOrderId: salesOrderId });
      setOrder({ ...order, covers_order_id: salesOrderId });
      onChanged();
      toast({
        title: `Customer order drafted for ${v.party.name ?? 'the customer'}`,
        description: mirrored.unpriced.length
          ? `${countOf(mirrored.unpriced.length, 'line')} had no catalog price and carry cost — price them before sending: ${mirrored.unpriced.slice(0, 3).join(', ')}.`
          : 'Drafted at their selling price. Open it to review and confirm.',
      });
    } catch (err: any) {
      toast({ title: 'Could not raise the customer order', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // Set a line's delivered quantity; the order's fulfilment status auto-advances
  // (none → confirmed, some → partially delivered, all → completed).
  const setLineDelivered = async (itemId: string, qty: number) => {
    if (!order) return;
    setSaving(true);
    try {
      await ordersService.setDelivery(order.id, [{ itemId, quantityDelivered: qty }]);
      await load(order.id); onChanged();
    } catch (err: any) {
      toast({ title: 'Failed to update delivery', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // #6/#7 — set the supplier on an order line (who we owe for it).
  const setLineSupplier = async (itemId: string, productId: string | null, supplierCompanyId: string | null) => {
    setSaving(true);
    try {
      await ordersService.setOrderItemSupplier(itemId, supplierCompanyId, productId);
      setSupplierPick(null);
      if (order) await load(order.id);
    } catch (err: any) {
      toast({ title: 'Failed to set supplier', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  /** Apply the line's warehouse identity (catalog product / off-warehouse) — see LineStockDialog. */
  /** Set / clear the myDATA exemption cause on a 0%-VAT sales line. */
  const setLineVatExemption = async (itemId: string, code: number | null) => {
    setSaving(true);
    try {
      await ordersService.setOrderItemVatExemption(itemId, code);
      setVatExemptPick(null);
      if (order) await load(order.id);
      toast({
        title: code == null ? 'Exemption reason cleared' : 'Exemption reason set',
        description: code == null
          ? 'This line can no longer be invoiced at 0% until a reason is given.'
          : mydataExemptionLabel(code) ?? undefined,
      });
    } catch (err: any) {
      toast({ title: 'Failed to set the exemption reason', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const setLineStock = async (itemId: string, patch: { productId?: string | null; updateWarehouse?: boolean }, note: string) => {
    setSaving(true);
    try {
      await ordersService.setOrderItemStock(itemId, patch);
      setStockPick(null);
      if (order) await load(order.id);
      // Say what is now possible, not just that a row changed — the whole point of this dialog is
      // to unblock a receive that silently did nothing.
      toast({ title: 'Line updated', description: `${note} Use Actions → Receive into warehouse to apply it.` });
    } catch (err: any) {
      toast({ title: 'Failed to update the line', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // Record real cash ON the order: money in (a payment received) or money out (a payment sent).
  // Per-line "Mark as paid" — record a PAYMENT to this line's supplier (money out), NOT an expense.
  // Paying a supplier = money OUT = an expense (supplier bill → Payables & P&L), attached to this
  // order + defaulted to the "Order" category. All money-out on an order flows through this one form.
  // Per-line "Mark as paid": pre-fills the line cost + the line's supplier (operator adds one if absent).
  /**
   * The expense form takes a NET amount plus its VAT — the two are separate fields on the bill
   * and feed different places (net → P&L cost, VAT → recoverable input tax). Both entry points
   * below therefore hand it a SPLIT, never one lump sum. They used to hand it one, and the two
   * disagreed about which one: "Mark paid" passed the net (so VAT was missing from the total)
   * and "Pay" passed the VAT-INCLUSIVE owed figure (so the tax was folded into the net and the
   * P&L cost was overstated by exactly the VAT). Both then showed "VAT 0" on a 24% line.
   */
  const openLinePayment = (it: { unit_cost: number | null; quantity: number; vat_percent?: number | null; supplier_company_id: string | null }) => {
    const lineNet = it.unit_cost != null ? Number(it.unit_cost) * Number(it.quantity) : 0;
    const { net, vat } = splitByVatRate(lineNet, it.vat_percent);
    setExpensePrefill({
      amount: net > 0 ? net : undefined,
      vatAmount: net > 0 ? vat : undefined,
      description: `Order ${order?.order_number ?? order?.id.slice(0, 8) ?? ''} — supplier cost`,
      supplier: it.supplier_company_id ? { companyId: it.supplier_company_id, name: supplierNames.get(it.supplier_company_id) ?? null } : undefined,
    });
    setExpenseOpen(true);
  };

  // Pay a specific supplier straight from the "what we owe" rollup — same expense form, supplier +
  // amount pre-filled. `owed` is GROSS (the rollup's cost is VAT-inclusive), so it is split back
  // into net + VAT in the same proportion the supplier's line costs carry.
  const orderSupplierPrefill = () => (order?.order_type === 'purchase' && (order.supplier_company_id || order.supplier_contact_id)
    ? { supplier: { companyId: order.supplier_company_id ?? null, contactId: order.supplier_contact_id ?? null, name: partyName } }
    : {});

  const openPaySupplier = (sup: { supplier_company_id: string; name: string; cost_net: number; cost: number; owed: number }) => {
    const { net, vat } = splitGrossLikeTotals(sup.owed, sup.cost_net, sup.cost);
    setExpensePrefill({
      amount: net,
      vatAmount: vat,
      description: `Order ${order?.order_number ?? order?.id.slice(0, 8) ?? ''} — ${sup.name}`,
      supplier: { companyId: sup.supplier_company_id, name: sup.name },
    });
    setExpenseOpen(true);
  };


  // #3 — edit the order's line items. Lines freeze once a document has been DERIVED FROM them:
  //   · sales    → the invoice is built from these lines, so an invoice freezes them.
  //   · purchase → the supplier's bill is built from these lines too, so a bill freezes them.
  // An expense attached to a SALES order is the cost side of the sale — transport, the goods
  // bought in — and copies nothing from the sales lines.
  const derivedDocExists = (fin?.invoices.length ?? 0) > 0
    || (order?.order_type === 'purchase' && (fin?.supplierBills.length ?? 0) > 0);
  const editable = !!order && order.status !== 'cancelled' && order.status !== 'fulfilled'
    && !derivedDocExists
    && !items.some((i) => Number(i.quantity_delivered) > 0 || Number(i.quantity_shipped) > 0 || (i.configured_options?.length ?? 0) > 0);
  /** Why the sold side of a line is frozen. Cost stays editable; `update_order_line` enforces the same. */
  const soldLockedReason = order?.status === 'fulfilled'
    ? 'This order is completed, so only the cost can change.'
    : fin?.invoices.some((i) => i.status !== 'draft' && i.status !== 'void')
      ? 'An invoice is already issued for this order, so only the cost can change. Correct the invoice with a credit note.'
      : null;
  const linesEditable = !!order && !!fin && order.status !== 'cancelled'
    && (order.order_type === 'sales' || (!soldLockedReason && !fin.supplierBills.some((b) => b.status !== 'void')));
  const pnlExcluded = order?.exclude_from_pnl === true;
  const togglePnlExclusion = async () => {
    if (!order) return;
    setSaving(true);
    try {
      await financeService.setDocumentPnlExclusion('order', order.id, !pnlExcluded);
      toast(pnlExcluded
        ? { title: 'Included in P&L' }
        : { title: 'Excluded from P&L', description: 'The order, its purchases, costs and payments are out of every total. VAT, myDATA and the bank balance still count them.' });
      await load(order.id); onChanged();
    } catch (err: unknown) {
      toast({ title: 'Could not change the P&L setting', description: (err as { message?: string })?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };
  /** A document or settled cash exists — the order's classification is already copied onto it. */
  const liveInvoices = (fin?.invoices ?? []).filter((i) => i.status !== 'void');
  const draftInvoice = liveInvoices.find((i) => i.status === 'draft') ?? null;
  const draftDiffers = !!draftInvoice && !!order && Math.abs(Number(draftInvoice.total) - Number(order.total)) > 0.02;
  const draftIsFree = !draftInvoice || Number(draftInvoice.amount_due) >= Number(draftInvoice.total) - 0.005;
  const metaFrozen = !!fin && (liveInvoices.some((i) => i.status !== 'draft') || !draftIsFree || fin.supplierBills.length > 0);
  const canAddLines = !!order && !!fin && order.status !== 'cancelled' && !soldLockedReason && draftIsFree
    && !fin.supplierBills.some((b) => order.order_type === 'purchase' && b.status !== 'void');
  /**
   * Cancelling is only honest while nothing downstream depends on the order. With an issued
   * invoice or settled cash behind it, 'cancelled' describes the order and contradicts the ledger.
   */
  const cancellable = !metaFrozen && (fin?.payments.length ?? 0) === 0;
  /** 'Completed' means every line is delivered — set the thing the derivation reads. */
  const markAllDelivered = async () => {
    if (!order) return;
    setSaving(true);
    try {
      // One batched call — the same API the per-line editor uses.
      const pending = items
        .filter((it) => Number(it.quantity_delivered) !== Number(it.quantity))
        .map((it) => ({ itemId: it.id, quantityDelivered: Number(it.quantity) }));
      if (pending.length > 0) await ordersService.setDelivery(order.id, pending);
      // Delivering every line is what actually closes a sale — the status is DERIVED from the
      // delivered quantities, so this path never goes through `setStatus` and would otherwise
      // miss the one moment worth asking about the customer's leftover money.
      const wasClosed = order.status === 'fulfilled';
      await load(order.id); onChanged();
      if (!wasClosed) void ordersService.announceReleasableCredit(order);
      // #320: say what did NOT happen. This action used to empty the warehouse for the whole
      // order in one click, and a toast that only reports success reads as if it still does.
      toast({
        title: 'All lines marked picked',
        description: 'Stock has not moved — issue the invoice or a Δελτίο Αποστολής to dispatch it.',
      });
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };
  const startAddLines = () => {
    setEditItems([blankLine()]);
    setAddingLines(true);
    setEditing(true);
  };
  const updateDraftFromOrder = async () => {
    if (!order) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('update_draft_invoice_from_order', { p_order: order.id });
      if (error) throw error;
      await load(order.id); onChanged();
      toast({ title: 'Draft invoice updated from this order' });
    } catch (err) {
      toast({ title: 'Could not update the draft', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setSaving(false); }
  };
  const startEdit = () => {
    setAddingLines(false);
    setEditItems(items.map((it) => ({ product_id: it.product_id, description: it.description, quantity: Number(it.quantity), unit_price: Number(it.unit_price), unit_cost: it.unit_cost, unit_code: it.measurement_unit_code || DEFAULT_UNIT, vat_code: vatCodeOf(it.vat_percent), supplier_company_id: it.supplier_company_id, available: null, price_source: it.price_source ?? null,
      // Read the stored identity back into the editor. `updateItems` deletes and re-inserts
      // every line, so a field missing here would be erased by an unrelated edit.
      selected_attributes: (it as any).selected_attributes ?? {},
      selected_size: (it as any).selected_size ?? null,
      selected_color: (it as any).selected_color ?? null })));
    setEditing(true);
    // Pull on-hand for catalog lines so the edit grid can warn on over-stock (sales).
    const pids = items.map((it) => it.product_id).filter(Boolean) as string[];
    if (pids.length && order) {
      void ordersService.getAvailableStock(pids).then((stock) => {
        setEditItems((ls) => ls.map((l) => (l.product_id ? { ...l, available: stock.get(l.product_id) ?? null } : l)));
      }).catch(() => { /* best-effort */ });
    }
  };
  const setEditItem = (i: number, patch: Partial<Line>) => setEditItems((ls) => ls.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  const saveItems = async () => {
    if (!order) return;
    const clean = editItems.filter((l) => l.description.trim() && (Number(l.quantity) || 0) > 0);
    if (clean.length === 0) { toast({ title: 'Add at least one product', variant: 'destructive' }); return; }
    const variantProblems = await lineIdentityService.problems(clean.map((l, i) => ({
      key: String(i), productId: l.product_id, attributes: l.selected_attributes, text: l.description,
    }))).catch((e: unknown) => [e instanceof Error ? e.message : 'Could not check colour and size']);
    if (variantProblems.length) {
      toast({ title: 'Choose the colour and size', description: variantProblems.join(' · '), variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const lines = clean.map((l) => ({
        product_id: l.product_id ?? null, description: l.description, quantity: Number(l.quantity) || 0,
        unit_price: Number(l.unit_price) || 0,
        unit_cost: order.order_type === 'purchase' ? (Number(l.unit_price) || 0) : l.unit_cost,
        supplier_company_id: l.supplier_company_id ?? null,
        measurement_unit_code: l.unit_code,
        price_source: l.price_source ?? null,
        vat_percent: pctOf(l.vat_code), vat_category: parseInt(l.vat_code, 10) || undefined,
        selected_attributes: l.selected_attributes ?? {},
        selected_size: l.selected_size ?? null,
        selected_color: l.selected_color ?? null,
      }));
      if (addingLines) {
        const r = await ordersService.appendItems({ orderId: order.id, items: lines });
        if (!r.ok) throw new Error(r.message ?? 'The lines were not added.');
      } else {
        await ordersService.updateItems(order.id, order.workspace_id, lines, { type: order.discount_type, value: Number(order.discount_value) || 0 });
      }
      setEditing(false);
      await load(order.id); onChanged();
      toast({ title: 'Order updated' });
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // #2 — raise a draft fiscal document from this (manual/quote-less) sales order, then open it
  // to issue. `kind` is the operator's explicit choice; omitting it lets the RPC derive the
  // document from the buyer, which is what every other caller does and what the recommended
  // entry in the menu passes. The RPC refuses 'invoice' for a buyer with no VAT id — AADE
  // rejects a τιμολόγιο issued to a consumer, so that one is not a preference we can honour.
  const createSalesDocument = async (kind?: SalesDocumentKind) => {
    if (!order) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('generate_invoice_from_order', {
        p_order: order.id,
        p_doc_kind: kind ?? null,
      });
      if (error) throw error;
      await load(order.id); onChanged();
      toast({ title: `Draft ${salesDocumentKindLabel(kind ?? salesDocKind).toLowerCase()} created`, description: 'Review it, then issue & transmit to myDATA.' });
      if (data) navigate(`${financeBase}/invoices/${data}`);
    } catch (err: any) {
      // The 0%-VAT gate refuses BY NAME so this can name the lines instead of leaking raw SQL.
      toast({ title: 'Failed', description: invoiceGenerationErrorMessage(err), variant: 'destructive' });
    } finally { setSaving(false); }
  };

  /**
   * The simple receipt — απόδειξη εισπράξεως. Proof that money was taken, NOT a sales document
   * and never transmitted to myDATA, which is why it sits below a separator from the two fiscal
   * ones. It is issued against a PAYMENT, so it names the payment it covers rather than picking
   * one silently; an order with several money-in payments keeps a receipt button on every row of
   * the Payments list below, and this entry covers the most recent.
   */
  const createPaymentReceipt = async () => {
    if (!latestMoneyIn) return;
    setSaving(true);
    try {
      const { pdf_url } = await financeService.generatePaymentReceiptPdf(latestMoneyIn.id);
      if (!pdf_url) throw new Error('The receipt PDF is not ready yet — try again in a moment.');
      window.open(pdf_url, '_blank', 'noopener');
      toast({
        title: 'Payment receipt ready',
        description: `${formatMoney(latestMoneyIn.amount, latestMoneyIn.currency)} received on ${formatDate(latestMoneyIn.paid_at)}. Not a fiscal document — nothing goes to myDATA.`,
      });
    } catch (err: any) {
      toast({ title: 'Could not create the payment receipt', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const receiveWarehouse = async () => {
    if (!order) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('receive_order_into_warehouse', { p_order: order.id });
      if (error) throw error;
      const res = (data ?? {}) as { received?: number; skipped?: number; skipped_lines?: string[]; services?: number };
      const received = Number(res.received ?? 0);
      const skipped = Number(res.skipped ?? 0);
      // Lines deliberately marked off-warehouse: delivered, never stocked. Counted separately so a
      // services-only order stops reporting a correct run as "0 warehouse line(s) updated" — the
      // silent zero that reads as failure.
      const services = Number(res.services ?? 0);
      await load(order.id); onChanged();
      // A line with no catalog product cannot become stock. Say which ones, loudly — reporting
      // a flat "0 lines updated" as success is exactly how goods go missing from the warehouse.
      const did = [
        received > 0 ? `${countOf(received, 'line')} stocked` : null,
        services > 0 ? `${countOf(services, 'off-warehouse line')} delivered` : null,
      ].filter(Boolean).join(' · ');
      toast({
        title: skipped > 0 ? (received + services > 0 ? 'Partly received' : 'Nothing received') : 'Received',
        description: skipped > 0
          ? `${did || 'Nothing stocked'} · ${skipped} skipped with no catalog product: ${(res.skipped_lines ?? []).join(', ')}. Open the line and link a product — or mark it off-warehouse if it isn’t stock.`
          : (did || 'Everything on this order was already received.'),
        variant: received + services === 0 && skipped > 0 ? 'destructive' : undefined,
      });
      // Notify via Flows that the PO arrived (allocations flipped to reserved).
      if (order.order_type === 'purchase') {
        const { data: u } = await supabase.auth.getUser();
        void flowEventService.emit('purchase_order.received', {
          user_id: u?.user?.id ?? null,
          title: `Purchase order ${order.order_number ?? order.id.slice(0, 8)} received`,
          body: `${did || 'Nothing stocked'}${skipped > 0 ? ` · ${skipped} skipped (no catalog product)` : ''}`,
          action_url: `/finance/orders/${order.id}`,
          order_id: order.id,
          order_number: order.order_number,
          supplier_id: order.supplier_company_id,
          workspace_id: order.workspace_id,
        });
      }
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  /**
   * Re-order — buy/sell this again, at TODAY's prices and against today's stock. It opens the
   * ordinary New order form pre-filled, so the operator sees what changed and the normal create
   * path runs (numbering, reservation, three-way match, notifications). Duplicate, below, is the
   * other thing: an exact frozen-price copy for fixing paperwork.
   */
  const [reorder, setReorder] = useState<Awaited<ReturnType<typeof ordersService.reorderPrefill>> | null>(null);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const startReorder = async () => {
    if (!order) return;
    setSaving(true);
    try {
      const pre = await ordersService.reorderPrefill(order.id);
      setReorder(pre);
      // The form itself now shows which lines moved and offers the original prices back, so the
      // toast only needs to say that re-pricing happened at all.
      if (pre.changes.length > 0) {
        toast({
          title: "Re-priced at today's prices",
          description: `${countOf(pre.changes.length, 'line')} changed — switch back to the original prices in the form if you'd rather.`,
        });
      }
    } catch (err: any) { toast({ title: 'Could not re-order', description: err?.message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  /**
   * Cover the shortfall: raise the purchase order(s) for whatever this confirmed sale promised
   * and stock cannot supply. Draft orders, one per supplier — placing them stays a decision.
   */
  const coverShortfall = async () => {
    if (!order) return;
    setSaving(true);
    try {
      const res = await ordersService.raiseCoverPurchaseOrders(order.id);
      if (!res.ok) {
        toast({ title: 'Nothing raised', description: res.message ?? res.reason, variant: 'destructive' });
        return;
      }
      const made = res.created ?? [];
      const short = res.uncovered ?? [];
      // Say when a supplier minimum changed the quantity. Silently buying more than the operator
      // asked for is the half of MOQ enforcement that has to be visible (#332 step 2).
      const rounded = res.rounded ?? [];
      if (made.length === 0) {
        toast({ title: 'Nothing to order', description: res.message });
      } else {
        toast({
          title: made.length === 1 ? 'Purchase order drafted' : `${made.length} purchase orders drafted`,
          description: made.map((c) => `${c.supplier_name ?? 'Supplier'} · ${formatMoney(c.total, c.currency)}`).join(' · ')
            + (short.length > 0 ? ` — ${countOf(short.length, 'line has', 'lines have')} no supplier and were left out.` : ''),
        });
        if (rounded.length > 0) {
          toast({
            title: rounded.length === 1 ? 'One quantity raised to a supplier minimum' : `${rounded.length} quantities raised to supplier minimums`,
            description: rounded
              .map((r) => `${r.description ?? 'Line'}: ${r.quantity_requested} → ${r.quantity_ordered} (min ${r.moq})`)
              .join(' · '),
          });
        }
      }
      onChanged();
    } catch (err: any) { toast({ title: 'Could not raise the order', description: err?.message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  // Hand the PO off in-app: a draft sales order materializes in the supplier's claimed
  // workspace and their admins are notified. Their confirm/fulfil rounds back onto this PO.
  const sendToSupplierInApp = async () => {
    if (!order) return;
    setSaving(true);
    try {
      await ordersService.handoffToSupplier(order.id);
      await load(order.id); onChanged();
      toast({
        title: 'Sent in-app',
        description: `A draft sales order is waiting in ${handoff?.supplierWorkspaceName ?? 'the supplier'}'s workspace. You'll see their acknowledgement here.`,
      });
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  // Email the purchase order to the supplier (PDF), mark it placed.
  const sendToSupplier = async () => {
    if (!order) return;
    if (!order.supplier_company_id && !order.supplier_contact_id) {
      toast({ title: 'No supplier', description: 'This purchase order has no supplier set.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke('generate-purchase-sheet-pdf', {
        body: { order_id: order.id, send: true },
      });
      if (error) {
        if (await handleEmailSendError(error, { workspaceId: order.workspace_id, feature: 'purchase order' })) return;
        throw new Error(await edgeErrorMessage(error, 'Failed to send purchase order'));
      }
      if (!data?.success) throw new Error(data?.error || 'Failed to send purchase order');
      await load(order.id); onChanged();
      toast({
        title: 'Sent to supplier',
        description: data.recipient ? `Purchase order emailed to ${data.recipient}.` : 'Purchase order generated.',
      });
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  // Margin, cost columns and the cash strip are SALES concepts. A purchase order has no margin
  // (its price is its cost) and no money-in half, so everything derived from those is hidden
  // rather than rendered as a permanent zero.
  const isSalesOrder = order?.order_type === 'sales';

  /** Which cover this line reports — `activeCover` decides, here and in the Warranties tab alike. */
  const lineWarranty = useCallback(
    (it: OrderItem) => activeCover(lineAssets.get(it.id)?.warranties),
    [lineAssets],
  );
  /**
   * Deliveries do nothing on a draft or cancelled order.
   *
   * deliver_order_line writes quantity_delivered but explicitly skips stock movement and status
   * recomputation for those statuses, so the editor happily turned a line green with no ledger
   * row and no stock change behind it.
   */
  const deliveryLocked = order?.status === 'draft' || order?.status === 'cancelled';
  /**
   * Order margin = SUM(net_value - unit_cost x qty). ONE definition.
   *
   * `net_value` is the POST-discount line revenue the invoice is built from, and the per-line
   * Profit column below reads the same field, so the column always sums to this total. Never
   * substitute `unit_price` — it is stored PRE-discount, and on any discounted order the two
   * stop agreeing.
   */
  const anyCost = items.some((it) => it.unit_cost != null);
  /**
   * Does the order's costing agree with what has been booked against it? The rules live in
   * `orderCostAudit` so this panel and its guard test cannot answer differently.
   *
   * Cheap to compute and it needs both halves in scope at once, which is only true here: the lines
   * carry the costing the margin is built from, `fin.supplierBills` carries the payables. Nothing
   * downstream can compare them, because each half is individually valid.
   */
  const costFindings = useMemo(() => {
    if (!order || order.order_type !== 'sales') return [];
    return auditOrderCosts({
      lines: items.map((it) => ({
        supplier_company_id: it.supplier_company_id ?? null,
        quantity: it.quantity, unit_cost: it.unit_cost, vat_percent: it.vat_percent,
        net_value: it.net_value, line_total: it.line_total, description: it.description,
      })),
      bills: (fin?.supplierBills ?? []).map((b) => ({
        id: b.id, supplier_company_id: b.supplier_company_id ?? null,
        total: b.total, amount_due: b.amount_due, status: b.status,
        supplier_label: b.supplier_name ?? null,
      })),
      supplierNames,
    });
  }, [order, items, fin?.supplierBills, supplierNames]);

  const orderMargin = order && anyCost
    ? items.reduce((a, it) => a + (Number(it.net_value) || 0) - ((Number(it.unit_cost) || 0) * (Number(it.quantity) || 0)), 0)
    : null;
  // Total discount given vs the catalog list price (shown once at the bottom, not per line).
  const discountTotal = order
    ? items.reduce((a, it) => {
        const list = it.product_id ? listPrices.get(it.product_id) : undefined;
        return list && list > Number(it.unit_price) ? a + (list - Number(it.unit_price)) * Number(it.quantity) : a;
      }, 0)
    : 0;
  // Explicit order-level discount the operator entered = original line net (price × qty, pre-discount)
  // minus the stored (post-discount) subtotal_net. Shown as its own line so net < price×qty is explained.
  const orderDiscountAmount = order
    ? Math.round((items.reduce((a, it) => a + (Number(it.unit_price) || 0) * (Number(it.quantity) || 0), 0) - Number(order.subtotal_net)) * 100) / 100
    : 0;
  // READ the derived value; never recompute it. `get_order_settlements` already returns
  // `outstanding`, direction-resolved. Recomputing `total - settled` here is the exact bug
  // moneyDerivation.test.ts exists to prevent — and naming the local helper something else
  // (`orderSettled`) is enough to slip past that guard, so do not.
  const outstanding = fin?.outstanding ?? 0;
  // B2B issues an invoice, a consumer a retail receipt. Derived from the buyer's VAT identity via
  // the SHARED rule — never from `customer_company_id`, which calls a sole trader (a contact
  // carrying an ΑΦΜ) retail and proposes an ΑΛΠ to a business.
  const salesDocKind: SalesDocumentKind = salesDocumentKindFor(buyerIdentity);
  /** Every money-in on this order, newest first. */
  const moneyIns = useMemo(
    () => [...(fin?.payments ?? []).filter((p) => p.direction === 'in')].sort((a, b) => (a.paid_at < b.paid_at ? 1 : -1)),
    [fin],
  );
  const latestMoneyIn = moneyIns[0] ?? null;

  /** The documents an order can produce, offered as a choice rather than as one derived button. */
  const invoiceBlocked = salesDocKind === 'receipt';
  const canIssueSalesDoc = order?.order_type === 'sales' && order.status !== 'cancelled' && !!fin && liveInvoices.every((i) => i.status === 'credit_noted');
  const sendBackToStore = async (invoiceId: string) => {
    setSendingBack(invoiceId);
    try {
      const r = await sendDocumentToStore(invoiceId);
      toast({ title: `Sent to ${r.platform}`, description: `${r.number} is now on the upstream order.` });
    } catch (err) {
      toast({
        title: 'The store did not accept it',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setSendingBack(null);
    }
  };

  const salesDocumentItems = (
    <>
      {canIssueSalesDoc && (
        <>
          <DropdownMenuSeparator />
          <MenuGroup>Fiscal document · myDATA</MenuGroup>
          <DropdownMenuItem
            disabled={saving || invoiceBlocked}
            onClick={() => void createSalesDocument('invoice')}
            title={invoiceBlocked
              ? salesDocumentKindReason(buyerIdentity)
              : `Τιμολόγιο (1.1). ${salesDocumentKindReason(buyerIdentity)}`}>
            <FileText className="h-3.5 w-3.5 mr-2" />
            <span className="flex-1">Invoice <span className="text-muted-foreground">· τιμολόγιο</span></span>
            {salesDocKind === 'invoice' && <CheckCircle2 className="h-3 w-3 text-foreground" />}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={saving}
            onClick={() => void createSalesDocument('receipt')}
            title={salesDocKind === 'invoice'
              ? 'ΑΛΠ (11.1). This buyer has a VAT number — a retail receipt is legal but they cannot deduct the VAT.'
              : `ΑΛΠ (11.1). ${salesDocumentKindReason(buyerIdentity)}`}>
            <Receipt className="h-3.5 w-3.5 mr-2" />
            <span className="flex-1">Retail Receipt <span className="text-muted-foreground">· ΑΛΠ</span></span>
            {salesDocKind === 'receipt' && <CheckCircle2 className="h-3 w-3 text-foreground" />}
          </DropdownMenuItem>
        </>
      )}
      {latestMoneyIn && (
        <>
          <DropdownMenuSeparator />
          <MenuGroup>Proof of payment</MenuGroup>
          <DropdownMenuItem
            disabled={saving}
            onClick={() => { if (moneyIns.length > 1) { setActiveTab('payments'); return; } void createPaymentReceipt(); }}
            title={moneyIns.length > 1
              ? 'Proof that money was received. It is issued against ONE payment and this order has taken several — pick the one it covers on the Payments tab.'
              : 'Proof that the money was received. Not a sales document and never transmitted to myDATA.'}>
            <Banknote className="h-3.5 w-3.5 mr-2 text-foreground" />
            <span className="flex-1">Payment Receipt <span className="text-muted-foreground">· εισπράξεως</span></span>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
  // The Actions menu's fulfilment band. Hoisted out of the JSX so the band's HEADING can be
  // suppressed when every entry under it is hidden — a purchase order that is already handed off,
  // fulfilled and paired leaves it empty, and a heading over nothing reads as a broken menu.
  const canSendInApp = order?.order_type === 'purchase' && !!handoff?.available && !order.paired_order_id;
  const canEmailSupplier = order?.order_type === 'purchase' && !order.paired_order_id;
  const canReceiveIntoWarehouse = order?.order_type === 'purchase' && order.status !== 'fulfilled' && order.status !== 'cancelled';
  const canCoverShortfall = order?.order_type === 'sales' && (order.status === 'confirmed' || order.status === 'partially_fulfilled');
  const canOpenDispatch = order?.order_type === 'sales';
  // The invoice a credit note can be raised against: issued (never a draft — the credit-note
  // picker excludes drafts, which is how that dialog used to open empty with no explanation)
  // and not already fully credited.
  const [receiving, setReceiving] = useState(false);
  const [shipping, setShipping] = useState(false);
  const linesToShip = items
    .map((i) => ({ product_id: i.product_id ?? null, description: i.description ?? 'Item', quantity: Number(i.quantity ?? 0) - Number(i.quantity_shipped ?? 0) }))
    .filter((l) => l.quantity > 0);
  const canCreateDeliveryNote = order?.order_type === 'sales' && !['draft', 'cancelled'].includes(order.status) && linesToShip.length > 0;
  /** One draft per order at a time: a second press opens the one already waiting. */
  const createDeliveryNote = async () => {
    if (!order) return;
    try {
      const draft = await deliveryNotesService.openDraftForOrder(order.id);
      if (draft) navigate(`${FINANCE_BASE}/delivery-notes/${draft}`);
      else setShipping(true);
    } catch (err) {
      toast({ title: 'Could not check the delivery notes', description: getErrorMessage(err), variant: 'destructive' });
    }
  };
  const creditableInvoiceId = order?.order_type === 'sales'
    ? (fin?.invoices ?? []).find((i: { id: string; status?: string }) =>
        i.status && !['draft', 'void', 'credit_noted'].includes(i.status))?.id ?? null
    : null;
  const canMarkCompleted = !!order && order.status !== 'fulfilled' && order.status !== 'cancelled';
  const hasFulfilmentActions = canSendInApp || canEmailSupplier || canReceiveIntoWarehouse
    || canCoverShortfall || canOpenDispatch || canMarkCompleted;

  // Remaining owed per supplier → drives per-line "Mark paid" visibility: once a line's supplier is
  // fully settled, its "Mark paid" button hides (nothing left to pay).
  const supplierOwedById = new Map(supExposure.map((s) => [s.supplier_company_id, supplierOwedAfterCover(s).owed]));

  /** Cash paid to suppliers FOR this sale that is tagged to the purchase order raised to cover it. */
  /**
   * Cash paid on the covering orders. `null` settlements are EXCLUDED and flagged rather than
   * counted as 0 (#351 A3) — a covering PO whose settlement we could not read would otherwise
   * make "net cash" look better than it is.
   */
  const coverPaid = coveredBy.reduce((a, c) => a + (c.settled ?? 0), 0);
  const coverSettlementUnknown = coveredBy.some((c) => c.settled == null);

  // The CRM record this order is with — same derivation the name fetch used.
  const party = order ? orderPartyRef(order) : null;
  // Derived, not the cached column: it sits beside the outstanding figure and must agree with it.
  const payStatus = fin?.payment_status ?? order?.payment_status ?? 'unpaid';
  return {
    orderId, categories, open, onClose, onChanged, onOpenOrder, uid, toast, realEstate, navigate,
    financeBase, connectEmailGate, loading, loadFailed, order, items, fin, saving, setSaving,
    bankAccounts, expenseOpen, setExpenseOpen, sendingBack, expensePrefill, setExpensePrefill,
    linkExpenseOpen, setLinkExpenseOpen, proformaOpen, setProformaOpen, proformaLines, paymentsExpenseId,
    setPaymentsExpenseId, payInOpen, setPayInOpen, editing, setEditing, addingLines, editItems,
    setEditItems, priceLookupLine, setPriceLookupLine, supplierNames, supplierPick, setSupplierPick,
    stockPick, setStockPick, lineEdit, setLineEdit, linePurchases, deliveredEdit, setDeliveredEdit,
    deliveredValue, vatExemptPick, setVatExemptPick, buyerVat, partyVatExemption, sellerCountry,
    lineItemTypes, lineAssets, lineAssetsFailed, certificateAsset, setCertificateAsset, warrantyPick,
    setWarrantyPick, productNames, supExposure, supExposureFailed, payAudit, payAuditFailed,
    showPayAudit, setShowPayAudit, match, handoff, profitPos, profitAllocs, allocateOpen,
    setAllocateOpen, partyName, load, loadProfit, undoAllocation, DERIVED_ORDER_STATUSES, changeStatus,
    saveMeta, filedUnder, filingKind, filingValue, fileOrderUnder, changeFilingKind, sourceQuoteNumber,
    setReloadCovers, coveredBy, coverSuggestions, orderTabs, setActiveTab, currentTab, covers,
    supplierOwedAfterCover, coversValue, linkToCustomer, setLineDelivered, setLineSupplier,
    setLineVatExemption, setLineStock, openLinePayment, orderSupplierPrefill, openPaySupplier, editable,
    soldLockedReason, linesEditable, pnlExcluded, togglePnlExclusion, draftInvoice, draftDiffers,
    draftIsFree, canAddLines, cancellable, markAllDelivered, startAddLines, updateDraftFromOrder,
    startEdit, setEditItem, saveItems, createSalesDocument, receiveWarehouse, reorder, setReorder,
    saveTemplateOpen, setSaveTemplateOpen, startReorder, coverShortfall, sendToSupplierInApp,
    sendToSupplier, isSalesOrder, lineWarranty, deliveryLocked, costFindings, orderMargin, discountTotal,
    orderDiscountAmount, outstanding, salesDocKind, latestMoneyIn, canIssueSalesDoc, sendBackToStore,
    salesDocumentItems, canSendInApp, canEmailSupplier, canReceiveIntoWarehouse, canCoverShortfall,
    canOpenDispatch, receiving, setReceiving, shipping, setShipping, linesToShip, canCreateDeliveryNote, createDeliveryNote, creditableInvoiceId, canMarkCompleted,
    hasFulfilmentActions, supplierOwedById, coverPaid, coverSettlementUnknown, party, payStatus,
  };
}

export type OrderDetail = ReturnType<typeof useOrderDetail>;
