/** How each DataForSEO answer is read: pure row shapers, shared by the SEO tools. */

import { clipText } from '../tool-result-shape.ts';

export const clip = (v: unknown, n = 120): string | null => clipText(v, n) ?? null;

/** Trim a jsonb payload so a 129-row series does not become the whole context window. */
export function compactJson(value: any, depth = 0, maxRows = 20, maxChars = 300): any {
  if (depth > 5) return '[…]';
  if (Array.isArray(value)) {
    const out = value.slice(0, maxRows).map((v) => compactJson(v, depth + 1, maxRows, maxChars));
    if (value.length > maxRows) out.push({ _truncated: `${value.length - maxRows} more rows` });
    return out;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = compactJson(v, depth + 1, maxRows, maxChars);
    return out;
  }
  if (typeof value === 'string' && value.length > maxChars) return value.slice(0, maxChars) + '…';
  return value;
}

/** A Labs keyword item, flat or nested under keyword_data, as one small row. */
export function kwRow(i: any) {
  const kd = i?.keyword_data ?? i ?? {};
  return {
    keyword: kd.keyword ?? i?.keyword ?? null,
    volume: kd.keyword_info?.search_volume ?? i?.search_volume ?? null,
    difficulty: kd.keyword_properties?.keyword_difficulty ?? i?.keyword_difficulty ?? null,
    intent: kd.search_intent_info?.main_intent ?? i?.search_intent_info?.main_intent ?? null,
    cpc: kd.keyword_info?.cpc ?? i?.cpc ?? null,
  };
}

/** A keyword somebody ranks for: the word, its volume and the position held. */
export function rankedRow(i: any) {
  return {
    keyword: i?.keyword_data?.keyword ?? i?.keyword ?? null,
    volume: i?.keyword_data?.keyword_info?.search_volume ?? null,
    rank: i?.ranked_serp_element?.serp_item?.rank_absolute ?? null,
  };
}

export const organicOf = (i: any) => ({
  keywords: i?.metrics?.organic?.count ?? null,
  etv: i?.metrics?.organic?.etv ?? null,
});

/** Organic keyword counts by position. The provider's bands do not overlap, so the top ten is a sum. */
export function domainFigures(row: any) {
  const o = row?.metrics?.organic ?? {};
  const bands = [o.pos_1, o.pos_2_3, o.pos_4_10];
  return {
    ranking_keywords: o.count ?? null,
    top_10_keywords: bands.some((b) => b != null) ? bands.reduce((sum, b) => sum + (b ?? 0), 0) : null,
    estimated_visits: o.etv ?? null,
    traffic_value_usd: o.estimated_paid_traffic_cost ?? null,
  };
}

export const monthOf = (i: any): string | null =>
  i?.date ?? (i?.year != null && i?.month != null ? `${i.year}-${String(i.month).padStart(2, '0')}` : null);

/** CHECK_META in the SEO cards: these three are issues when FALSE, every other check when TRUE. */
const ISSUE_WHEN_FALSE = new Set(['is_https', 'canonical', 'seo_friendly_url']);

export function failedCheckNames(checks: any): string[] {
  if (!checks || typeof checks !== 'object') return [];
  return Object.entries(checks)
    .filter(([k, v]) => (ISSUE_WHEN_FALSE.has(k) ? v === false : v === true))
    .map(([k]) => k)
    .slice(0, 20);
}

/** One crawl finding as the page to open and what is wrong; each list names its page differently. */
export function onpageIssueRow(i: any) {
  const chain: any[] = Array.isArray(i?.chain) ? i.chain : [];
  return {
    url: i?.url ?? i?.link_from ?? chain[0]?.link_from ?? null,
    to_url: i?.link_to ?? chain[chain.length - 1]?.link_to ?? null,
    status_code: i?.status_code ?? i?.page_to_status_code ?? null,
    title: clip(i?.meta?.title),
    reason: clip(i?.reason),
    failed_checks: failedCheckNames(i?.checks),
    onpage_score: i?.onpage_score ?? null,
  };
}

const squash = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** A listing looks like the brand's own when its domain carries the brand name or is the connected site. */
export function isOwnListing(domain: unknown, brand: string, ownDomain?: string | null): boolean {
  const host = String(domain ?? '').toLowerCase().replace(/^www\./, '');
  if (!host) return false;
  const own = String(ownDomain ?? '').toLowerCase().replace(/^www\./, '');
  if (own && (host === own || host.endsWith(`.${own}`))) return true;
  const name = squash(brand);
  return name.length >= 3 && squash(host.split('.').slice(0, -1).join('')).includes(name);
}

/** Google's generated answer: its text and the pages it cites. */
export function readAiAnswer(items: any[]): { text: string; sources: Array<{ title: string | null; domain: string | null; url: string | null }> } {
  const block = items.find((i) => i?.type === 'ai_overview') ?? {};
  const parts: any[] = Array.isArray(block.items) ? block.items : [];
  const refs: any[] = Array.isArray(block.references) && block.references.length ? block.references : parts.flatMap((p) => p?.references ?? []);
  return {
    text: block.markdown || parts.map((p) => p?.text).filter(Boolean).join(' '),
    sources: refs.map((r) => ({ title: r?.title ?? r?.source ?? null, domain: r?.domain ?? null, url: r?.url ?? null })),
  };
}

/** One Google Trends graph as a dated series per term. */
export function trendsByTerm(items: any[], asked: string[]) {
  const graph = items.find((i) => i?.type === 'google_trends_graph') ?? items[0] ?? {};
  const points: any[] = Array.isArray(graph.data) ? graph.data : [];
  const terms: string[] = Array.isArray(graph.keywords) ? graph.keywords : asked;
  return terms.map((keyword, idx) => {
    const series: Array<{ date: string | null; v: number }> = points
      .map((p) => ({ date: p.date_from ?? p.date ?? null, v: Array.isArray(p.values) ? p.values[idx] : null }))
      .filter((p) => typeof p.v === 'number');
    return { keyword, average: Array.isArray(graph.averages) ? graph.averages[idx] ?? null : null, series };
  });
}
