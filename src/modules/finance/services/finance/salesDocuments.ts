import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';
import type { ReadDocument } from '@/modules/finance/utils/documentRowsToInvoice';
import { fileToBase64 } from '@/services/receiptScanService';
import {
  type BuyerIdentity, type SalesDocumentKind, salesDocumentKindFor, salesDocumentKindReason,
} from '@/modules/finance/utils/salesDocumentKind';

export const salesDocumentsMethods = {
  /**
   * Resolve a buyer's VAT identity so `salesDocumentKindFor` can classify them. The single fetch
   * behind that rule — surfaces exist that hold only `customer_company_id` / `customer_contact_id`
   * (an order row), which is exactly why the order flow used to guess from the company link alone.
   */
  async getBuyerIdentity(ref: { companyId?: string | null; contactId?: string | null }): Promise<BuyerIdentity | null> {
    if (ref.companyId) {
      const { data, error } = await supabase.from('crm_companies').select('vat_number').eq('id', ref.companyId).maybeSingle();
      if (error) throw error;
      return { isCompany: true, vatNumber: (data as any)?.vat_number ?? null, contactType: null };
    }
    if (ref.contactId) {
      const { data, error } = await supabase.from('crm_contacts').select('vat_number, contact_type').eq('id', ref.contactId).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { isCompany: false, vatNumber: (data as any).vat_number ?? null, contactType: (data as any).contact_type ?? null };
    }
    return null;
  },

  /** Can this order still produce a sales document, and which one? (#378 F1) */
  async resolveOrderIssueOffer(orderId: string): Promise<{ kind: SalesDocumentKind; reason: string } | null> {
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, order_type, customer_company_id, customer_contact_id')
      .eq('id', orderId)
      .maybeSingle();
    if (orderErr) throw orderErr;
    if (!order || (order as any).order_type !== 'sales') return null;

    const { data: existing, error: existingErr } = await supabase
      .from('invoices')
      .select('id')
      .eq('order_id', orderId)
      .neq('status', 'void')
      .limit(1);
    if (existingErr) throw existingErr;
    if ((existing ?? []).length > 0) return null;

    const buyer = await salesDocumentsMethods.getBuyerIdentity({
      companyId: (order as any).customer_company_id,
      contactId: (order as any).customer_contact_id,
    });
    return { kind: salesDocumentKindFor(buyer), reason: salesDocumentKindReason(buyer) };
  },

  /** Read a PDF's rows for review. Nothing is stored. */
  async readDocumentRows(workspaceId: string, file: File): Promise<ReadDocument> {
    const { data, error } = await supabase.functions.invoke('scan-receipt', {
      body: { action: 'read_rows', workspace_id: workspaceId, content_type: file.type, data_base64: await fileToBase64(file) },
    });
    if (error) throw new Error(await edgeErrorMessage(error, 'The document could not be read.'));
    if (!data?.success) throw new Error(data?.error || 'The document could not be read.');
    return data.document as ReadDocument;
  },

  /** Issue the sales document this order should produce, and return its id. */
  async issueSalesDocumentForOrder(orderId: string, kind?: SalesDocumentKind): Promise<string | null> {
    const { data, error } = await supabase.rpc('generate_invoice_from_order', {
      p_order: orderId,
      p_doc_kind: kind ?? null,
    });
    if (error) throw error;
    return (data as string | null) ?? null;
  },
};
