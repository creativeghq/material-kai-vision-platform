import { inboxAutopilotSettings, supabase } from '../lib/runtime.ts';

export interface CustomerThread {
  /** Set only when the account tools may answer about this person's own documents. */
  account: { workspaceId: string; contactId: string; companyId: string | null; publicAppUrl: string } | null;
  /** The reply is readable by a social account's whole audience. */
  publicThread: boolean;
  factsBlock: string;
  workspaceId: string | null;
}

/**
 * Who the customer on a thread is, read from the thread and its participants and never from the
 * message, which is what lets the account tools be trusted.
 */
export async function resolveCustomerThread(customerThreadId: string | null, workspaceId: string): Promise<CustomerThread> {
  const scope: CustomerThread = { account: null, publicThread: false, factsBlock: '', workspaceId: null };
  if (!customerThreadId) return scope;
  try {
    const { data: threadRow } = await supabase
      .from('inbox_threads').select('workspace_id, channel, metadata')
      .eq('id', customerThreadId).maybeSingle();
    const t = (threadRow || {}) as { workspace_id?: string; channel?: string; metadata?: Record<string, unknown> };

    // A reply posted under our OWN social post is readable by the account's whole audience.
    // `social` covers both that and a private DM, so the kind has to be checked explicitly.
    scope.publicThread = t.channel === 'social' && (t.metadata || {}).social_kind === 'comments';

    // Belt and braces on tenancy: the thread's own workspace wins over anything the caller
    // passed. A service-role caller naming thread A and workspace B must not read B's data.
    const threadWorkspace = t.workspace_id || workspaceId;

    const { allowAccountData } = await inboxAutopilotSettings(supabase, threadWorkspace);

    // The ONE derivation of who the customer on a thread is — contact AND the company the
    // platform links them to — shared with inbox-api's rail and card resolver, so the account
    // tools answer about the same party the member sees.
    const { threadCustomerParty } = await import('../../_shared/inbox-customer-party.ts');
    const party = await threadCustomerParty(supabase, customerThreadId);
    scope.workspaceId = threadWorkspace;

    try {
      const { formatThreadFacts } = await import('../../_shared/inbox-conversation.ts');
      const partyOr = [party.contactId && `customer_contact_id.eq.${party.contactId}`, party.companyId && `customer_company_id.eq.${party.companyId}`]
        .filter(Boolean).join(',');
      const [{ data: firstMsg }, { data: contactRow }, { data: companyRow }, { data: quoted }, { data: invoiced }] = await Promise.all([
        supabase.from('inbox_messages').select('sender_participant_id, metadata')
          .eq('thread_id', customerThreadId).in('message_type', ['text', 'agent']).is('deleted_at', null)
          .order('created_at', { ascending: true }).limit(1).maybeSingle(),
        party.contactId
          ? supabase.from('crm_contacts').select('is_supplier').eq('id', party.contactId).maybeSingle()
          : Promise.resolve({ data: null }),
        party.companyId
          ? supabase.from('crm_companies').select('is_supplier').eq('id', party.companyId).maybeSingle()
          : Promise.resolve({ data: null }),
        partyOr
          ? supabase.from('quotes').select('id').eq('workspace_id', threadWorkspace).or(partyOr).limit(1).maybeSingle()
          : Promise.resolve({ data: null }),
        partyOr
          ? supabase.from('invoices').select('id').eq('workspace_id', threadWorkspace).or(partyOr).limit(1).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const first = firstMsg as { sender_participant_id?: string | null; metadata?: { direction?: string } | null } | null;
      let firstSenderType: string | null = null;
      if (first?.sender_participant_id) {
        const { data: sp } = await supabase.from('inbox_participants')
          .select('participant_type').eq('id', first.sender_participant_id).maybeSingle();
        firstSenderType = (sp as { participant_type?: string } | null)?.participant_type ?? null;
      }
      const dir = first?.metadata?.direction;
      // `is_client` defaults TRUE on every contact, so only an explicit supplier flag or a real quote or invoice counts.
      scope.factsBlock = formatThreadFacts({
        channel: t.channel || 'unknown',
        openedBy: !first ? 'unknown'
          : (firstSenderType === 'member' || firstSenderType === 'agent' || dir === 'outgoing') ? 'us'
          : (firstSenderType === 'customer' || dir === 'incoming') ? 'them' : 'unknown',
        counterparty: (contactRow as { is_supplier?: boolean } | null)?.is_supplier || (companyRow as { is_supplier?: boolean } | null)?.is_supplier
          ? 'supplier'
          : quoted || invoiced ? 'customer' : 'unknown',
      });
    } catch (factsErr) {
      console.warn('[agent-chat] thread facts unavailable:', factsErr instanceof Error ? factsErr.message : factsErr);
    }

    // Withheld entirely on a public thread. Refusing in the prompt is not enough while the tool
    // is still callable — a balance is one sentence away from being published under a post.
    if (allowAccountData && party.contactId && !scope.publicThread) {
      scope.account = {
        workspaceId: threadWorkspace,
        contactId: party.contactId,
        companyId: party.companyId,
        publicAppUrl: Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr',
      };
    }
  } catch (scopeErr) {
    // No scope means no account tools; anything account-specific is escalated to a person.
    console.warn('[agent-chat] customer thread scope resolve failed:', scopeErr instanceof Error ? scopeErr.message : scopeErr);
  }
  return scope;
}
