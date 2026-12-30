import React from 'react';
import { TabsContent } from '@/components/core/ui/tabs';
import { ProductStockPanel } from '@/components/business/marketplace/ProductStockPanel';
import { ProductPriceLine } from '@/components/features/products/ProductPriceLine';
import { ProductWarrantyNote } from '@/components/features/products/ProductWarrantyNote';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';
import { ProductGallery } from '@/components/features/products/product-detail/ProductGallery';
import { ProductSummary } from '@/components/features/products/product-detail/ProductSummary';
import { ProductSpecifications } from '@/components/features/products/product-detail/ProductSpecifications';

/** Photos, key facts and specifications. */
export const ProductDetailsTab: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    product, isAdmin, activeWorkspaceId, canSeeAvailability,
  } = h;
  return (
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
        <ProductGallery h={h} />

        {/* Right Column: Technical Details (2/5 width) */}
        <ProductSummary h={h} />
      </div>

      {/*
        * Metadata Sections — category-conditional rendering.
        * The category display registry defines which sections each
        * category should show. Sections with no data auto-hide via
        * renderMetadataCategory returning null.
        */}
      <ProductSpecifications h={h} />


    </TabsContent>
  );
};
