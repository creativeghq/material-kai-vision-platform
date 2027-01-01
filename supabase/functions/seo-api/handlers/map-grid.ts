import { jsonResponse } from '../../_shared/http.ts';
import { callDataForSEO } from '../../_shared/tools/dataforseo-dispatch.ts';
import { ceilingCreditsFor } from '../../_shared/tools/dataforseo-spend-gate.ts';
import { resolveSeoMarket } from '../../_shared/seo-market.ts';
import {
  GRID_SIZES, type GridPoint, gridPoints, MAP_DEPTH, MAX_SPACING_M, MIN_SPACING_M, placeOptions, readPoint, zoomFor,
} from './map-grid-rules.ts';
import { websiteCaller } from './website-caller.ts';

const MAX_PLACES = 20;
const CONCURRENCY = 7;

const refuse = (error: string, status = 400) => jsonResponse({ success: false, error }, status);

/** `query` lists businesses Google Maps knows; `save` keeps the chosen one for this website. */
export async function handleMapPlaces(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, userId, website } = caller;

  if (body.save && typeof body.save === 'object') {
    const [place] = placeOptions([body.save]);
    if (!place || !place.title || Math.abs(place.latitude) > 85 || Math.abs(place.longitude) > 180) return refuse('That business has no usable position.');
    const { count, error: countErr } = await db.from('seo_map_places').select('id', { count: 'exact', head: true }).eq('website_id', website.id);
    if (countErr) throw new Error(`Could not read the saved businesses: ${countErr.message}`);
    if ((count ?? 0) >= MAX_PLACES) return refuse(`A website keeps up to ${MAX_PLACES} businesses. Remove one first.`, 409);
    const { data, error } = await db.from('seo_map_places').upsert({
      website_id: website.id, workspace_id: website.workspace_id, created_by: userId,
      title: place.title, cid: place.cid, place_id: place.place_id, address: place.address, latitude: place.latitude, longitude: place.longitude,
    }, { onConflict: 'website_id,cid' }).select('id').single();
    if (error) throw new Error(`Could not save the business: ${error.message}`);
    return jsonResponse({ success: true, data: { place_id: data.id } });
  }

  const query = typeof body.query === 'string' ? body.query.trim().slice(0, 150) : '';
  if (query.length < 2) return refuse('Type the business name as it is on Google Maps.');
  const market = await resolveSeoMarket(db, { websiteId: website.id, workspaceId: website.workspace_id });
  if (!market.ok) return refuse(market.reason, 409);
  const r = await callDataForSEO('serp_google_maps', {
    keyword: query, country_code: market.market.country_code, language_code: market.market.language_code,
  }, { user_id: userId, workspace_id: website.workspace_id });
  if (!r.ok) return refuse(`Google Maps could not be searched: ${r.error}`, 502);
  return jsonResponse({ success: true, data: { places: placeOptions(r.data?.items ?? []) } });
}

export async function handleMapGrid(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, userId, website } = caller;

  const size = Number(body.size ?? 5);
  const spacing = Math.round(Number(body.spacing_m ?? 1000));
  if (!(GRID_SIZES as readonly number[]).includes(size)) return refuse(`size must be one of ${GRID_SIZES.join(', ')}.`);
  if (!(spacing >= MIN_SPACING_M && spacing <= MAX_SPACING_M)) return refuse(`The distance between points must be ${MIN_SPACING_M} to ${MAX_SPACING_M} metres.`);
  const maxCredits = await ceilingCreditsFor(db, Array.from({ length: size * size }, () => ({ kind: 'serp_google_maps' })));
  if (body.estimate === true) return jsonResponse({ success: true, data: { calls: size * size, max_credits: maxCredits } });

  const keyword = typeof body.keyword === 'string' ? body.keyword.trim().slice(0, 150) : '';
  if (keyword.length < 2) return refuse('keyword is required');
  let placeQuery = db.from('seo_map_places').select('id, title, cid, place_id, latitude, longitude').eq('website_id', website.id);
  if (typeof body.place_id === 'string' && body.place_id) placeQuery = placeQuery.eq('id', body.place_id);
  const { data: place, error: placeErr } = await placeQuery.order('created_at').limit(1).maybeSingle();
  if (placeErr) return refuse(`The business could not be read: ${placeErr.message}`);
  if (!place) return refuse('No business is saved for this website yet. Find it under Website → Keywords → Google Maps first.', 404);
  const market = await resolveSeoMarket(db, { websiteId: website.id, workspaceId: website.workspace_id });
  if (!market.ok) return refuse(market.reason, 409);

  const points = gridPoints(Number(place.latitude), Number(place.longitude), size, spacing);
  const results: GridPoint[] = new Array(points.length);
  const errors = new Set<string>();
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < points.length) {
      const i = next++;
      const p = points[i];
      const r = await callDataForSEO('serp_google_maps', {
        keyword, language_code: market.market.language_code, depth: MAP_DEPTH,
        location_coordinate: `${p.lat},${p.lng},${zoomFor(spacing)}z`,
      }, { user_id: userId, workspace_id: website.workspace_id });
      if (!r.ok) errors.add(String(r.error).slice(0, 200));
      results[i] = r.ok
        ? { ...p, status: 'ok', ...readPoint(r.data?.items ?? [], place) }
        : { ...p, status: 'failed', rank: null, first: null };
    }
  }));
  const answered = results.filter((r) => r.status === 'ok');
  if (!answered.length) return refuse(`Google Maps answered none of the ${points.length} points: ${[...errors][0] ?? 'no reason given'}`, 502);

  const row = {
    website_id: website.id, workspace_id: website.workspace_id, map_place_id: place.id, created_by: userId,
    keyword, size, spacing_m: spacing, points: results, answered: answered.length,
    found: answered.filter((r) => r.rank !== null).length, top3: answered.filter((r) => r.rank !== null && r.rank <= 3).length,
    error: [...errors][0] ?? null,
  };
  const { data: saved, error } = await db.from('seo_map_grids').insert(row).select('id, created_at').single();
  if (error) throw new Error(`Could not save the map check: ${error.message}`);
  return jsonResponse({ success: true, data: { grid_id: saved.id, created_at: saved.created_at, business: place.title, ...row } });
}
