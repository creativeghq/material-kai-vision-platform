import { supabase } from '@/integrations/supabase/client';
import type { PricingRuleScope } from './types/planning';

export const pricingRulesMethods = {
  // Ordered category tree (parents + subcategories) for pricing pickers; children
  // get an indented label so the hierarchy is visible in a flat <Select>.
  async listMaterialCategoryTree(workspaceId: string): Promise<Array<{ key: string; label: string; level: number }>> {
    const { data, error } = await supabase.rpc('finance_list_category_tree', { p_workspace_id: workspaceId });
    if (error) throw error;
    return ((data ?? []) as Array<{ category_key: string; label: string; level: number }>)
      .filter((r) => r.category_key)
      .map((r) => ({
        key: r.category_key,
        label: (r.level > 0 ? '  '.repeat(r.level) + '↳ ' : '') + (r.label || r.category_key),
        level: r.level ?? 0,
      }));
  },

  async listPricingRules(workspaceId: string): Promise<Array<{
    id: string; scope: PricingRuleScope; target_id: string;
    markup_pct: number | null; sell_price: number | null; currency: string;
  }>> {
    const { data, error } = await supabase
      .from('pricing_rules')
      .select('id, scope, target_id, markup_pct, sell_price, currency')
      .eq('workspace_id', workspaceId)
      .order('scope', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertPricingRule(input: {
    workspaceId: string; scope: PricingRuleScope; targetId: string;
    markupPct?: number | null; sellPrice?: number | null; currency?: string;
  }): Promise<void> {
    const { error } = await supabase.from('pricing_rules').upsert({
      workspace_id: input.workspaceId,
      scope: input.scope,
      target_id: input.targetId,
      markup_pct: input.markupPct ?? null,
      sell_price: input.sellPrice ?? null,
      currency: input.currency ?? 'EUR',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'workspace_id,scope,target_id' });
    if (error) throw error;
  },

  async deletePricingRule(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_rules').delete().eq('id', id);
    if (error) throw error;
  },

  async listUserLevels(workspaceId: string): Promise<Array<{
    id: string; level_key: string; label: string; default_discount_pct: number;
    is_default: boolean; sort_order: number; is_active: boolean;
  }>> {
    const { data, error } = await supabase
      .from('workspace_user_levels')
      .select('id, level_key, label, default_discount_pct, is_default, sort_order, is_active')
      .eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertUserLevel(input: {
    id?: string; workspaceId: string; levelKey: string; label: string;
    defaultDiscountPct: number; isDefault?: boolean; sortOrder?: number; isActive?: boolean;
  }): Promise<void> {
    const row: any = {
      workspace_id: input.workspaceId,
      level_key: input.levelKey,
      label: input.label,
      default_discount_pct: input.defaultDiscountPct,
    };
    if (input.id) row.id = input.id;
    if (input.isDefault !== undefined) row.is_default = input.isDefault;
    if (input.sortOrder !== undefined) row.sort_order = input.sortOrder;
    if (input.isActive !== undefined) row.is_active = input.isActive;
    const { error } = await supabase.from('workspace_user_levels')
      .upsert(row, { onConflict: 'workspace_id,level_key' });
    if (error) throw error;
  },

  async deleteUserLevel(id: string): Promise<void> {
    const { error } = await supabase.from('workspace_user_levels').delete().eq('id', id);
    if (error) throw error;
  },

  // Exactly one default level per workspace.
  async setDefaultUserLevel(levelId: string): Promise<void> {
    const { error } = await supabase.rpc('set_default_user_level', { p_level_id: levelId });
    if (error) throw error;
  },

  async listLevelDiscounts(workspaceId: string): Promise<Array<{
    id: string; level_key: string; category_key: string | null; discount_pct: number;
  }>> {
    const { data, error } = await supabase
      .from('pricing_level_discounts')
      .select('id, level_key, category_key, discount_pct')
      .eq('workspace_id', workspaceId);
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertLevelDiscount(input: {
    workspaceId: string; levelKey: string; categoryKey: string | null; discountPct: number;
  }): Promise<void> {
    // The unique slot is (workspace, level, coalesce(category,'__ALL__')); find an existing row to update.
    let q = supabase.from('pricing_level_discounts')
      .select('id')
      .eq('workspace_id', input.workspaceId)
      .eq('level_key', input.levelKey);
    q = input.categoryKey === null ? q.is('category_key', null) : q.eq('category_key', input.categoryKey);
    const existing = await q.limit(1);
    if (existing.error) throw existing.error;
    const row: any = {
      workspace_id: input.workspaceId,
      level_key: input.levelKey,
      category_key: input.categoryKey,
      discount_pct: input.discountPct,
    };
    if (existing.data && existing.data[0]) row.id = existing.data[0].id;
    const { error } = await supabase.from('pricing_level_discounts').upsert(row);
    if (error) throw error;
  },

  async deleteLevelDiscount(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_level_discounts').delete().eq('id', id);
    if (error) throw error;
  },

  // Layer B custom pricing rules (volume_category / category_extra / cash_payment).
  async listCustomRules(workspaceId: string): Promise<Array<{
    id: string; rule_type: string; category_key: string | null; params: any;
    discount_pct: number; label: string | null; is_active: boolean; sort_order: number;
  }>> {
    const { data, error } = await supabase
      .from('pricing_custom_rules')
      .select('id, rule_type, category_key, params, discount_pct, label, is_active, sort_order')
      .eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async upsertCustomRule(input: {
    id?: string; workspaceId: string; ruleType: string; categoryKey: string | null;
    params?: any; discountPct: number; label?: string | null; isActive?: boolean; sortOrder?: number;
  }): Promise<void> {
    const row: any = {
      workspace_id: input.workspaceId,
      rule_type: input.ruleType,
      category_key: input.categoryKey,
      params: input.params ?? {},
      discount_pct: input.discountPct,
    };
    if (input.id) row.id = input.id;
    if (input.label !== undefined) row.label = input.label;
    if (input.isActive !== undefined) row.is_active = input.isActive;
    if (input.sortOrder !== undefined) row.sort_order = input.sortOrder;
    const { error } = await supabase.from('pricing_custom_rules').upsert(row);
    if (error) throw error;
  },

  async deleteCustomRule(id: string): Promise<void> {
    const { error } = await supabase.from('pricing_custom_rules').delete().eq('id', id);
    if (error) throw error;
  },

  // The workspace's active paid-upfront (cash) discount %, applied at the order level.
  /**
   * The workspace's paid-upfront (cash) discount %, or 0.
   *
   * DOCUMENT-level: it reduces the subtotal before VAT, it is not a line price — which is why it
   * is the one custom rule NOT folded into `get_product_price_for_workspace` (#347 phase 1.1).
   * Discounting the lines AND the total would apply it twice.
   *
   * The query used to live here and again, hand-copied, inside `quote-tools.ts`. Both now call
   * the one SQL source. Do not re-query `pricing_custom_rules` for this.
   */
  async getActiveCashDiscountPct(workspaceId: string): Promise<number> {
    const { data, error } = await supabase.rpc('get_workspace_cash_discount_pct', {
      p_workspace_id: workspaceId,
    });
    if (error) throw error;
    return Number(data) || 0;
  },

  async getOrderRuleDiscount(input: {
    workspaceId: string; companyId: string | null; contactId: string | null; productIds: string[];
  }): Promise<{ pct: number; rule: 'first_order' | 'payment_terms' | 'bundle' | null }> {
    const { data, error } = await supabase.rpc('get_order_rule_discount', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? undefined,
      p_contact_id: input.contactId ?? undefined,
      p_product_ids: input.productIds,
    });
    if (error) throw error;
    const row = data as { pct?: number; rule?: 'first_order' | 'payment_terms' | 'bundle' | null } | null;
    return { pct: Number(row?.pct) || 0, rule: row?.rule ?? null };
  },

  // Customer discount/level change: applied directly for finance/admin, or routed to
  // a pending approval request for the 'sales' persona (enforced server-side in the RPC).
  async proposeOrApplyCustomerPricing(input: {
    subjectType: 'company' | 'contact'; subjectId: string;
    userLevelKey: string | null; discountPercent: number | null;
  }): Promise<{ status: 'applied' | 'pending' | 'unchanged'; request_id?: string }> {
    const { data, error } = await supabase.rpc('propose_or_apply_customer_pricing', {
      p_subject_type: input.subjectType,
      p_subject_id: input.subjectId,
      p_user_level_key: input.userLevelKey,
      p_discount_percent: input.discountPercent,
    });
    if (error) throw error;
    return (data ?? { status: 'unchanged' }) as any;
  },

  // Finance approvers (owner/admin) of a workspace, for fanning out approval notifications.
  async listWorkspaceApproverIds(workspaceId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId)
      .in('role', ['owner', 'admin']);
    if (error) throw error;
    return (data ?? []).map((r: any) => r.user_id).filter(Boolean);
  },

  async listPendingDiscountRequests(workspaceId: string): Promise<Array<{
    id: string; target_id: string; before: any; after: any; requested_by: string | null; created_at: string;
  }>> {
    const { data, error } = await supabase
      .from('pricing_change_requests')
      .select('id, target_id, before, after, requested_by, created_at')
      .eq('workspace_id', workspaceId)
      .eq('target_type', 'customer_discount')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as any;
  },

  async decidePricingRequest(requestId: string, approve: boolean, note?: string): Promise<{ subject_type?: string; subject_id?: string }> {
    const { data, error } = await supabase.rpc('decide_customer_pricing_request', {
      p_request_id: requestId, p_approve: approve, p_note: note ?? null,
    });
    if (error) throw error;
    return (data ?? {}) as any;
  },
};
