import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, authFailureStatus, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { CONFIDENT_SCORE, matchByText, type MatchCandidate } from '../../_shared/order-intake/match.ts';
import { associatedImagesByProduct, productImages } from '../../_shared/product-media.ts';
import { isUuid } from './_scope.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_SOURCES = 6;
const MAX_SUGGESTIONS = 10;

export interface LeadProductSuggestion {
  product_id: string;
  name: string;
  sku: string | null;
  image_url: string | null;
  score: number | null;
  /** `name`: the product name contains the words; `weak`: the closest the catalogue has, not a real match. */
  strength: 'strong' | 'weak' | 'name';
}

type LeadRow = { id: string; workspace_id: string; title: string | null; request: string | null };

const clip = (s: string | null | undefined, n = 500) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Each text the lead's conversation holds, newest first: subject + request, synced exchanges, notes, Inbox emails. */
export async function leadConversationTexts(db: DbClient, lead: LeadRow): Promise<string[]> {
  const [acts, notes, threads] = await Promise.all([
    db.from('crm_activities').select('description, created_at')
      .eq('target_kind', 'lead').eq('target_id', lead.id).in('activity_type', ['conversation_update', 'lead_event'])
      .not('description', 'is', null).order('created_at', { ascending: false }).limit(20),
    db.from('crm_notes').select('body, created_at')
      .eq('target_kind', 'lead').eq('target_id', lead.id).order('created_at', { ascending: false }).limit(10),
    db.from('inbox_threads').select('id').eq('workspace_id', lead.workspace_id).eq('metadata->>lead_id', lead.id).limit(5),
  ]);
  const threadIds = ((threads.data ?? []) as Array<{ id: string }>).map((t) => t.id);
  const msgs = threadIds.length
    ? await db.from('inbox_messages').select('body, created_at').in('thread_id', threadIds)
      .in('message_type', ['text', 'note']).order('created_at', { ascending: false }).limit(10)
    : { data: [] };

  const dated = [
    ...((acts.data ?? []) as Array<{ description: string; created_at: string }>).map((r) => ({ t: r.description, at: r.created_at })),
    ...((notes.data ?? []) as Array<{ body: string; created_at: string }>).map((r) => ({ t: r.body, at: r.created_at })),
    ...((msgs.data ?? []) as Array<{ body: string | null; created_at: string }>).map((r) => ({ t: r.body ?? '', at: r.created_at })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const head = [lead.title, lead.request].map((s) => clip(s)).filter(Boolean).join('. ');
  const out: string[] = [];
  for (const s of [head, ...dated.map((d) => clip(d.t))]) {
    if (s.length >= 3 && !out.includes(s)) out.push(s);
  }
  return out;
}

async function fingerprint(texts: string[]): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texts.join('\u0001')));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One search per text, merged: a product mentioned anywhere in the conversation surfaces, best score wins. */
async function matchAll(db: DbClient, workspaceId: string, texts: string[]): Promise<MatchCandidate[]> {
  const results = await Promise.all(texts.map((t) => matchByText(db, workspaceId, t)));
  const best = new Map<string, MatchCandidate>();
  for (const r of results) {
    for (const c of r.candidates) {
      const prev = best.get(c.product_id);
      if (!prev || (c.score ?? -1) > (prev.score ?? -1)) best.set(c.product_id, c);
    }
  }
  const rank = (c: MatchCandidate) => (c.score == null ? CONFIDENT_SCORE : c.score);
  return [...best.values()].sort((a, b) => rank(b) - rank(a)).slice(0, MAX_SUGGESTIONS);
}

async function describe(db: DbClient, workspaceId: string, candidates: MatchCandidate[]): Promise<LeadProductSuggestion[]> {
  const ids = candidates.map((c) => c.product_id);
  if (!ids.length) return [];
  const [{ data: products }, images] = await Promise.all([
    db.from('products').select('id, sku, metadata').eq('workspace_id', workspaceId).in('id', ids),
    associatedImagesByProduct(db, ids).catch(() => new Map()),
  ]);
  const byId = new Map(((products ?? []) as Array<{ id: string; sku: string | null; metadata: unknown }>).map((p) => [p.id, p]));
  return candidates.filter((c) => byId.has(c.product_id)).map((c) => ({
    product_id: c.product_id,
    name: c.name,
    sku: byId.get(c.product_id)!.sku ?? null,
    image_url: productImages(images.get(c.product_id), byId.get(c.product_id)!.metadata)[0] ?? null,
    score: c.score,
    strength: c.score == null ? 'name' : c.score >= CONFIDENT_SCORE ? 'strong' : 'weak',
  }));
}

/**
 * POST /crm-api/leads/suggest-products { lead_id, query?, refresh? }
 * Without `query`: matches across the lead's whole conversation, cached until that text changes (or 7 days).
 * With `query`: one live search for what the member typed, never cached.
 */
export async function handleLeads(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = url.pathname.split('/').filter(Boolean).pop();
  if (req.method !== 'POST' || action !== 'suggest-products') return json({ error: 'Unknown leads action' }, 404);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error ?? 'Unauthorized' }, authFailureStatus(auth));
  const db = auth.supabase;

  const body = await req.json().catch(() => ({})) as { lead_id?: unknown; query?: unknown; refresh?: unknown };
  if (!isUuid(body.lead_id)) return json({ error: 'lead_id is required' }, 400);

  const { data: lead } = await db.from('crm_leads').select('id, workspace_id, title, request').eq('id', body.lead_id).maybeSingle();
  const row = lead as LeadRow | null;
  if (!row || !(await userHasWorkspaceCapability(db, auth.userId, row.workspace_id, 'crm.view'))) {
    return json({ error: 'Lead not found' }, 404);
  }

  const typed = typeof body.query === 'string' ? body.query.trim().slice(0, 600) : '';
  if (typed) {
    if (typed.length < 2) return json({ query: typed, suggestions: [], cached: false });
    const match = await matchByText(db, row.workspace_id, typed);
    return json({ query: typed, suggestions: await describe(db, row.workspace_id, match.candidates), cached: false });
  }

  const texts = (await leadConversationTexts(db, row)).slice(0, MAX_SOURCES);
  const fp = await fingerprint(texts);
  if (body.refresh !== true) {
    const { data: hit } = await db.from('crm_lead_product_suggestions')
      .select('fingerprint, suggestions, source_count, computed_at').eq('lead_id', row.id).maybeSingle();
    const c = hit as { fingerprint: string; suggestions: LeadProductSuggestion[]; source_count: number; computed_at: string } | null;
    if (c && c.fingerprint === fp && Date.now() - Date.parse(c.computed_at) < CACHE_TTL_MS) {
      return json({ query: texts[0] ?? '', suggestions: c.suggestions, sources: c.source_count, cached: true, computed_at: c.computed_at });
    }
  }

  const suggestions = texts.length ? await describe(db, row.workspace_id, await matchAll(db, row.workspace_id, texts)) : [];
  const computed_at = new Date().toISOString();
  const { error } = await db.from('crm_lead_product_suggestions').upsert({
    lead_id: row.id, workspace_id: row.workspace_id, fingerprint: fp, suggestions, source_count: texts.length, computed_at,
  });
  if (error) console.error('[crm-api/leads] suggestion cache write failed:', error.message);
  return json({ query: texts[0] ?? '', suggestions, sources: texts.length, cached: false, computed_at });
}
