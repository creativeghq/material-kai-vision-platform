import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { flowActionsToSteps, stepsToFlowActions, type MailRuleSpec, type MailRuleStep } from '@/modules/messaging/mailRules';
import type { InboxAttachmentDocument } from './inboxApi';
import type { Json } from '@/integrations/supabase/types';

export interface MailDocumentContext {
  company: { id: string; name: string; country_code: string | null; vat_number: string | null } | null;
  bill: { id: string; supplier_bill_number: string | null; status: string; amount_due: number; total: number; currency: string } | null;
  inbound: { id: string; status: string; created_supplier_bill_id: string | null } | null;
  order: { id: string; order_number: string | null; order_type: string; status: string } | null;
}

export interface MailRule {
  id: string; name: string; active: boolean; rule: MailRuleSpec;
  /** Null when it was changed in Automations into something this screen cannot show. */
  steps: MailRuleStep[] | null;
  isPrivate: boolean; matched30d: number; awaiting: number;
}

export interface MailRuleDraft {
  understood: boolean; problem: string | null; name: string; rule: MailRuleSpec; steps: MailRuleStep[]; missing_address_for: string | null;
}

export interface MailRuleMatch { id: string; title: string | null; from_label: string | null; reason: string | null; created_at: string; rule_name: string; action_url: string | null }

/** `id` is what a rule keeps in `sources`. */
export interface MailRuleMailbox { id: string; label: string; personal: boolean }

export const INBOX_MAILBOX: MailRuleMailbox = { id: 'inbox', label: 'Platform Inbox', personal: false };

export const mailRulesApi = {
  /** The platform Inbox and every connected mailbox the caller may make a rule for. */
  async mailboxes(workspaceId: string): Promise<MailRuleMailbox[]> {
    const { data: { session } } = await supabase.auth.getSession();
    const { data, error } = await supabase.from('mail_accounts').select('id, email, is_shared, user_id')
      .eq('workspace_id', workspaceId).neq('status', 'disconnected').order('created_at');
    if (error) throw new Error(error.message);
    return [INBOX_MAILBOX, ...(data ?? []).filter((m) => m.is_shared || m.user_id === session?.user.id)
      .map((m) => ({ id: m.id, label: m.email, personal: !m.is_shared }))];
  },

  async documentContext(workspaceId: string, d: InboxAttachmentDocument | null, senderEmail: string | null, threadId: string | null): Promise<MailDocumentContext> {
    const { data, error } = await supabase.rpc('mail_document_context', {
      p_workspace_id: workspaceId, p_issuer_vat: d?.issuer_vat, p_issuer_name: d?.issuer, p_document_number: d?.document_number,
      p_sender_email: senderEmail ?? undefined, p_thread_id: threadId ?? undefined,
    });
    if (error) throw new Error(error.message);
    return data as unknown as MailDocumentContext;
  },

  async list(workspaceId: string): Promise<MailRule[]> {
    const { data, error } = await supabase.rpc('list_mail_rules', { p_workspace_id: workspaceId });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id, name: r.name, active: r.status === 'active', rule: (r.rule as unknown as MailRuleSpec | null) ?? { sources: ['inbox'], when: {} },
      steps: flowActionsToSteps(r.graph), isPrivate: r.is_private, matched30d: Number(r.matched_30d), awaiting: Number(r.awaiting),
    }));
  },

  async draft(workspaceId: string, words: string): Promise<MailRuleDraft> {
    const { data, error } = await supabase.functions.invoke('inbox-api', { body: { action: 'draft_mail_rule', workspace_id: workspaceId, words } });
    if (error) throw await edgeError(error, 'The rule could not be worked out');
    return (data as { draft: MailRuleDraft }).draft;
  },

  async save(workspaceId: string, r: { id?: string; name: string; rule: MailRuleSpec; steps: MailRuleStep[]; active: boolean }): Promise<void> {
    const { error } = await supabase.rpc('save_mail_rule', {
      p_workspace_id: workspaceId, p_name: r.name, p_rule: r.rule as unknown as Json,
      p_actions: stepsToFlowActions(r.steps) as unknown as Json, p_active: r.active, p_flow_id: r.id,
    });
    if (error) throw new Error(error.message);
  },

  async setActive(workspaceId: string, id: string, active: boolean): Promise<void> {
    const { error } = await supabase.rpc('toggle_simple_flow', { p_workspace_id: workspaceId, p_flow_id: id, p_active: active });
    if (error) throw new Error(error.message);
  },

  async remove(workspaceId: string, id: string): Promise<void> {
    const { error } = await supabase.rpc('delete_simple_flow', { p_workspace_id: workspaceId, p_flow_id: id });
    if (error) throw new Error(error.message);
  },

  async waiting(workspaceId: string): Promise<MailRuleMatch[]> {
    const { data, error } = await supabase.from('mail_rule_matches')
      .select('id, title, from_label, reason, created_at, event_data, flows(name)')
      .eq('workspace_id', workspaceId).eq('status', 'awaiting').order('created_at', { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((m) => ({
      id: m.id, title: m.title, from_label: m.from_label, reason: m.reason, created_at: m.created_at,
      rule_name: (m.flows as unknown as { name: string } | null)?.name ?? 'Rule',
      action_url: (m.event_data as { action_url?: string } | null)?.action_url ?? null,
    }));
  },

  async waitingCount(workspaceId: string): Promise<number> {
    const { count, error } = await supabase.from('mail_rule_matches').select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId).eq('status', 'awaiting');
    if (error) throw new Error(error.message);
    return count ?? 0;
  },

  async decide(matchId: string, approve: boolean): Promise<void> {
    const { data, error } = await supabase.functions.invoke('flow-engine', { body: { action: 'decide-match', match_id: matchId, approve } });
    if (error) throw await edgeError(error, 'That could not be done');
    const r = data as { success?: boolean; error?: string };
    if (r?.success === false) throw new Error(r.error || 'The rule did not finish.');
  },
};
