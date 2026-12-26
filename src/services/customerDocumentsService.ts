import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';
import { blobToBase64 } from '@/utils/blobBase64';
import { downscaleToJpeg } from '@/utils/pdfSafeImage';
import type { QuoteProgress } from '@/modules/quotes/utils/quoteProgress';

/** A customer-facing issued document (tax invoice or retail receipt). */
export interface CustomerInvoiceDoc {
  id: string;
  kind: 'invoice' | 'receipt';
  number: string;
  document_type: string | null;
  status: string;
  total: number;
  amount_due: number;
  currency: string;
  issued_at: string | null;
  due_at: string | null;
  pdf_url: string | null;
  /** The online pay page, present only while money is owed. */
  pay_url: string | null;
}

/** A supplier the signed-in customer has an account with. */
export interface CustomerSupplierAccount {
  workspace_id: string;
  supplier_name: string;
  trade_account_id: string | null;
  trade_role: 'admin' | 'buyer' | 'viewer' | null;
}

/** A quote addressed to the customer (never a draft). `view_url` opens it to sign and accept. */
export interface CustomerQuote {
  id: string;
  workspace_id?: string;
  number: string;
  name: string | null;
  status: 'submitted' | 'quoted' | 'accepted' | 'rejected' | 'expired' | 'superseded';
  revision_number: number | null;
  total: number | null;
  currency: string;
  created_at: string;
  expires_at: string | null;
  accepted_at: string | null;
  /** The order an accepted quote became, from `get_quote_progress`; null before acceptance. */
  progress?: Pick<QuoteProgress, 'stage' | 'order_number' | 'lines' | 'lines_delivered' | 'payment_status'> | null;
  view_url: string | null;
  pdf_url: string | null;
}

export interface CustomerCreditNote {
  id: string;
  number: string;
  invoice_number: string | null;
  total: number;
  currency: string;
  issued_at: string | null;
  view_url: string | null;
  pdf_url: string | null;
}

export interface CustomerDeliveryNote {
  id: string;
  number: string;
  issued_at: string | null;
  transport_date: string | null;
  status: string;
  view_url: string | null;
  pdf_url: string | null;
}

export type CustomerCoverStatus = 'active' | 'expiring' | 'expired' | 'provisional' | 'upcoming';

export interface CustomerUnit {
  id: string;
  workspace_id: string;
  name: string;
  brand: string | null;
  model: string | null;
  serial_number: string | null;
  quantity: number;
  delivered_on: string | null;
  installed_on: string | null;
  order_number: string | null;
  status: CustomerCoverStatus | 'none';
  covers: Array<{
    id: string; kind: string; provider: string | null; starts_on: string; ends_on: string;
    status: CustomerCoverStatus; coverage_notes: string | null; has_certificate: boolean;
  }>;
  next_service_on: string | null;
  next_service_title: string | null;
}

export interface CustomerProblemReport {
  id: string;
  workspace_id: string;
  asset_id: string | null;
  unit_name: string | null;
  description: string;
  status: 'reported' | 'assigned' | 'scheduled' | 'resolved' | 'rejected';
  reported_on: string;
  photo_count: number;
}

/** A payment receipt (απόδειξη είσπραξης) for money the customer paid. */
export interface CustomerReceiptDoc {
  id: string;
  number: string;
  amount: number;
  currency: string;
  method: string | null;
  paid_at: string | null;
  pdf_url: string | null;
}

/** A sales order placed by the customer (or the business they represent). */
export interface CustomerOrder {
  id: string;
  workspace_id?: string;
  order_number: string | null;
  status: 'draft' | 'confirmed' | 'partially_fulfilled' | 'fulfilled' | 'cancelled';
  payment_status: 'unpaid' | 'partial' | 'paid';
  total: number;
  currency: string;
  created_at: string;
}

/** Per-currency account roll-up. `paid = billed − outstanding`. */
export interface CustomerAccountSummary {
  workspace_id?: string;
  currency: string;
  billed: number;
  paid: number;
  outstanding: number;
  doc_count: number;
  order_count: number;
}

export interface CustomerOrderItem {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  net_value: number;
  vat_amount: number;
  line_total: number;
  quantity_delivered: number;
  sort_order: number;
}

export interface CustomerOrderDetail {
  order: CustomerOrder & { subtotal_net: number; vat_amount: number; notes: string | null };
  items: CustomerOrderItem[];
}

/** Per-list paging metadata returned alongside each page. */
export interface MyDocumentsPaging {
  limit: number;
  scan_cap: number;
  /** True when a list hit the server's scan cap — its `total` is then a floor, not the exact count. */
  truncated: boolean;
  orders: { offset: number; total: number };
  invoices: { offset: number; total: number };
  receipts: { offset: number; total: number };
  quotes: { offset: number; total: number };
  credit_notes: { offset: number; total: number };
  delivery_notes: { offset: number; total: number };
}

export interface MyDocumentsResult {
  linked: boolean;
  accounts: CustomerSupplierAccount[];
  quotes: CustomerQuote[];
  creditNotes: CustomerCreditNote[];
  deliveryNotes: CustomerDeliveryNote[];
  summary: CustomerAccountSummary[];
  orders: CustomerOrder[];
  invoices: CustomerInvoiceDoc[];
  receipts: CustomerReceiptDoc[];
  paging?: MyDocumentsPaging;
}

/** Per-list offsets. Each list pages independently, so they're separate cursors. */
export interface MyDocumentsPageOpts {
  limit?: number;
  ordersOffset?: number;
  invoicesOffset?: number;
  receiptsOffset?: number;
  quotesOffset?: number;
  creditNotesOffset?: number;
  deliveryNotesOffset?: number;
  /** Narrows the account to one supplier. A filter inside the caller's own scope, never a grant. */
  workspaceId?: string | null;
}

async function invokeAccount<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('finance-customer-documents', { body });
  if (error) throw new Error(await edgeErrorMessage(error));
  if (!data?.ok) throw new Error(data?.error ?? 'Request failed');
  return data as T;
}

export const customerDocumentsService = {
  async listMyWarranties(opts: { limit: number; unitsOffset: number; reportsOffset: number; workspaceId: string | null }) {
    const data = await invokeAccount<{
      units: CustomerUnit[]; reports: CustomerProblemReport[]; paging: { units: { total: number }; reports: { total: number } };
    }>({
      action: 'warranties', limit: opts.limit, units_offset: opts.unitsOffset, reports_offset: opts.reportsOffset,
      ...(opts.workspaceId ? { workspace_id: opts.workspaceId } : {}),
    });
    return { units: data.units, reports: data.reports, totals: { units: data.paging.units.total, reports: data.paging.reports.total } };
  },

  async warrantyCertificateUrl(warrantyId: string): Promise<string> {
    return (await invokeAccount<{ url: string }>({ action: 'warranty_document', warranty_id: warrantyId })).url;
  },

  async reportProblem(input: { assetId: string; description: string; clientToken: string }): Promise<string> {
    return (await invokeAccount<{ claim_id: string }>({
      action: 'report_problem', asset_id: input.assetId, description: input.description, client_token: input.clientToken,
    })).claim_id;
  },

  async addReportPhoto(input: { claimId: string; photoToken: string; file: File }): Promise<void> {
    const { blob } = await downscaleToJpeg(input.file).catch(() => {
      throw new Error(`${input.file.name} is not an image this browser can read. Use a JPEG, PNG or WebP photo.`);
    });
    await invokeAccount({ action: 'report_photo', claim_id: input.claimId, photo_token: input.photoToken, data_base64: await blobToBase64(blob) });
  },

  /**
   * The signed-in customer's Client Portal payload: per-currency account summary,
   * sales orders, issued invoices / retail receipts, and payment receipts.
   * Goes through the `finance-customer-documents` edge function because the finance
   * tables are RLS-gated to workspace members (a customer is not one); the function
   * scopes strictly to records addressed to the caller's own linked CRM contacts.
   */
  async listMyDocuments(opts: MyDocumentsPageOpts = {}): Promise<MyDocumentsResult> {
    const { data, error } = await supabase.functions.invoke('finance-customer-documents', {
      body: {
        action: 'overview',
        ...(opts.limit != null ? { limit: opts.limit } : {}),
        ...(opts.ordersOffset ? { orders_offset: opts.ordersOffset } : {}),
        ...(opts.invoicesOffset ? { invoices_offset: opts.invoicesOffset } : {}),
        ...(opts.receiptsOffset ? { receipts_offset: opts.receiptsOffset } : {}),
        ...(opts.quotesOffset ? { quotes_offset: opts.quotesOffset } : {}),
        ...(opts.creditNotesOffset ? { credit_notes_offset: opts.creditNotesOffset } : {}),
        ...(opts.deliveryNotesOffset ? { delivery_notes_offset: opts.deliveryNotesOffset } : {}),
        ...(opts.workspaceId ? { workspace_id: opts.workspaceId } : {}),
      },
    });
    if (error) throw new Error(await edgeErrorMessage(error));
    return {
      linked: !!data?.linked,
      accounts: (data?.accounts ?? []) as CustomerSupplierAccount[],
      quotes: (data?.quotes ?? []) as CustomerQuote[],
      creditNotes: (data?.credit_notes ?? []) as CustomerCreditNote[],
      deliveryNotes: (data?.delivery_notes ?? []) as CustomerDeliveryNote[],
      summary: (data?.summary ?? []) as CustomerAccountSummary[],
      orders: (data?.orders ?? []) as CustomerOrder[],
      invoices: (data?.invoices ?? []) as CustomerInvoiceDoc[],
      receipts: (data?.receipts ?? []) as CustomerReceiptDoc[],
      paging: data?.paging as MyDocumentsPaging | undefined,
    };
  },

  /** Line items for one of the caller's own orders (ownership enforced server-side). */
  async getOrderDetail(orderId: string): Promise<CustomerOrderDetail> {
    const { data, error } = await supabase.functions.invoke('finance-customer-documents', { body: { action: 'order_detail', order_id: orderId } });
    if (error) throw error;
    if (data?.ok === false || !data?.order) throw new Error(data?.error ?? 'Order not found');
    return { order: data.order as CustomerOrderDetail['order'], items: (data.items ?? []) as CustomerOrderItem[] };
  },

  /**
   * Preview a reorder at TODAY's prices without creating anything — lets the customer check price
   * changes before committing. Returns the per-line old→new comparison + the new total.
   */
  async reorderPreview(orderId: string): Promise<ReorderPreview> {
    const { data, error } = await supabase.functions.invoke('finance-customer-documents', { body: { action: 'reorder', order_id: orderId, preview: true } });
    if (error) throw new Error(await edgeErrorMessage(error));
    if (data?.ok === false) throw new Error(data?.error ?? 'Reorder preview failed');
    return {
      total: Number(data?.total ?? 0),
      currency: (data?.currency ?? 'EUR') as string,
      sourceOrderNumber: (data?.source_order_number ?? null) as string | null,
      changed: Number(data?.reprice?.changed ?? 0),
      lines: (data?.reprice?.lines ?? []) as ReorderLine[],
    };
  },

  /**
   * "Order again" — clone one of the caller's own orders into a NEW DRAFT order in the issuing
   * business's workspace (ownership enforced server-side). Lines are re-priced at current
   * customer-aware prices by default. It's a request the business reviews / confirms.
   */
  async reorder(orderId: string): Promise<{ order_id: string; order_number: string | null; changed: number }> {
    const { data, error } = await supabase.functions.invoke('finance-customer-documents', { body: { action: 'reorder', order_id: orderId } });
    if (error) throw new Error(await edgeErrorMessage(error));
    if (data?.ok === false || !data?.order_id) throw new Error(data?.error ?? 'Reorder failed');
    return {
      order_id: data.order_id as string,
      order_number: (data.order_number ?? null) as string | null,
      changed: Number(data?.reprice?.changed ?? 0),
    };
  },
};

/** One line's price comparison in a reorder preview. */
export interface ReorderLine {
  description: string;
  old_unit_price: number;
  new_unit_price: number;
  changed: boolean;
}

export interface ReorderPreview {
  total: number;
  currency: string;
  sourceOrderNumber: string | null;
  changed: number;
  lines: ReorderLine[];
}
