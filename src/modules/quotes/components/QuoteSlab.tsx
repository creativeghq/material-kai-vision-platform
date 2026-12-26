import React from 'react';

import { HubMaterialImage } from '@/components/core/hub';
import { cn } from '@/lib/utils';
import { getProductImageUrl } from '@/utils/productMetadata';
import { formatMoney } from '@/utils/decimal';
import type { QuoteItem } from '../services/QuotesService';

const MAX_PIECES = 4;

/** A quote's items as one slab, each piece as wide as the item is worth across every room. */
export const QuoteSlab: React.FC<{ items: QuoteItem[]; currency?: string | null }> = ({ items, currency }) => {
  const priced = items
    .map((item) => {
      const row = item as any;
      const price = row.discounted_price ?? row.unit_price;
      return {
        id: item.id,
        name: row.product?.name || row.custom_product_name || 'Product',
        image: row.line_image_url || row.custom_image_url || (row.product ? getProductImageUrl(row.product) : null),
        value: price == null ? 0 : Number(price) * item.quantity,
      };
    })
    .filter((l) => l.value > 0);
  const byName = new Map<string, (typeof priced)[number]>();
  for (const l of priced) {
    const same = byName.get(l.name);
    byName.set(l.name, same ? { ...same, image: same.image || l.image, value: same.value + l.value } : l);
  }
  const lines = [...byName.values()].sort((a, b) => b.value - a.value);
  if (lines.length === 0) return null;

  const pieces = lines.slice(0, MAX_PIECES);

  return (
    <section aria-label="Items by value">
      <div className="flex h-[300px] gap-[5px] overflow-x-auto">
        {pieces.map((p, i) => (
          <div key={p.id} className="on-photo relative min-w-[150px] overflow-hidden rounded-xs" style={{ flex: `${p.value} 1 0` }}>
            <HubMaterialImage src={p.image} className="absolute inset-0 h-full w-full" />
            <div className="absolute bottom-3.5 left-3.5 max-w-[calc(100%-1.75rem)] rounded-[3px] bg-[hsl(var(--photo-label))] px-4 py-3 text-white">
              <div className={cn('whitespace-nowrap font-medium leading-tight tracking-tight tabular-nums', i === 0 ? 'text-lg sm:text-[1.75rem]' : 'text-base sm:text-[1.375rem]')}>
                {formatMoney(p.value, currency || 'EUR', { decimals: 0, maxDecimals: 0 })}
              </div>
              <div className="truncate text-sm">{p.name}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-sm text-muted-foreground">{lines.length > MAX_PIECES ? `The ${MAX_PIECES} largest of ${lines.length} items` : 'Each piece of the slab is an item'}, sized by what it is worth.</p>
    </section>
  );
};
