import type { DbClient } from '../supabase-client.ts';

export interface CreativeBrand {
  website_id: string | null; website_url: string | null; language: string | null; name: string | null;
  logo_storage_path: string | null; logo_dark_storage_path: string | null;
  color_primary: string | null; color_secondary: string | null; color_accent: string | null; color_text: string | null;
  font_family: string | null; tagline: string | null; default_cta: string | null; disclaimer: string | null;
}
export interface BrandSite { id: string; name: string }

export async function loadCreativeBrand(db: DbClient, workspaceId: string, websiteId: string | null): Promise<CreativeBrand> {
  const { data, error } = await db.rpc('get_creative_brand', { p_workspace_id: workspaceId, p_website_id: websiteId });
  if (error) throw new Error(`The brand settings could not be read: ${error.message}`);
  return data as CreativeBrand;
}

export async function planWebsite(db: DbClient, planId: string): Promise<string | null> {
  const { data, error } = await db.from('creative_plans').select('website_id').eq('id', planId).maybeSingle();
  if (error) throw new Error(`The plan could not be read: ${error.message}`);
  return data?.website_id ?? null;
}

export async function pickSite(db: DbClient, workspaceId: string, asked?: string | null): Promise<{ site: BrandSite | null; sites: BrandSite[] } | { error: string }> {
  const { data, error } = await db.from('user_websites').select('id, url, display_name').eq('workspace_id', workspaceId).eq('is_active', true)
    .order('is_default', { ascending: false }).order('created_at');
  if (error) return { error: `Could not read your websites: ${error.message}` };
  const sites = ((data ?? []) as Array<{ id: string; url: string; display_name: string | null }>).map((w) => ({ id: w.id, name: w.display_name?.trim() || w.url }));
  const site = asked ? sites.find((w) => w.id === asked) : sites[0] ?? null;
  if (site === undefined) return { error: `That website is not in this workspace. Yours: ${sites.map((w) => `${w.name} (${w.id})`).join(', ') || 'none'}.` };
  return { site, sites };
}
