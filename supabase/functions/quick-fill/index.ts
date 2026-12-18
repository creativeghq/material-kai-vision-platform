/** quick-fill — knowledge base search and message templates for the Mac app, read and written as the caller. */

import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate } from '../_shared/auth.ts';
import { callerDbClient } from '../_shared/caller-client.ts';
import { bestFillLines, toFillLines } from '../_shared/quickFillText.generated.ts';
import { keyWorkspaceFence } from '../_shared/request-context.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATE_COLUMNS = 'id, name, body, shared, use_count, created_by, updated_at';

Deno.serve(withApiLogging('quick-fill', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST');

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ ok: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();

  let body: Record<string, unknown> = {};
  try { body = ((await req.json()) ?? {}) as Record<string, unknown>; } catch { throw new HttpError(400, 'The body must be JSON'); }

  const requested = typeof body.workspace_id === 'string' && body.workspace_id ? body.workspace_id : null;
  if (requested && !UUID.test(requested)) throw new HttpError(400, 'workspace_id must be a uuid');

  const fence = keyWorkspaceFence();
  const { data: memberships, error: memErr } = await auth.supabase
    .from('workspace_members')
    .select('workspace_id, joined_at, workspaces(name)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('joined_at', { ascending: false });
  if (memErr) return json({ ok: false, error: 'Could not read your workspaces' }, 502);

  type Membership = { workspace_id: string; workspaces: { name: string } | { name: string }[] | null };
  const workspaces = ((memberships ?? []) as unknown as Membership[])
    .filter((m) => !fence || m.workspace_id === fence)
    .map((m) => ({ id: m.workspace_id, name: (Array.isArray(m.workspaces) ? m.workspaces[0] : m.workspaces)?.name ?? 'Workspace' }));
  const workspaceId = requested ?? fence ?? workspaces[0]?.id;
  // 404, not 403: another tenant's id must be indistinguishable from one that does not exist.
  if (!workspaceId || !workspaces.some((w) => w.id === workspaceId)) return json({ ok: false, error: 'Workspace not found' }, 404);

  const db = callerDbClient(token, userId, workspaceId);
  const failed = (what: string, error: { message: string }) => {
    console.error(`[quick-fill] ${what} failed:`, error.message);
    return json({ ok: false, error: `Could not ${what} right now` }, 502);
  };

  switch (body.action) {
    case 'connect':
      return json({ ok: true, workspace: workspaces.find((w) => w.id === workspaceId), workspaces });

    case 'search': {
      const query = text(body.query, 200);
      if (!query) return json({ ok: true, results: [] });
      const { data, error } = await db.rpc('kb_quick_search', { p_workspace_id: workspaceId, p_query: query, p_limit: 12 });
      if (error) return failed('search the knowledge base', error);
      const hits = (data ?? []) as Array<{ doc_id: string; title: string; category_name: string | null; passage: string }>;
      return json({ ok: true, results: hits.map((h) => ({ ...h, lines: bestFillLines(h.passage, query) })) });
    }

    case 'document': {
      const { data, error } = await db.from('kb_docs')
        .select('id, title, content, content_markdown, updated_at').eq('id', uuid(body.id)).eq('workspace_id', workspaceId).maybeSingle();
      if (error) return failed('open the document', error);
      if (!data) return json({ ok: false, error: 'Document not found' }, 404);
      const d = data as { id: string; title: string; content: string | null; content_markdown: string | null; updated_at: string };
      const markdown = d.content_markdown || d.content || '';
      return json({ ok: true, document: { id: d.id, title: d.title, body: markdown, lines: toFillLines(markdown), updated_at: d.updated_at } });
    }

    case 'templates': {
      const { data, error } = await db.from('inbox_snippets').select(TEMPLATE_COLUMNS)
        .eq('workspace_id', workspaceId).order('use_count', { ascending: false }).order('name').limit(500);
      if (error) return failed('read your templates', error);
      const rows = (data ?? []) as unknown as Array<Record<string, unknown> & { created_by: string }>;
      return json({ ok: true, templates: rows.map(({ created_by, ...t }) => ({ ...t, mine: created_by === userId })) });
    }

    case 'save_template': {
      const name = text(body.name, 120);
      const content = typeof body.body === 'string' ? body.body.trim() : '';
      if (!name) throw new HttpError(400, 'Give the template a name');
      if (!content) throw new HttpError(400, 'The template has no text');
      if (content.length > 20_000) throw new HttpError(400, 'A template can hold up to 20,000 characters');
      const fields = { name, body: content, shared: body.shared === true };
      const { data, error } = body.id
        ? await db.from('inbox_snippets').update({ ...fields, updated_at: new Date().toISOString() })
          .eq('id', uuid(body.id)).eq('workspace_id', workspaceId).select('id').maybeSingle()
        : await db.from('inbox_snippets').insert({ ...fields, workspace_id: workspaceId, created_by: userId }).select('id').single();
      if (error) return failed('save the template', error);
      if (!data) return json({ ok: false, error: 'Only the person who made a template can change it' }, 404);
      return json({ ok: true, id: (data as { id: string }).id });
    }

    case 'delete_template': {
      const { data, error } = await db.from('inbox_snippets').delete()
        .eq('id', uuid(body.id)).eq('workspace_id', workspaceId).select('id');
      if (error) return failed('delete the template', error);
      return data?.length ? json({ ok: true }) : json({ ok: false, error: 'Only the person who made a template can delete it' }, 404);
    }

    case 'template_used': {
      const { error } = await db.rpc('inbox_snippet_used', { p_id: uuid(body.id) });
      return error ? failed('count the template', error) : json({ ok: true });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
}));

function uuid(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, 'id must be a uuid');
  return v;
}

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
