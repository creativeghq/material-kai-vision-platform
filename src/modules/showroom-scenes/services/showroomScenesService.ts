import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { loadImage } from '@/lib/scene/sceneCompositing';
import { keepOnlyMarkedArea, REGION_EDIT_CREDITS } from '@/components/features/ai/regionEdit';
import { edgeError } from '@/utils/edgeError';
import { PRODUCT_IMAGE_SELECT, getProductImageUrl } from '@/utils/productMetadata';
import { getErrorMessage } from '@/utils/errorText';

export type SceneRow = Database['public']['Tables']['showroom_scenes']['Row'];
export type ZoneRow = Database['public']['Tables']['showroom_scene_zones']['Row'];
export type VariantRow = Database['public']['Tables']['showroom_scene_variants']['Row'];

export interface SceneSummary extends SceneRow { zones: number; variants_ok: number; variants_total: number }
export interface ProductChip { id: string; name: string; imageUrl: string | null }
export interface SceneDetail { scene: SceneRow; zones: ZoneRow[]; variants: VariantRow[]; products: Record<string, ProductChip> }

export { REGION_EDIT_CREDITS };

export const publicUrl = (bucket: string, path: string): string => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

async function currentUserId(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');
  return session.user.id;
}

async function upload(path: string, blob: Blob, contentType: string): Promise<void> {
  const { error } = await supabase.storage.from('generation-images').upload(path, blob, { contentType, upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
}

export async function listScenes(workspaceId: string): Promise<SceneSummary[]> {
  const { data: scenes, error } = await supabase.from('showroom_scenes').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: false });
  if (error) throw error;
  const ids = (scenes ?? []).map((s) => s.id);
  if (ids.length === 0) return [];
  const [zones, variants] = await Promise.all([
    supabase.from('showroom_scene_zones').select('scene_id').in('scene_id', ids),
    supabase.from('showroom_scene_variants').select('scene_id, cache_status').in('scene_id', ids),
  ]);
  if (zones.error) throw zones.error;
  if (variants.error) throw variants.error;
  return (scenes ?? []).map((s) => {
    const v = (variants.data ?? []).filter((x) => x.scene_id === s.id);
    return {
      ...s,
      zones: (zones.data ?? []).filter((z) => z.scene_id === s.id).length,
      variants_ok: v.filter((x) => x.cache_status === 'ok').length,
      variants_total: v.length,
    };
  });
}

export async function createScene(input: { workspaceId: string; name: string; category: string | null; file: File }): Promise<SceneRow> {
  const uid = await currentUserId();
  const path = `u/${uid}/showroom/${crypto.randomUUID()}.jpg`;
  await upload(path, input.file, input.file.type || 'image/jpeg');
  const { data, error } = await supabase.from('showroom_scenes')
    .insert({ workspace_id: input.workspaceId, name: input.name.trim(), category: input.category?.trim() || null, storage_object_path: path })
    .select('*').single();
  if (error) throw error;
  return data;
}

export async function getScene(sceneId: string): Promise<SceneDetail | null> {
  const { data: scene, error } = await supabase.from('showroom_scenes').select('*').eq('id', sceneId).maybeSingle();
  if (error) throw error;
  if (!scene) return null;
  const [zones, variants] = await Promise.all([
    supabase.from('showroom_scene_zones').select('*').eq('scene_id', sceneId).order('sort_order').order('created_at'),
    supabase.from('showroom_scene_variants').select('*').eq('scene_id', sceneId).order('created_at'),
  ]);
  if (zones.error) throw zones.error;
  if (variants.error) throw variants.error;
  const productIds = [...new Set((variants.data ?? []).map((v) => v.product_id))];
  const products: Record<string, ProductChip> = {};
  if (productIds.length) {
    const { data, error: pErr } = await supabase.from('products').select(`id, name, metadata, ${PRODUCT_IMAGE_SELECT}`).in('id', productIds);
    if (pErr) throw pErr;
    for (const p of (data ?? []) as unknown as Array<{ id: string; name: string | null }>) {
      products[p.id] = { id: p.id, name: p.name ?? 'Untitled product', imageUrl: getProductImageUrl(p as never) };
    }
  }
  return { scene, zones: zones.data ?? [], variants: variants.data ?? [], products };
}

export async function searchProducts(workspaceId: string, term: string): Promise<ProductChip[]> {
  const q = term.trim();
  if (!q) return [];
  const escaped = q.replace(/[%_]/g, (m) => `\\${m}`);
  const { data, error } = await supabase.from('products').select(`id, name, metadata, ${PRODUCT_IMAGE_SELECT}`).eq('workspace_id', workspaceId).ilike('name', `%${escaped}%`).limit(30);
  if (error) throw error;
  return ((data ?? []) as unknown as Array<{ id: string; name: string | null }>)
    .map((p) => ({ id: p.id, name: p.name ?? 'Untitled product', imageUrl: getProductImageUrl(p as never) }));
}

async function maskCentroid(maskDataUrl: string): Promise<{ x: number; y: number }> {
  const img = await loadImage(maskDataUrl);
  const w = 96;
  const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return { x: 50, y: 50 };
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (px[i] > 200 && px[i + 3] > 200) { sx += x; sy += y; n++; }
  }
  return n ? { x: Math.round((sx / n / w) * 1000) / 10, y: Math.round((sy / n / h) * 1000) / 10 } : { x: 50, y: 50 };
}

export async function addZone(scene: SceneRow, label: string, maskDataUrl: string): Promise<ZoneRow> {
  const uid = await currentUserId();
  const blob = await (await fetch(maskDataUrl)).blob();
  const path = `u/${uid}/showroom/masks/${crypto.randomUUID()}.png`;
  await upload(path, blob, 'image/png');
  const { x, y } = await maskCentroid(maskDataUrl);
  const { count } = await supabase.from('showroom_scene_zones').select('id', { count: 'exact', head: true }).eq('scene_id', scene.id);
  const { data, error } = await supabase.from('showroom_scene_zones')
    .insert({ scene_id: scene.id, sort_order: count ?? 0, workspace_id: scene.workspace_id, label: label.trim(), mask_object_path: path, hotspot_x: x, hotspot_y: y })
    .select('*').single();
  if (error) throw error;
  return data;
}

export async function deleteZone(zoneId: string): Promise<void> {
  const { error } = await supabase.from('showroom_scene_zones').delete().eq('id', zoneId);
  if (error) throw error;
}

export async function addVariants(scene: SceneRow, zoneId: string, productIds: string[]): Promise<void> {
  if (productIds.length === 0) return;
  const { error } = await supabase.from('showroom_scene_variants').upsert(
    productIds.map((product_id) => ({ scene_id: scene.id, zone_id: zoneId, workspace_id: scene.workspace_id, product_id })),
    { onConflict: 'zone_id,product_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

export async function removeVariant(variantId: string): Promise<void> {
  const { error } = await supabase.from('showroom_scene_variants').delete().eq('id', variantId);
  if (error) throw error;
}

export async function setSceneStatus(sceneId: string, status: 'draft' | 'published'): Promise<void> {
  const { error } = await supabase.from('showroom_scenes').update({ status, updated_at: new Date().toISOString() }).eq('id', sceneId);
  if (error) throw error;
}

export async function deleteScene(sceneId: string): Promise<void> {
  const { error } = await supabase.from('showroom_scenes').delete().eq('id', sceneId);
  if (error) throw error;
}

const BUCKET = 'generation-images';
const objectPathOf = (url: string): string => {
  const marker = `/${BUCKET}/`;
  const at = url.indexOf(marker);
  if (at < 0) throw new Error('Unexpected storage URL for the rendered variant');
  return decodeURIComponent(url.slice(at + marker.length).split('?')[0]);
};

async function maskAsDataUrl(zone: ZoneRow): Promise<string> {
  const img = await loadImage(publicUrl(zone.mask_bucket, zone.mask_object_path));
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d')?.drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

const CLAIM_EXPIRES_MS = 10 * 60 * 1000;
export const needsRender = (v: Pick<VariantRow, 'cache_status' | 'claimed_at'>, now = Date.now()): boolean =>
  v.cache_status === 'pending' || v.cache_status === 'failed'
  || (v.cache_status === 'claimed' && !!v.claimed_at && now - Date.parse(v.claimed_at) > CLAIM_EXPIRES_MS);

async function claim(variantId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('claim_showroom_variant', { p_variant_id: variantId });
  if (error) throw error;
  return data;
}

export async function renderVariant(scene: SceneRow, zone: ZoneRow, variant: VariantRow, product: ProductChip): Promise<'ok' | 'skipped'> {
  const claimedAt = await claim(variant.id) ?? (variant.cache_status === 'claimed' ? await claim(variant.id) : null);
  if (!claimedAt) return 'skipped';
  try {
    const uid = await currentUserId();
    const sourceUrl = publicUrl(scene.storage_bucket, scene.storage_object_path);
    const maskDataUrl = await maskAsDataUrl(zone);
    const { data: res, error } = await supabase.functions.invoke('generate-region-edit', {
      body: {
        image_url: sourceUrl,
        mask_data_url: maskDataUrl,
        scene_variant: { zone_label: zone.label, product_name: product.name, variant_id: variant.id },
        reference_image_url: product.imageUrl ?? undefined,
        workspace_id: scene.workspace_id,
      },
    });
    if (error) throw await edgeError(error, 'The edit failed');
    if (!res?.success || !res.image_url) throw new Error(res?.error || 'The edit failed');
    const finalUrl = await keepOnlyMarkedArea({ imageUrl: sourceUrl, maskDataUrl, prompt: '' }, res.image_url, uid);
    const { error: finishErr } = await supabase.rpc('finish_showroom_variant', {
      p_variant_id: variant.id, p_claimed_at: claimedAt, p_bucket: BUCKET, p_path: objectPathOf(finalUrl), p_credits: res.credits_used ?? REGION_EDIT_CREDITS,
    });
    if (finishErr) throw finishErr;
    return 'ok';
  } catch (err) {
    await supabase.rpc('fail_showroom_variant', { p_variant_id: variant.id, p_claimed_at: claimedAt, p_error: getErrorMessage(err) });
    throw err;
  }
}
