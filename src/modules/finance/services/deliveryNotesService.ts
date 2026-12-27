/**
 * Delivery notes. A note moves goods to a customer; issuing decrements
 * warehouse stock for lines linked to a warehouse item. Issued dispatch notes can be
 * transmitted to myDATA as a 9.3 movement document via `submitFiscal()`.
 */
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import { supabase } from '@/integrations/supabase/client';
import { emitProjectLifecycle } from '@/modules/projects/services/projectsService';
import { edgeError } from '@/utils/edgeError';
import { MYDATA_MOVE_PURPOSE_SALE } from '@/services/fiscal/fiscalVocabulary';

export interface DeliveryNote {
  id: string;
  workspace_id: string;
  kind: 'dispatch' | 'receipt';
  delivery_note_number: string | null;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  status: 'draft' | 'issued' | 'invoiced' | 'void';
  issued_at: string | null;
  notes: string | null;
  fiscal_mark: string | null;
  fiscal_status: string | null;
  /** AADE cancellation MARK. Non-null means the movement has been WITHDRAWN at myDATA — the note
   *  still exists and still shows its original MARK, which is the point: the cancellation is its
   *  own registered document, not an erasure of the first one. */
  fiscal_cancellation_mark: string | null;
  fiscal_cancelled_at: string | null;
  fiscal_aade_qr_url?: string | null;
  /** Set on a return to supplier: the received document whose goods go back. */
  return_of_inbound_document_id?: string | null;
  created_at: string;
  /** Embedded order — read-only, for `deliveryNoteJob`. Never written. */
  orders?: { order_number?: string | null; project_id: string | null; projects?: { name: string | null } | { name: string | null }[] | null } | null;
  invoice_id?: string | null;
  order_id?: string | null;
  move_purpose?: string | null;
  related_document?: string | null;
  invoices?: { internal_number: string | null; display_number: string | null } | null;
  inbound_documents?: { issuer_name: string | null; supplier_invoice_number: string | null; series: string | null; aa: string | null } | null;
  /** Resolved by `list` — the company the note is addressed to. */
  party_name?: string | null;
}

/**
 * What a note moves goods FOR: the supplier invoice a return sends back, or the invoice / order a
 * dispatch delivers. `to` is null when the related record has no page of its own.
 */
export function deliveryNoteRelation(d: DeliveryNote): { label: string; to: string | null } | null {
  if (d.return_of_inbound_document_id) {
    const doc = d.inbound_documents;
    const number = doc?.supplier_invoice_number || [doc?.series, doc?.aa].filter(Boolean).join(' ');
    return { label: `Supplier invoice ${number || d.related_document || ''}`.trim(), to: null };
  }
  if (d.invoice_id) {
    return { label: `Invoice ${invoiceDisplayNumber(d.invoices)}`.trim(), to: `/finance/invoices/${d.invoice_id}` };
  }
  if (d.order_id) {
    return { label: `Order ${d.orders?.order_number ?? ''}`.trim(), to: `/finance/orders/${d.order_id}` };
  }
  return d.related_document ? { label: d.related_document, to: null } : null;
}

export interface SupplierReturnCredit {
  doc_id: string;
  doc_type: string;
  doc_number: string | null;
  issue_date: string | null;
  total_gross: number | null;
  currency: string | null;
  match: 'correlated' | 'possible';
}

/** One note with everything its page and its edit form read. */
export interface DeliveryNoteDetail extends DeliveryNote {
  branch_code: number;
  move_purpose: string | null;
  mydata_document_type: string | null;
  transport_date: string | null;
  vehicle_number: string | null;
  transported_by?: string | null;
  related_document: string | null;
  ship_from_street: string | null; ship_from_number: string | null; ship_from_postal: string | null; ship_from_city: string | null;
  ship_to_street: string | null; ship_to_number: string | null; ship_to_postal: string | null; ship_to_city: string | null;
  ship_to_address_unit_id: string | null;
  receiving_note_purpose: number | null;
  other_receiving_note_purpose_title: string | null;
  non_obligated_recipient: boolean;
  without_digital_transport_tracking: boolean;
  to_weigh: boolean;
  packagings: { packagingType: number; quantity: number; otherPackagingTypeTitle?: string }[] | null;
  fiscal_error: string | null;
  fiscal_uid: string | null;
  fiscal_submitted_at: string | null;
  fiscal_qr_url: string | null;
  fiscal_aade_qr_url: string | null;
  company_name: string | null;
  default_loading_place: string | null;
  default_delivery_place: string | null;
  items: (DeliveryLineInput & { id: string; source_line_number: number | null })[];
}

export interface DeliveryLineInput {
  warehouse_item_id?: string | null;
  product_id?: string | null;
  description: string;
  sku?: string | null;
  quantity: number;
  unit?: string | null;
}

export interface WarehousePick {
  id: string; name: string; sku: string | null; unit: string | null; qty_on_hand: number | null; product_id: string | null;
}

/** One product line of an order that needs to ship, matched against warehouse stock. */
export interface DispatchQueueLine {
  description: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  warehouse_item_id: string | null;
  product_id: string | null;
  qty_on_hand: number | null;   // matched stock on hand; null when the line isn't a stocked item
  shortfall: boolean;           // true when stock is tracked AND on-hand < ordered qty
}

/** A paid, shippable order in the daily dispatch board. */
export interface DispatchQueueOrder {
  invoice_id: string;
  internal_number: string;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  customer_name: string | null;
  ship_to: string | null;
  transport_date: string | null;   // YYYY-MM-DD, drives the day-buckets
  currency: string;
  total: number;
  notes: string | null;
  lines: DispatchQueueLine[];
  has_shortfall: boolean;
  /**
   * Whether the money is in. Shown, NOT filtered on: building materials sell on 30/60-day terms,
   * so gating the board on `paid` meant nothing sold on credit could ever be dispatched through
   * the system. Whether to hold a delivery is the operator's call and needs the fact in front of
   * them, not a queue that silently omits the order.
   */
  payment_status: string;
  is_paid: boolean;
  /** Linked dispatch note when one already exists (draft only — issued orders leave the board). */
  dispatch: { id: string; status: string; number: string | null; fiscal_mark: string | null } | null;
}

export const deliveryNotesService = {
  async list(workspaceId: string): Promise<DeliveryNote[]> {
    const { data, error } = await supabase
      .from('delivery_notes')
      // The job comes from the ORDER this note was cut from (#378 L5). No `project_id` column
      // here on purpose — see documentJob.ts.
      .select('*, orders!delivery_notes_order_id_fkey(order_number, project_id, projects(name)), invoices!delivery_notes_invoice_id_fkey(internal_number, display_number), inbound_documents!delivery_notes_return_of_inbound_document_id_fkey(issuer_name, supplier_invoice_number, series, aa)')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const rows = (data ?? []) as unknown as DeliveryNote[];
    // customer_company_id has no FK to crm_companies, so the name is a second read.
    const ids = [...new Set(rows.map((r) => r.customer_company_id).filter(Boolean))] as string[];
    if (ids.length) {
      const { data: cos, error: cErr } = await supabase.from('crm_companies').select('id, name').in('id', ids);
      if (cErr) throw cErr;
      const names = new Map(((cos ?? []) as { id: string; name: string | null }[]).map((c) => [c.id, c.name]));
      for (const r of rows) r.party_name = r.customer_company_id ? names.get(r.customer_company_id) ?? null : null;
    }
    return rows;
  },

  async get(id: string): Promise<DeliveryNoteDetail | null> {
    const { data, error } = await supabase
      .from('delivery_notes')
      .select('*, orders!delivery_notes_order_id_fkey(order_number, project_id, projects(name)), invoices!delivery_notes_invoice_id_fkey(internal_number, display_number), inbound_documents!delivery_notes_return_of_inbound_document_id_fkey(issuer_name, supplier_invoice_number, series, aa), delivery_note_items(id, warehouse_item_id, product_id, description, sku, quantity, unit, source_line_number, created_at)')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as unknown as DeliveryNoteDetail & {
      delivery_note_items: (DeliveryNoteDetail['items'][number] & { created_at: string })[];
    };
    // No FK from customer_company_id to crm_companies, so it cannot be embedded.
    const place = (street?: string | null, num?: string | null, postal?: string | null, city?: string | null) =>
      [[street, num].filter(Boolean).join(' '), [postal, city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null;
    let companyName: string | null = null;
    let deliveryPlace: string | null = null;
    if (row.customer_company_id) {
      const { data: c, error: cErr } = await supabase.from('crm_companies')
        .select('name, street, street_number, postal_code, city, billing_street, billing_street_number, billing_postal_code, billing_city')
        .eq('id', row.customer_company_id).maybeSingle();
      if (cErr) throw cErr;
      const co = c as Record<string, string | null> | null;
      companyName = co?.name ?? null;
      deliveryPlace = place(co?.billing_street ?? co?.street, co?.billing_street_number ?? co?.street_number,
        co?.billing_postal_code ?? co?.postal_code, co?.billing_city ?? co?.city);
    }
    const { data: fs } = await supabase.from('finance_settings')
      .select('business_address, business_street_number, business_postal_code, business_city')
      .eq('workspace_id', row.workspace_id).maybeSingle();
    const biz = fs as Record<string, string | null> | null;
    const loadingPlace = place(biz?.business_address, biz?.business_street_number, biz?.business_postal_code, biz?.business_city);
    const items = [...(row.delivery_note_items ?? [])]
      .sort((a, b) => (a.source_line_number ?? 0) - (b.source_line_number ?? 0) || a.created_at.localeCompare(b.created_at));
    return { ...row, company_name: companyName, default_loading_place: loadingPlace, default_delivery_place: deliveryPlace, items };
  },

  /** `correlated` = AADE says it corrects the returned invoice; `possible` = a later 5.2 from that supplier. */
  async supplierCredits(noteId: string): Promise<SupplierReturnCredit[]> {
    const { data, error } = await supabase.rpc('supplier_return_credits' as never, { p_note_id: noteId } as never);
    if (error) throw error;
    return (data ?? []) as unknown as SupplierReturnCredit[];
  },

  /** Rewrite a DRAFT's header and lines. Refused once issued; a return is re-checked against its caps. */
  async updateDraft(id: string, header: Record<string, unknown>, lines: (DeliveryLineInput & { source_line_number?: number | null })[]): Promise<void> {
    const { error } = await supabase.rpc('update_delivery_note_draft' as never, {
      p_id: id, p_header: header, p_lines: lines,
    } as never);
    if (error) throw error;
  },

  async listWarehouse(workspaceId: string): Promise<WarehousePick[]> {
    const { data, error } = await supabase
      .from('warehouse_items')
      .select('id, name, sku, unit, qty_on_hand, product_id')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true });
    if (error) throw error;
    return (data ?? []) as WarehousePick[];
  },

  async create(workspaceId: string, input: {
    kind?: 'dispatch' | 'receipt';
    customerCompanyId?: string | null;
    customerContactId?: string | null;
    branchCode?: number;
    notes?: string;
    lines: DeliveryLineInput[];
    transportDate?: string;
    transportTime?: string;
    vehicleNumber?: string;
    transportedBy?: 'own' | 'carrier';
    movePurpose?: string;
    responsible?: string;
    shipFrom?: string;
    shipTo?: string;
    shipFromStreet?: string; shipFromNumber?: string; shipFromPostal?: string; shipFromCity?: string;
    shipToStreet?: string; shipToNumber?: string; shipToPostal?: string; shipToCity?: string;
    shipFromAddressUnitId?: string | null; shipToAddressUnitId?: string | null;
    relatedDocument?: string;
    invoiceId?: string | null;
    // ── myDATA v2.0.2 ─────────────────────────────────────────────────────────────────
    /** 9.1/9.2/9.3 dispatch or 10.1/10.2 quantitative receipt. Unset follows `kind`. */
    mydataDocumentType?: string | null;
    /** AADE §8.24 (1-7) — MANDATORY on 10.1/10.2, refused by the connector when absent. */
    receivingNotePurpose?: number | null;
    otherReceivingNotePurposeTitle?: string | null;
    nonObligatedRecipient?: boolean;
    withoutDigitalTransportTracking?: boolean;
    toWeigh?: boolean;
    packagings?: { packagingType: number; quantity: number; otherPackagingTypeTitle?: string }[];
  }): Promise<string> {
    // Header and lines in ONE transaction: two inserts left a header with no lines linked to the
    // invoice when the second failed, and the board then offered to issue an empty note.
    const header = {
      kind: input.kind ?? 'dispatch',
      customer_company_id: input.customerCompanyId ?? null,
      customer_contact_id: input.customerContactId ?? null,
      invoice_id: input.invoiceId ?? null,
      branch_code: input.branchCode ?? 0,
      notes: input.notes || null,
      transport_date: input.transportDate || null,
      transport_time: input.transportTime || null,
      vehicle_number: input.vehicleNumber || null,
      transported_by: input.transportedBy ?? 'own',
      move_purpose: input.movePurpose || null,
      responsible: input.responsible || null,
      ship_from: input.shipFrom || null,
      ship_to: input.shipTo || null,
      ship_from_street: input.shipFromStreet || null,
      ship_from_number: input.shipFromNumber || null,
      ship_from_postal: input.shipFromPostal || null,
      ship_from_city: input.shipFromCity || null,
      ship_to_street: input.shipToStreet || null,
      ship_to_number: input.shipToNumber || null,
      ship_to_postal: input.shipToPostal || null,
      ship_to_city: input.shipToCity || null,
      ship_from_address_unit_id: input.shipFromAddressUnitId ?? null,
      ship_to_address_unit_id: input.shipToAddressUnitId ?? null,
      related_document: input.relatedDocument || null,
      mydata_document_type: input.mydataDocumentType || null,
      receiving_note_purpose: input.receivingNotePurpose ?? null,
      other_receiving_note_purpose_title: input.otherReceivingNotePurposeTitle || null,
      non_obligated_recipient: input.nonObligatedRecipient ?? false,
      without_digital_transport_tracking: input.withoutDigitalTransportTracking ?? false,
      to_weigh: input.toWeigh ?? false,
      packagings: input.packagings?.length ? input.packagings : null,
    };
    const lines = input.lines.filter((l) => l.description.trim() && l.quantity > 0).map((l) => ({
      warehouse_item_id: l.warehouse_item_id ?? null,
      product_id: l.product_id ?? null,
      description: l.description.trim(),
      sku: l.sku ?? null,
      quantity: l.quantity,
      unit: l.unit ?? null,
    }));
    const { data, error } = await supabase.rpc('create_delivery_note_draft' as never, {
      p_workspace_id: workspaceId, p_header: header, p_lines: lines,
    } as never);
    if (error) throw error;
    return data as unknown as string;
  },

  /**
   * Issue the note and report WHAT MOVED.
   *
   * The RPC used to return void, and it silently skips any line with no product_id — so the board
   * reported "Shipped · stock decremented" for a note where nothing moved at all, the note left
   * the board, and the goods became untracked. It returns {moved, skipped, skipped_lines} now,
   * the same shape receive_order_into_warehouse already returns.
   */
  async issue(id: string): Promise<{ moved: number; skipped: number; skipped_lines: string[]; delivery_note_number: string | null }> {
    const { data, error } = await supabase.rpc('issue_delivery_note', { p_id: id });
    if (error) throw error;
    const r = (data ?? {}) as any;

    /**
     * Goods went out on a job (#378 Phase 4).
     *
     * The job is DERIVED through the order, exactly as the Job column on this table is (#378 L5) —
     * `delivery_notes` has no `project_id` and must not grow one, because that would be a second
     * copy of what the order already holds.
     */
    try {
      const { data: note } = await supabase
        .from('delivery_notes')
        .select('id, delivery_note_number, orders(project_id)')
        .eq('id', id)
        .maybeSingle();
      const row = note as { id: string; delivery_note_number: string | null;
        orders?: { project_id: string | null } | { project_id: string | null }[] | null } | null;
      const order = Array.isArray(row?.orders) ? row?.orders[0] : row?.orders;
      if (order?.project_id) {
        const number = row?.delivery_note_number ?? 'A delivery note';
        void emitProjectLifecycle(order.project_id, 'project_delivery_issued',
          (name) => ({
            title: `Delivery issued: ${number}`,
            body: `${number} was issued on ${name}.`,
          }),
          { delivery_note_id: id, delivery_note_number: row?.delivery_note_number ?? null, moved: Number(r.moved ?? 0) });
      }
    } catch (err) {
      console.error('[delivery notes] could not announce the dispatch', err);
    }

    return {
      moved: Number(r.moved ?? 0),
      skipped: Number(r.skipped ?? 0),
      skipped_lines: (r.skipped_lines ?? []) as string[],
      delivery_note_number: r.delivery_note_number ?? null,
    };
  },

  /** Schedule (or clear) an order's ship date — the dispatch board buckets by this. RLS-gated to
   *  finance managers on `invoices`. Pass null to unschedule (back to "No ship date"). */
  async scheduleDispatch(workspaceId: string, invoiceId: string, date: string | null): Promise<void> {
    const { error } = await supabase.from('invoices')
      .update({ transport_date: date }).eq('id', invoiceId).eq('workspace_id', workspaceId);
    if (error) throw error;
  },

  /** Render (or fetch cached) the delivery-note PDF. */
  async generatePdf(id: string, regenerate = false): Promise<string | null> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { delivery_note_id: id, regenerate } });
    if (error) throw error;
    if (data && data.ok === false) throw new Error(data.error || 'PDF generation failed');
    return data?.pdf_url ?? null;
  },

  /** Transmit an issued dispatch note to the workspace's legal connector as a myDATA 9.3 movement document. */
  async submitFiscal(id: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: { delivery_note_id: id, submit_fiscal: true },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'myDATA transmission failed');
    return data;
  },

  /** Withdraw a transmitted movement document at myDATA (9.3 → CancelDeliveryNote). */
  async cancelFiscal(id: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: { cancel_delivery_note: { delivery_note_id: id } },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'myDATA cancellation failed');
    return data;
  },

  /** Convert an issued delivery note into a draft invoice (prices via the cascade resolver). */
  async toInvoice(id: string): Promise<string> {
    const { data, error } = await supabase.rpc('delivery_note_to_invoice', { p_id: id });
    if (error) throw error;
    return data as string;
  },

  /** One draft invoice for several issued dispatch notes of the same customer; myDATA receives their MARKs. */
  async groupQr(ids: string[]): Promise<{ id: string; group_qr_url: string; count: number; expires_at: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-mydata-delivery', {
      body: { action: 'group_qr', delivery_note_ids: ids },
    });
    if (error) throw await edgeError(error);
    return data as { id: string; group_qr_url: string; count: number; expires_at: string | null };
  },

  async invoiceFromNotes(ids: string[]): Promise<string> {
    const { data, error } = await supabase.rpc('delivery_notes_to_invoice', { p_ids: ids });
    if (error) throw error;
    return data as string;
  },

  /**
   * Daily dispatch board — every shippable order (`has_shipping=true`) that hasn't left the door.
   * An order drops off once its dispatch note is issued; a draft note keeps it on the board. Lines
   * are matched to warehouse stock so shortfalls show before picking.
   *
   * Payment is REPORTED, not filtered: requiring `status='paid'` made the board structurally empty
   * for a business selling on terms.
   */
  async listDispatchQueue(workspaceId: string): Promise<DispatchQueueOrder[]> {
    // Paged reads and chunked id lists: one request stops at the server's row cap, and a few
    // thousand ids in one `in()` overflow the URL. Either way rows vanished or the board failed.
    const PAGE = 1000;
    const pageAll = async <T,>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
      const out: T[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await build(from, from + PAGE - 1);
        if (error) throw error;
        const rows = (data ?? []) as T[];
        out.push(...rows);
        if (rows.length < PAGE) return out;
      }
    };
    const inChunks = async <T,>(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
      const out: T[] = [];
      for (let i = 0; i < ids.length; i += 150) {
        const { data, error } = await read(ids.slice(i, i + 150));
        if (error) throw error;
        out.push(...((data ?? []) as T[]));
      }
      return out;
    };

    const orders = await pageAll<any>((from, to) => supabase
      .from('invoices')
      .select('id, internal_number, customer_company_id, customer_contact_id, ship_to, transport_date, currency, total, notes, status')
      .eq('workspace_id', workspaceId)
      .eq('has_shipping', true)
      .not('status', 'in', '(void,draft)')
      .order('id').range(from, to));
    if (orders.length === 0) return [];

    const invoiceIds = orders.map((o) => o.id);
    const companyIds = [...new Set(orders.map((o) => o.customer_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(orders.map((o) => o.customer_contact_id).filter(Boolean))] as string[];

    // A failed read throws: an empty dispatch-note list would re-offer "Create note" (a second draft).
    const [items, whRows, dnRows, companies, contacts] = await Promise.all([
      inChunks<any>(invoiceIds, (c) => supabase.from('invoice_items').select('invoice_id, product_id, description, sku, unit, quantity').in('invoice_id', c)),
      pageAll<any>((from, to) => supabase.from('warehouse_items').select('id, name, sku, qty_on_hand, qty_reserved, product_id').eq('workspace_id', workspaceId).order('id').range(from, to)),
      inChunks<any>(invoiceIds, (c) => supabase.from('delivery_notes').select('id, invoice_id, status, delivery_note_number, fiscal_mark').eq('workspace_id', workspaceId).eq('kind', 'dispatch').in('invoice_id', c).neq('status', 'void')),
      inChunks<any>(companyIds, (c) => supabase.from('crm_companies').select('id, name').in('id', c)),
      inChunks<any>(contactIds, (c) => supabase.from('crm_contacts').select('id, name').in('id', c)),
    ]);
    const itemsRes = { data: items };
    const whRes = { data: whRows };
    const dnRes = { data: dnRows };
    const companiesRes = { data: companies };
    const contactsRes = { data: contacts };

    const itemsByInvoice = new Map<string, any[]>();
    for (const it of (itemsRes.data ?? []) as any[]) {
      const arr = itemsByInvoice.get(it.invoice_id) ?? [];
      arr.push(it); itemsByInvoice.set(it.invoice_id, arr);
    }
    const wh = (whRes.data ?? []) as WarehousePick[];
    const dispatchByInvoice = new Map<string, any>();
    for (const d of (dnRes.data ?? []) as any[]) dispatchByInvoice.set(d.invoice_id, d);
    const companyName = new Map((((companiesRes as any).data ?? []) as any[]).map((c) => [c.id, c.name]));
    const contactName = new Map((((contactsRes as any).data ?? []) as any[]).map((c) => [c.id, c.name]));

    const result: DispatchQueueOrder[] = [];
    for (const o of orders) {
      // An order with an *issued* dispatch note is already out the door — drop it.
      const dn = dispatchByInvoice.get(o.id);
      if (dn && dn.status !== 'draft') continue;

      const rawLines = itemsByInvoice.get(o.id) ?? [];
      // Two lines of one item draw on the same stock, so the shortage is judged on their total.
      const stockKey = (l: (typeof rawLines)[number]) => {
        const m = matchWarehouseItem(l, wh);
        return m ? `${m.product_id ?? m.id}|${l.unit ?? ''}` : null;
      };
      const needed = new Map<string, number>();
      for (const l of rawLines) {
        const k = stockKey(l);
        if (k) needed.set(k, (needed.get(k) ?? 0) + Number(l.quantity ?? 0));
      }
      const lines: DispatchQueueLine[] = rawLines.map((l) => {
        const match = matchWarehouseItem(l, wh);
        // Free stock across ALL warehouses, not the first matching row's raw on-hand.
        const onHand = freeStockForLine(l, wh);
        const qty = Number(l.quantity ?? 0);
        return {
          description: (l.description ?? '').trim() || 'Item',
          sku: l.sku ?? match?.sku ?? null,
          unit: l.unit ?? null,
          quantity: qty,
          warehouse_item_id: match?.id ?? null,
          product_id: l.product_id ?? match?.product_id ?? null,
          qty_on_hand: onHand,
          // A line that matches NO stock row is short by definition, and is exactly the case a
          // null-tolerant comparison would pass silently.
          shortfall: onHand == null ? qty > 0 : onHand < (needed.get(stockKey(l) ?? '') ?? qty),
        };
      });

      result.push({
        invoice_id: o.id,
        internal_number: o.internal_number,
        customer_company_id: o.customer_company_id ?? null,
        customer_contact_id: o.customer_contact_id ?? null,
        customer_name: (o.customer_company_id && companyName.get(o.customer_company_id))
          || (o.customer_contact_id && contactName.get(o.customer_contact_id)) || null,
        ship_to: o.ship_to ?? null,
        transport_date: o.transport_date ?? null,
        currency: o.currency ?? 'EUR',
        total: Number(o.total ?? 0),
        notes: o.notes ?? null,
        lines,
        has_shortfall: lines.some((l) => l.shortfall),
        payment_status: String(o.status ?? 'unknown'),
        is_paid: o.status === 'paid',
        dispatch: dn ? { id: dn.id, status: dn.status, number: dn.delivery_note_number ?? null, fiscal_mark: dn.fiscal_mark ?? null } : null,
      });
    }
    return result;
  },

  /** Cut a draft dispatch note from an order, matched to warehouse stock and linked back to the invoice. */
  async createDispatchFromOrder(workspaceId: string, order: DispatchQueueOrder): Promise<string> {
    const lines: DeliveryLineInput[] = order.lines
      .filter((l) => l.description.trim() && l.quantity > 0)
      .map((l) => ({
        warehouse_item_id: l.warehouse_item_id,
        product_id: l.product_id,
        description: l.description,
        sku: l.sku,
        quantity: l.quantity,
        unit: l.unit,
      }));
    return this.create(workspaceId, {
      kind: 'dispatch',
      customerCompanyId: order.customer_company_id,
      customerContactId: order.customer_contact_id,
      invoiceId: order.invoice_id,
      transportDate: order.transport_date || undefined,
      shipTo: order.ship_to || undefined,
      relatedDocument: order.internal_number,
      notes: `Order ${order.internal_number}`,
      // Cut from an invoiced sale, so the purpose is stated, not defaulted. Without it the note is
      // issued (stock moved, number taken) and then refused by myDATA.
      movePurpose: String(MYDATA_MOVE_PURPOSE_SALE),
      lines,
    });
  },
};

/** Match an order line to a stock item: product_id → exact SKU → exact name. Null when non-stocked. */
function matchWarehouseItem(line: { product_id?: string | null; sku?: string | null; description?: string | null }, wh: WarehousePick[]): WarehousePick | null {
  if (line.product_id) { const m = wh.find((w) => w.product_id === line.product_id); if (m) return m; }
  if (line.sku) { const s = String(line.sku).toLowerCase().trim(); const m = wh.find((w) => (w.sku ?? '').toLowerCase().trim() === s); if (m) return m; }
  if (line.description) { const d = String(line.description).toLowerCase().trim(); const m = wh.find((w) => (w.name ?? '').toLowerCase().trim() === d); if (m) return m; }
  return null;
}

/** FREE stock for a line, summed across every warehouse that holds it. */
function freeStockForLine(
  line: { product_id?: string | null; sku?: string | null; description?: string | null },
  wh: WarehousePick[],
): number | null {
  const matches = wh.filter((w) => {
    if (line.product_id && w.product_id === line.product_id) return true;
    if (line.sku && (w.sku ?? '').toLowerCase().trim() === String(line.sku).toLowerCase().trim()) return true;
    if (line.description && (w.name ?? '').toLowerCase().trim() === String(line.description).toLowerCase().trim()) return true;
    return false;
  });
  if (matches.length === 0) return null;
  return matches.reduce(
    (sum, w) => sum + (Number((w as any).qty_on_hand ?? 0) - Number((w as any).qty_reserved ?? 0)),
    0,
  );
}
