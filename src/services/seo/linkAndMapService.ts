import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';
import type { SourceHostKind } from './citableSources';

export type ProspectStatus = 'new' | 'contacted' | 'dismissed';

export interface LinkProspect {
  id: string; domain: string; page_url: string; page_title: string | null; kind: SourceHostKind | null;
  sources: string[]; competitors: string[]; ai_answers: number; domain_rank: number | null;
  reason: string; ask: string; status: ProspectStatus; linked: boolean; our_url: string | null;
  contact_email: string | null; contact_found_at: string | null;
  draft_subject: string | null; draft_body: string | null; drafted_at: string | null; found_at: string;
}
export interface ProspectSourceRun { status: 'ok' | 'failed' | 'skipped'; found: number; note: string | null }
export interface ProspectRun {
  created_at: string; considered: number; kept: number; error: string | null;
  sources: Record<'competitor_links' | 'search' | 'ai_cited', ProspectSourceRun>;
}

export type LinkIssue = 'no_link' | 'unreached' | 'deep';
export interface LinkIssuePage { url: string; title: string | null; issue: LinkIssue; clicks: number | null; links_in: number; impressions: number }
export interface LinkCheck {
  checked_at: string; pages_total: number; pages_read: number; homes: string[];
  no_link: number; unreached: number; deep: number; pages: LinkIssuePage[];
}

export interface MapPlaceOption { title: string; cid: string; place_id: string | null; address: string | null; latitude: number; longitude: number }
export interface MapPlace extends MapPlaceOption { id: string }
export interface MapPoint { row: number; col: number; lat: number; lng: number; status: 'ok' | 'failed'; rank: number | null; first: string | null }
export interface MapGrid {
  id: string; map_place_id: string; keyword: string; size: number; spacing_m: number; points: MapPoint[];
  answered: number; found: number; top3: number; error: string | null; created_at: string;
}

async function seoApi<T>(action: string, body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('seo-api', { body: { action, ...body } });
  if (error) throw new Error(await edgeErrorMessage(error, fallback));
  if (data?.success === false) throw new Error(String(data.error ?? fallback));
  return data.data as T;
}

const rows = async <T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> => {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
};

export const linkAndMapService = {
  prospects: (websiteId: string) => rows<LinkProspect[]>(supabase.rpc('get_link_prospects' as never, { p_website_id: websiteId } as never)),
  lastProspectRun: (websiteId: string) => rows<ProspectRun | null>(supabase.from('seo_link_prospect_runs' as never)
    .select('created_at, considered, kept, error, sources').eq('website_id', websiteId).order('created_at', { ascending: false }).limit(1).maybeSingle()),
  estimateProspects: (websiteId: string) => seoApi<{ competitors: string[]; max_credits: number | null }>('link_prospects', { website_id: websiteId, estimate: true }, 'The price could not be read'),
  findProspects: (websiteId: string) => seoApi<{ kept: number; considered: number }>('link_prospects', { website_id: websiteId }, 'The prospects could not be found'),
  writeMessage: (websiteId: string, prospectId: string) => seoApi<Pick<LinkProspect, 'contact_email' | 'contact_found_at' | 'our_url' | 'draft_subject' | 'draft_body' | 'drafted_at'>>(
    'link_prospect_draft', { website_id: websiteId, prospect_id: prospectId }, 'The message could not be written'),
  updateProspect: async (id: string, patch: Partial<Pick<LinkProspect, 'status' | 'contact_email' | 'draft_subject' | 'draft_body'>>) => {
    const saved = await rows<unknown[]>(supabase.from('seo_link_prospects' as never).update(patch as never).eq('id', id).select('id'));
    if (!saved.length) throw new Error('You do not have the right to change this prospect.');
  },

  linkCheck: (websiteId: string) => rows<LinkCheck | null>(supabase.from('seo_internal_link_checks' as never)
    .select('checked_at, pages_total, pages_read, homes, no_link, unreached, deep, pages').eq('website_id', websiteId).maybeSingle()),
  /** `needs_read`: too many pages have not had their links read, so nothing was judged. */
  runLinkCheck: (websiteId: string) => seoApi<{ needs_read?: boolean; pages_total: number; pages_read: number }>('internal_links', { website_id: websiteId }, 'The links could not be checked'),

  labelSources: (websiteId: string) => seoApi<{ labelled: number; warning: string | null }>('source_kinds', { website_id: websiteId }, 'The sites could not be labelled'),
  estimateLabels: (websiteId: string) => seoApi<{ hosts: number; max_credits: number }>('source_kinds', { website_id: websiteId, estimate: true }, 'The price could not be read'),

  places: (websiteId: string) => rows<MapPlace[]>(supabase.from('seo_map_places' as never)
    .select('id, title, cid, place_id, address, latitude, longitude').eq('website_id', websiteId).order('created_at')),
  findPlaces: (websiteId: string, query: string) => seoApi<{ places: MapPlaceOption[] }>('map_places', { website_id: websiteId, query }, 'Google Maps could not be searched'),
  savePlace: (websiteId: string, save: MapPlaceOption) => seoApi<{ place_id: string }>('map_places', { website_id: websiteId, save }, 'The business could not be saved'),
  removePlace: async (id: string) => {
    const gone = await rows<unknown[]>(supabase.from('seo_map_places' as never).delete().eq('id', id).select('id'));
    if (!gone.length) throw new Error('You do not have the right to remove this business.');
  },
  grids: (websiteId: string) => rows<MapGrid[]>(supabase.from('seo_map_grids' as never)
    .select('id, map_place_id, keyword, size, spacing_m, points, answered, found, top3, error, created_at').eq('website_id', websiteId)
    .order('created_at', { ascending: false }).limit(30)),
  estimateGrid: (websiteId: string, size: number) => seoApi<{ calls: number; max_credits: number | null }>('map_grid', { website_id: websiteId, size, estimate: true }, 'The price could not be read'),
  runGrid: (websiteId: string, p: { place_id: string; keyword: string; size: number; spacing_m: number }) =>
    seoApi<{ grid_id: string }>('map_grid', { website_id: websiteId, ...p }, 'The map check failed'),
};
