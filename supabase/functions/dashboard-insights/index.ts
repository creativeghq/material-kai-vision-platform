/** dashboard-insights */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse as json } from '../_shared/http.ts';
import { formatMoney } from '../_shared/money.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { authenticate } from '../_shared/auth.ts';
import { generateStructuredWithClaude, z } from '../_shared/ai-client.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { INSIGHT_TOPICS, type InsightTopic } from '../_shared/insightTopics.generated.ts';
// deno-lint-ignore no-explicit-any
type SB = any;

const CACHE_TTL_DAYS = 15;
const FALLBACK_TTL_HOURS = 12; // self-heal: re-attempt AI sooner when a fallback was cached
const INSIGHTS_MODEL = 'claude-haiku-5-5';

const TONES = ['info', 'positive', 'warning', 'tip'] as const;
type Tone = typeof TONES[number];

const InsightsSchema = z.object({
  headline: z.string().describe('One short, friendly sentence summarising the workspace state right now.'),
  insights: z
    .array(
      z.object({
        title: z.string().describe('3-6 word label'),
        body: z.string().describe('One or two concrete sentences using the provided numbers.'),
        tone: z.enum(TONES),
        topic: z.enum(INSIGHT_TOPICS).describe('What the insight is about. It decides the action offered to the user.'),
      }),
    )
    .min(2)
    .max(5),
});
type Insights = z.infer<typeof InsightsSchema>;
type Panel = { headline: string; insights: Array<{ title: string; body: string; tone: Tone; topic?: InsightTopic }> };

interface Snapshot {
  workspace_name: string;
  generated_for: string; // ISO date
  projects: {
    active: number;
    total: number;
    next: Array<{ name: string; status: string; deadline: string | null }>;
  };
  finance: {
    currency: string;
    outstanding_total: number;
    outstanding_count: number;
    overdue_count: number;
  };
  tasks: { due_soon: number; overdue: number; open_total: number };
  inbox: { open_threads: number };
  quotes: { open: number; recent_30d: number };
}


// ── Stats gathering ─────────────────────────────────────────────────

async function gatherSnapshot(
  userDb: SB,
  userId: string,
  workspaceId: string,
): Promise<{ snapshot: Snapshot; degraded: boolean }> {
  const fallback: Snapshot = {
    workspace_name: 'your workspace',
    generated_for: new Date().toISOString().slice(0, 10),
    projects: { active: 0, total: 0, next: [] },
    finance: { currency: 'EUR', outstanding_total: 0, outstanding_count: 0, overdue_count: 0 },
    tasks: { due_soon: 0, overdue: 0, open_total: 0 },
    inbox: { open_threads: 0 },
    quotes: { open: 0, recent_30d: 0 },
  };

  try {
    const { data, error } = await userDb.rpc('dashboard_workspace_snapshot', {
      p_workspace_id: workspaceId,
      p_user_id: userId,
    });
    if (error) throw new Error(error.message);
    const snap = (Array.isArray(data) ? data[0] : data) as Snapshot | null;
    // A null/!object result is a failure, not "an empty workspace" — the two look identical in
    // the rendered panel, which is exactly why this has to be distinguished here.
    if (!snap || typeof snap !== 'object' || !snap.finance || !snap.tasks) {
      throw new Error('snapshot RPC returned no usable payload');
    }
    return { snapshot: snap, degraded: false };
  } catch (err) {
    console.error('[dashboard-insights] snapshot failed — serving a DEGRADED panel:', err);
    return { snapshot: fallback, degraded: true };
  }
}

// ── AI prompt ─────────────────────────────────────────────────────────────────
// The system prompt lives in `prompts` (prompt_type='tool', category='dashboard_insights')
// so it is tunable at /admin/ai-configs without a deploy — audit #12. There is no inline
// copy to drift from it.

function buildPrompt(snap: Snapshot): string {
  return `Workspace activity snapshot (JSON):\n${JSON.stringify(snap, null, 2)}\n\nWrite the dashboard insights now.`;
}

// ── Deterministic fallback (used when the LLM path fails) ──────────────────────
const fmtMoney = (n: number, currency: string) => formatMoney(n, currency, { decimals: 0 });

function buildFallbackInsights(snap: Snapshot): Insights {
  const out: Insights['insights'] = [];
  const f = snap.finance;

  if (f.overdue_count > 0) {
    out.push({
      title: 'Overdue invoices',
      body: `${f.overdue_count} invoice${f.overdue_count !== 1 ? 's are' : ' is'} past due — chase payment to keep cash flow healthy.`,
      tone: 'warning',
      topic: 'overdue_invoices',
    });
  }
  if (f.outstanding_total > 0) {
    out.push({
      title: 'Outstanding receivables',
      body: `${fmtMoney(f.outstanding_total, f.currency)} is awaiting payment across ${f.outstanding_count} invoice${f.outstanding_count !== 1 ? 's' : ''}.`,
      tone: f.overdue_count > 0 ? 'warning' : 'info',
      topic: 'receivables',
    });
  }
  if (snap.tasks.overdue > 0) {
    out.push({
      title: 'Tasks overdue',
      body: `You have ${snap.tasks.overdue} task${snap.tasks.overdue !== 1 ? 's' : ''} past their due date and ${snap.tasks.due_soon} due this week.`,
      tone: 'warning',
      topic: 'tasks',
    });
  } else if (snap.tasks.due_soon > 0) {
    out.push({
      title: 'Tasks this week',
      body: `${snap.tasks.due_soon} task${snap.tasks.due_soon !== 1 ? 's are' : ' is'} due in the next 7 days.`,
      tone: 'info',
      topic: 'tasks',
    });
  }
  if (snap.projects.active > 0) {
    const nextName = snap.projects.next[0]?.name;
    out.push({
      title: 'Active Projects',
      body: nextName
        ? `${snap.projects.active} project${snap.projects.active !== 1 ? 's are' : ' is'} in progress — “${nextName}” is next up.`
        : `${snap.projects.active} project${snap.projects.active !== 1 ? 's are' : ' is'} currently in progress.`,
      tone: 'positive',
      topic: 'projects',
    });
  }
  if (snap.inbox.open_threads > 0) {
    out.push({
      title: 'Inbox needs attention',
      body: `${snap.inbox.open_threads} open conversation${snap.inbox.open_threads !== 1 ? 's are' : ' is'} waiting in your inbox.`,
      tone: 'info',
      topic: 'inbox',
    });
  }
  if (snap.quotes.open > 0) {
    out.push({
      title: 'Open quotes',
      body: `${snap.quotes.open} quote${snap.quotes.open !== 1 ? 's are' : ' is'} open — follow up to move them toward acceptance.`,
      tone: 'tip',
      topic: 'quotes',
    });
  }

  if (out.length === 0) {
    out.push({
      title: 'Get started',
      body: 'Add materials to your catalog or create your first project to start seeing tailored insights here.',
      tone: 'tip',
      topic: 'catalogue',
    });
    out.push({
      title: 'Explore the platform',
      body: 'Use the Agent Hub to compare specs across manufacturers, or browse Discover for new materials and factories.',
      tone: 'info',
      topic: 'catalogue',
    });
  }

  const headline =
    f.overdue_count > 0 || snap.tasks.overdue > 0
      ? 'A few items need your attention today.'
      : snap.projects.active > 0
        ? `${snap.projects.active} active project${snap.projects.active !== 1 ? 's' : ''} and your workspace is looking healthy.`
        : `Welcome to ${snap.workspace_name}.`;

  return { headline, insights: out.slice(0, 5) };
}

/** What the panel says when the numbers could not be read: unknown, never an empty workspace. */
function buildDegradedInsights(): Panel {
  return {
    headline: 'Your workspace figures could not be read right now.',
    insights: [
      { title: 'Figures unavailable', body: 'The dashboard could not load your projects, invoices and tasks. Nothing here reflects your actual numbers.', tone: 'warning' },
      { title: 'Try again shortly', body: 'Refresh the insights in a few minutes; no credits were charged for this attempt.', tone: 'info' },
    ],
  };
}

// ── Handler ─────────────────────────────────────────────────────────────────
serve(
  withApiLogging('dashboard-insights', async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    const auth = await authenticate(req, { requireUser: true });
    if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
    const userId = auth.userId;
    const admin = auth.supabase;

    let body: { workspace_id?: string; force?: boolean } = {};
    try {
      body = await req.json();
    } catch {
      /* empty body */
    }
    const workspaceId = body.workspace_id;
    const force = body.force === true;
    if (!workspaceId) return json({ error: 'workspace_id required' }, 400);

    // Authorize: the caller must be an active member of this workspace.
    const { data: member } = await admin
      .from('workspace_members')
      .select('role')
      .eq('user_id', userId)
      .eq('workspace_id', workspaceId)
      .eq('status', 'active')
      .maybeSingle();
    if (!member) return json({ error: 'Not a member of this workspace' }, 403);

    // Warm cache?
    if (!force) {
      const { data: cached } = await admin
        .from('dashboard_insights_cache')
        .select('insights, model, source, generated_at, expires_at')
        .eq('user_id', userId)
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      // A row written before insights had a topic offers no action, so it is generated again.
      const actionable = (cached?.insights as Panel | null)?.insights?.every((i) => i.topic);
      if (cached && actionable && new Date(cached.expires_at).getTime() > Date.now()) {
        return json({ ...cached, cached: true });
      }
    }

    // The caller's own JWT, so RLS decides which figures a role may see (a warehouse or client login reads no finance).
    const userDb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { snapshot, degraded } = await gatherSnapshot(userDb, userId, workspaceId);
    if (degraded) {
      const now = new Date().toISOString();
      return json({ insights: buildDegradedInsights(), model: null, source: 'fallback', degraded: true, generated_at: now, expires_at: now, cached: false });
    }

    // ── Credit metering: debit before the Haiku call (only reached on a cache
    // miss — a warm cache returned above). If the caller is out of credits we
    // silently serve the deterministic fallback (this endpoint never errors).
    const INSIGHTS_CREDIT_COST = 1;
    let charged = false;
    {
      const { data: dd, error: de } = await admin.rpc('debit_credits', {
        p_user_id: userId,
        p_amount: INSIGHTS_CREDIT_COST,
        p_operation_type: 'dashboard_insights',
        p_description: 'Dashboard AI insights',
        p_metadata: { workspace_id: workspaceId },
        p_workspace_id: workspaceId,
      });
      const drow = Array.isArray(dd) ? dd[0] : dd;
      charged = !de && !!drow?.success;
    }

    let insights: Insights;
    let model: string | null = null;
    let source: 'ai' | 'fallback' = 'ai';
    if (!charged) {
      // No credits (or debit failed) → deterministic fallback, no charge.
      insights = buildFallbackInsights(snapshot);
      source = 'fallback';
    } else {
      try {
        const result = await generateStructuredWithClaude(buildPrompt(snapshot), InsightsSchema, {
          model: INSIGHTS_MODEL,
          systemPrompt: await loadPrompt(admin, 'tool', 'dashboard_insights'),
          temperature: 0.5,
          maxTokens: 900,
          task: 'dashboard_insights',
          userId, workspaceId,
        });
        insights = result.output;
        model = result.model;
        if (!insights?.insights?.length) throw new Error('empty insights');
      } catch (err) {
        console.error('[dashboard-insights] AI generation failed, using deterministic fallback:', err);
        // Refund — the AI path failed; we deliver the deterministic fallback instead.
        try {
          await admin.rpc('refund_credits', {
            p_user_id: userId,
            p_amount: INSIGHTS_CREDIT_COST,
            p_operation_type: 'dashboard_insights_refund',
            p_description: 'Dashboard AI insights refund (fallback)',
            p_metadata: { workspace_id: workspaceId },
            p_workspace_id: workspaceId,
          });
        } catch (e) { console.warn('[dashboard-insights] refund failed:', e); }
        insights = buildFallbackInsights(snapshot);
        source = 'fallback';
      }
    }

    const ttlMs = source === 'ai' ? CACHE_TTL_DAYS * 864e5 : FALLBACK_TTL_HOURS * 36e5;
    const generatedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();

    // Best-effort cache write (never block the response on a cache failure).
    try {
      await admin.from('dashboard_insights_cache').upsert(
        {
          user_id: userId,
          workspace_id: workspaceId,
          insights,
          stats: snapshot,
          model,
          source,
          generated_at: generatedAt,
          expires_at: expiresAt,
        },
        { onConflict: 'user_id,workspace_id' },
      );
    } catch (err) {
      console.error('[dashboard-insights] cache upsert failed:', err);
    }

    return json({ insights, model, source, degraded: false, generated_at: generatedAt, expires_at: expiresAt, cached: false });
  }),
);
