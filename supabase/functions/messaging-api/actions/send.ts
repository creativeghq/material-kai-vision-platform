/** Sending, and opening a conversation without sending. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { sendDelayMs } from '../../_shared/messaging-rate.ts';
import { deliver, prepareSend, type BulkSendRequest, type SendRequest, type SendResult } from '../lib/deliver.ts';
import type { Action } from '../lib/context.ts';

export const openWhatsappThread: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging }) => {
  const { workspaceId, phone, name, channelId } = requestBody;
  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);

  const digits = String(phone ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 6) throw new HttpError(400, 'A phone number in international format is required');
  const e164 = `+${digits}`;

  let channelQuery = supabaseClient
    .from('messaging_channels').select('zernio_account_id')
    .eq('workspace_id', wsId).eq('channel_type', 'whatsapp').eq('is_active', true)
    .not('zernio_account_id', 'is', null);
  if (typeof channelId === 'string' && channelId) channelQuery = channelQuery.eq('id', channelId);
  const { data: channel } = await channelQuery
    .order('is_default', { ascending: false }).order('created_at', { ascending: true })
    .limit(1).maybeSingle();
  const accountId = (channel as { zernio_account_id?: string } | null)?.zernio_account_id;
  if (!accountId) {
    throw new HttpError(channelId ? 404 : 409, channelId
      ? 'That WhatsApp number is not connected in this workspace.'
      : 'No active WhatsApp number is connected for this workspace.');
  }

  // Already talking to them from this number? Then this is a navigation, not a creation.
  const { data: existing } = await supabaseClient
    .from('inbox_threads').select('id')
    .eq('workspace_id', wsId).eq('channel', 'whatsapp')
    .eq('metadata->>contact_phone', e164)
    .eq('metadata->>zernio_account_id', accountId)
    .order('last_message_at', { ascending: false })
    .limit(1).maybeSingle();
  if (existing) {
    return jsonResponse({ success: true, thread_id: (existing as { id: string }).id, created: false });
  }

  // The thread is created LOCALLY and empty. Nothing is sent — a business-initiated message
  // outside the 24-hour window needs an approved template, and silently spending one because
  // somebody clicked a CRM row would be the platform acting on its own again.
  const { data: created, error: createErr } = await supabaseClient
    .from('inbox_threads').insert({
      workspace_id: wsId,
      thread_type: 'customer',
      channel: 'whatsapp',
      subject: (typeof name === 'string' && name.trim()) ? name.trim() : e164,
      status: 'open',
      agent_state: 'off',
      metadata: { contact_phone: e164, zernio_account_id: accountId, opened_from: 'crm' },
      last_message_at: new Date().toISOString(),
    }).select('id').single();
  if (createErr) throw new HttpError(500, `Could not open the conversation: ${createErr.message}`);

  return jsonResponse({
    success: true,
    thread_id: (created as { id: string }).id,
    created: true,
    note: 'Nothing sent yet. A first message to a number that has not written to you needs an approved template.',
  });
};

export const send: Action = async (ctx) => {
  const body: SendRequest = ctx.requestBody;
  const sender = await prepareSend(ctx, body);
  const run = { operation: 'messaging_whatsapp', messageType: body.messageType || 'transactional' };
  const results: SendResult[] = [];
  for (const to of Array.isArray(body.to) ? body.to : [body.to]) {
    results.push((await deliver(ctx, sender, body, { to, variables: body.templateVariables ?? {} }, run)).result);
  }
  const sent = results.filter((r) => r.success).length;
  return jsonResponse({ success: sent === results.length, sent, failed: results.length - sent, results, messageId: results[0]?.messageId });
};

export const sendBulk: Action = async (ctx) => {
  const body: BulkSendRequest = ctx.requestBody;
  if (!Array.isArray(body.recipients) || !body.recipients.length) throw new HttpError(400, 'Recipients are required');
  const sender = await prepareSend(ctx, body);
  const { channel } = sender;

  // What the channel already sent TODAY counts, so many small requests cannot pass the quota.
  if (channel.daily_quota > 0) {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const { count, error } = await ctx.supabaseClient.from('messaging_logs').select('id', { count: 'exact', head: true })
      .eq('channel_id', channel.id).gte('created_at', startOfDay.toISOString());
    if (error) throw error;
    if ((count ?? 0) + body.recipients.length > channel.daily_quota) {
      throw new HttpError(429, `Channel daily quota reached (${count ?? 0}/${channel.daily_quota} sent today; this request is ${body.recipients.length}).`);
    }
  }

  const run = { operation: 'messaging_bulk_whatsapp', messageType: body.messageType || 'marketing' };
  const results: SendResult[] = [];
  for (const r of body.recipients) {
    const { result, outOfCredits } = await deliver(ctx, sender, body, { to: r.to, variables: r.variables ?? {} }, run);
    results.push(result);
    if (outOfCredits) break;
    if (!result.skipped && !result.replayed) await new Promise((res) => setTimeout(res, sendDelayMs(channel.max_send_rate)));
  }

  const failed = results.filter((r) => !r.success).length;
  // Never attempted, so safe to retry; a failure may not be.
  const untouched = body.recipients.length - results.length;
  return jsonResponse({
    success: failed === 0 && untouched === 0,
    sent: results.length - failed,
    failed,
    not_attempted: untouched,
    results,
  });
};
