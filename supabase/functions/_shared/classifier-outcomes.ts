import { INBOX_DOCUMENT_KINDS } from './inboxDocumentKinds.generated.ts';
import { INBOX_CONVERSATION_INTENTS } from './inboxConversationIntents.generated.ts';

type Db = any;

export interface ClassifierVerdict {
  classifier: 'inbox_document_kind' | 'inbox_conversation_intent' | 'agent_router';
  workspace_id: string;
  subject_ref: string;
  model_verdict: string;
  model_confidence: number;
  model: string;
  verdict_at: string;
  inputs: Record<string, unknown> & { options: readonly string[] };
}

export function attachmentKindVerdict(
  workspaceId: string, messageId: string, index: number,
  att: Record<string, unknown>, d: Record<string, unknown>,
): ClassifierVerdict | null {
  if (d?.status !== 'ok' || typeof d.kind !== 'string' || typeof d.confidence !== 'number') return null;
  return {
    classifier: 'inbox_document_kind', workspace_id: workspaceId,
    subject_ref: `inbox_message:${messageId}:${index}`,
    model_verdict: d.kind, model_confidence: d.confidence, model: String(d.model ?? 'unknown'),
    verdict_at: String(d.classified_at),
    inputs: {
      name: att.name ?? null, content_type: att.content_type ?? null, size: att.size ?? null,
      storage_bucket: att.storage_bucket ?? null, storage_object_path: att.storage_object_path ?? null,
      reason: d.reason ?? null, options: INBOX_DOCUMENT_KINDS,
    },
  };
}

/** A Gmail account is personal and workspace members can read this table, so no file name or reason is kept. */
export function gmailAttachmentKindVerdict(
  workspaceId: string, accountId: string, messageId: string, index: number,
  att: { content_type?: unknown; size?: unknown }, d: Record<string, unknown>,
): ClassifierVerdict | null {
  const v = attachmentKindVerdict(workspaceId, messageId, index, {}, d);
  return v && {
    ...v,
    subject_ref: `gmail_message:${accountId}:${messageId}:${index}`,
    inputs: { source: 'gmail', content_type: att.content_type ?? null, size: att.size ?? null, options: INBOX_DOCUMENT_KINDS },
  };
}

export function conversationIntentVerdict(
  workspaceId: string, threadId: string, threadType: unknown, model: string, s: Record<string, unknown> | null | undefined,
): ClassifierVerdict | null {
  if (!s || typeof s.intent !== 'string' || typeof s.intent_confidence !== 'number') return null;
  return {
    classifier: 'inbox_conversation_intent', workspace_id: workspaceId,
    subject_ref: `inbox_thread:${threadId}`,
    model_verdict: s.intent, model_confidence: s.intent_confidence, model,
    verdict_at: String(s.analysed_at),
    inputs: {
      last_message_id: s.last_message_id ?? null, message_count: s.message_count ?? null,
      thread_type: threadType ?? null, summary: s.summary ?? null, options: INBOX_CONVERSATION_INTENTS,
    },
  };
}

export async function recordClassifierVerdict(db: Db, v: ClassifierVerdict | null): Promise<void> {
  if (!v || !v.workspace_id) return;
  const { error } = await db.from('classifier_outcomes')
    .upsert(v, { onConflict: 'classifier,subject_ref,verdict_at', ignoreDuplicates: true });
  if (error) console.warn(`[classifier-outcomes] ${v.classifier} verdict not recorded: ${error.message}`);
}
