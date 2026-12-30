import { productFacts } from '@/components/features/products/product-detail/productFacts';
import { productVariants } from '@/components/features/products/product-detail/productVariants';
import { productSections } from '@/components/features/products/product-detail/productSections';
import type { LoadedProductState } from '@/components/features/products/product-detail/useProductState';

/** Everything the window shows about one product. Each step reads what the steps before it returned. */
export function buildProductDetail(s1: LoadedProductState) {
  const s2 = { ...s1, ...productFacts(s1) };
  const s3 = { ...s2, ...productVariants(s2) };
  return { ...s3, ...productSections(s3) };
}

export type ProductDetail = ReturnType<typeof buildProductDetail>;
