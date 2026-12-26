import { supabase } from '@/integrations/supabase/client';
import type { MoodBoard, MoodBoardItem } from '@/types/materials';
import { flowEventService } from '@/services/flows/flowEventService';
import { getProductName } from '@/utils/productMetadata';
import { moodboardPath, generationPathFromUrl } from '@/utils/storagePaths';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { productDetailService, type ProductDetail } from '@/services/productDetailService';

type MoodboardMaterial = { id: string; name?: string; category_id?: string; properties?: any; metadata?: any };

async function loadMaterials(ids: Array<string | null | undefined>): Promise<Map<string, MoodboardMaterial>> {
  const details = await productDetailService.fetchMany(ids).catch((e) => {
    console.error('[moodboardAPI] get_product_details failed - materials unknown:', e);
    return new Map<string, ProductDetail>();
  });
  const out = new Map<string, MoodboardMaterial>();
  for (const d of details.values()) {
    out.set(d.id, {
      id: d.id,
      name: d.name,
      category_id: (d as any).category_id ?? undefined,
      properties: (d as any).properties ?? {},
      metadata: (d as any).metadata ?? {},
    });
  }
  return out;
}

export interface CreateMoodBoardData {
  title: string;
  description?: string;
  is_public?: boolean;
  view_preference?: 'grid' | 'list';
  project_id?: string | null;
  room_id?: string | null;
}

export interface UpdateMoodBoardData {
  title?: string;
  description?: string;
  is_public?: boolean;
  view_preference?: 'grid' | 'list';
}

export interface AddMoodBoardItemData {
  moodboard_id: string;
  material_id?: string | null;
  notes?: string;
  position?: number;
  media_url?: string;
  media_type?: 'image' | 'video';
  media_title?: string;
}

class MoodBoardAPI {
  // Get all moodboards for the current user, with preview images for each
  async getUserMoodBoards(): Promise<MoodBoard[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data, error } = await supabase
      .from('moodboards')
      .select(`
        *,
        moodboard_items(
          id,
          material_id,
          position,
          notes,
          added_at,
          media_url,
          media_type
        )
      `)
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false });

    if (error) throw error;

    const materials = await loadMaterials(
      (data || []).flatMap((b: any) => (b.moodboard_items || []).map((i: any) => i.material_id)),
    );
    for (const board of (data || []) as any[]) {
      for (const item of board.moodboard_items || []) {
        item.material = item.material_id ? materials.get(item.material_id) ?? null : null;
      }
    }

    // Batch fetch preview images for the first 4 items of each moodboard
    const allProductIds = new Set<string>();
    for (const board of data || []) {
      for (const item of (board.moodboard_items || []).slice(0, 4)) {
        if (item.material_id) allProductIds.add(item.material_id);
      }
    }

    const productImageMap: Record<string, string> = {};
    if (allProductIds.size > 0) {
      const { data: imageRelations } = await supabase
        .from('image_product_associations')
        .select('product_id, overall_score, image:document_images(image_url)')
        .in('product_id', [...allProductIds])
        .order('overall_score', { ascending: false });

      if (imageRelations) {
        for (const rel of imageRelations) {
          const imgData = rel.image as any;
          if (!productImageMap[rel.product_id] && imgData?.image_url) {
            productImageMap[rel.product_id] = imgData.image_url;
          }
        }
      }
    }

    return (data || []).map((board: any) => {
      const rawItems: Array<{
        id: string;
        material_id: string;
        position: number;
        notes?: string;
        added_at: string;
        media_url?: string | null;
        media_type?: 'image' | 'video' | null;
        material?: { id: string; name?: string; category_id?: string; properties?: any; metadata?: any } | null;
      }> = (board.moodboard_items || []).sort(
        (a: any, b: any) => (a.position ?? 0) - (b.position ?? 0),
      );

      const items: MoodBoardItem[] = rawItems.map(item => ({
        id: item.id,
        moodboard_id: board.id,
        material_id: item.material_id,
        notes: item.notes,
        position: item.position ?? 0,
        added_at: item.added_at,
        media_url: item.media_url ?? undefined,
        media_type: item.media_type ?? undefined,
        material: item.material
          ? {
              id: item.material.id,
              name: getProductName(item.material),
              category:
                item.material.metadata?.category ||
                item.material.metadata?.material_category ||
                item.material.category_id ||
                'Uncategorized',
              thumbnail_url: productImageMap[item.material.id] || undefined,
              properties: item.material.properties || {},
              metadata: item.material.metadata || {},
            }
          : {
              id: item.material_id,
              name: 'Unnamed Product',
              category: 'Uncategorized',
              thumbnail_url: productImageMap[item.material_id] || undefined,
              properties: {},
            },
      }));

      return {
        id: board.id,
        userId: board.user_id,
        title: board.title,
        description: board.description,
        isPublic: board.is_public,
        items,
        createdAt: new Date(board.created_at),
        updatedAt: new Date(board.updated_at),
        status: board.status ?? 'active',
        deletionScheduledAt: board.deletion_scheduled_at ?? null,
      };
    });
  }

  /** Cancel a scheduled dormancy deletion — clears the warning/deletion markers and touches the
   *  board so the idle clock restarts. The in-app "Keep active" rescue for an at-risk board. */
  async keepActive(id: string): Promise<void> {
    const { error } = await supabase
      .from('moodboards')
      .update({ dormancy_warned_at: null, dormancy_reminder_at: null, deletion_scheduled_at: null, updated_at: new Date().toISOString() } as any)
      .eq('id', id);
    if (error) throw error;
  }

  /**
   * Revoke every outstanding public link by giving the board a new address (#360 CB-15).
   *
   * Owner-only, enforced in SQL. Returns the new token so the caller can show the new link
   * without re-reading a row it just changed.
   */
  async rotatePublicShareToken(id: string): Promise<string> {
    const { data, error } = await (supabase as any)
      .rpc('rotate_moodboard_share_token', { p_moodboard_id: id });
    if (error) throw error;
    return String(data);
  }

  /** The board's share ADDRESS, minted on first share so every link sent is revocable. */
  async ensureShareToken(id: string): Promise<string> {
    const { data, error } = await (supabase as any)
      .rpc('ensure_moodboard_share_token', { p_moodboard_id: id });
    if (error) throw error;
    return String(data);
  }

  /**
   * The anonymous visitor's read, by share token or (legacy, only until the board is given a
   * token) by id. `moodboards` has no anon SELECT policy, so a direct query returned "not found"
   * to every visitor but the owner. The SQL delegates the token half to
   * `moodboard_by_share_token`, which already owns the expiry rule.
   */
  async getPublicMoodBoard(key: string): Promise<{
    board: {
      id: string; title: string; description: string | null; is_public: boolean;
      created_at: string;
      /** Answered from the caller's own JWT. The owner's id is never handed to a viewer. */
      viewer_is_owner: boolean;
    };
    items: unknown[];
  } | null> {
    const { data, error } = await (supabase as any).rpc('get_public_moodboard', { p_key: key });
    if (error) throw error;
    return (data as any) ?? null;
  }

  // Get a specific moodboard by ID
  async getMoodBoard(id: string): Promise<MoodBoard | null> {
    const { data, error } = await supabase
      .from('moodboards')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;

    return {
      id: data.id,
      userId: data.user_id,
      title: data.title,
      description: data.description,
      isPublic: data.is_public,
      items: [], // Will be loaded separately
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
      projectId: (data as any).project_id ?? null,
      roomId: (data as any).room_id ?? null,
      status: (data as any).status ?? 'active',
      deletionScheduledAt: (data as any).deletion_scheduled_at ?? null,
      publicShareToken: (data as any).public_share_token ?? null,
    };
  }

  // Create a new moodboard
  async createMoodBoard(data: CreateMoodBoardData): Promise<MoodBoard> {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const { data: result, error } = await supabase
      .from('moodboards')
      .insert({
        user_id: user.id,
        title: data.title,
        description: data.description,
        is_public: data.is_public ?? false,
        view_preference: data.view_preference ?? 'grid',
        project_id: data.project_id ?? null,
        room_id: data.room_id ?? null,
      } as any)
      .select()
      .single();

    if (error) throw error;

    flowEventService.emit('moodboard_created', {
      moodboard_id: result.id,
      title: result.title,
      user_id: user.id,
      // Moodboards are user-scoped (no workspace_id column), so resolve the user's active workspace
      // — without it flow-engine matches only is_global flows and a tenant's own automation never fires.
      workspace_id: getActiveWorkspaceId(user.id),
    });

    return {
      id: result.id,
      userId: result.user_id,
      title: result.title,
      description: result.description,
      isPublic: result.is_public,
      items: [],
      createdAt: new Date(result.created_at),
      updatedAt: new Date(result.updated_at),
      projectId: (result as any).project_id ?? null,
      roomId: (result as any).room_id ?? null,
    };
  }

  // Update a moodboard
  async updateMoodBoard(
    id: string,
    data: UpdateMoodBoardData,
  ): Promise<MoodBoard> {
    const { data: result, error } = await supabase
      .from('moodboards')
      .update(data)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    if (data.is_public === true) {
      flowEventService.emit('moodboard_shared', {
        moodboard_id: result.id,
        title: result.title,
        shared_by: result.user_id,
        workspace_id: getActiveWorkspaceId(result.user_id),
      });
    }

    return {
      id: result.id,
      userId: result.user_id,
      title: result.title,
      description: result.description,
      isPublic: result.is_public,
      items: [],
      createdAt: new Date(result.created_at),
      updatedAt: new Date(result.updated_at),
      projectId: (result as any).project_id ?? null,
      roomId: (result as any).room_id ?? null,
    };
  }

  /**
   * Mark a moodboard completed (or reopen it). Completing it is a lifecycle flag
   * only — items and sheets are untouched — but it lets the daily storage-retention
   * sweep purge the moodboard's regenerable sheet PDFs (which rebuild on open),
   * so a finished board stops holding storage. Reopening clears the flag.
   */
  async setMoodBoardStatus(id: string, status: 'active' | 'completed'): Promise<void> {
    const { error } = await supabase
      .from('moodboards')
      .update({
        status,
        completed_at: status === 'completed' ? new Date().toISOString() : null,
      } as never)
      .eq('id', id);
    if (error) throw error;
  }

  // Delete a moodboard
  // FKs on moodboard_items.moodboard_id and moodboard_presentation_sheets.moodboard_id
  // are ON DELETE CASCADE, so every child row is removed in one transaction.
  // Storage files (moodboard images in generation-images, sheet PDFs in pdf-documents)
  // are NOT deleted synchronously — there is no AFTER DELETE storage trigger.
  async deleteMoodBoard(id: string): Promise<void> {
    const { error } = await supabase.from('moodboards').delete().eq('id', id);

    if (error) throw error;
  }

  // Get items in a moodboard
  async getMoodBoardItems(moodboardId: string): Promise<MoodBoardItem[]> {
    const { data: rawItems, error } = await supabase
      .from('moodboard_items')
      .select('*')
      .eq('moodboard_id', moodboardId)
      .order('position', { ascending: true });

    if (error) throw error;
    const data = (rawItems || []) as any[];

    const materials = await loadMaterials(data.map((i: any) => i.material_id));
    for (const item of data) {
      item.material = item.material_id ? materials.get(item.material_id) ?? null : null;
    }

    // Get product IDs to fetch images
    const productIds = (data || [])
      .map(item => item.material?.id)
      .filter((id): id is string => !!id);

    // Fetch best image for each product via image_product_associations
    const productImageMap: Record<string, string> = {};
    if (productIds.length > 0) {
      const { data: imageRelations } = await supabase
        .from('image_product_associations')
        .select('product_id, overall_score, image:document_images(image_url)')
        .in('product_id', productIds)
        .order('overall_score', { ascending: false });

      if (imageRelations) {
        for (const rel of imageRelations) {
          const imgData = rel.image as any;
          if (!productImageMap[rel.product_id] && imgData?.image_url) {
            productImageMap[rel.product_id] = imgData.image_url;
          }
        }
      }
    }

    // Transform data to include thumbnail_url
    return (data || []).map(item => ({
      ...item,
      material: item.material ? {
        ...item.material,
        name: getProductName(item.material),
        category:
          item.material.metadata?.category ||
          item.material.metadata?.material_category ||
          item.material.category_id ||
          'Uncategorized',
        thumbnail_url: productImageMap[item.material.id] || null,
      } : null,
    }));
  }

  // Add material to moodboard
  async addMoodBoardItem(itemData: AddMoodBoardItemData): Promise<MoodBoardItem> {
    // Get the next position
    const { data: existingItems } = await supabase
      .from('moodboard_items')
      .select('position')
      .eq('moodboard_id', itemData.moodboard_id)
      .order('position', { ascending: false })
      .limit(1);

    const nextPosition =
      itemData.position ?? (existingItems?.[0]?.position ?? -1) + 1;

    const { data: rawResult, error } = await supabase
      .from('moodboard_items')
      .insert({
        moodboard_id: itemData.moodboard_id,
        material_id: itemData.material_id ?? null,
        notes: itemData.notes,
        position: nextPosition,
        ...(itemData.media_url ? { media_url: itemData.media_url } : {}),
        ...(itemData.media_type ? { media_type: itemData.media_type } : {}),
        ...(itemData.media_title ? { media_title: itemData.media_title } : {}),
      })
      .select('*')
      .single();

    if (error) throw error;
    const result = rawResult as any;
    result.material = result.material_id
      ? (await loadMaterials([result.material_id])).get(result.material_id) ?? null
      : null;

    // Fetch best image for the product via image_product_associations
    let thumbnail_url: string | null = null;
    if (result.material?.id) {
      const { data: imageRelations } = await supabase
        .from('image_product_associations')
        .select('image:document_images(image_url)')
        .eq('product_id', result.material.id)
        .order('overall_score', { ascending: false })
        .limit(1);

      if (imageRelations && imageRelations.length > 0) {
        const imgData = imageRelations[0].image as any;
        thumbnail_url = imgData?.image_url || null;
      }
    }

    flowEventService.emit('moodboard_item_added', {
      moodboard_id: itemData.moodboard_id,
      item_id: result.id,
      product_id: itemData.material_id,
    });

    // Transform to include thumbnail_url
    return {
      ...result,
      material: result.material ? {
        ...result.material,
        name: getProductName(result.material),
        category:
          result.material.metadata?.category ||
          result.material.metadata?.material_category ||
          result.material.category_id ||
          'Uncategorized',
        thumbnail_url,
      } : null,
    };
  }

  // Add chat-generated/attached media to a moodboard (copy-on-promote).
  // Chat media lives under the per-session prefix
  // `generation-images/u/{user_id}/sessions/{conversation_id}/...`, which is
  // prefix-deleted when the originating chat is deleted. To make the image
  // survive that, we COPY the bytes into a moodboard-owned folder
  // (`u/{user_id}/moodboards/{moodboard_id}/...
  async addMediaFromChat(params: {
    moodboard_id: string;
    source_url: string;
    media_type: 'image' | 'video';
    media_title?: string;
    notes?: string;
  }): Promise<MoodBoardItem> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    let mediaUrl = params.source_url;
    const srcPath = generationPathFromUrl(params.source_url);
    // Only copy real generation-images objects that aren't already moodboard-owned.
    if (srcPath && !srcPath.startsWith(`u/${user.id}/moodboards/`)) {
      const ext = srcPath.split('.').pop()?.split('?')[0] || 'jpg';
      const itemId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
      const destPath = moodboardPath(user.id, params.moodboard_id, `${itemId}.${ext}`);
      const { error: copyErr } = await supabase.storage
        .from('generation-images')
        .copy(srcPath, destPath);
      if (!copyErr) {
        mediaUrl = supabase.storage.from('generation-images').getPublicUrl(destPath).data.publicUrl;
      }
      // Best-effort: if the copy fails we keep the original URL. The orphan cron
      // still protects it while the source chat is alive.
    }

    return this.addMoodBoardItem({
      moodboard_id: params.moodboard_id,
      material_id: null,
      media_url: mediaUrl,
      media_type: params.media_type,
      media_title: params.media_title,
      notes: params.notes,
    });
  }

  // Update moodboard item
  async removeMoodBoardItem(id: string): Promise<void> {
    const { error } = await supabase
      .from('moodboard_items')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  /** Mark a 3D generation as saved to a moodboard, and record WHICH one (#378 N7). */
  async markGenerationSaved(generationId: string, moodboardId: string): Promise<void> {
    const { error } = await supabase
      .from('generation_3d')
      .update({
        saved_to_moodboard_at: new Date().toISOString(),
        saved_to_moodboard_id: moodboardId,
      } as never)
      .eq('id', generationId);

    if (error) throw error;
  }

  /** Request a quote on a shared moodboard: it becomes a lead in the creator's CRM. */
  async requestQuoteFromMoodboard(shareKey: string): Promise<void> {
    const { error } = await (supabase as any).rpc('request_moodboard_quote', { p_key: shareKey });
    if (error) throw new Error(error.message);
  }
}

export const moodboardAPI = new MoodBoardAPI();
