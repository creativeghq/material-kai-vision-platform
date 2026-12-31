/** Actions that reach a customer: WhatsApp, email, a campaign, a quote. */
import { debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import { resolveWorkspaceEmailSender } from '../../_shared/email-sender.ts';
import { OFFERED_EMAIL_PROVIDER_NAMES } from '../../_shared/emailProviders.generated.ts';
import { emitFlowEvent } from '../../_shared/flow-events.ts';
import { resolveHtmlTemplate } from '../../_shared/flow-html-template.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { priceWhatsAppMessage } from '../../_shared/whatsapp-rates.ts';
import { assertCanAfford, resolveFlowDebit } from '../lib/billing.ts';
import { invokeFunction } from '../lib/net.ts';
import { SERVER_ONLY_EVENTS } from '../lib/serverOnlyEvents.ts';
import { actingWorkspaceId, given, isPlainObject, isUuid, skip, type Fields, type FlowAction } from '../lib/types.ts';

interface WhatsAppAnswer { success?: boolean; results?: Array<{ success?: boolean; replayed?: boolean; skipped?: string; error?: string }> }

export const sendWhatsapp: FlowAction = async (run) => {
  const { supabase, resolved, userId, scope } = run;
  const to = given(resolved.to);
  if (!to) return skip('unresolved_to');
  const workspaceId = actingWorkspaceId(run);
  if (!workspaceId) return skip('no_workspace_to_send_from');
  const templateId = given(resolved.template_id) || undefined;

  // Priced first: a template can cost ten times a reply, and the check must ask about the real amount.
  const price = await priceWhatsAppMessage(supabase, { to, isTemplate: !!templateId, category: null });
  const payer = resolveFlowDebit(userId, scope);
  await assertCanAfford(supabase, payer, price.serviceKey);

  const { data, status, failure } = await invokeFunction(supabase, 'messaging-api', {
    action: 'send', to, content: resolved.message, templateId, from: given(resolved.from) || undefined, workspaceId,
  });
  if (status === 409) return skip('no_whatsapp_channel_in_workspace', { workspace_id: workspaceId, detail: failure });
  if (failure) throw new Error(`WhatsApp send failed: ${failure}`);

  const answer = data as WhatsAppAnswer;
  const results = answer.results ?? [];
  const delivered = results.filter((r) => r.success === true && !r.replayed && !r.skipped).length;
  if (delivered > 0 && payer) {
    await debitExternalServiceCredits(
      supabase, payer.userId, price.serviceKey, 'flow_send_whatsapp', delivered,
      { to, rate_country: price.country, rate_category: price.category, rate_wildcard: price.usedWildcard },
      payer.workspaceId, {}, price.costPerUnit,
    );
  }
  if (answer.success === false && delivered === 0) {
    const why = results.find((r) => r.error)?.error ?? 'refused';
    if (results.length > 0 && results.every((r) => r.skipped)) return skip(`not_sendable: ${why}`, { ...answer });
    throw new Error(`WhatsApp not delivered: ${why}`);
  }
  return { sent: delivered > 0, delivered, ...answer };
};

async function workspaceHasByok(supabase: DbClient, workspaceId: string): Promise<boolean> {
  const sender = await resolveWorkspaceEmailSender(supabase, workspaceId);
  return sender.source === 'workspace';
}

const isEmailList = (to: string) => {
  const parts = to.split(',').map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(p));
};

function emailVariables(raw: unknown): Fields | undefined {
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // a malformed map must not block the send
  }
}

export const sendEmail: FlowAction = async ({ supabase, config, resolved, context, event, scope }) => {
  const to = given(resolved.to);
  if (!isEmailList(to)) return skip('unresolved_to', { to: to || null });

  // A tenant's own flow sends from the tenant's address or not at all. An operator flow uses the
  // event's workspace address when it has one, else the platform's, and still names the workspace.
  const tenantWorkspaceId = scope && !scope.isGlobal ? scope.workspaceId : null;
  const eventWorkspaceId = !tenantWorkspaceId && isUuid(event.workspace_id) ? event.workspace_id : null;
  const connected = async (id: string | null) => !!id && await workspaceHasByok(supabase, id);
  if (tenantWorkspaceId && !(await connected(tenantWorkspaceId))) {
    if (scope!.ownerUserId) {
      await emitFlowEvent('email_sender_not_configured', {
        workspace_id: tenantWorkspaceId,
        user_id: scope!.ownerUserId,
        feature: 'automations',
        action_url: '/profile?tab=keys',
        title: 'Connect your email to send',
        body: `An automation tried to send an email, but this workspace hasn't connected its own email sender yet. Connect ${OFFERED_EMAIL_PROVIDER_NAMES} under Profile → Keys to start sending from your own address.`,
        type: 'email_sender_not_configured',
      }).catch((e) => console.error('[flow-engine] email_sender_not_configured not raised', e));
    }
    throw new Error(`email_sender_not_configured: This automation can't send email because your workspace has no email sender connected. Connect your ${OFFERED_EMAIL_PROVIDER_NAMES} account under Profile → Keys, then re-run this automation.`);
  }
  const senderWorkspaceId = tenantWorkspaceId ?? (await connected(eventWorkspaceId) ? eventWorkspaceId : null);
  const entityId = given(resolved.entity_id);

  const { data, failure } = await invokeFunction(supabase, 'email-api', {
    action: 'send',
    to,
    from: given(resolved.from) || undefined,
    subject: resolved.subject,
    html: typeof config.body === 'string'
      ? resolveHtmlTemplate(config.body, context, SERVER_ONLY_EVENTS.has(scope?.triggerType ?? ''))
      : undefined,
    templateSlug: resolved.template_id || resolved.template_slug || undefined,
    variables: emailVariables(resolved.variables),
    ...(resolved.entity_type && entityId ? { entityType: String(resolved.entity_type), entityId } : {}),
    ...(eventWorkspaceId ? { attribution_workspace_id: eventWorkspaceId } : {}),
    ...(senderWorkspaceId ? { workspace_id: senderWorkspaceId, requireWorkspaceSender: !!tenantWorkspaceId } : {}),
    ...(tenantWorkspaceId ? { emailType: 'marketing' } : {}),
  });
  if (failure) throw new Error(`Email failed: ${failure}`);
  const mail = data as { success?: boolean; skipped?: string; suppressed?: boolean; code?: string; error?: string };
  if (mail.success === false) {
    if (mail.suppressed) return skip(mail.code ?? 'recipient_unsubscribed', { ...mail });
    throw new Error(`Email not sent: ${mail.error ?? mail.code ?? 'refused'}`);
  }
  if (mail.skipped) return skip(mail.skipped, { ...mail, skipped: true });
  return { sent: true, ...mail };
};

/** Starts an existing campaign of the flow's own workspace; campaign-processor sends it. */
export const sendCampaign: FlowAction = async ({ supabase, resolved, scope }) => {
  const campaignId = given(resolved.campaign_id);
  if (!campaignId) return skip('unresolved_campaign_id');
  if (!scope?.workspaceId || scope.isGlobal) return skip('send_campaign_requires_tenant_scope');
  const { data: campaign, error } = await supabase
    .from('campaigns').select('id, workspace_id, status').eq('id', campaignId).maybeSingle();
  if (error) throw new Error(`send_campaign lookup failed: ${error.message}`);
  if (!campaign || campaign.workspace_id !== scope.workspaceId) return skip('campaign_not_found_in_workspace');
  if (!['draft', 'scheduled'].includes(String(campaign.status))) return skip(`campaign_not_dispatchable (${campaign.status})`);
  const { data: started, error: startErr } = await supabase.rpc('start_campaign', { p_campaign_id: campaignId });
  if (startErr?.code === '22023') return skip(startErr.message, { campaign_id: campaignId });
  if (startErr) throw new Error(`send_campaign failed: ${startErr.message}`);
  return { dispatched: true, campaign_id: campaignId, recipients: (started as { recipients?: number } | null)?.recipients ?? null };
};

/** Emails the quote to its customer; with email off it only renders the PDF. */
export const sendQuote: FlowAction = async ({ supabase, resolved }) => {
  const quoteId = given(resolved.quote_id);
  if (!quoteId) return skip('unresolved_quote_id');
  const byEmail = resolved.send_email !== false;
  const { data, failure } = await invokeFunction(supabase, byEmail ? 'send-quote-email' : 'generate-quote-pdf', { quote_id: quoteId });
  if (failure) throw new Error(`Quote send failed: ${failure}`);
  return { sent: byEmail, ...data };
};
