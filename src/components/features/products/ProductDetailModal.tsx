/**
 * Product Detail Modal
 * Global component for displaying full product/material details
 * Supports category-based templates for different material types
 * Fetches images from image_product_associations table
 */

import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { ChevronLeft, ChevronRight, Factory, Info, Activity, Loader2, BookOpen, Database, Sparkles, Video, Search, Palette, Package, Settings2, Star, Wrench, Droplets, ShoppingCart, Ruler, Layers, ShieldCheck, Wand2, Grid3x3, ChevronDown, Megaphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { buildCreateAdUrl, buildTestOnRoomUrl, buildProductStudioUrl } from '@/utils/testOnRoom';
import { useEntitlements } from '@/hooks/useEntitlements';
import { Product } from './types';
import { formatMaterialCategory } from '@/utils/productMetadata';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/contexts/AuthContext';
import { MaterialReviews } from '@/components/features/social/MaterialReviews';
import { AddToQuoteButton } from '@/modules/quotes/components/AddToQuoteButton';
import { AddToMoodboardButton } from '@/components/business/moodboard/AddToMoodboardButton';
import { ProductMonitorTab } from '@/components/business/price-monitoring/ProductMonitorTab';
import { MentionMonitorTab } from '@/components/business/mention-monitoring/MentionMonitorTab';
import ProductSEOTab from '@/components/business/seo-toolkit/ProductSEOTab';
import { PriceLookupDrawer } from '@/components/features/pricing/PriceLookupDrawer';
import { ProductPricePanel } from '@/components/features/pricing/ProductPricePanel';
import { ProductFiscalCard } from '@/components/business/marketplace/ProductFiscalCard';
import { ProductStockPanel } from '@/components/business/marketplace/ProductStockPanel';
import { ProductServiceDefaultsPanel } from '@/components/features/products/ProductServiceDefaultsPanel';
import { ProductCostCard } from '@/components/business/marketplace/ProductCostCard';
import { ProductPackagingCard } from '@/components/business/marketplace/ProductPackagingCard';
import { pickPackagingValue, packagingByFormat } from './productDisplayUnits';
import { PackagingByFormatTable } from './PackagingByFormatTable';
import {
  numericSet,
  formatRange,
  summariseSkuMap,
  isNoiseSpecKey,
  isProvenanceRecord,
  isContactKey,
  complianceFlagLabel,
  isAffirmative,
  DIMENSION_KEYS,
  displayValue,
  titleCaseDisplay,
  describeValue,
} from './productSpecDisplay';
import { buildModelTable, modelColumnLabel, keyUnit } from './productModelTable';
import { tileFormats } from './tileFormats';
import { TileFormatRow } from './TileFormatRow';
import { placeFields } from './productFieldPlacement';
import { sectionLabel, sectionRank } from '@/services/fieldRegistryService';
import { ProductModelsCard } from './ProductModelsCard';
import { useProductCertificates, certMatches, mentionsStandard } from './useProductCertificates';
import { presentValidity } from './certificateValidity';
import { ProductPriceBreaksCard } from '@/components/business/marketplace/ProductPriceBreaksCard';
import { ProductPricingCard } from '@/components/business/marketplace/ProductPricingCard';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { ProductDocumentSearch } from '@/components/features/products/ProductDocumentSearch';
import { ProductCertificates } from '@/components/features/products/ProductCertificates';
import { ProductSkuTables } from '@/components/features/products/ProductSkuTables';
import { ProductDocumentDownload } from '@/components/features/products/ProductDocumentDownload';
import { ProductDatasheetButton } from '@/components/features/products/ProductDatasheetButton';
import { useToast } from '@/hooks/use-toast';
import { DollarSign, Ship, Boxes } from 'lucide-react';
import { ProductRecommendationsPanel } from './ProductRecommendationsPanel';
import { SupplierPricingSection } from './SupplierPricingSection';
import { ProductPriceLine } from './ProductPriceLine';
import { ProductWarrantyNote } from './ProductWarrantyNote';
import { SupplierPriceListSection } from '@/components/features/pricing/SupplierPriceListSection';
import type { PriceDraft } from '@/services/productPricingService';
import { supabase } from '@/integrations/supabase/client';
import { generateGroutRecommendations, formatGroutSuggestion, type GroutSuggestion } from '@/utils/groutSuggestions';
import {
  categoryDisplayName,
  resolveProductCategory,
  resolveUploadCategory,
} from '@/lib/categoryFieldRegistry';
import { useFieldRegistry } from '@/hooks/useFieldRegistry';
import { productDetailService } from '@/services/productDetailService';

interface ProductDetailModalProps {
  product: Product | null;
  isOpen: boolean;
  onClose: () => void;
  onGenerateVideo?: (imageUrl: string) => void;
}

// Helper to extract value from {value, confidence} objects or plain values
const extractValue = (val: unknown): string | undefined => {
  if (val === null || val === undefined) return undefined;

  // Handle {value, confidence} wrapper objects
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const innerValue = (val as Record<string, unknown>).value;

    // If inner value is null/undefined, return undefined
    if (innerValue === null || innerValue === undefined) return undefined;

    // If inner value is an object (dictionary), format it nicely
    if (typeof innerValue === 'object' && !Array.isArray(innerValue)) {
      // Format as "key: value" pairs
      const entries = Object.entries(innerValue as Record<string, unknown>);
      if (entries.length === 0) return undefined;
      return entries.map(([k, v]) => `${k}: ${v}`).join(', ');
    }

    // If inner value is an array, join it
    if (Array.isArray(innerValue)) {
      return innerValue.join(', ');
    }

    return String(innerValue);
  }

  // Handle plain arrays
  if (Array.isArray(val)) return val.join(', ');

  // Handle plain objects (dictionaries)
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return undefined;
    return entries.map(([k, v]) => `${k}: ${v}`).join(', ');
  }

  return String(val);
};

// Coerce a metadata field (typed as `unknown` because ProductMetadata
// fields are wrapper-or-primitive polymorphic) into a plain string for
// downstream APIs that expect `string | undefined`. Unwraps the
// {value, confidence} envelope when present.
const asMetaString = (v: unknown): string | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
    const inner = (v as Record<string, unknown>).value;
    return inner == null || inner === '' ? undefined : String(inner);
  }
  return String(v);
};

// Per-field confidence — pulls from the {value, confidence} wrapper if
// present. Stage 0 AI extraction writes these wrappers on every field it
// extracts; Stage 4.5/4.6/4.7 fills also tag confidence under
// _extraction_metadata. We surface this as a small badge so low-confidence
// fields don't masquerade as authoritative.
const LOW_CONFIDENCE_THRESHOLD = 0.6;
const getFieldConfidence = (val: unknown): number | undefined => {
  if (!val || typeof val !== 'object') return undefined;
  const obj = val as Record<string, unknown>;
  // Wrapper shape: {value, confidence}
  if ('value' in obj && 'confidence' in obj) {
    const c = obj.confidence;
    if (typeof c === 'number') return c;
    if (typeof c === 'string') {
      const n = parseFloat(c);
      return Number.isFinite(n) ? n : undefined;
    }
  }
  return undefined;
};
const isLowConfidence = (val: unknown): boolean => {
  const c = getFieldConfidence(val);
  return typeof c === 'number' && c < LOW_CONFIDENCE_THRESHOLD;
};

// Display normalizers — upstream extractors emit inconsistent casing
// ("matte" vs "Matte") and size formatting ("11,8X11,8" vs "11,8x11,8 cm").
// Source data is left intact; we normalize at the render boundary.
const DISPLAY_SENTINEL = '—';
const GROUT_BRANDS = ['mapei', 'kerakoll', 'isomat', 'technica'] as const;
const GROUT_CODE_META_KEYS = new Set<string>([...GROUT_BRANDS, 'suppliers', 'details']);
const isSentinel = (s: string | undefined): boolean =>
  !s || s === DISPLAY_SENTINEL || s === 'N/A';
const normColor = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : titleCaseDisplay(s.trim());
const normPattern = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : titleCaseDisplay(s.trim());
const normFinish = (s: string | undefined): string | undefined =>
  isSentinel(s) ? s : titleCaseDisplay((s as string).trim());
const normSize = (s: string): string => {
  if (isSentinel(s)) return DISPLAY_SENTINEL;
  return s
    .trim()
    .replace(/(\d)\s*[xX×]\s*(\d)/g, '$1x$2')
    .replace(/\s+/g, ' ');
};
const normVariantName = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : s.trim().toUpperCase();
// Strip trailing units for dedup-key purposes so "11,8x11,8" and
// "11,8x11,8 cm" collapse onto the same row.
const sizeDedupKey = (s: string): string =>
  normSize(s).replace(/\s*(cm|mm|m)\s*$/i, '').trim().toLowerCase();
// snake_case_field → "Snake Case Field" for displaying raw metadata keys.
// Unicode-safe; handles accented chars, Greek letters, hyphens.
const prettyFieldLabel = (k: string): string =>
  k.replace(/_/g, ' ').replace(/\b\p{L}/gu, c => c.toUpperCase());

// Title-case for cert chips. Common all-caps acronyms stay all-caps. The
// matcher splits on whitespace AND hyphens so "ISO-14001" → "ISO-14001"
// (not "Iso-14001").
const CERT_ALL_CAPS = new Set(['iso', 'ce', 'en', 'leed', 'breeam', 'ul', 'astm', 'din', 'epd', 'voc', 'cri', 'fsc', 'pefc', 'reach', 'rohs']);
const normCertToken = (w: string): string => {
  // Word with digits like "14001" stays as-is; pure-alpha tokens get acronym/title rules.
  if (!/[a-zA-Z]/.test(w)) return w;
  return CERT_ALL_CAPS.has(w.toLowerCase()) ? w.toUpperCase() : titleCaseDisplay(w);
};
const normCertName = (s: string): string => {
  if (isSentinel(s)) return s;
  // Tokenize on whitespace, then per token re-tokenize on hyphens so each
  // hyphen-separated piece gets its own all-caps check.
  return s.trim().split(/\s+/).map(word =>
    word.split('-').map(normCertToken).join('-'),
  ).join(' ');
};

// Safe string extraction for direct JSX rendering (prevents React error #310)
const safeString = (val: unknown, fallback = ''): string => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const innerValue = (val as Record<string, unknown>).value;
    return innerValue != null ? String(innerValue) : fallback;
  }
  if (typeof val === 'object') return fallback;
  return String(val);
};


export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product: passedProduct,
  isOpen,
  onClose,
  onGenerateVideo,
}) => {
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
  }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every caller below mounts this modal unconditionally and passes `product={selectedProduct}`,
  // which is null until a card is clicked (LatestWidgets, DiscoverPage, ProductStrip,
  // QuoteItemsList, MoodBoardDetailPage). So the body runs with a null product on every render of
  // those pages — anything that dereferences `product` MUST live below this line, not above it.
  if (!product) return null;

  // Two axes decide who sees what and BOTH must pass — a capability alone is not enough,
  // because this modal mounts on admin, Discover, moodboards, quote lines and the 3D designer.
  const isOwnProduct = !!activeWorkspaceId && product.workspace_id === activeWorkspaceId;
  /** Warehouse rows, locations, the movement ledger, listings. Operations data. */
  const canSeeStock = isOwnProduct && can('warehouse.manage');
  // Catalog-level after-sale config (#343). Same shape as the fiscal gate: whoever runs pricing,
  // the warehouse or finance sets it — it is not a `pricing.manage`-only field.
  const canSeeService = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');
  /** "In stock / Low / Out" and a total, nothing else — so a rep doesn't quote thin air. */
  const canSeeAvailability = isOwnProduct && canAny('warehouse.manage', 'sales.portal');
  /** What we PAID and to whom. Owner/admin personas, plus the sales manager who carries margin. */
  const canSeeCost = isOwnProduct && canAny('pricing.manage', 'sales.team.view');
  /** Fiscal identity is set by whoever does intake or invoicing, so it is not pricing-only. */
  const canSeeFiscal = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');
  /** Compliance records are intake data — same hands as the fiscal fields. */
  const canEditCertificates = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');


  const handlePrevImage = () => {
    setCurrentImageIndex((prev) =>
      prev === 0 ? images.length - 1 : prev - 1,
    );
  };

  const handleNextImage = () => {
    setCurrentImageIndex((prev) =>
      prev === images.length - 1 ? 0 : prev + 1,
    );
  };

  const currentImage = images[currentImageIndex];

  // Extract key metadata from all possible sources
  const allData = {
    // `attributes` FIRST, so curated metadata still wins on a key both carry. It is included at
    // all because facts written there — the normalised product_type / material the classifier
    // perceives, and anything the XML importer lands — were invisible on this tab otherwise:
    // the catch-all below walks `allData`, and `attributes` was simply not in it. That is the
    // same write-only shape this modal was rebuilt to remove, reintroduced by a later feature.
    ...(product as unknown as { attributes?: Record<string, unknown> }).attributes,
    ...product.metadata,
    ...product.properties,
    ...product.specifications,
  };

  // Extract from correct nested paths
  const designData = allData?.design || {};
  const appearanceData = allData?.appearance || {};
  const materialPropsData = allData?.material_properties || {};
  const applicationData = allData?.application || {};
  const dimensionsData = allData?.dimensions || [];
  // `available_sizes` is the normalised list; `dimensions` can hold OCR cell fragments, so it is only the fallback.
  const formatList = (() => { const a = tileFormats(allData?.available_sizes); return a.length ? a : tileFormats(dimensionsData); })();

  // Product name uppercased for matching against product-keyed metadata dicts
  const productNameUpper = (typeof product.name === 'string' ? product.name : '').toUpperCase().trim();
  // Accent-stripped normalised form (e.g. "PIQUÉ" → "PIQUE") used for all key comparisons
  const normalizeMatch = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const productNameNorm = normalizeMatch(productNameUpper);

  // Factory chain: primary → group → brand → em-dash (avoid hallucinated
  // "Unknown Factory" placeholder that reads like a real value).
  const factory = extractValue(allData?.factory_name)
    || extractValue(allData?.factory_group_name)
    || extractValue(allData?.brand)
    || '—';
  const origin = extractValue(allData?.origin) || extractValue(allData?.country_of_origin) || '';
  const collection = extractValue(designData?.collection) || extractValue(allData?.collection) || '';

  // Extract tile dimensions — prefer the structured `dimensions` array written
  // by Stage 4.7 enrichment (`{metric_cm: "11.8x11.8", imperial_in: "4.65x4.65"}`)
  // over the legacy `available_sizes` which used to be populated with
  // AI-hallucinated values by older extractor runs.
  const availableSizes = (Array.isArray(dimensionsData) && dimensionsData.length > 0)
    ? dimensionsData
    : (allData?.available_sizes || []);
  const size = Array.isArray(availableSizes) && availableSizes.length > 0
    ? availableSizes.map((d: unknown) => {
        if (typeof d === 'object' && d !== null) {
          const dim = d as Record<string, unknown>;
          // Structured dimension object from Stage 4.7 chunk regex extractor
          if (dim.metric_cm) {
            const metric = String(dim.metric_cm);
            const imperial = dim.imperial_in ? ` (${dim.imperial_in}")` : '';
            return `${metric} cm${imperial}`;
          }
          // Format: width x height (e.g., "15×38 cm")
          if (dim.width && dim.height) {
            const unit = dim.unit || 'cm';
            return `${dim.width}×${dim.height}${dim.depth ? `×${dim.depth}` : ''} ${unit}`;
          }
          // Handle string format like "15×38 cm"
          if (typeof dim === 'string') {
            return dim;
          }
          return JSON.stringify(d);
        }
        return String(d);
      }).join(', ')
    : (() => {
        // Try multiple fallback sources
        const dimValue = extractValue(allData?.dimensions) ||
                        extractValue(allData?.size) ||
                        extractValue(allData?.dimension);
        if (dimValue && dimValue !== 'N/A') return dimValue;

        // Priority: use product_lines[productName].sizes if available (catalog products)
        const productLines = allData?.product_lines;
        if (productLines && typeof productLines === 'object') {
          const lineKey = Object.keys(productLines).find(k =>
            normalizeMatch(k) === productNameNorm ||
            normalizeMatch(k).includes(productNameNorm),
          );
          if (lineKey) {
            const lineData = (productLines as Record<string, unknown>)[lineKey] as Record<string, unknown>;
            const lineSizes = lineData?.sizes;
            const lineSizesVal = (lineSizes && typeof lineSizes === 'object' && 'value' in (lineSizes as Record<string, unknown>))
              ? (lineSizes as Record<string, unknown>).value
              : lineSizes;
            if (Array.isArray(lineSizesVal) && lineSizesVal.length > 0) {
              return (lineSizesVal as string[]).join(', ');
            }
          }
        }

        // Smart fallback: Extract sizes from SKU codes, filtered to THIS product only
        const extractedSizes = new Set<string>();

        // Extract from SKU codes — only keys that belong to this product
        const skuCodes = allData?.commercial?.sku_codes ?? allData?.sku_codes;
        if (skuCodes) {
          const skuObj = typeof skuCodes === 'object' && 'value' in skuCodes
            ? skuCodes.value as Record<string, unknown>
            : skuCodes as Record<string, unknown>;
          if (typeof skuObj === 'object') {
            const normSkuProduct = productNameUpper.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
            Object.keys(skuObj).forEach(key => {
              // Only extract from keys whose first segment exactly matches this product name
              const keyBase = key.split('_')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
              if (keyBase === normSkuProduct) {
                const sizeMatch = key.match(/(\d+)[Xx](\d+)/);
                if (sizeMatch) {
                  extractedSizes.add(`${sizeMatch[1]}×${sizeMatch[2]} cm`);
                }
              }
            });
          }
        }

        if (extractedSizes.size > 0) {
          return Array.from(extractedSizes).sort().join(', ');
        }

        return 'N/A';
      })();
  // Smart thickness extraction — returns ONLY this product's thickness, or undefined
  const thickness = (() => {
    const thData = materialPropsData?.thickness_mm ?? allData?.thickness_mm;
    if (!thData) return undefined;
    // Unwrap {value, confidence} wrapper
    const thVal = (typeof thData === 'object' && !Array.isArray(thData) && 'value' in (thData as Record<string, unknown>))
      ? (thData as Record<string, unknown>).value
      : thData;
    if (!thVal) return undefined;
    // Simple string — belongs to this product
    if (typeof thVal === 'string') return thVal || undefined;
    if (typeof thVal === 'number') return String(thVal);
    // Array of per-product-line objects: [{product, thickness_mm}, ...]
    if (Array.isArray(thVal)) {
      const arr = thVal as Array<Record<string, string>>;
      const match = arr.find(t =>
        t.product && (
          normalizeMatch(t.product) === productNameNorm ||
          normalizeMatch(t.product).includes(productNameNorm)
        ),
      );
      return match ? `${match.thickness_mm}mm` : undefined;
    }
    if (typeof thVal === 'object' && thVal !== null) {
      const obj = thVal as Record<string, unknown>;
      const mm = obj.mm || obj.thickness_mm;
      return mm ? `${mm}mm` : undefined;
    }
    return undefined;
  })();
  // Finish: AI-extracted first, vision_analysis rollup second, em-dash last.
  // Normalized to title case so "matte" / "Matte" / "MATTE" all render as "Matte".
  const finishRaw = extractValue(materialPropsData?.finish)
    || extractValue(allData?.finish)
    || '—';
  const finish = normFinish(finishRaw) || '—';
  // Material category chain: AI/vision-extracted → body_type → product.type.
  // Formatted via `formatMaterialCategory` so slugs like "ceramic_tile" become
  // "Ceramic Tile" for display. Returns "—" when nothing is set.
  const materialRaw = extractValue(allData?.material_category)
    || extractValue(materialPropsData?.body_type)
    || product.type
    || null;
  const material = formatMaterialCategory(materialRaw, '—');

  // Metadata categories
  // Extract commercial data
  const commercialData = allData?.commercial || {};
  const packagingData = allData?.packaging || {};
  const performanceData = allData?.performance || {};
  const complianceData = allData?.compliance || {};



  // Smart color extraction — a per-product `color` list, else a name-keyed `color` map.
  // Output is title-cased and deduped (case-insensitive) so "warm white" / "Warm White" /
  // duplicates from upstream sources collapse to one entry.
  const formatColorList = (raw: unknown): string | undefined => {
    if (!raw) return undefined;
    const arr = Array.isArray(raw)
      ? (raw as unknown[]).map(c => String(c).trim()).filter(Boolean)
      : typeof raw === 'string'
        ? raw.split(',').map(s => s.trim()).filter(Boolean)
        : [String(raw)];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of arr) {
      const t = titleCaseDisplay(c);
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out.length ? out.join(', ') : undefined;
  };
  const extractProductColors = (): string | undefined => {
    const avColors = allData?.color;
    if (Array.isArray(avColors) && avColors.length > 0) {
      return formatColorList(avColors);
    }
    const colData = appearanceData?.color;
    const colVal = (colData && typeof colData === 'object' && 'value' in (colData as Record<string, unknown>))
      ? (colData as Record<string, unknown>).value
      : colData;
    if (!colVal) return undefined;
    if (Array.isArray(colVal)) return formatColorList(colVal);
    if (typeof colVal === 'object' && colVal !== null) {
      const entries = Object.entries(colVal as Record<string, unknown>);
      // Try to find key matching this product
      const match = entries.find(([k]) => {
        const kn = normalizeMatch(k);
        return kn === productNameNorm || kn.includes(productNameNorm);
      });
      if (match) {
        const v = match[1];
        return Array.isArray(v) ? formatColorList(v) : formatColorList(String(v));
      }
      // No match for this product — leave empty
      return undefined;
    }
    return formatColorList(String(colVal));
  };

  // The extracted `color` first, the vision-rollup shades beside it when they differ.
  const primaryColors = extractProductColors() || formatColorList(extractValue(allData?.color));
  const visionColorsRaw = appearanceData?.colors_from_vision;
  const visionColors = (() => {
    if (!Array.isArray(visionColorsRaw)) return undefined;
    const all = (visionColorsRaw as unknown[])
      .map(c => String(c).trim())
      .filter(Boolean);
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const c of all) {
      const t = titleCaseDisplay(c);
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push(t);
    }
    if (deduped.length === 0) return undefined;
    const cap = 12;
    const shown = deduped.slice(0, cap);
    const overflow = deduped.length - cap;
    return overflow > 0 ? `${shown.join(', ')} (+${overflow} more)` : shown.join(', ');
  })();
  // Compare primary vs observed as case-insensitive sets so "[White, Grey]" and
  // "[grey, white]" don't both render under different headings.
  const colorSetKey = (s: string | undefined): string =>
    !s ? '' : s.replace(/\s*\(\+\d+\s*more\)\s*$/, '')
      .split(',').map(c => c.trim().toLowerCase()).filter(Boolean).sort().join('|');
  const showObservedShades = visionColors && colorSetKey(visionColors) !== colorSetKey(primaryColors);


  // ─── Patterns aggregated across variants (chip list) ──────────────
  // Vision rollup writes every unique pattern it saw on each variant image
  // into appearance.patterns. Rendered as a chip list above the Appearance
  // card key/value grid so multi-pattern products don't collapse into a
  // single "Pattern" line.
  const patternsList: string[] = (() => {
    const raw = appearanceData?.patterns ?? materialPropsData?.patterns ?? allData?.pattern;
    const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
      ? (raw as Record<string, unknown>).value
      : raw;
    const collect = (items: unknown[]): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      items.forEach(p => {
        const s = String(p).trim();
        if (!s || isSentinel(s)) return;
        const t = titleCaseDisplay(s);
        const k = t.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        out.push(t);
      });
      return out.sort();
    };
    if (Array.isArray(inner)) return collect(inner as unknown[]);
    if (typeof inner === 'string' && inner.trim()) {
      return collect(inner.split(/[,;]/));
    }
    return [];
  })();

  // Vision-rolled-up textures (post-2026-05-04 schema fix) — list, deduped + title-cased
  const visionTexturesList: string[] = (() => {
    const raw = appearanceData?.textures ?? allData?.textures;
    const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
      ? (raw as Record<string, unknown>).value
      : raw;
    if (!Array.isArray(inner)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of inner as unknown[]) {
      const s = String(t).trim();
      if (!s || isSentinel(s)) continue;
      const pretty = titleCaseDisplay(s);
      const k = pretty.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(pretty);
    }
    return out.sort();
  })();

  const appearanceBase = {
    'Colors': primaryColors,
    'Observed Shades': showObservedShades ? visionColors : undefined,
    'Primary Color': extractValue(appearanceData?.primary_color_hex),  // hex swatch (legacy field — typically empty post-2026-05-04)
    'Vision Category': normFinish(extractValue(appearanceData?.category)),
    'Vision Subcategory': normFinish(extractValue(appearanceData?.subcategory)),
    // Only show singular "Pattern" key if we DON'T have the aggregated list
    // (avoids duplicating information with the chip row above).
    'Pattern': patternsList.length === 0 ? normFinish(extractValue(appearanceData?.pattern ?? allData?.pattern)) : undefined,
    'Texture': visionTexturesList.length === 0 ? normFinish(extractValue(appearanceData?.texture ?? allData?.texture)) : undefined,
    'Textures': visionTexturesList.length > 0 ? visionTexturesList.join(', ') : undefined,
    'Shade Variation': extractValue(appearanceData?.v_rating ?? appearanceData?.color_variation ?? allData?.v_rating),
    'Visual Effect': extractValue(appearanceData?.visual_effect ?? allData?.visual_effect),
  };



  // Extract a value that may be keyed by product/variant names — returns undefined if no match for this product
  const extractProductValue = (val: unknown): string | undefined => {
    if (!val) return undefined;
    const inner = (typeof val === 'object' && !Array.isArray(val) && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (!inner) return undefined;
    if (typeof inner === 'string') return inner || undefined;
    if (typeof inner === 'number') return String(inner);
    if (Array.isArray(inner)) return (inner as unknown[]).map(String).join(', ');
    if (typeof inner === 'object' && inner !== null) {
      const entries = Object.entries(inner as Record<string, unknown>);
      // Check if keys are product/variant name-like (contain letters, not just digits)
      const hasNameKeys = entries.some(([k]) => /[A-Za-zÀ-ú]/.test(k));
      if (hasNameKeys) {
        // Filter to entries whose key matches this product
        const matches = entries.filter(([k]) => {
          const kn = normalizeMatch(k);
          return kn === productNameNorm || kn.includes(productNameNorm);
        });
        if (matches.length > 0) {
          return matches.map(([k, v]) => {
            if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
              // Nested object e.g. {kg: "1.39", lb: "3.06"}
              const inner2 = Object.entries(v as Record<string, unknown>)
                .map(([ik, iv]) => `${iv} ${ik}`).join(' / ');
              return `${k}: ${inner2}`;
            }
            return `${k}: ${Array.isArray(v) ? (v as unknown[]).join(', ') : v}`;
          }).join(', ');
        }
        return undefined; // Keyed dict but no match — leave empty
      }
      // Non-name keys (e.g., SKU numbers) — show all as plain text.
      // For nested values we flatten instead of relying on toString() which
      // would turn {dose: 100, supplier: "Mapei"} into "[object Object]".
      return entries.map(([k, v]) => {
        if (v === null || v === undefined) return `${k}: —`;
        if (Array.isArray(v)) {
          return `${k}: ${(v as unknown[]).map(String).join(', ')}`;
        }
        if (typeof v === 'object') {
          // Flatten nested object: {dose:100, supplier:"Mapei"} → "Mapei (100)"
          const nested = v as Record<string, unknown>;
          const supplier = nested.supplier ?? nested.brand ?? nested.name;
          const dose = nested.dose ?? nested.amount ?? nested.quantity;
          if (supplier && dose !== undefined) return `${k}: ${supplier} (${dose})`;
          // Fallback: join inner entries "key: val"
          const innerStr = Object.entries(nested)
            .map(([ik, iv]) => `${ik}: ${iv}`)
            .join(', ');
          return `${k}: ${innerStr}`;
        }
        return `${k}: ${v}`;
      }).join(', ');
    }
    return undefined;
  };

  // Extract code/SKU dictionaries filtered to entries that belong to THIS product.
  // Keys may be space-separated ("ONA MINT/12X45") or underscore-separated ("valenova_blue_30x60").
  const extractFilteredCodes = (val: unknown): string | undefined => {
    if (!val) return undefined;
    const inner = (typeof val === 'object' && !Array.isArray(val) && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return extractValue(val);
    const entries = Object.entries(inner as Record<string, unknown>);
    const filtered = entries.filter(([k]) => {
      const underscorePrefix = normalizeMatch(k.split('_')[0]);
      const spacePrefix = normalizeMatch(k.split(' ')[0]);
      return underscorePrefix === productNameNorm || spacePrefix === productNameNorm;
    });
    if (filtered.length === 0) return undefined;
    return filtered.map(([k, v]) => `${k}: ${v}`).join(', ');
  };

  // `grout_color_codes` holds one entry per grout brand (mapei, kerakoll, …) plus `suppliers` /
  // `details`, and colour-keyed codes; the brand entries are read here, the rest below.
  const groutCodesRaw = (() => {
    const g = commercialData?.grout_color_codes ?? allData?.grout_color_codes;
    const inner = g && typeof g === 'object' && 'value' in (g as Record<string, unknown>)
      ? (g as Record<string, unknown>).value : g;
    return inner && typeof inner === 'object' && !Array.isArray(inner) ? inner as Record<string, unknown> : {};
  })();
  // Only a category the product actually states: an absent one resolves to the default (tiles).
  const statedCategory = product.metadata?.material_category || product.type || product.category;
  const groutApplies = Boolean(statedCategory) && ['tiles', 'general_materials'].includes(
    resolveProductCategory(product.metadata, product.type, product.category),
  );
  const groutBrand = (brand: GroutSuggestion['brand']): string | undefined =>
    extractValue(groutCodesRaw[brand]) ||
    (groutApplies && groutRecommendations[brand] ? `${formatGroutSuggestion(groutRecommendations[brand])} (AI Suggested)` : undefined);
  const groutColorCodes = Object.fromEntries(
    Object.entries(groutCodesRaw).filter(([k]) => !GROUT_CODE_META_KEYS.has(k)),
  );
  const commercial = {
    'Product Codes': extractFilteredCodes(commercialData?.product_codes ?? allData?.product_codes),
    'SKU Codes': extractFilteredCodes(commercialData?.sku_codes ?? allData?.sku_codes),
    'Grout Suppliers': extractValue(groutCodesRaw.suppliers),
    'Grout Mapei': groutBrand('mapei'),
    'Grout Kerakoll': groutBrand('kerakoll'),
    'Grout Isomat': groutBrand('isomat'),
    'Grout Technica': groutBrand('technica'),
    'Grout Color Codes': extractProductValue(Object.keys(groutColorCodes).length ? groutColorCodes : undefined),
  };


  // Extract product variants using the new commercial schema.
  // Data sources, in priority order:
  //   1. commercial.vision_variants  — Structured array produced by the Claude
  //      Vision spec extractor: [{sku, name, color, format, pattern?}].
  //      This is the canonical source when the spec vision pass has run.
  //   2.
  interface Variant {
    sku: string;
    name: string;
    color: string;
    pattern: string;
    size: string;
    groutCodes: Record<string, string>; // supplier → code
  }

  const extractVariants = (): Variant[] => {
    const variants: Variant[] = [];

    // Helper: unwrap {value, confidence} wrappers
    const unwrap = (v: unknown): unknown => {
      if (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
        return (v as Record<string, unknown>).value;
      }
      return v;
    };

    // ─── Grout lookup table ────────────────────────────────────────────
    // Build once per product: variantKey (lowercased) → {supplier: code}
    const groutByVariant: Record<string, Record<string, string>> = {};

    // `details`: structured array from the vision extractor
    const groutDetails = unwrap(groutCodesRaw.details);
    if (Array.isArray(groutDetails)) {
      groutDetails.forEach((g: any) => {
        const supplier = String(g?.supplier || '').toLowerCase().trim();
        const code = String(g?.code || g?.product || '').trim();
        const forVariant = String(g?.for_variant || '').toLowerCase().trim();
        if (!supplier || !code || !forVariant) return;
        if (!groutByVariant[forVariant]) groutByVariant[forVariant] = {};
        groutByVariant[forVariant][supplier] = code;
      });
    }

    // colour-keyed codes: {variantName: code} or {variantName: {supplier: code}}
    Object.entries(groutColorCodes).forEach(([variantKey, code]) => {
      const key = variantKey.toLowerCase().trim();
      if (!groutByVariant[key]) groutByVariant[key] = {};
      if (typeof code === 'string' || typeof code === 'number') {
        // Single code — assume Mapei unless key says otherwise
        groutByVariant[key].mapei = String(code);
      } else if (code && typeof code === 'object') {
        Object.entries(code as Record<string, unknown>).forEach(([sup, c]) => {
          if (c !== null && c !== undefined) {
            groutByVariant[key][sup.toLowerCase()] = String(c);
          }
        });
      }
    });

    // Per-brand dicts: grout_color_codes.mapei = {color: code}, etc.
    GROUT_BRANDS.forEach(sup => {
      const supData = unwrap(groutCodesRaw[sup]);
      if (supData && typeof supData === 'object' && !Array.isArray(supData)) {
        Object.entries(supData as Record<string, unknown>).forEach(([vkey, code]) => {
          const key = vkey.toLowerCase().trim();
          if (!groutByVariant[key]) groutByVariant[key] = {};
          if (code !== null && code !== undefined && !groutByVariant[key][sup]) {
            groutByVariant[key][sup] = String(code);
          }
        });
      }
    });

    const lookupGrout = (...keys: string[]): Record<string, string> => {
      for (const k of keys) {
        const lower = k.toLowerCase().trim();
        if (lower && groutByVariant[lower]) return groutByVariant[lower];
      }
      return {};
    };

    // ─── Source 1: commercial.vision_variants (preferred) ──────────────
    const visionVariants = unwrap(commercialData?.vision_variants);
    if (Array.isArray(visionVariants) && visionVariants.length > 0) {
      visionVariants.forEach((v: any) => {
        // Filter to this product only — vision_variants may be shared across
        // all products in a chunk and contain other product's rows.
        const vName = String(v?.name || '').trim();
        const vProduct = String(v?.product || v?.product_name || '').trim();
        const matchesProduct =
          !vProduct ||
          normalizeMatch(vProduct) === productNameNorm ||
          normalizeMatch(vName).includes(productNameNorm);
        if (!matchesProduct) return;

        const color = String(v?.color || '').trim();
        const pattern = String(v?.pattern || '').trim();
        const size = String(v?.format || v?.size || '').trim();
        const sku = String(v?.sku || v?.sku_code || '').trim();

        variants.push({
          sku: sku || '—',
          name: vName || [productNameUpper, pattern, color].filter(Boolean).join(' '),
          color: color || '—',
          pattern: pattern || '—',
          size: size || '—',
          groutCodes: lookupGrout(vName, color, sku),
        });
      });
    }

    // ─── Source 2: commercial.sku_codes (legacy fallback) ──────────────
    if (variants.length === 0) {
      const skuCodes = unwrap(commercialData?.sku_codes);
      if (skuCodes && typeof skuCodes === 'object' && !Array.isArray(skuCodes)) {
        Object.entries(skuCodes as Record<string, unknown>).forEach(([key, value]) => {
          // First segment of the key identifies the product
          // ("valenova_blue_30x60" → "VALENOVA").
          const keyBase = normalizeMatch(key.split('_')[0]);
          if (keyBase !== productNameNorm) return;

          const parts = key.toLowerCase().split('_');
          const sizeMatch = key.match(/(\d+)[xX](\d+)/);
          const size = sizeMatch ? `${sizeMatch[1]}×${sizeMatch[2]}` : '—';

          const colorKeywords = ['white', 'clay', 'sand', 'taupe', 'bordeaux', 'anthracite', 'anth', 'brown', 'mint', 'green', 'grey', 'gray', 'blue', 'red', 'black', 'beige', 'ivory', 'cream'];
          const color = parts.find(p => colorKeywords.includes(p)) || '';
          const colorLabel = color === 'anth' ? 'Anthracite' : color ? color.charAt(0).toUpperCase() + color.slice(1) : '—';

          const patternKeywords = ['3d', 'cloth', 'mosaic', 'waffle', 'wave', 'relief'];
          const pattern = parts.find(p => patternKeywords.includes(p)) || '';
          const patternLabel = pattern === '3d' ? '3D Relief' : pattern ? pattern.charAt(0).toUpperCase() + pattern.slice(1) : '—';

          const nameParts = parts.filter(p =>
            !colorKeywords.includes(p) && !patternKeywords.includes(p) && !/^\d+x\d+$/.test(p),
          );
          const nameLabel = nameParts.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
          const variantName = [nameLabel, patternLabel !== '—' ? patternLabel : '', colorLabel !== '—' ? colorLabel : '']
            .filter(Boolean).join(' ').trim();

          variants.push({
            sku: String(value),
            name: variantName || key,
            color: colorLabel,
            pattern: patternLabel,
            size,
            groutCodes: lookupGrout(variantName, colorLabel, color, key),
          });
        });
      }
    }

    // Three sources can emit one physical variant in different shapes: SKU format,
    // casing, unit-trailing sizes, partially-populated patterns.
    const isMoreInformativeSku = (a: string, b: string): boolean => {
      // Prefer non-sentinel, then non-compound (no "/"), then numeric, then shorter
      if (a === DISPLAY_SENTINEL && b !== DISPLAY_SENTINEL) return false;
      if (b === DISPLAY_SENTINEL && a !== DISPLAY_SENTINEL) return true;
      const aCompound = a.includes('/');
      const bCompound = b.includes('/');
      if (aCompound !== bCompound) return !aCompound;
      const aNumeric = /^\d+$/.test(a);
      const bNumeric = /^\d+$/.test(b);
      if (aNumeric !== bNumeric) return aNumeric;
      return a.length < b.length;
    };
    const pickBetter = (a: string, b: string): string => {
      if (!a || a === DISPLAY_SENTINEL) return b || a;
      if (!b || b === DISPLAY_SENTINEL) return a;
      // Prefer the longer non-sentinel value (more info: "12 Patterns" > "—",
      // "11,8x11,8 cm" > "11,8x11,8")
      return b.length > a.length ? b : a;
    };

    const groups = new Map<string, Variant>();
    for (const v of variants) {
      // Dedup key: normalized name + color + size-without-unit. SKUs and grout
      // codes are NOT in the key — they're allowed to differ between siblings.
      const key = [
        normVariantName(v.name),
        normColor(v.color),
        sizeDedupKey(v.size),
      ].join('|');
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, { ...v, groutCodes: { ...v.groutCodes } });
        continue;
      }
      existing.sku = isMoreInformativeSku(v.sku, existing.sku) ? v.sku : existing.sku;
      existing.name = pickBetter(existing.name, v.name);
      existing.color = pickBetter(existing.color, v.color);
      existing.pattern = pickBetter(existing.pattern, v.pattern);
      existing.size = pickBetter(existing.size, v.size);
      // Union grout codes — keep first non-empty per supplier
      for (const [sup, code] of Object.entries(v.groutCodes || {})) {
        if (code && !existing.groutCodes[sup]) existing.groutCodes[sup] = code;
      }
    }

    return Array.from(groups.values());
  };

  const productVariants = extractVariants();


  // Certs live on top-level metadata OR under compliance.certifications, and the catalog
  // extractor propagates catalog-level certs to every product in the document.
  const extractCertList = (val: unknown): string[] => {
    if (!val) return [];
    const inner = (val && typeof val === 'object' && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (Array.isArray(inner)) {
      return (inner as unknown[]).map(v => String(v).trim()).filter(Boolean);
    }
    if (typeof inner === 'string') {
      return inner.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    }
    return [];
  };
  const complianceFlagChips: string[] = (() => {
    const out: string[] = [];
    for (const bag of [complianceData, allData] as Array<Record<string, unknown> | undefined>) {
      for (const [k, v] of Object.entries(bag || {})) {
        const label = complianceFlagLabel(k);
        if (label && isAffirmative(v)) out.push(label);
      }
    }
    return out;
  })();
  const certList: string[] = (() => {
    const candidates: string[] = [
      ...extractCertList(complianceData?.certifications),
      ...extractCertList(allData?.certifications),
      ...extractCertList(complianceData?.standards),
      ...extractCertList(allData?.standards),
      ...complianceFlagChips,
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of candidates) {
      const cert = normCertName(raw);
      const norm = cert.toLowerCase().replace(/[\s-]/g, '');
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(cert);
    }
    for (const r of recordedCerts) {
      if (r.standard && !out.some(c => certMatches(c, r.standard))) out.push(r.standard);
    }
    return out;
  })();
  const certSource = extractValue(complianceData?.certifications_source);

  const findCertificateDoc = (standard: string) => kbDocs.find(
    d => ['certification', 'compliance', 'regulation'].includes(d.relationship_type)
      && (certMatches(standard, `${d.title} ${d.summary ?? ''}`.trim())
        || mentionsStandard(d.content_markdown || d.content, standard)),
  );

  const openKnowledgeDoc = (docId?: string | null) => {
    setActiveTab('knowledge');
    if (!docId) return;
    window.setTimeout(() => {
      document.getElementById(`kb-doc-${docId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const publishKbDoc = async (docId: string, title: string) => {
    if (!window.confirm(`Publish "${title}"?

It becomes searchable from this product and by the agents. Its visibility stays as it is (private documents are not on the public knowledge base).`)) return;
    setPublishingDocId(docId);
    const { error } = await supabase.from('kb_docs').update({ status: 'published' }).eq('id', docId);
    setPublishingDocId(null);
    if (error) {
      toast({ title: 'Document not published', description: error.message, variant: 'destructive' });
      return;
    }
    setKbReload(n => n + 1);
  };

  // Remaining fields that still render as a normal key/value card.
  const certifications = {
    'Eco Friendly': extractValue(allData?.eco_friendly) || extractValue(complianceData?.eco_friendly),
    'Sustainability Rating': extractValue(allData?.sustainability_rating) || extractValue(complianceData?.sustainability_rating),
    'Fire Rating': extractValue(complianceData?.fire_rating) || extractValue(allData?.fire_rating),
  };

  // Renders the certifications section: a header, chip list, and the
  // remaining key/value fields below. Hidden entirely when there is nothing.
  const renderCertificationsCard = () => {
    const hasChips = certList.length > 0;
    const hasFields = Object.values(certifications).some(v => v && v !== 'N/A' && v !== '');
    if (!hasChips && !hasFields) return null;
    return (
      <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            Certifications & Compliance
          </h3>
        </div>
        {hasChips && (
          <div className="mb-4">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              Certifications
              {certSource === 'catalog_knowledge' && (
                <span className="ml-2 normal-case font-normal text-[10px] text-muted-foreground/60">
                  (catalog-wide)
                </span>
              )}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {certList.map(cert => {
                const record = recordedCerts.find(r => certMatches(cert, r.standard));
                const doc = findCertificateDoc(cert);
                const chipClass = 'text-[11px] font-semibold px-2.5 py-0.5 bg-primary/10 border-primary/30 text-primary';
                if (!record && !doc) {
                  return <Badge key={cert} variant="outline" className={chipClass}>{cert}</Badge>;
                }
                const verdict = record ? presentValidity(record.validity) : null;
                const dot = verdict?.tone === 'success' ? 'bg-green-600'
                  : verdict?.tone === 'warning' ? 'bg-amber-600'
                  : verdict?.tone === 'error' ? 'bg-red-600' : 'bg-muted-foreground';
                const title = record
                  ? [
                      verdict?.label,
                      record.certificate_number && `No. ${record.certificate_number}`,
                      record.issuer,
                      record.valid_until && `until ${record.valid_until}`,
                    ].filter(Boolean).join(' · ')
                  : `Document: ${doc?.title}`;
                return (
                  <button
                    key={cert}
                    type="button"
                    title={`${title} — open in Knowledge`}
                    onClick={() => openKnowledgeDoc(doc?.id)}
                    className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Badge variant="outline" className={`${chipClass} gap-1.5 cursor-pointer hover:bg-primary/20`}>
                      {record && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />}
                      {cert}
                    </Badge>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {hasFields && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(certifications)
              .filter(([, v]) => v && v !== 'N/A' && v !== '')
              .map(([key, value]) => (
                <div key={key} className="bg-muted/30 rounded-lg p-3">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">{key}</p>
                  <p className="text-xs font-semibold">{displayValue(renderValue(value))}</p>
                </div>
              ))}
          </div>
        )}
      </div>
    );
  };

  // Helper function to safely render any value (handles objects, arrays, primitives).
  // Strips internal metadata keys (confidence, source, extraction_method) that
  // should never be shown to end users.
  const INTERNAL_KEYS = new Set(['confidence', 'source', 'extraction_method', 'extraction_timestamp']);

  const renderValue = (value: unknown): string => {
    if (value === null || value === undefined) return 'N/A';

    // Handle {value, confidence} objects FIRST — extract just the value
    if (typeof value === 'object' && value !== null && 'value' in value) {
      const obj = value as Record<string, unknown>;
      const innerValue = obj.value;
      if (innerValue === null || innerValue === undefined) return 'N/A';
      return renderValue(innerValue); // Recurse to handle nested structures
    }

    // Handle arrays
    if (Array.isArray(value)) {
      return value.map(v => renderValue(v)).filter(v => v !== 'N/A').join(', ');
    }

    // Handle plain objects — format as readable key: value pairs,
    // skipping internal/metadata keys
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !INTERNAL_KEYS.has(k));
      if (entries.length === 0) return 'N/A';
      // If only one meaningful entry, just show the value
      if (entries.length === 1) return renderValue(entries[0][1]);
      return entries
        .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${renderValue(v)}`)
        .join(', ');
    }

    // Handle primitives
    return String(value);
  };

  // Helper function to render metadata category.
  // `lowConfidenceKeys` — optional set of display keys whose values were
  // extracted with confidence < LOW_CONFIDENCE_THRESHOLD. Populated by the
  // dynamic-discovery sections that have direct access to wrappers.
  // Low-confidence cells render at reduced opacity with a tooltip so users
  // know the value is less trustworthy than the un-marked ones.
  const renderMetadataCategory = (
    title: string,
    data: Record<string, unknown>,
    lowConfidenceKeys?: Set<string>,
    icon?: React.ReactNode,
    compact = false,
  ) => {
    const filteredData = Object.entries(data).filter(([, value]) => {
      const str = renderValue(value);
      return str && str !== 'N/A' && str !== '';
    });
    if (filteredData.length === 0) return null;

    // CSS hex colors are exactly 3, 4, 6, or 8 chars after the `#` (rgb / rgba / rrggbb / rrggbbaa).
    // 5 and 7 char strings are not valid CSS — exclude them so we don't render bogus swatches.
    const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

    return (
      <div className="dashboard-card rounded-2xl border-0 shadow-sm p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2 border-b border-hairline pb-3">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">{icon}{title}</h3>
        </div>
        <div className={compact ? 'grid grid-cols-1 gap-y-5' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-10 gap-y-5'}>
          {filteredData.map(([key, value]) => {
            const str = renderValue(value);
            const lowConf = lowConfidenceKeys?.has(key) ?? false;
            const lowConfClass = lowConf ? 'opacity-60' : '';
            const lowConfTitle = lowConf ? 'Low extraction confidence — verify against source' : undefined;

            // Hex color values → render as color swatch + code
            if (HEX_RE.test(str)) {
              return (
                <div
                  key={key}
                  title={lowConfTitle}
                  className={`min-w-0 ${lowConfClass}`}
                >
                  <p className="text-[11px] font-medium text-muted-foreground">{key}{lowConf && <span className="ml-1 text-amber-500">·</span>}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="inline-block w-4 h-4 rounded border border-border/50 flex-shrink-0" style={{ backgroundColor: str }} />
                    <span className="text-sm font-semibold">{str}</span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={key}
                title={lowConfTitle}
                className={`min-w-0 ${!compact && str.length > 56 ? 'sm:col-span-2 lg:col-span-3' : ''} ${lowConfClass}`}
              >
                <p className="text-[11px] font-medium text-muted-foreground">{key}{lowConf && <span className="ml-1 text-amber-500">·</span>}</p>
                <p className="mt-1 text-sm font-semibold leading-snug break-words">{displayValue(str)}</p>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Helper function to render product variants table.
  // Columns are: SKU, Variant, Color, Pattern, Size, then ONE column per
  // grout supplier that actually has data for at least one variant.
  // Grout suppliers come from commercial.grout_color_codes via extractVariants().
  const renderVariantsTable = () => {
    if (productVariants.length === 0) return null;

    // Union of supplier keys across all variants, ordered canonically.
    const SUPPLIER_ORDER = ['mapei', 'kerakoll', 'isomat', 'technica'] as const;
    const supplierSet = new Set<string>();
    productVariants.forEach(v => {
      Object.keys(v.groutCodes || {}).forEach(s => supplierSet.add(s));
    });
    const suppliers: string[] = [
      ...SUPPLIER_ORDER.filter(s => supplierSet.has(s)),
      ...Array.from(supplierSet).filter(s => !(SUPPLIER_ORDER as readonly string[]).includes(s)),
    ];

    const colorSwatch = (color: string): string => {
      const c = color.toLowerCase();
      const map: Record<string, string> = {
        white: '#f5f5f5', anthracite: '#424242', sand: '#c2b280',
        bordeaux: '#800020', brown: '#795548', mint: '#98ff98',
        green: '#4caf50', grey: '#9e9e9e', gray: '#9e9e9e',
        taupe: '#8b8589', clay: '#b5651d', blue: '#1e88e5',
        red: '#e53935', black: '#212121', beige: '#d7c9a7',
        ivory: '#fffff0', cream: '#f5f0e1',
      };
      return map[c] || '#e0e0e0';
    };

    return (
      <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Product Variants ({productVariants.length})
          </h3>
        </div>
        <div className="overflow-hidden -mx-6 -mb-6 mt-2">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                <tr className="text-[11px] font-semibold text-muted-foreground">
                  <th className="text-left px-6 py-2.5 whitespace-nowrap">SKU</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Variant Name</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Color</th>
                  <th className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">Pattern</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Size</th>
                  {suppliers.map(sup => (
                    <th key={sup} className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">
                      {displayValue(sup)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {productVariants.map((variant, index) => (
                  <tr
                    key={`${variant.sku}-${index}`}
                    className="border-b border-hairline hover:bg-surface-hover transition-colors"
                  >
                    <td className="px-6 py-2 font-mono font-semibold whitespace-nowrap">{variant.sku}</td>
                    <td className="px-3 py-2 font-medium break-words">{normVariantName(variant.name)}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full border border-border/50 flex-shrink-0"
                          style={{ backgroundColor: colorSwatch(variant.color) }}
                        />
                        {normColor(variant.color)}
                      </span>
                    </td>
                    <td className="hidden md:table-cell px-3 py-2 text-muted-foreground">{normPattern(variant.pattern)}</td>
                    <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{normSize(variant.size)}</td>
                    {suppliers.map(sup => (
                      <td key={sup} className="hidden md:table-cell px-3 py-2 font-mono text-muted-foreground">
                        {variant.groutCodes[sup] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };


  // ─── Completeness infrastructure (category-agnostic) ────────────────────────
  // The Details tab must surface EVERY metadata field that has a value,
  // regardless of category. `consumedKeys` tracks every raw metadata key that
  // a curated/structured renderer has already shown, so the catch-all at the
  // bottom can render literally everything else without duplication.
  const consumedKeys = new Set<string>([
    // Key Specs sidebar (summary) + packaging block
    'factory_name', 'factory_group_name', 'brand', 'origin', 'country_of_origin',
    'collection', 'material_category', 'zone_intent', 'body_type', 'finish',
    'material_subtype', 'available_sizes', 'dimensions', 'size', 'thickness_mm', 'edge_type',
    'pieces_per_box', 'patterns_count',
    'm2_per_box', 'm2_per_pallet',
    'weight_per_box_kg', 'weight_kg',
    'boxes_per_pallet', 'weight_per_pallet_kg',
    'pallet_dimensions_cm', 'per_variant',
    // Appearance card
    'color', 'colors_from_vision', 'primary_color_hex', 'colour_options',
    'pattern', 'texture', 'textures', 'category', 'subcategory',
    'v_rating', 'color_variation', 'visual_effect', 'vision_description', 'detected_text',
    // Certifications card
    'certifications', 'standards', 'certifications_source', 'eco_friendly',
    'sustainability_rating', 'fire_rating',
    // Commercial card + Variants table
    'product_codes', 'sku_codes', 'grout_color_codes',
    'vision_variants', 'product_table',
    // Internal / non-display / blobs
    'extraction_timestamp', 'extraction_method', 'confidence_scores',
    'source_page', 'chunk_index', 'product_name', 'name', 'description',
    'long_description', 'image_url', 'images', 'vision_confidence',
    // Dimensions card
    ...DIMENSION_KEYS,
  ]);

  // Look up a registry field key across the top-level metadata and every known
  // nested group, so flat OR grouped storage both resolve. Returns the display
  // string + the raw wrapper (for low-confidence detection).
  const registryNestedGroups: Array<Record<string, unknown>> = [
    allData as Record<string, unknown>,
    materialPropsData as Record<string, unknown>,
    performanceData as Record<string, unknown>,
    applicationData as Record<string, unknown>,
    designData as Record<string, unknown>,
    appearanceData as Record<string, unknown>,
    commercialData as Record<string, unknown>,
    packagingData as Record<string, unknown>,
    complianceData as Record<string, unknown>,
    ...Object.values(
      (allData?.unregistered_spec_fields && typeof allData.unregistered_spec_fields === 'object'
        ? allData.unregistered_spec_fields
        : {}) as Record<string, unknown>,
    ).filter((g): g is Record<string, unknown> => !!g && typeof g === 'object' && !Array.isArray(g)),
  ];
  const lookupRegistryField = (key: string): { value: string; raw: unknown } | null => {
    for (const grp of registryNestedGroups) {
      if (grp && typeof grp === 'object' && Object.prototype.hasOwnProperty.call(grp, key)) {
        const raw = grp[key];
        const v = extractValue(raw);
        if (v && v !== 'N/A' && v !== '') return { value: v, raw };
      }
    }
    return null;
  };

  // Per-section heading icon. Falls back to a neutral icon for unmapped keys.
  const sectionIcon = (key: string): React.ReactNode => {
    const map: Record<string, React.ReactNode> = {
      material_specs: <Settings2 className="h-4 w-4" />,
      electrical_specs: <Settings2 className="h-4 w-4" />,
      thermal_performance: <Activity className="h-4 w-4" />,
      water_performance: <Droplets className="h-4 w-4" />,
      performance: <Activity className="h-4 w-4" />,
      application: <Wrench className="h-4 w-4" />,
      installation: <Wrench className="h-4 w-4" />,
      dimensions: <Ruler className="h-4 w-4" />,
      features: <Star className="h-4 w-4" />,
      coverage: <Ruler className="h-4 w-4" />,
      care: <Droplets className="h-4 w-4" />,
      design: <Sparkles className="h-4 w-4" />,
      commercial: <ShoppingCart className="h-4 w-4" />,
    };
    return map[key] || <Layers className="h-4 w-4" />;
  };

  const CERT_OWNED_KEYS = new Set(['certifications', 'standards']);
  const modelTable = buildModelTable([
    allData as Record<string, unknown>,
    allData?._discovered_extra as Record<string, unknown> | undefined,
  ]);
  modelTable?.consumed.forEach(k => consumedKeys.add(k));
  const modelColumnKeys = new Set(modelTable?.columns.map(c => c.key) ?? []);
  // One registry section as a card; every field it renders is marked consumed.
  const registrySizes = new Map<string, number>();
  const WIDE_SECTION_FIELDS = 6;
  const registrySectionData = (
    section: ReturnType<typeof fieldRegistry.sections>[number],
    extras: Array<{ label: string; value: string }> = [],
  ) => {
    const data: Record<string, unknown> = {};
    const lowConf = new Set<string>();
    for (const field of section.fields) {
      // Per-key sensitivity gate; an unresolved verdict (null) withholds.
      if (fieldRegistry.isInternalField(field.key) !== false) {
        consumedKeys.add(field.key);
        continue;
      }
      if (CERT_OWNED_KEYS.has(field.key) || complianceFlagLabel(field.key) || modelColumnKeys.has(field.key)) {
        consumedKeys.add(field.key);
        continue;
      }
      if (isContactKey(field.key) || isNoiseSpecKey(field.key)) continue;
      const hit = lookupRegistryField(field.key);
      if (!hit) continue;
      consumedKeys.add(field.key);
      const shown = summariseSkuMap(hit.raw) ?? describeValue(hit.raw) ?? hit.value;
      // A field whose value is the product's own name repeats the title.
      if (typeof shown === 'string' && normalizeMatch(shown) === productNameNorm) continue;
      data[field.label] = shown;
      if (isLowConfidence(hit.raw)) lowConf.add(field.label);
    }
    for (const e of extras) if (!(e.label in data)) data[e.label] = e.value;
    return { data, lowConf };
  };
  const renderRegistrySection = (
    section: ReturnType<typeof fieldRegistry.sections>[number],
    extras: Array<{ label: string; value: string }> = [],
    wide = false,
  ) => {
    const { data, lowConf } = registrySectionData(section, extras);
    const size = Object.keys(data).length;
    if (size === 0) return null;
    registrySizes.set(section.key, size);
    return (
      <React.Fragment key={section.key}>
        {renderMetadataCategory(section.label, data, lowConf, sectionIcon(section.key), !(wide && size >= WIDE_SECTION_FIELDS))}
      </React.Fragment>
    );
  };

  const SPECIAL_SECTION_KEYS = new Set(['appearance', 'certifications', 'compliance', 'packaging', 'commercial', 'dimensions', 'material_properties']);
  // Rendered inside the Specifications card rather than as a card of their own.
  const MERGED_INTO_SPECS = new Set(['thermal_performance']);
        const computeLeftovers = () => {
          // ── Sensitivity (#368 PD-1) ──────────────────────────────────
          // Everything above this point is gated by SECTION: stock, cost, listings,
          // movements each ask whether this viewer may see that section. This block is not
          // a section — it is a walker over whatever keys the product happens to carry, so
          // section gating does not reach it.
          const canSeeInternalFields = canSeeCost;
          const withholdKey = (key: string): boolean => {
            if (canSeeInternalFields) return false;
            const verdict = fieldRegistry.isInternalField(key);
            return verdict !== false;
          };

          // Groups the registry already rendered above — their leftover inner
          // fields go to the generic bucket (not a duplicate titled card).
          const KNOWN_GROUPS = new Set([
            'design', 'appearance', 'material_properties', 'application',
            'commercial', 'packaging', 'performance', 'compliance', 'dimensions',
            '_extraction_metadata',
          ]);
          const seen = new Set<string>();
          const leafExtras: Array<{ key: string; label: string; value: string; hint?: string }> = [];

          // Collect the displayable, not-yet-consumed leaf fields of an object.
          const keyLabel = (k: string): string => {
            if (/\p{Ll}\p{Lu}/u.test(k)) return modelColumnLabel(k.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, '_').toLowerCase());
            return /[A-Z]/.test(k) || /^\d/.test(k) ? k : modelColumnLabel(k);
          };
          const collectFields = (obj: Record<string, unknown>, own?: { unit: string }) => {
            const out: Array<{ key: string; label: string; value: string }> = [];
            for (const [ik, iv] of Object.entries(obj)) {
              if (!ik || ik.startsWith('_')) continue;
              if (consumedKeys.has(ik) || (!own && seen.has(ik))) continue;
              if (withholdKey(ik) || isNoiseSpecKey(ik) || isContactKey(ik) || complianceFlagLabel(ik) || isProvenanceRecord(iv)) continue;
              const described = summariseSkuMap(iv) ?? describeValue(iv) ?? extractValue(iv);
              if (!described || described === 'N/A' || described === 'undefined' || described === 'null') continue;
              const str = own?.unit && /^-?[\d.,]+$/.test(described) ? `${described} ${own.unit}` : described;
              if (!own) seen.add(ik);
              out.push({ key: ik, label: keyLabel(ik), value: str });
            }
            return out;
          };

          // AI-discovered unknown attributes → generic bucket.
          const discoveredExtra = allData?._discovered_extra;
          if (discoveredExtra && typeof discoveredExtra === 'object' && !Array.isArray(discoveredExtra)) {
            leafExtras.push(...collectFields(discoveredExtra as Record<string, unknown>));
          }

          // Walk every top-level metadata key.
          Object.entries(allData || {}).forEach(([k, v]) => {
            if (k.startsWith('_')) return;
            if (consumedKeys.has(k) || withholdKey(k) || isNoiseSpecKey(k) || isContactKey(k) || complianceFlagLabel(k) || isProvenanceRecord(v)) return;
            const inner = (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>))
              ? (v as Record<string, unknown>).value
              : v;

            // The importer parks fields it cannot place under named groups; each group is read on
            // its own, so a spec list joins the rest and a per-model table keeps its own card.
            if (k === 'unregistered_spec_fields' && inner && typeof inner === 'object' && !Array.isArray(inner)) {
              for (const [gk, gv] of Object.entries(inner as Record<string, unknown>)) {
                if (gk.startsWith('_')) continue;
                if (gv && typeof gv === 'object' && !Array.isArray(gv)) {
                  const generic = /^other_spec/.test(gk);
                  const groupFields = collectFields(gv as Record<string, unknown>, generic ? undefined : { unit: keyUnit(gk) });
                  if (groupFields.length === 0) continue;
                  leafExtras.push(...groupFields.map(f => ({ ...f, hint: generic ? '' : gk })));
                } else {
                  const text = describeValue(gv);
                  if (text) leafExtras.push({ key: gk, label: modelColumnLabel(gk), value: text });
                }
              }
              return;
            }

            // Nested group (object, not array) → descend.
            if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
              const fields = collectFields(inner as Record<string, unknown>);
              if (fields.length === 0) return;
              if (KNOWN_GROUPS.has(k)) {
                // Already-titled above — surface only its leftovers generically.
                leafExtras.push(...fields);
              } else {
                // Brand-new group the registry never heard of → its own card,
                // headline derived from the data.
                leafExtras.push(...fields.map(f => ({ ...f, hint: k })));
              }
              return;
            }

            // Flat orphan leaf.
            if (consumedKeys.has(k) || seen.has(k)) return;
            const str = summariseSkuMap(v) ?? describeValue(v) ?? extractValue(v);
            if (!str || str === 'N/A' || str === '' || str === 'undefined' || str === 'null') return;
            seen.add(k);
            leafExtras.push({ key: k, label: keyLabel(k), value: str });
          });

          return placeFields(fieldRegistry.snapshot?.fields ?? [], leafExtras);
        };

  fieldRegistry
    .sections(resolveProductCategory(product.metadata, product.type, product.category))
    .filter(section => !SPECIAL_SECTION_KEYS.has(section.key) || section.key === 'material_properties')
    .forEach(section => renderRegistrySection(section));
  const leftovers = computeLeftovers();
  const extrasFor = (key: string): Array<{ label: string; value: string }> =>
    (leftovers.get(key) ?? []).map(f => ({ label: f.label, value: f.value }));
  const isCardSectionKey = (key: string) => !SPECIAL_SECTION_KEYS.has(key) && !MERGED_INTO_SPECS.has(key)
    && key !== 'application' && key !== 'other';
  // A section with ONE row is a fact, not a card: it joins Key Specifications instead.
  const foldedSectionKeys = new Set<string>();
  const foldedSpecRows: Array<{ label: string; value: unknown }> = [];
  {
    const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
    const sectionKeys = new Set(sections.map(s => s.key));
    for (const s of sections.filter(s => isCardSectionKey(s.key))) {
      const rows = Object.entries(registrySectionData(s, extrasFor(s.key)).data);
      if (rows.length !== 1) continue;
      foldedSectionKeys.add(s.key);
      foldedSpecRows.push({ label: rows[0][0], value: rows[0][1] });
    }
    for (const [key, fields] of leftovers.entries()) {
      if (sectionKeys.has(key) || !isCardSectionKey(key) || fields.length !== 1) continue;
      foldedSectionKeys.add(key);
      foldedSpecRows.push({ label: fields[0].label, value: fields[0].value });
    }
  }
  // The general specification rows ('other' + merged sections + unplaced extras + single-row sections) live in Key Specifications.
  const generalSpecRows = (() => {
    const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
    const extras = [
      ...[...MERGED_INTO_SPECS].flatMap(key => extrasFor(key)),
      ...extrasFor('other'),
      ...[...leftovers.keys()]
        .filter(key => SPECIAL_SECTION_KEYS.has(key) && key !== 'material_properties' && key !== 'appearance')
        .flatMap(key => extrasFor(key)),
    ];
    const generalSections = sections.filter(s => s.key === 'other' || MERGED_INTO_SPECS.has(s.key));
    const data: Record<string, unknown> = {};
    for (const s of generalSections) Object.assign(data, registrySectionData(s).data);
    for (const e of extras) if (!(e.label in data)) data[e.label] = e.value;
    for (const r of foldedSpecRows) if (!(r.label in data)) data[r.label] = r.value;
    return Object.entries(data).map(([label, value]) => ({ label, value }));
  })();

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      {/* grid-cols-1 caps the implicit grid track to the dialog width (the base
          DialogContent is display:grid with an auto column that otherwise sizes
          to max-content and overflows on mobile); min-w-0 lets children shrink
          and wrap. Tighter padding on mobile. */}
      <DialogContent onOpenAutoFocus={(e) => e.preventDefault()} className="focus:outline-none focus-visible:outline-none focus-visible:ring-0 max-w-[min(96vw,88rem)] max-h-[90vh] overflow-y-auto overflow-x-hidden grid-cols-1 [&>*]:min-w-0 p-4 sm:p-6">
        {/* Header with Factory/Brand Info + Quick Actions.
            Quote-based platform — no pricing/stock shown. Action buttons live
            in the header so users can quote / save from the first screen. */}
        <DialogHeader className="border-b pb-4 text-left">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0 sm:flex-1">
              <div className="flex items-center gap-2 mb-2 min-w-0">
                <Factory className="h-5 w-5 text-muted-foreground shrink-0" />
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold truncate">{factory}</span>
                  {factory !== '—' && (
                    <button
                      type="button"
                      onClick={() => navigate(`/brand/${factory.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`)}
                      className="text-xs text-primary hover:underline shrink-0"
                      title="View brand knowledge page"
                    >
                      Brand page →
                    </button>
                  )}
                  {origin && (
                    <>
                      <span className="text-muted-foreground/40">•</span>
                      <span className="text-sm text-muted-foreground truncate">{origin}</span>
                    </>
                  )}
                </div>
              </div>
              <DialogTitle className="text-2xl sm:text-3xl mb-1 break-words tracking-tight" style={{ fontWeight: 700 }}>
                {safeString(product.name, 'Unnamed Product')}
              </DialogTitle>
              {(() => {
                // The collection only when it says something the name does not; the SKU only when there is one.
                const bareCollection = normalizeMatch(collection || '').replace(/\b(COLLECTION|SERIES|LINE|RANGE)\b/g, '').replace(/\s+/g, ' ').trim();
                const showCollection = !!collection && bareCollection !== '' && bareCollection !== productNameNorm;
                const sku = safeString(product.sku);
                if (!showCollection && !sku) return null;
                return (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                    {showCollection && <span className="font-medium">{collection}</span>}
                    {showCollection && sku && <span className="text-muted-foreground/40">•</span>}
                    {sku && <span>SKU {sku}</span>}
                  </div>
                );
              })()}
              {/* Key facets at a glance — same computed values as the spec cards below. */}
              <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                {material && material !== '—' && (
                  <span className="inline-flex items-center gap-1.5 text-xs rounded-sm border border-border bg-muted px-2.5 py-1">
                    <span className="text-muted-foreground">Material</span><span className="font-medium text-foreground">{material}</span>
                  </span>
                )}
                {primaryColors && (() => {
                  const options = Array.isArray(allData?.colour_options) ? allData.colour_options.length : 0;
                  const count = Math.max(options, primaryColors.split(',').filter(c => c.trim()).length);
                  return (
                    <span className="inline-flex items-center gap-1.5 text-xs rounded-sm border border-border bg-muted px-2.5 py-1">
                      <span className="text-muted-foreground">Colour</span>
                      <span className="font-medium text-foreground">{count > 1 ? `${count} colours` : primaryColors.split(',')[0].trim()}</span>
                    </span>
                  );
                })()}
                {finish && finish !== '—' && (
                  <span className="inline-flex items-center gap-1.5 text-xs rounded-sm border border-border bg-muted px-2.5 py-1">
                    <span className="text-muted-foreground">Finish</span><span className="font-medium text-foreground">{finish}</span>
                  </span>
                )}
                {formatList.length === 0 && size && size !== 'N/A' && size !== '—' && (
                  <span className="inline-flex items-center gap-1.5 text-xs rounded-sm border border-border bg-muted px-2.5 py-1">
                    <span className="text-muted-foreground">Size</span><span className="font-medium text-foreground">{String(size).split(',')[0].trim()}</span>
                  </span>
                )}
              </div>
            </div>
            {/* Actions, then the formats under them: the right column balances the name on the left. */}
            <div className="flex flex-col gap-4 flex-shrink-0 sm:items-end">
            <div className="flex flex-wrap items-center gap-2 pr-8">
              <AddToQuoteButton
                productId={product.id}
                productName={product.name}
                productImage={currentImage?.url}
                variant="default"
                size="sm"
                className="text-xs"
                category={resolveUploadCategory(product.metadata?.material_category || product.type || product.category)}
                materialType={asMetaString(product.metadata?.material_category)}
              />
              <AddToMoodboardButton
                productId={product.id}
                productName={product.name}
                productImage={currentImage?.url}
                variant="outline"
                size="sm"
                className="text-xs"
                category={resolveUploadCategory(product.metadata?.material_category || product.type || product.category)}
                materialType={asMetaString(product.metadata?.material_category)}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="text-xs gap-1.5">
                    More
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      navigate(buildTestOnRoomUrl({ productId: product.id, productName: product.name, productImage: currentImage?.url }));
                      onClose();
                    }}
                  >
                    <Wand2 className="h-3.5 w-3.5 mr-2" />
                    Test on a room
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    title="See this product tiled on a room surface at its real size — no credits"
                    onSelect={() => { navigate(`/visualizer?product=${product.id}`); onClose(); }}
                  >
                    <Grid3x3 className="h-3.5 w-3.5 mr-2" />
                    See it on a surface
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      navigate(buildProductStudioUrl({
                        productId: product.id,
                        productName: product.name,
                        productImage: currentImage?.url,
                        mode: 'product-shot',
                      }));
                      onClose();
                    }}
                  >
                    <Package className="h-3.5 w-3.5 mr-2" />
                    Catalog shot
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      navigate(buildProductStudioUrl({
                        productId: product.id,
                        productName: product.name,
                        productImage: currentImage?.url,
                        mode: 'product-lifestyle',
                      }));
                      onClose();
                    }}
                  >
                    <Palette className="h-3.5 w-3.5 mr-2" />
                    Stage in a room
                  </DropdownMenuItem>
                  {creativeStudioAvailable && (
                    <DropdownMenuItem
                      title="A branded social creative on this product's own photo — no image credits"
                      onSelect={() => { navigate(buildCreateAdUrl({ productId: product.id, productName: product.name })); onClose(); }}
                    >
                      <Megaphone className="h-3.5 w-3.5 mr-2" />
                      Create an ad
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
              {formatList.length > 0 && (
                <div className="flex items-end gap-3 sm:pr-8">
                  <span className="text-xs text-muted-foreground pb-0.5">Formats</span>
                  <TileFormatRow formats={formatList} maxBoxPx={44} />
                </div>
              )}
            </div>
          </div>
          {/* Description moved to Details tab — avoids duplication with the
              full description card that also falls back to chunk content. */}
          <DialogDescription className="sr-only">
            Product details for {product.name}
          </DialogDescription>
        </DialogHeader>

        {/* Tabs — end-users see Details / Knowledge / Related.
            Admins additionally see Monitoring / SEO / Pricing after those. */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-6">
          <TabsList className="w-full h-auto flex-nowrap justify-start gap-3 overflow-x-auto bg-transparent p-0 border-b border-border tabs-underline [&>*]:shrink-0 [&>*]:whitespace-nowrap">
            {/* End-user tabs (always visible) */}
            <TabsTrigger value="details" className="flex items-center gap-2">
              <Info className="h-4 w-4" />
              Details
            </TabsTrigger>
            <TabsTrigger value="knowledge" className="flex items-center gap-2">
              <BookOpen className="h-4 w-4" />
              Knowledge
            </TabsTrigger>
            <TabsTrigger value="related" className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" />
              Related
            </TabsTrigger>
            <TabsTrigger value="reviews" className="flex items-center gap-2">
              <Star className="h-4 w-4" />
              Reviews
              {typeof product.review_count === 'number' && product.review_count > 0 && (
                <Badge variant="secondary" className="h-5 px-1.5 text-xs font-normal">
                  {product.review_count}
                </Badge>
              )}
            </TabsTrigger>
            {/* Admin-only tabs (after end-user tabs) */}
            {isAdmin && (
              <>
                <TabsTrigger value="monitoring" className="flex items-center gap-2">
                  <Activity className="h-4 w-4" />
                  Monitoring
                </TabsTrigger>
                <TabsTrigger value="seo" className="flex items-center gap-2">
                  <Search className="h-4 w-4" />
                  SEO
                </TabsTrigger>
                <TabsTrigger value="pricing" className="flex items-center gap-2">
                  <DollarSign className="h-4 w-4" />
                  Pricing
                </TabsTrigger>
              </>
            )}
            {/* Fiscal and Stock carry their OWN gates rather than riding on `isAdmin`
                (= pricing.manage): the warehouse team sets these fields and must be able to
                read them back. */}
            {canSeeFiscal && (
              <TabsTrigger value="fiscal" className="flex items-center gap-2">
                <Ship className="h-4 w-4" />
                Fiscal &amp; Customs
              </TabsTrigger>
            )}
            {canSeeStock && (
              <TabsTrigger value="stock" className="flex items-center gap-2">
                <Boxes className="h-4 w-4" />
                Stock
              </TabsTrigger>
            )}
            {/* Service — what happens to a unit of this product after it is delivered (#343). */}
            {canSeeService && (
              <TabsTrigger value="service" className="flex items-center gap-2">
                <Wrench className="h-4 w-4" />
                Service
              </TabsTrigger>
            )}
          </TabsList>

          {/* Details Tab */}
          <TabsContent value="details" className="mt-6">
            {/* The price, read-only, for anybody who can see the product at all (#405). Seeing a
                price and EDITING one were the same permission (`pricing.manage`), so a member or a
                sales rep saw no price anywhere in the modal — while they see one the moment they
                add the product to a quote. Cost and margin stay on the admin Pricing tab. */}
            {!isAdmin && activeWorkspaceId && (
              <div className="mb-4">
                <ProductPriceLine workspaceId={activeWorkspaceId} productId={product.id} />
              </div>
            )}
            <ProductWarrantyNote productId={product.id} definedOnly />
            {/* Availability, for people who quote but do not run the warehouse. A total and a
                word — no warehouses, no locations, no ledger, no listings. Rendered for anyone
                with availability access; those who also hold `warehouse.manage` get the full
                Stock tab, but keeping the line for them too means one code path, not two. */}
            {canSeeAvailability && activeWorkspaceId && (
              <div className="mb-4">
                <ProductStockPanel
                  productId={product.id}
                  workspaceId={activeWorkspaceId}
                  variant="summary"
                />
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Left Column: Image Slider (3/5 width) */}
          <div className="lg:col-span-3 space-y-4 lg:sticky lg:top-4 self-start">
            {isLoadingImages ? (
              <div className="relative aspect-[4/3] bg-surface-sunken rounded-xl overflow-hidden border border-hairline flex items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : images.length > 0 ? (
              <>
                <div className="relative aspect-[4/3] bg-surface-sunken rounded-xl overflow-hidden border border-hairline group flex items-center justify-center">
                  <img
                    src={currentImage?.url}
                    alt={product.name}
                    className="max-w-full max-h-full object-contain"
                    onError={(e) => {
                      const target = e.target as HTMLImageElement;
                      target.style.display = 'none';
                    }}
                  />
                  {images.length > 1 && (
                    <>
                      <button
                        onClick={handlePrevImage}
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-sm bg-background/90 border border-border/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-sm hover:bg-muted"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        onClick={handleNextImage}
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-sm bg-background/90 border border-border/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-sm hover:bg-muted"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  <div className="absolute bottom-3 right-3 bg-black/70 text-white px-3 py-1.5 rounded-lg text-sm font-medium">
                    {currentImageIndex + 1} / {images.length}
                    {currentImage?.page_number && ` • Page ${currentImage.page_number}`}
                  </div>
                </div>

                {/* Thumbnail Slider */}
                {images.length > 1 && (() => {
                  const thumbStripRef = React.createRef<HTMLDivElement>();
                  const scrollBy = (dir: number) => {
                    thumbStripRef.current?.scrollBy({ left: dir * 200, behavior: 'smooth' });
                  };
                  return (
                    <div className="relative group/thumbs">
                      {/* Left arrow */}
                      <button
                        onClick={() => scrollBy(-1)}
                        className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-sm bg-background/90 border border-border/50 flex items-center justify-center opacity-0 group-hover/thumbs:opacity-100 transition-opacity shadow-sm hover:bg-muted"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      {/* Thumbnails */}
                      <div
                        ref={thumbStripRef}
                        className="flex gap-2 overflow-x-auto px-1"
                        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                      >
                        <style>{'.thumb-strip::-webkit-scrollbar { display: none; }'}</style>
                        {images.map((image, index) => (
                          <button
                            key={image.id}
                            onClick={() => setCurrentImageIndex(index)}
                            className={`flex-shrink-0 w-16 h-16 rounded-lg border-2 overflow-hidden transition-all ${
                              index === currentImageIndex
                                ? 'border-primary ring-1 ring-primary ring-offset-1 ring-offset-background'
                                : 'border-border/50 hover:border-muted-foreground/50 opacity-70 hover:opacity-100'
                            }`}
                          >
                            <img src={image.url} alt={`Thumbnail ${index + 1}`} className="w-full h-full object-cover" loading="lazy" />
                          </button>
                        ))}
                      </div>
                      {/* Right arrow */}
                      <button
                        onClick={() => scrollBy(1)}
                        className="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-sm bg-background/90 border border-border/50 flex items-center justify-center opacity-0 group-hover/thumbs:opacity-100 transition-opacity shadow-sm hover:bg-muted"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="relative aspect-[4/3] bg-surface-sunken rounded-xl overflow-hidden border border-hairline flex items-center justify-center">
                <p className="text-muted-foreground">No images available</p>
              </div>
            )}
          </div>

          {/* Right Column: Technical Details (2/5 width) */}
          <div className="lg:col-span-2 space-y-4">
            {/* The product's own description only; raw catalogue chunks are never shown as one. */}
            {(() => {
              const longDesc = safeString((product as unknown as Record<string, unknown>).long_description);
              const ownDesc = longDesc || safeString(product.description);
              // What the photos show leads, then the catalogue's own words, under one heading.
              const visualDesc = safeString(extractValue(appearanceData?.vision_description));
              const fullDesc = [visualDesc, ownDesc].filter(Boolean).join(' ');
              if (!fullDesc) return null;
              return (
                <div className="dashboard-card rounded-2xl border-0 shadow-sm p-5">
                  <div className="mb-3">
                    <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                      <Info className="h-4 w-4" />
                      Product Description
                    </h3>
                  </div>
                  <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">
                    {fullDesc}
                  </p>
                </div>
              );
            })()}
            {/* Key Specifications Card — category-adaptive.
                Universal rows (Factory, Origin, Collection, Material) always show.
                Category-specific rows are driven by the registry config.
                Packaging subsection only shows for categories that have it. */}
            {(() => {
              const uploadCat = resolveProductCategory(product.metadata, product.type, product.category);

              // ── Universal rows (always shown) ──────────────────────────
              const universalRows: Array<{ label: string; value: string }> = [];
              if (factory !== '—') universalRows.push({ label: 'Brand', value: factory });

              const group = extractValue(allData?.factory_group_name);
              if (group && group !== factory) universalRows.push({ label: 'Brand Group', value: String(group) });
              if (origin) universalRows.push({ label: 'Country of Origin', value: origin });
              if (collection && normalizeMatch(collection) !== productNameNorm) universalRows.push({ label: 'Collection', value: collection });
              universalRows.push({ label: 'Material', value: material });

              // ── Category-specific rows ─────────────────────────────────
              // Each category defines which specs matter most in the sidebar.
              const categorySpecRows: Array<{ label: string; value: string }> = [];

              // Helper to try extracting a value from multiple possible paths
              const tryExtract = (...paths: unknown[]): string | undefined => {
                for (const p of paths) {
                  const v = extractValue(p);
                  if (v && v !== 'N/A' && v !== '—') return v;
                }
                return undefined;
              };

              if (uploadCat === 'tiles') {
                const bodyType = tryExtract(materialPropsData?.body_type, allData?.body_type);
                if (bodyType) categorySpecRows.push({ label: 'Body Type', value: bodyType });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const subtype = tryExtract(materialPropsData?.material_subtype, allData?.material_subtype);
                if (subtype) categorySpecRows.push({ label: 'Subtype', value: subtype });
                if (size !== 'N/A' && formatList.length === 0) categorySpecRows.push({ label: 'Size', value: size });
                if (thickness) categorySpecRows.push({ label: 'Thickness', value: thickness });
                const edgeType = tryExtract(allData?.edge_type, materialPropsData?.rectified);
                if (edgeType) categorySpecRows.push({ label: 'Edge Type', value: edgeType });
              } else if (uploadCat === 'wood') {
                const species = tryExtract(allData?.wood_species, allData?.species);
                if (species) categorySpecRows.push({ label: 'Species', value: species });
                const construction = tryExtract(allData?.wood_type, allData?.construction);
                if (construction) categorySpecRows.push({ label: 'Construction', value: construction });
                const wearLayer = tryExtract(allData?.wear_layer_mm);
                if (wearLayer) categorySpecRows.push({ label: 'Wear Layer', value: `${wearLayer} mm` });
                if (thickness) categorySpecRows.push({ label: 'Total Thickness', value: thickness });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const clickSystem = tryExtract(allData?.click_system);
                if (clickSystem) categorySpecRows.push({ label: 'Click System', value: clickSystem });
                if (size !== 'N/A') categorySpecRows.push({ label: 'Plank Size', value: size });
              } else if (uploadCat === 'lighting') {
                const wattage = tryExtract(allData?.wattage_w, allData?.wattage);
                if (wattage) categorySpecRows.push({ label: 'Wattage', value: `${wattage}W` });
                const lumens = tryExtract(allData?.lumens_lm, allData?.lumens);
                if (lumens) categorySpecRows.push({ label: 'Lumens', value: `${lumens} lm` });
                const colorTemp = tryExtract(allData?.color_temperature_k, allData?.color_temperature);
                if (colorTemp) categorySpecRows.push({ label: 'Color Temp', value: `${colorTemp}K` });
                const cri = tryExtract(allData?.cri_ra, allData?.cri);
                if (cri) categorySpecRows.push({ label: 'CRI', value: `Ra ${cri}` });
                const dimmable = tryExtract(allData?.dimmable);
                if (dimmable) categorySpecRows.push({ label: 'Dimmable', value: dimmable });
                const lampType = tryExtract(allData?.lamp_type);
                if (lampType) categorySpecRows.push({ label: 'Lamp / Socket', value: lampType });
                const ipRating = tryExtract(allData?.ip_rating);
                if (ipRating) categorySpecRows.push({ label: 'IP Rating', value: ipRating });
                categorySpecRows.push({ label: 'Finish', value: finish });
              } else if (uploadCat === 'heating') {
                const heatOutput = tryExtract(allData?.heat_output_w);
                if (heatOutput) categorySpecRows.push({ label: 'Heat Output', value: `${heatOutput}W` });
                const panelType = tryExtract(allData?.panel_type);
                if (panelType) categorySpecRows.push({ label: 'Panel Type', value: panelType });
                const energyClass = tryExtract(allData?.energy_class);
                if (energyClass) categorySpecRows.push({ label: 'Energy Class', value: energyClass });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const thermostat = tryExtract(allData?.thermostat_type);
                if (thermostat) categorySpecRows.push({ label: 'Thermostat', value: thermostat });
              } else if (uploadCat === 'sanitary') {
                const productType = tryExtract(allData?.product_type);
                if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
                const bodyMat = tryExtract(allData?.material);
                if (bodyMat) categorySpecRows.push({ label: 'Material', value: bodyMat });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const flowRate = tryExtract(allData?.flow_rate_l_min);
                if (flowRate) categorySpecRows.push({ label: 'Flow Rate', value: `${flowRate} L/min` });
                const flushVol = tryExtract(allData?.flush_volume_l);
                if (flushVol) categorySpecRows.push({ label: 'Flush Volume', value: `${flushVol}L` });
                const mounting = tryExtract(allData?.mounting_type);
                if (mounting) categorySpecRows.push({ label: 'Mounting', value: mounting });
              } else if (uploadCat === 'kitchen') {
                const productType = tryExtract(allData?.product_type);
                if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
                const bodyMat = tryExtract(allData?.material);
                if (bodyMat) categorySpecRows.push({ label: 'Body Material', value: bodyMat });
                const doorMat = tryExtract(allData?.door_material);
                if (doorMat) categorySpecRows.push({ label: 'Door Material', value: doorMat });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const worktopThk = tryExtract(allData?.worktop_thickness_mm);
                if (worktopThk) categorySpecRows.push({ label: 'Worktop Thickness', value: `${worktopThk} mm` });
              } else if (uploadCat === 'furniture') {
                const frameMat = tryExtract(allData?.frame_material);
                if (frameMat) categorySpecRows.push({ label: 'Frame', value: frameMat });
                const upholstery = tryExtract(allData?.upholstery);
                if (upholstery) categorySpecRows.push({ label: 'Upholstery', value: upholstery });
                const topMat = tryExtract(allData?.top_material);
                if (topMat) categorySpecRows.push({ label: 'Top Surface', value: topMat });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const seatH = tryExtract(allData?.seat_height_mm);
                if (seatH) categorySpecRows.push({ label: 'Seat Height', value: `${seatH} mm` });
                const weightCap = tryExtract(allData?.weight_capacity_kg);
                if (weightCap) categorySpecRows.push({ label: 'Weight Capacity', value: `${weightCap} kg` });
              } else if (uploadCat === 'paint_wall_decor') {
                const productType = tryExtract(allData?.product_type);
                if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
                const baseType = tryExtract(allData?.base_type);
                if (baseType) categorySpecRows.push({ label: 'Base Type', value: baseType });
                const sheen = tryExtract(allData?.finish);
                if (sheen) categorySpecRows.push({ label: 'Finish / Sheen', value: sheen });
                const coverage = tryExtract(allData?.coverage_per_litre_m2);
                if (coverage) categorySpecRows.push({ label: 'Coverage', value: `${coverage} m²/L` });
                const voc = tryExtract(allData?.voc_level_g_l, allData?.voc_class);
                if (voc) categorySpecRows.push({ label: 'VOC', value: voc });
                const coats = tryExtract(allData?.coats_recommended);
                if (coats) categorySpecRows.push({ label: 'Coats', value: coats });
              } else if (uploadCat === 'decor') {
                const primaryMat = tryExtract(allData?.material);
                if (primaryMat) categorySpecRows.push({ label: 'Material', value: primaryMat });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const style = tryExtract(allData?.style, designData?.design_style);
                if (style) categorySpecRows.push({ label: 'Style', value: style });
                const handmade = tryExtract(allData?.handmade);
                if (handmade) categorySpecRows.push({ label: 'Handmade', value: handmade });
              } else if (uploadCat === 'general_materials') {
                const bodyType = tryExtract(materialPropsData?.body_type, allData?.body_type);
                if (bodyType) categorySpecRows.push({ label: 'Body Type', value: bodyType });
                categorySpecRows.push({ label: 'Finish', value: finish });
                const subtype = tryExtract(materialPropsData?.material_subtype, allData?.material_subtype);
                if (subtype) categorySpecRows.push({ label: 'Subtype', value: subtype });
                if (size !== 'N/A' && formatList.length === 0) categorySpecRows.push({ label: 'Size', value: size });
                if (thickness) categorySpecRows.push({ label: 'Thickness', value: thickness });
              } else {
                // No curated branch. The registry's identity fields ARE "what tells these
                // products apart", so a category added in admin gets real headline specs
                // rather than the tile-shaped rows this used to fall through to.
                const bag = allData as Record<string, unknown>;
                for (const f of fieldRegistry.identityFields(uploadCat)) {
                  if (categorySpecRows.length >= 8) break;
                  const nested = bag?.[f.section] as Record<string, unknown> | undefined;
                  const v = tryExtract(bag?.[f.key], nested?.[f.key]);
                  if (v) categorySpecRows.push({ label: f.label, value: v });
                }
              }

              // Designer — universal but only if present
              const designer = Array.isArray(designData?.designers) && designData.designers.length > 0
                ? designData.designers.join(', ') : tryExtract(allData?.designer);
              if (designer) categorySpecRows.push({ label: 'Designer', value: designer });

              // ── Packaging subsection (only for categories that use it) ─
              // "Which categories have packaging" is a registry fact — the set of categories
              // any `section = 'packaging'` field applies to — not a list to keep by hand.
              // The hand-kept one said tiles/wood/general_materials; the registry says tiles
              // and wood, and general_materials has no packaging field at all.
              const pkg = (allData?.packaging || {}) as Record<string, unknown>;
              // Ingest writes packaging flat OR nested; both resolve, so a flat key is never
              // marked consumed and then rendered nowhere.
              const pickPkg = (k: string): string | null =>
                pickPackagingValue(pkg, allData as Record<string, unknown>, k);

              let packagingRows: Array<{ label: string; value: string }> = [];
              if (fieldRegistry.hasSection(uploadCat, 'packaging')) {
                const pieces = pickPkg('pieces_per_box');
                const patternsCount = pickPkg('patterns_count');
                const boxes = pickPkg('boxes_per_pallet');
                const coverageM2 = pickPkg('m2_per_box');
                const weightKg = pickPkg('weight_per_box_kg');
                const palletKg = pickPkg('weight_per_pallet_kg');
                const palletM2 = pickPkg('m2_per_pallet');
                const palletDims = pickPkg('pallet_dimensions_cm');

                packagingRows = [
                  pieces && { label: uploadCat === 'wood' ? 'Planks / Pack' : 'Pieces / Box', value: pieces },
                  patternsCount && { label: 'Patterns', value: patternsCount },
                  coverageM2 && { label: 'Coverage / Box', value: `${coverageM2} m²` },
                  weightKg && { label: 'Weight / Box', value: `${weightKg} kg` },
                  boxes && { label: 'Boxes / Pallet', value: boxes },
                  palletM2 && { label: 'Coverage / Pallet', value: `${palletM2} m²` },
                  palletKg && { label: 'Pallet Weight', value: `${palletKg} kg` },
                  palletDims && { label: 'Pallet Dimensions', value: `${palletDims} cm` },
                ].filter(Boolean) as Array<{ label: string; value: string }>;
              }

              // Reference fields captured at intake. Shown here so they are not write-only.
              const shownLabels = new Set([...universalRows, ...categorySpecRows].map(r => r.label));
              for (const r of generalSpecRows) {
                if (!shownLabels.has(r.label)) categorySpecRows.push({ label: r.label, value: typeof r.value === 'string' ? r.value : String(r.value) });
              }
              const productUrl = (product as any)?.product_url as string | null | undefined;
              if (productUrl) categorySpecRows.push({ label: 'Link', value: String(productUrl) });
              const productNotes = (product as any)?.notes as string | null | undefined;
              if (productNotes && isAdmin) categorySpecRows.push({ label: 'Notes', value: String(productNotes) });

              // ── Render ─────────────────────────────────────────────────
              return (
                <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
                  <div className="mb-4">
                    <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                      <Info className="h-4 w-4" />
                      Key Specifications
                    </h3>
                  </div>
                  <div className="space-y-0">
                    {universalRows.map((r, _i) => (
                      <div key={r.label} className="flex justify-between items-center py-2 border-b border-border/30">
                        <span className="text-xs text-muted-foreground">{r.label}</span>
                        <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                      </div>
                    ))}
                    {categorySpecRows.length > 0 && (
                      <>
                        <div className="pt-2 pb-1">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-semibold">
                            {categoryDisplayName(uploadCat)} Specs
                          </p>
                        </div>
                        {categorySpecRows.map((r, i) => {
                          // Multi-value size rows render as a list
                          if (r.label === 'Size' || r.label === 'Plank Size') {
                            const parts = r.value.split(', ');
                            if (parts.length > 1) {
                              return (
                                <div key={r.label} className={`py-2 ${i < categorySpecRows.length - 1 ? 'border-b border-border/30' : ''}`}>
                                  <span className="text-xs text-muted-foreground">{r.label}</span>
                                  <ul className="mt-1 space-y-0.5">
                                    {parts.map((s, j) => (
                                      <li key={j} className="text-xs font-semibold flex items-center gap-1.5">
                                        <span className="w-1 h-1 rounded-full bg-muted-foreground/40 flex-shrink-0" />
                                        {s.trim()}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            }
                          }
                          return (
                            <div key={r.label} className={`flex justify-between items-center py-2 ${i < categorySpecRows.length - 1 ? 'border-b border-border/30' : ''}`}>
                              <span className="text-xs text-muted-foreground">{r.label}</span>
                              <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                            </div>
                          );
                        })}
                      </>
                    )}
                    {packagingByFormat(pkg).length > 0 && fieldRegistry.hasSection(uploadCat, 'packaging') ? (
                      <>
                        <div className="pt-2 pb-1">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-semibold">Packaging</p>
                        </div>
                        <PackagingByFormatTable packaging={pkg} />
                      </>
                    ) : packagingRows.length > 0 && (
                      <>
                        <div className="pt-2 pb-1">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-semibold">Packaging</p>
                        </div>
                        {packagingRows.map((r, i) => (
                          <div
                            key={r.label}
                            className={`flex justify-between items-center py-2 ${i < packagingRows.length - 1 ? 'border-b border-border/30' : ''}`}
                          >
                            <span className="text-xs text-muted-foreground">{r.label}</span>
                            <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            {(() => {
              const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
              const application = sections.find(sec => sec.key === 'application');
              const material = sections.find(sec => sec.key === 'material_properties');
              return (
                <>
                  {application && renderRegistrySection(application, extrasFor('application'))}
                  {material && renderRegistrySection(material, extrasFor('material_properties'))}
                </>
              );
            })()}

            {/* Pricing & Availability intentionally removed —
                quote-based platform, retail/wholesale/stock aren't tracked.
                Quick quote/moodboard actions live in the DialogHeader. */}

            {/* Video — still handler-gated: it SPENDS CREDITS and its output has nowhere to land
                outside the agent chat yet. Exempted by name in gatedPropParity.test.ts. */}
            {onGenerateVideo && currentImage?.url && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-1.5 text-xs"
                  onClick={() => { onGenerateVideo(currentImage.url); onClose(); }}
                >
                  <Video className="h-3.5 w-3.5" />
                  Generate video
                </Button>
              </div>
            )}

          </div>
        </div>

        {/*
          * Metadata Sections — category-conditional rendering.
          * The category display registry defines which sections each
          * category should show. Sections with no data auto-hide via
          * renderMetadataCategory returning null.
          */}
        {(() => {
          const sectionUploadCat = resolveProductCategory(product.metadata, product.type, product.category);
          const registrySections = fieldRegistry.sections(sectionUploadCat);
          const activeSectionKeys = new Set(registrySections.map(s => s.key));

          // Appearance card — shared across all categories (colors/patterns are universal)
          const renderAppearanceCard = () => {
            const appearance = {
              ...appearanceBase,
              ...Object.fromEntries(extrasFor('appearance').map(e => [e.label, e.value])),
              ...(detectedWords.length ? { 'Printed Text': detectedWords.join(', ') } : {}),
            };
            const hasAppearanceFields = Object.values(appearance).some(
              v => v && v !== 'N/A' && v !== '',
            );
            const HEX_OPTION_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
            const colourOptions = (Array.isArray(allData?.colour_options) ? allData.colour_options : [])
              .map((o: unknown) => o as { code?: unknown; name?: unknown; finish?: unknown; hex?: unknown })
              .filter(o => typeof o.name === 'string' && typeof o.hex === 'string' && HEX_OPTION_RE.test(o.hex));
            if (patternsList.length === 0 && !hasAppearanceFields && colourOptions.length === 0) return null;

            // Vision-confidence indicator: only shown when confidence is
            // BELOW our trust threshold (<0.7). High-confidence rows render
            // without any badge — the absence of the badge IS the signal.
            const visionConfidenceRaw = (allData?.vision_confidence ?? null);
            const visionConfidence = typeof visionConfidenceRaw === 'number' ? visionConfidenceRaw
              : typeof visionConfidenceRaw === 'string' ? parseFloat(visionConfidenceRaw) : NaN;
            const showLowConfidence = !isNaN(visionConfidence) && visionConfidence < 0.7;

            // Use the module-level Unicode-safe titleCaseDisplay (handles accented
            // chars, Greek, hyphens). The previous local titleCase used /\b\w/g
            // which is ASCII-only and broke on é/ü/μ/Greek/etc.
            const splitToChips = (val: unknown): string[] => {
              const raw = typeof val === 'string' ? val : renderValue(val);
              if (!raw || raw === 'N/A') return [];
              return raw.split(',').map(s => s.trim()).filter(Boolean).map(titleCaseDisplay);
            };

            // Swatches with a hex ARE the colour list; the plain chips and the family would repeat them.
            const colorChips = colourOptions.length > 0 ? [] : splitToChips(appearance['Colors']);
            const shadeChips = splitToChips(appearance['Observed Shades']).filter(c => !/\(\+\d+ more\)/i.test(c));

            const CHIP_ROW_KEYS = new Set(['Colors', 'Observed Shades']);
            // CSS hex colors are exactly 3, 4, 6, or 8 chars after the `#` (rgb / rgba / rrggbb / rrggbbaa).
    // 5 and 7 char strings are not valid CSS — exclude them so we don't render bogus swatches.
    const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
            const seenValues = new Set<string>();
            const gridFields = Object.entries(appearance).filter(([k, v]) => {
              if (CHIP_ROW_KEYS.has(k) || !v || v === 'N/A' || v === '') return false;
              if (colourOptions.length > 0 && /^colou?r family$/i.test(k)) return false;
              const norm = renderValue(v).trim().toLowerCase();
              if (seenValues.has(norm)) return false;
              seenValues.add(norm);
              return true;
            });

            const renderChipRow = (label: string, chips: string[]) => {
              if (chips.length === 0) return null;
              return (
                <div className="mt-6">
                  <p className="text-xs font-semibold text-muted-foreground mb-2">
                    {label} ({chips.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {chips.map(c => (
                      <Badge key={c} variant="outline" className="text-[11px] font-semibold px-2.5 py-0.5 bg-muted/40 border-border/50">
                        {c}
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            };

            return (
              <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Palette className="h-4 w-4" />Appearance</h3>
                  {showLowConfidence && (
                    <Badge
                      variant="outline"
                      className="text-[10px] font-semibold px-2 py-0.5 bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400"
                      title={`Vision confidence: ${(visionConfidence * 100).toFixed(0)}% — fields below were extracted with low certainty`}
                    >
                      Low confidence ({(visionConfidence * 100).toFixed(0)}%)
                    </Badge>
                  )}
                </div>
                {gridFields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                    {gridFields.map(([key, value]) => {
                      const str = renderValue(value);
                      if (HEX_RE.test(str)) {
                        return (
                          <div key={key} className="min-w-0">
                            <p className="text-[11px] font-medium text-muted-foreground">{key}</p>
                            <div className="mt-1 flex items-center gap-2">
                              <span className="inline-block w-5 h-5 rounded border border-border/50 flex-shrink-0" style={{ backgroundColor: str }} />
                              <p className="text-sm font-semibold">{str}</p>
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div key={key} className="min-w-0">
                          <p className="text-[11px] font-medium text-muted-foreground">{key}</p>
                          <p className="mt-1 text-sm font-semibold leading-snug break-words">{displayValue(str)}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
                {patternsList.length > 0 && (
                  <div className="mb-4 flex items-start gap-3 py-2 border-b border-border/20">
                    <span className="text-xs text-muted-foreground shrink-0 pt-0.5">Patterns</span>
                    <span className="text-xs font-semibold">
                      {patternsList.map(p => titleCaseDisplay(p)).join(', ')}
                    </span>
                  </div>
                )}
                {renderChipRow('Standard Colours', colorChips)}
                {renderChipRow('Shades seen in the photos', shadeChips)}
                {colourOptions.length > 0 && (
                  <div className="mt-6">
                    <p className="text-xs font-semibold text-muted-foreground mb-2">
                      Colour Options ({colourOptions.length})
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {colourOptions.map(o => (
                        <div key={`${String(o.code)}-${String(o.name)}`} className="flex items-center gap-2 text-xs">
                          <span
                            className="inline-block h-6 w-6 shrink-0 rounded-sm border border-border/50"
                            style={{ backgroundColor: o.hex as string }}
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{String(o.name)}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              {[o.code ? `code ${String(o.code)}` : '', typeof o.finish === 'string' ? o.finish : ''].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          };

          // ── Registry-driven section cards (category-agnostic, complete) ──
          // Render EVERY section the registry defines for THIS category, with
          // EVERY field that has a value — looked up across flat + nested
          // metadata. Special sections rendered by dedicated cards below are
          // skipped here. Each rendered key is marked consumed so the catch-all
          // neither drops nor duplicates it.
          const cardSections = registrySections
            .filter(section => isCardSectionKey(section.key) && !foldedSectionKeys.has(section.key));

          // ── Detected text (vision OCR) — brand names, codes, dimensions
          // visible on the material image. Skipped when empty.
          const detectedTextRaw = (() => {
            const raw = appearanceData?.detected_text ?? allData?.detected_text;
            const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
              ? (raw as Record<string, unknown>).value
              : raw;
            if (!Array.isArray(inner)) return [];
            const seen = new Set<string>();
            const out: string[] = [];
            for (const t of inner as unknown[]) {
              const s = String(t).trim();
              if (!s) continue;
              const k = s.toLowerCase();
              if (seen.has(k)) continue;
              seen.add(k);
              out.push(s);
            }
            return out;
          })();
          const SIZE_TEXT_RE = /\d\s*[x×]\s*\d|\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|kg|w|kw|l|bar)\b/i;
          const CODE_TEXT_RE = /^(?=.*\d)[A-Z0-9][A-Z0-9 ./_-]{3,}$/;
          const detectedSizes = detectedTextRaw.filter(t => SIZE_TEXT_RE.test(t));
          const detectedCodes = detectedTextRaw.filter(t => !SIZE_TEXT_RE.test(t) && CODE_TEXT_RE.test(t));
          const detectedWords = detectedTextRaw.filter(t => !SIZE_TEXT_RE.test(t) && !CODE_TEXT_RE.test(t));

          // One Dimensions card: every size and weight fact as a big figure; a spread of
          // values (a range sold in many sizes) reads as min – max with the sizes beneath.
          const renderDimensionsCard = () => {
            const tiles: Array<{ label: string; unit: string; text: string; count: number }> = [];
            const addTile = (label: string, key: string, unit: string) => {
              if (modelColumnKeys.has(key)) return;
              const hit = lookupRegistryField(key);
              const set = hit ? numericSet(hit.raw) : null;
              if (!set) return;
              tiles.push({ label, unit, text: formatRange(set, ''), count: set.values.length });
            };
            addTile('Width', 'width_mm', 'mm');
            addTile('Height', 'height_mm', 'mm');
            addTile('Depth', 'depth_mm', 'mm');
            addTile('Length', 'length_mm', 'mm');
            addTile('Diameter', 'diameter_mm', 'mm');
            addTile('Weight', 'weight_kg', 'kg');
            const sections = lookupRegistryField('sections');
            const sizeChips = (() => {
              const raw = lookupRegistryField('available_sizes')?.raw;
              const v = (raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in (raw as Record<string, unknown>))
                ? (raw as Record<string, unknown>).value : raw;
              const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : [];
              const label = (x: unknown): string => {
                if (x && typeof x === 'object') {
                  const o = x as Record<string, unknown>;
                  const h = numericSet(o.height_mm);
                  const w = numericSet(o.width_mm);
                  if (h && w) return `${h.min} × ${w.min}`;
                  return String(o.model ?? o.label ?? o.name ?? o.size ?? '').trim();
                }
                const t = String(x).trim();
                const m = /^(\d{2,4})\.(\d{2,4})$/.exec(t);
                return m ? `${m[1]} × ${m[2]}` : t;
              };
              return Array.from(new Set(list.map(label).filter(Boolean)));
            })();
            if (modelTable) sizeChips.length = 0;
            if (tiles.length === 0 && sizeChips.length === 0 && !sections && detectedSizes.length === 0) return null;
            return (
              <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                    <Ruler className="h-4 w-4" />
                    Dimensions
                  </h3>
                </div>
                {(tiles.length > 0 || sections) && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {tiles.map(t => (
                      <div key={t.label} className="rounded-lg bg-muted/30 p-4">
                        <p className="text-xs text-muted-foreground">{t.label}</p>
                        <p className="mt-1 text-2xl font-semibold tabular-nums leading-tight">
                          {t.text}
                          <span className="ml-1 text-sm font-normal text-muted-foreground">{t.unit}</span>
                        </p>
                        {t.count > 1 && <p className="mt-1 text-[11px] text-muted-foreground">{t.count} options</p>}
                      </div>
                    ))}
                    {sections && (
                      <div className="rounded-lg bg-muted/30 p-4">
                        <p className="text-xs text-muted-foreground">Sections</p>
                        <p className="mt-1 text-2xl font-semibold tabular-nums leading-tight">{sections.value}</p>
                      </div>
                    )}
                  </div>
                )}
                {detectedSizes.length > 0 && (
                  <div className={tiles.length > 0 || sections ? 'mt-5' : ''}>
                    <p className="text-[11px] font-medium text-muted-foreground">Marked On The Product</p>
                    <p className="mt-1 text-sm font-semibold leading-snug break-words">{detectedSizes.join(', ')}</p>
                  </div>
                )}
                {sizeChips.length > 0 && (
                  <div className={tiles.length > 0 || sections || detectedSizes.length > 0 ? 'mt-5' : ''}>
                    <p className="text-xs text-muted-foreground mb-2">Available sizes — height × width (mm)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {sizeChips.map(c => (
                        <Badge key={c} variant="outline" className="text-[11px] font-semibold tabular-nums px-2.5 py-0.5 bg-muted/40 border-border/50">
                          {c}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          };

          const dimensionsCard = renderDimensionsCard();
          const appearanceCard = renderAppearanceCard();
          const commercialCard = renderMetadataCategory('Commercial Information', detectedCodes.length ? { ...commercial, 'Codes On Product': detectedCodes.join(', ') } : commercial, undefined, <ShoppingCart className="h-4 w-4" />);
          const variantsCard = (activeSectionKeys.has('commercial') || sectionUploadCat === 'tiles') && renderVariantsTable();
          const certificationsCard = renderCertificationsCard();

          const registryCards = cardSections
            .map(section => ({
              key: section.key,
              node: renderRegistrySection(section, extrasFor(section.key), true),
            }))
            .filter(c => c.node !== null);
          const isWideCard = (key: string) => (registrySizes.get(key) ?? 0) >= WIDE_SECTION_FIELDS;
          const registrySectionCards = registryCards.filter(c => !isWideCard(c.key)).map(c => c.node);
          const wideRegistryCards = registryCards.filter(c => isWideCard(c.key)).map(c => c.node);
          const cardKeys = new Set(cardSections.map(section => section.key));
          const stragglers = [...leftovers.entries()]
            .filter(([key]) => !cardKeys.has(key) && isCardSectionKey(key) && !foldedSectionKeys.has(key))
            .sort((x, y) => sectionRank(x[0]) - sectionRank(y[0]));
          const rowsOf = (fields: Array<{ label: string; value: string }>) =>
            Object.fromEntries(fields.map(f => [f.label, f.value]));

          return (
            <div className="space-y-6 mt-6">
              {dimensionsCard}
              {modelTable && skuTableCount === 0 && <ProductModelsCard table={modelTable} />}
              {appearanceCard}

              {/* All registry-defined spec sections for THIS category, complete.
                  Every field with a value is shown — no category gating drops data. */}
              {registrySectionCards.length > 0 && (
                <div className="columns-1 lg:columns-2 gap-6 [&>*]:mb-6 [&>*]:break-inside-avoid">
                  {registrySectionCards}
                </div>
              )}
              {wideRegistryCards}

              {/* Commercial — curated (filters SKU/grout to THIS product, adds
                  grout suggestions). Auto-hides if empty. */}
              {commercialCard}

              {variantsCard}

              <ProductSkuTables productId={product.id} colourOptions={allData?.colour_options} canSeeInternal={canSeeCost} onTablesLoaded={setSkuTableCount} />

              {certificationsCard}

              {stragglers.map(([key, fields]) => (
                <React.Fragment key={key}>
                  {renderMetadataCategory(sectionLabel(key), rowsOf(fields), undefined, <Database className="h-4 w-4" />, true)}
                </React.Fragment>
              ))}
            </div>
          );
        })()}


      </TabsContent>

      {/* Knowledge Tab — visible to all users */}
      <TabsContent value="knowledge" className="mt-6">
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <BookOpen className="h-4 w-4" />
            Knowledge Base Articles
          </h3>
          {isOwnProduct && (
            <div className="flex justify-end">
              <ProductDatasheetButton productId={product.id} />
            </div>
          )}
          <ProductCertificates
            productId={product.id}
            canEdit={canEditCertificates}
            suggestedStandards={certList}
            findSourceDoc={(standard, kbDocId) => {
              const doc = (kbDocId && kbDocs.find(d => d.id === kbDocId)) || findCertificateDoc(standard);
              return doc ? { id: doc.id, title: doc.title } : null;
            }}
            onOpenDoc={openKnowledgeDoc}
          />
          <ProductDocumentSearch
            productId={product.id}
            workspaceId={activeWorkspaceId}
            searchableDocCount={kbDocs.length - kbDraftCount}
            unreviewedDocCount={kbDraftCount}
          />
          {kbDocs.length === 0 ? (
            <Card>
              <CardContent className="pt-6">
                <div className="text-center py-8 text-muted-foreground">
                  <BookOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No knowledge base articles yet</p>
                  <p className="text-sm mt-2">
                    Cleaning, handling, installation and regulation guides will appear here
                    once the catalog knowledge extractor has run.
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {(() => {
                // Group KB docs by relationship_type so related content displays together
                const groups: Record<string, typeof kbDocs> = {};
                for (const d of kbDocs) {
                  const g = d.relationship_type || 'other';
                  (groups[g] = groups[g] || []).push(d);
                }
                // Preferred display order
                const order = [
                  'packaging',
                  'care',
                  'installation',
                  'regulation',
                  'certification',
                  'compliance',
                  'sustainability',
                  'reference',
                  'legal',
                  'brand',
                  'other',
                ];
                const sortedKeys = Object.keys(groups).sort((a, b) => {
                  const ai = order.indexOf(a);
                  const bi = order.indexOf(b);
                  return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
                });
                return sortedKeys.map(groupKey => (
                  <div key={groupKey} className="space-y-3">
                    <h4 className="text-sm font-semibold text-primary">
                      {prettyFieldLabel(groupKey)}
                    </h4>
                    {groups[groupKey].map(doc => (
                      <Card key={doc.id} id={`kb-doc-${doc.id}`} className="dashboard-card rounded-2xl border-0 shadow-sm scroll-mt-4">
                        <CardHeader className="pb-3">
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="flex items-center gap-2">
                              <BookOpen className="h-4 w-4" />
                              {doc.title}
                              {doc.status !== 'published' && (
                                <Badge variant="warning" title="Held for review — the document search cannot reach it until it is published">
                                  Draft
                                </Badge>
                              )}
                              {doc.link_source === 'category' && (
                                <Badge variant="neutral" title={`Linked to every product in ${doc.linked_category ?? 'this category'}`}>
                                  All {doc.linked_category ?? 'Category'}
                                </Badge>
                              )}
                            </CardTitle>
                            <div className="flex items-center gap-2">
                              {doc.status !== 'published' && canEditCertificates && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={publishingDocId === doc.id}
                                  onClick={() => void publishKbDoc(doc.id, doc.title)}
                                >
                                  {publishingDocId === doc.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Publish'}
                                </Button>
                              )}
                              {isOwnProduct && doc.link_source === 'product' && (doc.metadata as any)?.source_document_id && (
                                <ProductDocumentDownload productId={product.id} kbDocId={doc.id} />
                              )}
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent>
                          {doc.summary && (
                            <p className="text-sm text-muted-foreground mb-3 italic">
                              {doc.summary}
                            </p>
                          )}
                          <div className="text-sm whitespace-pre-wrap leading-relaxed text-foreground/90">
                            {(doc.content_markdown || doc.content || '').slice(0, 1500)}
                            {(doc.content_markdown || doc.content || '').length > 1500 && '…'}
                          </div>
                          {Array.isArray((doc.metadata as any)?.key_points) &&
                            (doc.metadata as any).key_points.length > 0 && (
                            <ul className="mt-3 space-y-1">
                              {((doc.metadata as any).key_points as string[]).slice(0, 6).map((p, i) => (
                                <li key={i} className="text-xs flex items-start gap-2 text-muted-foreground">
                                  <span className="mt-1.5 w-1 h-1 rounded-full bg-muted-foreground/60 flex-shrink-0" />
                                  {p}
                                </li>
                              ))}
                            </ul>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ));
              })()}
            </div>
          )}
        </div>
      </TabsContent>

      {/* Related Tab — Similar + Works Well With merged (visible to all users) */}
      <TabsContent value="related" className="mt-6">
        <div className="space-y-8">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Sparkles className="h-4 w-4" />
              Similar Products
            </h3>
            <p className="text-xs text-muted-foreground mb-4">
              Other products from the same collection or with a matching visual style.
            </p>
            <ProductRecommendationsPanel
              productId={product.id}
              mode="similar"
              onProductClick={(id) => setStackedProductId(id)}
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Layers className="h-4 w-4" />
              Works Well With
            </h3>
            <p className="text-xs text-muted-foreground mb-4">
              Products from different collections that pair well — complementary colors, textures, and categories.
            </p>
            <ProductRecommendationsPanel
              productId={product.id}
              mode="complementary"
              onProductClick={(id) => setStackedProductId(id)}
            />
          </div>
        </div>
      </TabsContent>

      {/* Reviews Tab — all users. Product reviews + star ratings (verified-purchase badge). */}
      <TabsContent value="reviews" className="mt-6">
        <MaterialReviews productId={product.id} currentUserId={user?.id} />
      </TabsContent>

      {/* Monitoring Tab — Admin only: price tracking + mention/LLM-visibility merged */}
      {isAdmin && (
        <TabsContent value="monitoring" className="mt-6">
          <div className="space-y-8">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <Activity className="h-4 w-4" />
                Price Monitoring
              </h3>
              <ModuleTabGate moduleSlug="price-monitoring" moduleName="Price Monitoring"
                blurb="Track this product's price across retailers with alerts on drops and new sellers.">
                <ProductMonitorTab
                  productId={product.id}
                  productName={product.name}
                  currentPrice={product.pricing?.retail}
                  currency={product.pricing?.currency}
                />
              </ModuleTabGate>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <Sparkles className="h-4 w-4" />
                Mentions &amp; LLM Visibility
              </h3>
              <ModuleTabGate moduleSlug="mention-monitoring" moduleName="Mention Monitoring"
                blurb="Track where this product is mentioned across news, blogs and AI assistants.">
                <MentionMonitorTab
                  subject={{ kind: 'product', productId: product.id }}
                  subjectName={product.name}
                  manufacturer={(product as any).manufacturer}
                />
              </ModuleTabGate>
            </div>
          </div>
        </TabsContent>
      )}

      {/* SEO Tab — Admin only (DataForSEO research + ranking + domain snapshot) */}
      {isAdmin && (
        <TabsContent value="seo" className="mt-6">
          <ModuleTabGate moduleSlug="seo-toolkit" moduleName="SEO Toolkit"
            blurb="Keyword research, ranking and domain snapshots for this product.">
            <ProductSEOTab
              productId={product.id}
              productName={product.name}
              manufacturer={(product as any).manufacturer || (product as any).manufacturer_name || (product.metadata as any)?.factory?.factory_name}
              homepageDomain={(product as any).manufacturer_homepage || (product.metadata as any)?.factory?.homepage_domain || null}
              category={(product as any).category || (product as any).subcategory || null}
            />
          </ModuleTabGate>
        </TabsContent>
      )}

      {/* Pricing & Data Tab — Admin / operator only.
          Moved out of the header: my-data (myDATA), catalog base price,
          workspace cost, and the price-lookup action all live here now. */}
      {isAdmin && (
        <TabsContent value="pricing" className="mt-6">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <DollarSign className="h-4 w-4" />
                Pricing
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Only owners and admins see this tab. Everyone else sees the retail price, or their own price, on Details.
              </p>
            </div>
            <ProductPricePanel productId={product.id} draft={priceDraft} />
            {isOwnProduct && (
              <SupplierPriceListSection
                productId={product.id}
                onUse={setPriceDraft}
                onAskAi={() => setPriceLookupOpen(true)}
              />
            )}
            {/* Breaks resolve inside the same RPC quotes and orders already call, so this is
                configuration of the existing ladder rather than a second pricing path. */}
            {activeWorkspaceId && (
              <ProductPriceBreaksCard productId={product.id} workspaceId={activeWorkspaceId} />
            )}
            <details className="rounded-md border border-hairline bg-card">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Suppliers &amp; Selling Settings</summary>
              <div className="space-y-4 border-t border-hairline p-3">
                {canSeeCost && <ProductCostCard productId={product.id} />}
                {isOwnProduct && activeWorkspaceId && (
                  <SupplierPricingSection productId={product.id} workspaceId={activeWorkspaceId} />
                )}
                <ProductPricingCard productId={product.id} />
              </div>
            </details>
          </div>
        </TabsContent>
      )}

      {canSeeFiscal && (
        <TabsContent value="fiscal" className="mt-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Ship className="h-4 w-4" />
              Fiscal &amp; Customs
            </h3>
            <p className="text-xs text-muted-foreground -mt-2">
              What the invoice builder, the POS and a customs declaration read off this product.
              These are the same fields the warehouse intake form collects.
            </p>
            <ProductFiscalCard productId={product.id} />
            {/* The ladder that relates the invoicing unit above to the counting unit on the
                stock row. Without it the two are compared 1:1 and a board billed per m²
                decrements pieces. */}
            {activeWorkspaceId && (
              <ProductPackagingCard productId={product.id} workspaceId={activeWorkspaceId} />
            )}
          </div>
        </TabsContent>
      )}

      {canSeeStock && activeWorkspaceId && (
        <TabsContent value="stock" className="mt-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Boxes className="h-4 w-4" />
              Stock
            </h3>
            <p className="text-xs text-muted-foreground -mt-2">
              Where this product physically is, what moved, and whether it is listed.
            </p>
            {/* UX gate only — the upsell for a workspace that hasn't bought the module. RLS on
                warehouse_items is the tenancy boundary; see docs/warehouse-and-billing.md. */}
            <ModuleTabGate
              moduleSlug="stock"
              moduleName="Stock"
              blurb="Track this product across warehouses, see what moved, and list surplus."
            >
              <ProductStockPanel productId={product.id} workspaceId={activeWorkspaceId} />
            </ModuleTabGate>
          </div>
        </TabsContent>
      )}

      {canSeeService && activeWorkspaceId && (
        <TabsContent value="service" className="mt-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Wrench className="h-4 w-4" />
              Warranty &amp; service defaults
            </h3>
            <p className="text-xs text-muted-foreground -mt-2">
              Say it once here and every unit sold inherits it — the warranty period, and the
              recurring maintenance the customer gets reminded about.
            </p>
            <ProductServiceDefaultsPanel productId={product.id} workspaceId={activeWorkspaceId} />
          </div>
        </TabsContent>
      )}
    </Tabs>

    {/* Stacked product modal — opened when clicking a recommendation card */}
    {stackedProduct && (
      <ProductDetailModal
        product={stackedProduct}
        isOpen={true}
        onClose={() => { setStackedProductId(null); setStackedProduct(null); }}
      />
    )}

    {/* Price lookup drawer (admin only): its result fills the price card, which saves it. */}
    {isAdmin && (
      <PriceLookupDrawer
        open={priceLookupOpen}
        onOpenChange={setPriceLookupOpen}
        productId={product.id}
        productName={product.name}
        sku={safeString(product.sku) || undefined}
        manufacturer={(product as any).manufacturer_name || (product.metadata as any)?.factory?.factory_name}
        purpose="cost"
        onConfirm={(p) => setPriceDraft({
          cost: p.unit_price, retail: p.list_price, unit: p.unit, currency: p.currency,
          variant: {}, docId: p.source_doc_ids[0] ?? null, source: p.source_titles[0] ?? 'the price lookup',
        })}
      />
    )}
      </DialogContent>
    </Dialog>
  );
};

export default ProductDetailModal;
