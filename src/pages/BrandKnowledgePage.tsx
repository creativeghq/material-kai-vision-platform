import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Package, ChevronRight, BookOpen, Layers, Tag, UserPlus } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { SeoHead } from '@/components/seo/SeoHead';
import { HubFigures, HubMaterialImage, HubPhoneOpening } from '@/components/core/hub';
import { KbArticleRow, KbPublicBar } from '@/components/features/knowledge/KbPublicParts';
import { ProductTeaser } from '@/components/features/knowledge/ProductTeaser';
import { mdComponents } from '@/components/features/knowledge/markdownComponents';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatNumber } from '@/utils/decimal';

interface BrandDoc {
  id: string;
  title: string;
  slug: string | null;
  summary: string | null;
  content_tier: number;
  category_name: string | null;
}
interface BrandProduct { id: string; name: string; image_url: string | null; }
interface BrandData {
  brand: string;
  slug: string;
  hero_image: string | null;
  overview: { title: string; slug: string | null; summary: string | null; content: string | null } | null;
  docs: BrandDoc[];
  products: BrandProduct[];
  product_count?: number;
  doc_count?: number;
}

/** Collapse exact-duplicate titles (pre-dedupe data quality) for display. */
function dedupeByTitle(docs: BrandDoc[]): BrandDoc[] {
  const seen = new Set<string>();
  const out: BrandDoc[] = [];
  for (const d of docs) {
    const k = d.title.trim().toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(d); }
  }
  return out;
}

/** "MAISON - Certifications" / "HARMONY — Standards" → collection label. */
function collectionOf(title: string): string {
  const m = title.match(/^([A-Z0-9][^\s—–-]*)\s[—–-]\s/);
  return m ? m[1] : 'General';
}

/** Drop a single leading `# Heading` so the page keeps one h1 (the brand name). */
function stripLeadingH1(md: string): string {
  return md.replace(/^\s*#\s+.+(\r?\n)+/, '');
}

const docHref = (d: BrandDoc) => `/knowledge-base/${d.slug || d.id}`;

export const BrandKnowledgePage: React.FC = () => {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState<BrandData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const { data: res, error } = await (supabase.rpc as any)('kb_brand_page', { p_brand_slug: slug });
      if (!cancelled) {
        setData(error ? null : (res as BrandData));
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [slug]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-muted-foreground">Loading…</p>
      </div>
    );
  }

  if (!data || ((data.docs?.length ?? 0) === 0 && (data.products?.length ?? 0) === 0)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background px-4 text-center">
        <SeoHead title="Brand not found" noIndex canonicalPath={`/brand/${slug}`} />
        <p className="text-lg font-medium"><NoneYet>No brand page found for “{slug}”.</NoneYet></p>
        <Button onClick={() => navigate('/brands')}><Tag />Browse all brands</Button>
      </div>
    );
  }

  const docs = dedupeByTitle(data.docs || []);
  const featured = docs.filter((d) => (d.content_tier || 1) === 1);
  const rest = docs.filter((d) => (d.content_tier || 1) !== 1);
  const groups: Record<string, BrandDoc[]> = {};
  rest.forEach((d) => { const c = collectionOf(d.title); (groups[c] ||= []).push(d); });
  const groupNames = Object.keys(groups).sort();
  const collectionCount = groupNames.filter((g) => g !== 'General').length;
  const aboutBody = data.overview?.content ? stripLeadingH1(data.overview.content) : '';
  const signupHref = '/auth?mode=signup&redirect=/discover';
  const openProduct = (id: string) => navigate(user ? `/discover?product=${id}` : signupHref);

  const productCount = data.product_count ?? data.products?.length ?? 0;
  const articleCount = data.doc_count != null && data.doc_count > (data.docs?.length ?? 0) ? data.doc_count : docs.length;
  const counted = (n: number, one: string, many: string) => n > 0 && `${formatNumber(n)} ${n === 1 ? one : many}`;

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={`${data.brand} — Brand`}
        description={data.overview?.summary || `Documentation, certifications and products from ${data.brand}.`}
        canonicalPath={`/brand/${data.slug}`}
        image={data.hero_image || undefined}
      />

      <KbPublicBar crumbs={[{ label: 'Knowledge Base', to: '/knowledge-base' }, { label: 'Brands', to: '/brands' }, { label: data.brand }]} />

      <section className="mx-auto grid max-w-[1380px] gap-4 px-4 sm:gap-6 sm:pt-7 sm:px-6 lg:grid-cols-[minmax(260px,1fr)_minmax(0,1.6fr)]">
        <HubPhoneOpening
          title={data.brand}
          image={data.hero_image || data.products?.find((p) => p.image_url)?.image_url}
          meta={[counted(productCount, 'product', 'products'), counted(collectionCount, 'collection', 'collections'), counted(articleCount, 'article', 'articles')]}
        />
        <HubMaterialImage src={data.hero_image} className="hidden h-72 w-full rounded-xs sm:block" iconClassName="h-12 w-12" />
        <div className="flex min-w-0 flex-col">
          <h1 className="text-[length:var(--text-page-title)] max-sm:hidden font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{data.brand}</h1>
          {data.overview?.summary && <p className="mb-4 max-w-[38em] text-base leading-snug sm:mb-0 sm:mt-3 sm:text-lg">{data.overview.summary}</p>}
          <div className={user ? 'flex sm:mt-6' : 'flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-md border border-hairline bg-card py-2.5 pl-3.5 pr-2.5 sm:mt-6 sm:gap-2 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0'}>
            {!user && <p className="min-w-[7.5rem] flex-1 text-sm leading-snug sm:order-last sm:text-muted-foreground">See specs, pricing and availability.</p>}
            <Button size="sm" className="shrink-0 max-sm:px-3" onClick={() => navigate(user ? '/discover' : signupHref)}>
              {user ? <Package /> : <UserPlus />}{user ? 'Open catalog' : 'Create a free account'}
            </Button>
          </div>
          <HubFigures aria-label={`${data.brand} in numbers`} className="mt-auto hidden pt-6 sm:grid" figures={[
            { label: 'Products', icon: Package, value: productCount },
            ...(collectionCount > 0 ? [{ label: 'Collections', icon: Layers, value: collectionCount }] : []),
            ...(articleCount > 0 ? [{ label: 'Articles', icon: BookOpen, value: articleCount }] : []),
          ]} />
        </div>
      </section>

      <main className="mx-auto max-w-[1380px] space-y-9 px-4 py-6 sm:space-y-11 sm:px-6 sm:py-9">
        {/* About — real brand copy from the backend */}
        {aboutBody && (
          <section className="max-w-[52rem]">
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">About {data.brand}</h2>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{aboutBody}</ReactMarkdown>
            {data.overview?.slug && (
              <Link to={`/knowledge-base/${data.overview.slug}`} className="mt-2 inline-flex items-center gap-1 text-sm text-[hsl(var(--accent-text))] hover:underline">
                Read the full article <ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </section>
        )}

        {/* Featured docs */}
        {featured.length > 0 && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Featured</h2>
            <div className="grid gap-x-14 border-t border-hairline sm:grid-cols-2">
              {featured.map((d) => <div key={d.id} className="border-b border-hairline"><KbArticleRow to={docHref(d)} title={d.title} summary={d.summary} note={d.category_name} /></div>)}
            </div>
          </section>
        )}

        {/* Products — image cards that open the internal product page */}
        {data.products?.length > 0 && (
          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <h2 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">
                Products
                {data.product_count != null && data.product_count > data.products.length && (
                  <span className="text-sm font-normal text-muted-foreground">
                    Latest {data.products.length} of {data.product_count}
                  </span>
                )}
              </h2>
              {!user && (
                <Button size="sm" variant="outline" className="max-sm:hidden" onClick={() => navigate(signupHref)}>
                  <UserPlus />Sign up to view catalog
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {data.products.map((p) => (
                <ProductTeaser
                  key={p.id}
                  name={p.name}
                  imageUrl={p.image_url}
                  cta={user ? 'View product' : 'Sign up to view'}
                  onClick={() => openProduct(p.id)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Documentation grouped by collection — links into the internal KB articles */}
        {groupNames.length > 0 && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-4">Documentation</h2>
            <div className="space-y-7">
              {groupNames.map((g) => (
                <div key={g}>
                  <h3 className="mb-2 text-base font-medium">{g}</h3>
                  <div className="grid gap-x-14 border-t border-hairline sm:grid-cols-2">
                    {groups[g].map((d) => <div key={d.id} className="border-b border-hairline"><KbArticleRow to={docHref(d)} title={d.title} note={d.category_name} /></div>)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

export default BrandKnowledgePage;
