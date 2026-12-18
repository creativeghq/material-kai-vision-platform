/** The logo on a CRM company: read from its website, uploaded or removed, through company-enrich. */
import { supabase } from '@/integrations/supabase/client';
import { blobToBase64 } from '@/utils/blobBase64';
import { edgeError } from '@/utils/edgeError';

export interface CompanyLogoFields {
  logo_path?: string | null;
  logo_origin?: string | null;
  logo_checked_at?: string | null;
}

export interface CompanyLogoResult {
  outcome: 'saved' | 'none_found' | 'no_website' | 'unreadable' | 'kept';
  logo_path: string | null;
  message: string;
}

async function call(action: string, companyId: string, payload: Record<string, unknown> = {}): Promise<CompanyLogoResult> {
  const { data, error } = await supabase.functions.invoke('company-enrich', { body: { action, company_id: companyId, ...payload } });
  if (error) throw await edgeError(error, 'The logo could not be changed');
  return data as CompanyLogoResult;
}

export const companyLogoUrl = (path: string | null | undefined): string | null =>
  (path ? supabase.storage.from('generation-images').getPublicUrl(path).data.publicUrl : null);

export const companyLogoService = {
  find: (companyId: string) => call('logo-find', companyId),
  upload: async (companyId: string, file: File) => call('logo-upload', companyId, { data_base64: await blobToBase64(file) }),
  remove: (companyId: string) => call('logo-remove', companyId),

  async read(companyId: string): Promise<CompanyLogoFields | null> {
    const { data } = await supabase.from('crm_companies').select('logo_path, logo_origin, logo_checked_at').eq('id', companyId).maybeSingle();
    return data;
  },
};
