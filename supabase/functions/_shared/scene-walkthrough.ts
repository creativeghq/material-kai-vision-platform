/** The public walkthrough of one 3D room (client view and property listing): projected by hand, nothing priced. */
import type { DbClient } from './supabase-client.ts';
import { rendersForLook } from './sceneClientLook.generated.ts';

const SCENE_MODEL_BUCKET = 'generation-images';
const LIBRARY_EMBED = 'library_asset_id, library_asset:scene_library_assets(id, label, source, source_url, license, authors, storage_bucket, albedo_path, normal_path, roughness_path, tile_mm)';

/** A row's stored CC0 library material, in the shape the scene draws (LibraryLook in src/lib/scene/sceneSurfaces.ts). */
function withLibrary(supabase: DbClient, row: any) {
  const { library_asset: a, ...rest } = row;
  const url = (p: string | null) => (p ? supabase.storage.from(a.storage_bucket).getPublicUrl(p).data.publicUrl : null);
  return {
    ...rest,
    library: a?.albedo_path ? {
      id: a.id, label: a.label, source: a.source, sourceUrl: a.source_url, license: a.license, authors: a.authors ?? [],
      albedoUrl: url(a.albedo_path), normalUrl: url(a.normal_path), roughnessUrl: url(a.roughness_path), tileM: a.tile_mm ? a.tile_mm / 1000 : null,
    } : null,
  };
}

/** Null when the room does not exist or is not in `workspaceId`; `withChoices` only where the visitor can send them back; `clientView` adds the room photo the design was read from. */
export async function buildSceneWalkthrough(supabase: DbClient, fp: string, workspaceId: string | null, withChoices = false, clientView = false): Promise<unknown> {
  const { data: plan } = await supabase.from('floor_plans')
    .select('id, name, workspace_id, default_wall_height_mm, cabinet_hardware, client_look, site_outline, source_kind, source_storage_path').eq('id', fp).maybeSingle();
  if (!plan) return null;
  if (!workspaceId || plan.workspace_id !== workspaceId) {
    console.error(`[scene-walkthrough] floor_plan ${fp} is not in the expected workspace, withheld`);
    return null;
  }
  const [rooms, walls, openings, objects, surfaces, finishes, light, renders, levels, roofs, facades, views, choices] = await Promise.all([
    supabase.from('floor_plan_rooms').select('id, name, outline, height_mm, walk_order, level_index, floor_void, outdoor_kind').eq('floor_plan_id', fp).order('walk_order'),
    supabase.from('floor_plan_walls').select('id, x1_mm, y1_mm, x2_mm, y2_mm, thickness_mm, height_mm, level_index, wall_kind').eq('floor_plan_id', fp),
    supabase.from('floor_plan_openings').select('id, wall_id, kind, offset_mm, width_mm, sill_mm, head_mm').eq('floor_plan_id', fp),
    supabase.from('floor_plan_objects')
      .select('id, room_id, kind, label, product_id, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, colour_hex, kitchen_layout, model_status, model_storage_path, model_finish, library_asset_id, level_index, stair_shape, stair_to_level, stair_going_mm, library_model:scene_library_assets(label, main_hex, license, authors, source_url)')
      .eq('floor_plan_id', fp).is('removed_at', null),
    supabase.from('floor_plan_surfaces')
      .select(`id, room_id, surface, wall_id, band_from_mm, band_to_mm, zone_key, zone_u0_mm, zone_u1_mm, zone_v0_mm, zone_v1_mm, product_id, colour_hex, ${LIBRARY_EMBED}`)
      .eq('floor_plan_id', fp),
    supabase.from('floor_plan_object_finishes').select(`id, object_id, slot, product_id, colour_hex, ${LIBRARY_EMBED}`).eq('floor_plan_id', fp),
    supabase.from('scene_lightmaps').select('storage_path, intensity, atlas_sig, home_sig, room_gain, atlas_layout, sun_scale').eq('floor_plan_id', fp).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('scene_renders').select('image_url, camera, source, room_sig, created_at').eq('floor_plan_id', fp).eq('kind', 'full').order('created_at', { ascending: false }).limit(24),
    supabase.from('floor_plan_levels').select('level_index, name, elevation_mm, height_mm').eq('floor_plan_id', fp),
    supabase.from('floor_plan_roofs').select('id, level_index, shape, pitch_deg, overhang_mm, ridge_axis, parapet_mm, outline, product_id, colour_hex').eq('floor_plan_id', fp),
    supabase.from('floor_plan_facades').select('id, wall_id, product_id, colour_hex').eq('floor_plan_id', fp),
    supabase.from('floor_plan_views').select('id, name, caption, sort_order, camera, panorama_path, panorama_sig').eq('floor_plan_id', fp).order('sort_order').order('created_at'),
    withChoices
      ? supabase.from('floor_plan_choices').select('id, object_id, slot, room_id, surface, layout, label, product_id, colour_hex, decor_brand, decor_code, decor_name, decor_sheet_mm, price_delta, currency').eq('floor_plan_id', fp).order('created_at')
      : { data: [] },
  ]);
  const productIds = [...new Set([
    ...((objects.data ?? []) as any[]).map((o) => o.product_id),
    ...((surfaces.data ?? []) as any[]).map((sf) => sf.product_id),
    ...((finishes.data ?? []) as any[]).map((f) => f.product_id),
    ...((roofs.data ?? []) as any[]).map((r) => r.product_id),
    ...((facades.data ?? []) as any[]).map((f) => f.product_id),
    ...((choices.data ?? []) as any[]).map((c) => c.product_id),
  ].filter(Boolean))];
  const products: Record<string, unknown> = {};
  const productModel = new Map<string, string>();
  if (productIds.length) {
    const { data: sized } = await supabase.rpc('product_scene_fit', { p_ids: productIds });
    const fit = ((sized ?? []) as any[]);
    const sizeOf = new Map(fit.filter((r) => r.width_mm && r.depth_mm && r.height_mm).map((r) => [r.product_id, { width_mm: Number(r.width_mm), depth_mm: Number(r.depth_mm), height_mm: Number(r.height_mm) }]));
    for (const r of fit) if (r.model_bucket && r.model_path) productModel.set(r.product_id, supabase.storage.from(r.model_bucket).getPublicUrl(r.model_path).data.publicUrl);
    const { data: prows } = await supabase.from('products')
      .select('id, name, workspace_id, attributes, metadata, image_product_associations(overall_score, document_images(image_url, shot_type)), product_material_maps(storage_bucket, albedo_path, normal_path, roughness_path, is_selected, option_value_id), product_colour_textures(colour_hex, storage_bucket, albedo_path, covers_mm)')
      .in('id', productIds);
    const FORMAT_ATTRS = ['width_mm', 'length_mm', 'roll_width_mm', 'roll_length_m', 'plank_width_mm', 'plank_length_mm', 'slab_size'];
    const FORMAT_META = [...FORMAT_ATTRS, 'dimensions', 'available_sizes', 'dimensions_cm_from_vision', 'decor_repeat_mm'];
    const colourOptionsOf = (meta: unknown) => {
      const raw = (meta as { colour_options?: unknown } | null)?.colour_options;
      return Array.isArray(raw) ? raw.map((o: any) => ({ hex: o?.hex ?? null, name: o?.name ?? null, swatch_url: o?.swatch_url ?? null })) : [];
    };
    const pick = (src: unknown, keys: string[]) => {
      const o = (src && typeof src === 'object' ? src : {}) as Record<string, unknown>;
      return Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));
    };
    const shotRank = (a: any) => ({ swatch: 0, scene: 2 } as Record<string, number>)[a.document_images?.shot_type ?? ''] ?? 1;
    for (const p of (prows ?? []) as any[]) {
      if (p.workspace_id !== workspaceId) continue;
      const imgs = ((p.image_product_associations ?? []) as any[])
        .sort((a, b) => shotRank(a) - shotRank(b) || (b.overall_score ?? 0) - (a.overall_score ?? 0))
        .map((a) => a.document_images?.image_url).filter(Boolean);
      const m = ((p.product_material_maps ?? []) as any[]).find((x) => x.is_selected && !x.option_value_id);
      const url = (path: string | null | undefined) => (path && m ? supabase.storage.from(m.storage_bucket || 'generation-images').getPublicUrl(path).data.publicUrl : null);
      products[p.id] = {
        id: p.id, name: p.name, imageUrl: imgs[0] ?? null,
        albedoUrl: url(m?.albedo_path), normalUrl: url(m?.normal_path), roughnessUrl: url(m?.roughness_path),
        colourTextures: Object.fromEntries(((p.product_colour_textures ?? []) as any[]).map((c) => [c.colour_hex, { url: supabase.storage.from(c.storage_bucket).getPublicUrl(c.albedo_path).data.publicUrl, coversM: c.covers_mm / 1000 }])),
        attributes: pick(p.attributes, FORMAT_ATTRS),
        metadata: { ...pick(p.metadata, FORMAT_META), colour_options: colourOptionsOf(p.metadata) },
        statedSizeMm: sizeOf.get(p.id) ?? null,
      };
    }
  }
  const pictures = rendersForLook(plan.client_look, (renders.data ?? []) as any[]);
  const render = pictures[0] ?? null;
  return {
    name: plan.name,
    ...(clientView ? {
      floor_plan_id: plan.id,
      source_photo_url: plan.source_kind === 'photo' && plan.source_storage_path ? supabase.storage.from(SCENE_MODEL_BUCKET).getPublicUrl(plan.source_storage_path).data.publicUrl : null,
    } : {}),
    default_wall_height_mm: plan.default_wall_height_mm,
    cabinet_hardware: plan.cabinet_hardware,
    levels: ((levels.data ?? []) as any[]).map((l) => ({ id: null, ...l })),
    rooms: rooms.data ?? [],
    views: ((views.data ?? []) as any[]).map(({ panorama_path, panorama_sig, ...v }) => ({
      ...v,
      panorama: panorama_path && panorama_sig ? { url: supabase.storage.from(SCENE_MODEL_BUCKET).getPublicUrl(panorama_path).data.publicUrl, sig: panorama_sig } : null,
    })),
    site_outline: plan.site_outline ?? null,
    roofs: ((roofs.data ?? []) as any[]).map((r) => ({ ...r, pitch_deg: Number(r.pitch_deg), product_id: r.product_id && products[r.product_id] ? r.product_id : null })),
    facades: ((facades.data ?? []) as any[]).map((f) => ({ ...f, product_id: f.product_id && products[f.product_id] ? f.product_id : null })),
    walls: walls.data ?? [],
    openings: openings.data ?? [],
    objects: ((objects.data ?? []) as any[]).map(({ model_status, model_storage_path, ...o }) => ({
      ...o,
      product_id: o.product_id && products[o.product_id] ? o.product_id : null,
      model_url: model_status === 'ready' && model_storage_path
        ? supabase.storage.from(SCENE_MODEL_BUCKET).getPublicUrl(model_storage_path).data.publicUrl
        : (o.product_id && products[o.product_id] ? productModel.get(o.product_id) ?? null : null),
    })),
    surfaces: ((surfaces.data ?? []) as any[]).map((r) => withLibrary(supabase, r)),
    finishes: ((finishes.data ?? []) as any[]).map((r) => withLibrary(supabase, r)),
    choices: ((choices.data ?? []) as any[]).filter((c) => !c.product_id || products[c.product_id])
      .map((c) => ({ ...c, price_delta: c.price_delta == null ? null : Number(c.price_delta) })),
    products,
    render: render ? { image_url: render.image_url, camera: render.camera } : null,
    renders: pictures.map((r) => ({ image_url: r.image_url, camera: r.camera, source: r.source, sig: r.room_sig, from_photo: r.camera?.from_photo === true })),
    lightmap: light.data ? {
      url: supabase.storage.from(SCENE_MODEL_BUCKET).getPublicUrl((light.data as any).storage_path).data.publicUrl,
      intensity: Number((light.data as any).intensity), atlas_sig: (light.data as any).atlas_sig, home_sig: (light.data as any).home_sig, room_gain: (light.data as any).room_gain ?? {}, sun_scale: (light.data as any).sun_scale == null ? null : Number((light.data as any).sun_scale),
      atlas_layout: (light.data as any).atlas_layout ?? null,
    } : null,
  };
}
