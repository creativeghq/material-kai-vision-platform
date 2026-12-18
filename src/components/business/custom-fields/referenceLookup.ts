import { supabase } from '@/integrations/supabase/client';
import type { CustomFieldConfig } from '@/services/customFieldsService';

type Target = NonNullable<CustomFieldConfig['reference_target']>;

export interface ReferenceHit { id: string; label: string; sub?: string | null }

export const REFERENCE_TARGET_LABELS: Record<Target, string> = {
  contact: 'Contact', company: 'Company', user: 'Team Member', product: 'Product', project: 'Project',
};

const TABLE: Record<Exclude<Target, 'user'>, string> = {
  contact: 'crm_contacts', company: 'crm_companies', product: 'products', project: 'projects',
};

const memberCache = new Map<string, Promise<ReferenceHit[]>>();

function members(workspaceId: string): Promise<ReferenceHit[]> {
  let p = memberCache.get(workspaceId);
  if (!p) {
    p = (async () => {
      const { data, error } = await supabase.rpc('custom_field_member_directory', { p_workspace_id: workspaceId });
      if (error) { memberCache.delete(workspaceId); throw error; }
      return (data ?? []).map((m) => ({ id: m.user_id, label: m.full_name, sub: m.email }));
    })();
    memberCache.set(workspaceId, p);
  }
  return p;
}

const db = supabase as unknown as { from: (t: string) => any };

/** Type-to-search inside the workspace. Reads go through the caller's RLS, so a hidden record never appears. */
export async function searchReferences(workspaceId: string, target: Target, query: string): Promise<ReferenceHit[]> {
  const q = query.trim();
  if (target === 'user') {
    const all = await members(workspaceId);
    const needle = q.toLowerCase();
    return all.filter((m) => !needle || m.label.toLowerCase().includes(needle) || (m.sub ?? '').toLowerCase().includes(needle)).slice(0, 20);
  }
  let req = db.from(TABLE[target]).select('id, name').eq('workspace_id', workspaceId).order('name').limit(20);
  if (q) req = req.ilike('name', `%${q.replace(/[\\%_]/g, '\\$&')}%`);
  const { data, error } = await req;
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; name: string | null }>).map((r) => ({ id: r.id, label: r.name || 'Untitled' }));
}

/** Labels for stored ids. An id the caller cannot see (or that was deleted) is simply absent → "Removed record". */
export async function resolveReferences(workspaceId: string, target: Target, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (ids.length === 0) return out;
  if (target === 'user') {
    for (const m of await members(workspaceId)) if (ids.includes(m.id)) out[m.id] = m.label;
    return out;
  }
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await db.from(TABLE[target]).select('id, name').in('id', unique.slice(i, i + 100));
    if (error) throw error;
    for (const r of (data ?? []) as Array<{ id: string; name: string | null }>) out[r.id] = r.name || 'Untitled';
  }
  return out;
}
