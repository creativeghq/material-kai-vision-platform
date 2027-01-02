import { supabase } from '@/integrations/supabase/client';

export interface SupplierSite {
  id: string;
  company_id: string;
  company: string;
  label: string | null;
  url: string;
  username: string | null;
  customer_number: string | null;
  sells: string | null;
  notes: string | null;
  has_password: boolean;
  categories: Array<{ id: string; name: string }>;
}

export interface SupplierSiteInput {
  company_id: string;
  url: string;
  label: string;
  username: string;
  customer_number: string;
  sells: string;
  notes: string;
  /** `null` keeps the stored password, an empty string removes it. */
  password: string | null;
}

export const supplierSitesService = {
  async list(workspaceId: string, scope: { companyId?: string; query?: string } = {}): Promise<SupplierSite[]> {
    const { data, error } = await supabase.rpc('get_supplier_sites', {
      p_workspace_id: workspaceId, p_company_id: scope.companyId ?? null, p_query: scope.query?.trim() || null,
    });
    if (error) throw error;
    return (data ?? []) as unknown as SupplierSite[];
  },

  async save(input: SupplierSiteInput, id?: string): Promise<void> {
    const { error } = await supabase.rpc('save_supplier_site', {
      p_company_id: input.company_id, p_url: input.url, p_id: id ?? null, p_label: input.label,
      p_username: input.username, p_customer_number: input.customer_number, p_sells: input.sells,
      p_notes: input.notes, p_password: input.password,
    });
    if (error) throw error;
  },

  async revealPassword(id: string): Promise<string> {
    const { data, error } = await supabase.rpc('reveal_supplier_site_password', { p_id: id });
    if (error) throw error;
    if (!data) throw new Error('No password is saved for this site.');
    return data;
  },

  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from('crm_supplier_sites').delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('This site was already removed, or you may not remove it.');
  },
};
