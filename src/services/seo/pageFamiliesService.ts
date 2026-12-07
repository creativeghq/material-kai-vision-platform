import { supabase } from '@/integrations/supabase/client';

/** Source verdicts as `get_website_family_report` derives them; the UI only formats. */
export type FamilySourceStatus = 'ok' | 'no_data' | 'collector_failed' | 'not_collected' | 'not_connected' | 'not_supported';

export interface PageFamilyRule {
  id?: string;
  name: string;
  patterns: string[];
  /** Sitemap URLs or paths the page must be listed in. */
  sitemaps: string[];
  /** schema.org types the page declares; `A+B` requires both. */
  page_types: string[];
  members: string[];
  source: 'suggested' | 'owner' | 'imported';
}

export interface FamilySuggestion {
  name: string;
  patterns: string[];
  page_types?: string[];
  pages: number;
  reason: string;
}

export interface FamilyPreview {
  total_pages: number;
  families: { name: string; pages: number; sample: string[] }[];
  other: { pages: number; sample: string[] };
}

export interface FamilyRow {
  name: string;
  pages: number;
  pages_shown: number;
  pages_clicked: number;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
  clicks_prev: number;
  impressions_prev: number;
  top10_pages: number;
  top10_ctr: number | null;
  title_candidates: number;
  title_candidate_impressions: number;
  image_impressions: number;
  image_clicks: number;
  indexing: Record<string, number>;
  inspected: number;
  leads: number;
  leads_by_source: Record<string, number>;
  leads_by_event: Record<string, number>;
  /** Eight 7-day buckets ending on the report's last day, oldest first. */
  weekly: { week_end: string; clicks: number; impressions: number }[];
}

export interface FamilyTotals {
  pages: number;
  pages_shown: number;
  clicks: number;
  clicks_prev: number;
  impressions: number;
  impressions_prev: number;
  title_candidates: number;
  image_impressions: number;
  leads: number;
}

export interface TitleCandidate {
  family: string;
  page: string;
  title: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
  position: number;
}

export interface FamilyReport {
  period: { start: string; end: string; days: number; prev_start: string; prev_end: string };
  thresholds: { title_min_impressions: number; title_max_ctr: number };
  sources: {
    search: { status: FamilySourceStatus };
    images: { status: FamilySourceStatus };
    indexing: { status: FamilySourceStatus; inspected: number };
    leads: {
      status: FamilySourceStatus; note: string | null; period: { start: string; end: string } | null;
      events?: string[]; confirmed?: boolean;
    };
  };
  has_families: boolean;
  /** Absent on a report stored before totals existed. */
  totals?: FamilyTotals;
  families: FamilyRow[];
  title_candidates: TitleCandidate[];
}

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
};

const toDraft = (rules: PageFamilyRule[]) => rules.map((r) => ({
  name: r.name.trim(), patterns: r.patterns, sitemaps: r.sitemaps, page_types: r.page_types, members: r.members, source: r.source,
}));

export interface PageFacts {
  live_pages: number;
  typed_pages: number;
  page_types: { type: string; pages: number }[];
  sitemaps: { sitemap: string; pages: number }[];
}

export interface PageCheckState {
  listed: number;
  checked: number;
  live: number;
  redirected: number;
  gone: number;
  unreachable: number;
  /** Dead pages the sitemap still lists: a sitemap fault the owner fixes on the site. */
  listed_redirected: number;
  listed_gone: number;
  typed: number;
  listed_at: string | null;
  last_checked_at: string | null;
}

export interface PageCheckRun {
  checked: number;
  remaining: number | null;
  since: string;
}

export interface LeadEventCandidate {
  event_name: string;
  event_count: number;
  key_events: number;
  session_share: number | null;
  automatic: boolean;
  suggested: boolean;
  chosen: boolean;
  reason: string;
}

export interface LeadEventsState {
  confirmed: boolean;
  confirmed_at: string | null;
  counting: string[];
  events: LeadEventCandidate[];
  window: { start: string | null; end: string | null } | null;
}

export const pageFamiliesService = {
  report: (websiteId: string, days = 28) =>
    rpc<FamilyReport>('get_website_family_report', { p_website_id: websiteId, p_days: days }),
  list: (websiteId: string) => rpc<PageFamilyRule[]>('get_website_page_families', { p_website_id: websiteId }),
  suggest: (websiteId: string) => rpc<FamilySuggestion[]>('suggest_website_page_families', { p_website_id: websiteId }),
  preview: (websiteId: string, draft: PageFamilyRule[]) =>
    rpc<FamilyPreview>('preview_website_page_families', { p_website_id: websiteId, p_draft: toDraft(draft) }),
  save: (websiteId: string, rules: PageFamilyRule[]) =>
    rpc<number>('save_website_page_families', { p_website_id: websiteId, p_families: toDraft(rules) }),
  facts: (websiteId: string) => rpc<PageFacts>('get_website_page_facts', { p_website_id: websiteId }),
  leadEvents: (websiteId: string) => rpc<LeadEventsState>('get_website_lead_events', { p_website_id: websiteId }),
  pageCheck: (websiteId: string) => rpc<PageCheckState>('get_website_page_check', { p_website_id: websiteId }),
  /** One batch of the check; `since` is when the pass started, so a page checked in this pass is not read twice. */
  runPageCheck: async (websiteId: string, since: string): Promise<PageCheckRun> => {
    const { data, error } = await supabase.functions.invoke('crawl-user-website', {
      body: { website_id: websiteId, action: 'page_check', since },
    });
    if (error) throw error;
    if (!data?.success) throw new Error(data?.data?.error || data?.error || 'Page check failed');
    return { checked: Number(data.data?.checked ?? 0), remaining: data.data?.remaining ?? null, since: data.data?.since ?? since };
  },
  setLeadEvents: (websiteId: string, events: string[]) =>
    rpc<number>('set_website_lead_events', { p_website_id: websiteId, p_events: events }),
};

/** The `gsc_crawl_status` buckets, in the order a reader should meet them. */
export const INDEXING_STATES: { key: string; label: string }[] = [
  { key: 'indexed', label: 'Indexed' },
  { key: 'crawled_not_indexed', label: 'Crawled, Not Indexed' },
  { key: 'discovered_not_crawled', label: 'Discovered, Not Indexed' },
  { key: 'unknown_to_google', label: 'Unknown to Google' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'fetch_error', label: 'Fetch Error' },
];

export const SOURCE_STATUS_NOTE: Record<FamilySourceStatus, string> = {
  ok: '',
  no_data: 'Answered, nothing in this period',
  collector_failed: 'Could not be fetched — unknown, not zero',
  not_collected: 'Not collected yet — the next nightly sync fills it',
  not_connected: 'Connect Google Search Console and Analytics on this site',
  not_supported: 'Not available for this property',
};

/** An unrecognised status is unknown, never a figure to print as fact. */
export function sourceStatusNote(status: string | null | undefined): string {
  return SOURCE_STATUS_NOTE[(status ?? '') as FamilySourceStatus] ?? 'Unknown status — figures withheld';
}
