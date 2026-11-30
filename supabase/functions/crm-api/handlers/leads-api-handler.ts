import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, authFailureStatus, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { CONFIDENT_SCORE, matchByText } from '../../_shared/order-intake/match.ts';
import { associatedImagesByProduct, productImages } from '../../_shared/product-media.ts';
import { isUuid } from './_scope.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export interface LeadProductSuggestion {
  product_id: string;
  name: string;
  sku: string | null;
  image_url: string | null;
  score: number | null;
  /** `name`: the product name contains the words; `weak`: the closest the catalogue has, not a real match. */
  strength: 'strong' | 'weak' | 'name';
}

/** What the lead asked for, as one search query: the request text, else the subject it arrived with. */
export function leadSearchText(lead: { title: string | null; request: string | null }): string {
  const parts = [lead.title, lead.request].map((s) => (s ?? '').trim()).filter(Boolean);
  return parts.join('\n').slice(0, 600);
}

/** POST /crm-api/leads/suggest-products { lead_id, query? } — catalogue products matching the lead's request. */
export async function handleLeads(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = url.pathname.split('/').filter(Boolean).pop();
  if (req.method !== 'POST' || action !== 'suggest-products') return json({ error: 'Unknown leads action' }, 404);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error ?? 'Unauthorized' }, authFailureStatus(auth));
  const db = auth.supabase;

  const body = await req.json().catch(() => ({})) as { lead_id?: unknown; query?: unknown };
  if (!isUuid(body.lead_id)) return json({ error: 'lead_id is required' }, 400);

  const { data: lead } = await db
    .from('crm_leads')
    .select('id, workspace_id, title, request')
    .eq('id', body.lead_id)
    .maybeSingle();
  const row = lead as { id: string; workspace_id: string; title: string | null; request: string | null } | null;
  if (!row || !(await userHasWorkspaceCapability(db, auth.userId, row.workspace_id, 'crm.view'))) {
    return json({ error: 'Lead not found' }, 404);
  }

  const typed = typeof body.query === 'string' ? body.query.trim().slice(0, 600) : '';
  const query = typed || leadSearchText(row);
  if (query.length < 2) return json({ query, suggestions: [] });

  const match = await matchByText(db, row.workspace_id, query);
  const ids = match.candidates.map((c) => c.product_id);
  if (!ids.length) return json({ query, suggestions: [] });

  const [{ data: products }, images] = await Promise.all([
    db.from('products').select('id, sku, metadata').eq('workspace_id', row.workspace_id).in('id', ids),
    associatedImagesByProduct(db, ids).catch(() => new Map()),
  ]);
  const byId = new Map(((products ?? []) as Array<{ id: string; sku: string | null; metadata: unknown }>).map((p) => [p.id, p]));
  const suggestions: LeadProductSuggestion[] = match.candidates
    .filter((c) => byId.has(c.product_id))
    .map((c) => ({
      product_id: c.product_id,
      name: c.name,
      sku: byId.get(c.product_id)!.sku ?? null,
      image_url: productImages(images.get(c.product_id), byId.get(c.product_id)!.metadata)[0] ?? null,
      score: c.score,
      strength: c.score == null ? 'name' : c.score >= CONFIDENT_SCORE ? 'strong' : 'weak',
    }));
  return json({ query, suggestions });
}
