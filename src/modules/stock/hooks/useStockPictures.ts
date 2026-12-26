import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import type { WarehouseItem } from '@/services/warehouseService';
import { PRODUCT_IMAGE_SELECT, getProductImageUrl } from '@/utils/productMetadata';

/** Picture per stock item id: the item's own photo first, then its product's. */
export function useStockPictures(items: WarehouseItem[]): Record<string, string> {
  const [byProduct, setByProduct] = useState<Record<string, string>>({});
  const wanted = [...new Set(items.filter((i) => !i.image_urls?.[0] && i.product_id).map((i) => i.product_id as string))].sort().join(',');

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    supabase.from('products').select(`id, metadata, ${PRODUCT_IMAGE_SELECT}`).in('id', wanted.split(','))
      .then(({ data }) => {
        if (!live || !data) return;
        const next: Record<string, string> = {};
        for (const p of data as unknown as { id: string }[]) {
          const url = getProductImageUrl(p);
          if (url) next[p.id] = url;
        }
        setByProduct((prev) => ({ ...prev, ...next }));
      });
    return () => { live = false; };
  }, [wanted]);

  const out: Record<string, string> = {};
  for (const i of items) {
    const url = i.image_urls?.[0] ?? (i.product_id ? byProduct[i.product_id] : undefined);
    if (url) out[i.id] = url;
  }
  return out;
}
