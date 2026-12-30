import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { deliveryLifecycleService, type DeliveryTransmitResult } from '@/modules/finance/services/deliveryLifecycleService';
import type {
  InboundMovement, InboundReceipt, ReceiptCountInput, ReceiptDifference, StockProposal,
} from '../inboundReceiptRules';

export const inboundMovementService = {
  async list(workspaceId: string, scope: 'awaiting' | 'recent'): Promise<InboundMovement[]> {
    const { data, error } = await supabase.rpc('list_inbound_movements', {
      p_workspace: workspaceId, p_scope: scope,
    });
    if (error) throw error;
    return (data ?? []) as unknown as InboundMovement[];
  },

  async record(docId: string, answer: { kind: 'confirm' } | { kind: 'reject'; reason: string }):
  Promise<{ event_id: string; receipt: InboundReceipt }> {
    const { data, error } = await supabase.rpc('record_inbound_delivery_event', {
      p_doc: docId,
      p_event_type: answer.kind === 'confirm' ? 'ConfirmOutcome' : 'Rejection',
      p_outcome: answer.kind === 'confirm' ? 'FULL' : null,
      p_rejection_reason: answer.kind === 'reject' ? answer.reason : null,
    });
    if (error) throw error;
    return data as unknown as { event_id: string; receipt: InboundReceipt };
  },

  /** Count and confirmation are one write: neither lands without the other. */
  async confirm(docId: string, counts: ReceiptCountInput[]): Promise<{ event_id: string; receipt: InboundReceipt }> {
    const { data, error } = await supabase.rpc('confirm_inbound_receipt', {
      p_doc: docId, p_counts: (counts.length ? counts : null) as never,
    });
    if (error) throw error;
    return data as unknown as { event_id: string; receipt: InboundReceipt };
  },

  async stockProposal(docId: string): Promise<StockProposal> {
    const { data, error } = await supabase.rpc('inbound_stock_proposal', { p_doc: docId });
    if (error) throw error;
    return data as unknown as StockProposal;
  },

  async receiveProposed(pendingIds: string[]): Promise<{ approved: number; failed: number; errors: { id: string; error: string }[] }> {
    const { data, error } = await supabase.rpc('bulk_approve_pending_warehouse_items', {
      p_ids: pendingIds, p_overrides: { add_to_stock: true },
    });
    if (error) throw error;
    return data as unknown as { approved: number; failed: number; errors: { id: string; error: string }[] };
  },

  transmit(eventId: string): Promise<DeliveryTransmitResult> {
    return deliveryLifecycleService.transmit(eventId);
  },

  async discard(eventId: string): Promise<void> {
    const { error } = await supabase.rpc('discard_unfiled_delivery_event', { p_event: eventId });
    if (error) throw error;
  },

  async differences(workspaceId: string, openOnly = true): Promise<ReceiptDifference[]> {
    const { data, error } = await supabase.rpc('inbound_receipt_differences', {
      p_workspace: workspaceId, p_open_only: openOnly,
    });
    if (error) throw error;
    return (data ?? []) as unknown as ReceiptDifference[];
  },

  async openReceivingNote(docId: string): Promise<string> {
    const { data, error } = await supabase.rpc('open_receiving_note_for_difference', { p_doc: docId });
    if (error) throw error;
    return data as unknown as string;
  },

  async openSupplierClaim(docId: string): Promise<string> {
    const { data, error } = await supabase.rpc('open_supplier_claim_for_difference', { p_doc: docId });
    if (error) throw error;
    return data as unknown as string;
  },

  async reconcile(docId: string): Promise<{ resolved: { event_id: string; mark: string }[]; released: string[]; note?: string }> {
    const { data, error } = await supabase.functions.invoke('finance-mydata-delivery', {
      body: { action: 'reconcile', inbound_document_id: docId },
    });
    if (error) throw await edgeError(error);
    return data as { resolved: { event_id: string; mark: string }[]; released: string[] };
  },
};
