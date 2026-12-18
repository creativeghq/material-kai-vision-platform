/** Warranty programs (what each brand promises) and the certificates they produce, through customer-assets-api. */
import { supabase } from '@/integrations/supabase/client';
import { blobToBase64 } from '@/utils/blobBase64';
import { edgeError } from '@/utils/edgeError';

export interface WarrantyProgram {
  id: string;
  workspace_id: string;
  name: string;
  brand: string;
  model_terms: string[];
  kb_doc_id: string;
  guarantor_company_id: string | null;
  /** The CRM record whose logo is printed when the program has none of its own. */
  brand_company_id: string | null;
  cover_months: number;
  service_interval_months: number | null;
  service_title: string | null;
  logo_path: string | null;
  seller_logo_path: string | null;
  field_values: Record<string, string>;
  is_active: boolean;
  attach_to_quotes: boolean;
  /** What stops a document from being made, derived by the server. */
  problem?: string | null;
}

export interface WarrantyProgramField {
  key: string;
  label: string;
  optional: boolean;
  value: string;
  /** What prints when the program states nothing: our settings or the guarantor's CRM record. */
  derived: string | null;
}

export interface CertificateDraft {
  asset_id: string;
  unit: string;
  program_id: string | null;
  purchased_on: string | null;
  serial_number: string | null;
  customer_name: string | null;
  customer_vat: string | null;
  customer_address: string | null;
}

export type ProgramInput = Pick<WarrantyProgram,
  'name' | 'brand' | 'model_terms' | 'kb_doc_id' | 'guarantor_company_id' | 'brand_company_id' | 'cover_months' | 'service_interval_months'
  | 'service_title' | 'field_values' | 'is_active' | 'attach_to_quotes'>;

async function call<T>(workspaceId: string, action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('customer-assets-api', { body: { action, workspace_id: workspaceId, ...payload } });
  if (error) throw await edgeError(error, 'Warranty request failed');
  return data as T;
}

export const warrantyProgramsService = {
  list: (ws: string) => call<{ programs: WarrantyProgram[] }>(ws, 'program.list').then((r) => r.programs),

  /** The details a program's text asks for; pass a text and guarantor instead of an id for one not saved yet. */
  fields: (ws: string, of: { program_id: string } | { kb_doc_id: string; brand?: string; guarantor_company_id?: string | null }) =>
    call<{ program: WarrantyProgram | null; fields: WarrantyProgramField[]; problem: string | null }>(ws, 'program.get', of),

  save: (ws: string, input: ProgramInput, programId?: string) =>
    call<{ program: WarrantyProgram }>(ws, 'program.save', { ...input, ...(programId ? { program_id: programId } : {}) }).then((r) => r.program),

  remove: (ws: string, programId: string) => call<{ success: true }>(ws, 'program.delete', { program_id: programId }),

  async uploadLogo(ws: string, programId: string, side: 'brand' | 'seller', file: File) {
    return call<{ success: true }>(ws, 'program.logo', { program_id: programId, side, data_base64: await blobToBase64(file) });
  },

  termsUrl: (ws: string, programId: string, download = false) =>
    call<{ url: string }>(ws, 'program.terms_url', { program_id: programId, download }).then((r) => r.url),

  prepareCertificate: (ws: string, assetId: string) =>
    call<{ draft: CertificateDraft }>(ws, 'certificate.prepare', { asset_id: assetId }).then((r) => r.draft),

  issueCertificate: (ws: string, input: {
    asset_id: string; program_id: string; purchased_on: string; issued_on: string; serial_number: string | null; customer_address: string | null;
  }) => call<{ warranty_id: string; starts_on: string; ends_on: string; url: string | null }>(ws, 'certificate.issue', input),

  /** KB documents written as a warranty: the ones that ask for the years of cover. */
  async texts(ws: string): Promise<Array<{ id: string; title: string; status: string }>> {
    const { data, error } = await supabase.from('kb_docs').select('id, title, status')
      .eq('workspace_id', ws).neq('status', 'archived').ilike('content_markdown', '%{{cover.%').order('title').limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((d) => ({ id: d.id, title: d.title, status: d.status ?? 'draft' }));
  },

  /** Months of cover for something sold: the product, its program, its brand, then the workspace's standard. */
  async coverMonthsFor(ws: string, text = '', productId?: string | null): Promise<number | null> {
    const { data, error } = await supabase.rpc('brand_cover_months', { p_workspace_id: ws, p_text: text, ...(productId ? { p_product_id: productId } : {}) });
    if (error) throw new Error(error.message);
    return data;
  },

  async saveStandardCover(ws: string, months: number): Promise<void> {
    const { data, error } = await supabase.from('finance_settings').update({ warranty_default_months: months }).eq('workspace_id', ws).select('workspace_id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Fill in Business Identity first, then set the standard cover.');
  },
};
