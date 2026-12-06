const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { callerDbClient } from '../caller-client.ts';

/** What this workspace's agents have learned, read and retired AS THE CALLER (RLS + the RPC's own guard). */
export const createMyAgentLessonsTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  agentId: string,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, scope, lesson_id, kind, content, confirm }) => {
      if (!workspaceId) return JSON.stringify({ success: false, error: 'No active workspace for the current user.' });
      const db = callerDbClient(jwt, userId, workspaceId);

      if (action === 'list') {
        let q = db.from('agent_lessons')
          .select('id, agent_id, kind, content, created_at')
          .eq('workspace_id', workspaceId)
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(60);
        if (scope !== 'all_agents') q = q.eq('agent_id', agentId);
        const { data, error } = await q;
        if (error) return JSON.stringify({ success: false, error: error.message });
        const lessons = (data ?? []).map((l: any) => ({
          lesson_id: l.id, agent: l.agent_id, kind: l.kind, lesson: l.content, learned_on: String(l.created_at).slice(0, 10),
        }));
        onChunk?.({
          type: 'agent_lessons_list',
          lessons,
          note: lessons.length ? undefined : 'Nothing learned yet. Lessons appear after conversations that went wrong are reviewed.',
          open_url: '/profile?tab=agent-lessons',
          timestamp: Date.now(),
        });
        return JSON.stringify({
          success: true, count: lessons.length, lessons,
          message: lessons.length
            ? 'These are the working rules learned in this workspace. They are managed under Profile → Agent Lessons.'
            : 'No lessons have been learned in this workspace yet.',
        });
      }

      if (action === 'add') {
        const text = (content ?? '').trim();
        if (text.length < 12 || text.length > 400) {
          return JSON.stringify({ success: false, error: 'A lesson is one sentence of 12 to 400 characters.' });
        }
        const lessonKind = kind ?? 'method';
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'my_agent_lessons',
            input: { action: 'add', kind: lessonKind, content: text },
            title: 'Save this as a working rule?',
            summary: `The agent applies it in every teammate's conversations here: "${text}"`,
            toolkit_id: 'core',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting approval to save this lesson. Do not retry.' });
        }
        const { error } = await db.rpc('add_agent_lesson', {
          p_workspace_id: workspaceId, p_agent_id: agentId, p_kind: lessonKind, p_content: text,
        });
        if (error) {
          return JSON.stringify({
            success: false,
            error: error.code === 'P0002' ? 'Only a workspace owner or admin can add a lesson.' : error.message,
          });
        }
        onChunk?.({ type: 'agent_lesson_saved', lesson: text, open_url: '/profile?tab=agent-lessons', timestamp: Date.now() });
        return JSON.stringify({ success: true, saved: true, message: 'Saved. It applies from the next conversation.' });
      }

      if (!lesson_id) return JSON.stringify({ success: false, error: 'retire needs a lesson_id from the list.' });
      const { data: row, error: readErr } = await db.from('agent_lessons')
        .select('id, content, status').eq('id', lesson_id).eq('workspace_id', workspaceId).maybeSingle();
      if (readErr) return JSON.stringify({ success: false, error: readErr.message });
      if (!row || row.status !== 'active') return JSON.stringify({ success: false, error: 'No active lesson with that id in this workspace.' });

      // Human-in-the-loop (invariant 9): a retirement changes how every teammate's agent behaves.
      if (confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'my_agent_lessons',
          input: { action: 'retire', lesson_id },
          title: 'Retire this lesson?',
          summary: `The agent stops applying: "${row.content}". It is not learned again from the same conversations.`,
          danger: true,
          toolkit_id: 'core',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to retire this lesson. Do not retry.' });
      }

      const { error } = await db.rpc('retire_agent_lesson', { p_lesson_id: lesson_id });
      if (error) {
        return JSON.stringify({
          success: false,
          error: error.code === 'P0002' ? 'Only a workspace owner or admin can retire a lesson.' : error.message,
        });
      }
      onChunk?.({ type: 'agent_lesson_retired', lesson: row.content, open_url: '/profile?tab=agent-lessons', timestamp: Date.now() });
      return JSON.stringify({ success: true, retired: true, message: 'Retired. The agent no longer applies it.' });
    },
    {
      name: 'my_agent_lessons',
      description:
        'What the assistant has LEARNED about doing its job in this workspace — working rules distilled from earlier ' +
        'conversations that went wrong or were corrected. Use action=list when the user asks what you have learned, ' +
        'what you remember about how to work, or why you did something a particular way. Use action=add when the ' +
        'user tells you how they want a kind of work done from now on ("always…", "never…", "from now on…"): write ' +
        'it as one imperative with its trigger, "WHEN <situation> ALWAYS/NEVER <action>". Use action=retire when ' +
        'the user says a lesson is wrong and wants it gone. add and retire ALWAYS ask the user to Approve/Decline ' +
        'first (never set confirm yourself), and only a workspace owner or admin can do either. Not for facts about ' +
        'the user or their business; those are long-term memory.',
      schema: z.object({
        action: z.enum(['list', 'add', 'retire']).describe('list the active lessons, add one the user dictated, or retire one.'),
        scope: z.enum(['this_agent', 'all_agents']).optional()
          .describe('list only: this assistant\'s lessons (default) or every assistant\'s in the workspace.'),
        lesson_id: z.string().uuid().optional().describe('retire only: the lesson_id from the list.'),
        kind: z.enum(['method', 'competence']).optional()
          .describe('add only: method = how the user wants work done (default); competence = something you get wrong here.'),
        content: z.string().optional().describe('add only: the rule, one sentence, 12 to 400 characters.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
