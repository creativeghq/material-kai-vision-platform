/** What a surface product looks like when it is laid: its texture, its tile format and its pack coverage. */
import { supabase } from '@/integrations/supabase/client';
import { PRODUCT_IMAGE_SELECT, getProductImageUrl } from '@/utils/productMetadata';
import { productMaterialMapsService } from '@/services/productMaterialMapsService';
import { tileFormatM, packCoverageM2, type SurfaceTexture } from '@/components/features/visualizer/surfaceFormat';

export const surfaceTextureService = {
  /**
   * The selected tileable albedo when one exists, else the product photo, else none — and the format either way.
   * Throws on either read failing; a caller that swallowed that would show flat colours as fact.
   */
  async forProducts(workspaceId: string | null, productIds: string[]): Promise<Map<string, SurfaceTexture>> {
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
        packM2: packCoverageM2(row as { attributes?: unknown; metadata?: unknown }, fmt.tileWidthM * fmt.tileLengthM),
      });
    }
    return out;
  },
};
