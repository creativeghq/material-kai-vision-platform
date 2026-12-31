// deno-lint-ignore-file no-explicit-any
import { HttpError } from '../../_shared/api-logger.ts';
import { debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import { isFixtureWorkspace } from '../../_shared/fixture-guard.ts';
import { priceWhatsAppMessage } from '../../_shared/whatsapp-rates.ts';
import {
  orderedTemplateParams, refundWhatsAppCredits, renderTemplate, resolveSendableTemplate, toE164, whyNotSendable,
} from '../../_shared/whatsapp-templates.ts';
import { sendWhatsAppMessage } from '../../_shared/zernio.ts';
import { resolveChannel } from './channels.ts';
import type { Ctx, Db } from './context.ts';

export interface SendRequest {
  to: string | string[];
  /** The channel's own number; the workspace default when absent. */
  from?: string;
  /** Free text, only valid inside the 24-hour window. */
  content?: string;
  templateId?: string;
  templateVariables?: Record<string, string>;
  messageType?: 'transactional' | 'marketing' | 'otp' | 'notification';
  /** Per request; each recipient's key is `${idempotencyKey}:${e164}`. A retry with the same key replays. */
  idempotencyKey?: string;
}

export interface BulkSendRequest extends Omit<SendRequest, 'to' | 'templateVariables'> {
  recipients: Array<{ to: string; variables?: Record<string, string> }>;
}

export interface SendResult {
  to: string;
  success: boolean;
  messageId?: string | null;
  conversationId?: string;
  error?: string;
  skipped?: 'not_sendable' | 'fixture_workspace';
  replayed?: true;
  in_progress?: true;
}

type Outgoing = Omit<SendRequest, 'to' | 'templateVariables'>;
type Sender = Awaited<ReturnType<typeof prepareSend>>;

/** The channel, entitlement and template one send or one bulk run goes out with. */
export async function prepareSend(ctx: Ctx, body: Outgoing) {
  const { supabaseClient, resolveTargetWorkspaceId, requireMessaging, sendScopeWorkspaceIds } = ctx;
  const channel = await resolveChannel(supabaseClient, await sendScopeWorkspaceIds(), body.from);
  if (!channel) throw new HttpError(409, 'No WhatsApp channel configured for this workspace. Connect a WhatsApp number first.');
  if (!channel.zernio_account_id) throw new HttpError(409, 'That WhatsApp number is not linked to a Zernio account. Reconnect it first.');
  if (channel.is_active === false) throw new HttpError(409, 'That WhatsApp number is switched off, so nothing was sent.');
  const tenantWsId = channel.workspace_id ?? (await resolveTargetWorkspaceId());
  await requireMessaging(tenantWsId);

  let template: any = null;
  if (body.templateId) {
    const resolved = await resolveSendableTemplate(supabaseClient, tenantWsId, String(body.templateId));
    if ('error' in resolved) throw new HttpError(404, resolved.error);
    template = resolved.template;
  } else if (!body.content?.trim()) {
    throw new HttpError(400, 'Write a message or choose a template.');
  }
  return { channel, tenantWsId, template };
}

/** One recipient, in this order: may we send, claim, charge, send, record. A send that fails is refunded. */
export async function deliver(
  ctx: Ctx,
  { channel, tenantWsId, template }: Sender,
  body: Outgoing,
  recipient: { to: string; variables: Record<string, string> },
  run: { operation: string; messageType: string },
): Promise<{ result: SendResult; outOfCredits?: true }> {
  const { supabaseClient, billingUserId } = ctx;
  const to = toE164(recipient.to);
  if (!to) return { result: { to: recipient.to, success: false, error: 'Enter the number in international form, e.g. +30 691 234 5678.' } };

  const refusal = await whyNotSendable(supabaseClient, { workspaceId: tenantWsId, to, isTemplate: Boolean(template) });
  if (refusal) return { result: { to, success: false, skipped: 'not_sendable', error: refusal } };
  // The live test suite runs on production; its workspaces never reach a provider or a balance.
  if (await isFixtureWorkspace(supabaseClient, tenantWsId)) return { result: { to, success: true, skipped: 'fixture_workspace' } };

  const text = template ? renderTemplate(template.content, recipient.variables) : body.content;
  const logRow = {
    created_by: billingUserId,
    workspace_id: tenantWsId,
    channel_id: channel.id,
    channel_type: 'whatsapp',
    template_id: template?.id ?? null,
    from_number: channel.sender_id,
    to_number: to,
    content: (text || '').substring(0, 500),
    message_type: run.messageType,
  };
  const claim = await claimIdempotentSend(supabaseClient, recipientIdempotencyKey(body.idempotencyKey, to), logRow);
  if (claim.replay) return { result: claim.replay };

  let charged = 0;
  if (billingUserId) {
    const priced = await priceWhatsAppMessage(supabaseClient, {
      to, isTemplate: Boolean(template), category: template?.category ?? null,
    });
    const debit = await debitExternalServiceCredits(
      supabaseClient, billingUserId, priced.serviceKey, run.operation, 1,
      {
        to,
        template_id: body.templateId ?? null,
        rate_country: priced.country,
        rate_category: priced.category,
        // The wildcard is the EXPENSIVE row: a country seen here often needs its own rate.
        rate_wildcard: priced.usedWildcard,
      },
      tenantWsId, {}, priced.costPerUnit,
    );
    if (!debit.success) {
      await releaseSendClaim(supabaseClient, claim.claimId);
      return { result: { to, success: false, error: debit.error || 'Insufficient credits' }, outOfCredits: true };
    }
    charged = debit.credits_debited ?? 0;
  }

  const sent = await sendWhatsAppMessage({
    accountId: channel.zernio_account_id,
    to,
    message: text,
    templateName: template?.whatsapp_template_name || undefined,
    templateLanguage: template?.whatsapp_language_code || undefined,
    templateParams: template ? orderedTemplateParams(template, recipient.variables) : undefined,
    category: directSendCategory(template, run.messageType),
  });
  if (!sent.success) {
    if (billingUserId && charged) await refundWhatsAppCredits(supabaseClient, billingUserId, charged, to);
    await releaseSendClaim(supabaseClient, claim.claimId);
    return { result: { to, ...sent } };
  }

  // Already sent, so a lost row is logged rather than thrown: it is the only billing and audit trace.
  const sentFields = { provider_message_id: sent.messageId, status: 'sent', sent_at: new Date().toISOString() };
  const { error: logErr } = claim.claimId
    ? await supabaseClient.from('messaging_logs').update(sentFields).eq('id', claim.claimId)
    : await supabaseClient.from('messaging_logs').insert({ ...logRow, ...sentFields });
  if (logErr) console.error('[messaging-api] message sent but messaging_logs row FAILED', to, logErr);
  return { result: { to, ...sent } };
}

/** Claim one recipient's send under its idempotency key BEFORE the debit; a duplicate replays the stored row. */
async function claimIdempotentSend(
  supabase: Db, key: string | null, row: Record<string, unknown> & { to_number: string },
): Promise<{ claimId: string | null; replay?: SendResult }> {
  if (!key) return { claimId: null };
  const { data, error } = await supabase.from('messaging_logs')
    .insert({ ...row, idempotency_key: key, status: 'queued' }).select('id').single();
  if (!error) return { claimId: data.id };
  if (error.code !== '23505') throw new HttpError(500, `Could not record the send: ${error.message}`);
  const { data: prior } = await supabase.from('messaging_logs')
    .select('status, provider_message_id').eq('workspace_id', row.workspace_id).eq('idempotency_key', key).maybeSingle();
  return {
    claimId: null,
    replay: prior?.status === 'queued'
      ? { to: row.to_number, success: false, in_progress: true, error: 'This message is already being sent.' }
      : { to: row.to_number, success: true, replayed: true, messageId: prior?.provider_message_id ?? null },
  };
}

async function releaseSendClaim(supabase: Db, claimId: string | null): Promise<void> {
  if (!claimId) return;
  const { error } = await supabase.from('messaging_logs').delete().eq('id', claimId).eq('status', 'queued');
  if (error) console.error('[messaging-api] unsent claim could not be released', claimId, error.message);
}

function recipientIdempotencyKey(raw: unknown, to: string): string | null {
  return typeof raw === 'string' && raw.trim() ? `${raw.trim().slice(0, 200)}:${to}` : null;
}

/** Whether a template-less send may go out as a Meta Direct Send UTILITY message. */
function directSendCategory(
  template: { whatsapp_template_name?: string | null } | null | undefined,
  messageType: string | undefined,
): 'utility' | undefined {
  if (template?.whatsapp_template_name) return undefined;   // a template wins; both is a 400
  if (messageType === 'marketing') return undefined;        // not allowed under utility
  return 'utility';
}
