const DIR = 'src/components/features/products/';

export const PRODUCT_DETAIL_FILES = [
  'product-detail/productDetailTypes.ts', 'product-detail/productDetailShared.ts', 'product-detail/useProductState.ts',
  'product-detail/buildProductDetail.ts', 'product-detail/productFacts.ts', 'product-detail/productVariants.ts',
  'product-detail/productSections.tsx', 'ProductDetailModal.tsx', 'product-detail/ProductHeader.tsx',
  'product-detail/ProductDetailsTab.tsx', 'product-detail/ProductGallery.tsx', 'product-detail/ProductSummary.tsx',
  'product-detail/ProductSpecifications.tsx', 'product-detail/ProductKnowledgeTab.tsx',
].map((f) => DIR + f);

export const productDetailSource = (read: (path: string) => string): string => PRODUCT_DETAIL_FILES.map(read).join('\n');
