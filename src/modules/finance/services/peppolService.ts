import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { getErrorMessage } from '@/utils/errorText';
import type { useToast } from '@/hooks/use-toast';

export interface PeppolConnection {
  legal_entity_id: number; legal_entity_name: string | null; identifiers: string[]; key_hint: string | null;
  enabled: boolean; last_received_at: string | null; last_error: string | null;
}

export interface PeppolReceived { received: number; matched: number; delivery_updates: number; remaining: boolean; error: string | null }

export interface PeppolTransmission {
  receiver: string; status: 'sending' | 'unknown' | 'submitted' | 'delivered' | 'failed'; error: string | null; created_at: string; updated_at: string;
}

export type PeppolDocument = { invoice_id: string } | { credit_note_id: string };

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('finance-peppol', { body });
  if (error) throw await edgeError(error);
  return data as T;
}

export const peppolService = {
  async connection(workspaceId: string): Promise<PeppolConnection | null> {
    const { data, error } = await supabase.from('workspace_peppol_credentials' as never)
      .select('legal_entity_id, legal_entity_name, identifiers, key_hint, enabled, last_received_at, last_error')
      .eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw error;
    return (data as PeppolConnection | null) ?? null;
  },
  connect: (workspaceId: string, apiKey: string, legalEntityId: string) =>
    call<{ ok: boolean; name: string | null; identifiers: number }>({ action: 'credentials', workspace_id: workspaceId, api_key: apiKey, legal_entity_id: legalEntityId }),
  disconnect: (workspaceId: string) => call<{ ok: boolean }>({ action: 'credentials', workspace_id: workspaceId, disconnect: true }),
  receive: (workspaceId: string) => call<PeppolReceived>({ action: 'receive', workspace_id: workspaceId }),
  send: (workspaceId: string, doc: PeppolDocument) =>
    call<{ ok: boolean; status?: string; receiver?: string; not_listed?: boolean; error?: string }>({ action: 'send', workspace_id: workspaceId, ...doc }),
  status: (workspaceId: string, doc: PeppolDocument) =>
    call<{ transmission: PeppolTransmission | null; check_error?: string | null }>({ action: 'status', workspace_id: workspaceId, ...doc }),
};

/** Says where a document already sent stands, else sends it; a customer who is not on Peppol gets the PDF by email. */
export async function sendByPeppol(
  workspaceId: string, doc: PeppolDocument, toast: ReturnType<typeof useToast>['toast'], emailPdf: () => Promise<void>,
): Promise<void> {
  try {
    const { transmission: t, check_error } = await peppolService.status(workspaceId, doc);
    if (t && (t.status === 'submitted' || t.status === 'delivered')) {
      const delivered = t.status === 'delivered';
      toast({
        title: delivered ? 'Delivered through Peppol' : 'Sent through Peppol',
        description: check_error ? `To ${t.receiver}. Delivery could not be checked: ${check_error}` : `To ${t.receiver}${delivered ? '' : '. Not confirmed as delivered yet.'}`,
      });
      return;
    }
    const out = await peppolService.send(workspaceId, doc);
    if (out.ok) { toast({ title: 'Sent through Peppol', description: `To ${out.receiver}` }); return; }
    if (out.not_listed) {
      toast({ title: 'Not on Peppol, sending the PDF by email', description: out.error });
      await emailPdf();
      return;
    }
    toast({ title: 'Not sent', description: out.error, variant: 'destructive' });
  } catch (err) {
    toast({ title: 'Not sent', description: getErrorMessage(err), variant: 'destructive' });
  }
}
