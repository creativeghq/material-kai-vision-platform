import React, { useEffect, useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import { ProductLab } from '@/components/features/labs/ProductLab';
import { isLabDoc } from '@/lib/labs/labSpec';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import GithubSlugger from 'github-slugger';
import {
  Search, ChevronDown, FileText, BookOpen, Loader2, MessageSquare, Tag, UserPlus, X,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { KbDocPdfButton } from '@/components/Admin/KnowledgeBase/KbDocPdfButton';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { KBCategory, KBDocument, KBFaqItem } from '@/services/knowledgeBaseService';
import { SeoHead } from '@/components/seo/SeoHead';
import { KbCommandSearch } from '@/components/features/knowledge/KbCommandSearch';
import { ProductTeaser } from '@/components/features/knowledge/ProductTeaser';
import { mdComponents } from '@/components/features/knowledge/markdownComponents';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { KbArticleRow, KbPublicBar } from '@/components/features/knowledge/KbPublicParts';
import { HubEmptyState, HubFigures, HubMaterialImage, HubPhoneOpening } from '@/components/core/hub';
import { FilterBar, useFilters } from '@/components/core/filters';
import { buildKbPublicFilters } from './publicKnowledgeBaseFilters';

// ── TOC heading extraction (ids match rehype-slug / github-slugger) ──────────
interface TocItem { id: string; text: string; level: number; }

/** Remove a single leading top-level `# Heading` so the page keeps exactly one
 *  <h1> (the rendered title). Body headings should be h2/h3. */
function stripLeadingH1(markdown: string): string {
  return markdown.replace(/^\s*#\s+.+(\r?\n)+/, '');
}

function extractHeadings(markdown: string): TocItem[] {
  const slugger = new GithubSlugger();
  const items: TocItem[] = [];
  for (const line of markdown.split('\n')) {
    const m = line.match(/^(#{2,3})\s+(.+)/);
    if (m) {
      const text = m[2].replace(/[*_`]/g, '').trim();
      items.push({ id: slugger.slug(text), text, level: m[1].length });
    }
  }
  return items;
}

/** Best-effort brand from a brand/product doc title: "About HARMONY" → HARMONY,
 *  "MAISON - Certifications" / "HARMONY — Standards" → first segment. */
function brandFromTitle(title: string): string | null {
  if (!title) return null;
  const about = title.match(/^about\s+(.+)$/i);
  if (about) return about[1].trim();
  const seg = title.split(/\s[—–-]\s/)[0];
  return seg && seg !== title ? seg.trim() : null;
}

/** Lead-gen: tease catalog products related to a KB article's brand and funnel
 *  unregistered visitors to sign up. Renders nothing when no related products. */
function KbRelatedProducts({ doc }: { doc: KBDocument }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [products, setProducts] = useState<Array<{ id: string; name: string; brand: string | null; image_url: string | null }>>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase.rpc as any)('kb_doc_related_products', {
        p_doc_id: doc.id,
        p_brand: brandFromTitle(doc.title),
        p_limit: 6,
      });
      if (!cancelled && !error) setProducts((data as any[]) || []);
    })();
    return () => { cancelled = true; };
  }, [doc.id, doc.title]);

  if (products.length === 0) return null;
  const brand = products[0]?.brand || brandFromTitle(doc.title) || 'this brand';
  const brandSlug = (products[0]?.brand || brandFromTitle(doc.title) || '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const signupHref = '/auth?mode=signup&redirect=/discover';

  return (
    <section className="mt-12" aria-labelledby="related-products-heading">
      <div className="flex items-end justify-between gap-3 mb-1">
        <h2 id="related-products-heading" className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">
          Products from {brand}
        </h2>
        {brandSlug && (
          <Link to={`/brand/${brandSlug}`} className="shrink-0 text-sm text-[hsl(var(--accent-text))] hover:underline">
            {brand} brand page
          </Link>
        )}
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        {user
          ? 'Explore matching products in the catalog.'
          : 'Create a free account to view full specs, pricing and availability.'}
      </p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3">
        {products.map((p) => (
          <ProductTeaser
            key={p.id}
            name={p.name}
            imageUrl={p.image_url}
            cta={user ? 'View Product' : 'Sign up to View'}
            onClick={() => navigate(user ? `/discover?product=${p.id}` : signupHref)}
          />
        ))}
      </div>
      {!user && (
        <Button className="mt-4" onClick={() => navigate(signupHref)}>
          <UserPlus />Create a Free Account to See Our Catalog
        </Button>
      )}
    </section>
  );
}

/** Read the authored FAQ list off a doc's metadata, tolerating shape drift. */
function getFaq(doc: KBDocument | null): KBFaqItem[] {
  const raw = (doc?.metadata as any)?.faq;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((f: any) => ({ question: String(f?.question ?? f?.q ?? '').trim(), answer: String(f?.answer ?? f?.a ?? '').trim() }))
    .filter((f) => f.question && f.answer);
}

/** Compact brand card for the article sidebar — pulls the brand's image + counts
 *  and links back to the brand's main page. */
function BrandSidebar({ slug, name }: { slug: string; name: string }) {
  const [info, setInfo] = useState<{ hero_image: string | null; products?: any[]; docs?: any[]; product_count?: number; doc_count?: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await (supabase.rpc as any)('kb_brand_page', { p_brand_slug: slug });
      if (!cancelled) setInfo(data || null);
    })();
    return () => { cancelled = true; };
  }, [slug]);

  return (
    <div className="mt-8 border-t border-hairline pt-5">
      <Link to={`/brand/${slug}`} className="group block">
        <HubMaterialImage src={info?.hero_image} className="h-28 w-full rounded-xs" />
        <p className="mt-2.5 text-base font-medium group-hover:underline">{name}</p>
        {info && (
          <p className="mt-0.5 text-sm text-muted-foreground">
            {info.product_count ?? info.products?.length ?? 0} products · {info.doc_count ?? info.docs?.length ?? 0} articles
          </p>
        )}
      </Link>
    </div>
  );
}

const reads = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'view' : 'views'}`;

/** The columns a knowledge-base article may show the public — and the ONLY ones anon can now read. */
const PUBLIC_DOC_COLUMNS =
  'id, title, slug, summary, content, content_markdown, category_id, seo_keywords, ' +
  'reading_time_minutes, metadata, status, visibility, content_tier, created_at, updated_at, ' +
  'published_at, view_count';

const SITE_ORIGIN =
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'https://app.materialshub.gr';

// ── Main page ────────────────────────────────────────────────────────────────
export const PublicKnowledgeBasePage: React.FC = () => {
  const navigate = useNavigate();
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const [categories, setCategories] = useState<KBCategory[]>([]);
  const [docsByCategory, setDocsByCategory] = useState<Record<string, KBDocument[]>>({});
  const [loadingCats, setLoadingCats] = useState(true);
  const [selectedDoc, setSelectedDoc] = useState<KBDocument | null>(null);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [search, setSearch] = useState('');
  const [cmdOpen, setCmdOpen] = useState(false);

  // ⌘K / Ctrl+K opens the command-palette search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [askingAI, setAskingAI] = useState(false);

  const docHref = (doc: { slug?: string | null; id: string }) =>
    `/knowledge-base/${doc.slug || doc.id}`;

  // Load all public categories with actual published doc counts
  useEffect(() => {
    Promise.all([
      supabase.from('kb_categories').select('*').eq('access_level', 'public').order('sort_order', { ascending: true }),
      supabase.from('kb_docs').select('category_id').eq('status', 'published').eq('visibility', 'public'),
    ]).then(([{ data: cats }, { data: docCounts }]) => {
      const countMap: Record<string, number> = {};
      (docCounts || []).forEach((d) => {
        if (d.category_id) countMap[d.category_id] = (countMap[d.category_id] || 0) + 1;
      });
      // Hide categories with no curated public docs (e.g. material categories
      // whose only content is per-product fragments shown on the product page).
      setCategories(
        (cats || [])
          .map((c) => ({ ...c, document_count: countMap[c.id] || 0 }))
          .filter((c) => c.document_count > 0),
      );
      setLoadingCats(false);
    });
  }, []);

  // Load docs for all categories eagerly (for FAQ sections) — single batched query
  useEffect(() => {
    if (!categories.length) return;
    const missingCategoryIds = categories
      .map((c) => c.id)
      .filter((id) => docsByCategory[id] === undefined);
    if (missingCategoryIds.length === 0) return;

    (async () => {
      const { data } = await supabase
        .from('kb_docs')
        .select(PUBLIC_DOC_COLUMNS)
        .in('category_id', missingCategoryIds)
        .eq('status', 'published')
        .eq('visibility', 'public')
        .order('content_tier', { ascending: true }) // FEATURED (tier 1) first, SECONDARY after
        .order('created_at', { ascending: false });

      const grouped: Record<string, KBDocument[]> = {};
      missingCategoryIds.forEach((id) => { grouped[id] = []; });
      (data || []).forEach((doc: any) => {
        if (doc.category_id && grouped[doc.category_id]) {
          grouped[doc.category_id].push(doc as KBDocument);
        }
      });
      setDocsByCategory((p) => ({ ...p, ...grouped }));
    })();
  }, [categories]);

  // Resolve the article from the :slug route param. The URL is the source of
  // truth, so Back/forward and shareable links work. Visibility is enforced by
  // RLS, not an app filter: anon → published+public+public-category only
  // (kb_docs_public_read); workspace members → any doc in their workspace
  // (kb_docs_select), so admin "view" links open workspace/draft docs too.
  useEffect(() => {
    if (!slug) { setSelectedDoc(null); setNotFound(false); return; }
    let cancelled = false;
    setNotFound(false);
    supabase
      .from('kb_docs')
      .select(PUBLIC_DOC_COLUMNS)
      .eq('slug', slug)
      .order('updated_at', { ascending: false })
      .limit(1)
      .then(({ data }) => {
        if (cancelled) return;
        const doc = data?.[0];
        if (doc) {
          setSelectedDoc(doc as KBDocument);
          setSelectedCatId((doc as any).category_id || null);
          window.scrollTo({ top: 0 });
          // PostgREST builder is a thenable but has no .catch(); use then(onOk, onErr).
          void supabase.rpc('increment_kb_doc_view', { doc_id: doc.id }).then(() => {}, () => {});
        } else {
          setSelectedDoc(null);
          setNotFound(true);
        }
      });
    return () => { cancelled = true; };
  }, [slug]);

  // Back-compat: legacy ?doc=<uuid> links → resolve and redirect to the slug URL.
  // RLS gates access; if it doesn't resolve, show "not found" instead of silently
  // falling back to the home page.
  useEffect(() => {
    const docId = searchParams.get('doc');
    if (!docId || slug) return;
    supabase
      .from('kb_docs')
      .select('id, slug')
      .eq('id', docId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) navigate(`/knowledge-base/${data.slug || data.id}`, { replace: true });
        else setNotFound(true);
      });
  }, [searchParams, slug, navigate]);

  const allDocs = useMemo(() => Object.values(docsByCategory).flat(), [docsByCategory]);

  // The category scope runs through the shared filter framework; free text keeps its own
  // matcher below because it is fuzzier than a plain contains (collapsed + token match).
  const filterGroups = useMemo(() => buildKbPublicFilters(categories), [categories]);
  const { values: filterValues, setValues: setFilterValues, filtered: scopedDocs, previewCount } =
    useFilters(allDocs, filterGroups);
  const scopeCatId = (filterValues.category as string) || '';

  const searchResults = useMemo(() => {
    if (!search.trim()) return [];
    // Normalize away spaces/punctuation so "heatpump" matches "Heat Pump", and
    // also accept order-independent token matches ("manual pump" → "Heat Pump … Manual").
    const collapse = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const qCollapsed = collapse(search);
    const tokens = search.toLowerCase().split(/\s+/).filter(Boolean);
    const matched = scopedDocs.filter((d) => {
      const hay = `${d.title} ${d.summary || ''}`.toLowerCase();
      if (qCollapsed && collapse(hay).includes(qCollapsed)) return true;
      return tokens.length > 0 && tokens.every((t) => hay.includes(t));
    });
    // Secondary (brand/product) pages still appear, but high-value pages rank first.
    return matched.sort((a, b) => (((a as any).content_tier || 1) - ((b as any).content_tier || 1)));
  }, [search, scopedDocs]);

  // Featured section: high-value (tier 1) pages first, then by reads. Secondary
  // pages only surface here when there aren't enough featured ones.
  const popularDocs = useMemo(
    () => [...allDocs]
      .sort((a, b) =>
        (((a as any).content_tier || 1) - ((b as any).content_tier || 1)) ||
        ((b.view_count || 0) - (a.view_count || 0)))
      .slice(0, 6),
    [allDocs],
  );

  // Whether the public knowledge base has anything in it at all. `categories` is
  // already filtered to public categories that hold at least one published+public
  // article, so an empty list means an empty site — not a slow load, which
  // `loadingCats` covers separately above.
  const hasPublicArticles = categories.length > 0;

  const articleMarkdown = useMemo(() => {
    if (!selectedDoc) return '';
    return stripLeadingH1(selectedDoc.content_markdown || selectedDoc.content || '');
  }, [selectedDoc]);

  const tocItems = useMemo(
    () => (selectedDoc ? extractHeadings(articleMarkdown) : []),
    [selectedDoc, articleMarkdown],
  );

  const faqItems = useMemo(() => getFaq(selectedDoc), [selectedDoc]);
  const selectedCategory = categories.find((c) => c.id === selectedCatId);

  // Ask AI handler
  const handleAskAI = async () => {
    if (!selectedDoc) return;
    setAskingAI(true);
    const content = selectedDoc.content_markdown || selectedDoc.content || '';
    const excerpt = content.length > 2000 ? content.slice(0, 2000) + '…' : content;
    const prompt = `I'm reading the article "${selectedDoc.title}" in the knowledge base and have some questions.\n\nArticle content:\n${excerpt}`;
    try {
      if (user) {
        const conversation = await agentChatHistoryService.createConversation({
          userId: user.id,
          agentId: 'kai',
          title: `KB: ${selectedDoc.title}`,
          description: `Discussion about article: ${selectedDoc.title}`,
        });
        if (conversation) {
          await agentChatHistoryService.saveMessage({
            conversationId: conversation.id,
            role: 'user',
            content: prompt,
          });
          navigate(`/agent-hub?conversation=${conversation.id}`);
          return;
        }
      }
      const shortPrompt = `I have questions about the article: "${selectedDoc.title}"`;
      navigate(`/agent-hub?prompt=${encodeURIComponent(shortPrompt)}`);
    } finally {
      setAskingAI(false);
    }
  };

  if (loadingCats && !selectedDoc) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-muted-foreground">Loading knowledge base…</p>
      </div>
    );
  }

  // ── Article not found ──────────────────────────────────────────────────────
  if ((slug || searchParams.get('doc')) && notFound) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background gap-4 px-4 text-center">
        <SeoHead title="Article not found" noIndex canonicalPath={`/knowledge-base/${slug || ''}`} />
        <p className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">That article doesn’t exist or isn’t public.</p>
        <Button onClick={() => navigate('/knowledge-base')}><BookOpen />Browse the Knowledge Base</Button>
      </div>
    );
  }

  // ── Article view ──────────────────────────────────────────────────────────
  if (selectedDoc) {
    const seoTitle = (selectedDoc.metadata as any)?.seo_title || selectedDoc.title;
    const description =
      selectedDoc.summary ||
      (selectedDoc.content_markdown || selectedDoc.content || '').replace(/[#*`>_\-\[\]]/g, '').slice(0, 155).trim();
    const canonicalPath = docHref(selectedDoc);
    const url = `${SITE_ORIGIN}${canonicalPath}`;

    // Brand-prefixed docs breadcrumb up to their Brand page (the brand's main page).
    const docBrand = brandFromTitle(selectedDoc.title);
    const docBrandSlug = docBrand
      ? docBrand.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
      : '';

    const jsonLd: Array<Record<string, unknown>> = [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: selectedDoc.title,
        description,
        datePublished: selectedDoc.created_at,
        dateModified: selectedDoc.updated_at,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        author: { '@type': 'Organization', name: 'MaterialsHub' },
        publisher: { '@type': 'Organization', name: 'MaterialsHub' },
        ...(selectedDoc.view_count ? { interactionStatistic: { '@type': 'InteractionCounter', interactionType: 'https://schema.org/ReadAction', userInteractionCount: selectedDoc.view_count } } : {}),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Knowledge Base', item: `${SITE_ORIGIN}/knowledge-base` },
          ...(selectedCategory ? [{ '@type': 'ListItem', position: 2, name: selectedCategory.name }] : []),
          { '@type': 'ListItem', position: selectedCategory ? 3 : 2, name: selectedDoc.title, item: url },
        ],
      },
    ];
    if (faqItems.length > 0) {
      jsonLd.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqItems.map((f) => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer },
        })),
      });
    }

    return (
      <div className="min-h-screen bg-background">
        <SeoHead
          title={seoTitle}
          description={description}
          canonicalPath={canonicalPath}
          keywords={selectedDoc.seo_keywords || undefined}
          type="article"
          jsonLd={jsonLd}
        />
        <KbPublicBar crumbs={[
          { label: 'Knowledge Base', to: '/knowledge-base' },
          ...(docBrandSlug ? [{ label: docBrand as string, to: `/brand/${docBrandSlug}` }] : []),
          ...(selectedCategory ? [{ label: selectedCategory.name, to: `/knowledge-base?cat=${selectedCatId}` }] : []),
        ]} />

        <div className="mx-auto flex max-w-[1380px] gap-8 px-4 py-7 sm:px-6 lg:gap-14">
          <article className="min-w-0 max-w-[52rem] flex-1">
            <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{selectedDoc.title}</h1>
            {selectedDoc.summary && <p className="mt-3 text-lg leading-snug">{selectedDoc.summary}</p>}
            <p className="mt-3 text-sm text-muted-foreground">
              Updated <time dateTime={selectedDoc.updated_at}>{new Date(selectedDoc.updated_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</time>
              {selectedDoc.view_count > 0 && ` · ${reads(selectedDoc.view_count)}`}
            </p>
            <div className="mb-8 mt-5 flex flex-wrap gap-2 border-b border-hairline pb-6">
              <Button size="sm" onClick={handleAskAI} disabled={askingAI}>
                {askingAI ? <Loader2 className="animate-spin" /> : <MessageSquare />}Ask JARVIS
              </Button>
              <KbDocPdfButton docId={selectedDoc.id} label="PDF" variant="outline" />
            </div>
            {isLabDoc(selectedDoc.metadata) && <div className="mb-10"><ProductLab key={selectedDoc.id} metadata={selectedDoc.metadata} /></div>}
            <div className="max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSlug]} components={mdComponents}>
                {articleMarkdown}
              </ReactMarkdown>
            </div>

            {/* FAQ */}
            {faqItems.length > 0 && (
              <section className="mt-12" aria-labelledby="faq-heading">
                <h2 id="faq-heading" className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Frequently Asked Questions</h2>
                <div className="divide-y divide-hairline border-y border-hairline">
                  {faqItems.map((f, i) => (
                    <details key={i} className="group py-4">
                      <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-base font-medium hover:underline">
                        {f.question}
                        <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="pt-3 max-w-none">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{f.answer}</ReactMarkdown>
                      </div>
                    </details>
                  ))}
                </div>
              </section>
            )}

            {/* Lead-gen: related catalog products by brand → sign-up funnel */}
            <KbRelatedProducts doc={selectedDoc} />

            <div className="mt-12 flex flex-wrap items-center gap-4 rounded-md bg-surface-sunken p-5">
              <AgentAvatar agentId="kai" className="h-11 w-11 shrink-0" />
              <div className="min-w-[14rem] flex-1">
                <p className="text-base font-medium">Have questions about this article?</p>
                <p className="mt-0.5 text-sm text-muted-foreground">JARVIS answers from what is written here.</p>
              </div>
              <Button variant="outline" size="sm" onClick={handleAskAI} disabled={askingAI}><MessageSquare />Ask JARVIS</Button>
            </div>
          </article>

          {(tocItems.length > 0 || docBrandSlug) && (
            <aside className="sticky top-24 hidden w-64 shrink-0 self-start lg:block">
              {tocItems.length > 0 && (
              <p className="mb-2 text-sm font-medium">On This Page</p>
              )}
              <nav className="space-y-1" aria-label="Table of contents">
                {tocItems.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className={`block py-1 text-sm leading-snug text-muted-foreground hover:text-foreground ${item.level === 3 ? 'pl-3' : ''}`}
                  >
                    {item.text}
                  </a>
                ))}
                {faqItems.length > 0 && (
                  <a href="#faq-heading" className="block py-1 text-sm leading-snug text-muted-foreground hover:text-foreground">
                    Frequently Asked Questions
                  </a>
                )}
              </nav>
              {docBrandSlug && <BrandSidebar slug={docBrandSlug} name={docBrand || 'Brand'} />}
            </aside>
          )}
        </div>
      </div>
    );
  }

  // ── Home / landing view ───────────────────────────────────────────────────
  const catParam = searchParams.get('cat');
  const catLanding = catParam ? categories.find((c) => c.id === catParam) : null;
  const catLandingDocs = catParam ? (docsByCategory[catParam] || []) : [];
  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Knowledge Base — Materials, Installation & How-To Guides"
        description="Browse MaterialsHub guides, installation manuals, and how-to articles on materials, products, and the platform. Search answers or ask the AI assistant."
        canonicalPath="/knowledge-base"
        type="website"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'MaterialsHub Knowledge Base',
          url: `${SITE_ORIGIN}/knowledge-base`,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${SITE_ORIGIN}/knowledge-base?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
          },
        }}
      />

      <KbPublicBar crumbs={catParam ? [{ label: 'Knowledge Base', to: '/knowledge-base' }, { label: catLanding?.name || 'Topic' }] : [{ label: 'Knowledge Base' }]} />

      <section className="mx-auto max-w-[1380px] px-4 pt-4 sm:px-6 sm:pt-7">
        <div className="flex flex-wrap items-end justify-between gap-x-14 gap-y-4 sm:gap-y-6">
          <div className="min-w-0 max-w-2xl flex-[1_1_24rem]">
            <HubPhoneOpening icon={BookOpen} title={catParam ? (catLanding?.name || 'Topic') : 'Knowledge Base'}
              meta={[catParam ? catLanding?.description : 'Installation guides, how-to answers and materials know-how.']} />
            <h1 className="hidden text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em] sm:block">{catParam ? (catLanding?.name || 'Topic') : 'Knowledge Base'}</h1>
            <p className="mt-3 hidden text-lg leading-snug sm:block">
              {catParam ? catLanding?.description : 'Installation guides, how-to answers and materials know-how.'}
            </p>
            <div className="mt-4 flex flex-wrap items-stretch gap-2 sm:mt-6">
              <div className="relative min-w-[14rem] flex-1 rounded-sm border border-hairline bg-card focus-within:ring-2 focus-within:ring-ring">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search guides and manuals"
                  aria-label="Search knowledge base articles"
                  className="h-11 w-full bg-transparent pl-10 pr-16 text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setCmdOpen(true)}
                  aria-label="Open quick search"
                  className="absolute right-2 top-1/2 hidden -translate-y-1/2 items-center gap-1 rounded-xs border border-hairline px-2 py-0.5 text-xs text-muted-foreground hover:bg-tile sm:flex"
                >
                  <span className="font-sans">⌘</span>K
                </button>
              </div>
              <Button className="h-11" onClick={() => navigate('/agent-hub')}><MessageSquare />Ask JARVIS</Button>
            </div>
          </div>
          {hasPublicArticles && (
            <HubFigures
              aria-label="Knowledge base in numbers"
              className="w-full sm:w-[22rem]"
              figures={catParam
                ? [{ label: 'Articles', icon: FileText, value: catLanding?.document_count ?? 0 }]
                : [
                  { label: 'Articles', icon: FileText, value: categories.reduce((n, cat) => n + (cat.document_count ?? 0), 0) },
                  { label: 'Topics', icon: BookOpen, value: categories.length },
                ]}
            />
          )}
        </div>
        <KbCommandSearch
          open={cmdOpen}
          onOpenChange={setCmdOpen}
          allDocs={allDocs}
          categories={categories}
          onSelect={(d) => navigate(docHref(d))}
        />
      </section>

      <div className="mx-auto max-w-[1380px] px-4 py-9 sm:px-6">

        {/* Search results */}
        {search.trim() ? (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-5">
              Results for "{search}"
              {scopeCatId && <span className="text-muted-foreground"> in {categories.find((c) => c.id === scopeCatId)?.name}</span>}
            </h2>
            {/* Topic scope for the query above — the hero input owns the free text, so the
                bar carries only the category constraint (and its removable chip). */}
            {categories.length > 0 && (
              <FilterBar
                groups={filterGroups}
                values={filterValues}
                onChange={setFilterValues}
                searchKey={null}
                previewCount={previewCount}
                title="Filter articles"
                className="mb-4"
              />
            )}
            {searchResults.length === 0 ? (
              <HubEmptyState variant="filtered" icon={Search} title="No articles match" description="Try a shorter word, or ask JARVIS."
                action={<Button variant="outline" onClick={() => { setSearch(''); setFilterValues({}); }}><X />Clear Search</Button>} />
            ) : (
              <div className="divide-y divide-hairline border-y border-hairline">
                {searchResults.map((doc) => (
                  <KbArticleRow key={doc.id} to={docHref(doc)} title={doc.title} summary={doc.summary}
                    note={categories.find((c) => c.id === doc.category_id)?.name} />
                ))}
              </div>
            )}
          </section>
        ) : catParam ? (
          docsByCategory[catParam] && catLandingDocs.length === 0 ? (
            <HubEmptyState icon={BookOpen} title="No articles in this topic yet"
              action={<Button onClick={() => navigate('/knowledge-base')}><BookOpen />See All Topics</Button>} />
          ) : (
            <div className="max-w-4xl divide-y divide-hairline border-y border-hairline">
              {catLandingDocs.map((doc) => (
                <KbArticleRow key={doc.id} to={docHref(doc)} title={doc.title} summary={doc.summary}
                  meta={doc.view_count > 0 ? reads(doc.view_count) : null} />
              ))}
            </div>
          )
        ) : !hasPublicArticles ? (
          <HubEmptyState icon={BookOpen} title="No published articles yet"
            description="Our guides and manuals are on their way. Meanwhile JARVIS can answer from everything we know."
            action={(
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => navigate('/agent-hub')}><MessageSquare />Ask JARVIS</Button>
                <Button variant="outline" onClick={() => navigate('/brands')}><Tag />Browse by Brand</Button>
              </div>
            )} />
        ) : (
          <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <section aria-labelledby="kb-topics">
              <h2 id="kb-topics" className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Browse by Topic</h2>
              <ul className="divide-y divide-hairline border-y border-hairline">
                {categories.map((cat) => (
                  <li key={cat.id}>
                    <Link to={`/knowledge-base?cat=${cat.id}`} className="group flex items-start gap-3.5 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xs bg-tile text-xl">
                        {cat.icon || <BookOpen className="h-5 w-5 text-muted-foreground" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-base font-medium leading-snug group-hover:underline">{cat.name}</span>
                        {cat.description && <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{cat.description}</span>}
                      </span>
                      <span className="shrink-0 pt-0.5 text-sm tabular-nums text-muted-foreground">
                        {cat.document_count ?? 0} {cat.document_count === 1 ? 'article' : 'articles'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            {popularDocs.length > 0 && (
              <section aria-labelledby="kb-popular">
                <h2 id="kb-popular" className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Popular Articles</h2>
                <div className="divide-y divide-hairline border-y border-hairline">
                  {popularDocs.map((doc) => (
                    <KbArticleRow key={doc.id} to={docHref(doc)} title={doc.title}
                      note={categories.find((c) => c.id === doc.category_id)?.name}
                      meta={doc.view_count > 0 ? reads(doc.view_count) : null} />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
