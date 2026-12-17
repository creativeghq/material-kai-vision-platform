/** The vocabulary for "a metric we may or may not have". */

/** Mirrors the status literals produced by `public.seo_metric`. */
export type SeoMetricStatus =
  | 'ok'
  | 'no_data'
  | 'collector_failed'
  | 'not_collected'
  | 'not_connected'
  | 'not_supported';

export interface SeoMetric {
  value: number | null;
  previous: number | null;
  delta: number | null;
  delta_pct: number | null;
  status: SeoMetricStatus | string;
  note: string | null;
  series: { date: string; v: number }[];
}

export interface SeoStatusPresentation {
  /** What goes where the number would have been. Never "0", never blank. */
  placeholder: string;
  /** One line explaining what the reader should take from the absence. */
  explain: string;
  tone: 'neutral' | 'warning' | 'info';
  /** True when a person can act to fix it (connect, run, retry). */
  actionable: boolean;
}

const PRESENTATION: Record<SeoMetricStatus, SeoStatusPresentation> = {
  ok: { placeholder: '', explain: '', tone: 'neutral', actionable: false },
  no_data: {
    placeholder: 'None',
    explain: 'The source answered and genuinely has nothing here for this site yet.',
    tone: 'neutral',
    actionable: false,
  },
  collector_failed: {
    placeholder: 'Unknown',
    explain: 'The source failed, so this figure is unknown — it is not zero.',
    tone: 'warning',
    actionable: true,
  },
  not_collected: {
    placeholder: 'Not measured',
    explain: 'This has never been collected for this site. Run it to fill it in.',
    tone: 'info',
    actionable: true,
  },
  not_connected: {
    placeholder: 'Not connected',
    explain: 'Needs a connection before any data can arrive.',
    tone: 'info',
    actionable: true,
  },
  // Cannot answer until something is set up on it. "No data" sends the reader hunting traffic.
  not_supported: {
    placeholder: 'Not available',
    explain: 'This source does not report this yet — it needs to be set up before anything can arrive.',
    tone: 'info',
    actionable: true,
  },
};

/**
 * Fail closed. An unrecognised status — a newer RPC, a typo, a rollback that left
 * an old function behind — must NEVER fall through to rendering the raw number as
 * though it were trustworthy. Unknown provenance is treated as unknown value.
 */
export function statusPresentation(status: string): SeoStatusPresentation {
  return (
    PRESENTATION[status as SeoMetricStatus] ?? {
      placeholder: 'Unknown',
      explain: `This figure arrived with an availability status this build does not recognise ("${status}"), so it is not being shown as fact.`,
      tone: 'warning',
      actionable: false,
    }
  );
}

export const isPresent = (m: SeoMetric | null | undefined): boolean =>
  !!m && m.status === 'ok' && m.value != null;

/** The COLLECTOR's verdict words, translated into the same presentation vocabulary. */
export function sourceStatusPresentation(status: string | null | undefined): SeoStatusPresentation | null {
  if (!status || status === 'ok') return null;
  return statusPresentation(status === 'failed' ? 'collector_failed' : status);
}

// ─────────────────────────────────────────────────────────────────────────────
// Metric descriptors
// ─────────────────────────────────────────────────────────────────────────────

export type SeoMetricFormat = 'count' | 'currency' | 'score' | 'percent' | 'position' | 'decimal';

export interface SeoMetricDescriptor {
  key: string;
  label: string;
  format: SeoMetricFormat;
  /**
   * Whether a RISING value is good. Getting this wrong is how a dashboard
   * congratulates you on your spam score. Position is the classic trap: average
   * position moving 8.3 → 27.6 is a large REGRESSION, and colouring by direction
   * alone paints it green.
   */
  upIsGood: boolean;
  /** How the number is derived — shown as the tile's info tooltip. */
  help: string;
}

export const DOMAIN_METRICS: SeoMetricDescriptor[] = [
  {
    key: 'domain_rank',
    label: 'Domain Rank',
    format: 'score',
    upIsGood: true,
    help: 'DataForSEO\'s rank for the strength of this domain\'s backlink profile, on its 0–1000 scale. A comparative index, not a Google figure.',
  },
  {
    key: 'organic_keywords',
    label: 'Organic Keywords',
    format: 'count',
    upIsGood: true,
    help: 'Keywords the domain ranks for in Google\'s top 100 in the site\'s country and language, from DataForSEO Labs at the latest capture.',
  },
  {
    key: 'organic_traffic',
    label: 'Est. Monthly Traffic',
    format: 'count',
    upIsGood: true,
    help: 'Estimated monthly organic visits from DataForSEO Labs, modelled from ranking positions and each keyword\'s search volume. An estimate, not analytics.',
  },
  {
    key: 'organic_traffic_value',
    label: 'Traffic Value',
    format: 'currency',
    upIsGood: true,
    help: 'What the estimated organic traffic would cost to buy as Google Ads at the same keywords\' CPC, from DataForSEO Labs.',
  },
  {
    key: 'referring_domains',
    label: 'Referring Domains',
    format: 'count',
    upIsGood: true,
    help: 'Distinct domains linking to this site, from DataForSEO\'s backlink index. Usually a better signal than raw backlink count.',
  },
  {
    key: 'backlinks',
    label: 'Backlinks',
    format: 'count',
    upIsGood: true,
    help: 'Total inbound links to this site in DataForSEO\'s backlink index, counting every link from the same domain.',
  },
  {
    key: 'broken_backlinks',
    label: 'Broken Backlinks',
    format: 'count',
    upIsGood: false,
    help: 'Inbound links in DataForSEO\'s backlink index that point at pages on this site which no longer resolve. Redirecting them recovers the link.',
  },
  {
    key: 'spam_score',
    label: 'Spam Score',
    format: 'score',
    upIsGood: false,
    help: 'DataForSEO\'s spam score for the backlink profile (0–100). Higher means more of the inbound links look low quality.',
  },
];

export const GSC_METRICS: SeoMetricDescriptor[] = [
  { key: 'clicks', label: 'Clicks', format: 'count', upIsGood: true, help: 'Clicks from Google search results to the site in the selected window, from Google Search Console.' },
  { key: 'impressions', label: 'Impressions', format: 'count', upIsGood: true, help: 'Times a link to the site appeared in Google search results in the selected window, from Google Search Console.' },
  { key: 'ctr', label: 'CTR', format: 'percent', upIsGood: true, help: 'Clicks divided by impressions over the selected window, from Google Search Console. Low CTR at a good position usually means the title is not earning the click.' },
  { key: 'avg_position', label: 'Avg. Position', format: 'position', upIsGood: false, help: 'Impression-weighted mean Google ranking position over the selected window, from Google Search Console. Lower is better.' },
];

export const ANALYTICS_METRICS: SeoMetricDescriptor[] = [
  { key: 'sessions', label: 'Sessions', format: 'count', upIsGood: true, help: 'Visits to the site in the selected window, from Google Analytics 4. One person returning tomorrow is two sessions.' },
  { key: 'active_users', label: 'Active Users', format: 'count', upIsGood: true, help: 'Distinct people who visited in the selected window, from Google Analytics 4. The gap to sessions is how often people come back.' },
  { key: 'new_users', label: 'New users', format: 'count', upIsGood: true, help: 'People visiting for the first time in the selected window, from Google Analytics 4.' },
  { key: 'engagement_rate', label: 'Engaged Sessions', format: 'percent', upIsGood: true, help: 'Share of sessions Google Analytics 4 counts as engaged: over 10 seconds, two or more page views, or a key event.' },
  { key: 'conversions', label: 'Conversions', format: 'count', upIsGood: true, help: 'Key events (conversions) recorded by the Google Analytics 4 property in the selected window. Zero usually means none are configured.' },
  { key: 'revenue', label: 'Revenue', format: 'currency', upIsGood: true, help: 'Revenue recorded by Google Analytics 4 in the selected window. Only present when ecommerce or a value-carrying event is set up.' },
];

export const HEALTH_METRICS: SeoMetricDescriptor[] = [
  { key: 'performance', label: 'Performance', format: 'score', upIsGood: true, help: 'Lighthouse performance score (0–100) for the page checked by the latest site audit, run through DataForSEO.' },
  { key: 'accessibility', label: 'Accessibility', format: 'score', upIsGood: true, help: 'Lighthouse accessibility score (0–100) from the latest site audit.' },
  { key: 'best_practices', label: 'Best Practices', format: 'score', upIsGood: true, help: 'Lighthouse best-practices score (0–100) from the latest site audit.' },
  { key: 'seo', label: 'Technical SEO', format: 'score', upIsGood: true, help: 'Lighthouse SEO score (0–100) from the latest site audit. Covers crawlability basics, not rankings.' },
];

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

export function formatMetricValue(v: number, format: SeoMetricFormat): string {
  switch (format) {
    case 'currency':
      return v >= 1000
        ? `$${compact(v)}`
        : `$${v.toFixed(v < 10 ? 2 : 0)}`;
    case 'percent':
      return `${round(v, 2)}%`;
    case 'score':
      return String(round(v, 1));
    case 'position':
      return `#${round(v, 1)}`;
    case 'decimal':
      return String(round(v, 2));
    case 'count':
    default:
      return compact(v);
  }
}

function round(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

/** 1.8k / 39.4k / 3.9M — the reference density, and it keeps tiles on one line. */
/** A nullable count off the wire. `Number(null)` is 0, so an absent figure must never reach Number(). */
export function formatCount(n: unknown): string {
  if (n == null || (typeof n === 'string' && n.trim() === '')) return '—';
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  if (Number.isInteger(v)) return String(v);
  return v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v));
}

export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000_000) return `${round(v / 1_000_000_000, 1)}B`;
  if (a >= 1_000_000) return `${round(v / 1_000_000, 1)}M`;
  if (a >= 10_000) return `${round(v / 1000, 1)}k`;
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (a < 10 && !Number.isInteger(v)) return String(round(v, 1));
  return String(Math.round(v));
}

/** Signed, already formatted — HubStatTile does not format. */
export function formatDelta(m: SeoMetric, format: SeoMetricFormat): string {
  if (m.delta_pct != null && Number.isFinite(m.delta_pct)) {
    return `${m.delta_pct > 0 ? '+' : ''}${round(m.delta_pct, 1)}%`;
  }
  if (m.delta != null) {
    const sign = m.delta > 0 ? '+' : m.delta < 0 ? '−' : '';
    return `${sign}${formatMetricValue(Math.abs(m.delta), format)}`;
  }
  return '';
}

export function deltaDirection(m: SeoMetric): 'up' | 'down' | 'flat' {
  const d = m.delta_pct ?? m.delta;
  if (d == null || d === 0) return 'flat';
  return d > 0 ? 'up' : 'down';
}

/**
 * The descriptor for a key from any report, for a caller that renders whatever `metrics` it is
 * handed. Position is the trap in the fallback: lower is better, so `upIsGood` is false there.
 */
const ALL_METRICS = [...DOMAIN_METRICS, ...GSC_METRICS, ...HEALTH_METRICS, ...ANALYTICS_METRICS];

export function metricDescriptor(key: string): SeoMetricDescriptor {
  const known = ALL_METRICS.find((d) => d.key === key);
  if (known) return known;
  const format: SeoMetricFormat =
    /position|rank$/.test(key) ? 'position'
      : /_rate$|^ctr$|_pct$|percent/.test(key) ? 'percent'
        : /revenue|value|cost|cpc/.test(key) ? 'currency'
          : /score$/.test(key) ? 'score'
            : 'count';
  return {
    key,
    label: key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    format,
    upIsGood: format !== 'position' && !/spam|broken|error/.test(key),
    help: 'Reported by the platform under this name. No description is registered for it yet.',
  };
}
