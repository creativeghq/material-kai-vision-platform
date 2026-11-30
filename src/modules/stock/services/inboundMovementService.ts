import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { deliveryLifecycleService, type DeliveryTransmitResult } from '@/modules/finance/services/deliveryLifecycleService';
import type { InboundMovement, InboundReceipt, ReceiptCountInput, ReceiptDifference } from '../inboundReceiptRules';

export const inboundMovementService = {
  async list(workspaceId: string, scope: 'awaiting' | 'recent'): Promise<InboundMovement[]> {
    const { data, error } = await supabase.rpc('list_inbound_movements' as never, {
      p_workspace: workspaceId, p_scope: scope,
    } as never);
    if (error) throw error;
    return (data ?? []) as unknown as InboundMovement[];
  },

  async record(docId: string, answer: { kind: 'confirm' } | { kind: 'reject'; reason: string }):
  Promise<{ event_id: string; receipt: InboundReceipt }> {
    const { data, error } = await supabase.rpc('record_inbound_delivery_event' as never, {
      p_doc: docId,
      p_event_type: answer.kind === 'confirm' ? 'ConfirmOutcome' : 'Rejection',
      p_outcome: answer.kind === 'confirm' ? 'FULL' : null,
      p_rejection_reason: answer.kind === 'reject' ? answer.reason : null,
    } as never);
    if (error) throw error;
    return data as unknown as { event_id: string; receipt: InboundReceipt };
  },

  transmit(eventId: string): Promise<DeliveryTransmitResult> {
    return deliveryLifecycleService.transmit(eventId);
  },

  async discard(eventId: string): Promise<void> {
    const { error } = await supabase.rpc('discard_unfiled_delivery_event' as never, { p_event: eventId } as never);
    if (error) throw error;
  },

  async recordCounts(docId: string, lines: ReceiptCountInput[]): Promise<void> {
    const { error } = await supabase.rpc('record_inbound_receipt_counts' as never, { p_doc: docId, p_lines: lines } as never);
    if (error) throw error;
  },

  async differences(workspaceId: string, openOnly = true): Promise<ReceiptDifference[]> {
    const { data, error } = await supabase.rpc('inbound_receipt_differences' as never, {
      p_workspace: workspaceId, p_open_only: openOnly,
    } as never);
    if (error) throw error;
    return (data ?? []) as unknown as ReceiptDifference[];
  },

  async openReceivingNote(docId: string): Promise<string> {
    const { data, error } = await supabase.rpc('open_receiving_note_for_difference' as never, { p_doc: docId } as never);
    if (error) throw error;
    return data as unknown as string;
  },

  async openSupplierClaim(docId: string): Promise<string> {
    const { data, error } = await supabase.rpc('open_supplier_claim_for_difference' as never, { p_doc: docId } as never);
    if (error) throw error;
    return data as unknown as string;
  },

  async paymentHold(docId: string): Promise<{ held: boolean; reason?: string }> {
    const { data, error } = await supabase.rpc('inbound_receipt_hold' as never, { p_doc: docId } as never);
    if (error) throw error;
    return data as unknown as { held: boolean; reason?: string };
  },

  async reconcile(docId: string): Promise<{ resolved: { event_id: string; mark: string }[]; released: string[] }> {
    const { data, error } = await supabase.functions.invoke('finance-mydata-delivery', {
      body: { action: 'reconcile', inbound_document_id: docId },
    });
    if (error) throw await edgeError(error);
    return data as { resolved: { event_id: string; mark: string }[]; released: string[] };
  },
};
