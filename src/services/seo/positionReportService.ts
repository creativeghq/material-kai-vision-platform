import { supabase } from '@/integrations/supabase/client';

export type PositionBand = '1-3' | '4-10' | '11-20' | '21+';
export const POSITION_BANDS: PositionBand[] = ['1-3', '4-10', '11-20', '21+'];

export interface PositionWeek {
  week_end: string;
  week_start: string;
  impressions: number;
  clicks: number;
  avg_position: number | null;
  pages_shown: number;
  bands: Record<PositionBand, number>;
}

export interface CohortSide { pages: number; pos: number | null; impr: number | null }

export interface PositionMover {
  page: string;
  family: string;
  pos_first: number;
  pos_last: number;
  impr_first: number;
  impr_last: number;
}

export interface TopTenEvent {
  page: string;
  family: string;
  week_end: string;
  pos_from: number | null;
  pos_to: number | null;
  impr_from?: number;
  impr_to?: number;
}

export interface PositionReport {
  status: 'ok' | 'not_connected' | 'not_collected';
  period?: { end: string; weeks: number };
  family?: string | null;
  min_impressions?: number;
  band_rule?: string;
  families?: { name: string; pages: number }[];
  weeks?: PositionWeek[];
  cohorts: null | {
    first_week_end: string;
    last_week_end: string;
    both: { pages: number; pos_first: number | null; pos_last: number | null; impr_first: number | null; impr_last: number | null; up: number; down: number; flat: number };
    dropped: CohortSide;
    new: CohortSide;
  };
  fallers?: PositionMover[];
  risers?: PositionMover[];
  entrants?: { page: string; family: string; pos_last: number; impr_last: number }[];
  left_top10?: TopTenEvent[];
  entered_top10?: TopTenEvent[];
}

export interface PageIndexingRow {
  url: string;
  family: string;
  state: string;
  coverage_state: string | null;
  last_crawl_time: string | null;
  inspected_at: string | null;
  impressions: number | null;
  position: number | null;
}

export interface PageIndexing {
  family: string | null;
  inspected: number;
  shown_not_inspected: number;
  summary: Record<string, number>;
  pages: PageIndexingRow[];
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export const positionReportService = {
  report: (websiteId: string, weeks: number, family: string | null) =>
    rpc<PositionReport>('get_website_position_report', { p_website_id: websiteId, p_weeks: weeks, p_family: family }),
  indexing: (websiteId: string, family: string | null, state: string | null) =>
    rpc<PageIndexing>('get_website_page_indexing', { p_website_id: websiteId, p_family: family, p_state: state, p_limit: 200 }),
};
