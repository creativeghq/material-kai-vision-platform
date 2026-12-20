/** The warranty this product carries. `definedOnly` hides the workspace-wide default. */
import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { productPricingService, type ProductWarranty } from '@/services/productPricingService';

const SOURCE: Record<ProductWarranty['source'], string> = {
  product: 'Set on this product',
  program: 'From the warranty program',
  brand: 'Set on the brand',
  workspace: 'Your standard warranty, from Finance settings',
  none: '',
};

const span = (m: number) => (m % 12 === 0 ? `${m / 12} ${m === 12 ? 'year' : 'years'}` : `${m} months`);

export const ProductWarrantyNote: React.FC<{ productId: string; definedOnly?: boolean; refreshKey?: string }> = ({
  productId, definedOnly, refreshKey,
}) => {
  const [w, setW] = useState<ProductWarranty | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    productPricingService.warranty(productId)
      .then((r) => { if (live) setW(r); })
      .catch(() => { if (live) { setW(null); setFailed(true); } });
    return () => { live = false; };
  }, [productId, refreshKey]);

  if (failed) return definedOnly ? null : <p role="alert" className="text-sm text-muted-foreground">The warranty could not be read just now.</p>;
  if (!w) return null;
  const ownMonths = ['product', 'program', 'brand'].includes(w.source) ? w.months : null;
  if (definedOnly && !ownMonths && !w.text) return null;
  const months = definedOnly ? ownMonths : w.months;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-surface-sunken px-3 py-2 text-sm">
      <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="text-xs text-muted-foreground">Warranty</span>
      <span className="font-semibold">{months ? span(months) : w.text ?? 'Not set'}</span>
      {w.program && <span className="text-xs">{w.program.name}</span>}
      {w.program?.service_interval_months ? (
        <span className="text-xs text-muted-foreground">service every {span(w.program.service_interval_months)}</span>
      ) : null}
      {!definedOnly && <span className="text-xs text-muted-foreground">{SOURCE[w.source]}</span>}
      {months && w.text ? <span className="text-xs text-muted-foreground">{w.text}</span> : null}
    </div>
  );
};

export default ProductWarrantyNote;
