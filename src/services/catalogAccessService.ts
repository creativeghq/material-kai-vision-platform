/** Which shared products an account may see. The rule itself is SQL (`_catalog_scope`); this reads and sets it. */
import { supabase } from '@/integrations/supabase/client';

export type CatalogAccessMode = 'operator_catalog' | 'own_products_only';

/** One line: a brand, a category, or both. An empty half means any. */
export interface CatalogRule {
  factory_name: string | null;
  category_id: string | null;
  category_name?: string | null;
}

export interface CatalogAccessRequest extends CatalogRule {
  id: string;
  requested_at: string;
  note: string | null;
}

export interface CatalogAccess {
  workspace_id: string;
  workspace_name: string;
  catalog_access: CatalogAccessMode;
  rules: CatalogRule[];
  requests: CatalogAccessRequest[];
  can_edit: boolean;
  /** Accounts above this one whose own limits also apply. */
  limited_by: string[];
}

export interface CatalogAccessOptions {
  brands: string[];
  categories: Array<{ id: string; name: string }>;
}

export function ruleLabel(rule: CatalogRule): string {
  return [rule.factory_name, rule.category_name].filter(Boolean).join(' · ') || 'Everything';
}

export function accessLabel(access: Pick<CatalogAccess, 'catalog_access' | 'rules'>): string {
  if (access.catalog_access === 'operator_catalog') return 'Full Catalog';
  return access.rules.length ? access.rules.map(ruleLabel).join(', ') : 'Own Products Only';
}

export const catalogAccessService = {
  /** Every account the caller manages, with its access and open requests. */
  async listManaged(): Promise<CatalogAccess[]> {
    const { data, error } = await supabase.rpc('get_catalog_access', {});
    if (error) throw error;
    return (data ?? []) as unknown as CatalogAccess[];
  },

  /** One account's access; null for the operator's own workspace, which has no limit. */
  async get(workspaceId: string): Promise<CatalogAccess | null> {
    const { data, error } = await supabase.rpc('get_catalog_access', { p_workspace_id: workspaceId });
    if (error) throw error;
    return ((data ?? [])[0] ?? null) as unknown as CatalogAccess | null;
  },

  /** The brands and categories the account above can itself see, so nothing else is offered. */
  async options(workspaceId: string): Promise<CatalogAccessOptions> {
    const { data, error } = await supabase.rpc('catalog_access_options', { p_workspace_id: workspaceId });
    if (error) throw error;
    return data as unknown as CatalogAccessOptions;
  },

  async set(workspaceId: string, mode: CatalogAccessMode, rules: CatalogRule[]): Promise<void> {
    const { error } = await supabase.rpc('set_workspace_catalog_access', {
      p_workspace_id: workspaceId,
      p_access: mode,
      p_rules: rules.map(({ factory_name, category_id }) => ({ factory_name, category_id })),
    });
    if (error) throw error;
  },

  /** Ask for a brand, or for everything when `factoryName` is null. */
  async request(workspaceId: string, factoryName: string | null): Promise<void> {
    const { error } = await supabase.rpc('request_catalog_access', {
      p_workspace_id: workspaceId, p_factory_name: factoryName ?? undefined,
    });
    if (error) throw error;
  },

  async decide(requestId: string, approve: boolean): Promise<void> {
    const { error } = await supabase.rpc('decide_catalog_request', { p_request_id: requestId, p_approve: approve });
    if (error) throw error;
  },
};
