import { supabase } from '@/integrations/supabase/client';
import type { SceneMaterial } from '@/lib/scene/sceneMaterials';

let library: Promise<SceneMaterial[]> | null = null;

/** The platform's material library, read once per visit; a failed read is tried again by the next room. */
export function sceneMaterials(): Promise<SceneMaterial[]> {
  library ??= read();
  library.catch(() => { library = null; });
  return library;
}

async function read(): Promise<SceneMaterial[]> {
  const { data, error } = await supabase.from('scene_materials')
    .select('key, label, kind, roles, words, storage_bucket, albedo_path, normal_path, roughness_path, tile_mm, mean_linear, tint_only, normal_scale, roughness_factor, priority')
    .eq('is_active', true);
  if (error) throw new Error(`Materials could not be loaded: ${error.message}`);
  return (data ?? []).map((m) => {
    const url = (path: string) => supabase.storage.from(m.storage_bucket).getPublicUrl(path).data.publicUrl;
    const [r, g, b] = m.mean_linear.map(Number);
    return {
      key: m.key, label: m.label, kind: m.kind as SceneMaterial['kind'], roles: m.roles, words: m.words,
      albedoUrl: url(m.albedo_path), normalUrl: url(m.normal_path), roughnessUrl: url(m.roughness_path),
      tileM: m.tile_mm / 1000, mean: [r, g, b], tintOnly: m.tint_only,
      normalScale: Number(m.normal_scale), roughnessFactor: Number(m.roughness_factor), priority: m.priority,
    };
  });
}

export interface SceneModel { key: string; label: string; kind: string; words: string[]; url: string; previewUrl: string | null; size: { w: number; d: number; h: number }; priority: number }

let models: Promise<SceneModel[]> | null = null;

/** The platform's library of real meshes (plants first), read once per visit. */
export function sceneModels(): Promise<SceneModel[]> {
  models ??= readModels();
  models.catch(() => { models = null; });
  return models;
}

async function readModels(): Promise<SceneModel[]> {
  const { data, error } = await supabase.from('scene_models')
    .select('key, label, kind, words, storage_bucket, model_path, preview_path, width_mm, depth_mm, height_mm, priority')
    .eq('is_active', true);
  if (error) throw new Error(`The plant library could not be loaded: ${error.message}`);
  return (data ?? []).map((m) => {
    const url = (path: string) => supabase.storage.from(m.storage_bucket).getPublicUrl(path).data.publicUrl;
    return {
      key: m.key, label: m.label, kind: m.kind, words: m.words, url: url(m.model_path), previewUrl: m.preview_path ? url(m.preview_path) : null,
      size: { w: m.width_mm, d: m.depth_mm, h: m.height_mm }, priority: m.priority,
    };
  });
}

/** The library mesh for an object: a word of its label names one, else the kind's first choice. */
export function pickModel(library: SceneModel[], kind: string, label: string): SceneModel | null {
  const own = library.filter((m) => m.kind === kind);
  if (!own.length) return null;
  const text = label.toLowerCase();
  return own.find((m) => m.words.some((w) => text.includes(w.toLowerCase())) || text.includes(m.label.toLowerCase()))
    ?? [...own].sort((a, b) => a.priority - b.priority)[0];
}
