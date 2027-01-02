import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import type { Database } from '@/integrations/supabase/types';

import type { ComplianceReview, CreativeAssetView, CreativePlanViewModel } from '../components/CreativePlanView';
import type { VideoBrand } from '../components/VideoScenePreview';
import type { VideoDraft } from '../components/VideoTemplateDialog';
import { svgToPng } from '../logoImage';
import { isPicturePath, privatePhoto, privatePhotoRef, signPrivatePhotos } from '../privatePhotos';
import { asVideoCritique, asVideoOpenings, asVideoQuality, type VideoOpenings } from '../videoCoach';
import { cleanVideoFilm, type VideoCopy, type VideoFocus, type VideoFootage, type VideoFilm, type VideoScene, type VideoSettings, type VideoShotKind, type VideoVoice } from '../videoScene';
import type {
  CreativeAspectRatio, CreativeAssetKind, CreativeAssetStatus, CreativeCopyField, CreativePlanStatus,
} from '../creativeVocabulary';

export type BrandLook = Pick<Database['public']['Tables']['workspace_brand_profile']['Row'],
  'logo_storage_path' | 'logo_dark_storage_path' | 'color_primary' | 'color_secondary' | 'color_accent' | 'color_text' | 'font_family' | 'tagline' | 'default_cta' | 'disclaimer'>;
export interface BrandWebsite { id: string; name: string }
export type CreativeBrand = BrandLook & { name: string | null; website_id: string | null };
export type PlanSummary = Database['public']['Views']['creative_plan_summaries']['Row'];
export type LayoutPreset = Pick<Database['public']['Tables']['creative_layout_presets']['Row'], 'slug' | 'name' | 'description' | 'aspect_ratios'>;
export type CreativeCopy = Partial<Record<CreativeCopyField, string>>;

export interface VideoTemplate {
  slug: string;
  name: string;
  description: string;
  category: string;
  required: string[];
  photos_min: number;
  photos_max: number;
  default_style: string;
  default_music: string | null;
  details_from: string | null;
  scene: VideoScene;
  sample: { photos: string[]; copy: VideoCopy; model?: unknown; map?: unknown; focus?: unknown; speech?: unknown };
}
export interface FilmScene extends VideoShotKind { name: string; description: string }
export interface FilmStory { slug: string; name: string; description: string; default_style: string; default_music: string | null; film: VideoFilm; sample: { style?: string; tempo?: string } }
export interface FilmLibrary { stories: FilmStory[]; scenes: FilmScene[]; moves: Array<{ slug: string; name: string }> }
export interface VideoVoiceRow { slug: string; name: string; description: string }
export interface VideoTrack { slug: string; title: string; mood: string }
export interface VideoSuggestion { kind: 'product' | 'project'; id: string; name: string; image_url: string | null; since: string }
export interface VideoTemplateResult { template: string; posts: number; against_usual: number | null; status: 'ok' | 'few_posts' | 'nothing_to_compare' }
export interface VideoOpeningResult { asset_id: string; headline: string; views: number; against_usual: number | null }
export interface SavedVideoTemplate { id: string; name: string; template_slug: string; settings: Record<string, unknown> }
export interface VideoRenderStatus { status: CreativeAssetStatus; error?: string | null; attach_error?: string; checking?: boolean }

export interface ComposeResult {
  image_url?: string;
  preview?: string;
  post_id?: string | null;
  copy: CreativeCopy;
  preset: string;
}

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

const BUCKET = 'generation-images';
const LOGO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
const CLIP_TYPES = ['video/mp4', 'video/quicktime'];
const CLIP_MAX_BYTES = 100 * 1024 * 1024;

const ASSET_COLUMNS = 'id, position, group_key, kind, channel, aspect_ratio, model, model_used, duration_seconds, prompt, layout, reference_image_urls, estimated_credits, status, compliance, social_post_id, output_url, output_text, credits_used, error, product_id, project_id, cover_url, cover_at, critique, openings, quality';

const asReview = (v: unknown): ComplianceReview | null =>
  v && typeof v === 'object' && 'verdict' in v ? v as ComplianceReview : null;

export const logoPublicUrl = (path: string | null | undefined): string | null =>
  path ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null;

async function upload(folder: string, workspaceId: string, file: Blob, ext: string): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');
  const path = `u/${user.id}/${folder}/${workspaceId}/${crypto.randomUUID()}.${ext}`;
  const { data, error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (error || !data) throw error ?? new Error('Upload failed');
  return data.path;
}

export const creativeStudioService = {
  async listPlans(workspaceId: string): Promise<PlanSummary[]> {
    const { data, error } = await supabase.from('creative_plan_summaries')
      .select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data ?? [];
  },

  async getPlan(workspaceId: string, planId: string): Promise<CreativePlanViewModel | null> {
    const [plan, assets, review] = await Promise.all([
      supabase.from('creative_plan_summaries').select('*').eq('workspace_id', workspaceId).eq('id', planId).maybeSingle(),
      supabase.from('creative_assets').select(ASSET_COLUMNS).eq('plan_id', planId).order('position'),
      supabase.from('creative_plans').select('compliance').eq('id', planId).maybeSingle(),
    ]);
    if (plan.error) throw plan.error;
    if (assets.error) throw assets.error;
    if (!plan.data) return null;
    const posts = [...new Set((assets.data ?? []).flatMap((a) => (a.kind === 'caption' && a.social_post_id ? [a.social_post_id] : [])))];
    const tagged = posts.length ? await supabase.from('social_posts').select('id, hashtags').in('id', posts) : null;
    if (tagged?.error) throw tagged.error;
    const tags = new Map<string, string[]>((tagged?.data ?? []).map((t) => [t.id, t.hashtags ?? []]));
    return {
      id: plan.data.id ?? planId,
      title: plan.data.title ?? '',
      status: (plan.data.status ?? 'draft') as CreativePlanStatus,
      brief: (plan.data.brief ?? null) as Record<string, unknown> | null,
      website_id: plan.data.website_id,
      estimated_credits: Number(plan.data.estimated_credits ?? 0),
      credits_used: Number(plan.data.credits_used ?? 0),
      compliance: asReview(review.data?.compliance),
      assets: (assets.data ?? []).map((a): CreativeAssetView => ({
        id: a.id, position: a.position, group: a.group_key, kind: a.kind as CreativeAssetKind, channel: a.channel,
        aspect_ratio: a.aspect_ratio as CreativeAspectRatio | null, model: a.model_used ?? a.model,
        duration_seconds: a.duration_seconds, prompt: a.prompt,
        layout: (a.layout ?? {}) as CreativeAssetView['layout'], reference_image_urls: a.reference_image_urls, estimated_credits: Number(a.estimated_credits),
        status: a.status as CreativeAssetStatus, post_id: a.social_post_id, output_url: a.output_url,
        output_text: a.output_text, hashtags: a.kind === 'caption' && a.social_post_id ? tags.get(a.social_post_id) : undefined, credits_used: a.credits_used == null ? null : Number(a.credits_used), error: a.error,
        compliance: asReview(a.compliance), product_id: a.product_id, project_id: a.project_id, cover_url: a.cover_url, cover_at: a.cover_at == null ? null : Number(a.cover_at),
        critique: asVideoCritique(a.critique), openings: asVideoOpenings(a.openings), quality: asVideoQuality(a.quality),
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

  async listPresets(): Promise<LayoutPreset[]> {
    const { data, error } = await supabase.from('creative_layout_presets')
      .select('slug, name, description, aspect_ratios').eq('is_active', true).order('sort_order');
    if (error) throw error;
    return data ?? [];
  },

  async compose(assetId: string, input: { copy: CreativeCopy; preset: string; preview: boolean }): Promise<ComposeResult> {
    const { data, error } = await supabase.functions.invoke('compose-creative', {
      body: { asset_id: assetId, copy: input.copy, preset: input.preset, preview: input.preview },
    });
    if (error) throw await edgeError(error, 'The creative could not be rendered');
    return data as ComposeResult;
  },

  async listVideoTemplates(): Promise<VideoTemplate[]> {
    const { data, error } = await supabase.from('creative_video_templates')
      .select('slug, name, description, category, required, photos_min, photos_max, default_style, default_music, details_from, scene, sample')
      .eq('is_active', true).order('sort_order');
    if (error) throw error;
    return (data ?? []).map((t) => ({ ...t, scene: t.scene as unknown as VideoScene, sample: t.sample as unknown as VideoTemplate['sample'] }));
  },

  async filmLibrary(): Promise<FilmLibrary> {
    const [stories, scenes, moves] = await Promise.all([
      supabase.from('creative_film_stories').select('slug, name, description, default_style, default_music, sample').eq('is_active', true).order('sort_order'),
      supabase.from('creative_film_shots').select('slug, name, description, scene, required, photos_min, photos_max, can_film, needs_marks').eq('is_active', true).order('sort_order'),
      supabase.from('creative_footage_moves').select('slug, name').eq('is_active', true).order('sort_order'),
    ]);
    const error = stories.error ?? scenes.error ?? moves.error;
    if (error) throw error;
    return {
      stories: (stories.data ?? []).flatMap((s): FilmStory[] => {
        const sample = (s.sample ?? {}) as Record<string, unknown>;
        const film = cleanVideoFilm({ story: s.slug, shots: sample.shots });
        return film ? [{ ...s, film, sample: sample as FilmStory['sample'] }] : [];
      }),
      scenes: (scenes.data ?? []).map((s) => ({ ...s, scene: s.scene as unknown as VideoScene })),
      moves: moves.data ?? [],
    };
  },

  async changeFilm(assetId: string, input: { film: VideoFilm; settings: VideoSettings; voice: string | null; save: boolean }): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', {
      body: { action: input.save ? 'save_film' : 'start', asset_id: assetId, film: input.film, settings: input.settings, voice: { voice: input.voice ?? undefined } },
    });
    if (error) throw await edgeError(error, input.save ? 'The script could not be saved' : 'The film could not be started');
  },

  async makeAgain(assetId: string): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', { body: { action: 'start', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The video could not be started');
  },

  /** Address to show for each photo; a listing photo is private and is signed as the signed-in user. */
  async signVideoPhotos(photos: string[]): Promise<Record<string, string>> {
    return Object.fromEntries([...photos.filter((p) => !privatePhoto(p)).map((p) => [p, p]), ...await signPrivatePhotos(supabase, photos.filter(privatePhoto))]);
  },

  async listVideoMusic(): Promise<VideoTrack[]> {
    const { data, error } = await supabase.from('creative_video_music').select('slug, title, mood').eq('is_active', true).order('sort_order');
    if (error) throw error;
    return data ?? [];
  },

  async listVideoVoices(): Promise<VideoVoiceRow[]> {
    const { data, error } = await supabase.from('creative_video_voices').select('slug, name, description').eq('is_active', true).order('sort_order');
    if (error) throw error;
    return data ?? [];
  },

  async listSavedVideoTemplates(workspaceId: string): Promise<SavedVideoTemplate[]> {
    const { data, error } = await supabase.from('workspace_video_templates')
      .select('id, name, template_slug, settings').eq('workspace_id', workspaceId).order('name');
    if (error) throw error;
    return (data ?? []).map((t) => ({ ...t, settings: (t.settings ?? {}) as Record<string, unknown> }));
  },

  async saveVideoTemplate(workspaceId: string, id: string | null, slug: string, draft: VideoDraft): Promise<void> {
    const settings = { style: draft.settings.style, tempo: draft.settings.tempo, sound: draft.settings.sound, music: draft.settings.music, ...(draft.copy.cta ? { cta: draft.copy.cta } : {}) };
    const { data, error } = id
      ? await supabase.from('workspace_video_templates').update({ name: draft.name, settings }).eq('id', id).eq('workspace_id', workspaceId).select('id')
      : await supabase.from('workspace_video_templates').insert({ workspace_id: workspaceId, template_slug: slug, name: draft.name, settings }).select('id');
    if (error) throw new Error(error.code === '23505' ? 'You already have a template with that name.' : error.message);
    if (!data?.length) throw new Error('That template no longer exists.');
  },

  async deleteVideoTemplate(workspaceId: string, id: string): Promise<void> {
    const { error } = await supabase.from('workspace_video_templates').delete().eq('id', id).eq('workspace_id', workspaceId);
    if (error) throw error;
  },

  async listWebsites(workspaceId: string): Promise<BrandWebsite[]> {
    const { data, error } = await supabase.from('user_websites').select('id, url, display_name').eq('workspace_id', workspaceId).eq('is_active', true)
      .order('is_default', { ascending: false }).order('created_at');
    if (error) throw error;
    return (data ?? []).map((w) => ({ id: w.id, name: w.display_name?.trim() || w.url }));
  },

  async getCreativeBrand(workspaceId: string, websiteId: string | null): Promise<CreativeBrand> {
    const { data, error } = await supabase.rpc('get_creative_brand', { p_workspace_id: workspaceId, ...(websiteId ? { p_website_id: websiteId } : {}) });
    if (error) throw error;
    return data as unknown as CreativeBrand;
  },

  /** Without a website: the default one, as a new plan takes it. */
  async getVideoBrand(workspaceId: string, websiteId?: string | null): Promise<VideoBrand> {
    const site = websiteId === undefined ? (await this.listWebsites(workspaceId))[0]?.id ?? null : websiteId;
    const kit = await this.getCreativeBrand(workspaceId, site);
    return {
      website_id: kit.website_id, font: kit.font_family, color_primary: kit.color_primary, color_accent: kit.color_accent,
      logo: { light: logoPublicUrl(kit.logo_storage_path), dark: logoPublicUrl(kit.logo_dark_storage_path), name: kit.name },
    };
  },

  async setPlanWebsite(planId: string, websiteId: string): Promise<void> {
    const { data, error } = await supabase.from('creative_plans').update({ website_id: websiteId }).eq('id', planId).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('You cannot change this plan.');
  },

  async renderVideo(assetId: string, input: { copy: VideoCopy; settings: VideoSettings; photos?: string[]; focus?: VideoFocus; footage?: VideoFootage; voice?: VideoVoice | null; captions?: string[] }): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', {
      body: { action: 'start', asset_id: assetId, copy: input.copy, settings: input.settings, photos: input.photos, focus: input.focus, footage: input.footage, captions: input.captions,
        ...(input.voice === undefined ? {} : { voice: { voice_text: input.voice?.text ?? '', voice: input.voice?.voice } }) },
    });
    if (error) throw await edgeError(error, 'The video could not be started');
  },

  async setVideoCover(assetId: string, at: number): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', { body: { action: 'cover', asset_id: assetId, cover_at: at } });
    if (error) throw await edgeError(error, 'The cover could not be saved');
  },

  async makeVideoShapes(assetId: string, ratios: CreativeAspectRatio[]): Promise<{ started: string[]; problems: string[] }> {
    const { data, error } = await supabase.functions.invoke('render-template-video', { body: { action: 'shapes', asset_id: assetId, ratios } });
    if (error) throw await edgeError(error, 'The videos could not be started');
    return data as { started: string[]; problems: string[] };
  },

  async useVideoOnPost(assetId: string): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', { body: { action: 'use_on_post', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The draft post could not be changed');
  },

  async critiqueVideo(assetId: string): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', { body: { action: 'critique', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The video could not be reviewed');
  },

  async applyCritique(assetId: string): Promise<void> {
    const { error } = await supabase.functions.invoke('render-template-video', { body: { action: 'apply_critique', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The video could not be started');
  },

  async writeOpenings(assetId: string): Promise<VideoOpenings> {
    const { data, error } = await supabase.functions.invoke('render-template-video', { body: { action: 'openings', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The first lines could not be written');
    return (data as { openings: VideoOpenings }).openings;
  },

  async useOpenings(assetId: string, lines: string[]): Promise<{ started: number; planned: boolean }> {
    const { data, error } = await supabase.functions.invoke('render-template-video', { body: { action: 'use_openings', asset_id: assetId, lines } });
    if (error) throw await edgeError(error, 'The video could not be started');
    return data as { started: number; planned: boolean };
  },

  async openingResults(workspaceId: string): Promise<VideoOpeningResult[]> {
    const { data, error } = await supabase.rpc('video_opening_results', { p_workspace_id: workspaceId });
    if (error) throw error;
    return data ?? [];
  },

  async projectPhotos(projectId: string): Promise<string[]> {
    const [project, logs, rooms] = await Promise.all([
      supabase.from('projects').select('cover_image_url').eq('id', projectId).maybeSingle(),
      supabase.from('project_site_logs').select('id, photo_paths').eq('project_id', projectId).order('log_date', { ascending: false }).limit(20),
      supabase.from('project_rooms').select('id, plan_storage_path').eq('project_id', projectId).not('plan_storage_path', 'is', null),
    ]);
    const error = project.error ?? logs.error ?? rooms.error;
    if (error) throw error;
    return [
      ...(project.data?.cover_image_url ? [project.data.cover_image_url] : []),
      ...(logs.data ?? []).flatMap((l) => (l.photo_paths ?? []).flatMap((p, i) => (isPicturePath(p) ? [privatePhotoRef('site', l.id, i)] : []))),
      ...(rooms.data ?? []).filter((r) => isPicturePath(r.plan_storage_path)).map((r) => privatePhotoRef('plan', r.id)),
    ];
  },

  async videoPhotoChoices(productId: string | null, projectId: string | null, current: string[]): Promise<string[]> {
    const own = current.map(privatePhoto).find((p) => p?.kind === 'property')?.id;
    const [images, property, project] = await Promise.all([
      productId ? supabase.rpc('product_image_order', { p_product_id: productId }) : null,
      own ? supabase.from('property_photos').select('property_id').eq('id', own).maybeSingle() : null,
      projectId ? this.projectPhotos(projectId) : [],
    ]);
    if (images?.error) throw images.error;
    const listing = property?.data?.property_id
      ? await supabase.from('property_photos').select('id').eq('property_id', property.data.property_id).order('is_cover', { ascending: false }).order('sort_order') : null;
    if (listing?.error) throw listing.error;
    return [...(images?.data ?? []).map((i) => i.image_url), ...(listing?.data ?? []).map((p) => privatePhotoRef('property', p.id)), ...project].filter(Boolean).slice(0, 40);
  },

  async videoSuggestions(workspaceId: string): Promise<VideoSuggestion[]> {
    const { data, error } = await supabase.rpc('video_suggestions', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as VideoSuggestion[];
  },

  async videoTemplateResults(workspaceId: string): Promise<Record<string, VideoTemplateResult>> {
    const { data, error } = await supabase.rpc('video_template_results', { p_workspace_id: workspaceId });
    if (error) throw error;
    return Object.fromEntries((data ?? []).map((r) => [r.template, r as VideoTemplateResult]));
  },

  async uploadVideoPhoto(workspaceId: string, file: File): Promise<string> {
    if (!['image/jpeg', 'image/png', 'image/webp', ...CLIP_TYPES].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo, or an MP4 or MOV clip.');
    if (file.size > (CLIP_TYPES.includes(file.type) ? CLIP_MAX_BYTES : PHOTO_MAX_BYTES)) throw new Error('That file is too large: up to 20 MB for a photo, 100 MB for a clip.');
    return logoPublicUrl(await upload('creative-studio', workspaceId, file, file.type === 'video/quicktime' ? 'mov' : file.type.split('/')[1]))!;
  },

  async videoStatus(assetId: string): Promise<VideoRenderStatus> {
    const { data, error } = await supabase.functions.invoke('render-template-video', { body: { action: 'status', asset_id: assetId } });
    if (error) throw await edgeError(error, 'The video could not be checked');
    return data as VideoRenderStatus;
  },

  async uploadLogo(workspaceId: string, file: File): Promise<string> {
    if (!['image/png', 'image/svg+xml', 'image/webp', 'image/jpeg'].includes(file.type)) {
      throw new Error('Choose a PNG, SVG, WebP or JPG logo. A transparent PNG or SVG works best.');
    }
    if (file.size > LOGO_MAX_BYTES) throw new Error('That logo is over 5 MB. Pick a smaller file.');
    // The bucket holds no SVG: a drawing can carry scripts, a picture cannot.
    const logo = file.type === 'image/svg+xml' ? await svgToPng(file) : file;
    return upload('brand-kit', workspaceId, logo, logo.type.split('/')[1]);
  },
};
