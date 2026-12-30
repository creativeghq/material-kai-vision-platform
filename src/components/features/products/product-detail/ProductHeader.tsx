import React from 'react';
import { DialogHeader, DialogTitle, DialogDescription } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { Factory, Palette, Package, Wand2, Grid3x3, ChevronDown, Megaphone } from 'lucide-react';
import { buildCreateAdUrl, buildTestOnRoomUrl, buildProductStudioUrl } from '@/utils/testOnRoom';
import { MakeVideoMenuItem } from '@/components/features/ai/MakeVideoMenuItem';
import { AddToQuoteButton } from '@/modules/quotes/components/AddToQuoteButton';
import { AddToMoodboardButton } from '@/components/business/moodboard/AddToMoodboardButton';
import { TileFormatRow } from '@/components/features/products/TileFormatRow';
import { resolveUploadCategory } from '@/lib/categoryFieldRegistry';
import { safeString } from '@/components/features/products/product-detail/productDetailShared';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';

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

/** Name, maker and the actions. */
export const ProductHeader: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    onClose, product, creativeStudioAvailable, navigate, currentImage, allData, formatList,
    normalizeMatch, productNameNorm, factory, origin, collection, size, finish, material, primaryColors,
  } = h;
  return (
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
              <MakeVideoMenuItem kind="product" id={product.id} name={product.name} onOpen={onClose} />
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
  );
};
