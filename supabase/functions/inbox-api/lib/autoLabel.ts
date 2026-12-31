import type { DbClient } from '../../_shared/supabase-client.ts';
import { wrapUntrusted } from '../../_shared/untrusted.ts';
import { emitFlowEvent } from '../../_shared/flow-events.ts';
import { foldForSearch } from '../../_shared/searchFold.ts';
import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { stripQuotedEmail } from '../../_shared/inbox-conversation.ts';
import { debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import { refundCredits } from '../../_shared/credit-reserve.ts';
import { loadPrompt } from '../../_shared/prompt-utils.ts';
import { getThreadOrThrow, workspaceOwner } from './access.ts';
import { recordThreadEvent, INBOX_CHANNELS } from './threads.ts';

export function labelRulePatch(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const words = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, max) : []);
  if (payload.auto_keywords !== undefined) out.auto_keywords = words(payload.auto_keywords, 30).map((w) => w.slice(0, 60));
  if (payload.auto_channels !== undefined) out.auto_channels = words(payload.auto_channels, 6).filter((c) => INBOX_CHANNELS.has(c));
  if (payload.ai_instruction !== undefined) {
    const t = typeof payload.ai_instruction === 'string' ? payload.ai_instruction.trim().slice(0, 500) : '';
    out.ai_instruction = t || null;
  }
  return out;
}

interface AutoLabelRule { id: string; name: string; auto_keywords: string[] | null; auto_channels: string[] | null; ai_instruction: string | null }

const AUTO_LABEL_TOOL = {
  name: 'apply_labels',
  description: 'The labels that clearly apply to this conversation.',
  input_schema: {
    type: 'object',
    properties: { label_ids: { type: 'array', items: { type: 'string' }, description: 'Ids from the list; empty when none apply.' } },
    required: ['label_ids'],
  },
};

const AUTO_LABEL_AI_EVERY_MS = 24 * 60 * 60 * 1000;

function keywordHit(foldedText: string, keyword: string): boolean {
  const k = foldForSearch(keyword).trim();
  if (!k) return false;
  const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(foldedText);
}

/** Keyword rules on every new customer message; AI-described labels at most daily (billed to the owner). Adds only. */
export async function maybeAutoLabel(db: DbClient, threadId: string): Promise<void> {
  try {
    const thread = await getThreadOrThrow(db, threadId);
    if (thread.thread_type === 'internal') return;
    const workspaceId = String(thread.workspace_id);
    const { data: ruleRows } = await db.from('inbox_labels')
      .select('id, name, auto_keywords, auto_channels, ai_instruction').eq('workspace_id', workspaceId);
    const rules = ((ruleRows || []) as AutoLabelRule[])
      .filter((l) => !l.auto_channels?.length || l.auto_channels.includes(String(thread.channel)));
    if (!rules.some((l) => l.auto_keywords?.length || l.ai_instruction?.trim())) return;

    const [{ data: parts }, { data: recent }, { data: onThread }] = await Promise.all([
      db.from('inbox_participants').select('id, participant_type').eq('thread_id', threadId),
      db.from('inbox_messages').select('id, body, created_at, sender_participant_id, message_type')
        .eq('thread_id', threadId).is('deleted_at', null).in('message_type', ['text', 'agent'])
        .order('created_at', { ascending: false }).limit(20),
      db.from('inbox_thread_labels').select('label_id').eq('thread_id', threadId),
    ]);
    const typeById = new Map(((parts || []) as Array<{ id: string; participant_type: string }>).map((p) => [p.id, p.participant_type]));
    const msgs = (recent || []) as Array<{ id: string; body: string | null; created_at: string; sender_participant_id: string | null; message_type: string }>;
    const inbound = msgs.filter((m) => m.message_type === 'text'
      && (!m.sender_participant_id || typeById.get(m.sender_participant_id) === 'customer'));
    const latest = inbound[0];
    if (!latest?.body?.trim()) return;
    const have = new Set(((onThread || []) as Array<{ label_id: string }>).map((r) => r.label_id));

    const add = new Map<string, string>();
    // An email reply quotes our own earlier text; only the customer's new words count.
    const ownWords: string = thread.channel === 'email' ? stripQuotedEmail(latest.body).text : latest.body;
    const text = foldForSearch(ownWords);
    for (const l of rules) {
      if (have.has(l.id)) continue;
      const hit = (l.auto_keywords ?? []).find((k) => keywordHit(text, k));
      if (hit) add.set(l.id, `keyword "${hit}"`);
    }

    const aiRules = rules.filter((l) => l.ai_instruction?.trim() && !have.has(l.id) && !add.has(l.id));
    let owner: string | null = null;
    if (aiRules.length) {
      // The claim is the throttle AND the race guard: two messages at once classify once.
      const due = new Date(Date.now() - AUTO_LABEL_AI_EVERY_MS).toISOString();
      const { data: claimed } = await db.from('inbox_threads')
        .update({ auto_label_checked_at: new Date().toISOString() })
        .eq('id', threadId).or(`auto_label_checked_at.is.null,auto_label_checked_at.lt.${due}`)
        .select('id');
      if ((claimed as unknown[] | null)?.length) owner = await workspaceOwner(db, workspaceId);
    }
    if (owner) {
      const debit = await debitExternalServiceCredits(db, owner, 'inbox-autolabel', 'inbox_autolabel', 1, { thread_id: threadId }, workspaceId);
      if (debit.success) {
        const refund = () => refundCredits(db, owner, workspaceId, debit.credits_debited, 'inbox_autolabel', { thread_id: threadId });
        try {
          const transcript = msgs.slice(0, 12).reverse()
            .map((m) => `${!m.sender_participant_id || typeById.get(m.sender_participant_id) === 'customer' ? 'Customer' : 'Us'}: ${m.body ?? ''}`)
            .join('\n');
          const labelList = aiRules.map((l) => `- id ${l.id} · ${l.name}: ${l.ai_instruction}`).join('\n');
          const res = await callClaudeMessages({
            model: 'claude-haiku-5-5',
            max_tokens: 200,
            system: await loadPrompt(db, 'tool', 'inbox_auto_label'),
            tools: [AUTO_LABEL_TOOL],
            // Invariant 9: the verdict writes labels, so it arrives as a forced tool call, never parsed prose.
            tool_choice: { type: 'tool', name: AUTO_LABEL_TOOL.name },
            messages: [{ role: 'user', content: `Labels:\n${labelList}\n\n${wrapUntrusted('conversation', transcript, 6000)}` }],
          }, {
            task: 'inbox_autolabel', userId: owner, workspaceId, timeoutMs: 20_000,
            // Booked by the per-classification `inbox-autolabel` debit above.
            costLoggedByCaller: true,
          });
          const call = (res.content ?? []).find((c: { type: string; name?: string }) => c.type === 'tool_use' && c.name === AUTO_LABEL_TOOL.name) as
            { input?: { label_ids?: unknown } } | undefined;
          if (res.stop_reason === 'refusal' || !call) await refund();
          else {
            const allowed = new Map(aiRules.map((l) => [l.id, l]));
            for (const id of Array.isArray(call.input?.label_ids) ? call.input.label_ids.map(String) : []) {
              if (allowed.has(id)) add.set(id, 'the assistant');
            }
          }
        } catch (e) {
          await refund();
          console.warn('[inbox-api] auto-label classification failed (non-fatal):', (e as Error).message);
        }
      }
    }
    if (!add.size) return;

    // Only rows THIS run inserted are announced: a concurrent run may already have added the same label.
    const { data: inserted, error: insErr } = await db.from('inbox_thread_labels')
      .upsert([...add.keys()].map((label_id) => ({ thread_id: threadId, label_id, created_by: null })), { onConflict: 'thread_id,label_id', ignoreDuplicates: true })
      .select('label_id');
    if (insErr) { console.warn('[inbox-api] auto-labels not written:', insErr.message); return; }
    const ids = ((inserted || []) as Array<{ label_id: string }>).map((r) => r.label_id);
    if (!ids.length) return;
    const nameOf = new Map(rules.map((l) => [l.id, l.name]));
    const names = ids.map((id) => nameOf.get(id) ?? 'label');
    await recordThreadEvent(db, threadId,
      `Labelled ${names.join(', ')} automatically (${[...new Set(ids.map((id) => add.get(id)))].join(', ')})`,
      { kind: 'labeled', label_ids: ids, source: 'auto' });
    await emitFlowEvent('inbox.thread_labeled', {
      workspace_id: workspaceId,
      user_id: owner ?? (await workspaceOwner(db, workspaceId)),
      type: 'inbox_labeled',
      title: `Conversation labeled ${names.join(', ')}`,
      body: (thread.subject as string) || 'Conversation',
      action_url: `/inbox?thread=${threadId}`,
      thread_id: threadId,
      label_ids: ids,
      label_names: names,
      all_label_ids: [...have, ...ids],
      source: 'auto',
    }).catch(() => {});
  } catch (e) {
    console.warn('[inbox-api] auto-label skipped (non-fatal):', (e as Error).message);
  }
}
