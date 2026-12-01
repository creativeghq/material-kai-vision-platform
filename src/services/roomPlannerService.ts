/** Room planner persistence (#321 M3, #259 Phase 1). */
import { supabase } from '@/integrations/supabase/client';
import { PRODUCT_IMAGE_SELECT, getProductImageUrl } from '@/utils/productMetadata';
import type { Tables } from '@/integrations/supabase/types';
import { modelPublicUrl } from '@/services/product3dService';
import { productMaterialMapsService } from '@/services/productMaterialMapsService';
import { tileFormatM, packCoverageM2, type SurfaceTexture } from '@/components/features/roomplanner/surfaceFormat';

/**
 * `Tables<'room_layouts'>` is generated from the database, and the committed `types.ts` is stale —
 * it predates `room_height_m` and `lighting_preset`. Regenerating needs a Supabase access token
 * this environment does not have, and doing it wholesale would also pull in unrelated schema from
 * work in flight. Declared here instead, narrowly, so the columns are typed where they are used.
 */
export type RoomLayout = Tables<'room_layouts'> & {
  /** Wall height, for surface area. Defaults to 2.7 m in SQL. */
  room_height_m: number;
  /** Which LIGHTING_PRESETS key lights the 3D view (#335). */
  lighting_preset: string;
  /**
   * The room of record this arrangement is OF (#378 N8). Null for a showroom layout and for the
   * public `/embed/planner`, where there is no project — which is why the column is nullable.
   */
  project_room_id: string | null;
  /**
   * THE dimensions, in metres. Read these, never `room_width_m` and friends.
   *
   * `project_rooms` measures in integer MILLIMETRES and this table in numeric METRES. A linked
   * layout takes the room's, converted once in SQL; an unlinked one keeps its own. Two stored
   * copies of one measurement is this codebase's oldest bug shape — resize the room and the plan
   * would quote last week's floor — so the resolution happens in `room_layouts_resolved` and the
   * surface areas read the same view.
   */
  effective_width_m: number;
  effective_depth_m: number;
  effective_height_m: number;
  /** 'room' when the measurement came from `project_rooms`, 'layout' when it is the plan's own. */
  dimension_source: 'room' | 'layout';
  project_id: string | null;
  room_name: string | null;
};

/** The six faces of a rectangular room. Fixed, because the area maths keys off them. */
export type SurfaceKey = 'floor' | 'ceiling' | 'wall_north' | 'wall_east' | 'wall_south' | 'wall_west';

export const SURFACE_KEYS: SurfaceKey[] = [
  'floor', 'ceiling', 'wall_north', 'wall_east', 'wall_south', 'wall_west',
];

export interface LayoutSurface {
  id: string;
  layout_id: string;
  surface: SurfaceKey;
  product_id: string;
  product_name: string | null;
  waste_pct: number;
  area_m2: number;
  /** Area plus waste — what actually gets ordered. */
  order_qty_m2: number;
}

/** A layout item with its footprint already resolved. Mirrors `room_layout_items_resolved`. */
export interface ResolvedLayoutItem {
  id: string;
  workspace_id: string;
  layout_id: string;
  product_id: string;
  x_m: number;
  y_m: number;
  rotation_deg: number;
  sort_order: number;
  footprint_width_m: number | null;
  footprint_depth_m: number | null;
  effective_width_m: number;
  effective_depth_m: number;
  /** Where the footprint came from — so the UI can say "measured" rather than imply precision. */
  footprint_source: 'override' | 'model' | 'product' | 'default';
  product_name: string;
}

export type { SurfaceTexture } from '@/components/features/roomplanner/surfaceFormat';

export const roomPlannerService = {
  async listLayouts(workspaceId: string): Promise<RoomLayout[]> {
    const { data, error } = await supabase
      // The RESOLVED view, so the dimensions a plan is drawn at are the same ones its surface
      // areas are ordered against (#378 N8). Reading the base table here would reintroduce the
      // split the link exists to close.
      .from('room_layouts_resolved' as never)
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return data ?? [];
  },

  /**
   * The room's surfaces with their DERIVED area (#341).
   *
   * A tile has no footprint — you apply it to a surface rather than placing it — so half the
   * catalogue could not go on a plan at all until these existed. Area comes from the view, never
   * from here: it is a function of the room dimensions and a copy would quote last week's floor
   * after a resize.
   */
  async listSurfaces(layoutId: string): Promise<LayoutSurface[]> {
    const { data, error } = await supabase
      .from('room_layout_surfaces_resolved')
      .select('*')
      .eq('layout_id', layoutId);
    if (error) throw error;
    return (data ?? []) as LayoutSurface[];
  },

  /** Apply a product to a surface, or clear it by passing null. */
  async setSurface(
    workspaceId: string,
    layoutId: string,
    surface: SurfaceKey,
    productId: string | null,
  ): Promise<void> {
    if (!productId) {
      const { error } = await supabase
        .from('room_layout_surfaces')
        .delete()
        .eq('layout_id', layoutId)
        .eq('surface', surface);
      if (error) throw error;
      return;
    }
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from('room_layout_surfaces')
      .upsert(
        {
          workspace_id: workspaceId,
          layout_id: layoutId,
          surface,
          product_id: productId,
          created_by: auth.user?.id ?? null,
        },
        { onConflict: 'layout_id,surface' },
      );
    if (error) throw error;
  },

  /**
   * Turn this plan into quote lines (#341).
   *
   * The whole derivation is one SQL statement: prices are read and FROZEN onto the lines together,
   * repeats collapse into one line with a quantity, and a layout from another workspace is refused.
   * Nothing is priced here — this call formats the answer it gets back.
   */
  async addToQuote(layoutId: string, quoteId: string): Promise<{
    lines_added: number;
    lines_without_price: number;
  }> {
    const { data, error } = await supabase.rpc('add_layout_to_quote', {
      p_quote_id: quoteId,
      p_layout_id: layoutId,
    });
    if (error) throw error;
    return data as never;
  },

  /** Open quotes this plan could be added to — the workspace's, newest first. */
  async openQuotes(workspaceId: string): Promise<Array<{ id: string; name: string }>> {
    const { data, error } = await supabase
      .from('quotes')
      .select('id, name, status')
      .eq('workspace_id', workspaceId)
      .in('status', ['draft', 'pending', 'sent'])
      .order('updated_at', { ascending: false })
      .limit(25);
    if (error) throw error;
    return (data ?? []).map((q: { id: string; name: string | null }) => ({
      id: q.id,
      name: q.name ?? 'Untitled quote',
    }));
  },

  /**
   * Attach the plan to a room of record, or detach it (#378 N8).
   *
   * The room's mm become the source of the dimensions from that moment — nothing is copied, so
   * there is nothing to keep in step.
   */
  async setProjectRoom(layoutId: string, projectRoomId: string | null): Promise<void> {
    const { error } = await supabase
      .from('room_layouts')
      .update({ project_room_id: projectRoomId, updated_at: new Date().toISOString() } as never)
      .eq('id', layoutId);
    if (error) throw error;
  },

  /** Rooms of record a plan can be attached to, newest project first. */
  async listAttachableRooms(workspaceId: string): Promise<Array<{ id: string; label: string }>> {
    const { data, error } = await supabase
      .from('project_rooms')
      .select('id, name, projects!inner(name, workspace_id)')
      .eq('projects.workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    return (data ?? []).map((r) => {
      const row = r as { id: string; name: string | null; projects?: { name: string | null } | { name: string | null }[] };
      const proj = Array.isArray(row.projects) ? row.projects[0] : row.projects;
      return { id: row.id, label: `${proj?.name ?? 'Project'} · ${row.name ?? 'Room'}` };
    });
  },

  async createLayout(workspaceId: string, name: string): Promise<RoomLayout> {
    const { data: auth } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('room_layouts')
      .insert({ workspace_id: workspaceId, name: name.trim() || 'Untitled room', created_by: auth.user?.id ?? null })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async updateLayout(
    id: string,
    patch: Partial<Pick<RoomLayout, 'name' | 'room_width_m' | 'room_depth_m' | 'notes' | 'room_height_m' | 'lighting_preset'>>,
  ): Promise<void> {
    const { error } = await supabase
      .from('room_layouts')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
  },

  async deleteLayout(id: string): Promise<void> {
    const { error } = await supabase.from('room_layouts').delete().eq('id', id);
    if (error) throw error;
  },

  /** Items with derived footprints. Read path is the view, always. */
  async listItems(layoutId: string): Promise<ResolvedLayoutItem[]> {
    const { data, error } = await supabase
      .from('room_layout_items_resolved' as never)
      .select('*')
      .eq('layout_id', layoutId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as unknown as ResolvedLayoutItem[];
  },

  /**
   * Model URLs for the products in a layout, keyed by product_id (#259 Phase 2).
   *
   * One query for the whole room rather than one per item — a 20-piece layout would otherwise open
   * 20 round trips before the first frame. Only glb/gltf: usdz is the iOS AR format and cannot be
   * rendered in a WebGL canvas.
   */
  async modelUrlsForProducts(workspaceId: string, productIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (productIds.length === 0) return out;
    const { data, error } = await supabase
      .from('product_3d_models')
      .select('product_id, format, storage_bucket, storage_path, updated_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'ready')
      .in('format', ['glb', 'gltf'])
      .in('product_id', [...new Set(productIds)]);
    if (error) throw error;
    for (const row of data ?? []) {
      // Prefer glb when a product has both — it is the format the rest of the platform renders,
      // so its measurements are the ones a user has actually seen.
      if (out.has(row.product_id) && row.format !== 'glb') continue;
      out.set(row.product_id, modelPublicUrl(row));
    }
    return out;
  },

  /**
   * Product image per product id, for the plan's thumbnails (#259 item 1).
   *
   * Uses the CANONICAL accessor rather than reading a metadata key: "which image represents this
   * product" is decided by `image_product_associations.overall_score`, and picking a different one
   * here would draw a different photo on the plan than the catalogue shows for the same item.
   *
   * One query for the whole layout, like the model URLs above.
   */
  async imageUrlsForProducts(workspaceId: string, productIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = [...new Set(productIds.filter(Boolean))];
    if (ids.length === 0) return out;
    const { data, error } = await supabase
      .from('products')
      .select(`id, metadata, ${PRODUCT_IMAGE_SELECT}`)
      .eq('workspace_id', workspaceId)
      .in('id', ids);
    if (error) throw error;
    for (const row of data ?? []) {
      const url = getProductImageUrl(row);
      if (url) out.set((row as { id: string }).id, url);
    }
    return out;
  },

  /**
   * The texture and format for each surface product (#404 Phase 0.4): the selected tileable
   * albedo when one exists, else the product photo, else none — and the format either way.
   * Throws on either read failing; a caller that swallowed that would show flat colours as fact.
   */
  async surfaceTexturesForProducts(workspaceId: string | null, productIds: string[]): Promise<Map<string, SurfaceTexture>> {
    const out = new Map<string, SurfaceTexture>();
    const ids = [...new Set(productIds.filter(Boolean))];
    if (ids.length === 0) return out;
    let productsQuery = supabase
      .from('products')
      .select(`id, attributes, metadata, ${PRODUCT_IMAGE_SELECT}`)
      .in('id', ids);
    if (workspaceId) productsQuery = productsQuery.eq('workspace_id', workspaceId);
    const [productsRes, albedoByProduct] = await Promise.all([
      productsQuery,
      productMaterialMapsService.selectedAlbedoByProduct(ids),
    ]);
    if (productsRes.error) throw productsRes.error;
    for (const row of productsRes.data ?? []) {
      const id = (row as { id: string }).id;
      const albedo = albedoByProduct.get(id) ?? null;
      const photo = albedo ? null : getProductImageUrl(row);
      const fmt = tileFormatM(row as { attributes?: unknown; metadata?: unknown });
      out.set(id, {
        url: albedo ?? photo,
        source: albedo ? 'albedo' : photo ? 'photo' : 'none',
        ...fmt,
        packM2: packCoverageM2(
          row as { attributes?: unknown; metadata?: unknown },
          fmt.tileWidthM * fmt.tileLengthM,
        ),
      });
    }
    return out;
  },

  async addItem(
    workspaceId: string,
    layoutId: string,
    productId: string,
    at: { xM: number; yM: number },
    sortOrder: number,
  ): Promise<void> {
    const { error } = await supabase.from('room_layout_items').insert({
      workspace_id: workspaceId,
      layout_id: layoutId,
      product_id: productId,
      x_m: at.xM,
      y_m: at.yM,
      sort_order: sortOrder,
    });
    if (error) throw error;
  },

  /** Position/rotation only — the footprint is not ours to write unless it is an explicit override. */
  async moveItem(id: string, at: { xM: number; yM: number; rotationDeg?: number }): Promise<void> {
    const { error } = await supabase
      .from('room_layout_items')
      .update({
        x_m: at.xM,
        y_m: at.yM,
        ...(at.rotationDeg !== undefined ? { rotation_deg: at.rotationDeg } : {}),
      })
      .eq('id', id);
    if (error) throw error;
  },

  async removeItem(id: string): Promise<void> {
    const { error } = await supabase.from('room_layout_items').delete().eq('id', id);
    if (error) throw error;
  },
};
