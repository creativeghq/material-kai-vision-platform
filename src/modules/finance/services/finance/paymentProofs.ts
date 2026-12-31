import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { fileToBase64 } from '@/services/receiptScanService';
import type { PublicPaymentProof, InvoicePaymentProof } from './types/payPage';

export const paymentProofsMethods = {
  async uploadPaymentProof(payToken: string, file: File, note?: string): Promise<PublicPaymentProof> {
    const fileBase64 = await fileToBase64(file);
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { pay_token: payToken, upload_proof: { file_base64: fileBase64, file_name: file.name, note: note || undefined } },
    });
    if (error) throw await edgeError(error);
    if (!data?.proof) throw new Error(data?.error ?? 'The receipt could not be uploaded.');
    return data.proof as PublicPaymentProof;
  },

  async listInvoicePaymentProofs(invoiceId: string): Promise<InvoicePaymentProof[]> {
    const { data, error } = await supabase.rpc('get_invoice_payment_proofs', { p_invoice_id: invoiceId });
    if (error) throw error;
    return (data ?? []) as unknown as InvoicePaymentProof[];
  },

  async pollPaymentProofs(payToken: string): Promise<PublicPaymentProof[]> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', { body: { pay_token: payToken, proofs_only: true } });
    if (error) throw await edgeError(error);
    return (data?.proofs ?? []) as PublicPaymentProof[];
  },

  /** Book the transfer a receipt shows. Issues a fully paid draft first; replay-safe per receipt. */
  async confirmPaymentProof(proofId: string, input: { amount: number; paidOn: string; bankAccountId: string | null }): Promise<{
    payment_id: string | null; duplicate: boolean; issued: { display_number: string | null } | null; issue_error: string | null;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { confirm_proof: { proof_id: proofId, amount: input.amount, paid_on: input.paidOn, bank_account_id: input.bankAccountId } },
    });
    if (error) throw await edgeError(error);
    if (!data?.ok) throw new Error(data?.error ?? 'The payment could not be recorded.');
    return data;
  },

  async recheckPaymentProof(proofId: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', { body: { recheck_proof: { proof_id: proofId } } });
    if (error) throw await edgeError(error);
    if (!data?.ok) throw new Error(data?.error ?? 'The receipt could not be checked.');
  },

  async paymentProofUrl(proof: Pick<InvoicePaymentProof, 'storage_bucket' | 'storage_object_path'>): Promise<string> {
    const { data, error } = await supabase.storage.from(proof.storage_bucket).createSignedUrl(proof.storage_object_path, 60 * 10);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? 'The receipt could not be opened.');
    return data.signedUrl;
  },

  /** The reviewer and time are stamped by the table trigger, never sent from here. */
  async setPaymentProofStatus(proofId: string, status: InvoicePaymentProof['status']): Promise<void> {
    const { data, error } = await supabase.from('invoice_payment_proofs')
      .update({ status }).eq('id', proofId).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Only a workspace owner or admin can review payment receipts.');
  },
};
