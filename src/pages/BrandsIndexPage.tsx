import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Tag, Package, FileText } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { SeoHead } from '@/components/seo/SeoHead';

interface BrandRow {
  brand: string;
  slug: string;
  doc_count: number;
  product_count: number;
  image_url: string | null;
}

export const BrandsIndexPage: React.FC = () => {
  const navigate = useNavigate();
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc('kb_list_brands');
      if (!cancelled) {
        setBrands(error ? [] : ((data as BrandRow[]) || []));
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Brands — Knowledge Base"
        description="Browse brands and explore their documentation, certifications and products."
        canonicalPath="/brands"
      />

      <header>
        <div className="mx-auto max-w-[1380px] px-4 pt-7 sm:px-6">
          <button
            onClick={() => navigate('/knowledge-base')}
            className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1 mb-4"
          >
            <ArrowLeft className="h-4 w-4" /> Knowledge Base
          </button>
          <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">
            Brands
          </h1>
          <p className="mt-2 text-muted-foreground max-w-2xl">
            Explore each brand’s documentation, certifications and products.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] px-4 py-8 sm:px-6">
        {loading ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : brands.length === 0 ? (
          <div className="text-center py-16 space-y-4">
            <p className="text-muted-foreground">No brands available yet.</p>
            <Button onClick={() => navigate('/knowledge-base')}><FileText className="h-4 w-4" /> Browse the knowledge base</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
            {brands.map((b) => (
              <Link
                key={b.slug}
                to={`/brand/${b.slug}`}
                className="group min-w-0"
              >
                {b.image_url ? (
                  <img
                    src={b.image_url}
                    alt={b.brand}
                    loading="lazy"
                    className="aspect-[4/3] w-full rounded-xs bg-tile object-cover"
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <div className="flex aspect-[4/3] w-full items-center justify-center rounded-xs bg-tile">
                    <Tag className="h-8 w-8 text-muted-foreground" />
                  </div>
                )}
                <div className="pt-3">
                  <p className="truncate text-base font-medium group-hover:text-[hsl(var(--accent-text))] transition-colors">{b.brand}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><FileText className="h-3.5 w-3.5" /> {b.doc_count} articles</span>
                    <span className="inline-flex items-center gap-1"><Package className="h-3.5 w-3.5" /> {b.product_count} products</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};

export default BrandsIndexPage;
