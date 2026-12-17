import { supabase } from '@/integrations/supabase/client';
import { foldedName } from '@/services/crmSearch';

export { AUTO_CATEGORY_KINDS, isHandAssignableKind } from './crmCategoryKinds';
import { isHandAssignableKind } from './crmCategoryKinds';
export type { CrmCategoryKind, CrmCategoryMemberKind } from './crmCategoryKinds';

import type { CrmCategoryKind, CrmCategoryMemberKind } from './crmCategoryKinds';

const MEMBER_PAGE = 1000;

export interface CrmCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  kind: CrmCategoryKind;
  source_value: string | null;
  color_hex: string | null;
  icon: string | null;
  is_active: boolean;
  material_category_id: string | null;
  /** NULL = platform taxonomy; set = this workspace's own custom list. */
  workspace_id: string | null;
  /** A workspace tag filed under a shared industry (Tiles / Discount → Tiles). */
  parent_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupplyCategoryOption {
  id: string;
  name: string;
  color_hex: string | null;
  material_category_id: string | null;
  category_key: string | null;
  sort_order: number | null;
}

interface MaterialCategoryRow { id: string; category_key: string; sort_order: number | null }

export interface SupplyCategoryList {
  options: SupplyCategoryOption[];
  /** Product categories with no CRM category yet — the sync has not been run. */
  unsynced: number;
}

export interface CrmCategorySummary extends CrmCategory {
  user_count: number;
  contact_count: number;
  company_count: number;
  total_count: number;
}

export interface CrmCategoryMember {
  id: string;
  category_id: string;
  member_kind: CrmCategoryMemberKind;
  user_id: string | null;
  crm_contact_id: string | null;
  crm_company_id: string | null;
  source: 'auto' | 'manual';
  added_at: string;
  // Denormalized display fields filled in by the service
  display_email?: string | null;
  display_name?: string | null;
}

export interface ResolvedRecipient {
  email: string;
  member_kind: CrmCategoryMemberKind | null;
  user_id: string | null;
  crm_contact_id: string | null;
  crm_company_id: string | null;
  display_name: string | null;
  category_ids: string[];
  category_slugs: string[];
}

/** Every write here BINDS its error and throws (#389). */
class CrmCategoriesService {
  /** Platform categories plus the given workspace's own. RLS already hides other tenants'; the
   *  workspace filter keeps a member of two workspaces from seeing both lists at once. */
  async list(workspaceId?: string | null): Promise<CrmCategorySummary[]> {
    let query = supabase.from('crm_categories_summary').select('*');
    query = workspaceId
      ? query.or(`workspace_id.is.null,workspace_id.eq.${workspaceId}`)
      : query.is('workspace_id', null);
    const { data, error } = await query
      .order('kind', { ascending: true })
      .order('name', { ascending: true });
    if (error) throw error;
    return (data || []) as CrmCategorySummary[];
  }

  async get(categoryId: string): Promise<CrmCategorySummary | null> {
    const { data, error } = await supabase
      .from('crm_categories_summary')
      .select('*')
      .eq('id', categoryId)
      .maybeSingle();
    if (error) throw error;
    return data as CrmCategorySummary | null;
  }

  async create(input: {
    name: string;
    slug?: string;
    description?: string;
    color_hex?: string;
    icon?: string;
    /** Operator-managed kinds only ('manual' default, 'industry', or the
     * pick-one lead vocabularies). The auto kinds (professional_type / role) are owned by the resync RPC. */
    kind?: Extract<CrmCategoryKind, 'manual' | 'industry' | 'lead_status' | 'lead_source'>;
    workspace_id?: string;
    parent_id?: string | null;
  }): Promise<CrmCategory> {
    const { data: { user } } = await supabase.auth.getUser();
    const slug = foldedName((input.slug || input.name).trim())
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
      || `category-${crypto.randomUUID().slice(0, 8)}`;
    const { data, error } = await supabase
      .from('crm_categories')
      .insert({
        name: input.name,
        slug,
        description: input.description ?? null,
        kind: input.kind ?? 'manual',
        source_value: null,
        color_hex: input.color_hex ?? null,
        icon: input.icon ?? null,
        is_active: true,
        created_by: user?.id ?? null,
        workspace_id: input.workspace_id ?? null,
        parent_id: input.parent_id ?? null,
      })
      .select('*').single();
    if (error?.code === '23505') throw new Error(`A category named "${input.name}" already exists.`);
    if (error) throw error;
    return data as CrmCategory;
  }

  async update(categoryId: string, patch: Partial<Pick<CrmCategory, 'name' | 'description' | 'color_hex' | 'icon' | 'is_active' | 'parent_id'>>): Promise<CrmCategory> {
    const { data, error } = await supabase
      .from('crm_categories')
      .update(patch)
      .eq('id', categoryId)
      .select('*').single();
    if (error) throw error;
    return data as CrmCategory;
  }

  async remove(categoryId: string): Promise<void> {
    const { error } = await supabase.from('crm_categories').delete().eq('id', categoryId);
    if (error) throw error;
  }

  async resyncAuto(): Promise<Array<{ out_category_id: string; out_slug: string; out_inserts: number; out_deletes: number }>> {
    const { data, error } = await supabase.rpc('crm_resync_auto_category_members');
    if (error) throw error;
    return (data || []) as any;
  }

  async listMembers(categoryId: string): Promise<CrmCategoryMember[]> {
    // platform_user display fields are fetched separately rather than via a
    // PostgREST embed. crm_category_members.user_id has a FK to auth.users (not
    // user_profiles), so `user_profiles!crm_category_members_user_id_fkey(...)`
    // raises PGRST200 ("no relationship found") and fails the whole query. The
    // crm_contacts / crm_companies embeds are valid and stay inline.
    const rows: any[] = [];
    for (let from = 0; ; from += MEMBER_PAGE) {
      const { data, error } = await supabase
        .from('crm_category_members')
        .select('id, category_id, member_kind, user_id, crm_contact_id, crm_company_id, source, added_at, crm_contacts!crm_category_members_crm_contact_id_fkey(name, email), crm_companies!crm_category_members_crm_company_id_fkey(name, email)')
        .eq('category_id', categoryId)
        .order('added_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + MEMBER_PAGE - 1);
      if (error) throw error;
      rows.push(...(data ?? []));
      if ((data ?? []).length < MEMBER_PAGE) break;
    }

    // Batch-resolve platform_user display info via user_profiles.user_id.
    const userIds = [...new Set(rows.map((r: any) => r.user_id).filter(Boolean))] as string[];
    const profileById = new Map<string, { full_name: string | null; email: string | null }>();
    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from('user_profiles')
        .select('user_id, full_name, email')
        .in('user_id', userIds);
      for (const p of (profiles || []) as any[]) {
        profileById.set(p.user_id, { full_name: p.full_name ?? null, email: p.email ?? null });
      }
    }

    return rows.map((row: any) => {
      const profile = row.user_id ? profileById.get(row.user_id) : undefined;
      return {
        id: row.id,
        category_id: row.category_id,
        member_kind: row.member_kind,
        user_id: row.user_id,
        crm_contact_id: row.crm_contact_id,
        crm_company_id: row.crm_company_id,
        source: row.source,
        added_at: row.added_at,
        display_email: profile?.email ?? row.crm_contacts?.email ?? row.crm_companies?.email ?? null,
        display_name: profile?.full_name ?? row.crm_contacts?.name ?? row.crm_companies?.name ?? null,
      };
    });
  }

  /** Every contact and company id in a category, all pages — what a list filter needs, without the display join. */
  async listMemberPartyIds(categoryId: string): Promise<{ contactIds: Set<string>; companyIds: Set<string> }> {
    const contactIds = new Set<string>();
    const companyIds = new Set<string>();
    for (let from = 0; ; from += MEMBER_PAGE) {
      const { data, error } = await supabase
        .from('crm_category_members')
        .select('id, crm_contact_id, crm_company_id')
        .eq('category_id', categoryId)
        .order('id', { ascending: true })
        .range(from, from + MEMBER_PAGE - 1);
      if (error) throw error;
      for (const r of (data ?? []) as Array<{ crm_contact_id: string | null; crm_company_id: string | null }>) {
        if (r.crm_contact_id) contactIds.add(r.crm_contact_id);
        if (r.crm_company_id) companyIds.add(r.crm_company_id);
      }
      if ((data ?? []).length < MEMBER_PAGE) break;
    }
    return { contactIds, companyIds };
  }

  async listMembershipsForUser(userId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('crm_category_members')
      .select('category_id')
      .eq('user_id', userId);
    if (error) throw error;
    return (data || []).map((r: any) => r.category_id);
  }

  async listMembershipsForContact(contactId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('crm_category_members')
      .select('category_id')
      .eq('crm_contact_id', contactId);
    if (error) throw error;
    return (data || []).map((r: any) => r.category_id);
  }

  async listMembershipsForCompany(companyId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('crm_category_members')
      .select('category_id')
      .eq('crm_company_id', companyId);
    if (error) throw error;
    return (data || []).map((r: any) => r.category_id);
  }

  /** Refuse a hand-assignment to an AUTO kind, with a message someone can act on (#353 CRM-22). */
  async assertHandAssignable(categoryIds: string[]): Promise<void> {
    const ids = categoryIds.filter(Boolean);
    if (ids.length === 0) return;
    const { data, error } = await supabase
      .from('crm_categories').select('id, name, kind').in('id', ids);
    // A failed lookup does NOT fall through to the write — the trigger would reject it anyway,
    // and a clear refusal beats a raw Postgres error surfacing three layers up.
    if (error) throw new Error(`Could not check the category kind: ${error.message}`);
    const auto = (data ?? []).filter((c: any) => !isHandAssignableKind(c.kind));
    if (auto.length > 0) {
      const names = auto.map((c: any) => `"${c.name}" (${c.kind})`).join(', ');
      throw new Error(
        `${names} ${auto.length === 1 ? 'is' : 'are'} derived, not assigned by hand. `
        + 'Membership comes from the workspace role (Profile → Team), and the '
        + 'nightly resync rewrites it from there.',
      );
    }
  }

  async addMember(categoryId: string, target:
    | { user_id: string }
    | { crm_contact_id: string }
    | { crm_company_id: string },
  ): Promise<CrmCategoryMember> {
    const { data: { user } } = await supabase.auth.getUser();
    const memberKind: CrmCategoryMemberKind =
      'user_id' in target ? 'platform_user' :
      'crm_contact_id' in target ? 'crm_contact' : 'crm_company';
    await this.assertHandAssignable([categoryId]);
    const row: any = {
      category_id: categoryId,
      member_kind: memberKind,
      source: 'manual',
      added_by: user?.id ?? null,
      ...target,
    };
    const { data, error } = await supabase
      .from('crm_category_members')
      .insert(row)
      .select('*').single();
    if (error) throw error;
    return data as CrmCategoryMember;
  }

  async removeMember(memberId: string): Promise<void> {
    const { error } = await supabase.from('crm_category_members').delete().eq('id', memberId);
    if (error) throw error;
  }

  /**
   * Replaces the MANUAL memberships of the target with `categoryIds`. Auto-
   * synced rows (source='auto') are NOT touched — they're managed by the
   * resync RPC. The picker on detail pages should pass only the user's chosen
   * manual category IDs; the auto rows stay attached.
   */
  async setMembershipsForUser(userId: string, manualCategoryIds: string[]): Promise<void> {
    await this.assertHandAssignable(manualCategoryIds);
    const { data: existing } = await supabase
      .from('crm_category_members')
      .select('id, category_id, source')
      .eq('user_id', userId)
      .eq('source', 'manual');
    const existingIds = new Set((existing || []).map((r: any) => r.category_id));
    const wantIds = new Set(manualCategoryIds);
    const toAdd = [...wantIds].filter((id) => !existingIds.has(id));
    const toRemove = (existing || []).filter((r: any) => !wantIds.has(r.category_id));
    if (toAdd.length > 0) {
      const { data: { user } } = await supabase.auth.getUser();
      const { error: addError } = await supabase.from('crm_category_members').insert(toAdd.map((cid) => ({
        category_id: cid,
        member_kind: 'platform_user' as CrmCategoryMemberKind,
        user_id: userId,
        source: 'manual',
        added_by: user?.id ?? null,
      })));
      if (addError) throw addError;
    }
    if (toRemove.length > 0) {
      const { error: removeError } = await supabase.from('crm_category_members').delete().in('id', toRemove.map((r: any) => r.id));
      if (removeError) throw removeError;
    }
  }

  /** List categories of a given kind (e.g. 'industry') for a scoped picker. */
  async listByKind(kind: CrmCategoryKind): Promise<CrmCategory[]> {
    const { data, error } = await supabase
      .from('crm_categories')
      .select('id, slug, name, description, kind, source_value, color_hex, icon, is_active, workspace_id, created_at, updated_at')
      .eq('kind', kind)
      .eq('is_active', true)
      .order('name', { ascending: true });
    if (error) throw error;
    return (data || []) as CrmCategory[];
  }

  /**
   * Reconcile ONE party's manual memberships within `scopeIds` only, so two pickers on one
   * page cannot clobber each other. Memberships outside the scope are left untouched.
   */
  private async setMembershipsWithinScope(
    target: { crm_company_id: string } | { crm_contact_id: string },
    scopeIds: string[],
    selectedIds: string[],
  ): Promise<void> {
    const isCompany = 'crm_company_id' in target;
    const column = isCompany ? 'crm_company_id' : 'crm_contact_id';
    const targetId = isCompany ? target.crm_company_id : target.crm_contact_id;
    const scope = new Set(scopeIds);
    const want = new Set(selectedIds.filter((id) => scope.has(id)));
    const { data: existing, error: readError } = await supabase
      .from('crm_category_members')
      .select('id, category_id, source')
      .eq(column, targetId)
      .eq('source', 'manual')
      .in('category_id', scopeIds.length ? scopeIds : ['00000000-0000-0000-0000-000000000000']);
    // A failed read must not fall through: `existing` empty re-inserts everything, deletes nothing.
    if (readError) throw readError;
    const existingIds = new Set((existing || []).map((r: any) => r.category_id));
    const toAdd = [...want].filter((id) => !existingIds.has(id));
    const toRemove = (existing || []).filter((r: any) => !want.has(r.category_id));
    if (toAdd.length > 0) {
      await this.assertHandAssignable(toAdd);
      const { data: { user } } = await supabase.auth.getUser();
      const { error: addError } = await supabase.from('crm_category_members').insert(toAdd.map((cid) => ({
        category_id: cid,
        member_kind: (isCompany ? 'crm_company' : 'crm_contact') as CrmCategoryMemberKind,
        [column]: targetId,
        source: 'manual',
        added_by: user?.id ?? null,
      })));
      if (addError) throw addError;
    }
    if (toRemove.length > 0) {
      const { error: removeError } = await supabase.from('crm_category_members').delete().in('id', toRemove.map((r: any) => r.id));
      if (removeError) throw removeError;
    }
  }

  async setCompanyMembershipsWithinScope(companyId: string, scopeIds: string[], selectedIds: string[]): Promise<void> {
    await this.setMembershipsWithinScope({ crm_company_id: companyId }, scopeIds, selectedIds);
  }

  async setContactMembershipsWithinScope(contactId: string, scopeIds: string[], selectedIds: string[]): Promise<void> {
    await this.setMembershipsWithinScope({ crm_contact_id: contactId }, scopeIds, selectedIds);
  }

  async listSupplyCategories(): Promise<SupplyCategoryList> {
    const [{ data: cats, error: catError }, { data: mats, error: matError }] = await Promise.all([
      supabase.from('crm_categories')
        .select('id, name, color_hex, material_category_id')
        .eq('kind', 'industry').eq('is_active', true),
      supabase.from('material_categories')
        .select('id, category_key, name, display_name, sort_order')
        .eq('is_active', true),
    ]);
    if (catError) throw catError;
    if (matError) throw matError;

    const matRows: MaterialCategoryRow[] = ((mats ?? []) as any[]).map((m) => ({
      id: m.id as string,
      category_key: m.category_key as string,
      sort_order: (m.sort_order ?? null) as number | null,
    }));
    const matById = new Map<string, MaterialCategoryRow>(matRows.map((m) => [m.id, m]));
    const linked = new Set<string>();
    const options: SupplyCategoryOption[] = ((cats ?? []) as any[]).map((c) => {
      const mat = c.material_category_id ? matById.get(c.material_category_id) : undefined;
      if (mat) linked.add(mat.id);
      return {
        id: c.id,
        name: c.name,
        color_hex: c.color_hex ?? null,
        material_category_id: c.material_category_id ?? null,
        category_key: mat?.category_key ?? null,
        sort_order: mat?.sort_order ?? null,
      };
    });
    options.sort((a, b) => {
      if (!!a.material_category_id !== !!b.material_category_id) return a.material_category_id ? -1 : 1;
      const order = (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9);
      return order !== 0 ? order : a.name.localeCompare(b.name);
    });
    return { options, unsynced: matRows.filter((m) => !linked.has(m.id)).length };
  }

  async listMaterialCategories(): Promise<Array<{ id: string; name: string; category_key: string }>> {
    const { data, error } = await supabase
      .from('material_categories')
      .select('id, category_key, name, display_name, sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true, nullsFirst: false });
    if (error) throw error;
    return (data || []).map((m: any) => ({
      id: m.id,
      name: m.display_name || m.name,
      category_key: m.category_key,
    }));
  }

  async syncSupplyCategories(): Promise<Array<{ out_category_id: string; out_slug: string; out_name: string | null; out_action: string }>> {
    const { data, error } = await supabase.rpc('crm_sync_supply_categories' as any);
    if (error) throw error;
    return (data || []) as any;
  }

  async setMaterialMatch(categoryId: string, materialCategoryId: string | null): Promise<void> {
    const { error } = await supabase
      .from('crm_categories')
      .update({ material_category_id: materialCategoryId } as any)
      .eq('id', categoryId);
    if (error) throw error;
  }

  /** Which categories this supplier already has products in. Empty = no products. */
  async supplyEvidenceForCompany(companyId: string): Promise<Set<string>> {
    const { data, error } = await supabase
      .from('products')
      .select('category_id')
      .eq('supplier_company_id', companyId)
      .not('category_id', 'is', null)
      .limit(2000);
    if (error) throw error;
    return new Set((data || []).map((r: any) => r.category_id as string));
  }

  /** Resolve category members to email recipients, scoped to the caller's workspace (membership-guarded
   *  RPC — the previous unscoped variant leaked emails across all tenants). */
  async resolveRecipients(workspaceId: string, categoryIds: string[]): Promise<ResolvedRecipient[]> {
    if (categoryIds.length === 0) return [];
    const { data, error } = await supabase.rpc('crm_categories_resolve_recipients_ws', {
      p_workspace_id: workspaceId,
      p_category_ids: categoryIds,
    });
    if (error) throw error;
    return (data || []) as ResolvedRecipient[];
  }
}

export const crmCategoriesService = new CrmCategoriesService();
