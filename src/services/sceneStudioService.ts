import type { RoomStyle } from '@/config/roomStyles';
import type { ClientLook, RenderSource } from '@/config/sceneClientLook';
import { supabase } from '@/integrations/supabase/client';
import { KITCHEN_KINDS, runModulesOf, zoneOfKind, type KitchenLayout } from '@/lib/scene/kitchenComposition';
import type { SceneQuoteResult } from '@/lib/scene/sceneQuoteResult';
import { edgeError, parseEdgeError } from '@/utils/edgeError';
import type { SceneChoice } from '@/lib/scene/clientChoices';
import type { PlanOpening, PlanRoom, PlanWall, SizeMm } from '@/lib/scene/sceneGeometry';
import type { LibraryLook, LibraryModelInfo, SurfaceTarget } from '@/lib/scene/sceneSurfaces';
import type { AtlasLayout } from '@/lib/scene/lightmapAtlas';
import { changesOf } from '@/lib/scene/sceneUndo';
import { BOUNDARY_DEFAULTS, OUTDOOR_KIND_LABELS, WALL_KIND_LABELS, type OutdoorKind, type RoofShape, type SceneObjectSlot, type StairShape, type WallKind } from '@/lib/scene/sceneReadSchema';
import { resolveLevels, type PlanLevel } from '@/lib/scene/levels';
import type { BoardDecorRef } from '@/lib/scene/boardDecor';
import { hingeBandsOfSchema, type HingeBandsByZone } from '@/lib/scene/cabinetPanels';
import { kitchenCompositionFromRoom, type RoomComposition } from '@/lib/scene/kitchenComposition';
import { projectPlansService, type PlanWithItems } from '@/services/projectPlansService';
import type { Composition, PlanComposition } from '@/utils/blueprintComposition';
import type { FidelityVerdict } from '@/lib/scene/renderFidelity';

export const SCENE_BUCKET = 'generation-images';
const MAX_SOURCE_LONG_SIDE = 2048;

export type SceneSourceKind = 'blank' | 'plan_image' | 'photo' | 'render' | 'drawing';

export type SceneReadStatus = 'none' | 'extracting' | 'ready' | 'failed';

export interface SceneCamera { x_mm: number; y_mm: number; height_mm: number; look_x_mm: number; look_y_mm: number; fov_deg: number }

export interface SceneRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  project_plan_id: string | null;
  name: string;
  default_wall_height_mm: number;
  source_kind: SceneSourceKind;
  source_storage_path: string | null;
  extract_status: SceneReadStatus;
  extract_error: string | null;
  extract_notes: { scale_basis?: string; assumptions?: string[]; read_at?: string; drawings_due?: boolean } | null;
  view_camera: SceneCamera | null;
  /** CABINET_HARDWARE key; null draws bar handles. */
  cabinet_hardware: string | null;
  client_look: ClientLook;
  room_style: RoomStyle | null;
  site_outline: Array<[number, number]> | null;
  created_at: string;
  updated_at: string;
}

export interface SceneObject {
  id: string;
  floor_plan_id: string;
  room_id: string | null;
  kind: string;
  label: string;
  product_id: string | null;
  x_mm: number;
  y_mm: number;
  rotation_deg: number;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  elevation_mm: number;
  size_source: 'estimated' | 'manual';
  colour_hex: string | null;
  source: 'detected' | 'placed' | 'from_plan';
  removed_at: string | null;
  model_status?: 'processing' | 'ready' | 'failed' | null;
  model_storage_path?: string | null;
  model_error?: string | null;
  model_finish?: string | null;
  model_updated_at?: string | null;
  /** What MIVAA measured on the model; `colour.warning` says it may not match its photo. */
  model_quality?: { colour?: { warning?: string | null; delta_e_after?: number }; made_from?: 'description'; description?: string } | null;
  library_asset_id?: string | null;
  library_model?: LibraryModelInfo | null;
  kitchen_layout?: KitchenLayout | null;
  callout?: boolean;
  callout_note?: string | null;
  level_index?: number;
  stair_shape?: StairShape | null;
  stair_to_level?: number | null;
  stair_going_mm?: number | null;
}

export interface ScenePose { position: [number, number, number]; target: [number, number, number]; fov: number }

export interface SceneView {
  id: string;
  floor_plan_id: string;
  name: string;
  caption: string | null;
  sort_order: number;
  camera: ScenePose;
  panorama_path?: string | null;
  panorama_sig?: string | null;
  panorama_rendered_at?: string | null;
}

export interface SceneSurface {
  id: string;
  room_id: string;
  surface: 'floor' | 'ceiling' | 'walls' | 'wall' | 'splash' | 'zone';
  wall_id: string | null;
  band_from_mm: number | null;
  band_to_mm: number | null;
  zone_key?: string | null;
  zone_u0_mm?: number | null;
  zone_u1_mm?: number | null;
  zone_v0_mm?: number | null;
  zone_v1_mm?: number | null;
  product_id: string | null;
  colour_hex: string | null;
  library_asset_id?: string | null;
  library?: LibraryLook | null;
}

export interface SceneObjectFinish {
  id: string; object_id: string; slot: SceneObjectSlot; product_id: string | null; colour_hex: string | null;
  decor_brand?: string | null; decor_code?: string | null; decor_name?: string | null; decor_sheet_mm?: number[] | null;
  library_asset_id?: string | null; library?: LibraryLook | null;
}

export interface BoardDecor {
  brand: string; decor_code: string; decor_name: string | null; collection: string | null;
  supplier: string | null; thicknesses: string[] | null; price_row_id: number; sheet_mm: number[] | null;
}

export interface SceneProduct {
  id: string;
  name: string;
  imageUrl: string | null;
  albedoUrl?: string | null;
  normalUrl?: string | null;
  roughnessUrl?: string | null;
  colourTextures?: Record<string, { url: string; coversM: number }>;
  attributes: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  /** From `product_scene_fit` in SQL: a measured model's size, else the stated size; null when nothing states it. */
  statedSizeMm?: SizeMm | null;
  /** The product's own ready 3D model, drawn for an object that has no model of its own. */
  modelUrl?: string | null;
}

export interface SceneRender {
  id: string;
  floor_plan_id: string;
  parent_render_id: string | null;
  kind: 'full' | 'object_edit' | 'area_edit' | 'elevation';
  edited_object_id: string | null;
  camera: Record<string, unknown>;
  capture_path: string | null;
  id_pass_path: string | null;
  id_map: Record<string, string>;
  style_reference_url: string | null;
  style_label: string | null;
  colour_plan?: Array<{ role: string; hex: string }> | null;
  instruction: string | null;
  image_url: string;
  layout_snapshot: Record<string, LayoutEntry>;
  /** Photo Mode pictures are of the live room itself; `room_sig` says which state of it. */
  source?: RenderSource;
  room_sig?: string | null;
  fidelity?: FidelityVerdict | null;
  created_at: string;
}

export interface LayoutEntry { colour_hex: string | null; product_id: string | null; x_mm: number; y_mm: number; rotation_deg: number; removed: boolean; finishes?: string }

export interface ReadyMadeLine { supplier: string; product_line: string; series: string[] }
export interface LinePricing {
  total: number; matched: number; unmatched: number;
  units: Array<{ label: string; zone: string; type: string; width_mm: number; code: string | null; price: number | null }>;
}

/** Every unit of every kitchen run, as the line pricing reads them. */
export function kitchenUnitsForPricing(objects: SceneObject[]) {
  return objects.filter((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind)).flatMap((o) =>
    runModulesOf(o).map((m) => ({ zone: zoneOfKind(o.kind), type: m.type, width_mm: m.width_mm, label: o.label, ...(m.type === 'drawers' ? { drawers: 3 } : {}) })));
}

export interface SceneLightmap { url: string; intensity: number; atlasSig: string; homeSig: string; roomGain: Record<string, number>; layout: AtlasLayout | null; sunScale: number | null }

export interface SceneData {
  scene: SceneRow;
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  surfaces: SceneSurface[];
  finishes: SceneObjectFinish[];
  objects: SceneObject[];
  products: Record<string, SceneProduct>;
  renders: SceneRender[];
  views: SceneView[];
  levels: PlanLevel[];
  roofs: SceneRoof[];
  facades: SceneFacade[];
  choices: SceneChoice[];
}

export interface SceneRoof {
  id: string; level_index: number; shape: RoofShape; pitch_deg: number; overhang_mm: number; ridge_axis: 'x' | 'y' | null;
  parapet_mm: number; outline: Array<[number, number]> | null; product_id: string | null; colour_hex: string | null;
}
export interface SimilarPhoto { thumb: string; full: string; title: string | null; path?: string }
/** The photo a room piece takes its shape from: a web address, or a capture of the same room. */
export type ModelReference = { url: string; fallback_url?: string } | { path: string };

export interface SceneFacade { id: string; wall_id: string | null; product_id: string | null; colour_hex: string | null }
export type RoofPatch = Partial<Omit<SceneRoof, 'id' | 'level_index'>>;

const SCENE_COLUMNS = 'id, workspace_id, project_id, project_plan_id, name, default_wall_height_mm, source_kind, source_storage_path, extract_status, extract_error, extract_notes, view_camera, cabinet_hardware, client_look, room_style, site_outline, created_at, updated_at';
const OBJECT_COLUMNS = 'id, floor_plan_id, room_id, kind, label, product_id, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, size_source, colour_hex, source, removed_at, model_status, model_storage_path, model_error, model_finish, model_updated_at, model_quality, library_asset_id, kitchen_layout, callout, callout_note, level_index, stair_shape, stair_to_level, stair_going_mm, library_model:scene_library_assets(label, main_hex, license, authors, source_url)';
const LEVEL_COLUMNS = 'id, level_index, name, elevation_mm, height_mm';
const toLevel = (r: Record<string, unknown>): PlanLevel => ({
  id: r.id as string, level_index: num(r.level_index), name: (r.name as string) || 'Level', elevation_mm: num(r.elevation_mm), height_mm: num(r.height_mm, 2700),
});
const ROOF_COLUMNS = 'id, level_index, shape, pitch_deg, overhang_mm, ridge_axis, parapet_mm, outline, product_id, colour_hex';
const toRoof = (r: Record<string, unknown>): SceneRoof => ({
  id: r.id as string, level_index: num(r.level_index), shape: r.shape as RoofShape, pitch_deg: num(r.pitch_deg, 30), overhang_mm: num(r.overhang_mm, 400),
  ridge_axis: (r.ridge_axis as 'x' | 'y' | null) ?? null, parapet_mm: num(r.parapet_mm), product_id: (r.product_id as string | null) ?? null,
  colour_hex: (r.colour_hex as string | null) ?? null,
  outline: Array.isArray(r.outline) ? (r.outline as number[][]).map((p) => [num(p[0]), num(p[1])] as [number, number]) : null,
});
const VIEW_COLUMNS = 'id, floor_plan_id, name, caption, sort_order, camera, panorama_path, panorama_sig, panorama_rendered_at';
const LIBRARY_EMBED = 'library_asset_id, library_asset:scene_library_assets(id, label, source, source_url, license, authors, storage_bucket, albedo_path, normal_path, roughness_path, tile_mm)';
const SURFACE_COLUMNS = `id, room_id, surface, wall_id, band_from_mm, band_to_mm, zone_key, zone_u0_mm, zone_u1_mm, zone_v0_mm, zone_v1_mm, product_id, colour_hex, ${LIBRARY_EMBED}`;
const FINISH_COLUMNS = `id, object_id, slot, product_id, colour_hex, decor_brand, decor_code, decor_name, decor_sheet_mm, ${LIBRARY_EMBED}`;

type LibraryRow = { id: string; label: string; source: string; source_url: string; license: string; authors: string[] | null; storage_bucket: string; albedo_path: string | null; normal_path: string | null; roughness_path: string | null; tile_mm: number | null };

/** A row's embedded library asset as the scene draws it; the embed itself is dropped from the row. */
export function withLibrary<T extends object>(row: T): Omit<T, 'library_asset'> & { library: LibraryLook | null } {
  const { library_asset: raw, ...rest } = row as T & { library_asset?: LibraryRow | null };
  const url = (p: string | null) => (p && raw ? supabase.storage.from(raw.storage_bucket).getPublicUrl(p).data.publicUrl as string : null);
  const library = raw?.albedo_path ? {
    id: raw.id, label: raw.label, source: raw.source, sourceUrl: raw.source_url, license: raw.license, authors: raw.authors ?? [],
    albedoUrl: url(raw.albedo_path)!, normalUrl: url(raw.normal_path), roughnessUrl: url(raw.roughness_path), tileM: raw.tile_mm ? raw.tile_mm / 1000 : null,
  } : null;
  return { ...rest, library };
}
const CHOICE_COLUMNS = 'id, object_id, slot, room_id, surface, layout, label, product_id, colour_hex, decor_brand, decor_code, decor_name, decor_sheet_mm, price_delta, currency';
const toChoice = (r: Record<string, unknown>): SceneChoice => ({ ...(r as unknown as SceneChoice), price_delta: r.price_delta == null ? null : num(r.price_delta) });
const RENDER_COLUMNS = 'id, floor_plan_id, parent_render_id, kind, edited_object_id, camera, capture_path, id_pass_path, id_map, style_reference_url, style_label, colour_plan, instruction, image_url, layout_snapshot, source, room_sig, fidelity, created_at';

const num = (v: unknown, fallback = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };

const toObject = (r: Record<string, unknown>): SceneObject => ({
  ...(r as unknown as SceneObject),
  x_mm: num(r.x_mm), y_mm: num(r.y_mm), rotation_deg: num(r.rotation_deg),
  width_mm: num(r.width_mm, 600), depth_mm: num(r.depth_mm, 600), height_mm: num(r.height_mm, 800), elevation_mm: num(r.elevation_mm),
  level_index: num(r.level_index),
  stair_going_mm: r.stair_going_mm == null ? null : num(r.stair_going_mm),
});

export const sceneFolder = (s: Pick<SceneRow, 'workspace_id' | 'id'>) => `scene-studio/${s.workspace_id}/${s.id}`;
export const publicUrl = (path: string) => supabase.storage.from(SCENE_BUCKET).getPublicUrl(path).data.publicUrl as string;

// A tiled surface needs a face-on swatch; a room photo tiled across a floor reads as brochure strips.
const SHOT_RANK: Record<string, number> = { swatch: 0, scene: 2 };

function firstImage(row: Record<string, unknown>): string | null {
  const ipa = row.image_product_associations;
  if (Array.isArray(ipa)) {
    const shot = (r: unknown) => SHOT_RANK[(r as { document_images?: { shot_type?: string } })?.document_images?.shot_type ?? ''] ?? 1;
    const sorted = [...ipa].sort((a, b) => shot(a) - shot(b) || num((b as Record<string, unknown>)?.overall_score) - num((a as Record<string, unknown>)?.overall_score));
    for (const rel of sorted) {
      const img = (rel as { document_images?: { image_url?: string } })?.document_images?.image_url;
      if (img) return img;
    }
  }
  const md = (row.metadata ?? {}) as Record<string, unknown>;
  const fromMeta = md.image_url ?? md.thumbnail_url;
  return typeof fromMeta === 'string' && /^https?:\/\//.test(fromMeta) ? fromMeta : null;
}

async function prepareImage(file: Blob, keepPng: boolean): Promise<{ blob: Blob; ext: 'jpg' | 'png'; aspect: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SOURCE_LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot prepare the image.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const type = keepPng ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (!blob) throw new Error('The image could not be prepared.');
  return { blob, ext: keepPng ? 'png' : 'jpg', aspect: h / w };
}

async function uploadTo(path: string, blob: Blob, contentType: string): Promise<void> {
  const { error } = await supabase.storage.from(SCENE_BUCKET).upload(path, blob, { contentType, upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
}

let slotCategoriesLoad: Promise<Record<string, string[]>> | null = null;
const PRODUCT_COLUMNS = 'id, name, attributes, metadata, image_product_associations(overall_score, document_images(image_url, shot_type)), product_material_maps(storage_bucket, albedo_path, normal_path, roughness_path, is_selected, option_value_id), product_colour_textures(colour_hex, storage_bucket, albedo_path, covers_mm)';

function selectedMaps(row: Record<string, unknown>): { albedoUrl: string | null; normalUrl: string | null; roughnessUrl: string | null } {
  const maps = row.product_material_maps;
  const none = { albedoUrl: null, normalUrl: null, roughnessUrl: null };
  if (!Array.isArray(maps)) return none;
  const m = maps.find((x) => (x as { is_selected?: boolean; option_value_id?: string | null }).is_selected && !(x as { option_value_id?: string | null }).option_value_id) as
    { storage_bucket?: string; albedo_path?: string | null; normal_path?: string | null; roughness_path?: string | null } | undefined;
  if (!m?.albedo_path) return none;
  const url = (path: string | null | undefined) => (path ? supabase.storage.from(m.storage_bucket || SCENE_BUCKET).getPublicUrl(path).data.publicUrl : null);
  return { albedoUrl: url(m.albedo_path), normalUrl: url(m.normal_path), roughnessUrl: url(m.roughness_path) };
}

function colourTextures(row: Record<string, unknown>): Record<string, { url: string; coversM: number }> {
  const list = Array.isArray(row.product_colour_textures) ? row.product_colour_textures as Array<{ colour_hex: string; storage_bucket: string; albedo_path: string; covers_mm: number }> : [];
  return Object.fromEntries(list.map((c) => [c.colour_hex, { url: supabase.storage.from(c.storage_bucket).getPublicUrl(c.albedo_path).data.publicUrl, coversM: c.covers_mm / 1000 }]));
}

interface ProductFit { size: SizeMm | null; modelUrl: string | null }

async function productFits(ids: string[]): Promise<Record<string, ProductFit>> {
  if (!ids.length) return {};
  const { data, error } = await supabase.rpc('product_scene_fit' as never, { p_ids: ids } as never);
  if (error) throw new Error(`Product sizes could not be loaded: ${error.message}`);
  type Row = { product_id: string; width_mm: number | null; depth_mm: number | null; height_mm: number | null; model_bucket: string | null; model_path: string | null };
  return Object.fromEntries(((data ?? []) as Row[]).map((r) => [r.product_id, {
    size: r.width_mm && r.depth_mm && r.height_mm ? { width_mm: Number(r.width_mm), depth_mm: Number(r.depth_mm), height_mm: Number(r.height_mm) } : null,
    modelUrl: r.model_bucket && r.model_path ? supabase.storage.from(r.model_bucket).getPublicUrl(r.model_path).data.publicUrl : null,
  }]));
}

async function fetchProducts(ids: string[]): Promise<Record<string, SceneProduct>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const [{ data, error }, sizes] = await Promise.all([
    supabase.from('products').select(PRODUCT_COLUMNS).in('id', unique),
    productFits(unique),
  ]);
  if (error) throw new Error(`Products could not be loaded: ${error.message}`);
  const out: Record<string, SceneProduct> = {};
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    out[r.id as string] = {
      id: r.id as string,
      name: (r.name as string) || 'Product',
      imageUrl: firstImage(r),
      ...selectedMaps(r),
      colourTextures: colourTextures(r),
      attributes: (r.attributes as Record<string, unknown>) ?? null,
      metadata: (r.metadata as Record<string, unknown>) ?? null,
      statedSizeMm: sizes[r.id as string]?.size ?? null,
      modelUrl: sizes[r.id as string]?.modelUrl ?? null,
    };
  }
  return out;
}

export interface SceneQuantity {
  product_id: string; product_name: string; unit: 'sqm' | null; quantity: number;
  area_m2: number | null; waste_pct: number | null; faces: string | null; placed_count: number | null;
}

export interface AcceptedChoice {
  id: string; part: string; label: string; price_total: number; currency: string; shown: boolean; from_price_list: boolean;
}

export const sceneStudioService = {
  /** What the room is made of, by product: m² of every finish (net of openings) and the count of placed pieces. Derived in SQL. */
  async materialQuantities(sceneId: string): Promise<SceneQuantity[]> {
    const { data, error } = await supabase.rpc('scene_material_quantities' as never, { p_floor_plan_id: sceneId } as never);
    if (error) throw new Error(error.message);
    return ((data ?? []) as SceneQuantity[]).map((r) => ({
      ...r, quantity: Number(r.quantity), area_m2: r.area_m2 == null ? null : Number(r.area_m2),
      waste_pct: r.waste_pct == null ? null : Number(r.waste_pct), placed_count: r.placed_count == null ? null : Number(r.placed_count),
    }));
  },

  /** Cutting waste for every finish of one product in this room. */
  async setProductWaste(sceneId: string, productId: string, wastePct: number): Promise<void> {
    const results = await Promise.all((['floor_plan_surfaces', 'floor_plan_roofs', 'floor_plan_facades'] as const).map((table) =>
      supabase.from(table).update({ waste_pct: wastePct } as never).eq('floor_plan_id', sceneId).eq('product_id', productId)));
    const failed = results.find((r) => r.error)?.error;
    if (failed) throw new Error(failed.message);
  },

  /** Draft quotes of this workspace, newest first: a quote that has gone out takes no new lines. */
  async openQuotes(workspaceId: string): Promise<Array<{ id: string; name: string }>> {
    const { data, error } = await supabase.from('quotes').select('id, name')
      .eq('workspace_id', workspaceId).eq('status', 'draft')
      .order('updated_at', { ascending: false }).limit(25);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<{ id: string; name: string | null }>).map((q) => ({ id: q.id, name: q.name ?? 'Untitled quote' }));
  },

  /** What the client chose and the designer accepted, worded and checked against the room in SQL. */
  async acceptedChoices(sceneId: string): Promise<AcceptedChoice[]> {
    const { data, error } = await supabase.rpc('scene_accepted_choices' as never, { p_floor_plan_id: sceneId } as never);
    if (error) throw new Error(error.message);
    return ((data ?? []) as AcceptedChoice[]).map((c) => ({ ...c, price_total: Number(c.price_total) }));
  },

  /** Puts the room on a draft quote, or updates what it put there before. No quote = the project's draft, created if there is none. */
  async addToQuote(sceneId: string, quoteId: string | null): Promise<SceneQuoteResult> {
    const { data, error } = await supabase.rpc('add_scene_to_quote' as never, { p_quote_id: quoteId, p_floor_plan_id: sceneId } as never);
    if (error) throw new Error(error.message);
    return data as unknown as SceneQuoteResult;
  },

  async create(input: {
    workspaceId: string;
    name: string;
    kind: SceneSourceKind;
    file?: Blob | null;
    imageUrl?: string | null;
    room?: { widthMm: number; depthMm: number; heightMm: number };
    projectId?: string | null;
  }): Promise<SceneRow> {
    const { data, error } = await supabase
      .from('floor_plans')
      .insert({
        workspace_id: input.workspaceId,
        project_id: input.projectId ?? null,
        name: input.name.trim().slice(0, 200) || 'Untitled scene',
        source_kind: input.kind,
        default_wall_height_mm: input.room?.heightMm ?? 2700,
      })
      .select(SCENE_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    const scene = data as SceneRow;

    if (input.kind === 'blank') {
      const w = input.room?.widthMm ?? 5000;
      const d = input.room?.depthMm ?? 4000;
      await this.addRectRoom(scene.id, w, d, 'Room');
      return scene;
    }

    let blob: Blob | null = input.file ?? null;
    if (!blob && input.imageUrl) {
      const res = await fetch(input.imageUrl);
      if (!res.ok) throw new Error('The image could not be fetched.');
      blob = await res.blob();
    }
    if (!blob) throw new Error('Choose an image first.');
    const prepared = await prepareImage(blob, input.kind === 'plan_image');
    const path = `${sceneFolder(scene)}/source.${prepared.ext}`;
    await uploadTo(path, prepared.blob, prepared.ext === 'png' ? 'image/png' : 'image/jpeg');
    const { data: updated, error: upErr } = await supabase
      .from('floor_plans').update({ source_storage_path: path }).eq('id', scene.id).select(SCENE_COLUMNS).single();
    if (upErr) throw new Error(upErr.message);
    return updated as SceneRow;
  },

  async openFromImage(workspaceId: string, imageUrl: string, kind: 'plan_image' | 'photo' | 'render', name: string): Promise<SceneRow> {
    const scene = await this.create({ workspaceId, name, kind, imageUrl });
    await this.read(scene.id);
    return scene;
  },

  async readyMadeLines(): Promise<ReadyMadeLine[]> {
    const { data, error } = await supabase.from('ready_made_cabinet_codes' as never).select('supplier, product_line, prices').not('module_type', 'is', null);
    if (error) throw new Error(error.message);
    const lines = new Map<string, ReadyMadeLine>();
    for (const r of (data ?? []) as Array<{ supplier: string; product_line: string; prices: Record<string, number> | null }>) {
      const key = `${r.supplier}|${r.product_line}`;
      const line = lines.get(key) ?? { supplier: r.supplier, product_line: r.product_line, series: [] };
      for (const s of Object.keys(r.prices ?? {})) if (!line.series.includes(s)) line.series.push(s);
      lines.set(key, line);
    }
    return [...lines.values()].map((l) => ({ ...l, series: l.series.sort() })).sort((a, b) => `${a.supplier}${a.product_line}`.localeCompare(`${b.supplier}${b.product_line}`));
  },

  async priceFromLine(line: Pick<ReadyMadeLine, 'supplier' | 'product_line'>, series: string, objects: SceneObject[]): Promise<LinePricing> {
    const { data, error } = await supabase.rpc('price_kitchen_from_line' as never, {
      p_supplier: line.supplier, p_line: line.product_line, p_series: series, p_modules: kitchenUnitsForPricing(objects),
    } as never);
    if (error) throw new Error(error.message);
    const r = data as unknown as LinePricing;
    return { ...r, total: Number(r.total), units: (r.units ?? []).map((u) => ({ ...u, width_mm: Number(u.width_mm), price: u.price == null ? null : Number(u.price) })) };
  },

  async searchBoardDecors(workspaceId: string, query: string): Promise<BoardDecor[]> {
    const { data, error } = await supabase.rpc('search_board_decors', { p_workspace_id: workspaceId, p_query: query.trim(), p_limit: 40 });
    if (error) throw new Error(error.message);
    return (data ?? []) as BoardDecor[];
  },

  async boardEdgeTapes(productId: string): Promise<Array<{ product_id: string; name: string }>> {
    const { data, error } = await supabase.rpc('board_edge_tapes' as never, { p_product_id: productId } as never);
    if (error) throw new Error(error.message);
    return (data ?? []) as Array<{ product_id: string; name: string }>;
  },

  async twinKeys(sceneId: string): Promise<Record<string, string>> {
    const { data, error } = await supabase.rpc('scene_object_twin_keys' as never, { p_floor_plan_id: sceneId } as never);
    if (error) throw new Error(error.message);
    return Object.fromEntries(((data ?? []) as Array<{ object_id: string; twin_key: string }>).map((r) => [r.object_id, r.twin_key]));
  },

  async shareModelWithTwins(objectId: string): Promise<number> {
    const { data, error } = await supabase.rpc('share_scene_object_model' as never, { p_object_id: objectId } as never);
    if (error) throw new Error(error.message);
    return Number(data ?? 0);
  },

  async latestLightmap(sceneId: string): Promise<SceneLightmap | null> {
    const { data, error } = await supabase.from('scene_lightmaps').select('storage_path, intensity, atlas_sig, home_sig, room_gain, atlas_layout, sun_scale')
      .eq('floor_plan_id', sceneId).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const row = data as { storage_path: string; intensity: number; atlas_sig: string; home_sig: string; room_gain: Record<string, number> | null; atlas_layout: AtlasLayout | null; sun_scale: number | null };
    return { url: publicUrl(row.storage_path), intensity: Number(row.intensity), atlasSig: row.atlas_sig, homeSig: row.home_sig, roomGain: row.room_gain ?? {}, layout: row.atlas_layout ?? null, sunScale: row.sun_scale == null ? null : Number(row.sun_scale) };
  },

  async saveLightmap(scene: Pick<SceneRow, 'workspace_id' | 'id'>, bake: { blob: Blob; intensity: number; atlasSig: string; layout: AtlasLayout; side: number; samples: number; roomGain: Record<string, number>; sunScale: number }, homeSig: string): Promise<SceneLightmap> {
    const path = `${sceneFolder(scene)}/light/${Date.now()}.png`;
    await uploadTo(path, bake.blob, 'image/png');
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('scene_lightmaps').insert({
      floor_plan_id: scene.id, workspace_id: scene.workspace_id, storage_path: path, intensity: bake.intensity, atlas_sig: bake.atlasSig,
      home_sig: homeSig, room_gain: bake.roomGain, atlas_layout: bake.layout, sun_scale: bake.sunScale, side: bake.side, samples: bake.samples, created_by: auth.user?.id ?? null,
    });
    if (error) throw new Error(`The light was baked but could not be saved: ${error.message}`);
    return { url: publicUrl(path), intensity: bake.intensity, atlasSig: bake.atlasSig, homeSig, roomGain: bake.roomGain, layout: bake.layout, sunScale: bake.sunScale };
  },

  async setClientLook(sceneId: string, look: ClientLook): Promise<void> {
    const { error } = await supabase.from('floor_plans').update({ client_look: look }).eq('id', sceneId);
    if (error) throw new Error(error.message);
  },

  async setRoomStyle(sceneId: string, style: RoomStyle | null): Promise<void> {
    const { error } = await supabase.from('floor_plans').update({ room_style: style }).eq('id', sceneId);
    if (error) throw new Error(error.message);
  },

  async setCabinetHardware(sceneId: string, hardware: string | null): Promise<void> {
    const { error } = await supabase.from('floor_plans').update({ cabinet_hardware: hardware }).eq('id', sceneId);
    if (error) throw new Error(error.message);
  },

  async addRectRoom(sceneId: string, widthMm: number, depthMm: number, name: string): Promise<void> {
    const { error: roomErr } = await supabase.from('floor_plan_rooms').insert({
      floor_plan_id: sceneId, name, room_type: 'living',
      outline: [[0, 0], [widthMm, 0], [widthMm, depthMm], [0, depthMm]],
    });
    if (roomErr) throw new Error(roomErr.message);
    const walls = [
      [0, 0, widthMm, 0], [widthMm, 0, widthMm, depthMm], [widthMm, depthMm, 0, depthMm], [0, depthMm, 0, 0],
    ].map(([x1, y1, x2, y2]) => ({ floor_plan_id: sceneId, x1_mm: x1, y1_mm: y1, x2_mm: x2, y2_mm: y2, thickness_mm: 120, source: 'manual' }));
    const { error: wallErr } = await supabase.from('floor_plan_walls').insert(walls);
    if (wallErr) throw new Error(wallErr.message);
  },

  async addLevel(sceneId: string, levels: PlanLevel[], level: Omit<PlanLevel, 'id'>, outline: Array<[number, number]>): Promise<void> {
    const rows = [...levels, { ...level, id: null }].map((l) => ({ level_index: l.level_index, name: l.name, elevation_mm: l.elevation_mm, height_mm: l.height_mm }));
    const { error } = await supabase.rpc('add_scene_level', {
      p_floor_plan_id: sceneId, p_levels: rows, p_shell: { level_index: level.level_index, name: level.name, outline },
    });
    if (error) throw new Error(`The storey could not be added: ${error.message}`);
  },

  async saveLevel(sceneId: string, level: Omit<PlanLevel, 'id'>): Promise<void> {
    const { error } = await supabase.from('floor_plan_levels').upsert({
      floor_plan_id: sceneId, level_index: level.level_index, name: level.name.trim().slice(0, 60) || 'Level',
      elevation_mm: Math.round(level.elevation_mm), height_mm: Math.round(level.height_mm),
    }, { onConflict: 'floor_plan_id,level_index' });
    if (error) throw new Error(`The storey could not be saved: ${error.message}`);
  },

  async deleteLevel(sceneId: string, levelIndex: number): Promise<void> {
    const { error } = await supabase.rpc('delete_scene_level', { p_floor_plan_id: sceneId, p_level_index: levelIndex });
    if (error) throw new Error(`The storey could not be deleted: ${error.message}`);
  },

  async setRoomOpenToBelow(roomId: string, open: boolean): Promise<void> {
    const { error } = await supabase.from('floor_plan_rooms').update({ floor_void: open }).eq('id', roomId);
    if (error) throw new Error(`The space could not be changed: ${error.message}`);
  },

  async setRoomHeight(roomId: string, heightMm: number | null): Promise<void> {
    const { error } = await supabase.from('floor_plan_rooms').update({ height_mm: heightMm == null ? null : Math.round(heightMm) }).eq('id', roomId);
    if (error) throw new Error(`The ceiling height could not be saved: ${error.message}`);
  },

  async saveRoof(sceneId: string, levelIndex: number, patch: RoofPatch): Promise<void> {
    const row: Record<string, unknown> = { floor_plan_id: sceneId, level_index: levelIndex };
    if (patch.shape !== undefined) row.shape = patch.shape;
    if (patch.pitch_deg !== undefined) row.pitch_deg = Math.min(60, Math.max(0, Math.round(patch.pitch_deg)));
    if (patch.overhang_mm !== undefined) row.overhang_mm = Math.min(1500, Math.max(0, Math.round(patch.overhang_mm)));
    if (patch.ridge_axis !== undefined) row.ridge_axis = patch.ridge_axis;
    if (patch.parapet_mm !== undefined) row.parapet_mm = Math.min(1500, Math.max(0, Math.round(patch.parapet_mm)));
    if (patch.product_id !== undefined) row.product_id = patch.product_id;
    if (patch.colour_hex !== undefined) row.colour_hex = patch.colour_hex;
    const { error } = await supabase.from('floor_plan_roofs').upsert(row, { onConflict: 'floor_plan_id,level_index' });
    if (error) throw new Error(`The roof could not be saved: ${error.message}`);
  },

  async deleteRoof(sceneId: string, levelIndex: number): Promise<void> {
    const { error } = await supabase.from('floor_plan_roofs').delete().eq('floor_plan_id', sceneId).eq('level_index', levelIndex);
    if (error) throw new Error(`The roof could not be removed: ${error.message}`);
  },

  async saveFacade(sceneId: string, wallId: string | null, finish: { product_id: string | null; colour_hex: string | null }): Promise<void> {
    const { error } = await supabase.from('floor_plan_facades').upsert(
      { floor_plan_id: sceneId, wall_id: wallId, product_id: finish.product_id, colour_hex: finish.colour_hex },
      { onConflict: 'floor_plan_id,wall_id' },
    );
    if (error) throw new Error(`The outside finish could not be saved: ${error.message}`);
  },

  async clearFacade(sceneId: string, wallId: string | null): Promise<void> {
    const q = supabase.from('floor_plan_facades').delete().eq('floor_plan_id', sceneId);
    const { error } = await (wallId ? q.eq('wall_id', wallId) : q.is('wall_id', null));
    if (error) throw new Error(`The outside finish could not be cleared: ${error.message}`);
  },

  async setSiteOutline(sceneId: string, outline: Array<[number, number]> | null): Promise<void> {
    const { error } = await supabase.from('floor_plans').update({ site_outline: outline?.map(([x, y]) => [Math.round(x), Math.round(y)]) ?? null }).eq('id', sceneId);
    if (error) throw new Error(`The site could not be saved: ${error.message}`);
  },

  async addZone(sceneId: string, zone: { kind: OutdoorKind; name: string; outline: Array<[number, number]>; level_index: number }): Promise<string> {
    const { data, error } = await supabase.from('floor_plan_rooms').insert({
      floor_plan_id: sceneId, name: zone.name.trim().slice(0, 80) || OUTDOOR_KIND_LABELS[zone.kind], room_type: 'outdoor', outdoor_kind: zone.kind,
      level_index: zone.level_index, outline: zone.outline.map(([x, y]) => [Math.round(x), Math.round(y)]),
    }).select('id').single();
    if (error || !data) throw new Error(`The zone could not be added: ${error?.message ?? 'no row'}`);
    return data.id as string;
  },

  async setRoomOutdoor(roomId: string, kind: OutdoorKind | null): Promise<void> {
    const patch: Record<string, unknown> = { outdoor_kind: kind };
    if (kind) patch.floor_void = false;
    const { error } = await supabase.from('floor_plan_rooms').update(patch).eq('id', roomId);
    if (error) throw new Error(`The space could not be changed: ${error.message}`);
  },

  async addBoundary(sceneId: string, kind: Exclude<WallKind, 'wall'>, points: Array<[number, number]>, levelIndex: number, closed: boolean): Promise<void> {
    const d = BOUNDARY_DEFAULTS[kind];
    const segs = points.slice(0, closed ? points.length : points.length - 1).map((p, i) => [p, points[(i + 1) % points.length]] as const);
    const rows = segs.filter(([a, b]) => a[0] !== b[0] || a[1] !== b[1]).map(([a, b]) => ({
      floor_plan_id: sceneId, x1_mm: Math.round(a[0]), y1_mm: Math.round(a[1]), x2_mm: Math.round(b[0]), y2_mm: Math.round(b[1]),
      thickness_mm: d.thickness_mm, height_mm: d.height_mm, wall_kind: kind, level_index: levelIndex, source: 'manual',
    }));
    if (!rows.length) return;
    const { error } = await supabase.from('floor_plan_walls').insert(rows);
    if (error) throw new Error(`The ${WALL_KIND_LABELS[kind].toLowerCase()} could not be added: ${error.message}`);
  },

  async setWallKind(wallId: string, kind: WallKind): Promise<void> {
    const patch: Record<string, unknown> = { wall_kind: kind };
    if (kind !== 'wall') Object.assign(patch, BOUNDARY_DEFAULTS[kind]);
    else patch.height_mm = null;
    const { error } = await supabase.from('floor_plan_walls').update(patch).eq('id', wallId);
    if (error) throw new Error(`The wall could not be changed: ${error.message}`);
  },

  async deleteZone(roomId: string): Promise<void> {
    const { error } = await supabase.from('floor_plan_rooms').delete().eq('id', roomId).not('outdoor_kind', 'is', null);
    if (error) throw new Error(`The zone could not be removed: ${error.message}`);
  },

  async deleteBoundary(wallId: string): Promise<void> {
    const { error } = await supabase.from('floor_plan_walls').delete().eq('id', wallId).neq('wall_kind', 'wall');
    if (error) throw new Error(`The boundary could not be removed: ${error.message}`);
  },

  async addGate(sceneId: string, wall: PlanWall, widthMm = 1000): Promise<void> {
    const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm);
    const width = Math.min(widthMm, Math.max(300, len - 200));
    const { error } = await supabase.from('floor_plan_openings').insert({
      floor_plan_id: sceneId, wall_id: wall.id, kind: 'gate', offset_mm: Math.round((len - width) / 2), width_mm: Math.round(width),
      sill_mm: 0, head_mm: Math.round(wall.height_mm ?? 1500),
    });
    if (error) throw new Error(`The gate could not be added: ${error.message}`);
  },

  async read(sceneId: string): Promise<void> {
    const { error } = await supabase.functions.invoke('scene-studio-read', { body: { floor_plan_id: sceneId } });
    if (error) {
      const parsed = await parseEdgeError(error, 'The image could not be sent for reading.');
      throw new Error(parsed.message);
    }
  },

  async getScene(id: string): Promise<SceneRow | null> {
    const { data, error } = await supabase.from('floor_plans').select(SCENE_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as SceneRow) ?? null;
  },

  async load(id: string): Promise<SceneData | null> {
    const scene = await this.getScene(id);
    if (!scene) return null;
    const [rooms, walls, openings, surfaces, objects, renders, finishes, views, levels, roofs, facades, choices] = await Promise.all([
      supabase.from('floor_plan_rooms').select('id, name, outline, height_mm, walk_order, level_index, floor_void, outdoor_kind').eq('floor_plan_id', id).order('walk_order', { ascending: true, nullsFirst: false }),
      supabase.from('floor_plan_walls').select('id, x1_mm, y1_mm, x2_mm, y2_mm, thickness_mm, height_mm, level_index, wall_kind').eq('floor_plan_id', id),
      supabase.from('floor_plan_openings').select('id, wall_id, kind, offset_mm, width_mm, sill_mm, head_mm').eq('floor_plan_id', id),
      supabase.from('floor_plan_surfaces').select(SURFACE_COLUMNS).eq('floor_plan_id', id),
      supabase.from('floor_plan_objects').select(OBJECT_COLUMNS).eq('floor_plan_id', id).order('created_at', { ascending: true }),
      supabase.from('scene_renders').select(RENDER_COLUMNS).eq('floor_plan_id', id).order('created_at', { ascending: false }),
      supabase.from('floor_plan_object_finishes').select(FINISH_COLUMNS).eq('floor_plan_id', id),
      supabase.from('floor_plan_views').select(VIEW_COLUMNS).eq('floor_plan_id', id).order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      supabase.from('floor_plan_levels').select(LEVEL_COLUMNS).eq('floor_plan_id', id),
      supabase.from('floor_plan_roofs').select(ROOF_COLUMNS).eq('floor_plan_id', id),
      supabase.from('floor_plan_facades').select('id, wall_id, product_id, colour_hex').eq('floor_plan_id', id),
      supabase.from('floor_plan_choices' as never).select(CHOICE_COLUMNS).eq('floor_plan_id', id).order('created_at', { ascending: true }),
    ]);
    for (const r of [rooms, walls, openings, surfaces, objects, renders, finishes, views, levels, roofs, facades, choices]) if (r.error) throw new Error(r.error.message);
    const roofRows = ((roofs.data ?? []) as Record<string, unknown>[]).map(toRoof);
    const facadeRows = (facades.data ?? []) as SceneFacade[];
    const fin = ((finishes.data ?? []) as object[]).map(withLibrary) as unknown as SceneObjectFinish[];
    const objs = ((objects.data ?? []) as Record<string, unknown>[]).map(toObject);
    const surf = ((surfaces.data ?? []) as object[]).map(withLibrary) as unknown as SceneSurface[];
    const offered = ((choices.data ?? []) as unknown as Record<string, unknown>[]).map(toChoice);
    const products = await fetchProducts([...objs.map((o) => o.product_id ?? ''), ...surf.map((s) => s.product_id ?? ''), ...fin.map((f) => f.product_id ?? ''),
      ...roofRows.map((r) => r.product_id ?? ''), ...facadeRows.map((f) => f.product_id ?? ''), ...offered.map((c) => c.product_id ?? '')]);
    const roomRows: PlanRoom[] = ((rooms.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: r.id as string, name: r.name as string, height_mm: r.height_mm == null ? null : num(r.height_mm),
      outline: ((r.outline ?? []) as unknown[]).map((p) => [num((p as number[])[0]), num((p as number[])[1])] as [number, number]),
      level_index: num(r.level_index), floor_void: r.floor_void === true, outdoor_kind: (r.outdoor_kind as string | null) ?? null,
    }));
    const wallRows: PlanWall[] = ((walls.data ?? []) as Record<string, unknown>[]).map((w) => ({
      id: w.id as string, x1_mm: num(w.x1_mm), y1_mm: num(w.y1_mm), x2_mm: num(w.x2_mm), y2_mm: num(w.y2_mm),
      thickness_mm: num(w.thickness_mm, 120), height_mm: w.height_mm == null ? null : num(w.height_mm), level_index: num(w.level_index),
      wall_kind: (w.wall_kind as string) ?? 'wall',
    }));
    return {
      scene,
      rooms: roomRows,
      walls: wallRows,
      levels: resolveLevels(
        ((levels.data ?? []) as Record<string, unknown>[]).map(toLevel),
        [...roomRows, ...wallRows, ...objs].map((x) => x.level_index ?? 0).concat(objs.flatMap((o) => (o.stair_to_level == null ? [] : [o.stair_to_level]))),
        scene.default_wall_height_mm,
      ),
      openings: ((openings.data ?? []) as Record<string, unknown>[]).map((o) => ({
        id: o.id as string, wall_id: o.wall_id as string, kind: o.kind as PlanOpening['kind'],
        offset_mm: num(o.offset_mm), width_mm: num(o.width_mm), sill_mm: num(o.sill_mm), head_mm: num(o.head_mm, 2100),
      })),
      surfaces: surf,
      finishes: fin,
      objects: objs,
      products,
      renders: (renders.data ?? []) as SceneRender[],
      views: (views.data ?? []) as SceneView[],
      roofs: roofRows,
      facades: facadeRows,
      choices: offered,
    };
  },

  async offerChoice(sceneId: string, draft: Omit<SceneChoice, 'id' | 'currency'>): Promise<SceneChoice> {
    const { data, error } = await supabase.from('floor_plan_choices' as never)
      .insert({ ...draft, floor_plan_id: sceneId } as never).select(CHOICE_COLUMNS).single();
    if (error) throw new Error(error.message);
    return toChoice(data as unknown as Record<string, unknown>);
  },

  async withdrawChoice(id: string): Promise<void> {
    const { error } = await supabase.from('floor_plan_choices' as never).delete().eq('id', id);
    if (error) throw new Error(error.message);
  },

  async setCallout(objectId: string, on: boolean, note: string | null): Promise<void> {
    const { error } = await supabase.from('floor_plan_objects')
      .update({ callout: on, callout_note: note?.trim().slice(0, 80) || null }).eq('id', objectId);
    if (error) throw new Error(`The label could not be saved: ${error.message}`);
  },

  async addView(sceneId: string, view: { name: string; caption: string | null; camera: ScenePose; sort_order: number }): Promise<SceneView> {
    const { data, error } = await supabase.from('floor_plan_views')
      .insert({ floor_plan_id: sceneId, name: view.name.trim().slice(0, 80), caption: view.caption?.trim().slice(0, 280) || null, camera: view.camera, sort_order: view.sort_order })
      .select(VIEW_COLUMNS).single();
    if (error) throw new Error(`The view could not be saved: ${error.message}`);
    return data as SceneView;
  },

  async updateView(id: string, patch: Partial<Pick<SceneView, 'name' | 'caption' | 'camera' | 'sort_order'>>): Promise<void> {
    const row: Record<string, unknown> = {};
    if (patch.name !== undefined) row.name = patch.name.trim().slice(0, 80);
    if (patch.caption !== undefined) row.caption = patch.caption?.trim().slice(0, 280) || null;
    if (patch.camera !== undefined) row.camera = patch.camera;
    if (patch.sort_order !== undefined) row.sort_order = patch.sort_order;
    const { error } = await supabase.from('floor_plan_views').update(row).eq('id', id);
    if (error) throw new Error(`The view could not be saved: ${error.message}`);
  },

  async saveViewPanorama(scene: Pick<SceneRow, 'workspace_id' | 'id'>, viewId: string, blob: Blob, sig: string): Promise<Pick<SceneView, 'panorama_path' | 'panorama_sig' | 'panorama_rendered_at'>> {
    const folder = `${sceneFolder(scene)}/panoramas/`;
    const path = `${folder}${viewId}-${Date.now()}.jpg`;
    const before = await supabase.from('floor_plan_views').select('panorama_path').eq('id', viewId).maybeSingle();
    await uploadTo(path, blob, 'image/jpeg');
    const row = { panorama_path: path, panorama_sig: sig, panorama_rendered_at: new Date().toISOString() };
    const { data, error } = await supabase.from('floor_plan_views').update(row).eq('id', viewId).select('id');
    if (error || !data?.length) throw new Error(`The panorama was rendered but could not be saved: ${error?.message ?? 'the view no longer exists'}`);
    const old = (before.data as { panorama_path: string | null } | null)?.panorama_path;
    if (old && old !== path && old.startsWith(folder)) {
      void supabase.storage.from(SCENE_BUCKET).remove([old]).then(({ data: gone, error: e }) => {
        if (e || !gone?.length) console.warn('[panorama] the previous file was not removed', old, e?.message ?? 'nothing deleted');
      }, (e: unknown) => console.warn('[panorama] the previous file was not removed', old, e));
    }
    return row;
  },

  async deleteView(id: string): Promise<void> {
    const { error } = await supabase.from('floor_plan_views').delete().eq('id', id);
    if (error) throw new Error(`The view could not be deleted: ${error.message}`);
  },

  async objectModelStates(sceneId: string): Promise<Array<Pick<SceneObject, 'id' | 'model_status' | 'model_storage_path' | 'model_error' | 'model_finish' | 'model_updated_at' | 'model_quality'>>> {
    const { data, error } = await supabase.from('floor_plan_objects')
      .select('id, model_status, model_storage_path, model_error, model_finish, model_updated_at, model_quality').eq('floor_plan_id', sceneId).not('model_status', 'is', null);
    if (error) throw new Error(error.message);
    return (data ?? []) as Array<Pick<SceneObject, 'id' | 'model_status' | 'model_storage_path' | 'model_error' | 'model_finish' | 'model_updated_at' | 'model_quality'>>;
  },

  /** What Make 3D, Premium Generation and a clean texture cost, from the same rows the functions debit. Null until known. */
  async make3dCredits(): Promise<{ standard: number | null; premium: number | null; texture: number | null; described: number | null }> {
    const { data, error } = await supabase.from('ai_model_pricing').select('model_key, credits')
      .in('model_key', ['object-3d', 'object-3d-premium', 'surface-texture', 'object-3d-described']).eq('is_active', true);
    if (error) throw new Error(error.message);
    const of = (key: string) => {
      const v = Number((data ?? []).find((r) => r.model_key === key)?.credits);
      return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
    };
    return { standard: of('object-3d'), premium: of('object-3d-premium'), texture: of('surface-texture'), described: of('object-3d-described') };
  },

  async findSimilarPhotos(workspaceId: string, what: string): Promise<SimilarPhoto[]> {
    const { data, error } = await supabase.functions.invoke('catalog-image-search', {
      body: { query: `${what.trim()} product photo white background`.slice(0, 140), workspace_id: workspaceId, max_candidates: 9, search_db_first: false },
    });
    if (error) throw await edgeError(error, 'The photo search failed');
    const list = (data?.candidates ?? []) as Array<{ thumb_url?: string; full_url?: string; title?: string | null }>;
    return list.flatMap((c) => (c.full_url ? [{ thumb: c.thumb_url || c.full_url, full: c.full_url, title: c.title ?? null }] : []));
  },

  async make3d(body: { description?: string; reference?: ModelReference;  floor_plan_object_id?: string; image_path?: string; mask_path?: string; product_id?: string; workspace_id?: string; object_kind?: string; finish?: { description: string; image_url?: string }; quality?: 'premium' }): Promise<{ status: 'ready' | 'processing'; url?: string; charged: boolean; credits_used?: number }> {
    const { data, error } = await supabase.functions.invoke('object-3d', { body });
    if (error) throw await edgeError(error, 'The 3D model could not be started');
    if (!data?.success) throw new Error(data?.error || 'The 3D model could not be started.');
    return data;
  },

  /** The workspace's rooms that were read and have something to walk through. */
  async walkable(workspaceId: string): Promise<Array<{ id: string; name: string }>> {
    const { data, error } = await supabase.from('floor_plans').select('id, name, floor_plan_rooms!inner(id)')
      .eq('workspace_id', workspaceId).eq('extract_status', 'ready').order('updated_at', { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<{ id: string; name: string }>).map(({ id, name }) => ({ id, name }));
  },

  /** The 3D room a picture was rendered from, if it was. */
  async sceneOfRender(imageUrl: string): Promise<{ id: string; name: string; source_kind: string; capture_url: string | null } | null> {
    const { data, error } = await supabase.from('scene_renders').select('capture_path, floor_plans!inner(id, name, source_kind)')
      .eq('image_url', imageUrl).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    const row = data as { capture_path: string | null; floor_plans: { id: string; name: string; source_kind: string } } | null;
    return row ? { ...row.floor_plans, capture_url: row.capture_path ? publicUrl(row.capture_path) : null } : null;
  },

  async saveObjects(sceneId: string, next: SceneObject[], prev: SceneObject[]): Promise<void> {
    const changes = changesOf<SceneObject>((o) => ({
      room_id: o.room_id, kind: o.kind, label: o.label.trim().slice(0, 200) || 'Object',
      product_id: o.product_id, x_mm: Math.round(o.x_mm), y_mm: Math.round(o.y_mm), rotation_deg: Math.round(o.rotation_deg) % 360,
      width_mm: Math.max(1, Math.round(o.width_mm)), depth_mm: Math.max(1, Math.round(o.depth_mm)), height_mm: Math.max(1, Math.round(o.height_mm)), elevation_mm: Math.max(0, Math.round(o.elevation_mm)),
      size_source: o.size_source, colour_hex: o.colour_hex, source: o.source, removed_at: o.removed_at,
      kitchen_layout: o.kitchen_layout ?? null,
      level_index: o.level_index ?? 0,
      stair_shape: o.kind === 'stairs' ? o.stair_shape ?? null : null,
      stair_to_level: o.kind === 'stairs' ? o.stair_to_level ?? null : null,
      stair_going_mm: o.kind === 'stairs' ? o.stair_going_mm ?? null : null,
    }), next, prev);
    if (!changes.length) return;
    const { error } = await supabase.rpc('save_scene_objects' as never, { p_floor_plan_id: sceneId, p_changes: changes } as never);
    if (error) throw new Error(error.message);
  },

  async addObject(sceneId: string, o: Omit<SceneObject, 'id' | 'floor_plan_id' | 'removed_at'>): Promise<SceneObject> {
    const { data, error } = await supabase.from('floor_plan_objects')
      .insert({ ...pickObjectFields(o), floor_plan_id: sceneId })
      .select(OBJECT_COLUMNS).single();
    if (error) throw new Error(error.message);
    return toObject(data as Record<string, unknown>);
  },

  async deleteObject(id: string): Promise<void> {
    const { error } = await supabase.from('floor_plan_objects').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },

  async setSurface(sceneId: string, target: SurfaceTarget, patch: { product_id: string | null; colour_hex: string | null }): Promise<SceneSurface> {
    const wallId = 'wallId' in target ? target.wallId : null;
    const band = target.surface === 'splash' ? { band_from_mm: target.fromMm, band_to_mm: target.toMm } : { band_from_mm: null, band_to_mm: null };
    const zone = target.surface === 'zone'
      ? { zone_key: target.zoneKey, zone_u0_mm: Math.round(target.u0), zone_u1_mm: Math.round(target.u1), zone_v0_mm: Math.round(target.v0), zone_v1_mm: Math.round(target.v1) }
      : { zone_key: null, zone_u0_mm: null, zone_u1_mm: null, zone_v0_mm: null, zone_v1_mm: null };
    const { data, error } = await supabase.from('floor_plan_surfaces')
      .upsert(
        { floor_plan_id: sceneId, room_id: target.roomId, surface: target.surface, wall_id: wallId, ...band, ...zone, product_id: patch.product_id, colour_hex: patch.colour_hex, library_asset_id: null },
        { onConflict: 'room_id,surface,wall_id,zone_key' },
      )
      .select(SURFACE_COLUMNS).single();
    if (error) throw new Error(error.message);
    return withLibrary(data as object) as unknown as SceneSurface;
  },

  async setObjectFinish(
    sceneId: string, objectId: string, slot: SceneObjectSlot,
    patch: { product_id: string | null; colour_hex: string | null; decor?: BoardDecorRef | null },
  ): Promise<SceneObjectFinish> {
    const decor = patch.product_id ? null : patch.decor ?? null;
    const { data, error } = await supabase.from('floor_plan_object_finishes')
      .upsert({
        floor_plan_id: sceneId, object_id: objectId, slot, product_id: patch.product_id, colour_hex: patch.colour_hex,
        decor_brand: decor?.brand ?? null, decor_code: decor?.code ?? null, decor_name: decor?.name ?? null,
        decor_sheet_mm: decor?.sheet_mm ?? null, library_asset_id: null,
      } as never, { onConflict: 'object_id,slot' })
      .select(FINISH_COLUMNS).single();
    if (error) throw new Error(error.message);
    return withLibrary(data as object) as unknown as SceneObjectFinish;
  },

  async clearObjectFinishes(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const { error } = await supabase.from('floor_plan_object_finishes').delete().in('id', ids);
    if (error) throw new Error(error.message);
  },

  async clearSurfaces(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const { error } = await supabase.from('floor_plan_surfaces').delete().in('id', ids);
    if (error) throw new Error(error.message);
  },

  fetchProducts,

  products: fetchProducts,

  async makeTexture(workspaceId: string, productId: string, colourHex?: string | null): Promise<{ albedo_url: string; covers_mm: number | null; charged: boolean; credits_used?: number }> {
    const { data, error } = await supabase.functions.invoke('surface-texture', { body: { workspace_id: workspaceId, product_id: productId, colour_hex: colourHex ?? undefined } });
    if (error) throw await edgeError(error, 'The texture could not be made');
    return data as { albedo_url: string; covers_mm: number | null; charged: boolean; credits_used?: number };
  },

  /** The workspace's own kitchen blueprints first (newest first), then the platform starters in the order they were added. */
  async kitchenBlueprints(workspaceId: string): Promise<Array<{ id: string; title: string; own: boolean }>> {
    const { data, error } = await supabase.from('blueprints').select('id, title, workspace_id, created_at, updated_at')
      .eq('project_type', 'kitchen_cabinets').eq('status', 'active')
      .or(`workspace_id.eq.${workspaceId},is_platform_starter.eq.true`);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{ id: string; title: string; workspace_id: string | null; created_at: string; updated_at: string }>;
    const own = rows.filter((r) => r.workspace_id === workspaceId).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const starters = rows.filter((r) => r.workspace_id !== workspaceId).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return [...own, ...starters].map((r) => ({ id: r.id, title: r.title, own: r.workspace_id === workspaceId }));
  },

  async kitchenHingeBands(workspaceId: string, planId: string | null): Promise<HingeBandsByZone> {
    let blueprintId: string | null = null;
    if (planId) {
      const { data } = await supabase.from('project_plans').select('blueprint_id').eq('id', planId).maybeSingle();
      blueprintId = (data as { blueprint_id: string | null } | null)?.blueprint_id ?? null;
    }
    blueprintId ??= (await this.kitchenBlueprints(workspaceId))[0]?.id ?? null;
    if (!blueprintId) return {};
    const { data, error } = await supabase.from('blueprints').select('composition_schema').eq('id', blueprintId).maybeSingle();
    if (error) throw new Error(error.message);
    return hingeBandsOfSchema((data as { composition_schema: unknown } | null)?.composition_schema);
  },

  async kitchenBlueprintId(workspaceId: string): Promise<string> {
    const pick = (await this.kitchenBlueprints(workspaceId))[0];
    if (!pick) throw new Error('No kitchen blueprint is available to price from.');
    return pick.id;
  },

  /** Prices the room's kitchen on its linked plan, creating the plan (on `projectId`) the first time. */
  async priceKitchen(scene: SceneRow, objects: SceneObject[], projectId: string | null, blueprintId?: string | null): Promise<PlanWithItems> {
    if (scene.project_plan_id) {
      const plan = await projectPlansService.get(scene.project_plan_id);
      if (plan) {
        const previous = (plan.composition as PlanComposition).config ?? {};
        return projectPlansService.rescale(plan.id, plan.dimensions ?? {}, kitchenCompositionFromRoom(objects, previous as RoomComposition) as unknown as Composition);
      }
    }
    const project = projectId ?? scene.project_id;
    if (!project) throw new Error('Choose the project this kitchen is quoted on.');
    const res = await projectPlansService.createFromBlueprint({
      project_id: project,
      blueprint_id: blueprintId ?? await this.kitchenBlueprintId(scene.workspace_id),
      title: `${scene.name} — kitchen`.slice(0, 200),
      composition: kitchenCompositionFromRoom(objects) as unknown as Composition,
    });
    const { error } = await supabase.from('floor_plans').update({ project_id: project, project_plan_id: res.plan.id }).eq('id', scene.id);
    if (error) throw new Error(error.message);
    return res;
  },

  async setKitchenChoice(planId: string, change: (config: Composition) => Composition): Promise<PlanWithItems> {
    const plan = await projectPlansService.get(planId);
    if (!plan) throw new Error('The kitchen plan no longer exists.');
    return projectPlansService.rescale(plan.id, plan.dimensions ?? {}, change((plan.composition as PlanComposition).config ?? {}));
  },

  async slotCategories(): Promise<Record<string, string[]>> {
    slotCategoriesLoad ??= (async () => {
      const { data, error } = await supabase.from('scene_slot_categories')
        .select('slot, sort, material_categories!inner(id)').order('sort', { ascending: true });
      if (error) { slotCategoriesLoad = null; throw new Error(error.message); }
      const out: Record<string, string[]> = {};
      for (const r of (data ?? []) as Array<{ slot: string; material_categories: { id: string } | Array<{ id: string }> }>) {
        const cat = Array.isArray(r.material_categories) ? r.material_categories[0] : r.material_categories;
        if (cat) (out[r.slot] ??= []).push(cat.id);
      }
      return out;
    })();
    return slotCategoriesLoad;
  },

  async searchProducts(workspaceId: string, query: string, categoryIds?: string[]): Promise<SceneProduct[]> {
    const q = query.trim();
    if (categoryIds && !categoryIds.length) return [];
    let req = supabase
      .from('products')
      .select(PRODUCT_COLUMNS)
      .eq('workspace_id', workspaceId)
      .order('updated_at', { ascending: false })
      .limit(24);
    if (categoryIds) req = req.in('category_id', categoryIds);
    if (q) req = req.ilike('name', `%${q.replace(/[%_,()]/g, ' ')}%`);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Record<string, unknown>[];
    const sizes = await productFits(rows.map((r) => r.id as string));
    return rows.map((r) => ({
      id: r.id as string, name: (r.name as string) || 'Product', imageUrl: firstImage(r), ...selectedMaps(r), colourTextures: colourTextures(r),
      attributes: (r.attributes as Record<string, unknown>) ?? null, metadata: (r.metadata as Record<string, unknown>) ?? null,
      statedSizeMm: sizes[r.id as string]?.size ?? null,
      modelUrl: sizes[r.id as string]?.modelUrl ?? null,
    }));
  },

  async uploadCapture(scene: Pick<SceneRow, 'workspace_id' | 'id'>, blob: Blob, name: string): Promise<string> {
    const ext = blob.type === 'image/png' ? 'png' : 'jpg';
    const path = `${sceneFolder(scene)}/captures/${Date.now()}-${name}.${ext}`;
    await uploadTo(path, blob, blob.type || 'image/jpeg');
    return path;
  },

  /** One image generation through the shared chokepoint (credits, edit gate, pricing all live there). */
  async generate(body: Record<string, unknown>): Promise<{ image_url: string; credits_used: number }> {
    const { data, error } = await supabase.functions.invoke('generate-interior-gemini', { body });
    if (error) throw await edgeError(error, 'The render failed');
    if (!data?.success || !data?.image_url) throw new Error(data?.error || 'The render returned no image.');
    return { image_url: data.image_url as string, credits_used: num(data.credits_used) };
  },

  async businessName(workspaceId: string): Promise<string> {
    const { data } = await supabase.from('finance_settings').select('business_name').eq('workspace_id', workspaceId).maybeSingle();
    return ((data as { business_name?: string | null } | null)?.business_name ?? '').trim();
  },

  /** Stores the drawing set as the project's `drawing_set` sheet; one per room, replaced on each save so a client view keeps pointing at it. */
  async drawingsMade(sceneId: string, notes: NonNullable<SceneRow['extract_notes']>): Promise<void> {
    const { error } = await supabase.from('floor_plans').update({ extract_notes: { ...notes, drawings_due: false } }).eq('id', sceneId);
    if (error) throw new Error(error.message);
  },

  async saveDrawingSet(
    scene: Pick<SceneRow, 'id' | 'name' | 'project_id' | 'workspace_id'>, pdf: Blob, pageCount: number, set: 'drawings' | 'assembly' | 'elevations' = 'drawings',
  ): Promise<{ sheet_id: string | null; title: string; project_id: string | null; pdf_path: string }> {
    const title = `${scene.name} — ${set === 'assembly' ? 'Workshop Assembly' : set === 'elevations' ? 'Rendered Elevations' : 'Drawings'}`.slice(0, 200);
    if (!scene.project_id || set === 'assembly') {
      const loose = `${sceneFolder(scene)}/drawings/${set === 'drawings' ? '' : `${set}-`}${Date.now()}.pdf`;
      const { error: looseErr } = await supabase.storage.from('pdf-documents').upload(loose, pdf, { contentType: 'application/pdf', upsert: false });
      if (looseErr) throw new Error(`The drawings could not be uploaded: ${looseErr.message}`);
      return { sheet_id: null, title, project_id: null, pdf_path: loose };
    }
    const { data: auth } = await supabase.auth.getUser();
    const path = `project-docs/${scene.project_id}/drawing-sets/${scene.id}-${set === 'drawings' ? '' : `${set}-`}${Date.now()}.pdf`;
    const { error: upErr } = await supabase.storage.from('pdf-documents').upload(path, pdf, { contentType: 'application/pdf', upsert: false });
    if (upErr) throw new Error(`The drawings could not be uploaded: ${upErr.message}`);
    const row = {
      title, status: 'ready' as const, pdf_storage_path: path, pdf_generated_at: new Date().toISOString(), page_count: pageCount,
      data: { scene_id: scene.id, pdf_storage_path: path, page_count: pageCount, ...(set === 'drawings' ? {} : { set }) },
    };
    const mine = supabase.from('moodboard_presentation_sheets').select('id')
      .eq('project_id', scene.project_id).eq('sheet_type', 'drawing_set').contains('data', { scene_id: scene.id });
    const { data: existing } = await (set === 'drawings' ? mine.is('data->>set', null) : mine.eq('data->>set', set)).limit(1);
    const prior = ((existing ?? []) as Array<{ id: string }>)[0];
    const { data, error } = prior
      ? await supabase.from('moodboard_presentation_sheets').update(row).eq('id', prior.id).select('id').single()
      : await supabase.from('moodboard_presentation_sheets').insert({ ...row, project_id: scene.project_id, sheet_type: 'drawing_set', created_by: auth.user?.id ?? null }).select('id').single();
    if (error || !data) throw new Error(`The drawings were uploaded but not saved to the project: ${error?.message ?? 'no row'}`);
    return { sheet_id: (data as { id: string }).id, title, project_id: scene.project_id, pdf_path: path };
  },

  /** A recorded walkthrough becomes a `generation_videos` row, so it joins the conversation's media like any generated video. */
  async saveWalkthroughVideo(scene: Pick<SceneRow, 'id' | 'workspace_id' | 'name'>, video: Blob): Promise<{ id: string; video_url: string }> {
    const ext = video.type.includes('mp4') ? 'mp4' : 'webm';
    const path = `${sceneFolder(scene)}/walkthroughs/${Date.now()}.${ext}`;
    await uploadTo(path, video, ext === 'mp4' ? 'video/mp4' : 'video/webm');
    const url = supabase.storage.from(SCENE_BUCKET).getPublicUrl(path).data.publicUrl;
    const { data: auth } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('generation_videos').insert({
      user_id: auth.user?.id, workspace_id: scene.workspace_id, source_image_url: url, video_url: url,
      prompt: `Walkthrough of ${scene.name}`.slice(0, 500), status: 'completed', model: 'scene-walkthrough', video_type: 'walkthrough',
      credits_used: 0, completed_at: new Date().toISOString(),
    }).select('id').single();
    if (error || !data) throw new Error(`The walkthrough was recorded but not saved: ${error?.message ?? 'no row'}`);
    return { id: (data as { id: string }).id, video_url: url };
  },

  /** A before/after clip made in the browser becomes a `generation_videos` row like any generated video. */
  async saveBeforeAfterVideo(workspaceId: string, afterUrl: string, video: Blob): Promise<{ id: string; video_url: string }> {
    const ext = video.type.includes('mp4') ? 'mp4' : 'webm';
    const path = `scene-studio/${workspaceId}/before-after/${Date.now()}.${ext}`;
    await uploadTo(path, video, ext === 'mp4' ? 'video/mp4' : 'video/webm');
    const url = publicUrl(path);
    const { data: auth } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('generation_videos').insert({
      user_id: auth.user?.id, workspace_id: workspaceId, source_image_url: afterUrl, video_url: url,
      prompt: 'Before and after', status: 'completed', model: 'before-after', video_type: 'before_after',
      credits_used: 0, completed_at: new Date().toISOString(),
    }).select('id').single();
    if (error || !data) throw new Error(`The video was made but not saved: ${error?.message ?? 'no row'}`);
    return { id: (data as { id: string }).id, video_url: url };
  },

  async saveRender(row: Omit<SceneRender, 'id' | 'created_at'>): Promise<SceneRender> {
    const { data, error } = await supabase.from('scene_renders').insert(row).select(RENDER_COLUMNS).single();
    if (error) throw new Error(`The render was made but could not be saved to the scene: ${error.message}`);
    return data as SceneRender;
  },

  async saveFidelity(renderId: string, fidelity: FidelityVerdict): Promise<void> {
    const { error } = await supabase.from('scene_renders').update({ fidelity }).eq('id', renderId);
    if (error) throw new Error(`The render check could not be saved: ${error.message}`);
  },

};

function pickObjectFields(o: Omit<SceneObject, 'id' | 'floor_plan_id' | 'removed_at'>) {
  return {
    room_id: o.room_id, kind: o.kind, label: o.label.trim().slice(0, 200) || 'Object', product_id: o.product_id,
    x_mm: Math.round(o.x_mm), y_mm: Math.round(o.y_mm), rotation_deg: Math.round(o.rotation_deg) % 360,
    width_mm: Math.max(1, Math.round(o.width_mm)), depth_mm: Math.max(1, Math.round(o.depth_mm)), height_mm: Math.max(1, Math.round(o.height_mm)), elevation_mm: Math.max(0, Math.round(o.elevation_mm)),
    size_source: o.size_source, colour_hex: o.colour_hex, source: o.source,
    level_index: o.level_index ?? 0,
    stair_shape: o.kind === 'stairs' ? o.stair_shape ?? null : null,
    stair_to_level: o.kind === 'stairs' ? o.stair_to_level ?? null : null,
    stair_going_mm: o.kind === 'stairs' ? o.stair_going_mm ?? null : null,
  };
}
