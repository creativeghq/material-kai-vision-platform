/** What a finished result says about itself in one line, and the trend worth drawing from it. */

export interface TrendPoint { date: string; v: number }
export interface ResultTrend { label: string; points: TrendPoint[] }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const DATE_KEYS = ['date', 'day', 'week', 'month', 'period'];
const DATE_RE = /^\d{4}-\d{2}(-\d{2})?/;
const TEXT_KEYS_ALLOWED = new Set(['currency', 'se_type', 'language_code']);
const NOT_A_MEASURE = /(^|_)(id|year|month|position|code)$/;

const count = (n: number) => Math.round(n).toLocaleString('en-US');
const title = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function rowDate(r: Row): string | null {
  if (num(r.year) != null && num(r.month) != null) return `${r.year}-${String(r.month).padStart(2, '0')}-01`;
  for (const k of DATE_KEYS) if (typeof r[k] === 'string' && DATE_RE.test(r[k] as string)) return (r[k] as string).slice(0, 10);
  return null;
}

/** A list is a trend only when each row IS a date with figures; a list of dated records is not one. */
function trendOfRows(rows: unknown[], label: string): ResultTrend | null {
  if (rows.length < 3 || !rows.every(isRow)) return null;
  const list = rows as Row[];
  const dates = list.map(rowDate);
  if (dates.some((d) => d == null) || new Set(dates).size !== dates.length) return null;
  const named = Object.entries(list[0]).some(([k, v]) => typeof v === 'string' && !DATE_KEYS.includes(k) && !TEXT_KEYS_ALLOWED.has(k));
  if (named) return null;
  const organic = (r: Row) => (isRow(r.metrics) && isRow(r.metrics.organic) ? r.metrics.organic : null);
  const key = organic(list[0])
    ? 'count'
    : Object.keys(list[0]).find((k) => num(list[0][k]) != null && !NOT_A_MEASURE.test(k));
  if (!key) return null;
  const points = list
    .map((r, i) => ({ date: dates[i] as string, v: num((organic(r) ?? r)[key]) }))
    .filter((p): p is TrendPoint => p.v != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  return points.length >= 3 ? { label: organic(list[0]) ? 'Ranking Keywords' : key === 'v' ? label : title(key), points } : null;
}

/** The first series in a result that really is one, or null. Never computes a figure of its own. */
export function resultTrend(data: unknown): ResultTrend | null {
  if (Array.isArray(data)) return trendOfRows(data, 'Trend');
  if (!isRow(data)) return null;
  if (Array.isArray(data.metrics)) {
    for (const m of data.metrics as unknown[]) {
      if (!isRow(m) || !isRow(m.metric) || !Array.isArray(m.metric.series)) continue;
      const t = trendOfRows(m.metric.series, title(String(m.label ?? m.key ?? 'Trend')));
      if (t) return t;
    }
  }
  for (const [k, v] of Object.entries(data)) {
    if (!Array.isArray(v)) continue;
    const t = trendOfRows(v, title(k));
    if (t) return t;
  }
  return null;
}

/** Newest month first is how the index sends them; every reader here wants oldest first. */
export function byMonth<T>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (rowDate(a as Row) ?? '').localeCompare(rowDate(b as Row) ?? ''));
}

const ESTIMATE = 'outside estimate';

/** Short facts for an SEO result's line in the chat. Empty when the payload has no headline. */
export function seoFacts(data: { type?: string; [k: string]: unknown }): string[] {
  const items = Array.isArray(data.items) ? (data.items as Row[]) : [];
  const organic = (r: Row | undefined) => (r && isRow(r.metrics) && isRow(r.metrics.organic) ? r.metrics.organic : {}) as Row;
  switch (data.type) {
    case 'seo_domain_snapshot_card':
    case 'seo_historical_rank_card': {
      const sorted = byMonth(items);
      const o = organic(data.type === 'seo_domain_snapshot_card' ? items[0] : sorted[sorted.length - 1]);
      const kw = num(o.count);
      const visits = num(o.etv);
      return [
        kw != null ? `${count(kw)} keywords` : '',
        visits != null ? `about ${count(visits)} visits a month` : '',
        kw != null || visits != null ? ESTIMATE : '',
      ].filter(Boolean);
    }
    case 'seo_relevant_pages_card':
      return items.length ? [`${count(items.length)} ${items.length === 1 ? 'page' : 'pages'}`, ESTIMATE] : ['no pages found'];
    case 'seo_site_report_card':
      return [String(data.kind ?? '').replace(/_/g, ' '), typeof data.website === 'string' ? data.website : ''].filter(Boolean);
    default:
      return items.length ? [`${count(items.length)} ${items.length === 1 ? 'row' : 'rows'}`] : [];
  }
}
