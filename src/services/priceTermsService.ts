import { supabase } from '@/integrations/supabase/client';
import { parseDecimal } from '@/utils/decimal';

export interface PriceListInfo {
  doc_id: string;
  supplier: string;
  title: string;
  prices: number;
  effective_date: string | null;
  role: 'list_net' | 'purchase_net';
  labels: string[];
  discount: { percents: number[]; set_by_us: boolean; since: string | null; item_rules: number };
}

export interface FactoryPricing {
  suppliers: string[];
  linked_by_hand: boolean;
  retail_basis: 'list_price' | 'markup';
  price_label: string | null;
  markup_pct: number | null;
  products: number;
  priced: number;
  applied: number;
  lists: PriceListInfo[];
}

export interface PriceSupplier {
  supplier: string;
  lists: number;
  prices: number;
  effective_date: string | null;
  discounts: number[][];
  missing: number;
}

export interface FactoryPriceRow {
  row_id: number;
  item_text: string;
  price_label: string | null;
  unit: string | null;
  currency: string;
  grade: string;
  list_price: number | null;
  discounts: number[];
  net_cost: number | null;
}

/** `choose` = the list names several prices for this size; `typed` = somebody typed this price, so it is kept. */
export interface AppliedPrice {
  product_id: string;
  name: string;
  variant: string | null;
  status: 'new' | 'change' | 'same' | 'choose' | 'typed' | 'none';
  currency?: string;
  unit?: string | null;
  item?: string;
  cost?: number | null;
  retail?: number | null;
  old_cost?: number | null;
  old_retail?: number | null;
  options?: Array<{ item: string; label: string | null; list: number | null; cost: number | null }> | null;
}

export type TermsSubject = 'company' | 'contact' | 'workspace';

export interface CustomerPriceTerm {
  id: string;
  factory_company_id: string | null;
  factory: string | null;
  category_key: string | null;
  discount_pct: number;
}

export interface CustomerPriceTerms { workspace_id: string; can_edit: boolean; terms: CustomerPriceTerm[] }
export interface DiscountRoom { priced: number; max_pct: number | null; below_cost: number }

const APPLY_BATCH = 10;

/** "50", "50+10" or "30 15 5" → the percentages in order. Null when any part is not a discount. */
export const parseDiscounts = (text: string): number[] | null => {
  const parts = text.split(/[+\s%]+/).filter(Boolean).map((p) => parseDecimal(p));
  return parts.every((p): p is number => p != null && p > 0 && p < 100) ? parts : null;
};

export const formatDiscounts = (percents: number[]): string => percents.map((p) => `${Number(p)}%`).join(' + ');

async function call<T>(run: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await run;
  if (error) throw error;
  return data as T;
}

export const priceTermsService = {
  suppliers: (workspaceId: string) =>
    call<PriceSupplier[]>(supabase.rpc('list_price_suppliers', { p_workspace_id: workspaceId })),

  factory: (workspaceId: string, by: { companyId?: string; supplier?: string }) =>
    call<FactoryPricing>(supabase.rpc('get_factory_pricing', {
      p_workspace_id: workspaceId, p_company_id: by.companyId ?? null, p_supplier: by.supplier ?? null,
    })),

  search: (workspaceId: string, suppliers: string[], opts: { docId: string | null; search: string; limit: number; offset: number }) =>
    call<{ total: number; rows: FactoryPriceRow[] }>(supabase.rpc('search_factory_prices', {
      p_workspace_id: workspaceId, p_suppliers: suppliers, p_doc_id: opts.docId, p_search: opts.search || null,
      p_limit: opts.limit, p_offset: opts.offset,
    })),

  setListTerms: (
    workspaceId: string, supplier: string, docId: string | null,
    change: { percents?: number[]; role?: PriceListInfo['role'] },
  ) =>
    call<void>(supabase.rpc('set_price_list_terms', {
      p_workspace_id: workspaceId, p_supplier: supplier, p_doc_id: docId,
      p_percents: change.percents ?? null, p_role: change.role ?? null,
    })),

  saveFactoryTerms: (workspaceId: string, companyId: string, t: {
    retailBasis: FactoryPricing['retail_basis']; markupPct: number | null; priceLabel: string | null; suppliers: string[] | null;
  }) =>
    call<void>(supabase.rpc('save_factory_price_terms', {
      p_workspace_id: workspaceId, p_company_id: companyId, p_retail_basis: t.retailBasis, p_markup_pct: t.markupPct,
      p_price_label: t.priceLabel, p_suppliers: t.suppliers,
    })),

  /** Runs in small batches: matching one product against its price lists takes about 0.1s. */
  async apply(workspaceId: string, companyId: string, opts: {
    dryRun: boolean; onlyApplied?: boolean; onProgress?: (done: number, total: number) => void;
  }): Promise<AppliedPrice[]> {
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('products').select('id')
        .eq('workspace_id', workspaceId).eq('brand_company_id', companyId).order('name').order('id').range(from, from + 999);
      if (error) throw error;
      ids.push(...(data ?? []).map((r) => r.id));
      if ((data ?? []).length < 1000) break;
    }
    const out: AppliedPrice[] = [];
    for (let i = 0; i < ids.length; i += APPLY_BATCH) {
      out.push(...await call<AppliedPrice[]>(supabase.rpc('apply_factory_prices', {
        p_workspace_id: workspaceId, p_company_id: companyId, p_product_ids: ids.slice(i, i + APPLY_BATCH),
        p_dry_run: opts.dryRun, p_only_applied: opts.onlyApplied ?? false,
      })));
      opts.onProgress?.(Math.min(i + APPLY_BATCH, ids.length), ids.length);
    }
    return out;
  },

  customerTerms: (subject: TermsSubject, id: string) =>
    call<CustomerPriceTerms>(supabase.rpc('list_customer_price_terms', { p_subject_type: subject, p_subject_id: id })),

  /** A null discount removes the term. */
  setCustomerTerm: (subject: TermsSubject, id: string, term: { factoryId: string | null; categoryKey: string | null; pct: number | null }) =>
    call<void>(supabase.rpc('set_customer_price_term', {
      p_subject_type: subject, p_subject_id: id, p_factory_company_id: term.factoryId,
      p_category_key: term.categoryKey, p_discount_pct: term.pct,
    })),

  discountRoom: (workspaceId: string, factoryId: string | null, categoryKey: string | null, pct: number | null) =>
    call<DiscountRoom>(supabase.rpc('discount_floor_check', {
      p_workspace_id: workspaceId, p_factory_company_id: factoryId, p_category_key: categoryKey, p_pct: pct,
    })),
};
