import React from 'react';
import { Dialog, DialogContent } from '@/components/core/ui/dialog';
import { Badge } from '@/components/core/ui/badge';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  Info, Activity, BookOpen, Sparkles, Search, Star, Wrench, Layers, DollarSign, Ship, Boxes,
} from 'lucide-react';
import { MaterialReviews } from '@/components/features/social/MaterialReviews';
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
import { ProductPriceBreaksCard } from '@/components/business/marketplace/ProductPriceBreaksCard';
import { ProductPricingCard } from '@/components/business/marketplace/ProductPricingCard';
import { ProductRecommendationsPanel } from '@/components/features/products/ProductRecommendationsPanel';
import { SupplierPricingSection } from '@/components/features/products/SupplierPricingSection';
import { SupplierPriceListSection } from '@/components/features/pricing/SupplierPriceListSection';
import type { ProductDetailModalProps } from '@/components/features/products/product-detail/productDetailTypes';
import { safeString } from '@/components/features/products/product-detail/productDetailShared';
import { useProductState } from '@/components/features/products/product-detail/useProductState';
import { buildProductDetail } from '@/components/features/products/product-detail/buildProductDetail';
import { ProductHeader } from '@/components/features/products/product-detail/ProductHeader';
import { ProductDetailsTab } from '@/components/features/products/product-detail/ProductDetailsTab';
import { ProductKnowledgeTab } from '@/components/features/products/product-detail/ProductKnowledgeTab';

export const ProductDetailModal: React.FC<ProductDetailModalProps> = (props) => {
  const state = useProductState(props);
  // Every page mounts this window with a null product until a card is clicked; nothing above may read it.
  if (!state.product) return null;
  const h = buildProductDetail({ ...state, product: state.product });
  const {
    isOpen, onClose, product, isAdmin, user, activeWorkspaceId, activeTab, setActiveTab,
    setStackedProductId, stackedProduct, setStackedProduct, priceLookupOpen, setPriceLookupOpen,
    priceDraft, setPriceDraft, isOwnProduct, canSeeStock, canSeeService, canSeeCost, canSeeFiscal,
  } = h;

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
        <ProductHeader h={h} />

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
          <ProductDetailsTab h={h} />

      {/* Knowledge Tab — visible to all users */}
      <ProductKnowledgeTab h={h} />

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
