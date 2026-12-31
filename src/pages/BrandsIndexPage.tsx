import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Package, FileText, Tag } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { HubMaterialImage, HubPhoneOpening } from '@/components/core/hub';
import { KbPublicBar } from '@/components/features/knowledge/KbPublicParts';
import { SeoHead } from '@/components/seo/SeoHead';
import { NoneYet } from '@/components/core/hub/NoneYet';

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

      <KbPublicBar crumbs={[{ label: 'Knowledge Base', to: '/knowledge-base' }, { label: 'Brands' }]} />
      <header>
        <div className="mx-auto max-w-[1380px] px-4 pt-4 sm:px-6 sm:pt-7">
          <HubPhoneOpening icon={Tag} title="Brands" meta={['Each brand’s documentation, certifications and products.']} />
          <h1 className="hidden sm:block text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">
            Brands
          </h1>
          <p className="mt-2 hidden max-w-2xl text-muted-foreground sm:block">
            Explore each brand’s documentation, certifications and products.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] px-4 py-8 sm:px-6">
        {loading ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : brands.length === 0 ? (
          <div className="text-center py-16 space-y-4">
            <p className="text-muted-foreground"><NoneYet>No brands available yet.</NoneYet></p>
            <Button onClick={() => navigate('/knowledge-base')}><FileText className="h-4 w-4" /> Browse the Knowledge Base</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
            {brands.map((b) => (
              <Link
                key={b.slug}
                to={`/brand/${b.slug}`}
                className="group min-w-0"
              >
                <HubMaterialImage src={b.image_url} className="aspect-[4/3] w-full rounded-xs" iconClassName="h-8 w-8" />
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
