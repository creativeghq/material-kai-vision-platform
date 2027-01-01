/** SEOGenericCard — one renderer for every Wave 1B–3 chunk type. */

import { countOf } from '@/utils/countOf';
import { lazy, Suspense, type ReactNode } from 'react';
import { byMonth, resultTrend } from './resultFacts';
import { safeHref } from '@/utils/safeUrl';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { SeoMetricTile } from '@/components/core/Profile/seo/SeoMetricTile';
import { formatCount, metricDescriptor, statusPresentation, type SeoMetric } from '@/components/core/Profile/seo/seoMetrics';
import { PAGE_RECOMMENDATION_KIND_LABELS, PAGE_REVIEW_VERDICT_LABELS } from '@/services/seo/pageReviewVocabulary';
import { PresencePlatforms } from '@/components/core/Profile/seo/PresencePlatforms';
import { MapGridFigure } from '@/components/core/Profile/seo/MapGridFigure';

const TrendChart = lazy(() => import('./TrendChart'));

export interface SEOGenericCardData {
  type: string;
  [key: string]: any;
}

/**
 * What the canvas tab is CALLED — the kind alone, since the card's header names the subject.
 * These lived in `AGENT_RESULT_TITLES`, where being listed also routed the chunk away from
 * this file, so the strip needs a list of its own.
 */
const SEO_CARD_TITLES: Record<string, string> = {
  seo_ai_keyword_volume_card: 'AI search volume',
  seo_ai_overview_card: 'Google AI Overview',
  seo_amazon_asin_card: 'Amazon ASIN',
  seo_app_keywords_card: 'App Store Keywords',
  seo_backlinks_anchors_card: 'Anchor Texts',
  seo_backlinks_competitors_card: 'Link competitors',
  seo_backlinks_summary_card: 'Backlink Profile',
  seo_backlinks_timeseries_card: 'Backlink History',
  seo_brand_audit_card: 'Brand Search',
  seo_categories_card: 'Categories',
  seo_dataforseo_raw_card: 'DataForSEO Call',
  seo_domain_competitors_card: 'Competitors',
  seo_domain_intersection_card: 'Keyword Intersection',
  seo_domain_snapshot_card: 'Domain Snapshot',
  seo_domain_tech_card: 'Tech Stack',
  seo_gbp_info_card: 'Business Profile',
  seo_google_maps_card: 'Map Results',
  seo_gsc_movers_card: 'Rank movers',
  seo_gsc_striking_distance_card: 'Striking Distance',
  seo_historical_rank_card: 'Visibility History',
  seo_historical_serps_card: 'Historical SERPs',
  seo_intent_card: 'Search intent',
  seo_keyword_difficulty_card: 'Keyword Difficulty',
  seo_keyword_gap_card: 'Keyword Gap',
  seo_keyword_ideas_card: 'Keyword Ideas',
  seo_keyword_overview_card: 'Keyword Overview',
  seo_keywords_card: 'Keyword Suggestions',
  seo_keywords_for_site_card: 'Keyword Universe',
  seo_llm_mentions_card: 'LLM mentions',
  seo_local_pack_card: 'Local Pack',
  seo_my_rankings_card: 'Your Rankings',
  seo_onpage_issues_card: 'Site-Audit Issues',
  seo_opportunities_card: 'What to work on',
  seo_pinterest_card: 'Pinterest',
  seo_ranked_keywords_card: 'Ranking Keywords',
  seo_reddit_card: 'Reddit',
  seo_referring_domains_card: 'Referring Domains',
  seo_related_keywords_card: 'Related Keywords',
  seo_relevant_pages_card: 'Top Pages',
  seo_page_review_card: 'Page Review',
  seo_internal_links_card: 'Internal Links',
  seo_link_prospects_card: 'Link Prospects',
  seo_map_grid_card: 'Google Maps Positions',
  seo_presence_plan_card: 'Presence Plan',
  seo_score_url_card: 'Page Score',
  seo_search_volume_card: 'Search volume & CPC',
  seo_serp_content_card: 'Ranking Page Ranges',
  seo_sentiment_card: 'Sentiment',
  seo_serp_audit_card: 'Live SERP',
  seo_site_crawl_started_card: 'Site Crawl Started',
  seo_site_crawl_status_card: 'Site Crawl Status',
  seo_site_report_card: 'Site Report',
  seo_site_review_card: 'Site Review',
  seo_subdomains_card: 'Subdomains',
  seo_traffic_estimation_card: 'Traffic Estimation',
  seo_trends_card: 'Google Trends',
  seo_trustpilot_search_card: 'Trustpilot',
  seo_url_audit_card: 'URL audit',
  seo_whois_card: 'WHOIS',
  seo_youtube_card: 'YouTube',
};

export const seoCardTitle = (type: string | undefined): string =>
  SEO_CARD_TITLES[String(type)]
  ?? (String(type || '').replace(/^seo_/, '').replace(/_card$/, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
    || 'SEO');

const fmtNum = formatCount;

/** Fixed decimals, or the dash — for money and per-keyword estimates. */
const fmtDec = (n: any, digits = 1): string => {
  if (n == null || n === '') return '—';
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
};

/** A 0–1 share (DataForSEO competition). The scale is the caller's contract, never guessed from the value. */
const fmtFraction = (n: any): string => {
  if (n == null || n === '') return '—';
  const v = Number(n);
  return Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—';
};

/** A value already in percent (RPC CTRs are clicks/impressions × 100). */
const fmtPercent = (n: any, digits = 1): string => {
  if (n == null || n === '') return '—';
  const v = Number(n);
  return Number.isFinite(v) ? `${Number(v.toFixed(digits))}%` : '—';
};

/** Signed percentage for a volume trend (DataForSEO gives whole percents: 56 means +56%). */
const fmtSignedPct = (n: any): string => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${Math.round(v)}%`;
};

/** `/el/ylika/monotika` for a full URL — the host is already in the card title. */
const pathOf = (url: any): string => {
  const s = String(url || '');
  try {
    const u = new URL(s);
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return s;
  }
};

/** Short labels for the SERP blocks DataForSEO reports on a keyword's results page. */
const SERP_BLOCK_LABELS: Record<string, string> = {
  featured_snippet: 'Snippet',
  ai_overview: 'AI Overview',
  people_also_ask: 'PAA',
  local_pack: 'Local Pack',
  images: 'Images',
  video: 'Video',
  knowledge_graph: 'Knowledge',
  shopping: 'Shopping',
  top_stories: 'News',
  related_searches: 'Related',
  compare_sites: 'Compare',
};
const serpBlocks = (types: any): string[] =>
  (Array.isArray(types) ? types : [])
    .filter((x) => x !== 'organic' && x !== 'paid')
    .map((x) => SERP_BLOCK_LABELS[String(x)] ?? String(x).replace(/_/g, ' '));

const GOOD = 'text-emerald-600 dark:text-emerald-400';
const WARN = 'text-amber-600 dark:text-amber-400';
const BAD = 'text-red-600 dark:text-red-400';

/** Opaque theme panel — legible on the cream light canvas AND the plum-black dark canvas. */
function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`bg-card text-card-foreground rounded-xl p-4 border border-border space-y-2 ${className}`}>
      {children}
    </div>
  );
}

/** One-line "what is this / why it matters" explainer above a section. */
function Primer({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground leading-snug">{children}</p>;
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="text-sm text-muted-foreground py-3 text-center">{children}</div>;
}

function Header({ icon, title, subtitle }: { icon: string; title: string; subtitle?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-base">{icon}</span>
      <div>
        <div className="text-sm font-medium text-foreground">{title}</div>
        {subtitle && <div className="text-[11px] text-muted-foreground">{subtitle}</div>}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="text-sm font-medium text-foreground">{value ?? '—'}</div>
    </div>
  );
}

function Pill({ children, tone }: { children: React.ReactNode; tone?: 'green' | 'amber' | 'red' | 'blue' }) {
  const cls = tone === 'green' ? `bg-emerald-500/10 border border-emerald-500/20 ${GOOD}`
    : tone === 'amber' ? `bg-amber-500/10 border border-amber-500/20 ${WARN}`
    : tone === 'red' ? `bg-red-500/10 border border-red-500/20 ${BAD}`
    : tone === 'blue' ? 'bg-primary/10 border border-primary/20 text-primary'
    : 'bg-muted border border-border text-muted-foreground';
  // `rounded-sm`, not `rounded-full`: a chip is not a status pip. The design
  // system reserves the pill silhouette for avatars, dots and pips.
  return <span className={`text-[11px] rounded-sm px-2 py-0.5 ${cls}`}>{children}</span>;
}

/** The SAME tile the Websites panel uses: a figure cannot be a fact here and "Unknown" there. */
function MetricGrid({ metrics }: { metrics: Array<{ key: string; metric: SeoMetric }> }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
      {metrics.map(({ key, metric }) => (
        <SeoMetricTile key={key} descriptor={metricDescriptor(key)} metric={metric} deltaCaption="vs previous capture" />
      ))}
    </div>
  );
}

/** An empty bucket is still DRAWN: "nothing in the top three" is the finding. */
function PositionDistribution({ positions }: { positions: any }) {
  const buckets: any[] = Array.isArray(positions?.buckets) ? positions.buckets : [];
  const presentation = positions?.status && positions.status !== 'ok' ? statusPresentation(String(positions.status)) : null;
  const mv = positions?.movement || {};
  const moved = ['up', 'down', 'new', 'lost'].filter((k) => Number(mv[k]) > 0);
  if (presentation) {
    return (
      <div className="text-xs text-muted-foreground">
        Position distribution: <span className={WARN}>{presentation.placeholder}</span> — {positions.note || presentation.explain}
      </div>
    );
  }
  if (buckets.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-foreground">Where we rank · {fmtNum(positions.total)} keywords</div>
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        {buckets.map((b: any) => (
          <Stat key={b.key} label={b.label} value={b.value == null ? '—' : fmtNum(b.value)} />
        ))}
      </div>
      {moved.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1">
          {mv.up > 0 && <Pill tone="green">{fmtNum(mv.up)} up</Pill>}
          {mv.down > 0 && <Pill tone="red">{fmtNum(mv.down)} down</Pill>}
          {mv.new > 0 && <Pill tone="blue">{fmtNum(mv.new)} new</Pill>}
          {mv.lost > 0 && <Pill tone="amber">{fmtNum(mv.lost)} lost</Pill>}
        </div>
      )}
    </div>
  );
}

function ItemList({ rows, max = 8 }: { rows: Array<{ left: string; right?: string; sub?: string; href?: string }>; max?: number }) {
  return (
    <ul className="space-y-1">
      {rows.slice(0, max).map((r, i) => (
        <li key={i} className="text-xs bg-muted/40 rounded px-2 py-1 border border-border">
          <div className="flex justify-between items-baseline gap-2">
            {r.href ? (
              <a href={safeHref(r.href)} target="_blank" rel="noopener noreferrer" className="truncate hover:underline flex-1 text-primary">{r.left}</a>
            ) : (
              <span className="truncate flex-1 text-foreground">{r.left}</span>
            )}
            {r.right && <span className="text-muted-foreground whitespace-nowrap">{r.right}</span>}
          </div>
          {r.sub && <div className="text-[10px] text-muted-foreground truncate">{r.sub}</div>}
        </li>
      ))}
      {rows.length > max && (
        <li className="text-[10px] text-muted-foreground px-2">+ {rows.length - max} more</li>
      )}
    </ul>
  );
}

/** Up is good: a smaller position number is the improvement. */
function RankChange({ current, previous, isNew }: { current?: number | null; previous?: number | null; isNew?: boolean }) {
  if (isNew) return <Pill tone="blue">new</Pill>;
  if (current == null || previous == null || previous === current) return <span className="text-muted-foreground">—</span>;
  const d = previous - current;
  return <span className={d > 0 ? GOOD : BAD}>{d > 0 ? `▲ ${d}` : `▼ ${Math.abs(d)}`}</span>;
}

const kdTone = (kd: number): string => (kd <= 30 ? GOOD : kd <= 60 ? WARN : BAD);

function SerpBlockTags({ blocks }: { blocks: string[] }) {
  if (blocks.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {blocks.map((b) => (
        <span key={b} className="text-[10px] px-1 rounded-sm bg-muted text-muted-foreground whitespace-nowrap">{b}</span>
      ))}
    </div>
  );
}

function PageLink({ url }: { url?: string | null }) {
  if (!url) return <span className="text-muted-foreground">—</span>;
  return (
    <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline truncate block max-w-[13rem]" title={url}>
      {pathOf(url)}
    </a>
  );
}

/**
 * The DataForSEO Labs `ranked_keywords` items as the table Profile → Websites shows. The SERP
 * crawl date is a column because it is what separates an index from a live check.
 */
function RankedKeywordsTable({ items, crawlDate, max = 100 }: { items: any[]; crawlDate: (it: any) => string; max?: number }) {
  const rankOf = (it: any): number => Number(it.ranked_serp_element?.serp_item?.rank_absolute) || 9999;
  const rows = [...items].sort((a, b) => rankOf(a) - rankOf(b)).slice(0, max);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Keyword</TableHead>
            <TableHead className="text-right">Pos.</TableHead>
            <TableHead className="text-right">Change</TableHead>
            <TableHead className="text-right">Volume</TableHead>
            <TableHead className="hidden md:table-cell text-right">Trend (Yr)</TableHead>
            <TableHead className="hidden md:table-cell text-right">CPC</TableHead>
            <TableHead className="hidden md:table-cell text-right">Comp.</TableHead>
            <TableHead className="text-right">KD</TableHead>
            <TableHead className="text-right">Est. Traffic</TableHead>
            <TableHead className="hidden md:table-cell">SERP blocks</TableHead>
            <TableHead>Ranking Page</TableHead>
            <TableHead className="hidden md:table-cell">SERP crawled</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((it, i) => {
            const kd = it.keyword_data || {};
            const info = kd.keyword_info || {};
            const serp = it.ranked_serp_element?.serp_item || {};
            const changes = serp.rank_changes || {};
            const difficulty = kd.keyword_properties?.keyword_difficulty;
            const intent = kd.search_intent_info?.main_intent;
            const trend = info.search_volume_trend || {};
            const trendTitle = [
              trend.monthly != null ? `month ${fmtSignedPct(trend.monthly)}` : null,
              trend.quarterly != null ? `quarter ${fmtSignedPct(trend.quarterly)}` : null,
              trend.yearly != null ? `year ${fmtSignedPct(trend.yearly)}` : null,
            ].filter(Boolean).join(' · ');
            const compTitle = info.competition_level ? `${String(info.competition_level).toLowerCase()} competition` : undefined;
            return (
              <TableRow key={i}>
                <TableCell className="font-medium">
                  <div className="truncate max-w-[15rem]" title={kd.keyword}>{kd.keyword}</div>
                  {intent && <div className="text-[10px] text-muted-foreground">{String(intent)}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{serp.rank_absolute ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <RankChange current={serp.rank_absolute} previous={changes.previous_rank_absolute} isNew={changes.is_new} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{info.search_volume != null ? fmtNum(info.search_volume) : '—'}</TableCell>
                <TableCell className="hidden md:table-cell text-right tabular-nums" title={trendTitle || undefined}>
                  {trend.yearly == null ? '—' : <span className={Number(trend.yearly) > 0 ? GOOD : Number(trend.yearly) < 0 ? WARN : ''}>{fmtSignedPct(trend.yearly)}</span>}
                </TableCell>
                <TableCell className="hidden md:table-cell text-right tabular-nums">{info.cpc != null ? `$${fmtDec(info.cpc, 2)}` : '—'}</TableCell>
                <TableCell className="hidden md:table-cell text-right tabular-nums" title={compTitle}>{info.competition != null ? fmtFraction(info.competition) : '—'}</TableCell>
                <TableCell className={`text-right tabular-nums ${difficulty != null ? kdTone(Number(difficulty)) : ''}`}>{difficulty ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{serp.etv != null ? fmtDec(serp.etv, 1) : '—'}</TableCell>
                <TableCell className="hidden md:table-cell max-w-[220px]"><SerpBlockTags blocks={serpBlocks(kd.serp_info?.serp_item_types)} /></TableCell>
                <TableCell><PageLink url={serp.url} /></TableCell>
                <TableCell className="hidden md:table-cell tabular-nums text-muted-foreground whitespace-nowrap">{crawlDate(it) || '—'}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {items.length > max && (
        <p className="text-[10px] text-muted-foreground">+ {items.length - max} more keywords — ask for a narrower set or the next page.</p>
      )}
    </>
  );
}

/** The rank-tracker rows as the Rank tracking tab shows them. The RPC already inverted the change. */
function TrackedKeywordsTable({ rows, max = 30 }: { rows: any[]; max?: number }) {
  const sorted = [...rows].sort((a, b) => (Number(a.position) || 9999) - (Number(b.position) || 9999)).slice(0, max);
  const dayOf = (d: any): string => (d ? String(d).slice(0, 10) : '—');
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Keyword</TableHead>
            <TableHead className="text-right">Position</TableHead>
            <TableHead className="text-right">Change</TableHead>
            <TableHead className="text-right">Volume</TableHead>
            <TableHead>Ranking Page</TableHead>
            <TableHead className="hidden md:table-cell">Checked</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((k, i) => (
            <TableRow key={i}>
              <TableCell className="font-medium">
                <div className="truncate max-w-[15rem]" title={k.keyword}>{k.keyword}</div>
                {Array.isArray(k.tags) && k.tags.length > 0 && (
                  <div className="text-[10px] text-muted-foreground truncate max-w-[15rem]">{k.tags.join(' · ')}</div>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{k.position ?? '—'}</TableCell>
              <TableCell className="text-right tabular-nums">
                {k.entered ? <Pill tone="blue">new</Pill>
                  : typeof k.change !== 'number' || k.change === 0 ? <span className="text-muted-foreground">—</span>
                  : <span className={k.change > 0 ? GOOD : BAD}>{k.change > 0 ? `▲ ${k.change}` : `▼ ${Math.abs(k.change)}`}</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{k.search_volume != null ? fmtNum(k.search_volume) : '—'}</TableCell>
              <TableCell><PageLink url={k.url} /></TableCell>
              <TableCell className="hidden md:table-cell tabular-nums text-muted-foreground whitespace-nowrap">{dayOf(k.captured_at)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > max && <p className="text-[10px] text-muted-foreground">+ {rows.length - max} more — the full set is under Profile → Websites → Rank tracking.</p>}
    </>
  );
}

/**
 * DataForSEO OnPage `checks`. A check is an ISSUE when true; `issueWhenFalse` inverts that.
 */
const CHECK_META: Record<string, { label: string; issueWhenFalse?: boolean }> = {
  no_title: { label: 'Missing Title Tag' },
  no_description: { label: 'Missing Meta Description' },
  no_h1: { label: 'No H1 heading' },
  no_image_alt: { label: 'Images Missing Alt Text' },
  no_image_title: { label: 'Images Missing Title Attribute' },
  no_favicon: { label: 'No favicon' },
  no_content_encoding: { label: 'No gzip/brotli compression' },
  no_doctype: { label: 'Missing Doctype' },
  no_encoding_meta_tag: { label: 'No charset meta tag' },
  high_loading_time: { label: 'Slow Page Load' },
  high_waiting_time: { label: 'Slow Server Response' },
  is_redirect: { label: 'Page is a redirect' },
  is_4xx_code: { label: 'Returns a 4xx error' },
  is_5xx_code: { label: 'Returns a 5xx error' },
  is_broken: { label: 'Broken Page' },
  is_https: { label: 'Not served over HTTPS', issueWhenFalse: true },
  is_http: { label: 'Served Over Plain HTTP' },
  canonical: { label: 'No canonical tag', issueWhenFalse: true },
  seo_friendly_url: { label: 'URL is not SEO-friendly', issueWhenFalse: true },
  has_render_blocking_resources: { label: 'Render-Blocking Resources' },
  has_meta_refresh_redirect: { label: 'Uses Meta-Refresh Redirect' },
  redirect_chain: { label: 'Part of a Redirect Chain' },
  canonical_chain: { label: 'Canonical Chain' },
  duplicate_title_tag: { label: 'Duplicate title tag' },
  duplicate_meta_tags: { label: 'Duplicate meta tags' },
  duplicate_description: { label: 'Duplicate meta description' },
  duplicate_content: { label: 'Duplicate content' },
  title_too_long: { label: 'Title Too Long' },
  title_too_short: { label: 'Title Too Short' },
  low_content_rate: { label: 'Low Text-to-HTML Ratio' },
  high_content_rate: { label: 'Unusually High Text-to-HTML Ratio' },
  small_page_size: { label: 'Very Small Page' },
  large_page_size: { label: 'Very Large Page Size' },
  low_readability_rate: { label: 'Poor Readability' },
  irrelevant_description: { label: 'Description Not Relevant to Content' },
  irrelevant_title: { label: 'Title Not Relevant to Content' },
  irrelevant_meta_keywords: { label: 'Irrelevant Meta Keywords' },
  deprecated_html_tags: { label: 'Uses Deprecated HTML Tags' },
  flash: { label: 'Uses Flash' },
  frame: { label: 'Uses Frames' },
  lorem_ipsum: { label: 'Placeholder (Lorem Ipsum) Text' },
  has_misspelling: { label: 'Spelling Errors' },
  broken_links: { label: 'Broken Links' },
  broken_resources: { label: 'Broken Resources' },
  links_external: { label: 'External Links' },
  no_image_alt_text: { label: 'Images Missing Alt Text' },
  duplicate_title: { label: 'Duplicate titles' },
  no_meta_description: { label: 'Missing Meta Descriptions' },
  no_content: { label: 'Pages with No Content' },
  low_character_count: { label: 'Very Thin Content' },
  high_character_count: { label: 'Overly Long Pages' },
  small_page_size_pages: { label: 'Very Small Pages' },
  non_indexable: { label: 'Non-Indexable Pages' },
};

const humanizeCheckKey = (k: string): string => {
  const meta = CHECK_META[k];
  if (meta) return meta.label;
  const s = k.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Top-N positive-count entries of a `{key: count}` object, sorted desc. */
const topEntries = (obj: any, n: number): Array<[string, number]> => {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj)
    .map(([k, v]) => [k, Number(v)] as [string, number])
    .filter(([, v]) => Number.isFinite(v) && v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
};

/** cpc · competition · keyword-difficulty sub-line for a DataForSEO keyword item. */
const kwSubline = (kwData: any): string | undefined => {
  const info = kwData?.keyword_info || {};
  const kd = kwData?.keyword_properties?.keyword_difficulty;
  const parts: string[] = [];
  if (info.cpc != null && Number(info.cpc) > 0) parts.push(`$${Number(info.cpc).toFixed(2)} CPC`);
  if (info.competition != null && Number.isFinite(Number(info.competition))) parts.push(`${fmtFraction(info.competition)} comp`);
  if (kd != null) parts.push(`KD ${kd}`);
  return parts.length ? parts.join(' · ') : undefined;
};

/** Accordion of FAILED on-page checks (booleans). Renders nothing when all pass. */
function FailedChecksAccordion({ checks, label = 'On-Page Issues' }: { checks: any; label?: string }) {
  if (!checks || typeof checks !== 'object') return null;
  const failed = Object.entries(checks).filter(([k, v]) => {
    const meta = CHECK_META[k];
    return meta?.issueWhenFalse ? v === false : v === true;
  });
  if (failed.length === 0) return null;
  return (
    <details className="group rounded-lg border border-border bg-muted/40">
      <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
        <span className="font-medium">{label} ({failed.length})</span>
        <span className="text-xs text-muted-foreground">tap to expand</span>
      </summary>
      <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
        <ul className="space-y-1">
          {failed.map(([k]) => (
            <li key={k} className="flex items-start gap-1.5 text-foreground">
              <span className={BAD}>•</span>
              <span>{humanizeCheckKey(k)}</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

/** Accordion of non-zero site-wide issue COUNTS (crawl summary). Renders nothing when all zero. */
function IssueCountsAccordion({ checks, label = 'Site-Wide Issues' }: { checks: any; label?: string }) {
  const rows = topEntries(checks, 40);
  if (rows.length === 0) return null;
  return (
    <details className="group rounded-lg border border-border bg-muted/40">
      <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
        <span className="font-medium">{label} ({rows.length})</span>
        <span className="text-xs text-muted-foreground">tap to expand</span>
      </summary>
      <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
        <ul className="space-y-1">
          {rows.map(([k, v]) => (
            <li key={k} className="flex justify-between items-baseline gap-2 text-foreground">
              <span className="truncate">{humanizeCheckKey(k)}</span>
              <span className={`${WARN} whitespace-nowrap`}>{fmtNum(v)}</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

export function SEOGenericCard({ data }: { data: SEOGenericCardData }) {
  const t = data.type;

  // ── Keyword cards ─────────────────────────────────────
  if (t === 'seo_keyword_difficulty_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📊" title="Keyword Difficulty" subtitle={`${items.length} of ${data.keywords_requested} keywords scored · ${data.country}`} />
        <Primer>Difficulty is a 0–100 score for how hard it is to rank on page 1 — lower is easier. Start with the low scorers for the fastest wins.</Primer>
        {items.length === 0 ? <Empty>No difficulty scores came back for these keywords.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.keyword,
            right: it.keyword_difficulty != null ? `${it.keyword_difficulty}/100` : 'not scored',
          }))} max={12} />
        )}
      </Card>
    );
  }

  if (t === 'seo_keywords_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🔎" title={`Keyword Suggestions for "${data.seed}"`} subtitle={`${items.length} results · ${data.country}`} />
        <Primer>Related search terms people actually type, with their monthly search volume. Higher volume = more potential traffic if you rank.</Primer>
        {items.length === 0 ? <Empty>No related keywords found for this seed term.</Empty> : (
          <ItemList rows={items.map((it: any) => {
            const kw = it.keyword_data?.keyword || it.keyword;
            const vol = it.keyword_data?.keyword_info?.search_volume ?? it.search_volume;
            return { left: kw, right: vol != null ? `${fmtNum(vol)} /mo` : 'no volume data', sub: kwSubline(it.keyword_data) };
          })} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_intent_card') {
    const items: any[] = data.items || [];
    const tone = (intent: string) => {
      const i = (intent || '').toLowerCase();
      if (i === 'transactional') return 'green';
      if (i === 'commercial') return 'blue';
      if (i === 'navigational') return 'amber';
      return undefined;
    };
    return (
      <Card>
        <Header icon="🎯" title="Search Intent Classification" subtitle={`${items.length} keywords classified`} />
        <Primer>What a searcher wants: <span className="font-medium">transactional</span> = ready to buy, <span className="font-medium">commercial</span> = comparing options, <span className="font-medium">informational</span> = researching, <span className="font-medium">navigational</span> = looking for a specific site. Match your page type to the intent.</Primer>
        {items.length === 0 ? <Empty>No intent classifications returned.</Empty> : (
          <ul className="space-y-1">
            {items.slice(0, 12).map((it: any, i: number) => {
              const intent = it.keyword_intent?.label || it.keyword_intent_info?.main_intent || 'unclassified';
              return (
                <li key={i} className="flex justify-between items-baseline gap-2 text-xs bg-muted/40 rounded px-2 py-1 border border-border">
                  <span className="truncate flex-1 text-foreground">{it.keyword}</span>
                  <Pill tone={tone(intent) as any}>{intent}</Pill>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    );
  }

  // ── SERP audit ────────────────────────────────────────
  if (t === 'seo_serp_audit_card') {
    const types = data.types_summary || {};
    const entries = Object.entries(types);
    return (
      <Card>
        <Header icon="🔬" title={`Live SERP — "${data.keyword}"`} subtitle={`${data.country} · ${(data.items || []).length} blocks`} />
        <Primer>A live snapshot of the Google results page: each chip is a result block Google shows (ads, videos, snippets, organic links) and how many of each. It tells you what kind of content wins this query.</Primer>
        {entries.length === 0 ? <Empty>No SERP feature blocks were detected.</Empty> : (
          <div className="flex flex-wrap gap-1">
            {entries.map(([k, v]: any) => (
              <Pill key={k}>{k.replace(/_/g, ' ')} · {v}</Pill>
            ))}
          </div>
        )}
      </Card>
    );
  }

  // ── URL audit ─────────────────────────────────────────
  if (t === 'seo_url_audit_card') {
    const lh = data.sections?.lighthouse?.items?.[0];
    const cats = lh?.categories || {};
    const ip = data.sections?.instant_page?.items?.[0];
    return (
      <Card className="space-y-3">
        <Header icon="🌡" title="URL Audit" subtitle={data.url} />
        <Primer>Google Lighthouse health scores (0–100). Green ≥ 90 is good, amber 70–89 needs work, red &lt; 70 is a problem to fix. These feed directly into rankings and user experience.</Primer>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {['performance', 'accessibility', 'best-practices', 'seo'].map((k) => {
            const score = Math.round((cats[k]?.score ?? 0) * 100);
            const tone: any = score >= 90 ? 'green' : score >= 70 ? 'amber' : 'red';
            return (
              <div key={k} className="bg-muted/40 rounded p-2 border border-border">
                <div className="text-[10px] text-muted-foreground capitalize">{k.replace('-', ' ')}</div>
                <div className="text-2xl font-medium leading-tight">
                  <Pill tone={cats[k]?.score != null ? tone : undefined}>{cats[k]?.score != null ? score : 'n/a'}</Pill>
                </div>
              </div>
            );
          })}
        </div>
        {ip?.meta && (
          <div className="text-[11px] text-muted-foreground space-y-0.5">
            <div>Page title: {ip.meta.title || '(no title tag — add one)'}</div>
            <div>On-page score: {fmtNum(ip.page_metrics?.onpage_score?.value)}</div>
          </div>
        )}
        {ip?.meta && (ip.meta.internal_links_count != null || ip.meta.external_links_count != null || ip.meta.images_count != null) && (
          <div className="grid grid-cols-3 gap-2">
            {ip.meta.internal_links_count != null && <Stat label="Internal Links" value={fmtNum(ip.meta.internal_links_count)} />}
            {ip.meta.external_links_count != null && <Stat label="External Links" value={fmtNum(ip.meta.external_links_count)} />}
            {ip.meta.images_count != null && <Stat label="Images" value={fmtNum(ip.meta.images_count)} />}
          </div>
        )}
        {data.content_scores?.overall_score != null && (
          <div className="text-[11px] text-muted-foreground">
            Content score {Math.round(data.content_scores.overall_score)}/100
            {data.content_scores.keyword ? ` for "${data.content_scores.keyword}"` : ''} (from Page score).
          </div>
        )}
        {data.saved_to_page && (
          <a className="text-[11px] text-primary underline" href={`/websites/${data.saved_to_page.website_id}?section=health&view=pages`}>
            Saved on this page under Site health → Pages
          </a>
        )}
        <FailedChecksAccordion checks={ip?.page_metrics?.checks ?? ip?.checks} label="On-Page Issues" />
      </Card>
    );
  }

  // ── Presence on other platforms (#487 C3) ────────────
  if (t === 'seo_presence_plan_card') {
    if (data.status !== 'ok') {
      return (
        <Card className="space-y-2">
          <Header icon="🧭" title="No presence plan" subtitle={data.website} />
          <Primer>{data.error || 'The plan could not be built.'}</Primer>
        </Card>
      );
    }
    return (
      <Card className="space-y-3">
        <Header icon="🧭" title={`Presence plan: ${data.brand}`} subtitle={`${(data.keywords || []).join(' · ')}`} />
        <PresencePlatforms platforms={data.platforms || []} />
        {data.website_id && (
          <a className="text-[11px] text-primary underline" href={`/websites/${data.website_id}?section=ai&view=beyond`}>Open in Website → AI Citations</a>
        )}
      </Card>
    );
  }

  if (t === 'seo_link_prospects_card') {
    const items: { domain: string; reason: string; ask: string }[] = data.items || [];
    return (
      <Card className="space-y-2">
        <Header icon="🔗" title="Link prospects" subtitle={data.website} />
        <Primer>{items.length ? `${data.total} sites to write to. Nothing is sent until you send it.` : 'No prospects are waiting.'}</Primer>
        <ul className="space-y-1.5 text-xs">
          {items.slice(0, 8).map((p) => <li key={p.domain}><span className="font-medium">{p.domain}</span>: {p.reason}</li>)}
        </ul>
        <a className="text-xs text-primary underline" href={`/websites/${data.website_id}?section=authority&view=prospects`}>Open Link Prospects</a>
      </Card>
    );
  }

  if (t === 'seo_internal_links_card') {
    const pages: { url: string; title: string | null }[] = data.pages || [];
    return (
      <Card className="space-y-2">
        <Header icon="🕸️" title="Internal links" subtitle={data.website} />
        <Primer>
          {data.no_link} pages with no link found, {data.deep} more than three clicks from the homepage, {data.unreached} cut off from it.
          {data.pages_read < data.pages_total && ` Links read on ${data.pages_read} of ${data.pages_total} pages so far.`}
        </Primer>
        <ul className="space-y-1 text-xs">
          {pages.slice(0, 8).map((p) => <li key={p.url} className="truncate"><a className="text-primary underline" href={safeHref(p.url)} target="_blank" rel="noreferrer">{p.title || p.url}</a></li>)}
        </ul>
        <a className="text-xs text-primary underline" href={`/websites/${data.website_id}?section=health&view=links`}>Open Internal Links</a>
      </Card>
    );
  }

  if (t === 'seo_map_grid_card') {
    return (
      <Card className="space-y-3">
        <Header icon="📍" title={`Google Maps: ${data.keyword}`} subtitle={data.business} />
        <Primer>In the first three at {data.top3} of {data.answered} points, in the first 20 at {data.found}.</Primer>
        <MapGridFigure size={data.size} points={data.points || []} />
        <a className="text-xs text-primary underline" href={`/websites/${data.website_id}?section=keywords&view=maps`}>Open Google Maps Positions</a>
      </Card>
    );
  }

  // ── Review one of our pages (#399) ────────────────────
  if (t === 'seo_page_review_card') {
    if (data.status !== 'ok') {
      return (
        <Card className="space-y-2">
          <Header icon="📝" title="Page not reviewed" subtitle={data.url} />
          <Primer>{data.error || 'The review did not run. Nothing was charged.'}</Primer>
        </Card>
      );
    }
    const recs: any[] = data.recommendations || [];
    const KIND = PAGE_RECOMMENDATION_KIND_LABELS as Record<string, string>;
    const TONE: Record<string, 'green' | 'amber' | 'red'> = { fine: 'green', improve: 'amber', rewrite: 'red' };
    const verdictLabel = (PAGE_REVIEW_VERDICT_LABELS as Record<string, string>)[data.verdict] ?? String(data.verdict);
    const verdictTone = TONE[data.verdict] ?? 'amber';
    return (
      <Card className="space-y-3">
        <Header icon="📝" title="Page review" subtitle={data.url} />
        <div className="flex items-center gap-2 flex-wrap">
          <Pill tone={verdictTone}>{verdictLabel}</Pill>
          <span className="text-[11px] text-muted-foreground">
            {data.inputs?.queries ?? 0} search queries · {data.inputs?.audited ? `${data.inputs.failing_checks} failing checks` : 'no on-page audit'} · {data.credits_used} credits
          </span>
        </div>
        {data.summary && <div className="text-sm">{data.summary}</div>}
        {recs.length === 0 ? <Empty>No change worth making was found.</Empty> : (
          <div className="space-y-2">
            {recs.map((r, i) => (
              <div key={i} className="border border-border rounded p-2 bg-muted/30">
                <div className="text-[10px] text-muted-foreground">{KIND[r.kind] || r.kind}</div>
                <div className="text-sm font-medium break-words">
                  {r.kind === 'internal_link' ? `Link "${r.evidence?.anchor ?? ''}" → ${r.proposed_value}` : r.proposed_value}
                </div>
                {r.current_value && <div className="text-[11px] text-muted-foreground">Now: {r.current_value}</div>}
                {r.rationale && <div className="text-[11px] text-muted-foreground">{r.rationale}</div>}
              </div>
            ))}
          </div>
        )}
        {data.website_id && (
          <a className="text-[11px] text-primary underline" href={`/websites/${data.website_id}?section=health&view=pages`}>
            Open in Site health → Pages
          </a>
        )}
      </Card>
    );
  }

  // ── What the ranking pages look like (#401 W2.1) ─────
  if (t === 'seo_serp_content_card') {
    const g = data.guidelines;
    const rangeText = (r: any, unit = '') => (r ? `${fmtNum(r.min)}–${fmtNum(r.max)}${unit} (median ${fmtNum(r.median)})` : '—');
    return (
      <Card className="space-y-3">
        <Header icon="📏" title={`Ranking pages for "${data.keyword}"`} subtitle={data.note} />
        {g ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Words" value={rangeText(g.wordCount)} />
              <Stat label="Headings" value={rangeText(g.headings)} />
              <Stat label="Images" value={rangeText(g.images)} />
              <Stat label="Tables" value={rangeText(g.tables)} />
            </div>
            {g.terms?.length > 0 && (
              <div className="text-[12px]">
                <div className="font-medium mb-1">Terms most of them use</div>
                <div className="flex flex-wrap gap-1">
                  {g.terms.slice(0, 24).map((term: any) => (
                    <Pill key={term.term}>{term.term} · {term.pagesUsing}/{g.pagesRead}</Pill>
                  ))}
                </div>
              </div>
            )}
            {g.questions?.length > 0 && (
              <div className="text-[12px]">
                <div className="font-medium mb-1">Questions they answer</div>
                <ul className="list-disc pl-4 text-muted-foreground">{g.questions.slice(0, 10).map((q: string) => <li key={q}>{q}</li>)}</ul>
              </div>
            )}
          </>
        ) : (
          <div className="text-sm text-muted-foreground">This research predates the ranges. Run the keyword research again to get them.</div>
        )}
      </Card>
    );
  }

  // ── What to work on next (#401 G2) ────────────────────
  if (t === 'seo_opportunities_card') {
    const items: any[] = data.items || [];
    const unavailable: any[] = data.unavailable || [];
    const KIND_LABEL: Record<string, string> = {
      not_crawled: 'Not crawled', crawled_not_indexed: 'Crawled, not indexed',
      quick_win: 'Quick Win', consolidate: 'Consolidate', refresh: 'Refresh', fix_page: 'Fix Page', new_page: 'New page',
    };
    return (
      <Card className="space-y-3">
        <Header icon="🎯" title="What to work on" subtitle={data.website} />
        <Primer>
          One ranked list, derived in SQL from Search Console, the crawl and Google&apos;s own index
          coverage. Every row states why it is here. Counts are what we have actually observed —
          never scaled up to the whole site.
        </Primer>
        {items.length === 0 && <div className="text-sm text-muted-foreground">Nothing actionable found yet.</div>}
        <div className="space-y-2">
          {items.slice(0, 12).map((o, i) => (
            <div key={i} className="border border-border rounded p-2 bg-muted/30">
              <div className="flex items-center gap-2 flex-wrap">
                <Pill tone={o.kind === 'quick_win' ? 'green' : o.kind === 'consolidate' ? 'amber' : undefined}>
                  {KIND_LABEL[o.kind] || o.kind}
                </Pill>
                <span className="text-sm font-medium truncate">{o.subject}</span>
                {o.affected > 1 && <span className="text-[11px] text-muted-foreground tabular-nums">×{o.affected}</span>}
              </div>
              <div className="text-[12px] text-muted-foreground mt-1">{o.reason}</div>
            </div>
          ))}
        </div>
        {unavailable.length > 0 && (
          // Rows we could NOT evaluate are shown, not filtered: a list rendering only what it
          // happens to have is how a collector that never ran looks identical to a clean site.
          <div className="text-[11px] text-muted-foreground border-t border-border pt-2 space-y-0.5">
            {unavailable.map((u, i) => (
              <div key={i}><strong>{KIND_LABEL[u.kind] || u.kind}:</strong> {u.reason}</div>
            ))}
          </div>
        )}
      </Card>
    );
  }

  // ── Score a live URL (#401 G4) ────────────────────────
  if (t === 'seo_score_url_card') {
    // A page we could not read has NO score. Rendering 0 here would read as "this page is
    // terrible" rather than "we never saw it", which is the whole failure this tool avoids.
    if (data.status && data.status !== 'ok') {
      const why = data.status === 'no_keyword'
        ? 'Search Console has no recorded query for this page, so there is nothing to score it against. Google withholds low-volume queries, so this is not proof the page has no traffic — pass a keyword to score it anyway.'
        : data.error || 'This page could not be fetched, so it has no score.';
      return (
        <Card className="space-y-2">
          <Header icon="📄" title="Not scored" subtitle={data.url} />
          <Primer>{why}</Primer>
        </Card>
      );
    }
    const scores: Array<[string, number | null | undefined]> = [
      ['Overall', data.overall_score], ['Readability', data.readability_score], ['AI citation', data.geo_score],
    ];
    const critical = (data.fixes || []).filter((f: any) => f.severity === 'critical').length;
    return (
      <Card className="space-y-3">
        <Header icon="📄" title="Page score" subtitle={data.url} />
        <Primer>
          The same 23-category content analysis and AI-citation score we run on our own drafts,
          pointed at a page that is already live. Scored against{' '}
          <strong>{data.keyword || '—'}</strong>
          {data.keyword_source === 'gsc_top_query' ? ' (its top Search Console query).' : '.'}
        </Primer>
        <div className="grid grid-cols-3 gap-2">
          {scores.map(([label, v]) => {
            const tone: any = v == null ? undefined : v >= 90 ? 'green' : v >= 70 ? 'amber' : 'red';
            return (
              <div key={label} className="bg-muted/40 rounded p-2 border border-border">
                <div className="text-[10px] text-muted-foreground">{label}</div>
                <div className="text-2xl font-medium leading-tight">
                  <Pill tone={tone}>{v ?? 'n/a'}</Pill>
                </div>
              </div>
            );
          })}
        </div>
        {data.fetched && (
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Words" value={fmtNum(data.fetched.word_count)} />
            <Stat label="Status" value={String(data.fetched.http_status ?? '—')} />
            <Stat label="Critical Issues" value={String(critical)} />
          </div>
        )}
        <FailedChecksAccordion checks={data.fixes} label="Issues Found" />
        {(data.checks_skipped || []).length > 0 && (
          // Named, never hidden: a reader comparing this to a generated article's score must be
          // able to see which categories were not part of it.
          <div className="text-[11px] text-muted-foreground">
            Not measured (a live page has no article plan): {(data.checks_skipped || []).join(', ')}.
          </div>
        )}
      </Card>
    );
  }

  // ── Domain snapshot ───────────────────────────────────
  if (t === 'seo_domain_snapshot_card') {
    const m = (data.items || [])[0]?.metrics?.organic || {};
    const topTen = [m.pos_1, m.pos_2_3, m.pos_4_10].filter((n) => n != null);
    return (
      <Card>
        <Header icon="🌐" title={`Domain Snapshot — ${data.domain}`} subtitle={data.country || ''} />
        <Primer>An outside estimate of this domain's search footprint, not a measurement of its visitors: how many keywords it ranks for in this country, how many are on page one, the visits that brings and what the same visits would cost in ads.</Primer>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Ranking Keywords" value={fmtNum(m.count)} />
          <Stat label="Est. Traffic /Mo" value={fmtNum(m.etv)} />
          <Stat label="In The Top 10" value={topTen.length ? fmtNum(topTen.reduce((sum, n) => sum + Number(n), 0)) : '—'} />
          <Stat label="Traffic Value /Mo" value={m.estimated_paid_traffic_cost != null ? `$${fmtNum(Math.round(m.estimated_paid_traffic_cost))}` : '—'} />
        </div>
      </Card>
    );
  }

  if (t === 'seo_ranked_keywords_card') {
    const items: any[] = data.items || [];
    // The date each SERP was crawled is the one fact that separates an index from a live check.
    // The card hid it, so a seven-week-old position read as today's (2026-09-05).
    const crawlDate = (it: any): string => String(it.ranked_serp_element?.last_updated_time || it.keyword_data?.serp_info?.last_updated_time || '').slice(0, 10);
    const crawled = items.map(crawlDate).filter(Boolean).sort();
    const crawlSpan = crawled.length === 0 ? '' : crawled[0] === crawled[crawled.length - 1] ? ` · SERPs crawled ${crawled[0]}` : ` · SERPs crawled ${crawled[0]} – ${crawled[crawled.length - 1]}`;
    return (
      <Card>
        <Header icon="📈" title={`Top Ranking Keywords — ${data.domain}`} subtitle={`${items.length} keywords · DataForSEO index${crawlSpan}`} />
        <Primer>The terms this domain ranks for in DataForSEO's index: Google position and its change since the previous crawl, monthly volume and its yearly trend, CPC, competition, keyword difficulty (KD), estimated monthly visits, the blocks on that results page, and the page that ranks. "SERP crawled" is when the index last looked — this is not a live check, so it lags recent movement and can miss a site's own brand terms. Positions 4–15 are the quickest to push onto page 1.</Primer>
        {items.length === 0 ? <Empty>The index has no ranking keywords for this domain — not the same as ranking for none.</Empty> : (
          <RankedKeywordsTable items={items} crawlDate={crawlDate} />
        )}
      </Card>
    );
  }

  if (t === 'seo_domain_competitors_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="⚔️" title={`Competitors — ${data.domain}`} subtitle={`${items.length} domains`} />
        <Primer>Sites that rank for the same keywords as you — "shared kw" is how many terms you overlap on. These are the pages to study and out-write.</Primer>
        {items.length === 0 ? <Empty>No overlapping competitors found.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.domain,
            right: `${fmtNum(it.intersections)} shared kw`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_keyword_gap_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🎯" title={'Keyword Gap'} subtitle={`${data.your_domain} vs ${data.competitor_domain} · ${items.length} gaps`} />
        <Primer>Keywords the competitor ranks for but you don't — your ready-made content backlog. "comp #" is their position; grab the high-volume ones first.</Primer>
        {items.length === 0 ? <Empty>No gaps — you already cover what this competitor ranks for.</Empty> : (
          <ItemList rows={items.map((it: any) => {
            const rank = it.first_domain_serp_element?.rank_absolute;
            const vol = it.keyword_data?.keyword_info?.search_volume;
            return {
              left: it.keyword_data?.keyword,
              right: `comp #${rank ?? '?'} · ${vol ? fmtNum(vol) + '/mo' : 'no vol'}`,
              sub: kwSubline(it.keyword_data),
            };
          })} max={12} />
        )}
      </Card>
    );
  }

  if (t === 'seo_traffic_estimation_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🚦" title="Traffic Estimation" subtitle={`${items.length} domains · ${data.country || ''}`} />
        <Primer>Estimated organic visitors per month each domain earns from its current rankings — a proxy for how much SEO traffic is at stake.</Primer>
        {items.length === 0 ? <Empty>No traffic estimates returned.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.target,
            right: `${fmtNum(it.metrics?.organic?.etv)} organic / mo`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  // ── Backlinks ─────────────────────────────────────────
  if (t === 'seo_backlinks_summary_card') {
    const s = data.summary || {};
    const spam = Number(s.spam_score);
    return (
      <Card>
        <Header icon="🔗" title={`Backlinks — ${data.target}`} />
        <Primer>Links from other sites are a top ranking signal. More referring domains beats more raw backlinks. Spam score (0–100) flags toxic links — high is a risk worth cleaning up.</Primer>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Backlinks" value={fmtNum(s.backlinks)} />
          <Stat label="Referring Domains" value={fmtNum(s.referring_domains)} />
          <Stat label="Domain Rank" value={s.rank ?? '—'} />
          <Stat label="Spam Score" value={s.spam_score != null ? (
            <span className={Number.isFinite(spam) ? (spam >= 30 ? BAD : spam >= 15 ? WARN : GOOD) : ''}>{s.spam_score}</span>
          ) : '—'} />
        </div>
        {(s.referring_main_domains != null || s.referring_pages != null) && (
          <div className="grid grid-cols-2 gap-2">
            {s.referring_main_domains != null && <Stat label="Referring Root Domains" value={fmtNum(s.referring_main_domains)} />}
            {s.referring_pages != null && <Stat label="Referring Pages" value={fmtNum(s.referring_pages)} />}
          </div>
        )}
        {(() => {
          const nofollow = s.referring_links_attributes?.nofollow ?? s.referring_links_types?.nofollow;
          const dofollow = (s.backlinks != null && nofollow != null) ? Number(s.backlinks) - Number(nofollow) : undefined;
          const tlds = topEntries(s.referring_links_tld, 5);
          const platforms = topEntries(s.referring_links_platform_types, 5);
          const hasFollow = dofollow != null || nofollow != null;
          if (!hasFollow && tlds.length === 0 && platforms.length === 0) return null;
          return (
            <details className="group rounded-lg border border-border bg-muted/40">
              <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                <span className="font-medium">Link profile</span>
                <span className="text-xs text-muted-foreground">where your links come from</span>
              </summary>
              <div className="px-2.5 pb-2.5 pt-0.5 space-y-2 text-xs">
                {hasFollow && (
                  <div className="grid grid-cols-2 gap-2">
                    {dofollow != null && <Stat label={<span className={GOOD}>Dofollow</span>} value={fmtNum(dofollow)} />}
                    {nofollow != null && <Stat label="Nofollow" value={fmtNum(nofollow)} />}
                  </div>
                )}
                {tlds.length > 0 && (
                  <div>
                    <div className="text-[10px] text-muted-foreground mb-0.5">Top TLDs</div>
                    <ul className="space-y-0.5">
                      {tlds.map(([k, v]) => (
                        <li key={k} className="flex justify-between gap-2 text-foreground"><span>.{k}</span><span className="text-muted-foreground">{fmtNum(v)}</span></li>
                      ))}
                    </ul>
                  </div>
                )}
                {platforms.length > 0 && (
                  <div>
                    <div className="text-[10px] text-muted-foreground mb-0.5">Top platform types</div>
                    <ul className="space-y-0.5">
                      {platforms.map(([k, v]) => (
                        <li key={k} className="flex justify-between gap-2 text-foreground"><span className="capitalize">{k.replace(/_/g, ' ')}</span><span className="text-muted-foreground">{fmtNum(v)}</span></li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </details>
          );
        })()}
      </Card>
    );
  }

  if (t === 'seo_backlinks_anchors_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="⚓" title={`Top Anchor Texts — ${data.target}`} />
        <Primer>The clickable words other sites use to link to you. A healthy profile is mostly your brand and topic terms; lots of exact-match commercial anchors can look manipulative to Google.</Primer>
        {items.length === 0 ? <Empty>No anchor-text data available.</Empty> : (
          <ItemList rows={items.map((a: any) => ({
            left: a.anchor || '(bare URL — no anchor text)',
            right: `${fmtNum(a.backlinks)} links`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_referring_domains_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🌍" title={`Referring Domains — ${data.target}`} subtitle={`${items.length} domains`} />
        <Primer>The distinct sites that link to you, with each one's authority rank. Links from higher-rank domains pass more value.</Primer>
        {items.length === 0 ? <Empty>No referring domains found.</Empty> : (
          <ItemList rows={items.map((d: any) => ({
            left: d.domain,
            right: `rank ${d.rank ?? '—'} · ${fmtNum(d.backlinks)} links`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  // ── Site crawl ────────────────────────────────────────
  if (t === 'seo_site_crawl_started_card') {
    return (
      <Card>
        <Header icon="🕷" title={`Site Crawl Started — ${data.target}`} subtitle={`up to ${data.max_pages} pages · task ${(data.task_id || '').slice(0, 16)}`} />
        <Primer>A full-site technical scan is running in the background. It checks every page for broken links, duplicate titles and crawl errors — this can take a few minutes.</Primer>
        <div className="text-[11px] text-muted-foreground">Next step: ask for the crawl status with this task ID to see the results once it finishes.</div>
      </Card>
    );
  }

  if (t === 'seo_site_crawl_status_card') {
    const s = data.summary || {};
    const ready = data.status === 'finished';
    return (
      <Card>
        <Header icon={ready ? '✅' : '⏳'} title={ready ? 'Crawl finished' : `Crawl ${data.status}`} subtitle={`task ${(data.task_id || '').slice(0, 16)}`} />
        <Primer>{ready
          ? 'Site-wide technical health. Broken links and duplicate titles hurt rankings — treat any non-zero count here as a fix list.'
          : 'The crawl is still running. Check back in a moment for the full technical breakdown.'}</Primer>
        {ready && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <Stat label="Pages Crawled" value={fmtNum(s.crawl_status?.pages_crawled)} />
              <Stat label="Internal Links" value={fmtNum(s.page_metrics?.links_internal)} />
              <Stat label="Broken Links" value={<span className={Number(s.page_metrics?.broken_links) > 0 ? WARN : GOOD}>{fmtNum(s.page_metrics?.broken_links)}</span>} />
              <Stat label="Duplicate titles" value={<span className={Number(s.page_metrics?.duplicate_title) > 0 ? WARN : GOOD}>{fmtNum(s.page_metrics?.duplicate_title)}</span>} />
            </div>
            {s.page_metrics?.onpage_score != null && (
              <div className="grid grid-cols-2 gap-2">
                <Stat label="On-Page Score" value={fmtNum(s.page_metrics.onpage_score)} />
              </div>
            )}
            <IssueCountsAccordion checks={s.page_metrics?.checks} label="Site-Wide Issues" />
          </>
        )}
      </Card>
    );
  }

  // ── Content / domain analytics ────────────────────────
  if (t === 'seo_sentiment_card') {
    const d = data.distribution || {};
    const parts = [Number(d.positive), Number(d.neutral), Number(d.negative)];
    const whole = parts.every(Number.isFinite) ? parts[0] + parts[1] + parts[2] : NaN;
    const shareOf = (v: any): number | null => (whole > 0 && Number.isFinite(Number(v)) ? Number(v) / whole : null);
    const neg = shareOf(d.negative);
    return (
      <Card>
        <Header icon="❤️" title={`Sentiment — "${data.keyword}"`} />
        <Primer>How positive or negative the conversation around this term is. A high negative share is a reputation signal worth acting on.</Primer>
        <div className="grid grid-cols-3 gap-2">
          <Stat label={<span className={GOOD}>Positive</span>} value={fmtFraction(shareOf(d.positive))} />
          <Stat label="Neutral" value={fmtFraction(shareOf(d.neutral))} />
          <Stat label={<span className={BAD}>Negative</span>} value={fmtFraction(shareOf(d.negative))} />
        </div>
        {neg != null && neg > 0.4 && (
          <Primer>Negative sentiment is elevated — consider addressing the complaints driving it before investing in more visibility.</Primer>
        )}
      </Card>
    );
  }

  if (t === 'seo_domain_tech_card') {
    const tech: Record<string, any> = data.technologies || {};
    const keys = Object.keys(tech);
    return (
      <Card>
        <Header icon="🛠" title={`Tech Stack — ${data.domain}`} />
        <Primer>The frameworks, analytics and platforms detected on this site — useful for understanding a competitor's setup or spotting integration opportunities.</Primer>
        {keys.length === 0 ? <Empty>No technologies could be detected.</Empty> : (
          <div className="space-y-1">
            {keys.map((cat) => {
              const raw = tech[cat];
              const names: string[] = Array.isArray(raw)
                ? raw.map((n: any) => String(n))
                : raw && typeof raw === 'object'
                  ? (Object.values(raw) as any[]).flat().map((n: any) => String(n))
                  : [];
              return (
                <details key={cat} className="group rounded-lg border border-border bg-muted/40">
                  <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                    <span className="font-medium capitalize">{cat.replace(/_/g, ' ')}</span>
                    <span className="text-xs text-muted-foreground">{names.length}</span>
                  </summary>
                  <div className="px-2.5 pb-2.5 pt-0.5 flex flex-wrap gap-1 text-xs">
                    {names.length === 0
                      ? <span className="text-muted-foreground">No named technologies in this category.</span>
                      : names.map((n, i) => <Pill key={i}>{n}</Pill>)}
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </Card>
    );
  }

  // ── Multi-engine SERP ─────────────────────────────────
  if (t === 'seo_youtube_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="▶️" title={`YouTube — "${data.keyword}"`} subtitle={`${items.length} videos`} />
        <Primer>Videos ranking for this term. If a video pack shows here, publishing your own video is a way to grab space competitors' text pages can't.</Primer>
        {items.length === 0 ? <Empty>No videos rank for this keyword — a gap you could fill.</Empty> : (
          <ItemList rows={items.map((v: any) => ({
            left: v.title,
            right: `${fmtNum(v.views_count)} views`,
            sub: v.channel_name || undefined,
            href: v.url,
          }))} max={8} />
        )}
      </Card>
    );
  }

  if (t === 'seo_local_pack_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📍" title={`Local Pack — "${data.keyword}"`} subtitle={`${items.length} places`} />
        <Primer>The map "3-pack" of local businesses Google shows for this term. Ratings and review counts drive who gets picked — a strong Google Business Profile is the lever here.</Primer>
        {items.length === 0 ? <Empty>No local pack appears for this query.</Empty> : (
          <ItemList rows={items.map((p: any) => ({
            left: p.title,
            right: p.rating?.value ? `★${p.rating.value} (${p.rating.votes_count || 0})` : 'no reviews yet',
            sub: p.address || p.description,
          }))} max={6} />
        )}
      </Card>
    );
  }

  if (t === 'seo_trends_card') {
    const terms: any[] = data.terms || [];
    return (
      <Card>
        <Header icon="📉" title={'Google Trends'} subtitle={[(data.keywords || []).join(', '), data.country].filter(Boolean).join(' · ')} />
        <Primer>Search interest over time for these terms, on a 0–100 scale within this comparison. Use it to spot rising topics to publish early on, or seasonality to time your content.</Primer>
        {terms.length === 0 ? <Empty>Google Trends has no figures for these terms in this period.</Empty> : (
          <ItemList rows={terms.map((it: any) => ({
            left: it.keyword,
            right: it.last != null ? `now ${it.last}` : 'no data',
            sub: it.average != null ? `average ${it.average}` : undefined,
          }))} max={5} />
        )}
      </Card>
    );
  }

  // ── LLM mentions ──────────────────────────────────────
  if (t === 'seo_llm_mentions_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🤖" title={`LLM Mentions — "${data.keyword}"`} subtitle={`${items.length} ${items.length === 1 ? 'question' : 'questions'}`} />
        <Primer>Questions people ask AI assistants about this topic, and the sites named in the answers. Those sites are who you are up against for a place in the answer.</Primer>
        {items.length === 0 ? <Empty>The index holds no AI answers about this topic yet.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.question || '(question not recorded)',
            right: it.ai_search_volume != null ? `${fmtNum(it.ai_search_volume)}/mo` : undefined,
            sub: [it.platform?.replace(/_/g, ' '), (it.sources || []).slice(0, 3).map((x: any) => x.domain).filter(Boolean).join(', ')]
              .filter(Boolean).join(' · ') || undefined,
          }))} max={8} />
        )}
      </Card>
    );
  }

  // ── Site review (composite) ───────────────────────────
  if (t === 'seo_site_review_card') {
    const sec = data.sections || {};
    const dr = sec.domain_rank_overview?.items?.[0]?.metrics?.organic || {};
    const rk = sec.ranked_keywords?.items || [];
    const cp = sec.competitors?.items || [];
    const bs = sec.backlinks_summary?.items?.[0] || {};
    return (
      <Card className="space-y-3">
        <Header icon="🔍" title={`Site Review — ${data.domain}`} subtitle={data.country || ''} />
        <Primer>A combined health report: organic footprint, backlink strength, best keywords and closest competitors — the top-line view of where this site stands.</Primer>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Ranking Keywords" value={fmtNum(dr.count)} />
          <Stat label="Est. Traffic /Mo" value={fmtNum(dr.etv)} />
          <Stat label="Referring Domains" value={fmtNum(bs.referring_domains)} />
          <Stat label="Backlinks" value={fmtNum(bs.backlinks)} />
        </div>
        {rk.length > 0 && (
          <div>
            <div className="text-[11px] text-muted-foreground mb-1">Top ranking keywords — your existing strengths to defend and build on</div>
            <ItemList rows={rk.map((it: any) => ({
              left: `#${it.ranked_serp_element?.serp_item?.rank_absolute ?? '?'} · ${it.keyword_data?.keyword}`,
              right: fmtNum(it.keyword_data?.keyword_info?.search_volume) + '/mo',
            }))} max={5} />
          </div>
        )}
        {cp.length > 0 && (
          <div>
            <div className="text-[11px] text-muted-foreground mb-1">Top competitors — study these pages to close gaps</div>
            <div className="flex flex-wrap gap-1">
              {cp.slice(0, 6).map((c: any) => <Pill key={c.domain}>{c.domain}</Pill>)}
            </div>
          </div>
        )}
      </Card>
    );
  }

  // ── Brand-search audit ────────────────────────────────
  if (t === 'seo_brand_audit_card') {
    const organic: any[] = data.organic_top || [];
    const own = organic.filter((o) => o.own).length;
    return (
      <Card>
        <Header icon="🛡" title={`Brand Search — "${data.brand_name}"`} />
        <Primer>What Google shows when someone searches your brand by name. A Knowledge Panel and AI Overview are trust signals you want to own.</Primer>
        <div className="flex flex-wrap gap-1">
          <Pill tone={data.kp_present ? 'green' : 'amber'}>
            Knowledge Panel: {data.kp_present ? 'present' : 'not shown'}
          </Pill>
          <Pill tone={data.ai_overview_present ? 'green' : 'amber'}>
            AI Overview: {data.ai_overview_present ? 'present' : 'not shown'}
          </Pill>
          {organic.some((o) => o.own != null)
            ? <Pill tone={own > 0 ? 'green' : 'amber'}>{own} of the top {organic.length} {own === 1 ? 'is' : 'are'} yours</Pill>
            : <Pill>{countOf(organic.length, 'listing')}</Pill>}
        </div>
        {!data.kp_present && (
          <Primer>No Knowledge Panel yet — build entity authority (Wikipedia/Wikidata, consistent name-address-phone, schema markup) to earn one.</Primer>
        )}
        {organic.length > 0 && (
          <div>
            <div className="text-[11px] text-muted-foreground mb-1">Who shows up when people search your name</div>
            <ItemList rows={organic.map((o: any) => ({
              left: o.title || o.domain || o.url,
              right: o.own ? `${o.domain} · yours` : o.domain,
              href: o.url,
            }))} max={6} />
          </div>
        )}
      </Card>
    );
  }

  // ── Phase 12+ niche cards ─────────────────────────────
  if (t === 'seo_amazon_asin_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📦" title={`Amazon ASIN — ${data.asin}`} subtitle={`${items.length} ranked keywords`} />
        <Primer>The search terms this Amazon product ranks for, with its position and each term's volume. Weave the high-volume ones into your title and bullets.</Primer>
        {items.length === 0 ? <Empty>This product isn't ranking for tracked keywords yet.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: `#${it.ranked_serp_element?.serp_item?.rank_absolute ?? '?'} · ${it.keyword_data?.keyword}`,
            right: `${fmtNum(it.keyword_data?.keyword_info?.search_volume)}/mo`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_app_keywords_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📱" title={`${data.store === 'google_play' ? 'Google Play' : 'App Store'} — ${data.app_id}`} subtitle={`${items.length} keywords`} />
        <Primer>App-store search terms this app ranks for. Prioritise these in your app title, subtitle and keyword field to improve discovery.</Primer>
        {items.length === 0 ? <Empty>No app-store keywords returned.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.keyword_data?.keyword,
            right: `${fmtNum(it.keyword_data?.keyword_info?.search_volume)}/mo`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_trustpilot_search_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="⭐" title={`Trustpilot — "${data.keyword}"`} subtitle={`${items.length} listings`} />
        <Primer>Trustpilot review profiles ranking for this term. Ratings shape buyer trust — a strong review presence wins clicks over rivals.</Primer>
        {items.length === 0 ? <Empty>No Trustpilot listings found.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.title || it.domain,
            right: it.rating != null ? `${it.rating}★ (${fmtNum(it.reviews_count)})` : 'no rating',
            href: it.url,
          }))} max={6} />
        )}
      </Card>
    );
  }

  if (t === 'seo_pinterest_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📌" title={`Pinterest — "${data.keyword}"`} subtitle={`${items.length} pins`} />
        <Primer>Top pins for this term. Pinterest drives long-tail discovery for visual and lifestyle products — worth targeting if that's your market.</Primer>
        {items.length === 0 ? <Empty>No pins found for this keyword.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.title || it.description?.slice(0, 60) || '(untitled pin)',
            right: it.author || '',
            href: it.url,
          }))} max={6} />
        )}
      </Card>
    );
  }

  if (t === 'seo_reddit_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="👥" title={`Reddit — "${data.keyword}"`} subtitle={`${items.length} threads`} />
        <Primer>Reddit threads discussing this topic — a candid read on what real users care about, and where genuine (non-spammy) participation can build authority.</Primer>
        {items.length === 0 ? <Empty>No Reddit discussion found for this term.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.title,
            right: it.subreddit || '',
            href: it.url,
          }))} max={6} />
        )}
      </Card>
    );
  }

  if (t === 'seo_whois_card') {
    const it: any = data.item || {};
    return (
      <Card>
        <Header icon="🪪" title={`WHOIS — ${data.domain}`} />
        {!it.domain && <Empty>No registration record found for this domain.</Empty>}
        <Primer>Domain registration facts. An older registration date signals an established site; a recent one may explain a competitor's thin authority.</Primer>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <Stat label="Registered" value={it.created_datetime?.slice(0, 10) || 'unknown'} />
          <Stat label="Expires" value={it.expiration_datetime?.slice(0, 10) || 'unknown'} />
          <Stat label="Registrar" value={it.registrar || 'unknown'} />
          <Stat label="First Seen" value={it.first_seen?.slice(0, 10) || 'unknown'} />
        </div>
      </Card>
    );
  }

  if (t === 'seo_subdomains_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🌳" title={`Subdomains — ${data.domain}`} subtitle={`${items.length} found`} />
        <Primer>Separate sub-sites under this domain (blog., shop., help.) and the traffic each pulls — handy for seeing where a competitor's SEO value actually sits.</Primer>
        {items.length === 0 ? <Empty>No subdomains detected.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.subdomain,
            right: `${fmtNum(it.metrics?.organic?.count)} kw · ${fmtNum(it.metrics?.organic?.etv)} traffic`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_relevant_pages_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📄" title={`Top Pages — ${data.domain}`} subtitle={`${items.length} pages`} />
        <Primer>The individual pages pulling the most organic keywords on this domain — the content templates worth reverse-engineering.</Primer>
        {items.length === 0 ? <Empty>No ranking pages returned.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.page_address,
            right: `${fmtNum(it.metrics?.organic?.count)} kw`,
            href: it.page_address,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_historical_serps_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🕒" title={`Historical SERPs — "${data.keyword}"`} subtitle={countOf(items.length, 'snapshot')} />
        <Primer>How the results page for this term has shifted over time — use it to see whether a competitor is gaining or slipping before you commit.</Primer>
        {items.length === 0 ? <Empty>No past results pages are stored for this keyword.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: String(it.datetime || '').slice(0, 10) || '(no date)',
            sub: (it.top || []).slice(0, 5).map((x: any) => x.domain).filter(Boolean).join(', ') || undefined,
          }))} max={12} />
        )}
      </Card>
    );
  }

  if (t === 'seo_keyword_overview_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📊" title="Keyword Overview" subtitle={`${items.length} keywords`} />
        <Primer>Volume (monthly searches) plus difficulty (KD, 0 easy → 100 hard) side by side — high volume with low KD is the sweet spot to target first.</Primer>
        {items.length === 0 ? <Empty>No keyword data returned.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.keyword,
            right: `${fmtNum(it.keyword_info?.search_volume)}/mo · KD ${it.keyword_properties?.keyword_difficulty ?? '—'}`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_ai_keyword_volume_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🤖" title="AI Search Volume" subtitle={`${items.length} keywords (LLM-search)`} />
        <Primer>How often these terms are asked inside AI assistants — the emerging channel beyond classic Google search. Content that answers these is what AI tools cite.</Primer>
        {items.length === 0 ? <Empty>No AI-search volume data returned.</Empty> : (
          <ItemList rows={items.map((it: any) => ({
            left: it.keyword,
            right: `${fmtNum(it.ai_search_volume)} /mo`,
          }))} max={10} />
        )}
      </Card>
    );
  }

  if (t === 'seo_categories_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="🏷" title={`Categories — ${data.domain}`} />
        <Primer>The topic categories Google associates with this domain — a quick read on what the site is seen as an authority in.</Primer>
        {items.length === 0 ? <Empty>No categories detected for this domain.</Empty> : (
          <div className="flex flex-wrap gap-1">
            {items.slice(0, 16).map((it: any, i: number) => (
              <Pill key={i}>{it.category_name || it.name}</Pill>
            ))}
          </div>
        )}
      </Card>
    );
  }

  // Wave 4 — the fourteen card types that had no renderer.

  // ── Search Console: striking distance ─────────────────
  if (t === 'seo_gsc_striking_distance_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header
          icon="🎯"
          title={`Striking distance — ${data.website}`}
          subtitle={`${items.length} queries · last ${data.days ?? 28} days`}
        />
        <Primer>
          Queries you already rank for at positions 8–20 that people are genuinely searching. These are the
          cheapest wins available: Google already considers the page relevant, it just is not on page one yet.
        </Primer>
        {items.length === 0 ? (
          <Empty>No queries sit in the 8–20 band right now — nothing is one nudge away from page one.</Empty>
        ) : (
          <ItemList
            max={12}
            rows={items.map((i: any) => ({
              left: i.query,
              right: i.position != null ? `#${Math.round(i.position)}` : undefined,
              sub: `${fmtNum(i.impressions)} impressions · ${fmtPercent(i.ctr)} CTR${i.clicks != null ? ` · ${fmtNum(i.clicks)} clicks` : ''}`,
            }))}
          />
        )}
      </Card>
    );
  }

  // ── Search Console: movers ────────────────────────────
  if (t === 'seo_gsc_movers_card') {
    const items: any[] = data.items || [];
    const gains = items.filter((i: any) => Number(i.delta) > 0);
    const drops = items.filter((i: any) => Number(i.delta) < 0);
    const row = (i: any) => ({
      left: i.query,
      right: `${Number(i.delta) > 0 ? '+' : ''}${Number(i.delta).toFixed(1)}`,
      sub: `now #${Math.round(i.position_now)}${i.position_before != null ? ` · was #${Math.round(i.position_before)}` : ''}`,
    });
    return (
      <Card>
        <Header icon="📈" title={`Rank movers — ${data.website}`} subtitle={`last ${data.days ?? 28} days vs the period before`} />
        <Primer>
          Average-position swings against the immediately-prior window. A positive number means the query moved
          UP toward #1. Read the drops first — they are usually a page that changed, or a competitor that
          published.
        </Primer>
        {items.length === 0 ? (
          <Empty>Nothing moved materially in this window.</Empty>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className={`text-[11px] font-medium mb-1 ${GOOD}`}>Gained ({gains.length})</div>
              {gains.length === 0 ? <Empty>None.</Empty> : <ItemList rows={gains.map(row)} max={6} />}
            </div>
            <div>
              <div className={`text-[11px] font-medium mb-1 ${BAD}`}>Slipped ({drops.length})</div>
              {drops.length === 0 ? <Empty>None.</Empty> : <ItemList rows={drops.map(row)} max={6} />}
            </div>
          </div>
        )}
      </Card>
    );
  }

  // ── Own rankings: rank tracker + Search Console ───────
  if (t === 'seo_my_rankings_card') {
    const tr = data.tracker || {};
    const gsc = data.gsc || {};
    const s = tr.summary || {};
    const kws: any[] = tr.keywords || [];
    const ranking = kws.filter((k: any) => k.found && !k.error && k.position != null);
    const queries: any[] = gsc.top_queries || [];
    const requested: string[] = Array.isArray(data.requested_keywords) ? data.requested_keywords : [];
    const scoped = requested.length > 0;
    // The RPC hands back a calendar day already; this only trims a timestamp to it.
    const dayOf = (d: any): string => (d ? String(d).slice(0, 10) : '—');
    const trackerHasData = tr.status === 'ok' || tr.status === 'collector_failed';
    // Nothing answered = no verdict. `ranking 0 / not ranking 0` beside "none is in the top
    // 100" turned 131 checks that all died on a 402 into a report that the site ranks for
    // nothing — a zero standing in for an unknown.
    const answered = Number(s.answered) || 0;
    const noVerdict = trackerHasData && answered === 0;
    return (
      <Card>
        <Header
          icon="📍"
          title={`Your rankings — ${data.website}`}
          subtitle={!trackerHasData ? 'rank tracker'
            : noVerdict ? `${fmtNum(tr.tracked)} tracked · no verdict · last tried ${dayOf(s.captured_at)}`
            : `${fmtNum(tr.tracked)} tracked · ${fmtNum(s.ranking)} ranking · checked ${dayOf(s.captured_at)}`}
        />
        {scoped && (
          <p className="text-[11px] text-muted-foreground">
            The tables are limited to {requested.join(', ')}. The counts and totals are site-wide, for all tracked keywords and every query.
          </p>
        )}
        <Primer>
          First-party data: the rank tracker is a live Google check of the keywords this workspace chose to follow,
          and Search Console is what Google itself reports showing. Neither is an estimate.
        </Primer>
        {!trackerHasData ? (
          <Empty>{tr.note || 'No keywords are tracked for this site yet.'}</Empty>
        ) : noVerdict ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Stat label="Tracked" value={fmtNum(tr.tracked)} />
              <Stat label="Checks that answered" value={`0 / ${fmtNum(s.checked ?? tr.tracked)}`} />
              <Stat label="Positions" value={<span className={WARN}>Unknown</span>} />
              <Stat label="Last Tried" value={dayOf(s.captured_at)} />
            </div>
            <p className={`text-[11px] ${WARN}`}>{tr.note || statusPresentation('collector_failed').explain}</p>
            <Empty>
              No position is known for any of the {fmtNum(tr.tracked)} tracked keywords right now — unknown, not
              unranked. They are retried on the next run.
            </Empty>
          </>
        ) : (
          <>
            {scoped && <div className="text-xs font-medium text-foreground">All tracked keywords</div>}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Stat label="Ranking" value={`${fmtNum(s.ranking)} / ${fmtNum(answered)}`} />
              <Stat label="Top 10" value={fmtNum((s.distribution?.top_3 ?? 0) + (s.distribution?.top_10 ?? 0))} />
              <Stat label="Not ranking" value={fmtNum(s.not_ranking)} />
              <Stat label="Avg Position" value={s.avg_position != null ? `#${s.avg_position}` : '—'} />
            </div>
            {tr.note && <p className={`text-[11px] ${WARN}`}>{tr.note}</p>}
            {ranking.length === 0 ? (
              <Empty>
                {scoped
                  ? `None of ${requested.join(', ')} is in Google's top 100 right now (or none is tracked).`
                  : "None of the tracked keywords is in Google's top 100 right now."}
              </Empty>
            ) : (
              <TrackedKeywordsTable rows={ranking} />
            )}
          </>
        )}
        <div className="pt-2 border-t border-border space-y-2">
          <div className="text-xs font-medium text-foreground">Search Console · last {data.days ?? 28} days</div>
          {!gsc.connected ? (
            <Empty>Search Console is not connected for this site — connect it under Profile → Websites.</Empty>
          ) : gsc.status !== 'ok' ? (
            <Empty>
              {gsc.status === 'not_collected'
                ? 'Connected, but nothing has been synced yet.'
                : gsc.status === 'no_data'
                  ? 'Google reported no impressions in this window.'
                  : statusPresentation(gsc.status).explain}
              {gsc.sync_error ? ` Last sync error: ${gsc.sync_error}` : ''}
            </Empty>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Stat label={scoped ? 'Site-Wide Clicks' : 'Clicks'} value={fmtNum(gsc.totals?.clicks)} />
                <Stat label={scoped ? 'Site-Wide Impressions' : 'Impressions'} value={fmtNum(gsc.totals?.impressions)} />
                <Stat label={scoped ? 'Site-Wide Avg Position' : 'Avg Position'} value={gsc.totals?.position ? `#${gsc.totals.position}` : '—'} />
              </div>
              {queries.length === 0 ? (
                <Empty>{scoped ? 'No query matching these keywords had impressions in this window.' : 'No queries with impressions in this window.'}</Empty>
              ) : (
                <ItemList
                  max={12}
                  rows={queries.map((q: any) => ({
                    left: q.query,
                    right: q.position != null ? `#${Math.round(q.position)}` : undefined,
                    sub: `${fmtNum(q.impressions)} impressions · ${fmtNum(q.clicks)} clicks`,
                  }))}
                />
              )}
            </>
          )}
        </div>
      </Card>
    );
  }

  // ── Own-site report: health, crawl, AI visibility, … (one renderer, eleven kinds) ─
  if (t === 'seo_site_report_card') {
    const stats: Array<{ label: string; value: string }> = data.stats || [];
    const items: Array<{ left: string; right?: string; sub?: string; href?: string }> = data.items || [];
    const metrics: Array<{ key: string; metric: SeoMetric }> = Array.isArray(data.metrics) ? data.metrics : [];
    const kind = String(data.kind || '').replace(/_/g, ' ');
    const status: string | null = typeof data.status === 'string' ? data.status : null;
    const off = !!status && status !== 'ok';
    const empty = metrics.length === 0 && stats.length === 0 && items.length === 0 && !data.positions;
    return (
      <Card>
        <Header
          icon="🗂️"
          title={`Site report · ${kind} — ${data.website}`}
          subtitle={`first-party · last ${data.days ?? 90} days${status ? ` · ${status.replace(/_/g, ' ')}` : ''}`}
        />
        <Primer>
          Read from what the platform already measures about your own site — audits, crawls, Search Console,
          AI-assistant probes. A status other than ok is a fact about the collector, not a zero.
        </Primer>
        {off && <p className={`text-[11px] ${WARN}`}>{data.note || `The source reports ${String(status).replace(/_/g, ' ')}.`}</p>}
        {metrics.length > 0 && <MetricGrid metrics={metrics} />}
        {data.positions && <PositionDistribution positions={data.positions} />}
        {stats.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {stats.slice(0, 8).map((s, i) => <Stat key={i} label={s.label} value={s.value} />)}
          </div>
        )}
        {items.length > 0 ? (
          <ItemList rows={items} max={12} />
        ) : (!off && empty ? <Empty>Nothing to show for this report yet.</Empty> : null)}
        {!off && data.note && <p className="text-[11px] text-muted-foreground">{data.note}</p>}
      </Card>
    );
  }

  // ── On-page crawl issues ──────────────────────────────
  if (t === 'seo_onpage_issues_card') {
    const items: any[] = data.items || [];
    const kind = String(data.issue_type || '').replace(/_/g, ' ');
    return (
      <Card>
        <Header icon="🔧" title={`Site audit — ${kind}`} subtitle={`${items.length} found`} />
        <Primer>
          Pages from the finished crawl matching this issue. Technical problems compound: one broken redirect
          chain can hide a whole section of the site from Google.
        </Primer>
        {items.length === 0 ? (
          <Empty>The crawl found none.</Empty>
        ) : (
          <ItemList
            max={12}
            rows={items.map((i: any) => ({
              left: i.url || i.title || '(no URL)',
              href: i.url,
              right: i.status_code != null ? String(i.status_code) : undefined,
              sub: [i.reason?.replace(/_/g, ' '), i.to_url ? `to ${i.to_url}` : null, i.title].filter(Boolean).join(' · ') || undefined,
            }))}
          />
        )}
      </Card>
    );
  }

  // ── Backlinks over time ───────────────────────────────
  if (t === 'seo_backlinks_timeseries_card') {
    const items: any[] = data.items || [];
    const first: any = items[0] || {};
    const last: any = items[items.length - 1] || {};
    const a = Number(first.referring_domains);
    const b = Number(last.referring_domains);
    const rdGrowth = Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
    return (
      <Card>
        <Header icon="🔗" title={`Backlink history — ${data.target}`} subtitle={`${items.length} monthly points`} />
        <Primer>
          How the link profile has grown or decayed month by month. Velocity matters more than the total: a site
          adding domains steadily is trusted differently from one that spiked once and stalled.
        </Primer>
        {items.length === 0 ? (
          <Empty>No history returned for this domain — usually means too few links to plot.</Empty>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Referring Domains" value={fmtNum(last.referring_domains)} />
              <Stat label="Backlinks" value={fmtNum(last.backlinks)} />
              <Stat
                label="Domains Gained"
                value={rdGrowth == null ? '—' : <span className={rdGrowth >= 0 ? GOOD : BAD}>{rdGrowth >= 0 ? '+' : ''}{fmtNum(rdGrowth)}</span>}
              />
            </div>
            <ItemList
              max={6}
              rows={items.slice(-6).reverse().map((i: any) => ({
                left: i.date || `${i.year}-${String(i.month).padStart(2, '0')}`,
                right: `${fmtNum(i.referring_domains)} domains`,
                sub: `${fmtNum(i.backlinks)} backlinks${i.rank != null ? ` · rank ${i.rank}` : ''}`,
              }))}
            />
          </>
        )}
      </Card>
    );
  }

  // ── Backlink competitors ──────────────────────────────
  if (t === 'seo_backlinks_competitors_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="⚔️" title={`Link competitors — ${data.target}`} subtitle={`${items.length} domains`} />
        <Primer>
          Domains sharing the most referring sites with you. These are the real link-building rivals — and every
          domain linking to them but not to you is a warm prospect.
        </Primer>
        {items.length === 0 ? (
          <Empty>No overlapping link profiles found.</Empty>
        ) : (
          <ItemList
            max={10}
            rows={items.map((i: any) => ({
              left: i.target || i.domain,
              right: i.intersections != null ? `${fmtNum(i.intersections)} shared` : undefined,
              sub: i.rank != null ? `rank ${i.rank}` : undefined,
            }))}
          />
        )}
      </Card>
    );
  }

  // ── Historical rank overview ──────────────────────────
  if (t === 'seo_historical_rank_card') {
    const items: any[] = byMonth(data.items || []);
    const point = (i: any) => i?.metrics?.organic || i?.organic || i || {};
    const trend = resultTrend(data);
    const last = point(items[items.length - 1]);
    return (
      <Card>
        <Header icon="🕰" title={`Visibility history — ${data.domain}`} subtitle={`${items.length} monthly points`} />
        <Primer>
          Ranking keywords and estimated traffic month by month — the rank-tracker view Search Console cannot
          give you, because it only reports queries you already earn impressions for.
        </Primer>
        {items.length === 0 ? (
          <Empty>No historical data for this domain in the selected market.</Empty>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Keywords" value={fmtNum(last.count)} />
              <Stat label="Est. Traffic" value={fmtNum(last.etv)} />
              <Stat label="Traffic Value" value={last.estimated_paid_traffic_cost != null ? `$${fmtNum(last.estimated_paid_traffic_cost)}` : '—'} />
            </div>
            {trend && <Suspense fallback={<div className="h-40" />}><TrendChart label={trend.label} points={trend.points} height={160} /></Suspense>}
            <ItemList
              max={6}
              rows={items.slice(-6).reverse().map((i: any) => {
                const m = point(i);
                return {
                  left: i.date || `${i.year}-${String(i.month).padStart(2, '0')}`,
                  right: `${fmtNum(m.count)} keywords`,
                  sub: `${fmtNum(m.etv)} est. visits`,
                };
              })}
            />
          </>
        )}
      </Card>
    );
  }

  // ── Keyword universe for a site ───────────────────────
  if (t === 'seo_keywords_for_site_card') {
    const items: any[] = data.items || [];
    const row = (i: any) => i?.keyword_data ?? i ?? {};
    const vol = (i: any) => row(i).keyword_info?.search_volume;
    const totalVol = items.reduce((s: number, i: any) => s + (Number(vol(i)) || 0), 0);
    return (
      <Card>
        <Header icon="🌐" title={`Keyword universe — ${data.domain}`} subtitle={`${items.length} keywords · ${fmtNum(totalVol)} monthly searches`} />
        <Primer>
          Keywords that fit what this site is about. They are topic ideas, not positions: ask for its ranked
          keywords to see where it appears.
        </Primer>
        {items.length === 0 ? (
          <Empty>The index has no keywords for this domain in this market.</Empty>
        ) : (
          <ItemList
            max={12}
            rows={items.map((i: any) => ({
              left: row(i).keyword || '',
              right: vol(i) != null ? `${fmtNum(vol(i))}/mo` : undefined,
              sub: kwSubline(row(i)),
            }))}
          />
        )}
      </Card>
    );
  }

  // ── Keyword ideas / related keywords / search volume ──
  if (t === 'seo_keyword_ideas_card' || t === 'seo_related_keywords_card' || t === 'seo_search_volume_card') {
    const items: any[] = data.items || [];
    const kw = (i: any) => i?.keyword_data?.keyword ?? i?.keyword ?? '';
    const info = (i: any) => i?.keyword_data?.keyword_info ?? i?.keyword_info ?? i ?? {};
    const kd = (i: any) =>
      i?.keyword_data?.keyword_properties?.keyword_difficulty ?? i?.keyword_properties?.keyword_difficulty ?? i?.keyword_difficulty;
    const intent = (i: any) =>
      i?.keyword_data?.search_intent_info?.main_intent ?? i?.search_intent_info?.main_intent;
    const totalVol = items.reduce((s: number, i: any) => s + (Number(info(i).search_volume) || 0), 0);

    const heading =
      t === 'seo_keyword_ideas_card'
        ? { icon: '💡', title: `Keyword ideas — ${(data.seeds || []).join(', ')}` }
        : t === 'seo_related_keywords_card'
          ? { icon: '🔀', title: `Related to "${data.keyword}"` }
          : { icon: '📊', title: 'Search volume & CPC' };

    const primer =
      t === 'seo_keyword_ideas_card'
        ? 'Keywords Google associates with your seeds, ranked by demand. Volume is the size of the prize; difficulty is whether it is winnable.'
        : t === 'seo_related_keywords_card'
          ? 'Semantically related queries — the vocabulary real searchers use for this topic. Covering them on one strong page usually beats one page each.'
          : 'Monthly demand and paid cost per keyword. A high CPC is a good sign: someone is paying for these clicks, which means they convert.';

    return (
      <Card>
        <Header icon={heading.icon} title={heading.title} subtitle={`${items.length} keywords · ${fmtNum(totalVol)} monthly searches`} />
        <Primer>{primer}</Primer>
        {items.length === 0 ? (
          <Empty>No keywords came back for this query in the selected market.</Empty>
        ) : (
          <ItemList
            max={14}
            rows={items.map((i: any) => {
              const inf = info(i);
              const bits = [
                inf.search_volume != null ? `${fmtNum(inf.search_volume)}/mo` : null,
                inf.cpc != null ? `$${Number(inf.cpc).toFixed(2)} CPC` : null,
                kd(i) != null ? `KD ${kd(i)}` : null,
                intent(i) || null,
              ].filter(Boolean);
              return {
                left: kw(i),
                right: inf.search_volume != null ? fmtNum(inf.search_volume) : undefined,
                sub: bits.join(' · ') || undefined,
              };
            })}
          />
        )}
      </Card>
    );
  }

  // ── Domain keyword intersection ───────────────────────
  if (t === 'seo_domain_intersection_card') {
    const items: any[] = data.items || [];
    const rank = (el: any) => el?.rank_absolute ?? el?.rank_group;
    return (
      <Card>
        <Header icon="🔎" title={`${data.target1} vs ${data.target2}`} subtitle={`${items.length} shared keywords`} />
        <Primer>
          Keywords BOTH domains rank for, with each position side by side. Where they beat you on a keyword you
          already rank for, the page exists — it just needs to be better.
        </Primer>
        {items.length === 0 ? (
          <Empty>These two domains do not compete on any keyword in this market.</Empty>
        ) : (
          <ItemList
            max={12}
            rows={items.map((i: any) => {
              const a = rank(i.first_domain_serp_element);
              const b = rank(i.second_domain_serp_element);
              const lead = a != null && b != null ? (a < b ? data.target1 : a > b ? data.target2 : 'tied') : null;
              return {
                left: i?.keyword_data?.keyword ?? i?.keyword ?? '',
                right: `${a != null ? `#${a}` : '—'} vs ${b != null ? `#${b}` : '—'}`,
                sub:
                  [
                    i?.keyword_data?.keyword_info?.search_volume != null
                      ? `${fmtNum(i.keyword_data.keyword_info.search_volume)}/mo`
                      : null,
                    lead && lead !== 'tied' ? `${lead} ahead` : lead,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined,
              };
            })}
          />
        )}
      </Card>
    );
  }

  // ── Google AI Overview ────────────────────────────────
  if (t === 'seo_ai_overview_card') {
    const refs: any[] = data.sources || [];
    const text: string = data.text || '';
    const present = !!text || refs.length > 0;
    return (
      <Card>
        <Header
          icon="✨"
          title={`Google AI answer — "${data.keyword}"`}
          subtitle={present ? `${refs.length} cited sources` : 'no answer for this query'}
        />
        <Primer>
          When Google answers a query itself, ranking #1 stops guaranteeing the click. What matters instead is
          being one of the sources it cites.
        </Primer>
        {!present ? (
          <Empty>
            Google AI Mode gave no answer for this keyword, so an ordinary high position still earns the click.
          </Empty>
        ) : (
          <>
            {text && (
              <p className="text-xs leading-relaxed text-muted-foreground border-l-2 border-primary/40 pl-2">
                {text.slice(0, 600)}
                {text.length > 600 ? '…' : ''}
              </p>
            )}
            {refs.length > 0 && (
              <ItemList
                max={8}
                rows={refs.map((r: any) => ({
                  left: r.title || r.url,
                  href: r.url,
                  sub: r.domain || undefined,
                }))}
              />
            )}
          </>
        )}
      </Card>
    );
  }

  // ── Google Maps pack ──────────────────────────────────
  if (t === 'seo_google_maps_card') {
    const items: any[] = data.items || [];
    return (
      <Card>
        <Header icon="📍" title={`Map results — "${data.keyword}"`} subtitle={`${items.length} listings`} />
        <Primer>
          The businesses Google shows on the map for this search. A national page cannot win these slots — they
          are decided by proximity, reviews and Business Profile completeness.
        </Primer>
        {items.length === 0 ? (
          <Empty>No map pack for this query — Google does not read it as a local search.</Empty>
        ) : (
          <ItemList
            max={10}
            rows={items.map((i: any) => ({
              left: i.title || i.name || '(unnamed)',
              href: i.url || (i.domain ? `https://${i.domain}` : undefined),
              right: i.rating?.value != null ? `★ ${i.rating.value}` : undefined,
              sub:
                [
                  i.address || i.address_info?.address,
                  i.rating?.votes_count != null ? `${fmtNum(i.rating.votes_count)} reviews` : null,
                  i.rank_absolute != null ? `#${i.rank_absolute}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined,
            }))}
          />
        )}
      </Card>
    );
  }

  // ── Google Business Profile ───────────────────────────
  if (t === 'seo_gbp_info_card') {
    const i: any = data.item || {};
    const found = !!(i.title || i.address || i.phone);
    return (
      <Card>
        <Header icon="🏢" title={`Business Profile — "${data.keyword}"`} subtitle={i.category || undefined} />
        <Primer>
          The public Business Profile Google holds. Gaps here — no hours, no category, few reviews — cost local
          visibility directly, and every one of them is editable.
        </Primer>
        {!found ? (
          <Empty>No Business Profile found for this query.</Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Name" value={i.title} />
              <Stat
                label="Rating"
                value={i.rating?.value != null ? `★ ${i.rating.value} (${fmtNum(i.rating.votes_count)})` : 'No reviews yet'}
              />
              <Stat label="Phone" value={i.phone || 'Not listed'} />
              <Stat label="Category" value={i.category || 'Not set'} />
            </div>
            {(i.address || i.address_info?.address) && (
              <p className="text-[11px] text-muted-foreground">{i.address || i.address_info?.address}</p>
            )}
            {i.url && (
              <a href={safeHref(i.url)} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
                {i.url}
              </a>
            )}
          </>
        )}
      </Card>
    );
  }

  // ── Escape-hatch raw ──────────────────────────────────
  if (t === 'seo_dataforseo_raw_card') {
    return (
      <Card>
        <Header icon="⚙️" title={`DataForSEO call: ${data.kind}`} subtitle={`${(data.items || []).length} items · $${(data.cost_usd || 0).toFixed(4)} · ${data.latency_ms}ms`} />
        <Primer>Raw results for a call this card doesn't have a purpose-built view for yet. Expand to inspect the first few records directly.</Primer>
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer hover:text-foreground">Show first 3 items</summary>
          <pre className="text-[10px] mt-1 max-h-40 overflow-auto whitespace-pre-wrap bg-muted/40 border border-border rounded p-2">
            {JSON.stringify((data.items || []).slice(0, 3), null, 2)}
          </pre>
        </details>
      </Card>
    );
  }

  // ── Fallback ──────────────────────────────────────────
  return (
    <Card className="text-xs text-muted-foreground">
      <div className="font-medium text-foreground">{data.type}</div>
      <Primer>This result type doesn't have a formatted view yet — here's the raw data it returned.</Primer>
      <pre className="text-[10px] mt-1 max-h-32 overflow-auto bg-muted/40 border border-border rounded p-2">{JSON.stringify(data, null, 2)}</pre>
    </Card>
  );
}
