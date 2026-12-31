import { supabase } from '@/integrations/supabase/client';

/** Resolve a party's display name + email + linked app user (for bell + email). */
export async function resolvePartyContactInfo(
  companyId: string | null | undefined,
  contactId: string | null | undefined,
): Promise<{ name: string | null; email: string | null; userId: string | null }> {
  try {
    if (companyId) {
      const { data } = await supabase.from('crm_companies').select('name, email').eq('id', companyId).maybeSingle();
      return { name: (data?.name as string) ?? null, email: (data?.email as string) ?? null, userId: null };
    }
    if (contactId) {
      const { data } = await supabase.from('crm_contacts').select('name, first_name, last_name, email, user_id').eq('id', contactId).maybeSingle();
      const name = (data?.name as string) || [data?.first_name, data?.last_name].filter(Boolean).join(' ') || null;
      return { name, email: (data?.email as string) ?? null, userId: (data?.user_id as string) ?? null };
    }
  } catch { /* non-fatal */ }
  return { name: null, email: null, userId: null };
}
