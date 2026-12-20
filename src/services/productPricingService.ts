import { supabase } from '@/integrations/supabase/client';
import type { WorkspacePrice } from '@/services/marketplacePricingService';

/** One supplier price-list row that can apply to a product, priced by `resolve_purchase_prices`. */
export interface SupplierPriceRow {
  row_id: number;
  doc_id: string | null;
  doc_title: string | null;
  supplier: string;
  item_text: string;
  price_label: string | null;
  sizes: string[];
  effective_date: string | null;
  unit: string | null;
  currency: string;
  grade: string;
  match: 'code' | 'name' | 'size';
  size_ok: boolean;
  /** Printed price, only when the document is a LIST price. Null on a net purchase list. */
  list_price: number | null;
  discounts: number[];
  /** What we pay after approved discounts. Null = no discount is on file, so it is not known. */
  net_cost: number | null;
  /** The size option of THIS product the row prices, as the variant picker names it. */
  variant: Record<string, string> | null;
  single_size: boolean;
  warnings: string[];
}

export interface SupplierPrices {
  status: 'ok' | 'no_factory' | 'no_price_list' | 'no_match';
  factory: string | null;
  rows: SupplierPriceRow[];
}

/** A price picked elsewhere on the tab, waiting in the price card for the operator to save. */
export interface PriceDraft {
  cost: number | null;
  retail: number | null;
  unit: string | null;
  currency: string;
  variant: Record<string, string>;
  docId: string | null;
  source: string;
}

export interface FiscalSuggestion { value: string; source: string }

export interface ProductWarranty {
  months: number | null;
  source: 'product' | 'program' | 'brand' | 'workspace' | 'none';
  text: string | null;
  program: {
    name: string; brand: string; cover_months: number;
    service_interval_months: number | null; service_title: string | null; kb_doc_id: string | null;
  } | null;
}

export const productPricingService = {
  async supplierPrices(productId: string): Promise<SupplierPrices> {
    const { data, error } = await supabase.rpc('product_supplier_prices', { p_product_id: productId });
    if (error) throw error;
    return data as unknown as SupplierPrices;
  },

  /** Cost and retail in one write. An untouched half is left alone, so a derived price is never pinned. */
  async savePrice(args: {
    workspaceId: string; productId: string; variantKey: string | null;
    cost?: number | null; retail?: number | null;
    unit: string | null; currency: string; docId?: string | null; source?: string | null;
  }): Promise<WorkspacePrice> {
    const { data, error } = await supabase.rpc('save_product_price', {
      p_workspace_id: args.workspaceId,
      p_product_id: args.productId,
      p_variant_key: args.variantKey,
      p_set_cost: args.cost !== undefined,
      p_cost: args.cost ?? null,
      p_set_retail: args.retail !== undefined,
      p_retail: args.retail ?? null,
      p_unit: args.unit,
      p_currency: args.currency,
      p_kb_doc_id: args.docId ?? null,
      p_source: args.source ?? null,
    });
    if (error) throw error;
    return data as unknown as WorkspacePrice;
  },

  async fiscalSuggestions(productId: string): Promise<Record<string, FiscalSuggestion>> {
    const { data, error } = await supabase.rpc('suggest_product_fiscal', { p_product_id: productId });
    if (error) throw error;
    return (data ?? {}) as unknown as Record<string, FiscalSuggestion>;
  },

  async warranty(productId: string): Promise<ProductWarranty | null> {
    const { data, error } = await supabase.rpc('get_product_warranty', { p_product_id: productId });
    if (error) throw error;
    return (data ?? null) as unknown as ProductWarranty | null;
  },
};
