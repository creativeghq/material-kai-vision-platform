/**
 * Shared scaffolding for the public /tools surface.
 *
 * Holds the common header/shell, the price + mention result cards, the
 * scanning skeleton, the upsell card, the quota hook, and small formatters.
 * Each tool page (price scan, mention scan, heat-pump sizer, …) imports what
 * it needs and stays thin.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatDate } from '@/utils/datetime';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CircleDot,
  Coins,
  ExternalLink,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  Newspaper,
  PackageCheck,
  PackageSearch,
  PackageX,
  Search,
  Sparkles,
  Store,
  TrendingDown,
  User as UserIcon,
  type LucideIcon,
} from 'lucide-react';

import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Skeleton } from '@/components/core/ui/skeleton';
import { InfoHint } from '@/components/core/ui/info-hint';
import { formatMoney, formatNumber } from '@/utils/decimal';
import {
  fetchQuota,
  type PublicMentionResult,
  type PublicMentionScanResponse,
  type PublicPriceResult,
  type PublicPriceScanResponse,
  type PublicProductResult,
  type PublicProductSearchResponse,
  type PublicQuota,
} from '@/services/publicToolsService';
import { stockStatus } from './stockStatus';
import './siteTheme.css';

// ── Quota hook ────────────────────────────────────────────────────────────

export function useToolsQuota(accessToken: string | null, scanType?: string) {
  const [quota, setQuota] = useState<PublicQuota | null>(null);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  useEffect(() => {
    fetchQuota(accessToken, scanType)
      .then(setQuota)
      .catch((e: unknown) => setQuotaError(e instanceof Error ? e.message : 'Failed to load quota'));
  }, [accessToken, scanType]);

  return { quota, setQuota, quotaError };
}

// ── Shell (shared header + container) ──────────────────────────────────────

const SITE_URL = 'https://materialshub.gr';

/** Puts <html> in the site theme while mounted and restores the app theme after. */
function useSiteTheme() {
  useEffect(() => {
    const root = document.documentElement;
    const had = { dark: root.classList.contains('dark'), light: root.classList.contains('light') };
    root.classList.add('site-theme', 'light');
    root.classList.remove('dark');
    return () => {
      root.classList.remove('site-theme');
      root.classList.toggle('dark', had.dark);
      root.classList.toggle('light', had.light);
    };
  }, []);
}

export function ToolsShell({
  headerRight,
  backTo = '/tools',
  wide = false,
  bare = false,
  children,
}: {
  headerRight?: ReactNode;
  /** Where the back arrow points. Defaults to the tools hub. */
  backTo?: string;
  wide?: boolean;
  /** Full-bleed content: the page lays out its own sections. */
  bare?: boolean;
  children: ReactNode;
}) {
  const { user, signOut } = useAuth();
  const isAuthenticated = !!user;
  useSiteTheme();

  return (
    <div className="site-theme-root min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-4 px-6 md:px-10">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center" aria-label="materialshub home">
              <img src="/mh-logo.png" alt="" aria-hidden="true" className="h-7 w-auto block" />
            </Link>
            <nav aria-label="Tools" className="hidden md:flex items-center gap-5 text-sm text-muted-foreground">
              <Link to="/tools" className="hover:text-foreground transition-colors">Free tools</Link>
              <a href={SITE_URL} className="hover:text-foreground transition-colors">materialshub.gr</a>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            {headerRight}
            {backTo !== '/' && (
              <Link to={backTo} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors">
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">{backTo === '/tools' ? 'All tools' : 'Back'}</span>
              </Link>
            )}
            {isAuthenticated ? (
              <>
                <span className="hidden lg:inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <UserIcon className="h-3.5 w-3.5" />
                  {user?.email}
                </span>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => signOut()} title="Sign out">
                  <LogOut className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <Link
                to="/auth?redirect=/tools"
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-sm bg-foreground px-4 py-2 text-sm text-background transition-opacity hover:opacity-90"
              >
                <LogIn className="h-4 w-4" />
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className={bare ? 'flex-1' : `flex-1 w-full mx-auto px-6 md:px-10 py-12 ${wide ? 'max-w-7xl' : 'max-w-4xl'}`}>
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-4 px-6 py-8 md:flex-row md:items-center md:justify-between md:px-10">
          <span className="site-mono text-muted-foreground">MaterialsHub · Free tools for the trade</span>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-5 text-sm text-muted-foreground">
            <a href={SITE_URL} className="hover:text-foreground transition-colors">materialshub.gr</a>
            <Link to="/privacy" className="hover:text-foreground transition-colors">Privacy</Link>
            <Link to="/terms" className="hover:text-foreground transition-colors">Terms</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function ToolHeader({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="mb-10">
      <span className="site-eyebrow">Free tool</span>
      <h1 className="mt-5 flex items-center gap-3 text-[clamp(2rem,4.5vw,3.25rem)] leading-[1.02]">
        <Icon className="h-7 w-7 shrink-0 text-primary" strokeWidth={1.5} />
        {title}
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

export function QuotaBadge({ quota, isAuthenticated }: { quota: PublicQuota | null; isAuthenticated: boolean }) {
  if (!quota) return null;
  if (isAuthenticated && quota.credits_balance != null) {
    return (
      <Badge variant="outline" className="hidden sm:inline-flex gap-1.5">
        <Coins className="h-3.5 w-3.5 text-primary" />
        <span className="tabular-nums">{formatNumber(quota.credits_balance)}</span>
        <span className="text-muted-foreground">credits</span>
      </Badge>
    );
  }
  if (!isAuthenticated) {
    return (
      <Badge variant="outline" className="hidden sm:inline-flex">
        {quota.remaining} / {quota.limit} free scans left today
      </Badge>
    );
  }
  return null;
}

// ── Scanning skeleton ──────────────────────────────────────────────────────

export function ScanningPanel({ kind }: { kind: 'price' | 'mention' | 'product' }) {
  const steps =
    kind === 'price'
      ? [
          { label: 'Searching Retailers Across the Web', icon: Globe },
          { label: 'Reading Product Pages to Verify Prices', icon: PackageCheck },
          { label: 'Ranking by Price and Availability', icon: TrendingDown },
        ]
      : kind === 'product'
        ? [
            { label: 'Searching the material catalog', icon: Search },
            { label: 'Matching by name, brand and category', icon: PackageCheck },
            { label: 'Ranking the closest matches', icon: TrendingDown },
          ]
        : [
            { label: 'Querying News Outlets and Blogs', icon: Newspaper },
            { label: 'Filtering for Relevant Mentions', icon: Search },
            { label: 'Grouping by Outlet', icon: Globe },
          ];
  const title =
    kind === 'price' ? 'Scanning live retailers…'
    : kind === 'product' ? 'Searching the catalog…'
    : 'Scanning recent mentions…';

  return (
    <Card className="mt-6 dashboard-card overflow-hidden">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="absolute inset-0 rounded-full bg-primary/20 blur-md animate-pulse" />
            <div className="relative rounded-full bg-primary/10 p-2.5">
              <Loader2 className="h-5 w-5 text-primary animate-spin" />
            </div>
          </div>
          <div>
            <CardTitle>{title}</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              This usually takes 5–20 seconds. We're calling several sources in parallel.
            </p>
          </div>
        </div>
        <ul className="mt-4 space-y-2">
          {steps.map((s, i) => {
            const Icon = s.icon;
            return (
              <li key={i} className="flex items-center gap-2.5 text-sm">
                <div className="rounded-full bg-muted p-1">
                  <Icon className="h-3 w-3 text-muted-foreground" />
                </div>
                <span className="text-muted-foreground">{s.label}</span>
                <CircleDot
                  className="h-3 w-3 text-primary/60 ml-auto animate-pulse"
                  style={{ animationDelay: `${i * 200}ms` }}
                />
              </li>
            );
          })}
        </ul>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y divide-border/40">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4">
              <Skeleton className="h-9 w-9 rounded-full shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
              {kind === 'price' && <Skeleton className="h-5 w-20 shrink-0" />}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ── Price results ──────────────────────────────────────────────────────────

export function PriceResultsCard({ data }: { data: PublicPriceScanResponse }) {
  if (!data.success) {
    return (
      <Card className="mt-6 border-destructive/40">
        <CardContent className="py-4 text-sm text-destructive flex items-center gap-2">
          <AlertCircle className="h-4 w-4" />
          <span>{data.error || 'Scan failed.'}</span>
        </CardContent>
      </Card>
    );
  }
  if (data.results.length === 0) {
    return <NothingFound icon={Store} title="No retailer offers this product right now." hint="Try the model name without the size, or leave the country empty." />;
  }
  const verifiedCount = data.results.filter((r) => r.verified).length;
  const currencies = new Set(data.results.filter((r) => r.price != null && r.currency).map((r) => r.currency));
  return (
    <Card className="mt-6 dashboard-card overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Store className="h-4 w-4 text-primary" />
              {data.results.length} retailer{data.results.length === 1 ? '' : 's'} found
            </CardTitle>
            {verifiedCount > 0 && (
              <p className="text-xs text-muted-foreground mt-1">
                {verifiedCount} verified by direct page read · prices live as of scan time
              </p>
            )}
          </div>
          {data.from_cache && (
            <Badge variant="secondary" className="gap-1.5">
              <CheckCircle2 className="h-3 w-3" />
              Cached · instant
            </Badge>
          )}
        </div>
        {data.stats.count === 0 && <p className="mt-2 text-sm text-muted-foreground">None of them shows a price online.</p>}
        {data.stats.count > 0 && currencies.size > 1 && (
          <p className="mt-2 text-xs text-muted-foreground">Prices came back in several currencies. The figures below cover the {data.stats.currency} ones only.</p>
        )}
        {data.stats.count > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
            <StatTile label="Lowest" help="The lowest price among the retailer results that showed one in this scan." value={formatPrice(data.stats.min, data.stats.currency)} accent="text-emerald-500 dark:text-emerald-400" />
            <StatTile label="Median" help="The middle price of the retailer results that showed one, so a single outlier does not move it. Prices are not converted between currencies." value={formatPrice(data.stats.median, data.stats.currency)} />
            <StatTile label="Highest" help="The highest price among the retailer results that showed one in this scan." value={formatPrice(data.stats.max, data.stats.currency)} accent="text-muted-foreground" />
          </div>
        )}
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y divide-border/40">
          {data.results.map((r, i) => (
            <PriceResultRow key={`${r.product_url}-${i}`} r={r} isLowest={r.price != null && r.price === data.stats.min && r.currency === data.stats.currency} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function NothingFound({ icon: Icon, title, hint }: { icon: typeof Store; title: string; hint: string }) {
  return (
    <Card className="mt-6 dashboard-card">
      <CardContent className="py-10 text-center text-muted-foreground">
        <Icon className="h-8 w-8 mx-auto mb-3 opacity-40" />
        <p>{title}</p>
        <p className="text-xs mt-1">{hint}</p>
      </CardContent>
    </Card>
  );
}

function StatTile({ label, help, value, accent }: { label: string; help: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg border border-border/40 bg-muted/20 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{label}</div>
        <InfoHint text={help} label={label} />
      </div>
      <div className={`text-base font-semibold mt-0.5 ${accent ?? ''}`}>{value}</div>
    </div>
  );
}

function PriceResultRow({ r, isLowest }: { r: PublicPriceResult; isLowest: boolean }) {
  const domain = hostnameOf(r.product_url);
  const discount =
    r.original_price && r.price && r.original_price > r.price
      ? Math.round(((r.original_price - r.price) / r.original_price) * 100)
      : null;
  return (
    <a
      href={r.product_url}
      target="_blank"
      rel="noreferrer noopener"
      className="group flex items-center gap-4 p-4 hover:bg-muted/30 transition-colors"
    >
      <RetailerFavicon domain={domain} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <span className="font-medium truncate">{r.retailer_name}</span>
          {r.verified && <VerifiedPill />}
          {isLowest && (
            <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[10px] h-5 px-2">
              <TrendingDown className="h-2.5 w-2.5" />
              best price
            </Badge>
          )}
          <AvailabilityTag availability={r.availability} />
        </div>
        {r.product_title && <div className="text-xs text-muted-foreground truncate">{r.product_title}</div>}
        <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground/80">
          {domain && <span className="truncate">{domain}</span>}
          {r.source && (
            <>
              <span>·</span>
              <span>via {prettifySource(r.source)}</span>
            </>
          )}
        </div>
      </div>
      <div className="text-right shrink-0 ml-2">
        <div className="text-lg font-semibold tabular-nums">{formatPrice(r.price, r.currency)}</div>
        {r.original_price && r.original_price !== r.price && (
          <div className="flex items-center justify-end gap-1.5 mt-0.5">
            <span className="text-xs text-muted-foreground line-through tabular-nums">{formatPrice(r.original_price, r.currency)}</span>
            {discount && discount > 0 && (
              <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border-0 text-[10px] h-4 px-1.5">
                −{discount}%
              </Badge>
            )}
          </div>
        )}
      </div>
      <ExternalLink className="h-4 w-4 text-muted-foreground/50 group-hover:text-foreground transition-colors shrink-0" />
    </a>
  );
}

function VerifiedPill() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
      <CheckCircle2 className="h-2.5 w-2.5" />
      Verified
    </span>
  );
}

function AvailabilityTag({ availability }: { availability: string | null }) {
  const stock = stockStatus(availability);
  if (stock === 'out') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
        <PackageX className="h-2.5 w-2.5" />
        Out of stock
      </span>
    );
  }
  if (stock === 'in') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">
        <PackageCheck className="h-2.5 w-2.5" />
        In stock
      </span>
    );
  }
  return null;
}

function RetailerFavicon({ domain }: { domain: string | null }) {
  if (!domain) {
    return (
      <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center shrink-0">
        <Store className="h-4 w-4 text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="h-9 w-9 rounded-full bg-muted overflow-hidden shrink-0 flex items-center justify-center">
      <img
        src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
        alt=""
        loading="lazy"
        className="h-6 w-6"
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
    </div>
  );
}

// ── Product results (public catalog search) ────────────────────────────────

export function ProductResultsCard({ data, isAuthenticated }: { data: PublicProductSearchResponse; isAuthenticated: boolean }) {
  if (!data.success) {
    return (
      <Card className="mt-6 border-destructive/40">
        <CardContent className="py-4 text-sm text-destructive flex items-center gap-2">
          <AlertCircle className="h-4 w-4" />
          <span>{data.error || 'Search failed.'}</span>
        </CardContent>
      </Card>
    );
  }
  if (data.total_results === 0) {
    return (
      <Card className="mt-6 dashboard-card">
        <CardContent className="py-10 text-center text-muted-foreground">
          <PackageSearch className="h-8 w-8 mx-auto mb-3 opacity-40" />
          <p>No materials matched “{data.query}”.</p>
          <p className="text-xs mt-1">Try a broader term — a material, a brand, or a category.</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="mt-6 dashboard-card overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <CardTitle className="flex items-center gap-2">
            <PackageSearch className="h-4 w-4 text-primary" />
            {data.total_results} material{data.total_results === 1 ? '' : 's'} found
          </CardTitle>
          {data.from_cache && (
            <Badge variant="secondary" className="gap-1.5">
              <CheckCircle2 className="h-3 w-3" />
              Cached · instant
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {data.results.map((p) => (
            <ProductCard key={p.id} p={p} isAuthenticated={isAuthenticated} />
          ))}
        </div>
        {!isAuthenticated && (
          <p className="text-xs text-muted-foreground text-center mt-5">
            <Link to="/auth?mode=signup&redirect=/discover" className="text-primary hover:underline">
              Create a free account
            </Link>{' '}
            to open full specs, add materials to a quote, and search more.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function ProductCard({ p, isAuthenticated }: { p: PublicProductResult; isAuthenticated: boolean }) {
  // Anonymous → the product route bounces to signup (conversion); signed-in → opens the product.
  const to = isAuthenticated
    ? `/discover?product=${p.id}`
    : `/auth?mode=signup&redirect=${encodeURIComponent(`/discover?product=${p.id}`)}`;
  return (
    <Link
      to={to}
      className="group rounded-xl border border-border/50 bg-card overflow-hidden hover:ring-1 hover:ring-primary/40 hover:shadow-md transition-all"
    >
      <div className="aspect-square bg-muted/40 flex items-center justify-center overflow-hidden">
        {p.image_url ? (
          <img
            src={p.image_url}
            alt={p.name}
            loading="lazy"
            className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : (
          <PackageSearch className="h-8 w-8 text-muted-foreground/40" />
        )}
      </div>
      <div className="p-2.5">
        <p className="text-sm font-medium line-clamp-2 group-hover:text-primary transition-colors">{p.name}</p>
        {p.brand && <p className="text-[11px] text-muted-foreground truncate mt-0.5">{p.brand}</p>}
        {p.category && (
          <Badge variant="outline" className="mt-1.5 text-[10px] px-1.5 py-0 h-4 rounded font-normal capitalize">
            {p.category.replace(/_/g, ' ')}
          </Badge>
        )}
      </div>
    </Link>
  );
}

// ── Mention results ────────────────────────────────────────────────────────

export function MentionResultsCard({ data }: { data: PublicMentionScanResponse }) {
  if (!data.success) {
    return (
      <Card className="mt-6 border-destructive/40">
        <CardContent className="py-4 text-sm text-destructive flex items-center gap-2">
          <AlertCircle className="h-4 w-4" />
          <span>{data.error || 'Scan failed.'}</span>
        </CardContent>
      </Card>
    );
  }
  if (data.results.length === 0) {
    return <NothingFound icon={Newspaper} title={`No coverage of “${data.subject_label}” in the last 30 days.`} hint="Try a shorter name, or leave the country empty." />;
  }
  return (
    <Card className="mt-6 dashboard-card overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Newspaper className="h-4 w-4 text-primary" />
              {data.total_results} mention{data.total_results === 1 ? '' : 's'} in the last 30 days
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">News, blogs, and editorial coverage from across the web.</p>
          </div>
          {data.from_cache && (
            <Badge variant="secondary" className="gap-1.5">
              <CheckCircle2 className="h-3 w-3" />
              Cached · instant
            </Badge>
          )}
        </div>
        {data.top_outlets.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-4">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium self-center mr-1">Top outlets</span>
            {data.top_outlets.map((o) => (
              <span key={o.domain} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs">
                <img
                  src={`https://www.google.com/s2/favicons?domain=${o.domain}&sz=32`}
                  alt=""
                  loading="lazy"
                  className="h-3 w-3"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
                <span>{o.domain}</span>
                <span className="text-muted-foreground">·{o.count}</span>
              </span>
            ))}
          </div>
        )}
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y divide-border/40">
          {data.results.map((m, i) => (
            <MentionRow key={`${m.url}-${i}`} m={m} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function MentionRow({ m }: { m: PublicMentionResult }) {
  const domain = m.outlet_domain || hostnameOf(m.url);
  return (
    <a
      href={m.url}
      target="_blank"
      rel="noreferrer noopener"
      className="group flex items-start gap-4 p-4 hover:bg-muted/30 transition-colors"
    >
      <RetailerFavicon domain={domain} />
      <div className="min-w-0 flex-1">
        <div className="font-medium truncate mb-1 group-hover:text-primary transition-colors">{m.title || m.url}</div>
        {m.excerpt && <div className="text-sm text-muted-foreground line-clamp-2 mb-2">{m.excerpt}</div>}
        <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
          {(m.outlet_name || domain) && <span className="font-medium text-foreground/70">{m.outlet_name || domain}</span>}
          {m.published_at && (
            <>
              <span>·</span>
              <span>{formatDate(m.published_at)}</span>
            </>
          )}
          {m.source && <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] ml-1">{prettifySource(m.source)}</span>}
          {m.language_code && <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">{m.language_code}</span>}
        </div>
      </div>
      <ExternalLink className="h-4 w-4 text-muted-foreground/50 group-hover:text-foreground transition-colors shrink-0 mt-1" />
    </a>
  );
}

// ── Upsell (shown when quota / credits are exhausted) ──────────────────────

export function UpsellCard({ quota, isAuthenticated }: { quota: PublicQuota; isAuthenticated: boolean }) {
  const resetMs = useMemo(() => {
    try {
      return new Date(quota.reset_at).getTime() - Date.now();
    } catch {
      return 24 * 3600 * 1000;
    }
  }, [quota.reset_at]);

  const hours = Math.max(1, Math.round(resetMs / 3_600_000));

  if (isAuthenticated) {
    return (
      <Card className="dashboard-card border-primary/30">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="rounded-full bg-primary/10 p-2.5">
              <Coins className="h-5 w-5 text-primary" />
            </div>
            <div>
              <CardTitle className="text-xl">Out of Credits</CardTitle>
              <p className="text-sm text-muted-foreground mt-1">
                You have {formatNumber((quota.credits_balance ?? 0))} credits left — each scan costs {quota.credits_per_scan}. Top up to keep scanning.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button asChild className="w-full gap-2" size="lg"><Link to="/billing/credits">
              <Sparkles className="h-4 w-4" />
              Buy credits
            </Link></Button>
          <p className="text-xs text-muted-foreground text-center">Credits never expire · no subscription · pay as you go</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="dashboard-card border-primary/30">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="rounded-full bg-primary/10 p-2.5">
            <Sparkles className="h-5 w-5 text-primary" />
          </div>
          <div>
            <CardTitle className="text-xl">You've used your {quota.limit} free scans today</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              The free tier resets in about {hours} hour{hours === 1 ? '' : 's'}. Want to keep scanning right now?
            </p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-border/40 p-4 space-y-3">
            <div className="flex items-center gap-2 font-semibold">
              <LogIn className="h-4 w-4 text-primary" />
              <span>Sign up — free</span>
            </div>
            <ul className="text-sm text-muted-foreground space-y-1.5">
              <li>· Higher daily quota</li>
              <li>· Save scans and track them over time</li>
              <li>· Get alerts when prices drop or new mentions appear</li>
            </ul>
            <Button asChild className="w-full gap-2"><Link to="/auth?mode=signup&redirect=/tools">Create free account</Link></Button>
          </div>
          <div className="rounded-lg border border-border/40 p-4 space-y-3">
            <div className="flex items-center gap-2 font-semibold">
              <Sparkles className="h-4 w-4 text-primary" />
              <span>Buy credits — pay as you go</span>
            </div>
            <ul className="text-sm text-muted-foreground space-y-1.5">
              <li>· No commitment, no subscription</li>
              <li>· Scan as many products / brands as you need</li>
              <li>· Credits never expire</li>
            </ul>
            <Button asChild variant="outline" className="w-full gap-2"><Link to="/auth?mode=signup&redirect=/billing/credits">See credit packs</Link></Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground text-center">
          Already have an account?{' '}
          <Link to="/auth?redirect=/tools" className="text-primary hover:underline">
            Sign in
          </Link>{' '}
          to use your existing balance.
        </p>
      </CardContent>
    </Card>
  );
}

// ── Formatters ─────────────────────────────────────────────────────────────

export function formatPrice(value: number | null | undefined, currency: string | null | undefined): string {
  if (value == null) return '—';
  const cur = (currency || 'EUR').toUpperCase();
  try {
    return formatMoney(value, cur);
  } catch {
    return `${value.toFixed(2)} ${cur}`;
  }
}

// Was `toLocaleDateString(undefined, …)` — browser-locale — with the raw ISO string as its
// fallback. The canonical formatter pins the locale and dashes an unparseable value.
// Imported AND re-exported: this file calls formatDate itself, and `export … from` would forward
// the binding to consumers without creating one here (see tests/unit/reExportBinding.test.ts).
export { formatDate };

export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function prettifySource(source: string): string {
  const map: Record<string, string> = {
    perplexity: 'Perplexity',
    perplexity_sonar: 'Perplexity',
    perplexity_web_search: 'Perplexity',
    dataforseo: 'Google Shopping',
    dataforseo_shopping: 'Google Shopping',
    dataforseo_news: 'Google News',
    firecrawl_url: 'Direct Page Read',
    firecrawl_careers: 'Career Page',
    skroutz: 'Skroutz',
    bestprice: 'BestPrice',
    shopflix: 'Shopflix',
    idealo: 'Idealo',
    rss: 'RSS feed',
    youtube: 'YouTube',
  };
  return map[source] ?? source.replace(/_/g, ' ');
}
