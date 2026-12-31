/**
 * Email Service
 * Handles email sending via Resend through Supabase Edge Functions.
 *
 * IMPORTANT: RESEND_API_KEY is stored as a Supabase Secret, NOT in environment variables.
 * All email operations go through the email-api Edge Function which has access to secrets.
 */

import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { emailProviderOf } from '@/modules/email/emailProviders';
import type { EmailProviderId } from '@/modules/email/emailProviders';

// Types
export interface EmailDomain {
  id: string;
  domain: string;
  verification_status: 'pending' | 'verified' | 'failed';
  /** Resend's own word, or `not_found` when Resend does not hold the domain. NULL = never asked. */
  provider_status?: string | null;
  /** When the provider was last asked. NULL renders as "not checked yet", never as a status. */
  provider_checked_at?: string | null;
  verification_token?: string;
  dkim_tokens?: string[];
  is_default: boolean;
  bounce_rate: number;
  complaint_rate: number;
  reputation_score?: number;
}

export interface EmailTemplate {
  id: string;
  name: string;
  slug: string;
  description?: string;
  subject_template: string;
  html_template: string;
  text_template?: string;
  react_code?: string;
  variables: string[];
  category: 'transactional' | 'marketing' | 'notification';
  is_active: boolean;
}

export interface SendEmailOptions {
  to: string | string[];
  from?: string;
  fromName?: string;
  subject: string;
  html?: string;
  text?: string;
  templateSlug?: string;
  /** Replaces the template's own subject (a campaign subject line, a [TEST] prefix). */
  subjectOverride?: string;
  variables?: Record<string, string>;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  /** Resend attachments — base64 content (no data: prefix). */
  attachments?: Array<{ filename: string; content: string }>;
  tags?: Record<string, string>;
  emailType?: 'transactional' | 'marketing' | 'notification';
  priority?: number;
  scheduledAt?: Date;
  /** Bind the send to a workspace so its OWN Resend BYOK key + verified sender is used. */
  workspaceId?: string;
  /** Fail closed (503 `workspace_sender_required`) instead of falling back to the platform
   *  sender when the workspace hasn't configured its own Resend. Set for all tenant business mail. */
  requireWorkspaceSender?: boolean;
  /** Minted once per send and kept across a failure — email-api replays a send it already made. */
  idempotencyKey?: string;
}

/** Structured error codes email-api returns so callers can branch (e.g. open the Connect-email modal). */
export type EmailSendErrorCode =
  | 'workspace_sender_required'
  | 'provider_not_configured'
  | 'workspace_email_quota_exceeded'
  | 'unknown';

/** Thrown by emailService.sendEmail. Carries the machine-readable `code` from email-api so UI
 *  can react — notably `workspace_sender_required` → prompt the user to connect their own email. */
export class EmailSendError extends Error {
  code: EmailSendErrorCode;
  constructor(message: string, code: EmailSendErrorCode) {
    super(message);
    this.name = 'EmailSendError';
    this.code = code;
  }
}

/** True when a send failed only because the workspace has no BYOK Resend configured yet. */
export function isSenderNotConfigured(err: unknown): err is EmailSendError {
  return err instanceof EmailSendError && err.code === 'workspace_sender_required';
}

export interface EmailLog {
  id: string;
  message_id?: string;
  to_email: string;
  from_email: string;
  subject: string;
  status: 'queued' | 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed';
  email_type?: string;
  sent_at?: string;
  delivered_at?: string;
  opened_at?: string;
  clicked_at?: string;
}

export interface EmailDesign {
  layoutHtml: string; brandName: string; brandUrl: string; logoUrl: string; logoDarkUrl: string; brandColor: string; footerNote: string;
}

export interface EmailDesignPreview {
  html: string; error: string | null; defaultLayout: string;
  palette: { button: string; buttonInk: string; ink: string } | null;
}

const PLATFORM_DESIGN_KEYS = {
  layoutHtml: 'default_layout_html', brandName: 'brand_name', brandUrl: 'brand_url',
  logoUrl: 'brand_logo_url', logoDarkUrl: 'brand_logo_dark_url', footerNote: 'brand_footer_note',
} as const;

export class EmailService {
  /**
   * Send an email via the email-api Edge Function (Resend)
   */
  async sendEmail(options: SendEmailOptions): Promise<{ messageId: string; logId: string }> {
    // email-api reads snake_case `workspace_id`; the rest of the options pass through as-is.
    const { workspaceId, ...rest } = options;
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: {
        action: 'send',
        ...rest,
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
      },
    });

    // Non-2xx from email-api is masked by the SDK — the real reason + machine code live in the
    // response body (error.context). Unwrap it so callers can branch on `code`.
    if (error) {
      let bodyErr: string | undefined;
      let code: EmailSendErrorCode = 'unknown';
      try {
        const body = await (error as any)?.context?.json?.();
        bodyErr = body?.error ?? body?.message;
        if (body?.code) code = body.code as EmailSendErrorCode;
      } catch { /* body not JSON — fall through */ }
      console.error('Email send failed:', code, bodyErr ?? error.message);
      throw new EmailSendError(bodyErr || error.message || 'Failed to send email', code);
    }

    if (!data?.success) {
      throw new EmailSendError(data?.error || 'Failed to send email', (data?.code as EmailSendErrorCode) || 'unknown');
    }
    if (!data.messageId) {
      throw new EmailSendError('Invalid response from email service', 'unknown');
    }
    return data;
  }

  /**
   * Get all email domains from the database
   */
  async getDomains(): Promise<EmailDomain[]> {
    const { data, error } = await supabase
      .from('email_domains')
      .select('*')
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching email domains:', error);
      throw new Error('Failed to fetch email domains');
    }

    return data || [];
  }

  /**
   * Add a domain to the database (verification is done in the Resend dashboard)
   */
  async addDomain(domain: string): Promise<{ message: string }> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'add-domain', domain },
    });

    if (error) throw await edgeError(error);
    return data;
  }

  /**
   * Ask RESEND what this domain's status is, and store the answer (#357 AE-11).
   *
   * This replaced `markDomainVerified`, which wrote `verified` because the operator said so. A
   * self-asserted flag cannot make an unverified domain deliverable — Resend enforces that at send
   * time — but it can make this screen claim Verified while every send fails upstream.
   *
   * Throws when the provider cannot be reached, and the stored row is left untouched: restating an
   * unverified claim as a freshly confirmed one is worse than the stale claim it replaced.
   */
  async verifyDomainWithProvider(domain: string): Promise<{
    verified: boolean;
    verification_status: string;
    provider_status: string;
    message: string;
  }> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'verify-domain', domain },
    });

    if (error) throw await edgeError(error);
    if (!data?.success) throw new Error(data?.error || 'Failed to check the domain with Resend');
    return data;
  }

  /**
   * Get email logs with filtering
   */
  async getEmailLogs(filters?: {
    status?: string;
    emailType?: string;
    fromDate?: Date;
    toDate?: Date;
    limit?: number;
  }): Promise<EmailLog[]> {
    let query = supabase
      .from('email_logs')
      .select('*')
      .order('created_at', { ascending: false });

    if (filters?.status) query = query.eq('status', filters.status);
    if (filters?.emailType) query = query.eq('email_type', filters.emailType);
    if (filters?.fromDate) query = query.gte('created_at', filters.fromDate.toISOString());
    if (filters?.toDate) query = query.lte('created_at', filters.toDate.toISOString());
    if (filters?.limit) query = query.limit(filters.limit);

    const { data, error } = await query;

    if (error) {
      console.error('Error fetching email logs:', error);
      throw new Error('Failed to fetch email logs');
    }

    return data || [];
  }

  /**
   * Get email analytics via Edge Function
   */
  async getAnalytics(dateRange?: { start: string; end: string }): Promise<{
    totalSent: number;
    totalDelivered: number;
    totalBounced: number;
    totalComplained: number;
    deliveryRate: number;
    bounceRate: number;
    complaintRate: number;
  }> {
    const { data, error } = await supabase.functions.invoke('email-api', {
      body: { action: 'analytics', dateRange },
    });

    if (error) throw error;
    return data;
  }

  /** Per-workspace Resend BYOK config STATUS (finance-manager only). Never returns the API
   *  key — only whether one is set (`has_api_key`) + the effective platform-controlled cap. */
  async getWorkspaceConfig(workspaceId: string): Promise<{
    from_email: string | null;
    from_name: string | null;
    reply_to: string | null;
    enabled: boolean;
    has_api_key: boolean;
    provider: EmailProviderId;
    has_resend_key: boolean;
    has_sendio_key: boolean;
    effective_daily_limit: number;
    sent_today: number;
    /** Which sender a real send resolves to right now: own Resend key or the platform default. */
    source: 'workspace' | 'platform';
    /** The platform default sender (global email_settings) — shown when source = 'platform'. */
    platform_from_email: string | null;
    platform_from_name: string | null;
    platform_reply_to: string | null;
  } | null> {
    const { data, error } = await supabase.rpc('get_workspace_email_config_status', { p_workspace_id: workspaceId });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return {
      from_email: row.from_email ?? null,
      from_name: row.from_name ?? null,
      reply_to: row.reply_to ?? null,
      enabled: row.enabled ?? true,
      has_api_key: !!row.has_api_key,
      provider: emailProviderOf(row.provider).id,
      has_resend_key: !!row.has_resend_key,
      has_sendio_key: !!row.has_sendio_key,
      effective_daily_limit: row.effective_daily_limit ?? 0,
      sent_today: row.sent_today ?? 0,
      source: row.source === 'workspace' ? 'workspace' : 'platform',
      platform_from_email: row.platform_from_email ?? null,
      platform_from_name: row.platform_from_name ?? null,
      platform_reply_to: row.platform_reply_to ?? null,
    };
  }

  /** Send a test email to `to` using this workspace's resolved sender (BYOK when configured).
   *  Surfaces EmailSendError (incl. `workspace_sender_required`) so the caller can react. */
  async sendTestEmail(workspaceId: string, to: string): Promise<{ messageId: string }> {
    const html = `<div style="font-family:'Open Sans',Arial,sans-serif;font-size:14px;line-height:1.6;color:#222">
      <p>This is a test email from your workspace's email sender.</p>
      <p>If you received this, your sending identity (From address${''}, name and Reply-To) is working. 🎉</p>
    </div>`;
    return this.sendEmail({
      to,
      subject: 'Test email — your sender is working',
      html,
      text: 'This is a test email from your workspace email sender. If you received this, your sender is working.',
      emailType: 'transactional',
      workspaceId,
      requireWorkspaceSender: true,
    });
  }

  /** The email design of one workspace, or the platform's own without one. */
  async getDesign(workspaceId?: string): Promise<EmailDesign> {
    if (workspaceId) {
      const { data, error } = await supabase.from('workspace_email_config')
        .select('layout_html, brand_url, brand_logo_url, brand_logo_dark_url, brand_color, brand_footer_note')
        .eq('workspace_id', workspaceId).maybeSingle();
      if (error) throw error;
      return {
        layoutHtml: data?.layout_html ?? '', brandName: '', brandUrl: data?.brand_url ?? '', logoUrl: data?.brand_logo_url ?? '',
        logoDarkUrl: data?.brand_logo_dark_url ?? '', brandColor: data?.brand_color ?? '', footerNote: data?.brand_footer_note ?? '',
      };
    }
    const { data, error } = await supabase.from('email_settings').select('setting_key, setting_value').in('setting_key', Object.values(PLATFORM_DESIGN_KEYS));
    if (error) throw error;
    const stored = new Map<string, string>((data ?? []).map((r: { setting_key: string; setting_value: string | null }) => [r.setting_key, r.setting_value ?? '']));
    const read = (k: keyof typeof PLATFORM_DESIGN_KEYS) => stored.get(PLATFORM_DESIGN_KEYS[k]) ?? '';
    return {
      layoutHtml: read('layoutHtml'), brandName: read('brandName'), brandUrl: read('brandUrl'),
      logoUrl: read('logoUrl'), logoDarkUrl: read('logoDarkUrl'), brandColor: '', footerNote: read('footerNote'),
    };
  }

  async saveDesign(design: EmailDesign, workspaceId?: string): Promise<void> {
    // Upsert both ways: nothing is stored until the first save, and an update of no row reports success.
    const { error } = workspaceId
      ? await supabase.from('workspace_email_config').upsert({
        workspace_id: workspaceId,
        layout_html: design.layoutHtml.trim() || null,
        brand_url: design.brandUrl.trim() || null,
        brand_logo_url: design.logoUrl.trim() || null,
        brand_logo_dark_url: design.logoDarkUrl.trim() || null,
        brand_color: design.brandColor.trim() || null,
        brand_footer_note: design.footerNote.trim() || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'workspace_id' })
      : await supabase.from('email_settings').upsert(
        (Object.keys(PLATFORM_DESIGN_KEYS) as Array<keyof typeof PLATFORM_DESIGN_KEYS>)
          .map((k) => ({ setting_key: PLATFORM_DESIGN_KEYS[k], setting_value: design[k].trim() })),
        { onConflict: 'setting_key' },
      );
    if (error) throw error;
  }

  /** Rendered by the send path, from what is on screen; whatever is left out is what is stored. */
  async previewDesign(input: {
    workspaceId?: string; layoutHtml?: string; sampleHtml?: string; brand?: Record<string, string>; emailType?: string;
  }): Promise<EmailDesignPreview> {
    const { data, error } = await supabase.functions.invoke('email-api', { body: { action: 'layout', ...input } });
    if (error) throw error;
    return { html: data?.html ?? '', error: data?.error ?? null, defaultLayout: data?.defaultLayout ?? '', palette: data?.palette ?? null };
  }

  /** Save this workspace's BYOK config. The key is written to the CHOSEN provider's column and only
   *  when a new value is provided — a blank key preserves the stored one. */
  async saveWorkspaceConfig(workspaceId: string, input: { provider: EmailProviderId; apiKey?: string; fromEmail: string; fromName?: string | null; replyTo?: string | null; enabled: boolean }): Promise<void> {
    const provider = emailProviderOf(input.provider);
    const payload: Record<string, any> = {
      workspace_id: workspaceId,
      provider: provider.id,
      from_email: input.fromEmail || null,
      from_name: input.fromName || null,
      reply_to: input.replyTo || null,
      enabled: input.enabled,
      updated_at: new Date().toISOString(),
    };
    if (input.apiKey && input.apiKey.trim()) {
      payload[provider.keyColumn] = input.apiKey.trim();
    }
    const { error } = await supabase.from('workspace_email_config').upsert(payload, { onConflict: 'workspace_id' });
    if (error) throw error;
  }
}

// Export singleton instance
export const emailService = new EmailService();
