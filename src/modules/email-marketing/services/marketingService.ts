/** Email Marketing service — workspace-scoped campaigns + templates for the tenant module. */
import { supabase } from '@/integrations/supabase/client';
import type { ConsentBasis } from '../consentBasis';
import type { Json } from '@/integrations/supabase/types';
import { edgeError } from '@/utils/edgeError';

export interface EmailCopyWarning { code: string; message: string }
export interface EmailCopyDraft {
  subjects: { angle: string; text: string; char_count: number; warnings: EmailCopyWarning[] }[];
  preview_text: { text: string; char_count: number; warnings: EmailCopyWarning[] };
  body: { headline: string; opening: string; points: string[]; cta_text: string; ps: string };
  body_warnings: EmailCopyWarning[];
  avoid_hits: string[];
}

export type CampaignStatus =
  | 'draft' | 'scheduled' | 'sending' | 'sent' | 'partial_failure' | 'paused' | 'cancelled';

export interface MarketingCampaign {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  status: CampaignStatus;
  template_id: string | null;
  subject_line: string | null;
  preview_text: string | null;
  scheduled_at: string | null;
  sent_at: string | null;
  recipient_count: number;
  metadata: Record<string, any> | null;
  created_at: string;
  template?: { id: string; name: string } | null;
}

export interface MarketingTemplate {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  subject_template: string | null;
  is_active: boolean;
  updated_at: string;
}

export interface CrmCategory {
  id: string;
  name: string;
  slug: string;
  kind: string | null;
}

export interface AudienceRecipient {
  email: string;
  member_kind: string | null;
  crm_contact_id: string | null;
  crm_company_id: string | null;
  display_name: string | null;
  /** Why this address may (or may not) be mailed — derived in SQL, never decided here (#357 AE-8). */
  consent_basis: ConsentBasis;
  mailable: boolean;
}

export {
  CONSENT_BASIS_LABEL,
  CONSENT_BASIS_REMEDY,
  summarizeAudienceConsent,
} from '../consentBasis';
export type { ConsentBasis, AudienceConsentSummary } from '../consentBasis';

/**
 * What a campaign is addressed to — stored verbatim as `campaigns.audience_filter` and resolved by
 * `resolve_campaign_audience`. This is the ONLY audience shape; the admin page's old
 * `{ type, emails, recipients }` variant is retired (two schemas in one jsonb column meant a
 * campaign created on one page resolved to zero recipients on the other).
 */
export interface CampaignAudience {
  category_ids: string[];
  manual_emails: string[];
  contact_ids?: string[];
  member_user_ids?: string[];
  include_all_contacts?: boolean;
  include_all_members?: boolean;
}

function randomSlugSuffix(): string {
  // 8 hex chars — enough to keep the globally-unique email_templates.slug from colliding.
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0');
}

/**
 * A business document whose email body a workspace template can replace.
 *
 * The vocabulary exists in three places and all three must agree: this list, the CHECK on
 * `workspace_document_email_templates.document_kind`, and `DOCUMENT_EMAIL_VARIABLES` in the edge
 * helper that fills the placeholders. Adding a kind without the third is an assignment that
 * saves, shows as assigned, and changes nothing about the email.
 */
export const DOCUMENT_EMAIL_KINDS = [
  {
    kind: 'invoice' as const,
    label: 'Invoice Emails',
    /** Refused by `assert_document_email_template_binding` when the template omits one. */
    required: ['invoice_number', 'total'],
    variables: ['invoice_number', 'customer_name', 'sender_name', 'total', 'currency', 'due_date', 'pay_url', 'rf_code', 'fiscal_mark', 'fiscal_qr_url', 'account_url'],
  },
  {
    kind: 'quote' as const,
    label: 'Quote Emails',
    required: ['view_url'],
    variables: ['quote_title', 'quote_number', 'customer_name', 'sender_name', 'total', 'currency', 'expires_at', 'view_url', 'message', 'account_url'],
  },
  {
    kind: 'invoice_reminder' as const,
    label: 'Payment Reminder Emails',
    required: ['invoice_number', 'amount_due', 'pay_url'],
    variables: ['invoice_number', 'customer_name', 'sender_name', 'total', 'amount_due', 'currency', 'due_date', 'due_sentence', 'days_overdue', 'pay_url', 'rf_code', 'bank_details', 'revtag', 'account_url', 'fiscal_mark'],
  },
  {
    kind: 'order' as const,
    label: 'Order Confirmation Emails',
    required: ['document_number', 'view_url'],
    variables: ['document_number', 'customer_name', 'sender_name', 'total', 'currency', 'view_url', 'account_url'],
  },
  {
    kind: 'purchase_order' as const,
    label: 'Purchase Order Emails',
    required: ['document_number'],
    variables: ['document_number', 'supplier_name', 'sender_name', 'total', 'currency', 'view_url', 'message'],
  },
  {
    kind: 'credit_note' as const,
    label: 'Credit Note Emails',
    required: ['document_number'],
    variables: ['document_number', 'invoice_number', 'customer_name', 'sender_name', 'total', 'currency', 'view_url', 'fiscal_mark', 'fiscal_qr_url', 'account_url'],
  },
  {
    kind: 'delivery_note' as const,
    label: 'Delivery Note Emails',
    required: ['document_number'],
    variables: ['document_number', 'customer_name', 'sender_name', 'transport_date', 'view_url', 'fiscal_mark', 'fiscal_qr_url', 'account_url'],
  },
  {
    kind: 'statement' as const,
    label: 'Statement Emails',
    required: ['balance'],
    variables: ['customer_name', 'sender_name', 'balance', 'currency', 'message', 'pay_url', 'pdf_url', 'account_url'],
  },
] as const;

export type DocumentEmailKind = typeof DOCUMENT_EMAIL_KINDS[number]['kind'];

class MarketingService {
  // ── Templates ──────────────────────────────────────────────────────────────
  async listTemplates(workspaceId: string): Promise<MarketingTemplate[]> {
    const { data, error } = await supabase
      .from('email_templates')
      .select('id, name, slug, description, subject_template, is_active, updated_at')
      .eq('workspace_id', workspaceId)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return (data || []) as MarketingTemplate[];
  }

  /** Create a workspace-scoped marketing template with a globally-unique auto slug, then return
   *  its id so the caller can open the builder. */
  async createTemplate(workspaceId: string, input: { name: string; description?: string; html?: string }): Promise<string> {
    const { data: { user } } = await supabase.auth.getUser();
    const base = input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 40) || 'template';
    const slug = `mkt-${base}-${randomSlugSuffix()}`;
    const { data, error } = await supabase
      .from('email_templates')
      .insert({
        workspace_id: workspaceId,
        name: input.name.trim(),
        slug,
        description: input.description?.trim() || null,
        category: 'marketing',
        subject_template: '',
        html_template: input.html ?? '',
        text_template: '',
        variables: [],
        is_active: false,
        created_by: user?.id ?? null,
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id as string;
  }

  // ── Document email assignments ─────────────────────────────────────────────
  //
  // Which template replaces the built-in body of an invoice / quote email. Absent = the built-in
  // body, which is what every workspace gets until it deliberately assigns one.

  /** Current assignments for a workspace, as `{ invoice: <templateId>, ... }`. */
  async listDocumentAssignments(workspaceId: string): Promise<Partial<Record<DocumentEmailKind, string>>> {
    const { data, error } = await supabase
      .from('workspace_document_email_templates')
      .select('document_kind, template_id')
      .eq('workspace_id', workspaceId);
    if (error) throw error;
    const out: Partial<Record<DocumentEmailKind, string>> = {};
    for (const r of (data ?? []) as Array<{ document_kind: DocumentEmailKind; template_id: string }>) {
      out[r.document_kind] = r.template_id;
    }
    return out;
  }

  /**
   * Point a document kind at a template, or clear it (`templateId = null`) to go back to the
   * built-in body. The DB trigger refuses a template from another workspace, an inactive one, or
   * one missing the placeholders that kind requires — so a rejection here is a real answer to
   * show the operator, not a failure to swallow.
   */
  async setDocumentAssignment(workspaceId: string, kind: DocumentEmailKind, templateId: string | null): Promise<void> {
    if (!templateId) {
      const { error } = await supabase
        .from('workspace_document_email_templates')
        .delete()
        .eq('workspace_id', workspaceId)
        .eq('document_kind', kind);
      if (error) throw error;
      return;
    }
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase
      .from('workspace_document_email_templates')
      .upsert({
        workspace_id: workspaceId,
        document_kind: kind,
        template_id: templateId,
        updated_at: new Date().toISOString(),
        updated_by: user?.id ?? null,
      }, { onConflict: 'workspace_id,document_kind' });
    if (error) throw error;
  }

  async deleteTemplate(id: string): Promise<void> {
    const { error } = await supabase.from('email_templates').delete().eq('id', id);
    if (error) throw error;
  }

  // ── Audience ───────────────────────────────────────────────────────────────
  /** Platform categories plus this workspace's own (the RPC checks membership). */
  async listCategories(workspaceId: string): Promise<CrmCategory[]> {
    const { data, error } = await supabase.rpc('list_crm_categories', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data || []) as CrmCategory[];
  }

  /**
   * THE audience read. One RPC resolves every source (category members, whole-contact-book,
   * workspace members, hand-picked records, typed addresses), deduped by address, unsubscribe-
   * suppressed and workspace-scoped — so the preview a user approves is exactly the row set that
   * gets materialized. Never union or de-dupe audience sources in TypeScript.
   */
  async resolveAudience(workspaceId: string, audience: CampaignAudience): Promise<AudienceRecipient[]> {
    // PostgREST caps a set-returning RPC at 1,000 rows; the RPC orders by email, so ranges are stable.
    const PAGE = 1000;
    const all: AudienceRecipient[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .rpc('resolve_campaign_audience', { p_workspace_id: workspaceId, p_audience: audience as unknown as Json })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const rows = (data || []) as AudienceRecipient[];
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  }

  // ── Campaigns ──────────────────────────────────────────────────────────────
  async listCampaigns(workspaceId: string): Promise<MarketingCampaign[]> {
    const { data, error } = await supabase
      .from('campaigns')
      .select('*, template:email_templates(id, name)')
      .eq('workspace_id', workspaceId)
      .eq('channel_type', 'email')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as MarketingCampaign[];
  }

  /**
   * Create a campaign + its recipient rows in the active workspace. `sendNow` sets status to
   * 'sending' immediately (the cron picks it up next tick); otherwise draft, or scheduled when a
   * future time is given.
   */
  async createCampaign(
    workspaceId: string,
    input: {
      name: string;
      description?: string;
      template_id: string;
      subject_line?: string;
      preview_text?: string;
      audience: CampaignAudience;
      schedule: 'now' | 'draft' | 'later';
      scheduled_at?: string | null;
    },
  ): Promise<string> {
    const { data: { user } } = await supabase.auth.getUser();

    const status: CampaignStatus =
      input.schedule === 'now' ? 'sending' : input.schedule === 'later' ? 'scheduled' : 'draft';
    const scheduledAt = input.schedule === 'later' ? (input.scheduled_at ?? null) : null;

    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .insert({
        workspace_id: workspaceId,
        channel_type: 'email',
        name: input.name.trim(),
        description: input.description?.trim() || null,
        template_id: input.template_id,
        subject_line: input.subject_line?.trim() || null,
        preview_text: input.preview_text?.trim() || null,
        audience_filter: input.audience as unknown as Json,
        status,
        scheduled_at: scheduledAt,
        recipient_count: 0,
        created_by: user?.id ?? null,
      })
      .select('id')
      .single();
    if (campErr) throw campErr;

    const campaignId = campaign.id as string;
    // Materialize from the stored filter, not from a client-built list: the two can disagree, and
    // when they did the campaign sent to whatever the page happened to be holding.
    await this.ensureRecipients(campaignId);
    return campaignId;
  }

  /** Subject options, preview text and a body outline in the chosen website's voice. Spends credits. */
  async writeCopy(workspaceId: string, input: { brief: string; audience?: string; website_id?: string | null }): Promise<EmailCopyDraft> {
    const { data, error } = await supabase.functions.invoke('generate-email-copy', {
      body: { workspace_id: workspaceId, brief: input.brief, audience: input.audience || undefined, website_id: input.website_id || undefined },
    });
    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Could not write the copy');
    return data as EmailCopyDraft;
  }

  async setStatus(campaignId: string, next: CampaignStatus, fromStatuses: CampaignStatus[]): Promise<void> {
    let q = supabase.from('campaigns').update({ status: next }).eq('id', campaignId);
    if (fromStatuses.length === 1) q = q.eq('status', fromStatuses[0]);
    else q = q.in('status', fromStatuses);
    const { data, error } = await q.select('id');
    if (error) throw error;
    if (!data?.length) throw new Error(`The campaign is no longer ${fromStatuses.join(' or ')}, or you cannot change it — refresh and try again.`);
  }

  /** Ensure a campaign has recipient rows before it sends, from its OWN stored audience_filter.
   *  Idempotent and additive — safe to call on every create and every start. Agent-created drafts
   *  used to reach the processor with no rows at all, so "send" was a status flip that emailed
   *  nobody; that is why this exists. Returns the recipient count. */
  async ensureRecipients(campaignId: string): Promise<number> {
    const { data, error } = await supabase.rpc('campaign_materialize_recipients', { p_campaign_id: campaignId });
    if (error) throw error;
    return (data as number) ?? 0;
  }

  async startCampaign(id: string) {
    const { data: row, error: readErr } = await supabase.from('campaigns').select('status').eq('id', id).maybeSingle();
    if (readErr) throw readErr;
    if ((row as { status?: string } | null)?.status === 'paused') return this.resumeCampaign(id);
    const { error } = await supabase.rpc('start_campaign', { p_campaign_id: id });
    if (error && /no recipients/i.test(error.message)) {
      throw new Error(
        'This campaign resolves to 0 mailable recipients. Either the audience is empty, or every ' +
        'address in it is held back for want of a lawful basis — a contact with marketing consent ' +
        'unticked, or a typed address that matches nobody in your contacts.',
      );
    }
    if (error) throw new Error(error.message);
  }
  pauseCampaign(id: string) { return this.setStatus(id, 'paused', ['sending']); }
  /** Resume a paused campaign — also clears the stale amber "blocked" banner (the processor only
   *  cleared it on the credits path, so a manual resume left it lingering). */
  async resumeCampaign(id: string) {
    const { data, error: readErr } = await supabase.from('campaigns').select('metadata').eq('id', id).maybeSingle();
    if (readErr) throw readErr;
    const md = { ...(((data as any)?.metadata) || {}) };
    delete (md as Record<string, unknown>).blocked_reason;
    delete (md as Record<string, unknown>).blocked_message;
    const { data: resumed, error } = await supabase.from('campaigns').update({ status: 'sending', metadata: md }).eq('id', id).eq('status', 'paused').select('id');
    if (error) throw error;
    if (!resumed?.length) throw new Error('The campaign is no longer paused, or you cannot change it — refresh and try again.');
  }
  cancelCampaign(id: string) { return this.setStatus(id, 'cancelled', ['draft', 'scheduled', 'sending', 'paused']); }

  async deleteCampaign(id: string): Promise<void> {
    const { error } = await supabase.from('campaigns').delete().eq('id', id).eq('status', 'draft');
    if (error) throw error;
  }

  /** Pull fresh delivery/open/click/bounce status from the workspace's OWN Resend account and
   *  update campaign_recipients. Returns how many rows were refreshed. */
  async syncStats(campaignId: string, workspaceId: string): Promise<{ updated: number; synced: number; by_status: Record<string, number>; capped: boolean; total_dispatched: number | null }> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'sync-campaign-stats', campaign_id: campaignId, workspace_id: workspaceId },
    });
    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Failed to sync stats');
    return { updated: data.updated ?? 0, synced: data.synced ?? 0, by_status: data.by_status ?? {}, capped: !!data.capped, total_dispatched: data.total_dispatched ?? null };
  }

  // ── Resend audience / contacts sync ──────────────────────────────────────────
  async listResendContacts(workspaceId: string): Promise<ResendContactsResult> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'resend-contacts', workspace_id: workspaceId },
    });
    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Failed to load contacts');
    return {
      allowed: !!data.allowed,
      contacts: (data.contacts || []) as ResendContact[],
      auto_sync: !!data.auto_sync,
      last_synced_at: data.last_synced_at ?? null,
      last_sync_count: data.last_sync_count ?? null,
      last_sync_error: data.last_sync_error ?? null,
      provider_label: data.provider_label ?? null,
    };
  }

  async syncResendContacts(workspaceId: string): Promise<{ added: number; already: number; unsubscribed: number; failed: number; total_crm: number; capped: boolean }> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'sync-resend-contacts', workspace_id: workspaceId },
    });
    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Failed to sync contacts');
    return {
      added: data.added ?? 0, already: data.already ?? 0, unsubscribed: data.unsubscribed ?? 0,
      failed: data.failed ?? 0, total_crm: data.total_crm ?? 0, capped: !!data.capped,
    };
  }

  async setContactAutoSync(workspaceId: string, autoSync: boolean): Promise<void> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'set-resend-contact-sync', workspace_id: workspaceId, auto_sync: autoSync },
    });
    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Failed to update setting');
  }

  async getStats(campaignId: string): Promise<CampaignStats> {
    const { data, error } = await supabase.rpc('get_marketing_campaign_stats' as any, { p_campaign_id: campaignId } as any);
    if (error) throw error;
    return data as unknown as CampaignStats;
  }
}

export interface CampaignStats {
  total: number; pending: number; sent: number; delivered: number;
  opened: number; clicked: number; bounced: number; complained: number; failed: number;
  held_unsubscribed: number; unsubscribed_after_send: number;
}

export interface ResendContact {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  unsubscribed: boolean;
  created_at: string | null;
}

export interface ResendContactsResult {
  allowed: boolean;
  contacts: ResendContact[];
  auto_sync: boolean;
  last_synced_at: string | null;
  last_sync_count: number | null;
  last_sync_error: string | null;
  provider_label: string | null;
}

export const marketingService = new MarketingService();
