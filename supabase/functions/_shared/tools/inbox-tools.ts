/** Inbox Tools — agent-chat surface for the multi-tenant customer Inbox. */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const MODULE_SLUG = 'inbox';

import { serviceClient as svcClient } from '../supabase-client.ts';
import { describeUpstreamError } from '../tool-result-shape.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { stageApproval } from './approval-gate.ts';
async function moduleReady(workspaceId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const sb = svcClient();
    const { data: mod } = await sb.from('modules').select('enabled').eq('slug', MODULE_SLUG).maybeSingle();
    if (!mod?.enabled) return { ok: false, error: 'The Inbox module is not enabled on this platform.' };
    if (!workspaceId) return { ok: false, error: 'No active workspace for the current user.' };
    const { data: entitled } = await sb.rpc('is_workspace_entitled', { p_workspace_id: workspaceId, p_module_slug: MODULE_SLUG });
    if (entitled !== true) return { ok: false, error: 'This workspace has not activated the Inbox. Enable it under Profile → Modules.' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Inbox availability check failed: ${(e as Error).message}` };
  }
}

/** Call inbox-api as the user (JWT) — its directional ACL/scope applies. */
async function callInbox(action: string, payload: Record<string, unknown>, jwt: string | undefined): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  if (!jwt) return { ok: false, status: 401, error: 'The Inbox is read as you, and this session carries no sign-in.' };
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/inbox-api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ action, ...payload }),
    });
    const text = await resp.text();
    let parsed: any = null; try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { ok: resp.ok, status: resp.status, data: parsed, error: resp.ok ? undefined : describeUpstreamError(resp.status, parsed) };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'network error' };
  }
}

/**
 * The workspace's labels, as the operator named them.
 *
 * Read through inbox-api rather than off the table, so the caller's own membership decides what
 * comes back — the same gate every other action here goes through.
 */
async function workspaceLabels(jwt: string | undefined, workspaceId: string):
  Promise<Array<{ id: string; name: string; color: string }>> {
  const r = await callInbox('list_labels', { workspace_id: workspaceId }, jwt);
  return r.ok ? (r.data?.labels ?? []) : [];
}

/**
 * A name or an id in, an id out.
 *
 * Case- and whitespace-insensitive on the name, because the operator typed "Urgent" and the model
 * will say "urgent". An unmatched value returns null rather than being passed through: sending an
 * unknown string as a label id gets a 400 from PostgREST that says nothing useful, and silently
 * dropping it would apply a DIFFERENT set of labels than the one that was asked for.
 */
function resolveLabel(
  value: string,
  labels: Array<{ id: string; name: string }>,
): string | null {
  const v = value.trim().toLowerCase();
  const byId = labels.find((l) => l.id.toLowerCase() === v);
  if (byId) return byId.id;
  return labels.find((l) => l.name.trim().toLowerCase() === v)?.id ?? null;
}

export const createManageInboxTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, status, thread_id, body, internal_note, confirm, agent_state, label_ids, label, search, message_id, attachment_index, question }) => {
      const gate = await moduleReady(workspaceId);
      if (!gate.ok) return JSON.stringify({ success: false, error: gate.error });

      // Ask a spreadsheet the customer or supplier sent. inbox-api finds the latest CSV/XLSX on the
      // thread (or the named message), MIVAA answers it with validated read-only SQL over a locked
      // in-memory DuckDB, and the card shows the SQL and rows beside the answer so the number can
      // be checked rather than trusted. Member-only; the asker pays.
      if (action === 'ask_spreadsheet') {
        if (!thread_id || !question) return JSON.stringify({ success: false, error: 'ask_spreadsheet needs thread_id and question (message_id and attachment_index are optional).' });
        const r = await callInbox('ask_spreadsheet', { thread_id, message_id, attachment_index, question }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        const d = r.data ?? {};
        const rows = Array.isArray(d.rows) ? d.rows.slice(0, 25) : [];
        onChunk?.({
          type: 'inbox_spreadsheet_answer', thread_id, message_id: d.message_id, question,
          file_name: d.file_name, answer: d.answer, caveat: d.caveat, sql: d.sql,
          columns: d.columns, rows, row_count: d.row_count, attempts: Array.isArray(d.attempts) ? d.attempts.length : undefined,
          timestamp: Date.now(),
        });
        if (d.status !== 'ok') {
          return JSON.stringify({ success: false, error: d.error || 'no valid query after the allowed attempts', attempts: d.attempts, file_name: d.file_name });
        }
        return JSON.stringify({
          success: true, file_name: d.file_name,
          answer: d.answer == null ? null : wrapUntrusted('answer drawn from a customer spreadsheet', String(d.answer), 4000),
          caveat: d.caveat, sql: d.sql, columns: d.columns,
          rows: wrapUntrusted('spreadsheet rows (customer-supplied cells)', JSON.stringify(rows), 12000),
          row_count: d.row_count,
        });
      }

      // Set a thread's status (open / snoozed / closed) — e.g. "close this conversation".
      if (action === 'status') {
        if (!thread_id || !status) return JSON.stringify({ success: false, error: 'status action needs thread_id and status (open|snoozed|closed).' });
        const r = await callInbox('set_status', { thread_id, status }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        return JSON.stringify({ success: true, thread_id, status });
      }

      // Hand a thread to the AI assistant, or take it back — e.g. "let the bot handle this".
      if (action === 'handover') {
        if (!thread_id || (agent_state !== 'off' && agent_state !== 'active')) return JSON.stringify({ success: false, error: 'handover needs thread_id and agent_state (active to hand to the bot, off to take it back).' });
        if (agent_state === 'active' && confirm !== true) {
          return stageApproval(onChunk, {
            tool: 'manage_inbox', toolkit_id: 'inbox', input: { action: 'handover', thread_id, agent_state },
            title: 'Hand this conversation to the AI assistant?',
            summary: 'The assistant will answer the customer on its own from now on, until someone takes the thread back.',
          });
        }
        const r = await callInbox('set_agent', { thread_id, agent_state }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        return JSON.stringify({ success: true, thread_id, agent_state });
      }

      // What labels exist — the answer the model needs before it can use any of the others.
      if (action === 'labels') {
        const labels = await workspaceLabels(jwt, workspaceId);
        // No chunk: this is the model looking something up so it can use it, not a result
        // for the reader. A card here would be a list of the labels they made, drawn back at
        // them every time the agent needs to know one.
        return JSON.stringify({ success: true, count: labels.length, labels });
      }

      // Set the labels on a thread — e.g. "label this urgent". Replaces the current label set.
      if (action === 'label') {
        if (!thread_id) return JSON.stringify({ success: false, error: 'label needs thread_id and label_ids[] (names or ids).' });
        const known = await workspaceLabels(jwt, workspaceId);
        const wanted = Array.isArray(label_ids) ? label_ids : [];
        const resolved: string[] = [];
        const unknown: string[] = [];
        for (const w of wanted) {
          const id = resolveLabel(String(w), known);
          if (id) resolved.push(id); else unknown.push(String(w));
        }
        // Named, not swallowed: applying the labels it DID recognise would set a different set
        // than the one requested and report success, and nobody would look at the thread again.
        if (unknown.length) {
          return JSON.stringify({
            success: false,
            error: `No label named ${unknown.map((u) => `"${u}"`).join(', ')} in this workspace.`,
            available: known.map((l) => l.name),
          });
        }
        const r = await callInbox('set_thread_labels', { thread_id, label_ids: resolved }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        return JSON.stringify({ success: true, thread_id, labels: wanted, label_ids: resolved });
      }

      if (action === 'read') {
        // "What is this conversation about, and what is their order status?" — the transcript
        // and the same customer context the Inbox rail shows, in one call.
        if (!thread_id) return JSON.stringify({ success: false, error: 'read needs thread_id.' });
        const [t, c] = await Promise.all([
          callInbox('get_thread', { thread_id, peek: true }, jwt),
          callInbox('get_thread_context', { thread_id }, jwt),
        ]);
        if (!t.ok) return JSON.stringify({ success: false, error: t.error || `inbox-api ${t.status}` });
        const th = (t.data?.thread ?? {}) as Record<string, unknown>;
        const transcript = typeof t.data?.transcript === 'string' ? t.data.transcript : '';
        return JSON.stringify({
          success: true,
          thread: {
            id: th.id,
            subject: th.subject ? wrapUntrusted('conversation subject', String(th.subject), 200) : null,
            channel: th.channel, status: th.status,
            agent_state: th.agent_state, last_message_at: th.last_message_at,
            message_count: t.data?.message_count ?? null,
          },
          customer: c.ok ? {
            contact: c.data?.contact ?? null,
            company: c.data?.company ?? null,
            orders: c.data?.orders ?? [],
            quotes: c.data?.quotes ?? [],
            open_invoices: c.data?.invoices ?? [],
            metrics: c.data?.metrics ?? null,
          } : null,
          transcript: transcript
            ? wrapUntrusted('conversation transcript (newest last; "Our team" lines are ours, the rest is the other party)', transcript, 8000)
            : '(no messages)',
        });
      }

      if (action === 'list') {
        // "Show me the conversations tagged Urgent" — the filter is applied SERVER-side by
        // `list_threads`, so it narrows the query rather than the 200 rows that came back.
        let labelId: string | undefined;
        if (label) {
          const known = await workspaceLabels(jwt, workspaceId);
          const id = resolveLabel(String(label), known);
          if (!id) {
            return JSON.stringify({
              success: false,
              error: `No label named "${label}" in this workspace.`,
              available: known.map((l) => l.name),
            });
          }
          labelId = id;
        }
        const r = await callInbox('list_threads', {
          ...(status ? { status } : {}),
          ...(labelId ? { label_id: labelId } : {}),
          ...(search ? { search: String(search) } : {}),
        }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        const threads = ((r.data?.threads ?? []) as Array<Record<string, any>>).map((t) => ({
          id: t.id, subject: t.subject ?? null, channel: t.channel ?? null, status: t.status ?? null,
          last_message_at: t.last_message_at ?? null, preview: t.last_message_preview ?? null, unread: !!t.unread,
          needs_reply: t.needs_reply ?? null, waiting_on: t.waiting_on ?? null, waiting_since: t.waiting_since ?? null,
          unanswered_count: t.unanswered_count ?? 0, assignee_name: t.assignee_name ?? null,
          labels: t.labels ?? [], has_attachments: !!t.has_attachments,
        }));
        onChunk?.({ type: 'inbox_threads_list', workspace_id: workspaceId, threads, timestamp: Date.now() });
        const fenced = threads.slice(0, 15).map((t) => ({
          ...t,
          subject: t.subject == null ? null : wrapUntrusted('conversation subject', String(t.subject), 200),
          preview: t.preview == null ? null : wrapUntrusted('message preview', String(t.preview), 300),
        }));
        return JSON.stringify({ success: true, count: threads.length, label: label ?? null, search: search ?? null, threads: fenced });
      }

      if (action === 'reply') {
        if (!thread_id || !body) return JSON.stringify({ success: false, error: 'reply needs thread_id and body.' });

        // Internal notes are not customer-facing → no confirmation needed.
        if (internal_note) {
          const r = await callInbox('send_message', { thread_id, body, message_type: 'note' }, jwt);
          if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
          return JSON.stringify({ success: true, noted: true, thread_id });
        }

        // Customer-facing reply → HUMAN-IN-THE-LOOP GATE (invariant #9).
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'manage_inbox',
            input: { action: 'reply', thread_id, body },
            title: 'Send this reply to the customer?',
            summary: `Reply in the conversation: "${String(body).slice(0, 200)}". The customer receives it immediately.`,
            danger: true,
            toolkit_id: 'inbox',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to send this reply. Do not retry.' });
        }

        const r = await callInbox('send_message', { thread_id, body, message_type: 'text' }, jwt);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `inbox-api ${r.status}` });
        onChunk?.({ type: 'inbox_reply_sent', thread_id, message_id: r.data?.message?.id, timestamp: Date.now() });
        return JSON.stringify({ success: true, sent: true, thread_id, message_id: r.data?.message?.id });
      }

      return JSON.stringify({ success: false, error: `unknown action: ${action}` });
    },
    {
      name: 'manage_inbox',
      description:
        'Customer Inbox: list conversations (optionally filtered by label), read one (its recent '
        + 'messages plus the customer\'s orders, quotes and open invoices — use this for "what is '
        + 'this conversation about" or "what is their order status"), reply, set status '
        + '(close/reopen/snooze), hand a thread to/from the AI assistant, list the workspace labels, or '
        + 'set a thread\'s labels. Labels are referred to BY NAME — call action:"labels" first if you do '
        + 'not know what exists. A customer-facing reply ALWAYS asks the user to Approve/Decline first '
        + '(never set confirm:true yourself). Use internal_note:true for a private team note (not sent '
        + 'to the customer, no confirmation). action:"ask_spreadsheet" answers a question about a '
        + 'CSV/XLSX attachment on a thread (a price list, an order sheet) with validated read-only SQL — '
        + 'the latest spreadsheet on the thread unless message_id names one.',
      schema: z.object({
        action: z.enum(['list', 'read', 'reply', 'status', 'handover', 'labels', 'label', 'ask_spreadsheet']).default('list'),
        message_id: z.string().optional().describe('ask_spreadsheet: the message carrying the spreadsheet. Omit for the latest spreadsheet on the thread.'),
        attachment_index: z.number().int().optional().describe('ask_spreadsheet: which attachment on that message, 0-based. Omit for the first spreadsheet.'),
        question: z.string().optional().describe('ask_spreadsheet: the question, in plain language ("total per category", "which items cost over 50").'),
        status: z.string().optional().describe('list: filter by thread status. status action: open|snoozed|closed.'),
        thread_id: z.string().optional().describe('the conversation id (read/reply/status/handover/label).'),
        body: z.string().optional().describe('reply: the message text.'),
        internal_note: z.boolean().optional().describe('reply: post as a private internal note instead of a customer-facing message (no confirmation).'),
        agent_state: z.enum(['off', 'active']).optional().describe('handover: active = hand the thread to the AI; off = take it back.'),
        label: z.string().optional().describe('list: only conversations carrying this label (its name, e.g. "Urgent").'),
        search: z.string().optional().describe('list: conversations whose subject, sender or any message contains this text.'),
        label_ids: z.array(z.string()).optional().describe('label: the full set of labels for the thread, by NAME (replaces the current set). An unknown name is refused rather than skipped.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
