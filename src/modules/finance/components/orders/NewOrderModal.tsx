import { countOf } from '@/utils/countOf';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { round2 as r2, parseDecimal } from '@/utils/decimal';
import { vatOf } from '@/modules/finance/lib/vatMath';
import { Loader2, Plus, Trash2, Search, PackageCheck } from 'lucide-react';
import { useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Button } from '@/components/core/ui/button';
import { LineIdentityPicker } from '@/components/business/lines/LineIdentityPicker';
import { variantKey } from '@/services/lineIdentityRules';
import { lineIdentityService } from '@/services/lineIdentityService';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';
import { MarginAuthorityNotice } from '@/modules/finance/components/MarginAuthorityNotice';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import {
  formatMoney, financeService, VAT_CATEGORIES, type PaymentMethod,
} from '@/modules/finance/services/financeService';
import type { FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { OrderLinkPicker } from '@/modules/finance/components/OrderLinkPicker';
import { useEntitlements } from '@/hooks/useEntitlements';
import { PaidFromSelect } from '@/modules/finance/components/PaidFromSelect';
import { linkOrderToDocument } from '@/modules/finance/utils/inboundToOrder';
import { MoneyInput } from '@/components/core/ui/money-input';
import {
  ordersService, type OrderType, type OrderStatus, type OrderLinkTarget,
} from '@/modules/finance/services/ordersService';
import { configuredOptionsLabel } from '@/modules/finance/invoice-templates/configuredOptions';
import {
  pctOf, UNIT_OPTIONS, variantUnitCode, type Line, blankLine,
} from '@/modules/finance/components/orders/orderShared';

const DISCOUNT_RULE_LABEL = { first_order: 'First Order', payment_terms: 'Payment Terms', bundle: 'Bought Together' } as const;

type Party = { type: 'company' | 'contact'; id: string; name: string; vat?: string | null; sub?: string | null };

export const NewOrderModal: React.FC<{
  workspaceId: string;
  /** When the modal is opened from inside a CRM party, that party is pre-selected and locked. */
  lockedCompanyId?: string;
  lockedContactId?: string;
  initialProject?: { id: string; name: string };
  /** Chosen from the New-order dropdown: sell vs buy + draft (pre-order) vs confirmed. */
  preset: { orderType: OrderType; draft: boolean };
  /**
   * Seed the form from a document that already describes the order — today a myDATA received
   * document, whose lines ARE what the supplier says we bought.
   */
  prefill?: {
    currency?: string | null;
    notes?: string | null;
    /** `original_unit_price`/`original_unit_cost` (set when re-ordering) let the form offer the
     *  source order's figures back — the one thing the old separate "Duplicate order" action did. */
    lines?: Array<Partial<Line> & { description: string; original_unit_price?: number; original_unit_cost?: number | null }>;
    /** Lock the figures to the source document (see above). */
    fromDocument?: boolean;
    /** Source myDATA document — its AI line→stock matches pre-select the product pickers. */
    inboundDocumentId?: string;
    customFields?: Record<string, unknown>;
  };
  categories: FinanceCategory[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Receives the new order's id, so a caller can link it to the record it came from. */
  onCreated: (orderId: string) => void;
}> = ({ workspaceId, lockedCompanyId, lockedContactId, initialProject, preset, prefill, categories, open, onOpenChange, onCreated }) => {
  const { toast } = useToast();
  // Properties are only offered where the workspace runs the real-estate module.
  const { isModuleAvailable } = useEntitlements();
  const realEstate = isModuleAvailable('real-estate');
  const [busy, setBusy] = useState(false);
  const orderType = preset.orderType;
  const [party, setParty] = useState<Party | null>(null);
  const [partySearch, setPartySearch] = useState('');
  const [partyOpts, setPartyOpts] = useState<Party[]>([]);
  const [items, setItems] = useState<Line[]>([blankLine()]);
  // Per-line product lookup — the Description field IS a catalog search.
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [lineProdOpts, setLineProdOpts] = useState<Array<{ id: string; name: string; free?: number | null; outsideCatalog?: boolean }>>([]);
  // What this order is FOR — a project, a customer (new or existing order), or an existing order of
  // the same kind to merge into. One field; `save` resolves it.
  const [link, setLink] = useState<OrderLinkTarget>({ kind: 'none' });
  const [currency, setCurrency] = useState('EUR');
  const [categoryId, setCategoryId] = useState('none');
  const [expectedDate, setExpectedDate] = useState('');
  // Order note from whoever places the order (e.g. delivery/pickup instructions). Prints on the
  // invoice + payment receipt and is visible on the order in the backend.
  const [notes, setNotes] = useState('');
  // Order-level discount off the net — a % or a flat cash amount (applied proportionally so VAT stays exact).
  const [discountType, setDiscountType] = useState<'percent' | 'amount'>('percent');
  const [discountValue, setDiscountValue] = useState('');
  const [discountTyped, setDiscountTyped] = useState(false);
  const [discountRule, setDiscountRule] = useState<keyof typeof DISCOUNT_RULE_LABEL | null>(null);

  // Seeded from a supplier's document: its figures are evidence, so they are shown, not edited.
  const locked = !!prefill?.fromDocument;
  /** Re-order pricing: today's resolved prices (default) or the ones the source order carried.
   *  One control, not a separate "Duplicate order" menu item. */
  const [pricingMode, setPricingMode] = useState<'today' | 'original'>('today');
  const repricedLines = useMemo(
    () => (prefill?.lines ?? []).filter((l) => l.original_unit_price != null && Math.abs(Number(l.unit_price ?? 0) - Number(l.original_unit_price)) > 0.005),
    [prefill?.lines],
  );
  /**
   * Stable signature of the prefill's CONTENT, used as the reset effect's dependency.
   *
   * Both call sites pass an inline object literal, so `prefill` itself is a new reference on every
   * parent render — depending on it made the form reset while the operator was typing in it.
   */
  const prefillKey = useMemo(
    () => (prefill ? JSON.stringify({
      c: prefill.currency ?? null,
      n: prefill.notes ?? null,
      d: prefill.fromDocument ?? false,
      i: prefill.inboundDocumentId ?? null,
      l: (prefill.lines ?? []).map((l) => [l.description, l.product_id ?? null, l.quantity ?? null, l.unit_price ?? null, l.unit_cost ?? null]),
    }) : ''),
    [prefill],
  );
  const applyPricingMode = (mode: 'today' | 'original') => {
    setPricingMode(mode);
    const src = prefill?.lines ?? [];
    // Matched on a STABLE key, not array index. The re-order form allows add and remove, so after
    // deleting or inserting a line the index mapping wrote the wrong source line's price and cost
    // onto every line below it — under an affordance that promises the original figures.
    const keyOf = (l: { product_id?: string | null; description?: string }) =>
      `${l.product_id ?? ''}::${(l.description ?? '').trim().toLowerCase()}`;
    const byKey = new Map<string, typeof src[number]>();
    for (const sl of src) if (!byKey.has(keyOf(sl))) byKey.set(keyOf(sl), sl);
    setItems((ls) => ls.map((l) => {
      const s = byKey.get(keyOf(l));
      if (!s || s.original_unit_price == null) return l;
      return mode === 'original'
        ? { ...l, unit_price: Number(s.original_unit_price), unit_cost: s.original_unit_cost ?? l.unit_cost }
        : { ...l, unit_price: Number(s.unit_price ?? l.unit_price), unit_cost: s.unit_cost ?? l.unit_cost };
    }));
  };
  /** Locked mode searches the catalog from its own box, since the description is no longer typed. */
  const [linkSearch, setLinkSearch] = useState('');
  /** Catalog name per linked line — the line keeps the SUPPLIER's wording, so the match is shown
   *  alongside it rather than replacing it. */
  const [linkedNames, setLinkedNames] = useState<Record<number, string>>({});
  // Goods on a received document have already arrived, so receiving is the default, not an
  // afterthought — otherwise the order exists and the stock silently doesn't.
  const [warehouses, setWarehouses] = useState<Array<{ id: string; name: string; is_default: boolean }>>([]);
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [receiveNow, setReceiveNow] = useState(true);
  // A supplier's document is often already paid by the time it reaches the Inbox, so settling it
  // is a tick on the form that books it — not a second trip through a second dialog. Same shape
  // as NewExpenseDialog's "Paid now": OFF leaves an open payable in AP.
  const [paidNow, setPaidNow] = useState(false);
  const [payBankAccountId, setPayBankAccountId] = useState<string>('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');

  const isSales = orderType === 'sales';
  // Sales orders are income, purchase orders are expense — offer the matching category kinds.
  const catOptions = categories.filter((c) => c.kind === (isSales ? 'income' : 'expense') || c.kind === 'both');

  // A received document is not always a purchase of its own: freight, customs and an installer are
  // costs OF a purchase already recorded. Those get booked ON that order — one field decides which
  // it is, instead of a second menu entry the operator has to know about before opening this form.
  // Only offered where the answer can actually be written: the expense lives on the document.
  const costOfPossible = locked && !isSales && !!prefill?.inboundDocumentId;
  const attachingToOrder = link.kind === 'cost_of_order';

  // A merge target was found FOR a specific party and currency. Change either and it is no longer a
  // legal target — the RPC would reject it on save, but silently keeping a stale chip on screen
  // would make that look like a bug rather than the consequence of the edit.
  useEffect(() => {
    setLink((cur) => (cur.kind === 'merge_order' ? { kind: 'none' } : cur));
  }, [party?.id, party?.type, currency]);

  useEffect(() => {
    if (!open) return;
    setParty(null); setPartySearch(''); setPartyOpts([]); setActiveLine(null); setLineProdOpts([]);
    setLink(initialProject ? { kind: 'project', projectId: initialProject.id, label: initialProject.name } : { kind: 'none' }); setCurrency('EUR');
    setCategoryId('none'); setExpectedDate('');
    setDiscountType('percent'); setDiscountValue(''); setDiscountTyped(false); setDiscountRule(null);
    setCurrency(prefill?.currency || 'EUR');
    setNotes(prefill?.notes || '');
    setItems(prefill?.lines?.length
      ? prefill.lines.map((l) => ({ ...blankLine(), ...l }))
      : [blankLine()]);
    setPricingMode('today');
    setLinkSearch(''); setLinkedNames({}); setReceiveNow(true); setWarehouseId('');
    setPaidNow(false); setPayBankAccountId(''); setPayMethod('bank_transfer');

    // Where the goods land. Only purchase orders stock anything, so don't ask on a sales order.
    if (!isSales) {
      void supabase.from('warehouses').select('id, name, is_default')
        .eq('workspace_id', workspaceId).order('is_default', { ascending: false }).order('name')
        .then(({ data }) => {
          const rows = (data ?? []) as Array<{ id: string; name: string; is_default: boolean }>;
          setWarehouses(rows);
          setWarehouseId(rows.find((w) => w.is_default)?.id ?? rows[0]?.id ?? '');
        });
    }

    // Pre-link each supplier line to stock we already carry. This reuses the matches the inbound
    // sync already produced (`warehouse_pending_items`, matched by `match_pending_items_for_document`)
    // rather than running a second, differently-behaved matcher here.
    const docId = prefill?.inboundDocumentId;
    if (docId) {
      void supabase.from('warehouse_pending_items')
        .select('line_index, matched_product_id, name')
        .eq('inbound_document_id', docId)
        .not('matched_product_id', 'is', null)
        .then(({ data }) => {
          const rows = (data ?? []) as Array<{ line_index: number; matched_product_id: string; name: string | null }>;
          if (rows.length === 0) return;
          setItems((ls) => ls.map((l, i) => {
            const m = rows.find((r) => r.line_index === i);
            return m ? { ...l, product_id: m.matched_product_id } : l;
          }));
          setLinkedNames(Object.fromEntries(rows.map((r) => [r.line_index, r.name ?? 'Matched product'])));
        });
    }
    // Opened from inside a CRM party → that party IS the order's party (customer for a sales
    // order, supplier for a purchase order). Pre-select + lock it so the user isn't re-searching.
    if (lockedCompanyId) {
      void supabase.from('crm_companies').select('id, name, vat_number, email').eq('id', lockedCompanyId).maybeSingle()
        .then(({ data }) => {
          if (!data) return;
          setParty({ type: 'company', id: data.id, name: data.name, vat: data.vat_number,
            sub: [data.vat_number ? `VAT ${data.vat_number}` : null, data.email, 'Company'].filter(Boolean).join(' · ') });
        });
    } else if (lockedContactId) {
      void supabase.from('crm_contacts').select('id, name, vat_number, email').eq('id', lockedContactId).maybeSingle()
        .then(({ data }) => {
          if (!data) return;
          setParty({ type: 'contact', id: data.id, name: data.name, vat: data.vat_number,
            sub: [data.vat_number ? `VAT ${data.vat_number}` : null, data.email, 'Contact'].filter(Boolean).join(' · ') });
        });
    }
    // `prefill` is passed as an INLINE OBJECT LITERAL at both call sites, so its identity changes
    // on every render of the parent — any re-render of OrderDetailDialog while this form was open
    // re-ran the reset and silently wiped items, currency, notes, category, expected date, pricing
    // mode and every catalog link. Keyed on a stable signature of the prefill's CONTENT instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockedCompanyId, lockedContactId, prefillKey, isSales, workspaceId]);

  // CRM party search — by name, VAT, or email (companies + contacts).
  useEffect(() => {
    if (!open) return;
    const term = partySearch.trim();
    if (term.length < 2) { setPartyOpts([]); return; }
    const like = foldedLike(term);
    const t = setTimeout(async () => {
      // Same role and workspace filters the per-LINE SupplierPickerDialog applies (and tells the
      // user about). Without them a purchase order could be raised against a company the line-level
      // picker then refuses to offer — the on-screen rule contradicting itself — and the search
      // reached across every workspace's CRM.
      let companyQ = supabase.from('crm_companies').select('id, name, vat_number, email')
        .eq('workspace_id', workspaceId)
        .ilike(CRM_SEARCH_COLUMN, like).limit(8);
      let contactQ = supabase.from('crm_contacts').select('id, name, vat_number, email')
        .eq('workspace_id', workspaceId)
        .ilike(CRM_SEARCH_COLUMN, like).limit(8);
      if (!isSales) {
        companyQ = companyQ.eq('is_supplier', true);
        contactQ = contactQ.eq('is_supplier', true);
      }
      const [c, p] = await Promise.all([companyQ, contactQ]);
      // A contact attached to a company is that company's person: the order will be booked to the
      // COMPANY (financeService.resolveBillingParty). Say so on the option, because the picker
      // otherwise offers "ΚΩΣΤΑΣ" and "ΚΑΡΕΛΗΣ" as two unrelated parties and the operator has no way
      // to know the first one lands on the second one's account.
      const contactRows = (p.data ?? []) as any[];
      const rollup = new Map<string, string>();
      if (contactRows.length) {
        const { data: links } = await supabase.from('crm_company_contacts')
          .select('contact_id, company_id, is_primary, created_at')
          .in('contact_id', contactRows.map((r) => r.id))
          .order('is_primary', { ascending: false }).order('created_at', { ascending: true });
        const firstLink = new Map<string, string>();
        for (const l of (links ?? []) as any[]) if (!firstLink.has(l.contact_id)) firstLink.set(l.contact_id, l.company_id);
        if (firstLink.size) {
          const { data: cos } = await supabase.from('crm_companies')
            .select('id, name').in('id', [...new Set(firstLink.values())]);
          const nameById = new Map(((cos ?? []) as any[]).map((r) => [r.id, r.name as string]));
          for (const [contactId, companyId] of firstLink) {
            const nm = nameById.get(companyId);
            if (nm) rollup.set(contactId, nm);
          }
        }
      }
      const opts: Party[] = [];
      for (const r of (c.data ?? []) as any[]) opts.push({ type: 'company', id: r.id, name: r.name, vat: r.vat_number, sub: [r.vat_number ? `VAT ${r.vat_number}` : null, r.email, 'Company'].filter(Boolean).join(' · ') });
      for (const r of contactRows) {
        const via = rollup.get(r.id);
        opts.push({ type: 'contact', id: r.id, name: r.name, vat: r.vat_number,
          sub: [r.vat_number ? `VAT ${r.vat_number}` : null, r.email, via ? `Contact → billed to ${via}` : 'Contact'].filter(Boolean).join(' · ') });
      }
      setPartyOpts(opts);
    }, 200);
    return () => clearTimeout(t);
  }, [partySearch, open, isSales, workspaceId]);

  // Per-line product lookup — typing in a line's Description searches the catalog.
  useEffect(() => {
    if (!open || activeLine === null) return;
    // Locked lines aren't typed into — the supplier's wording stays put — so the search term
    // comes from the line's own "link a product" box instead of its description.
    const term = (locked ? linkSearch : (items[activeLine]?.description ?? '')).trim();
    if (term.length < 2) { setLineProdOpts([]); return; }
    const t = setTimeout(async () => {
      // Scope to the party's OWN catalog when the order is for a company: `brand_company_id` is
      // the single source of truth for "this company supplies this product" (ingestion stamps it
      // via resolve_brand_company; it is what the supplier's Products tab lists). Ordering from a
      // supplier should search what THEY supply, not the whole catalog.
      // Also workspace-scoped — this query had no workspace filter at all and leaned entirely on
      // RLS to avoid offering another tenant's products.
      let q = supabase.from('products').select('id, name')
        .eq('workspace_id', workspaceId)
        .ilike('name', `%${term}%`)
        .limit(8);
      if (party?.type === 'company') q = q.eq('brand_company_id', party.id);
      let { data } = await q;
      let outsideCatalog = false;
      // If they have nothing marked under them, don't strand the operator with an empty box —
      // widen to the workspace catalog and SAY the result isn't theirs. Scoping should focus the
      // search, not make a line impossible to add for a supplier whose catalog isn't stamped yet.
      if (party?.type === 'company' && (data ?? []).length === 0) {
        const wide = await supabase.from('products').select('id, name')
          .eq('workspace_id', workspaceId).ilike('name', `%${term}%`).limit(8);
        data = wide.data;
        outsideCatalog = (data ?? []).length > 0;
      }
      const prods = (data ?? []).map((p: any) => ({ ...p, outsideCatalog })) as Array<{ id: string; name: string; outsideCatalog?: boolean }>;
      // Surface free stock (on-hand − reserved) per result so availability is visible before picking.
      let freeByProduct = new Map<string, number>();
      if (isSales && prods.length) {
        const { data: wi } = await supabase.from('warehouse_items')
          .select('product_id, qty_on_hand, qty_reserved')
          .eq('workspace_id', workspaceId).in('product_id', prods.map((p) => p.id));
        for (const r of (wi ?? []) as any[]) {
          if (!r.product_id) continue;
          const free = (Number(r.qty_on_hand) || 0) - (Number(r.qty_reserved) || 0);
          freeByProduct.set(r.product_id, (freeByProduct.get(r.product_id) ?? 0) + free);
        }
      }
      setLineProdOpts(prods.map((p) => ({ ...p, free: isSales ? (freeByProduct.get(p.id) ?? 0) : null })));
    }, 200);
    return () => clearTimeout(t);
    // Depends on the DESCRIPTION of the active line, not on the whole `items` array.
    // `setItem` replaces the array on every field edit, so depending on `items` re-ran this on
    // every keystroke in quantity, price, cost, unit or VAT — each run issuing 1–3 Supabase
    // queries (products, the widened products retry, warehouse_items) for a search term that had
    // not changed. Editing a quantity should not search the catalog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLine, items[activeLine ?? -1]?.description, open, isSales, workspaceId, party?.type, party?.id, locked, linkSearch]);

  const setItem = (i: number, patch: Partial<Line>) => setItems((ls) => ls.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  const addLine = () => setItems((ls) => [...ls, blankLine()]);
  const removeLine = (i: number) => setItems((ls) => ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls);
  const pickProduct = async (i: number, p: { id: string; name: string }) => {
    if (locked) {
      // Link only. The document's description, quantity, price, unit and VAT are the supplier's
      // statement of what we bought — resolving catalog pricing over them would make the order
      // contradict its own evidence. All this needs to do is give the line a product_id so the
      // goods can reach the warehouse.
      setItem(i, { product_id: p.id });
      setLinkedNames((m) => ({ ...m, [i]: p.name }));
      setActiveLine(null); setLineProdOpts([]); setLinkSearch('');
      return;
    }
    setItem(i, { product_id: p.id, description: p.name });
    setLinkedNames((m) => ({ ...m, [i]: p.name }));
    setActiveLine(null); setLineProdOpts([]);
    // Customer-aware pricing: the resolver applies this customer's level/discount off retail
    // (sales) → unit price + cost + unit; purchase → cost as both. So the order reflects the
    // catalog and the customer's deal out of the box. All still editable.
    try {
      const line = items[i];
      const pr = await ordersService.resolveLinePricing({
        workspaceId, productId: p.id, orderType,
        companyId: party?.type === 'company' ? party.id : null,
        contactId: party?.type === 'contact' ? party.id : null,
        // A new product's quantity is in ITS unit of sale, not the blank line's placeholder.
        quantity: line?.quantity ?? 1, unit: null,
        // The identity already on the line decides which variant's price applies. Omitting it
        // priced every line as the base product, so a variant price could never win.
        selectedAttributes: line?.selected_attributes ?? null,
      });
      setItems((ls) => ls.map((l, idx) => {
        if (idx !== i) return l;
        const next: Line = { ...l, available: pr.available, supplier_company_id: pr.supplier_company_id, price_source: pr.discount_source };
        if (pr.unit_cost != null) next.unit_cost = pr.unit_cost;
        next.unit_code = pr.measurement_unit_code ?? '';
        if (pr.unit_price != null && (!l.unit_price || l.unit_price === 0)) {
          next.unit_price = pr.unit_price;
          next.price_auto = true;
        }
        return next;
      }));
    } catch { /* pricing is best-effort — line still works with manual cost/price */ }
  };

  /** Reprice catalog lines when the QUANTITY or UNIT changes — not only when a product is picked. */
  const repriceKey = items.map((l) => `${l.product_id ?? ''}:${l.quantity}:${l.unit_code}:${l.price_auto ? 1 : 0}:${variantKey(l.selected_attributes ?? {}) ?? ''}`).join('|');
  useEffect(() => {
    if (locked || orderType === 'purchase') return;
    const targets = items
      .map((l, idx) => ({ l, idx }))
      .filter(({ l }) => l.product_id && l.price_auto && (Number(l.quantity) || 0) > 0);
    if (targets.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      for (const { l, idx } of targets) {
        try {
          const pr = await ordersService.resolveLinePricing({
            workspaceId, productId: l.product_id as string, orderType,
            companyId: party?.type === 'company' ? party.id : null,
            contactId: party?.type === 'contact' ? party.id : null,
            quantity: Number(l.quantity), unit: l.unit_code,
            selectedAttributes: l.selected_attributes ?? null,
          });
          if (cancelled || pr.unit_price == null) continue;
          setItems((ls) => ls.map((row, j) => (
            // Re-check price_auto against CURRENT state: the operator may have typed into the
            // line while the request was in flight, and the resolver's answer is stale the
            // moment they do.
            j === idx && row.price_auto && row.product_id === l.product_id
              ? { ...row, unit_price: pr.unit_price as number, price_source: pr.discount_source }
              : row
          )));
        } catch { /* best-effort — the line keeps its current price */ }
      }
    }, 500);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repriceKey, locked, orderType, workspaceId, party?.id, party?.type]);

  const productIdsKey = [...new Set(items.map((l) => l.product_id).filter((id): id is string => !!id))].sort().join(',');
  useEffect(() => {
    if (!open || !isSales || locked || discountTyped || !party) return;
    let cancelled = false;
    financeService.getOrderRuleDiscount({
      workspaceId,
      companyId: party.type === 'company' ? party.id : null,
      contactId: party.type === 'contact' ? party.id : null,
      productIds: productIdsKey ? productIdsKey.split(',') : [],
    }).then(({ pct, rule }) => {
      if (cancelled) return;
      setDiscountType('percent');
      setDiscountValue(pct > 0 ? String(pct) : '');
      setDiscountRule(pct > 0 ? rule : null);
    }).catch((e) => {
      if (!cancelled) toast({ title: 'Could not check your discount rules', description: e?.message, variant: 'destructive' });
    });
    return () => { cancelled = true; };
  }, [open, isSales, locked, discountTyped, party, workspaceId, productIdsKey, toast]);

  const calc = items.map((l) => {
    const net = (Number(l.quantity) || 0) * (Number(l.unit_price) || 0);
    const vat = net * pctOf(l.vat_code) / 100;
    return { net, vat, gross: net + vat };
  });
  const rawNet = calc.reduce((a, c) => a + c.net, 0);
  // Order-level discount → an effective % applied uniformly to every line (a flat amount becomes an
  // equivalent %), so it allocates proportionally and VAT stays exact. Mirrors computeOrderLines().
  const dv = discountType && isSales ? (parseDecimal(discountValue) ?? 0) : 0;
  const effDiscountPct = dv <= 0 ? 0
    : discountType === 'percent' ? Math.min(100, Math.max(0, dv))
    : (rawNet > 0 ? Math.min(100, Math.max(0, (dv / rawNet) * 100)) : 0);
  const discCalc = items.map((l) => {
    const net = r2((Number(l.quantity) || 0) * (Number(l.unit_price) || 0) * (1 - effDiscountPct / 100));
    return { net, vat: vatOf(net, pctOf(l.vat_code)) };
  });
  const netTotal = r2(discCalc.reduce((a, c) => a + c.net, 0));
  const vatTotal = r2(discCalc.reduce((a, c) => a + c.vat, 0));
  const grossTotal = r2(netTotal + vatTotal);
  const discountAmount = r2(r2(rawNet) - netTotal);
  // Margin = revenue − cost across lines that carry a cost. null when no line has cost yet. The
  // discount reduces revenue, so it reduces margin by the same net amount.
  // Same definition the saved order uses: post-discount line net minus cost x qty. Subtracting
  // `discountAmount` from a PRE-discount margin produced the same number only when the discount
  // was order-level — with per-line discounts the figure quoted at creation changed once the order
  // was saved and reopened.
  const anyCost = items.some((l) => l.unit_cost != null);
  const marginTotal = anyCost
    ? r2(discCalc.reduce((a, c, i) => a + c.net - ((Number(items[i]?.unit_cost) || 0) * (Number(items[i]?.quantity) || 0)), 0))
    : null;

  // status: 'draft' = pre-order (not yet committed); 'confirmed' = a live order.
  const newCustomFields = useCreateFormCustomFields('order');
  const cfPrefillKey = JSON.stringify(prefill?.customFields ?? null);
  const applyCfPrefill = useRef(newCustomFields.prefill);
  applyCfPrefill.current = newCustomFields.prefill;
  useEffect(() => { if (open) applyCfPrefill.current(JSON.parse(cfPrefillKey)); }, [open, cfPrefillKey]);
  const save = async (status: OrderStatus) => {
    // ── A cost OF an order that already exists ───────────────────────────────────────────────
    // Nothing is created here: the document becomes an expense (or reuses the one it already
    // became) and that expense carries `order_id`. Handled before every other check because none
    // of them apply — no order is raised, so it needs no party, no lines and no stock. Raising one
    // anyway would invent a second purchase for a cost that already has one and double-count it.
    if (link.kind === 'cost_of_order' && prefill?.inboundDocumentId) {
      setBusy(true);
      try {
        const billId = await linkOrderToDocument({ id: prefill.inboundDocumentId }, link.orderId);
        let moneyNote: string | undefined;
        if (paidNow) {
          await financeService.paySupplierBill({
            workspaceId,
            supplierBillId: billId,
            amount: grossTotal,
            method: payMethod,
            paidAt: new Date().toISOString(),
            bankAccountId: payBankAccountId || null,
            categoryId: categoryId === 'none' ? null : categoryId,
          });
          moneyNote = 'Expense settled.';
        }
        toast({
          title: `Added to ${link.label}`,
          description: ['This cost now counts on that order.', moneyNote].filter(Boolean).join(' '),
        });
        onCreated(link.orderId);
      } catch (err: any) {
        toast({ title: 'Could not add it to the order', description: err?.message, variant: 'destructive' });
      } finally { setBusy(false); }
      return;
    }
    if (!party) { toast({ title: isSales ? 'Pick a customer' : 'Pick a supplier', variant: 'destructive' }); return; }
    const clean = items.filter((it) => it.description.trim() && (Number(it.quantity) || 0) > 0);
    if (clean.length === 0) { toast({ title: 'Add at least one product', variant: 'destructive' }); return; }
    const missingCf = newCustomFields.missing();
    if (missingCf.length) { toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' }); return; }
    const variantProblems = await lineIdentityService.problems(clean.map((it, i) => ({
      key: String(i), productId: it.product_id, attributes: it.selected_attributes, text: it.description,
    }))).catch((e: unknown) => [e instanceof Error ? e.message : 'Could not check colour and size']);
    if (variantProblems.length) {
      toast({ title: 'Choose the colour and size', description: variantProblems.join(' · '), variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      // A contact who belongs to a business is attributed to the BUSINESS (same as quotes/invoices).
      // Business rollup — see financeService.resolveBillingParty. A contact attached to a company
      // is that company's person, so the order is booked to the COMPANY. Exactly one of the pair
      // ends up set; a row holding both is double-counted by the party account views.
      const { companyId: coId, contactId: ctId } = await financeService.resolveBillingParty({
        companyId: party.type === 'company' ? party.id : null,
        contactId: party.type === 'contact' ? party.id : null,
      });
      const lineItems = clean.map((it) => ({
        product_id: it.product_id ?? null,
        description: it.description,
        quantity: Number(it.quantity) || 0,
        unit_price: Number(it.unit_price) || 0,
        // Purchase: what we pay the supplier IS our cost.
        unit_cost: isSales ? it.unit_cost : (Number(it.unit_price) || 0),
        supplier_company_id: it.supplier_company_id ?? null,
        measurement_unit_code: it.unit_code,
        // Which rung of the ladder priced this line. Evidence only — never read back to compute
        // money. Without it the "volume price applied" badge lived in React state alone, so the
        // moment the order saved there was no way to ask whether a configured break had ever
        // actually reached a document (#332).
        price_source: it.price_source ?? null,
        vat_percent: pctOf(it.vat_code),
        vat_category: parseInt(it.vat_code, 10) || undefined,
        // #347 phase 5 — carried into every branch below (create, merge, mirror-to-supplier),
        // because a purchase order raised to cover a sale must ask the supplier for the SAME
        // variant the customer chose.
        selected_attributes: it.selected_attributes ?? {},
        selected_size: it.selected_size ?? null,
        selected_color: it.selected_color ?? null,
      }));

      // MERGE is the one branch that creates nothing: the lines join an order that already exists,
      // so there is no new order to stock, invoice or notify about. It returns early rather than
      // falling through — a merge that also created an order would double-count the whole purchase.
      if (link.kind === 'merge_order') {
        const merged = await ordersService.appendItems({
          orderId: link.orderId, items: lineItems,
          expectOrderType: link.orderType, expectCurrency: currency,
        });
        if (!merged.ok) {
          toast({ title: 'Could not merge', description: merged.message, variant: 'destructive' });
          return;
        }
        toast({
          title: `Added to ${merged.order_number ?? 'the order'}`,
          description: `${countOf(merged.appended, 'line')} merged into the existing order.`,
        });
        onCreated(link.orderId);
        return;
      }

      // "For this customer" with no order yet: raise theirs FIRST, so the purchase can point at it.
      // Priced through the pricing resolver, not marked up by a number invented here.
      let coversOrderId: string | null = link.kind === 'sales_order' ? link.orderId : null;
      let linkNote: string | undefined;
      if (link.kind === 'customer') {
        // Same rollup as the party above: the picker offers companies AND contacts side by side,
        // and picking a company's person used to write a contact-only order that then appeared on
        // neither that person's page nor their company's.
        const buyer = await financeService.resolveBillingParty({
          companyId: link.party.party_type === 'company' ? link.party.id : null,
          contactId: link.party.party_type === 'contact' ? link.party.id : null,
        });
        const mirrored = await ordersService.mirrorLinesForSale({
          workspaceId, items: lineItems,
          companyId: buyer.companyId,
          contactId: buyer.contactId,
          // We are recording the purchase in the same breath, so who supplies the customer's
          // lines is not a question anyone should have to answer again on the sale.
          supplierCompanyId: !isSales ? coId : null,
        });
        coversOrderId = await ordersService.create({
          workspaceId,
          orderType: 'sales',
          status: 'draft',
          currency,
          customerCompanyId: buyer.companyId,
          customerContactId: buyer.contactId,
          notes: `Raised alongside a purchase for ${party.name}.`,
          items: mirrored.items,
        });
        linkNote = mirrored.unpriced.length
          ? `Customer order drafted — ${countOf(mirrored.unpriced.length, 'line')} had no catalog price and carry cost: ${mirrored.unpriced.slice(0, 3).join(', ')}.`
          : 'Customer order drafted at their selling price.';
      }

      const projectId = link.kind === 'project'
        ? link.projectId
        // A sales order already knows its project; inheriting it keeps the purchase reported under
        // the same job rather than floating unattributed. Same thing raise_cover_purchase_orders does.
        : (link.kind === 'sales_order' ? link.projectId : null);

      // Filing links — they answer "where does this show up", never "what does it cost". An order
      // won on a trip is what finally lets the expense card state a return next to its spend.
      const tripReportId = link.kind === 'trip' ? link.reportId : null;
      const propertyId = link.kind === 'property' ? link.propertyId : null;

      const orderId = await ordersService.create({
        workspaceId,
        orderType,
        status,
        currency,
        projectId,
        coversOrderId,
        tripReportId,
        propertyId,
        categoryId: categoryId === 'none' ? null : categoryId,
        expectedPaymentDate: expectedDate || null,
        discountType: isSales && dv > 0 ? discountType : null,
        discountValue: isSales && dv > 0 ? dv : 0,
        notes: notes.trim() || null,
        customerCompanyId: isSales ? coId : null,
        customerContactId: isSales ? ctId : null,
        supplierCompanyId: !isSales ? coId : null,
        supplierContactId: !isSales ? ctId : null,
        items: lineItems,
        customFields: newCustomFields.value,
      });
      // Bought for a sale that already existed: it has lines of its own that nothing mirrored, so
      // the supplier crosses by stamp instead. (The 'customer' branch above mirrored the lines and
      // carried the supplier with them, so there is nothing left to fill.) Best-effort — the order
      // is committed and must not report failure because a courtesy stamp did not land.
      if (coversOrderId && link.kind === 'sales_order') {
        await ordersService.stampLineSuppliersFromCover(coversOrderId).catch(() => 0);
      }
      // The goods on a received document already arrived, so stock them as part of creating the
      // order. Best-effort: a receipt failure must not lose the order that was just created —
      // it stays receivable from the order itself.
      let stockNote: string | undefined;
      if (locked && !isSales && receiveNow && status !== 'draft') {
        try {
          const { data: rec, error: recErr } = await supabase.rpc('receive_order_into_warehouse', {
            p_order: orderId, ...(warehouseId ? { p_warehouse: warehouseId } : {}),
          });
          if (recErr) throw recErr;
          const r = (rec ?? {}) as { received?: number; skipped?: number };
          stockNote = Number(r.skipped ?? 0) > 0
            ? `${countOf(r.received ?? 0, 'line')} stocked · ${r.skipped} skipped with no catalog product.`
            : `${countOf(r.received ?? 0, 'line')} added to stock.`;
        } catch (recErr: any) {
          stockNote = `Order saved, but receiving into the warehouse failed: ${recErr?.message ?? 'unknown error'}. Receive it from the order.`;
        }
      }
      // A document-seeded purchase is one act with three consequences: the ORDER records what was
      // bought, the EXPENSE records what is owed for it, and — if it is already settled — the
      // PAYMENT records the cash. All three happen HERE, in that order — copy the linking into
      // each caller after the fact, or send paying through a separate dialog, and a document ends
      // up paid with no order behind it.
      let moneyNote: string | undefined;
      if (prefill?.inboundDocumentId) {
        try {
          // Idempotent: an existing bill for the document is returned rather than duplicated.
          const billId = await linkOrderToDocument({ id: prefill.inboundDocumentId }, orderId);
          if (paidNow && status !== 'draft') {
            // Pay what the BILL says, not what this form recomputed.
            // The bill is created from the DOCUMENT by inbound_doc_to_supplier_bill, while
            // `grossTotal` is recomputed from the form's lines — and orderLinesFromDoc rounds
            // net/qty per line and defaults vat_code to 24% when myDATA omits vat_category, so the
            // two disagree.
            const { data: billRow } = await supabase.from('supplier_bills')
              .select('amount_due, total').eq('id', billId).maybeSingle();
            const payable = Number((billRow as any)?.amount_due ?? (billRow as any)?.total ?? grossTotal);
            await financeService.paySupplierBill({
              workspaceId,
              supplierBillId: billId,
              amount: payable,
              method: payMethod,
              paidAt: new Date().toISOString(),
              bankAccountId: payBankAccountId || null,
              categoryId: categoryId === 'none' ? null : categoryId,
            });
            moneyNote = 'Expense settled.';
          }
        } catch (linkErr: any) {
          moneyNote = `Order created, but the expense step failed: ${linkErr?.message ?? 'unknown error'}.`;
        }
      }
      // A failed expense/payment step is not a success. Append it to a toast titled 'Order
      // created' and an over-allocation error reads as part of the good news.
      const partialFailure = !!(moneyNote?.includes('failed') || stockNote?.includes('failed'));
      toast({
        title: partialFailure
          ? (status === 'draft' ? 'Pre-order saved — with problems' : 'Order created — with problems')
          : (status === 'draft' ? 'Pre-order saved' : 'Order created'),
        variant: partialFailure ? 'destructive' : undefined,
        description: [linkNote, stockNote, moneyNote].filter(Boolean).join(' ') || undefined,
      });
      onCreated(orderId);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{!isSales ? 'New purchase order' : preset.draft ? 'New pre-order' : 'New sales order'}</DialogTitle><DialogDescription className="sr-only">Order form.</DialogDescription></DialogHeader>
        <div className="space-y-5">
          <FormSection title="Order">
          <FormGrid>
          <FormField label={isSales ? 'Customer' : 'Supplier'} htmlFor="neworder-party" className="sm:col-span-2">
            {party ? (
              <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-2">
                <span className="text-sm">{party.name}{party.sub ? <span className="text-xs text-muted-foreground"> · {party.sub}</span> : null}</span>
                {/* Locked to this party when created from inside its page — no re-search needed. */}
                {!lockedCompanyId && !lockedContactId && <Button size="sm" variant="ghost" onClick={() => setParty(null)}>Change</Button>}
              </div>
            ) : (
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input id="neworder-party" className="pl-7" placeholder={`Search ${isSales ? 'customers' : 'suppliers'} by name, VAT or email…`} value={partySearch} onChange={(e) => setPartySearch(e.target.value)} />
                {partyOpts.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full rounded-md border border-hairline bg-popover shadow">
                    {partyOpts.map((o) => (
                      <button key={`${o.type}:${o.id}`} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => { setParty(o); setPartySearch(''); setPartyOpts([]); }}>
                        <div>{o.name}</div>
                        {o.sub && <div className="text-xs text-muted-foreground">{o.sub}</div>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </FormField>

            {/*
              * One field for "what is this for?". A project, a customer (raising or attaching their
              * order), an existing order of the same kind to merge these lines into, or — for a
              * document-seeded cost that RIDES ALONG with a purchase already recorded (freight,
              * customs, an installer) — that order, which then gains this as an expense instead of
              * a second order being invented for it.
              */}
            <OrderLinkPicker
              workspaceId={workspaceId}
              value={link}
              onChange={setLink}
              orderType={orderType}
              partyCompanyId={party?.type === 'company' ? party.id : null}
              partyContactId={party?.type === 'contact' ? party.id : null}
              currency={currency}
              allowCustomer={!isSales}
              allowMerge={!locked && !!party}
              allowCostOf={costOfPossible}
              allowTrip
              allowProperty={realEstate}
              label="What is this for? (optional)"
              hint={attachingToOrder ? (
                <p className="text-xs text-muted-foreground">
                  Nothing new is created: this document becomes an expense on that order. Its own
                  lines and totals stay exactly as the supplier stated them.
                </p>
              ) : undefined}
            />
            <FormField label="Currency" htmlFor="neworder-currency">
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="neworder-currency"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="EUR">EUR</SelectItem>
                  <SelectItem value="USD">USD</SelectItem>
                  <SelectItem value="GBP">GBP</SelectItem>
                </SelectContent>
              </Select>
            </FormField>

          {/* Classify + set when we expect to be paid — so the order shows a category and can AGE in
              Receivables/Payables even before it's invoiced (both carry onto the invoice/bill). */}
            <FormField label="Category" htmlFor="neworder-category" optional>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id="neworder-category"><SelectValue placeholder="No category" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No category</SelectItem>
                  {catOptions.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Expected Payment Date" htmlFor="neworder-expected">
              <Input id="neworder-expected" type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
              {/* A pre-order stays out of Receivables/Payables until a deposit is recorded, so the
                  expected date won't age until then — flag it so the operator isn't surprised. */}
              {/* A PURCHASE pre-order ages in Payables, not Receivables — this named Receivables
                  regardless of order type; the detail version already gets it right. */}
              {preset.draft && expectedDate && (
                <p className="text-xs text-primary">Pre-orders age in {orderType === 'purchase' ? 'Payables' : 'Receivables'} only after a deposit is recorded.</p>
              )}
            </FormField>
          </FormGrid>
          </FormSection>

          {/* Ordering again: the copy carries today's prices by default, and this puts the source
              order's prices one click away. Shown only when the two actually differ — an unchanged
              catalog would otherwise offer a choice with no difference behind it. */}
          {repricedLines.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-muted/20 px-3 py-2">
              <span className="text-xs font-medium">Prices</span>
              <div className="flex items-center gap-1">
                <Button type="button" size="sm" variant={pricingMode === 'today' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => applyPricingMode('today')}>Today’s</Button>
                <Button type="button" size="sm" variant={pricingMode === 'original' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => applyPricingMode('original')}>As originally ordered</Button>
              </div>
              <span className="text-xs text-muted-foreground">
                {countOf(repricedLines.length, 'line')} priced differently today
                {repricedLines.slice(0, 2).map((l) => ` · ${l.description}: ${formatMoney(Number(l.original_unit_price), currency)} → ${formatMoney(Number(l.unit_price ?? 0), currency)}`).join('')}
                {repricedLines.length > 2 ? ` · +${repricedLines.length - 2} more` : ''}
              </span>
            </div>
          )}

          <FormSection title="Lines">
              {/* No "add a product" when the document defines the order — anything typed in here
                  was not on the supplier's document and does not belong on this order. */}
              {!locked && (
                <div className="flex justify-end">
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={addLine}><Plus className="h-3.5 w-3.5 mr-1" /> New product</Button>
                </div>
              )}
            <div className="rounded-md border border-hairline overflow-x-auto">
              {/* Sales shows a separate Cost column (for margin); a purchase order's price IS the cost. */}
              <div className={`grid ${isSales ? 'grid-cols-[1fr_52px_62px_82px_82px_88px_84px_24px]' : 'grid-cols-[1fr_52px_62px_82px_88px_84px_24px]'} gap-2 bg-muted/40 px-2 py-1.5 text-xs font-medium text-muted-foreground min-w-[640px]`}>
                <span>Product</span><span className="text-right">Qty</span><span>Unit</span><span className="text-right">{isSales ? 'Unit Price' : 'Cost/unit'}</span>{isSales && <span className="text-right">Cost/unit</span>}<span className="text-right">VAT</span><span className="text-right">Line total</span><span />
              </div>
              {items.map((l, i) => {
                // #3 — selling a stocked catalog line for more than we have on hand.
                const short = isSales && l.product_id && l.available != null && Number(l.quantity) > l.available;
                return (
                <React.Fragment key={i}>
                <div className={`grid ${isSales ? 'grid-cols-[1fr_52px_62px_82px_82px_88px_84px_24px]' : 'grid-cols-[1fr_52px_62px_82px_88px_84px_24px]'} items-center gap-2 border-t border-hairline px-2 py-1.5 min-w-[640px]`}>
                  <div className="relative">
                    {locked ? (
                      <div className="py-0.5">
                        {/* The supplier's own wording — shown, never edited. */}
                        <div className="truncate text-sm" title={l.description}>{l.description}</div>
                        {l.product_id ? (
                          <button type="button" className="text-xs text-foreground hover:underline"
                            onClick={() => { setItem(i, { product_id: null }); setLinkedNames((m) => { const n = { ...m }; delete n[i]; return n; }); }}>
                            → {linkedNames[i] ?? 'linked to catalog'} · unlink
                          </button>
                        ) : activeLine === i ? (
                          <Input autoFocus className="h-7 mt-0.5 text-xs" value={linkSearch}
                            onChange={(e) => setLinkSearch(e.target.value)}
                            onBlur={() => window.setTimeout(() => { setActiveLine((a) => (a === i ? null : a)); }, 150)}
                            placeholder="Search the catalog…" />
                        ) : (
                          // Without a product this line cannot be stocked, so the gap is stated
                          // here rather than discovered as a silent no-op at receiving time.
                          <button type="button" className="text-xs text-primary hover:underline"
                            onClick={() => { setActiveLine(i); setLinkSearch(''); }}>
                            not in catalog — link a product to stock it
                          </button>
                        )}
                      </div>
                    ) : (
                    <>
                    <Input className="h-8 text-sm" value={l.description}
                      onChange={(e) => { setItem(i, { description: e.target.value }); setActiveLine(i); }}
                      onFocus={() => setActiveLine(i)}
                      placeholder="Search a product or type a new one…" />
                    {/* Editing the text RENAMES the line; it does not detach it from the catalog.
                        Nulling product_id on every keystroke meant typing a size into a line's
                        wording silently cost it the warehouse link — and without a product_id
                        neither `receive_order_into_warehouse` nor `_deliver_order_line_core` can
                        move stock for it, with no error anywhere. So the link is stated, and
                        breaking it is a choice someone makes on purpose. */}
                    {l.product_id && (
                      <button type="button" className="mt-0.5 text-xs text-foreground hover:underline"
                        onClick={() => { setItem(i, { product_id: null }); setLinkedNames((m) => { const n = { ...m }; delete n[i]; return n; }); }}>
                        → {linkedNames[i] ?? 'linked to catalog'} · unlink
                      </button>
                    )}
                    {/* #347 phase 5.2 — choose the variant while the order is being written,
                        not after. Renders nothing unless the product offers a real choice. */}
                    <LineIdentityPicker
                      productId={l.product_id}
                      value={l.selected_attributes ?? {}}
                      onChange={(next) => {
                        setItem(i, next);
                        void variantUnitCode(l.product_id, next.selected_attributes, workspaceId)
                          .then((code) => { if (code != null) setItem(i, { unit_code: code }); });
                      }}
                    />
                    {/* #375 — read-only: the choices were made in the configurator and the price
                        was frozen from them. Editing them here would change what the customer was
                        quoted without re-pricing it. */}
                    {configuredOptionsLabel(l.configured_options) && (
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        Configured · {configuredOptionsLabel(l.configured_options)}
                      </div>
                    )}
                    </>
                    )}
                    {activeLine === i && lineProdOpts.length > 0 && (
                      <div className="absolute z-20 mt-1 w-full rounded-md border border-hairline bg-popover shadow">
                        {lineProdOpts.map((p) => (
                          <button key={p.id} type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => pickProduct(i, p)}>
                            <span className="truncate">
                              {p.name}
                              {/* Widened past this party's own catalog because they had no match. */}
                              {p.outsideCatalog && (
                                <span className="ml-2 text-xs text-muted-foreground">not in their catalog</span>
                              )}
                            </span>
                            {p.free != null && (
                              <span className={`shrink-0 text-xs tabular-nums ${p.free > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                                {p.free > 0 ? `${p.free} free` : 'out of stock'}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {/* Locked: the supplier stated these. Rendered as text so there is nothing to
                      "correct" — an order that disagrees with the document it was created from
                      is a discrepancy to raise with them, not a field to quietly retype. */}
                  {locked ? <span className="text-right text-sm tabular-nums">{Number(l.quantity)}</span> : (
                    <MoneyInput className="h-8 text-right text-sm px-1" displayDecimals={null} value={l.quantity} onValueChange={(v) => setItem(i, { quantity: v ?? 0 })} />
                  )}
                  {locked ? <span className="text-xs text-muted-foreground">{UNIT_OPTIONS.find((u) => u.code === l.unit_code)?.label ?? l.unit_code}</span> : (
                    <Select value={l.unit_code} onValueChange={(v) => setItem(i, { unit_code: v })}>
                      <SelectTrigger className="h-8 text-xs px-1.5"><SelectValue /></SelectTrigger>
                      <SelectContent>{UNIT_OPTIONS.map((u) => <SelectItem key={u.code} value={u.code}>{u.label}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  {/* Sales: unit price. Purchase: this IS the cost (mirror into unit_cost on save). */}
                  {locked ? <span className="text-right text-sm tabular-nums">{formatMoney(l.unit_price)}</span> : (
                    <MoneyInput className="h-8 text-right text-sm px-1" value={l.unit_price}
                      onValueChange={(v) => setItem(i, { unit_price: v ?? 0, price_auto: false, price_source: null })} />
                  )}
                  {isSales && (
                    <MoneyInput className="h-8 text-right text-sm px-1" placeholder="—" value={l.unit_cost} onValueChange={(v) => setItem(i, { unit_cost: v })} title="What this costs us — auto-filled from the catalog, editable" />
                  )}
                  {locked ? <span className="text-right text-xs text-muted-foreground">{VAT_CATEGORIES.find((v) => v.code === l.vat_code)?.label ?? l.vat_code}</span> : (
                    <Select value={l.vat_code} onValueChange={(v) => setItem(i, { vat_code: v })}>
                      <SelectTrigger className="h-8 text-xs px-1.5"><SelectValue /></SelectTrigger>
                      <SelectContent>{VAT_CATEGORIES.map((v) => <SelectItem key={v.code} value={v.code}>{v.label}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  <span className="text-right text-sm tabular-nums">{formatMoney(calc[i]?.gross ?? 0)}</span>
                  {locked ? <span /> : (
                    <button aria-label="Delete" type="button" className="text-muted-foreground hover:text-destructive" onClick={() => removeLine(i)}><Trash2 className="h-3.5 w-3.5" /></button>
                  )}
                </div>
                {short && (
                  <div className="px-2 pb-1.5 -mt-0.5 text-xs text-primary flex items-center gap-1 min-w-[640px]">
                    <PackageCheck className="h-3 w-3" /> Only {l.available} in stock — ordering {Number(l.quantity)}. You can still proceed (back-order); a purchase order restocks it.
                  </div>
                )}
                {/* Say WHY the price moved. A unit price that changes on its own when the
                    quantity is edited reads as a glitch unless the line names the rule that
                    did it — `discount_source` is what the resolver already returns for exactly
                    this question. */}
                {(l.price_source === 'quantity_break' || l.price_source === 'quantity_break_price') && (
                  <div className="px-2 pb-1.5 -mt-0.5 text-xs text-foreground min-w-[640px]">
                    Quantity price applied at {Number(l.quantity)} {UNIT_OPTIONS.find((u) => u.code === l.unit_code)?.label ?? l.unit_code}.
                  </div>
                )}
                </React.Fragment>
                );
              })}
            </div>
            {locked ? (
              <p className="text-xs text-muted-foreground">
                These are the supplier&apos;s lines and figures, exactly as the document states them — they can&apos;t be
                edited here. Link each one to a catalog product so the goods can enter the warehouse.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{isSales ? 'Pick a catalog product to auto-fill the customer’s price, cost & unit (this customer’s discount is applied). Editable.' : 'A purchase order’s unit price is what we pay the supplier (= our cost). Pick a catalog product to auto-fill it.'} Catalog lines link to the warehouse — delivery moves stock.</p>
            )}
          </FormSection>

          {/* ── Into the warehouse ──────────────────────────────────────────────────────────
              A received document means the goods ALREADY arrived (this is often a ΤΔΑ, a delivery
              note), so stocking them is part of recording the order, not a later step someone has
              to remember. Without this the order exists and the stock silently doesn't.
              Hidden when the document is a cost OF another order — freight, customs and an
              installer bring no goods, and that order's own stock arrived with its own document. */}
          {!isSales && locked && !attachingToOrder && (
            <div className="space-y-2 rounded-md border border-hairline p-3">
              <label htmlFor="orderspanel-receive-now" className="flex items-center gap-2 text-sm">
                <Checkbox id="orderspanel-receive-now" className="h-3.5 w-3.5" checked={receiveNow} onCheckedChange={(v) => setReceiveNow(v === true)} />
                <span className="font-medium">Receive these goods into the warehouse now</span>
              </label>
              {receiveNow && warehouses.length > 1 && (
                <FormField label="Warehouse" htmlFor="orderspanel-receive-warehouse">
                  <Select value={warehouseId} onValueChange={setWarehouseId}>
                    <SelectTrigger id="orderspanel-receive-warehouse" className="h-8 text-xs"><SelectValue placeholder="Pick a warehouse" /></SelectTrigger>
                    <SelectContent>
                      {warehouses.map((w) => (
                        <SelectItem key={w.id} value={w.id}>{w.name}{w.is_default ? ' · default' : ''}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
              )}
              {receiveNow && (() => {
                const unlinked = items.filter((l) => !l.product_id).length;
                return unlinked > 0 ? (
                  <p className="text-xs text-primary">
                    {unlinked} of {countOf(items.length, 'line has', 'lines have')} no catalog product and will NOT be stocked. Link them above,
                    or receive them later from the order.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    All {countOf(items.length, 'line is', 'lines are')} linked and will be added to stock.
                  </p>
                );
              })()}
            </div>
          )}

          {/* ── Already paid? ───────────────────────────────────────────────────────────────
              The other half of the same act. A supplier's document usually reaches the Inbox
              after the money has gone, so settling it is a tick here rather than a second trip
              through the payment dialog — that second trip is what used to produce a paid
              expense with no order behind it. OFF leaves an open payable in AP, which is what
              "Record payment" on the expense is then for. */}
          {!isSales && locked && prefill?.inboundDocumentId && (
            <div className="space-y-2 rounded-md border border-hairline p-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox className="h-3.5 w-3.5" checked={paidNow} onCheckedChange={(v) => setPaidNow(v === true)} />
                <span className="font-medium">Mark as paid</span>
              </label>
              <p className="text-xs text-muted-foreground">
                {paidNow
                  ? `Books ${formatMoney(grossTotal, currency)} out of the account below and settles the expense.`
                  : 'Leaves it as an open payable in AP until you record the payment.'}
              </p>
              {paidNow && (
                <PaidFromSelect
                  workspaceId={workspaceId}
                  value={payBankAccountId}
                  onChange={setPayBankAccountId}
                  method={payMethod}
                  onMethodChange={setPayMethod}
                />
              )}
            </div>
          )}

          <FormSection title="Note & Totals">
          <FormField
            label="Order Note"
            htmlFor="neworder-notes"
            optional
            hint={orderType === 'purchase' ? 'Prints on the order sheet for the supplier, and stays visible on the order here.' : 'Prints on the invoice and the payment receipt, and stays visible on the order here.'}
          >
            <Textarea
              id="neworder-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isSales ? 'e.g. Customer will pick up today — call on arrival.' : 'e.g. Deliver to the back entrance before noon.'}
            />
          </FormField>

          <div className="flex flex-wrap items-start justify-between gap-4">
            {/* Order-level discount off the net (sales only): a % or a flat cash amount. */}
            {isSales ? (
              <FormField label="Discount" htmlFor="neworder-discount-type" optional>
                <div className="flex items-center gap-1.5">
                  <Select value={discountType} onValueChange={(v: any) => { setDiscountTyped(true); setDiscountRule(null); setDiscountType(v); }}>
                    <SelectTrigger id="neworder-discount-type" className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="percent">%</SelectItem>
                      <SelectItem value="amount">{currency}</SelectItem>
                    </SelectContent>
                  </Select>
                  <MoneyInput className="h-8 w-28 text-right text-sm px-2" placeholder="0" value={discountValue === '' ? null : (parseDecimal(discountValue) ?? null)} onValueChange={(v) => { setDiscountTyped(true); setDiscountRule(null); setDiscountValue(v == null ? '' : String(v)); }} />
                  {effDiscountPct > 0 && (
                    <span className="text-xs text-muted-foreground">≈ {effDiscountPct.toFixed(effDiscountPct < 10 ? 1 : 0)}% off</span>
                  )}
                  {discountRule && <span className="text-xs text-muted-foreground">From your rule: {DISCOUNT_RULE_LABEL[discountRule]}</span>}
                </div>
              </FormField>
            ) : <div />}
            <div className="flex flex-col items-end gap-0.5 text-sm">
              {discountAmount > 0 && (
                <div className="flex justify-between gap-8 w-56"><span className="text-muted-foreground">Discount</span><span className="tabular-nums text-foreground">−{formatMoney(discountAmount)}</span></div>
              )}
              <div className="flex justify-between gap-8 w-56"><span className="text-muted-foreground">Net</span><span className="tabular-nums">{formatMoney(netTotal)}</span></div>
              <div className="flex justify-between gap-8 w-56"><span className="text-muted-foreground">VAT</span><span className="tabular-nums">{formatMoney(vatTotal)}</span></div>
              <div className="flex justify-between gap-8 w-56 font-semibold border-t border-hairline pt-0.5"><span>Total</span><span className="tabular-nums">{formatMoney(grossTotal)}</span></div>
              {marginTotal != null && <div className="flex justify-between gap-8 w-56"><span className="text-muted-foreground">Margin</span><span className={`tabular-nums ${marginTotal >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatMoney(marginTotal)}</span></div>}
            </div>
          </div>
          {/* #435 -- margin is an AUTHORITY, not a figure. The floor belongs to the
              workspace role and the write refuses on it; this says so before the save
              rather than after. A purchase has a cost, not a margin. */}
          {isSales && (
            <MarginAuthorityNotice
              workspaceId={workspaceId}
              lines={items.map((l, i) => ({
                key: `${i}`,
                description: l.description,
                unitPrice: Number(l.unit_price) || 0,
                unitCost: l.unit_cost == null ? null : Number(l.unit_cost),
                quantity: Number(l.quantity) || 0,
              }))}
            />
          )}
          </FormSection>
          {link.kind !== 'cost_of_order' && newCustomFields.section}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          {/* The kind was chosen in the New-order dropdown: draft → pre-order, else a live order.
              Unless this is a cost of an order that already exists — then the button must not
              promise an order it is deliberately not going to create. */}
          <Button onClick={() => save(preset.draft ? 'draft' : 'confirmed')} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null} {attachingToOrder ? 'Add to the order' : preset.draft ? (isSales ? 'Save pre-order' : 'Save as draft') : 'Create order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
