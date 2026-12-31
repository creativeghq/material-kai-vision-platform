/** Actions on a message somebody received: an email, a Gmail thread, a social comment. */
import { fileSupplierDocument as fileDocument, forwardMessage as forward, labelMessage as label } from '../../_shared/mail-actions.ts';
import { assertSameWorkspace } from '../../_shared/same-workspace.ts';
import { sendCommentPrivateReply, sendSocialCommentReply } from '../../_shared/zernio.ts';
import { given, skip, type Fields, type FlowAction } from '../lib/types.ts';

const NEEDS_EMAIL = 'runs_only_when_an_email_arrives';

export const forwardMessage: FlowAction = async ({ supabase, scope, resolved, event }) =>
  scope?.mail ? { ...await forward(supabase, scope.mail, resolved, event) } : skip(NEEDS_EMAIL);

export const labelMessage: FlowAction = async ({ supabase, scope, resolved, event }) =>
  scope?.mail ? { ...await label(supabase, scope.mail, resolved, event) } : skip(NEEDS_EMAIL);

export const fileSupplierDocument: FlowAction = async ({ supabase, scope, event }) =>
  scope?.mail ? { ...await fileDocument(supabase, scope.mail, event) } : skip(NEEDS_EMAIL);

/** Label, archive, star or mark read the Gmail thread a mail.received event came from. */
export const gmailModify: FlowAction = async ({ supabase, resolved, scope }) => {
  const accountId = given(resolved.account_id);
  const threadId = given(resolved.thread_id);
  if (!accountId || !threadId) return skip('unresolved_thread');
  if (!scope?.workspaceId || scope.isGlobal) return skip('only a workspace flow may act on a mailbox');
  const { data: a, error } = await supabase.from('mail_accounts')
    .select('id, workspace_id, is_shared, status').eq('id', accountId).maybeSingle();
  if (error) throw new Error(`gmail_modify failed: ${error.message}`);
  if (!a || a.workspace_id !== scope.workspaceId || !a.is_shared || a.status !== 'active') {
    return skip('not an active shared mailbox of this workspace');
  }
  const names = (v: unknown) => String(v ?? '').split(',').map(given).filter(Boolean).slice(0, 10);
  // Not functions.invoke: gmail-api takes this action only with the service key as the bearer.
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/gmail-api`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'internal_modify', account_id: accountId, thread_id: threadId,
      add_names: names(resolved.add_labels), remove_names: names(resolved.remove_labels),
      archive: resolved.archive === true, mark_read: resolved.mark_read === true, star: resolved.star === true,
    }),
  });
  const answer = await res.json().catch(() => ({})) as Fields;
  if (!res.ok) throw new Error(`gmail_modify failed: ${String(answer.error ?? res.status)}`);
  return { modified: true, thread_id: threadId, added: answer.added ?? [], removed: answer.removed ?? [] };
};

export const commentReply: FlowAction = async ({ supabase, actionType, resolved, scope }) => {
  const threadId = given(resolved.thread_id);
  const commentId = given(resolved.comment_id);
  const message = given(resolved.message);
  if (!threadId || !commentId) return skip('unresolved_comment');
  if (!message) return skip('no_message');
  if (!scope?.workspaceId || scope.isGlobal) return skip('only a workspace flow may answer a comment');
  const { data: thread } = await supabase.from('inbox_threads')
    .select('id, workspace_id, channel, metadata').eq('id', threadId).maybeSingle();
  const meta = (thread?.metadata ?? {}) as Fields;
  if (!thread || thread.workspace_id !== scope.workspaceId || thread.channel !== 'social' || meta.social_kind !== 'comments') {
    return skip('not a comment thread of this workspace');
  }
  const isPrivate = actionType === 'comment_private_reply';
  const kind = isPrivate ? 'private_reply' : 'comment_reply';
  const alreadyAnswered = () => skip('already answered', { comment_id: commentId });
  const { data: done } = await supabase.from('inbox_messages').select('id')
    .eq('thread_id', threadId).eq('metadata->>social_kind', kind).eq('metadata->>comment_id', commentId)
    .limit(1).maybeSingle();
  if (done) return alreadyAnswered();

  await assertSameWorkspace(supabase, 'inbox_threads', threadId, scope.workspaceId, 'comment thread');
  // The unique client_token is the claim: two runs for one comment send one answer.
  const claimMeta = {
    channel: 'social', social_kind: kind, comment_id: commentId, automated: true, client_token: `${kind}:${commentId}`,
    ...(isPrivate ? {} : { direction: 'outgoing' }),
  };
  const { data: claim, error: claimErr } = await supabase.from('inbox_messages').insert({
    thread_id: threadId, message_type: isPrivate ? 'note' : 'text', attachments: [],
    body: isPrivate ? `Sent privately to the commenter by an automation: ${message}` : message,
    metadata: { ...claimMeta, delivery_status: 'sending' },
  }).select('id').single();
  if (claimErr?.code === '23505') return alreadyAnswered();
  if (claimErr) throw new Error(`${actionType} not sent: could not claim the comment (${claimErr.message})`);

  const target = { accountId: String(meta.zernio_account_id ?? ''), postId: String(meta.zernio_post_id ?? ''), commentId, message };
  let res: Awaited<ReturnType<typeof sendSocialCommentReply>>;
  try {
    res = isPrivate ? await sendCommentPrivateReply(target) : await sendSocialCommentReply(target);
  } catch (e) {
    res = { success: false, error: e instanceof Error ? e.message : String(e) } as typeof res;
  }
  if (!res.success) {
    const { error: relErr } = await supabase.from('inbox_messages').delete().eq('id', claim.id);
    if (relErr) console.error(`[flow-engine] ${actionType} claim could not be released`, claim.id, relErr.message);
    throw new Error(`${actionType} not delivered: ${res.error ?? 'refused'}`);
  }
  const { error: noteErr } = await supabase.from('inbox_messages')
    .update({ metadata: { ...claimMeta, delivery_status: 'sent', relay: res } }).eq('id', claim.id);
  if (noteErr) console.error(`[flow-engine] ${actionType} sent but not recorded on the thread`, threadId, noteErr.message);
  return { replied: true, private: isPrivate, comment_id: commentId, message_id: res.messageId ?? null };
};
