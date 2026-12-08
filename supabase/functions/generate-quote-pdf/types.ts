import type { SurfaceField } from '../_shared/custom-fields-surface.ts';
export interface QuotePDFRequest {
  quote_id?: string;
  regenerate?: boolean;
  /** Render a sample quote with the current PDF Design Template — no DB writes.
   *  Used by the Quote Settings "Preview" so admins see the real template output. */
  preview?: boolean;
  /** Workspace whose branding (logo/identity) overlays the preview. */
  workspace_id?: string;
}

export interface QuotePDFResponse {
  success: boolean;
  quote_number?: string;
  pdf_url?: string;
  pdf_storage_path?: string;
  error?: string;
}

export interface QuoteData {
  id: string;
  user_id: string;
  workspace_id?: string;
  name?: string;
  quote_number?: string;
  status: string;
  notes?: string;
  terms?: string | null;
  show_prices_incl_vat?: boolean;
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  grand_total: number;
  cash_discount_pct?: number;
  currency: string;
  expires_at: string;
  created_at: string;
  items: QuoteItemData[];
  client: ClientData;
  /** Projected for 'quote_pdf' by custom_fields_for_surface; never the raw blob. */
  custom_fields: SurfaceField[];
}

export interface QuoteItemData {
  id: string;
  product_name: string;
  description: string | null;
  sku: string | null;
  selected_size: string | null;
  selected_color: string | null;
  /**
   * #374 Phase 6 — the WHOLE chosen variant, derived by SQL `variant_label`. The two columns
   * above are a projection of two of its axes and are kept only for templates that still read
   * them; a tile's finish or a parquet's wood species reaches the page through this and
   * nothing else. null when the line chose nothing.
   */
  variant_label: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  discounted_price: number | null;
  line_total: number;
  gross_unit_price?: number | null;
  line_total_gross?: number | null;
  /** priced | call_for_price | awaiting_supplier — unpriced lines render "Call for price". */
  pricing_status: string;
  notes: string | null;
  /** Resolved thumbnail: product image (catalog) or custom_image_url (custom). */
  image_url: string | null;
  sample_render?: { path: string; caption: string } | null;
  // FF&E fields
  room: string | null;
  dimensions: string | null;
  installation_requirements: string | null;
  delivery_date: string | null;
}

export interface ClientData {
  contact_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  postal_code: string | null;
  country: string | null;
  vat_number: string | null;
  /** Projected for 'quote_customer_block'. */
  extra: SurfaceField[];
}

export interface TemplateConfig {
  /** Legacy key: cover page image path */
  cover_image_path: string;
  /** Alias: first page image path */
  first_page_path?: string;
  /** Company / client details page background image */
  company_details_page_path?: string;
  /** Items / content pages background image */
  content_page_path?: string;
  /** Alias: items background image path */
  items_background_path: string;
  /** Legacy key: back cover image path */
  backcover_image_path: string;
  /** Alias: last page image path */
  last_page_path?: string;
  company_name: string;
  company_address: string;
  company_phone: string;
  company_email: string;
  company_vat: string;
  vat_rate_default: number;
}
