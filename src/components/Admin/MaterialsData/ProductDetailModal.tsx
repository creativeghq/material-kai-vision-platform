/**
 * Admin Product Detail Modal
 * Re-exports the unified ProductDetailModal from Products component
 * This ensures both Admin and regular product views use the same modal
 */

import React from 'react';
import UnifiedProductDetailModal from '@/components/features/products/ProductDetailModal';

interface ProductDetailModalProps {
  product: any;
  onClose: () => void;
}

/**
 * Admin wrapper for ProductDetailModal
 * Converts admin product format to unified Product format
 */
export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  onClose,
}) => {
  // Helper to extract string value from potential {value, confidence} wrapper
  const extractStringValue = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
      const innerValue = (val as Record<string, unknown>).value;
      return typeof innerValue === 'string' ? innerValue : String(innerValue ?? '');
    }
    return typeof val === 'string' ? val : String(val);
  };

  // Convert admin product to unified Product format
  const unifiedProduct = {
    id: product.id,
    // The unified modal decides `isOwnProduct` from this, and gates the 3D upload card, the
    // configurator and the embed-readiness panel on it. Dropping it here meant the admin
    // catalogue — the one screen where someone manages products — showed none of them.
    workspace_id: product.workspace_id,
    name: extractStringValue(product.name),
    description: extractStringValue(product.description),
    category: product.metadata?.material_category || 'Uncategorized',
    type: product.metadata?.material_category || 'other',
    status: product.status ?? 'unknown',
    sku: (product as { sku?: string | null }).sku ?? product.metadata?.sku ?? '',
    metadata: product.metadata || {},
    properties: {},
    specifications: {},
    images: [], // Will be loaded by the unified modal
    tags: [],
    pricing: {
      retail: 0,
      wholesale: 0,
      currency: 'EUR',
    },
    stock: {
      quantity: 0,
      status: 'Unknown',
      unit: 'pcs',
    },
  };

  return (
    <UnifiedProductDetailModal
      product={unifiedProduct}
      isOpen={true}
      onClose={onClose}
    />
  );
};
