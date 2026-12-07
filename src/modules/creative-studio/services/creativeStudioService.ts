import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

import type { CreativeAssetView, CreativePlanViewModel } from '../components/CreativePlanView';
import type { CreativeAspectRatio, CreativeAssetKind, CreativeAssetStatus, CreativePlanStatus } from '../creativeVocabulary';

export type BrandKitRow = Database['public']['Tables']['workspace_brand_kits']['Row'];
export type BrandKitInput = Omit<BrandKitRow, 'workspace_id' | 'updated_at' | 'updated_by'>;
export type PlanSummary = Database['public']['Views']['creative_plan_summaries']['Row'];

export interface LibraryAsset {
  id: string;
  plan_id: string;
  plan_title: string;
  kind: CreativeAssetKind;
  channel: string;
  aspect_ratio: CreativeAspectRatio | null;
  prompt: string;
  output_url: string | null;
  output_text: string | null;
  model_used: string | null;
  finished_at: string | null;
}

export interface BusinessIdentity {
  business_name: string | null;
  logo_url: string | null;
}

const BUCKET = 'generation-images';
const LOGO_MAX_BYTES = 5 * 1024 * 1024;

const ASSET_COLUMNS = 'id, position, group_key, kind, channel, aspect_ratio, model, model_used, duration_seconds, prompt, estimated_credits, status, social_post_id, output_url, output_text, credits_used, error';

export const logoPublicUrl = (path: string | null | undefined): string | null =>
  path ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null;

export const creativeStudioService = {
  async listPlans(workspaceId: string): Promise<PlanSummary[]> {
    const { data, error } = await supabase.from('creative_plan_summaries')
      .select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data ?? [];
  },

  async getPlan(workspaceId: string, planId: string): Promise<CreativePlanViewModel | null> {
    const [plan, assets] = await Promise.all([
      supabase.from('creative_plan_summaries').select('*').eq('workspace_id', workspaceId).eq('id', planId).maybeSingle(),
      supabase.from('creative_assets').select(ASSET_COLUMNS).eq('plan_id', planId).order('position'),
    ]);
    if (plan.error) throw plan.error;
    if (assets.error) throw assets.error;
    if (!plan.data) return null;
    return {
      id: plan.data.id ?? planId,
      title: plan.data.title ?? '',
      status: (plan.data.status ?? 'draft') as CreativePlanStatus,
      brief: (plan.data.brief ?? null) as Record<string, unknown> | null,
      estimated_credits: Number(plan.data.estimated_credits ?? 0),
      credits_used: Number(plan.data.credits_used ?? 0),
      assets: (assets.data ?? []).map((a): CreativeAssetView => ({
        id: a.id, position: a.position, group: a.group_key, kind: a.kind as CreativeAssetKind, channel: a.channel,
        aspect_ratio: a.aspect_ratio as CreativeAspectRatio | null, model: a.model_used ?? a.model,
        duration_seconds: a.duration_seconds, prompt: a.prompt, estimated_credits: Number(a.estimated_credits),
        status: a.status as CreativeAssetStatus, post_id: a.social_post_id, output_url: a.output_url,
        output_text: a.output_text, credits_used: a.credits_used == null ? null : Number(a.credits_used), error: a.error,
      })),
    };
  },

  async listLibrary(workspaceId: string): Promise<LibraryAsset[]> {
    const { data, error } = await supabase.from('creative_assets')
      .select('id, plan_id, kind, channel, aspect_ratio, prompt, output_url, output_text, model_used, finished_at, creative_plans(title)')
      .eq('workspace_id', workspaceId).eq('status', 'done').order('finished_at', { ascending: false }).limit(200);
    if (error) throw error;
    return (data ?? []).map((a) => ({
      id: a.id, plan_id: a.plan_id, plan_title: (a.creative_plans as { title: string } | null)?.title ?? '',
      kind: a.kind as CreativeAssetKind, channel: a.channel, aspect_ratio: a.aspect_ratio as CreativeAspectRatio | null,
      prompt: a.prompt, output_url: a.output_url, output_text: a.output_text, model_used: a.model_used, finished_at: a.finished_at,
    }));
  },

  async getBrandKit(workspaceId: string): Promise<{ kit: BrandKitRow | null; identity: BusinessIdentity }> {
    const [kit, identity] = await Promise.all([
      supabase.from('workspace_brand_kits').select('*').eq('workspace_id', workspaceId).maybeSingle(),
      supabase.from('finance_settings').select('business_name, business_logo_path').eq('workspace_id', workspaceId).maybeSingle(),
    ]);
    if (kit.error) throw kit.error;
    return {
      kit: kit.data ?? null,
      identity: {
        business_name: identity.data?.business_name ?? null,
        logo_url: logoPublicUrl(identity.data?.business_logo_path),
      },
    };
  },

  async saveBrandKit(workspaceId: string, input: BrandKitInput): Promise<BrandKitRow> {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('workspace_brand_kits').upsert({
      workspace_id: workspaceId,
      logo_storage_path: input.logo_storage_path,
      logo_dark_storage_path: input.logo_dark_storage_path,
      primary_color: input.primary_color,
      secondary_color: input.secondary_color,
      accent_color: input.accent_color,
      text_color: input.text_color,
      font_family: input.font_family,
      tagline: input.tagline,
      default_cta: input.default_cta,
      disclaimer: input.disclaimer,
      updated_by: user?.id ?? null,
    }, { onConflict: 'workspace_id' }).select('*').single();
    if (error) throw error;
    return data;
  },

  async uploadLogo(workspaceId: string, file: File): Promise<string> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');
    if (!['image/png', 'image/svg+xml', 'image/webp', 'image/jpeg'].includes(file.type)) {
      throw new Error('Choose a PNG, SVG, WebP or JPG logo. A transparent PNG or SVG works best.');
    }
    if (file.size > LOGO_MAX_BYTES) throw new Error('That logo is over 5 MB — pick a smaller file.');
    const ext = ((file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '')) || 'png';
    const path = `u/${user.id}/brand-kit/${workspaceId}/${Date.now()}.${ext}`;
    const { data, error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type });
    if (error || !data) throw error ?? new Error('Upload failed');
    return data.path;
  },
};
