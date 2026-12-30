import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEntitlements } from '@/hooks/useEntitlements';
import { Product } from '@/components/features/products/types';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/contexts/AuthContext';
import { useProductCertificates } from '@/components/features/products/useProductCertificates';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import type { PriceDraft } from '@/services/productPricingService';
import { supabase } from '@/integrations/supabase/client';
import { generateGroutRecommendations } from '@/utils/groutSuggestions';
import { useFieldRegistry } from '@/hooks/useFieldRegistry';
import { productDetailService } from '@/services/productDetailService';
import type { ProductDetailModalProps } from '@/components/features/products/product-detail/productDetailTypes';
import { safeString } from '@/components/features/products/product-detail/productDetailShared';

/** What the window loads: the full record, its photos and its knowledge documents. */
export function useProductState({
  product: passedProduct,
  isOpen,
  onClose,
  onGenerateVideo,
}: ProductDetailModalProps) {
  // Callers pass partial products (an agent result carries scalar metadata only), so the record
  // fills every key the caller left out: sizes, colours and the format lines come from it.
  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  const product = React.useMemo(() => {
    if (!passedProduct || !record || record.id !== passedProduct.id) return passedProduct;
    const fill = (k: string) => ({
      ...((record[k] ?? {}) as Record<string, unknown>),
      ...(((passedProduct as unknown as Record<string, unknown>)[k] ?? {}) as Record<string, unknown>),
    });
    return {
      ...passedProduct,
      description: safeString(passedProduct.description) || safeString(record.description),
      metadata: fill('metadata'),
      attributes: fill('attributes'),
      properties: fill('properties'),
      specifications: fill('specifications'),
    } as Product;
  }, [passedProduct, record]);
  // Admin diagnostic surfaces (embeddings/relevances, myDATA card, price lookup) gate on
  // node-admin via the unified capability layer (replaces the per-mount workspace_members fetch).
  // pricing.manage is granted to exactly the owner/admin personas (operator/dealer/architect),
  // preserving the old `workspace_members.role IN (owner,admin)` behaviour for the active workspace.
  const { can, canAny } = usePermissions();
  const isAdmin = can('pricing.manage');
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  // The field registry (`material_metadata_fields`) drives which sections this product's
  // category has, what each field is called here, and — the part that matters for access —
  // whether a key found in the product's jsonb is safe to render at all (#368 PD-1/PD-5).
  const fieldRegistry = useFieldRegistry();
  const creativeStudioAvailable = useEntitlements().isModuleAvailable('creative-studio');
  const navigate = useNavigate();
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  // Bumped whenever the option editor changes something, to remount the configurator preview
  // beneath it — see the comment at its mount point.
  const [images, setImages] = useState<any[]>([]);
  const [isLoadingImages, setIsLoadingImages] = useState(true);
  const [kbDraftCount, setKbDraftCount] = useState(0);
  // Knowledge base docs attached to this product (via kb_doc_attachments)
  const [kbDocs, setKbDocs] = useState<Array<{
    id: string;
    title: string;
    content: string;
    content_markdown?: string | null;
    summary?: string | null;
    metadata: Record<string, unknown>;
    relationship_type: string;
    status: string;
    link_source: 'product' | 'category';
    linked_category: string | null;
  }>>([]);
  const [kbReload, setKbReload] = useState(0);
  const [publishingDocId, setPublishingDocId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('details');
  const recordedCerts = useProductCertificates(product?.id, isOpen);
  // Modal stacking for recommendations — clicking a result opens that product
  const [stackedProductId, setStackedProductId] = useState<string | null>(null);
  const [stackedProduct, setStackedProduct] = useState<Product | null>(null);
  const [stackedError, setStackedError] = useState<string | null>(null);
  // Price lookup drawer (admin-only)
  const [priceLookupOpen, setPriceLookupOpen] = useState(false);
  const [priceDraft, setPriceDraft] = useState<PriceDraft | null>(null);
  const passedProductId = passedProduct?.id;
  useEffect(() => { setPriceDraft(null); }, [passedProductId]);

  // The catalogue's item tables carry every colour x size x code; the rough model list then repeats them.
  const [skuTableCount, setSkuTableCount] = useState(0);
  useEffect(() => { setSkuTableCount(0); }, [product?.id]);
  useEffect(() => {
    setRecord(null);
    const id = passedProduct?.id;
    if (!isOpen || !id) return;
    let cancelled = false;
    productDetailService.fetch(id)
      .then((d) => { if (!cancelled && d) setRecord(d as unknown as Record<string, unknown>); })
      .catch(() => { /* the passed fields still render; a missing extra beats an error card */ });
    return () => { cancelled = true; };
  }, [isOpen, passedProduct?.id]);

  // All hooks must be declared before any conditional return (Rules of Hooks)

  // Load stacked product when a recommendation card is clicked.
  useEffect(() => {
    if (!stackedProductId) { setStackedProduct(null); setStackedError(null); return; }
    let cancelled = false;
    setStackedError(null);
    productDetailService.fetch(stackedProductId)
      .then((detail) => {
        if (cancelled) return;
        if (!detail) {
          // Absent or not visible to this viewer — deliberately the same answer.
          setStackedProductId(null);
          setStackedError('That product is no longer available.');
          return;
        }
        setStackedProduct(detail as unknown as Product);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        // A swallowed error here left the previous product on screen, or an empty modal,
        // with nothing said.
        setStackedProductId(null);
        setStackedError(e instanceof Error ? e.message : 'Could not open that product.');
      });
    return () => { cancelled = true; };
  }, [stackedProductId]);

  useEffect(() => {
    if (stackedError) toast({ title: 'Could not open product', description: stackedError, variant: 'destructive' });
  }, [stackedError, toast]);


  // Load images from image_product_associations when modal opens
  useEffect(() => {
    const loadImages = async () => {
      if (!product?.id) return;
      // Skip DB queries for demo products (non-UUID IDs like "demo-wood-green-001")
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(product.id)) return;

      try {
        setIsLoadingImages(true);
        console.log('[ProductDetailModal] Loading images for product:', product.id, product.name);

        // Fetch images from image_product_associations table (created during PDF processing)
        const orderReq = supabase.rpc('product_image_order', { p_product_id: product.id });
        const { data: imageRelations, error } = await supabase
          .from('image_product_associations')
          .select(`
            image_id,
            overall_score,
            reasoning,
            created_at,
            document_images (
              id,
              image_url,
              page_number,
              caption,
              metadata
            )
          `)
          .eq('product_id', product.id)
          .order('overall_score', { ascending: false });

        if (error) {
          console.error('[ProductDetailModal] Error loading images:', error);
          setImages([]);
          return;
        }

        if (imageRelations && imageRelations.length > 0) {
          // Extract images with relationship metadata
          const loadedImages = imageRelations
            .filter(rel => rel.document_images)
            .map(rel => ({
              id: rel.document_images.id,
              url: rel.document_images.image_url,
              page_number: rel.document_images.page_number,
              caption: rel.document_images.caption,
              metadata: rel.document_images.metadata,
              relationship_score: rel.overall_score,
              relationship_type: rel.reasoning || 'associated',
            }));
          // SQL decides the order (usable size before score) so the gallery opens on the cover.
          const { data: order } = await orderReq;
          const rank = new Map<string, number>((order ?? []).map(o => [o.image_id, o.position]));
          if (rank.size > 0) {
            loadedImages.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
          }

          console.log('[ProductDetailModal] Loaded images:', loadedImages.length);
          setImages(loadedImages);
        } else {
          console.log('[ProductDetailModal] No images found for product');
          setImages([]);
        }
      } catch (error) {
        console.error('[ProductDetailModal] Failed to load images:', error);
        setImages([]);
      } finally {
        setIsLoadingImages(false);
      }
    };

    if (isOpen) {
      loadImages();
    }
  }, [product?.id, isOpen]);

  // The product's own attachments plus the docs linked to its material category, merged in SQL.
  // Shown in the Knowledge tab for ALL users (not admin-only).
  useEffect(() => {
    const loadKbDocs = async () => {
      if (!product?.id || !isOpen) return;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(product.id)) return;
      try {
        const { data, error } = await supabase.rpc('get_product_kb_docs', { p_product_id: product.id });

        if (error) {
          console.error('[ProductDetailModal] loadKbDocs error:', error);
          setKbDocs([]); setKbDraftCount(0);
          return;
        }

        const attached = data || [];
        // Catalogue-derived docs are born draft by design (#31 M17-2), and retrieval
        // cannot reach them. Dropping them silently reads as "no documents".
        setKbDraftCount(attached.filter((row) => row.status !== 'published').length);
        // Drafts are listed too (marked), so a held document is visible rather than absent.
        const loaded = attached.map((row) => ({
          id: row.id,
          title: row.title,
          content: row.content || '',
          content_markdown: row.content_markdown,
          summary: row.summary,
          metadata: (row.metadata as Record<string, unknown>) || {},
          relationship_type: row.relationship_type,
          status: row.status,
          link_source: row.link_source as 'product' | 'category',
          linked_category: row.linked_category,
        }));
        setKbDocs(loaded);
      } catch (err) {
        console.error('[ProductDetailModal] loadKbDocs exception:', err);
        setKbDocs([]); setKbDraftCount(0);
      }
    };
    loadKbDocs();
  }, [product?.id, isOpen, kbReload]);

  // AI grout suggestions — must be a hook so it lives before the conditional return
  const groutRecommendations = React.useMemo(() => {
    if (!product) return generateGroutRecommendations({});
    const data = {
      ...product.metadata,
      ...product.properties,
      ...product.specifications,
    };
    return generateGroutRecommendations(data || {});
  }, [product?.id]);

  return {
    isOpen, onClose, onGenerateVideo, record, product, can, canAny, isAdmin, user, activeWorkspaceId,
    toast, fieldRegistry, creativeStudioAvailable, navigate, currentImageIndex, setCurrentImageIndex,
    images, isLoadingImages, kbDraftCount, kbDocs, setKbReload, publishingDocId, setPublishingDocId,
    activeTab, setActiveTab, recordedCerts, setStackedProductId, stackedProduct, setStackedProduct,
    priceLookupOpen, setPriceLookupOpen, priceDraft, setPriceDraft, skuTableCount, setSkuTableCount,
    groutRecommendations,
  };
}

export type ProductState = ReturnType<typeof useProductState>;
export type LoadedProductState = ProductState & { product: NonNullable<ProductState['product']> };
