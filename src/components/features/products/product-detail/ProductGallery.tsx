import React from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** The photos. */
export const ProductGallery: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    product, currentImageIndex, setCurrentImageIndex, images, isLoadingImages, handlePrevImage,
    handleNextImage, currentImage,
  } = h;
  return (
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
                <button aria-label="Previous"
                  onClick={handlePrevImage}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-sm bg-background/90 border border-border/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-sm hover:bg-muted"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button aria-label="Next"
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
                <button aria-label="Previous"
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
                <button aria-label="Next"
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
          <p className="text-muted-foreground"><NoneYet>No images available</NoneYet></p>
        </div>
      )}
    </div>
  );
};
