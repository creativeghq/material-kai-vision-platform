/** Write the turn's reply if — and only if — the client did not. */
export async function recoverAssistantMessage(
  supabase: any,
  conversationId: string,
  turnId: string,
  turnStartedAt: string,
  content: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  // Long enough that a live client always wins the race (it saves within a second or two of the
  // final chunk), short enough that the isolate is not held open for nothing on every turn.
  await new Promise((resolve) => setTimeout(resolve, 10_000));

  // The client's REPLY carries a top-level `turn_id`; the result cards it saves mid-turn do not,
  // so "any assistant row since the turn started" read a turn's cards as its reply and dropped it.
  const { data: existing, error: readErr } = await supabase
    .from('agent_chat_messages')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('role', 'assistant')
    .gte('created_at', turnStartedAt)
    .eq('metadata->>turn_id', turnId)
    .limit(1);

  // Fail CLOSED on a read error: writing a message we cannot prove is missing is how a
  // conversation ends up saying everything twice.
  if (readErr) {
    console.warn('[agent-chat] message recovery: could not check for the client write:', readErr.message);
    return;
  }
  if (existing && existing.length > 0) return;

  const { error: insertErr } = await supabase.from('agent_chat_messages').insert({
    conversation_id: conversationId,
    role: 'assistant',
    content,
    attachment_ids: [],
    metadata,
  });
  if (insertErr) {
    console.error('[agent-chat] message recovery: insert failed:', insertErr.message);
    return;
  }

  // Same counters the client maintains, or the sidebar shows a conversation one message short.
  const { data: convo } = await supabase
    .from('agent_chat_conversations')
    .select('message_count')
    .eq('id', conversationId)
    .single();
  await supabase
    .from('agent_chat_conversations')
    .update({
      message_count: (convo?.message_count ?? 0) + 1,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId);

  console.log(`[agent-chat] recovered an unsaved assistant message for conversation ${conversationId}`);
}
