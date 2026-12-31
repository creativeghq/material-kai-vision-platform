/** Actions that reach a person inside the platform: the bell, their phone, an agent chat. */
import type { DbClient } from '../../_shared/supabase-client.ts';
import { isActiveWorkspaceMember } from '../lib/access.ts';
import { invokeFunction } from '../lib/net.ts';
import { given, skip, type Fields, type FlowAction } from '../lib/types.ts';

/** Null when the person has no phone or browser signed up. */
async function pushTo(supabase: DbClient, userId: string, notification: Fields): Promise<Fields | null> {
  const { data: subscriptions, error } = await supabase
    .from('push_subscriptions')
    .select('endpoint, p256dh_key, auth_key')
    .eq('user_id', userId)
    .eq('is_active', true);
  if (error) throw new Error(`Push subscription lookup failed: ${error.message}`);
  if (!subscriptions?.length) return null;
  const { data, failure } = await invokeFunction(supabase, 'notification-dispatcher', { action: 'send-push', subscriptions, notification });
  if (failure) throw new Error(`Push failed: ${failure}`);
  return data;
}

async function moduleSwitch(supabase: DbClient, slug: string): Promise<boolean | null> {
  const { data } = await supabase.from('modules').select('enabled').eq('slug', slug).maybeSingle();
  return data ? data.enabled !== false : null;
}

export const createNotification: FlowAction = async ({ supabase, resolved, scope }) => {
  const userId = given(resolved.user_id);
  if (!userId) return skip('unresolved_user_id');
  const title = given(resolved.title);
  if (!title) return skip('unresolved_title');
  const body = given(resolved.body);
  const actionUrl = given(resolved.action_url) || null;
  if (scope && !scope.isGlobal && (!scope.workspaceId || !(await isActiveWorkspaceMember(supabase, userId, scope.workspaceId)))) {
    return skip('recipient_not_a_workspace_member');
  }
  // A missing row means on.
  if (await moduleSwitch(supabase, 'notifications') === false) return skip('module_disabled');

  const { error } = await supabase.from('user_notifications').insert({
    user_id: userId, title, body, type: resolved.type || 'info', action_url: actionUrl, metadata: resolved.metadata || {}, is_read: false,
  });
  if (error) throw new Error(`Notification failed: ${error.message}`);

  let push: Fields | null = null;
  try {
    const url = actionUrl?.startsWith('/') && !actionUrl.startsWith('//') ? actionUrl : '/';
    push = await pushTo(supabase, userId, { title, body, data: { url } });
  } catch (e) {
    console.error('[flow-engine] push mirror failed (bell was delivered):', e);
  }
  return { created: true, push };
};

export const sendPush: FlowAction = async ({ supabase, resolved }) => {
  const userId = given(resolved.user_id);
  if (!userId) return skip('unresolved_user_id');
  const sent = await pushTo(supabase, userId, {
    title: resolved.title,
    body: resolved.body,
    icon: resolved.icon || undefined,
    badge: resolved.badge || undefined,
    data: resolved.data || { action_url: given(resolved.action_url) || null },
  });
  return sent ? { sent: true, ...sent } : skip('no_active_subscriptions');
};

export const sendPriceAlert: FlowAction = async ({ supabase, resolved }) => {
  if (!(await moduleSwitch(supabase, 'price-monitoring-notifications'))) return skip('module_disabled');
  const userId = given(resolved.user_id);
  if (!userId) return skip('unresolved_user_id');
  const alert = {
    product_id: given(resolved.product_id) || null,
    tracked_query_id: given(resolved.tracked_query_id) || null,
    retailer_name: given(resolved.retailer_name) || null,
    retailer_domain: given(resolved.retailer_domain) || null,
    payload: resolved.payload || {},
  };
  const type = resolved.alert_type || 'price_drop';
  const { error } = await supabase.from('user_notifications').insert({
    user_id: userId,
    title: resolved.title || 'Price alert',
    body: given(resolved.body),
    type,
    action_url: given(resolved.action_url) || null,
    metadata: { source_module: 'price-monitoring-notifications', via: 'flow-engine', ...alert },
    is_read: false,
  });
  if (error) throw new Error(`Price alert failed: ${error.message}`);

  // The Python dispatcher reads this log to avoid alerting twice.
  const { error: logErr } = await supabase.from('price_alert_log').insert({
    user_id: userId, alert_type: type, ...alert, channels_fired: ['bell'], channels_skipped: [], credits_charged: 0,
  });
  if (logErr) console.error('[flow-engine] price alert sent but not logged', logErr.message);
  return { sent: true };
};

export const sendAgentMessage: FlowAction = async ({ supabase, resolved, scope }) => {
  const tenantScoped = !!scope && !scope.isGlobal;
  if (tenantScoped && !scope.workspaceId) return skip('no_workspace_scope');
  const reachable = async (person: string) => !tenantScoped || isActiveWorkspaceMember(supabase, person, scope.workspaceId!);

  const targetUserId = given(resolved.target_user_id);
  if (targetUserId && !(await reachable(targetUserId))) return skip('target_not_a_workspace_member');

  let conversationId = given(resolved.conversation_id);
  if (tenantScoped && conversationId) {
    const { data } = await supabase.from('agent_chat_conversations').select('user_id').eq('id', conversationId).maybeSingle();
    const owner = (data as { user_id?: string } | null)?.user_id;
    if (!owner || !(await reachable(owner))) return skip('conversation_not_in_workspace');
  }
  if (resolved.use_active_conversation && targetUserId) {
    const { data } = await supabase
      .from('agent_chat_conversations').select('id').eq('user_id', targetUserId)
      .order('last_message_at', { ascending: false }).limit(1).maybeSingle();
    conversationId = data?.id ?? '';
  }
  if (!conversationId && targetUserId) {
    const { data, error } = await supabase
      .from('agent_chat_conversations')
      .insert({
        user_id: targetUserId,
        agent_id: resolved.agent_type || 'kai',
        title: 'Flow-initiated conversation',
        last_message_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (error) throw new Error(`Failed to create conversation: ${error.message}`);
    conversationId = data.id;
  }
  if (!conversationId) throw new Error('No conversation found and no target_user_id provided to create one');

  const { error: msgError } = await supabase.from('agent_chat_messages').insert({
    conversation_id: conversationId,
    role: tenantScoped ? 'user' : (resolved.role || 'user'),
    content: resolved.message,
    metadata: { source: 'flow_engine', flow_injected: true },
  });
  if (msgError) throw new Error(`Agent message failed: ${msgError.message}`);
  const { error: touchErr } = await supabase
    .from('agent_chat_conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conversationId);
  if (touchErr) console.error('[flow-engine] conversation not moved to the top', conversationId, touchErr.message);
  return { sent: true, conversation_id: conversationId };
};
