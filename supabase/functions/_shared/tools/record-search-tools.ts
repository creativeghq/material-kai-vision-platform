/** find_records — the agent's cross-entity record lookup. */

// `tool` is typed non-generically ON PURPOSE — see the note in docs-tools.ts. Inferring it pulls
// @langchain/core's generic graph into every module that defines a tool, which is what makes
// agent-chat exceed the edge typecheck memory ceiling.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
import { callerDbClient } from '../caller-client.ts';


/**
 * The kinds `global_search` can return. Kept in step with `GLOBAL_SEARCH_KINDS`
 * (src/services/globalSearchService.ts) and the CTE roster in the RPC.
 */
const KINDS = [
  'person', 'company', 'contact', 'lead', 'deal', 'product', 'project', 'moodboard', 'quote',
  'order', 'invoice', 'property', 'catalog', 'blueprint', 'template', 'email_template',
  'conversation', 'inbox_thread',
] as const;

/** Where each kind opens in the app, so the agent can hand the user a working link. */
const PATHS: Record<string, (id: string) => string> = {
  person: (id) => `/u/${id}`,
  company: (id) => `/crm/companies/${id}`,
  contact: (id) => `/crm/contacts/${id}`,
  lead: (id) => `/crm/leads/${id}`,
  deal: (id) => `/crm/deals/${id}`,
  product: (id) => `/discover?product=${id}`,
  project: (id) => `/projects/${id}`,
  moodboard: (id) => `/moodboard/${id}`,
  quote: (id) => `/quotes/${id}`,
  order: (id) => `/finance/orders/${id}`,
  invoice: (id) => `/finance/invoices/${id}`,
  property: (id) => `/properties/${id}`,
  catalog: (id) => `/catalogs/${id}`,
  blueprint: (id) => `/blueprints/${id}`,
  template: (id) => `/templates/${id}`,
  email_template: (id) => `/emails/templates/${id}/edit`,
  conversation: (id) => `/agent-hub?conversation=${id}`,
  inbox_thread: (id) => `/inbox?thread=${id}`,
};

export const createFindRecordsTool = (
  workspaceId: string,
  userJwt?: string,
  onChunk?: (c: any) => void,
  userId = '',
) => {
  // One CARD per distinct answer, not one per call. A model hedging the spelling of a Greek
  // counterparty fires several searches in ONE parallel turn, and each emitted its own chunk --
  // two cards titled "Records found" over the identical row, with the queries that told them
  // apart never on screen, because that title is a static string (conversation de92b987).
  // The tool RESULT is unaffected; only the duplicate UI event is dropped. Scoped to this
  // closure and so to the turn: mergeTools discards a second instance of the same tool name.
  const emittedSignatures = new Set<string>();
  return tool(
    async ({ query, kinds, limit = 5 }: { query: string; kinds?: string[]; limit?: number }) => {
      try {
        const q = (query ?? '').trim();
        if (q.length < 2) {
          return JSON.stringify({ found: false, error: 'Give me at least two characters to search for.' });
        }
        if (!userJwt) {
          // Fail closed. See the tenancy note at the top of this file.
          return JSON.stringify({
            found: false,
            error: 'Record search needs a signed-in user session and this request has none.',
          });
        }
        if (!workspaceId) {
          return JSON.stringify({ found: false, error: 'No active workspace for the current user.' });
        }

        const sb = callerDbClient(userJwt, userId, workspaceId);

        const wanted = Array.isArray(kinds) && kinds.length
          ? kinds.filter((k) => (KINDS as readonly string[]).includes(k))
          : null;

        const { data, error } = await sb.rpc('global_search', {
          p_workspace_id: workspaceId,
          p_query: q,
          p_kinds: wanted,
          p_per_kind: Math.min(Math.max(limit, 1), 20),
        });
        if (error) {
          console.error('[find_records] global_search error:', error.message);
          return JSON.stringify({ found: false, error: 'Record search failed.' });
        }

        const rows = ((data ?? []) as any[]).map((r) => ({
          kind: r.kind,
          id: r.id,
          title: r.title,
          subtitle: r.subtitle ?? null,
          badge: r.badge ?? null,
          path: PATHS[r.kind]?.(r.id) ?? null,
        }));

        // Identity is the SET OF ROWS, not the query text -- two different queries that land on
        // the same records are one answer, and that is the case this exists for. Sorted so the
        // per-kind ordering of `global_search` cannot make the same set look like two.
        const signature = rows.map((r) => `${r.kind}:${r.id}`).sort().join('|');
        if (!emittedSignatures.has(signature)) {
          emittedSignatures.add(signature);
          onChunk?.({ type: 'record_search_results', data: { query: q, count: rows.length, records: rows } });
        }

        if (rows.length === 0) {
          return JSON.stringify({
            found: false,
            records: [],
            note: `Nothing in this workspace matches "${q}". This searches record NAMES and numbers — for material/product content use material_search, and for how-to articles use knowledge_base_search.`,
          });
        }
        return JSON.stringify({
          found: true,
          count: rows.length,
          records: rows,
          note: [
            'These are records in the user\'s own workspace, already filtered to what they are allowed to see.',
            'Each carries a `path` — link to it so the user can open the record.',
            '`badge` is a short internal tag for the UI, not a field name to show: say what it MEANS.',
            'On a person it is "Team" (a member of this workspace) or "Platform" (an account outside it);',
            'elsewhere it is a status or relationship such as "Supplier", "Starter" or "draft".',
            'Never print a line like "Badge: Platform" — write it as prose or leave it out.',
          ].join(' '),
        });
      } catch (err) {
        console.error('[find_records] tool error:', err);
        return JSON.stringify({
          found: false,
          error: err instanceof Error ? err.message : 'Record search failed.',
        });
      }
    },
    {
      name: 'find_records',
      description:
        'Find a RECORD in this workspace by its name, title, number, VAT number, phone or email — a person or teammate, a CRM company, contact or lead, a deal, product, project, moodboard, quote, order, invoice, property, catalog, blueprint, template, email template, past agent chat or inbox thread. Use this whenever the user names something and wants to find or open it ("find Tsatsos", "open the Botguard company", "where is the kitchen renovation project", "pull up invoice 2024-0113"). Returns each match with a `path` you should link to. This matches NAMES and NUMBERS, not content: use material_search for product/material content, knowledge_base_search for how-to articles, and search_workspace_docs for internal documentation.',
      schema: z.object({
        query: z.string().describe('The name, title, number, VAT number, phone or email to look for'),
        kinds: z.array(z.enum(KINDS)).optional()
          .describe('Restrict to these record types. Omit to search everything the user can see.'),
        limit: z.number().default(5).describe('Max results per record type (1-20)'),
      }),
    },
  );
};

const DAY_ROWS = new Set(['tasks', 'appointments', 'projects', 'finance', 'quotes', 'crm', 'deals', 'realestate', 'warehouse', 'hr', 'inbox']);
const DAY_ROWS_PER_SECTION = 4;
const DAY_KIND: Record<string, string> = {
  tasks: 'project', projects: 'project', finance: 'invoice', quotes: 'quote', crm: 'contact', appointments: 'contact',
  deals: 'deal', realestate: 'property', warehouse: 'product', hr: 'person', inbox: 'inbox_thread',
};

type PulseItem = { title: string; subtitle?: string; status?: string; date?: string; url?: string; tone?: string; value?: number; currency?: string };
type PulseSection = {
  key: string; title: string; status: string; note: string | null;
  metrics: Array<{ label: string; value: number | null; currency?: string | null }>;
  items: PulseItem[];
};

/** One compact read of everything waiting on the user, the late rows first. */
export const createMyDayTool = (
  workspaceId: string,
  userJwt?: string,
  onChunk?: (c: any) => void,
  userId = '',
) => tool(
  async () => {
    if (!userJwt || !workspaceId) {
      return JSON.stringify({ success: false, error: 'Your day needs a signed-in user and an active workspace.' });
    }
    const sb = callerDbClient(userJwt, userId, workspaceId);
    const from = new Date();
    from.setUTCHours(0, 0, 0, 0);
    const [pulse, meetings] = await Promise.all([
      sb.rpc('get_workspace_pulse', { p_workspace_id: workspaceId }),
      sb.from('crm_meetings')
        .select('id, subject, meeting_at, location', { count: 'exact' })
        .eq('workspace_id', workspaceId)
        .neq('status', 'cancelled')
        .gte('meeting_at', from.toISOString())
        .lte('meeting_at', new Date(from.getTime() + 8 * 86400000).toISOString())
        .order('meeting_at', { ascending: true })
        .limit(10),
    ]);
    if (pulse.error) {
      console.error('[my_day] get_workspace_pulse:', pulse.error.message);
      return JSON.stringify({ success: false, error: 'Your day could not be read right now.' });
    }

    const records: Array<{ kind: string; id: string; title: string; subtitle: string | null; badge: string | null; path: string | null }> = [];
    const meetingRows = (meetings.data ?? []) as Array<{ id: string; subject: string; meeting_at: string; location: string | null }>;
    for (const m of meetingRows) {
      records.push({
        kind: 'contact', id: `meeting-${m.id}`, title: m.subject, badge: 'Meeting', path: '/profile?tab=schedule&section=calendar',
        subtitle: [m.meeting_at.slice(0, 16).replace('T', ' ') + ' UTC', m.location].filter(Boolean).join(' · '),
      });
    }

    const sections = ((pulse.data as { sections?: PulseSection[] } | null)?.sections ?? [])
      .filter((s) => s.key !== 'today')
      .map((s) => {
        if (s.status !== 'ok') return { section: s.title, could_not_read: true };
        const rows = DAY_ROWS.has(s.key)
          ? [...s.items].sort((a, b) => Number(b.tone === 'attention') - Number(a.tone === 'attention')).slice(0, DAY_ROWS_PER_SECTION)
          : [];
        rows.forEach((i, n) => {
          if (i.tone === 'attention') {
            records.push({
              kind: DAY_KIND[s.key] ?? 'project', id: `${s.key}-${n}`, title: i.title, badge: s.title, path: i.url ?? null,
              subtitle: [i.date, i.subtitle].filter(Boolean).join(' · ') || null,
            });
          }
        });
        return {
          section: s.title,
          figures: Object.fromEntries(s.metrics.map((m) => [m.label, m.currency ? `${m.value} ${m.currency}` : m.value])),
          rows: rows.map((i) => ({
            title: i.title.slice(0, 90), about: i.subtitle?.slice(0, 90), status: i.status, date: i.date,
            amount: i.value == null ? undefined : `${i.value} ${i.currency}`, late: i.tone === 'attention' || undefined, path: i.url,
          })),
          note: s.note ?? undefined,
          rows_shown: rows.length ? `only the first ${rows.length}; say nothing about the kind of rows not shown` : undefined,
        };
      });

    onChunk?.({ type: 'my_day', data: { count: records.length, records } });
    return JSON.stringify({
      success: true,
      meetings: meetings.error
        ? { could_not_read: true }
        : { next_7_days: meetings.count ?? meetingRows.length, rows: meetingRows.map((m) => ({ subject: m.subject, at: m.meeting_at, where: m.location ?? undefined })) },
      sections,
      note: 'Complete for this user: each section lists its first rows, and its figures give the full counts. An empty section means nothing is waiting there. '
        + 'Lead with what is late or due today, link each row with its path, and leave out sections with nothing in them.',
    });
  },
  {
    name: 'my_day',
    description:
      'The user\'s day in ONE read: CRM meetings and booked appointments (their calendar), tasks, projects, unpaid invoices, quotes, lead follow-ups, deals, '
      + 'stock, HR and open conversations, with what is late first. Use it FIRST and usually alone for "what needs me today", "what is on my calendar", '
      + '"what is late", "plan my day" and similar. It reads live records, so no document search is needed.',
    schema: z.object({}),
  },
);

export const createBusinessPerformanceTool = (
  workspaceId: string,
  userJwt?: string,
  onChunk?: (c: any) => void,
  userId = '',
) => tool(
  async ({ days, include_sales }: { days?: number; include_sales?: boolean }) => {
    if (!userJwt || !workspaceId) {
      return JSON.stringify({ success: false, error: 'This needs a signed-in user and an active workspace.' });
    }
    onChunk?.({ type: 'tool_progress', status: include_sales ? 'Reading your website, leads, messages and sales…' : 'Reading your website, leads and messages…', timestamp: Date.now() });
    const { data, error } = await callerDbClient(userJwt, userId, workspaceId)
      .rpc('get_business_performance', { p_workspace_id: workspaceId, p_days: days ?? 28 });
    if (error || !data) {
      console.error('[business_performance]', error?.message);
      return JSON.stringify({
        success: false,
        error: error?.code === '42501'
          ? 'This user may not see how the business is doing.'
          : 'The figures could not be read right now. Say so; do not estimate them another way.',
      });
    }
    const { metrics: all, ...rest } = data as { metrics: Array<{ key: string; metric: Record<string, unknown> }> };
    const metrics = include_sales ? all : all.filter((m) => m.key !== 'sales');
    onChunk?.({ type: 'business_performance', data: { ...rest, metrics } });
    return JSON.stringify({
      success: true,
      ...rest,
      metrics: metrics.map((m) => {
        const { series: _series, ...metric } = m.metric;
        return { ...m, metric };
      }),
      guidance: 'The user already sees every figure with a chart, so do not repeat them in a table. Answer in under 120 words: '
        + 'say first whether the user is right, then what moved most, including the last 7 days against the 7 before, then one or two next steps. '
        + 'Judge each thing the user asked about on BOTH periods and name every one that fell in the last 7 days; never say it is not falling when last_7_days is below prior_7_days. '
        + 'State a cause only when a figure here shows it, otherwise call it a possibility. A status other than ok means unknown, never zero. '
        + 'Messages include suppliers. No MODE or Confidence lines.',
    });
  },
  {
    name: 'business_performance',
    description:
      'How the business is doing, from its OWN measured data in one read: website visits (Google Analytics), clicks from Google (Search Console), '
      + 'calls, WhatsApp, email and form actions on the website, new leads and messages received, each against the period before; sales only with include_sales. '
      + 'Use it FIRST and usually alone for "how are we doing", "how are our analytics", "are we going down", "why fewer calls or messages", '
      + '"how is the website performing". Never answer those from outside SEO estimates.',
    schema: z.object({
      days: z.number().int().min(7).max(180).optional().describe('Length of the period in days, default 28.'),
      include_sales: z.boolean().optional().describe('True only when the user asks about sales, revenue, money or the business as a whole. Leave out for analytics, website, calls or messages.'),
    }),
  },
);
