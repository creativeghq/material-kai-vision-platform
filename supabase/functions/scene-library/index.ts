import { createClient } from '@supabase/supabase-js';
import { unzipSync } from 'npm:fflate@0.8.2';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertSafeUrl } from '../_shared/ssrf-guard.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { simplifyGlb } from './simplify.ts';
import { isRoomStyle } from '../_shared/roomStyles.generated.ts';
import { applianceKind, catalogueRefusal, judge, judgeModel, libraryUrl, queryWords, textileAccent, faceOf, isFlatKind, missReason, ownFirst, placeFlat, placeOwn, styleOfPieces, PALETTE_KINDS, TEXTILE_SLOTS, type LibraryWant, type ModelWant, type StyleVerdict } from './match.ts';
import { makeMaterial } from './make-material.ts';

const SERVICE = 'scene-library';
const BUCKET = 'generation-images';
const UA = 'SceneStudio/1.0 (interior 3D room planner)';
const LICENSE = 'CC0-1.0';
const MAX_JSON = 4_000_000;
const MAX_MAP = 4_000_000;
const MAX_ZIP = 16_000_000;
const MAX_MODEL = 8_000_000;
const STORED_TRIS = 20_000;
const STORED_PROP_TRIS = 8_000;
const INDEX_ROWS = 1000;
const INDEX_PAGES = 3;
const LIST = 8;
const MAKE_AT_ONCE = 10;
const OTHERS = 3;
const MADE_COVERS_MM = { surface: 2000, finish: 1000 };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

type Kind = 'material' | 'model';
type Source = 'polyhaven' | 'ambientcg' | 'abo' | 'aether' | 'objaverse' | 'imagineio' | 'simready' | 'hssd' | 'robocasa' | 'ikea' | 'artvip' | 'futuremodels' | 'grscenes' | 'coohom' | 'generated' | 'catalogue';
const SOURCE_NAMES: Record<Source, string> = { polyhaven: 'Poly Haven', ambientcg: 'ambientCG', abo: 'Amazon Berkeley Objects', aether: 'Aether Assets', objaverse: 'Objaverse', imagineio: 'imagine.io', simready: 'NVIDIA SimReady', hssd: 'HSSD', robocasa: 'RoboCasa', ikea: 'IKEA', artvip: 'ArtVIP', futuremodels: '3D-FUTURE', grscenes: 'GRScenes', coohom: 'Coohom', generated: 'Made from a Description', catalogue: 'Your Catalogue' };
const COPIED_AS_IS: ReadonlySet<Source> = new Set(['abo', 'ikea', 'robocasa', 'aether', 'objaverse']);
const PROPS = { plant: 'Plant', vase: 'Vase', books: 'Books', cushion: 'Cushions', fruit_bowl: 'Fruit Bowl', kettle: 'Kettle', toaster: 'Toaster', coffee_machine: 'Coffee Machine' } as const;
type Prop = keyof typeof PROPS;
const FREE_HEIGHT: ReadonlySet<string> = new Set(['bed', 'sofa', 'armchair', 'chair', 'stool']);
const PLANT_ON_PIECE_MM = 550;

type Target =
  | { kind: 'surface'; room_id: string; surface: 'floor' | 'walls' | 'ceiling' | 'wall'; wall_id?: string | null }
  | { kind: 'finish'; object_id: string; slot: string }
  | { kind: 'object'; object_id: string }
  | { kind: 'prop'; room_id: string; prop: Prop; on_object_id?: string | null; x_mm?: number; y_mm?: number; elevation_mm?: number };
type PropTarget = Extract<Target, { kind: 'prop' }>;

interface Candidate {
  key: string; source: Source; source_id: string; label: string; thumbnail_url: string | null; source_url: string;
  license: string; authors: string[]; score: number; fits: boolean; colour: string; style?: StyleVerdict; stored: boolean; asset_id?: string;
  files_hash?: string; download?: string | null; colours?: string[]; model?: ModelIndexRow; own?: OwnProduct;
}

interface OwnProduct {
  product_id: string; name: string; width_mm: number | null; depth_mm: number | null; height_mm: number | null; model_path: string | null;
  main_hex: string | null; design_style: string | null; photo_url: string | null; model_status: string | null;
}
type OwnReady = OwnProduct & { width_mm: number; depth_mm: number; height_mm: number };
const isReady = (p: OwnProduct): p is OwnReady => !!(p.model_path && p.width_mm && p.depth_mm && p.height_mm);

interface ModelIndexRow {
  source: Source; source_id: string; revision: string; kinds: string[]; label: string; main_hex: string | null; width_mm: number; depth_mm: number; height_mm: number;
  true_size: boolean; turn_deg: number; upside_down: boolean; model_url: string; preview_url: string | null; source_url: string; license: string; authors: string[]; storage_prefix: string | null; styles: string[] | null;
}

const SURFACE_CATEGORY: Record<string, string[]> = {
  floor: ['floor', 'wood', 'parquet', 'tiles', 'concrete', 'stone', 'marble', 'terrazzo'],
  walls: ['wall', 'plaster', 'paint', 'tiles', 'brick', 'concrete', 'stone'],
  wall: ['wall', 'plaster', 'paint', 'tiles', 'brick', 'concrete', 'stone'],
  ceiling: ['plaster', 'wall', 'paint'],
};
const FABRIC = ['fabric', 'cotton', 'linen', 'wool', 'velvet', 'leather', 'knitted', 'denim', 'fleece', 'woven', 'jacquard'];
const SLOT_CATEGORY: Record<string, string[]> = {
  worktop: ['marble', 'granite', 'stone', 'concrete', 'terrazzo', 'quartz', 'countertop'],
  upholstery: FABRIC, bedding: FABRIC, fabric: [...FABRIC, 'carpet', 'rug'], shade: FABRIC, seat: [...FABRIC, 'wood'],
  legs: ['wood', 'metal'], frame: ['wood', 'metal'], top: ['wood', 'marble', 'stone'], body: ['wood', 'metal', 'stone', 'ceramic'],
  fronts: ['wood', 'veneer'], carcass: ['wood', 'veneer'], handles: ['metal', 'brass'], plinth: ['wood', 'metal'], base: ['metal', 'wood', 'ceramic'],
};
async function libFetch(raw: string, maxBytes: number): Promise<Uint8Array> {
  let url = libraryUrl(raw);
  for (let hop = 0; hop < 3; hop++) {
    if (!url) throw new HttpError(502, 'A library link pointed outside the allowed library hosts.');
    await assertSafeUrl(url.toString(), { allowSchemes: ['https:'] });
    const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(40_000) });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      url = libraryUrl(new URL(res.headers.get('location') ?? '', url).toString());
      continue;
    }
    if (!res.ok) { await res.body?.cancel(); throw new HttpError(502, `The library answered HTTP ${res.status}.`); }
    const stated = Number(res.headers.get('content-length') ?? 0);
    if (stated > maxBytes) { await res.body?.cancel(); throw new HttpError(502, 'The library file is larger than allowed.'); }
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new HttpError(502, 'The library file is larger than allowed.'); }
      chunks.push(value);
    }
    const out = new Uint8Array(size); let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out;
  }
  throw new HttpError(502, 'The library redirected too many times.');
}

const libJson = async <T>(raw: string): Promise<T> => JSON.parse(new TextDecoder().decode(await libFetch(raw, MAX_JSON))) as T;

interface PhAsset { name: string; type: number; tags?: string[]; categories?: string[]; authors?: Record<string, string>; dimensions?: number[]; files_hash?: string; thumbnail_url?: string }

let phListing: Promise<Record<string, PhAsset>> | null = null;
const polyHaven = () => {
  phListing ??= libJson<Record<string, PhAsset>>('https://api.polyhaven.com/assets?type=textures').catch((e) => { phListing = null; throw e; });
  return phListing;
};

interface AcgAsset { id: string; tags?: string[]; colors?: string[]; thumbnails?: Record<string, string>; downloads?: Array<{ attributes: string; url: string; size: number; extension: string }> }

async function ambientCg(want: LibraryWant): Promise<AcgAsset[]> {
  const q = want.words.find((w) => want.category.includes(w)) ?? want.category[0] ?? want.words[0];
  if (!q) return [];
  const body = await libJson<{ assets?: AcgAsset[] }>(`https://ambientcg.com/api/v3/assets?type=material&q=${encodeURIComponent(q)}&include=downloads,colors,tags,thumbnails&limit=24`);
  return body.assets ?? [];
}

async function searchMaterials(admin: DbClient, workspaceId: string, want: LibraryWant, unreachable: string[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const { data: stored } = await admin.from('scene_library_assets')
    .select('id, source, source_id, files_hash, label, source_url, license, authors, tags, colours, preview_url')
    .eq('asset_type', 'material').eq('is_active', true).or(`workspace_id.is.null,workspace_id.eq.${workspaceId}`).overlaps('tags', [...want.words, ...want.category]).limit(40);
  for (const a of (stored ?? []) as any[]) {
    const j = judge(want, { name: a.label, tags: a.tags ?? [], categories: [], colours: a.source === 'ambientcg' || a.source === 'generated' ? a.colours : undefined });
    out.push({ key: `${a.source}:${a.source_id}`, source: a.source, source_id: a.source_id, label: a.label, thumbnail_url: a.preview_url, source_url: a.source_url, license: a.license, authors: a.authors ?? [], ...j, stored: true, asset_id: a.id, files_hash: a.files_hash });
  }
  const live: Candidate[] = [];
  const ph = await polyHaven().catch(() => { unreachable.push('Poly Haven'); return {} as Record<string, PhAsset>; });
  for (const [id, a] of Object.entries(ph)) {
    const j = judge(want, { name: a.name ?? id, tags: a.tags ?? [], categories: a.categories ?? [] });
    if (j.score < 2) continue;
    live.push({ key: `polyhaven:${id}`, source: 'polyhaven', source_id: id, label: a.name ?? id, thumbnail_url: a.thumbnail_url ?? null, source_url: `https://polyhaven.com/a/${id}`, license: LICENSE, authors: Object.keys(a.authors ?? {}), ...j, stored: false, files_hash: a.files_hash });
  }
  for (const a of await ambientCg(want).catch(() => { unreachable.push('ambientCG'); return [] as AcgAsset[]; })) {
    const zip = (a.downloads ?? []).find((d) => d.attributes === '1K-JPG' && d.extension === 'zip');
    if (!zip || !/^[A-Za-z0-9_-]{1,80}$/.test(a.id)) continue;
    const j = judge(want, { name: a.id.replace(/\d+$/, ''), tags: a.tags ?? [], categories: [], colours: a.colors ?? [] });
    if (j.score < 2) continue;
    live.push({ key: `ambientcg:${a.id}`, source: 'ambientcg', source_id: a.id, label: a.id, thumbnail_url: a.thumbnails?.['256-JPG-FFFFFF'] ?? a.thumbnails?.['256-PNG'] ?? null, source_url: `https://ambientcg.com/view?id=${a.id}`, license: LICENSE, authors: ['ambientCG'], ...j, stored: false, files_hash: `1K-JPG-${zip.size}`, download: zip.url, colours: a.colors ?? [] });
  }
  const have = new Set(out.map((c) => c.key));
  const rank = (a: Candidate, b: Candidate) => Number(b.fits) - Number(a.fits) || b.score - a.score;
  return [...out.sort(rank), ...live.filter((c) => !have.has(c.key)).sort(rank)].slice(0, LIST);
}

const INDEX_COLUMNS = 'source, source_id, revision, kinds, label, main_hex, width_mm, depth_mm, height_mm, true_size, turn_deg, upside_down, model_url, preview_url, source_url, license, authors, storage_prefix, styles';
const modelCandidate = (m: ModelIndexRow, want: ModelWant): Candidate => ({
  key: `${m.source}:${m.source_id}`, source: m.source, source_id: m.source_id, label: m.label, thumbnail_url: m.preview_url, source_url: m.source_url,
  license: m.license, authors: m.authors, ...judgeModel(want, m), stored: false, files_hash: m.revision, model: m,
});

async function searchModels(admin: DbClient, kind: string, want: ModelWant, maxHeightMm: number | null): Promise<Candidate[]> {
  const page = (n: number) => {
    let q = admin.from('scene_library_models')
      .select(INDEX_COLUMNS)
      .eq('is_active', true).contains('kinds', [kind]);
    if (want.width_mm) q = q.or(`true_size.eq.false,and(width_mm.gte.${Math.round(want.width_mm * 0.6)},width_mm.lte.${Math.round(want.width_mm * 1.65)})`);
    if (maxHeightMm) q = q.lte('height_mm', maxHeightMm);
    return q.order('source_id').order('source').range(n * INDEX_ROWS, (n + 1) * INDEX_ROWS - 1);
  };
  const pages = await Promise.all(Array.from({ length: INDEX_PAGES }, (_, n) => page(n)));
  const error = pages.find((p) => p.error)?.error;
  if (error) throw new HttpError(500, `The model library could not be read: ${error.message}`);
  const data = pages.flatMap((p) => p.data ?? []);
  const seen = new Set<string>();
  const best = (data as ModelIndexRow[]).map((m) => modelCandidate(m, want)).sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score).filter((c) => {
    const twin = isFlatKind(kind) ? c.label.replace(/[\d"'].*$/, '') + c.model!.main_hex : `${c.source}|${c.model!.width_mm}|${c.model!.depth_mm}|${c.model!.height_mm}`;
    return !seen.has(twin) && !!seen.add(twin);
  }).slice(0, LIST);
  const { data: have } = best.length
    ? await admin.from('scene_library_assets').select('id, source, source_id, files_hash').eq('asset_type', 'model').in('source_id', best.map((c) => c.source_id)) : { data: [] };
  for (const a of (have ?? []) as any[]) {
    const c = best.find((x) => x.source === a.source && x.source_id === a.source_id && x.files_hash === a.files_hash);
    if (c) { c.stored = true; c.asset_id = a.id; }
  }
  return best;
}

async function ownProducts(admin: DbClient, workspaceId: string, kind: string): Promise<OwnProduct[]> {
  const { data, error } = await admin.rpc('scene_own_products', { p_workspace_id: workspaceId, p_kind: kind });
  if (error) throw new HttpError(500, `Your products could not be read: ${error.message}`);
  return ((data ?? []) as any[]).map((r) => ({ ...r, width_mm: Number(r.width_mm) || null, depth_mm: Number(r.depth_mm) || null, height_mm: Number(r.height_mm) || null }));
}

function ownCandidate(p: OwnReady, want: ModelWant): Candidate {
  const style = (p.design_style ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return {
    key: `catalogue:${p.product_id}`, source: 'catalogue', source_id: p.product_id, label: p.name, thumbnail_url: p.photo_url, source_url: '', license: '', authors: [], stored: true, own: p,
    ...judgeModel(want, { label: p.name, width_mm: p.width_mm, depth_mm: p.depth_mm, height_mm: p.height_mm, true_size: true, main_hex: p.main_hex, styles: isRoomStyle(style) ? [style] : null }),
  };
}

async function upload(admin: DbClient, path: string, bytes: Uint8Array, type: string) {
  const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw new HttpError(502, `Storing the library file failed: ${error.message}`);
}

async function modelBytes(admin: DbClient, m: ModelIndexRow): Promise<Uint8Array> {
  if (!m.storage_prefix) return await libFetch(m.model_url, MAX_MODEL);
  const { data, error } = await admin.storage.from(BUCKET).download(`${m.storage_prefix}model.glb`);
  if (error || !data) throw new HttpError(502, `Our copy of this library model could not be read: ${error?.message ?? 'no file'}`);
  return new Uint8Array(await data.arrayBuffer());
}

async function storeOnce(admin: DbClient, kind: Kind, c: Candidate): Promise<{ row: any; reused: boolean }> {
  let info: PhAsset | null = null;
  if (c.source === 'polyhaven') {
    info = await libJson<PhAsset>(`https://api.polyhaven.com/info/${encodeURIComponent(c.source_id)}`);
    if (info.type !== 1) throw new HttpError(400, 'That library item is not a material.');
    c.files_hash = info.files_hash ?? c.files_hash;
  }
  if (!c.files_hash || !/^[A-Za-z0-9_.-]{1,80}$/.test(c.files_hash)) throw new HttpError(502, 'The library did not say which version of the item this is.');
  const { data: hit } = await admin.from('scene_library_assets').select('*').eq('source', c.source).eq('source_id', c.source_id).eq('files_hash', c.files_hash).maybeSingle();
  if (hit) return { row: hit, reused: true };

  const prefix = `scene-library/${c.source}/${c.source_id}/${c.files_hash}/`;
  const kept: Array<{ name: string; path: string; bytes: number; from: string }> = [];
  const row: Record<string, unknown> = {
    source: c.source, source_id: c.source_id, files_hash: c.files_hash, asset_type: kind, label: (info?.name ?? c.label).slice(0, 200), source_url: c.source_url,
    license: c.license, authors: c.authors, tags: [...new Set([...(info?.tags ?? []), ...(info?.categories ?? []), ...(c.model?.kinds ?? [])].map((t) => t.toLowerCase()))].slice(0, 40),
    storage_bucket: BUCKET, storage_prefix: prefix, preview_url: c.thumbnail_url,
  };
  const put = async (name: string, bytes: Uint8Array, type: string, from: string) => {
    await upload(admin, prefix + name, bytes, type);
    kept.push({ name, path: prefix + name, bytes: bytes.byteLength, from });
    return prefix + name;
  };

  if (c.source === 'polyhaven') {
    const files = await libJson<Record<string, Record<string, Record<string, { url: string; size: number }>>>>(`https://api.polyhaven.com/files/${encodeURIComponent(c.source_id)}`);
    const pick = (map: string) => files[map]?.['1k']?.jpg;
    const maps = { albedo_path: pick('Diffuse'), normal_path: pick('nor_gl'), roughness_path: pick('Rough') };
    if (!maps.albedo_path) throw new HttpError(502, 'This library material has no colour map.');
    for (const [col, f] of Object.entries(maps)) {
      if (!f) continue;
      const bytes = await libFetch(f.url, MAX_MAP);
      row[col] = await put(`${col.replace('_path', '')}.jpg`, bytes, 'image/jpeg', f.url);
    }
    row.tile_mm = Math.round(Number(info?.dimensions?.[0])) || null;
    row.resolution = '1k';
  } else if (c.source === 'ambientcg') {
    const zipUrl = c.download ?? `https://ambientcg.com/get?file=${encodeURIComponent(c.source_id)}_1K-JPG.zip`;
    const wanted: Record<string, string> = { _Color: 'albedo_path', _NormalGL: 'normal_path', _Roughness: 'roughness_path' };
    const entries = unzipSync(await libFetch(zipUrl, MAX_ZIP), { filter: (f) => /\.jpe?g$/i.test(f.name) && Object.keys(wanted).some((k) => f.name.includes(k)) && f.originalSize < MAX_MAP });
    for (const [name, bytes] of Object.entries(entries)) {
      const col = wanted[Object.keys(wanted).find((k) => name.includes(k))!];
      row[col] = await put(`${col.replace('_path', '')}.jpg`, bytes, 'image/jpeg', `${zipUrl}#${name}`);
    }
    if (!row.albedo_path) throw new HttpError(502, 'This library material has no colour map.');
    row.resolution = '1k';
    row.tile_mm = null;
    row.colours = c.colours ?? [];
  } else {
    const m = c.model;
    if (!m) throw new HttpError(404, 'That library item does not exist.');
    const cut = await simplifyGlb(await modelBytes(admin, m), m.storage_prefix && !COPIED_AS_IS.has(m.source) ? Infinity : m.kinds.some((k) => k in PROPS) ? STORED_PROP_TRIS : STORED_TRIS, m.turn_deg, m.upside_down);
    row.model_path = await put('model.glb', cut.glb, 'model/gltf-binary', m.model_url);
    Object.assign(row, { width_mm: m.width_mm, depth_mm: m.depth_mm, height_mm: m.height_mm, polycount: cut.after, main_hex: m.main_hex });
  }
  row.kept_files = kept;
  row.bytes = kept.reduce((s, f) => s + f.bytes, 0);
  const { data: made, error } = await admin.from('scene_library_assets').upsert(row, { onConflict: 'source,source_id,files_hash', ignoreDuplicates: true }).select('*').maybeSingle();
  if (error) throw new HttpError(500, `The library item could not be recorded: ${error.message}`);
  if (made) return { row: made, reused: false };
  const { data: again } = await admin.from('scene_library_assets').select('*').eq('source', c.source).eq('source_id', c.source_id).eq('files_hash', c.files_hash).single();
  return { row: again, reused: true };
}

async function accentFor(admin: DbClient, planId: string, roomId: string, host: { id: string; colour_hex: string | null }): Promise<string | null> {
  const { data: inRoom } = await admin.from('floor_plan_objects').select('id, kind, colour_hex').eq('floor_plan_id', planId).eq('room_id', roomId).is('removed_at', null);
  const rows = (inRoom ?? []) as any[];
  const { data } = rows.length ? await admin.from('floor_plan_object_finishes').select('object_id, colour_hex').in('object_id', rows.map((o) => o.id)).in('slot', [...TEXTILE_SLOTS]) : { data: [] };
  const soft = (data ?? []) as any[];
  const palette = [...rows.filter((o) => PALETTE_KINDS.includes(o.kind)).map((o) => o.colour_hex), ...soft.filter((f) => f.object_id !== host.id).map((f) => f.colour_hex)];
  return textileAccent(soft.find((f) => f.object_id === host.id)?.colour_hex ?? host.colour_hex, palette);
}

async function placedStyle(admin: DbClient, planId: string, exceptId: string | null): Promise<string | null> {
  const { data } = await admin.from('floor_plan_objects').select('id, library_model:scene_library_assets(source, source_id)').eq('floor_plan_id', planId).is('removed_at', null).not('library_asset_id', 'is', null).limit(200);
  const placed = ((data ?? []) as any[]).filter((o) => o.id !== exceptId && o.library_model).map((o) => `${o.library_model.source}:${o.library_model.source_id}`);
  if (!placed.length) return null;
  const { data: rows } = await admin.from('scene_library_models').select('source, source_id, styles').in('source_id', [...new Set(placed.map((k) => k.slice(k.indexOf(':') + 1)))]);
  const by = new Map(((rows ?? []) as any[]).map((r) => [`${r.source}:${r.source_id}`, r.styles as string[] | null]));
  return styleOfPieces(placed.map((k) => by.get(k)));
}

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

Deno.serve(withApiLogging(SERVICE, async (req: Request) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) throw new HttpError(401, auth.error || 'Invalid session');
  const uid = auth.userId;
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!) as unknown as DbClient;
  const body = (await req.json().catch(() => ({}))) as { action?: string; floor_plan_id?: string; target?: Target; query?: string; pick?: { source?: string; source_id?: string }; picked?: string };
  const action = body.action;
  if (action !== 'search' && action !== 'use' && action !== 'make') throw new HttpError(400, 'action must be search, use or make');
  if (!isUuid(body.floor_plan_id)) throw new HttpError(400, 'floor_plan_id required');
  const t = body.target;
  if (!t || !['surface', 'finish', 'object', 'prop'].includes(t.kind)) throw new HttpError(400, 'target required');

  const { data: plan } = await admin.from('floor_plans').select('id, workspace_id, room_style').eq('id', body.floor_plan_id).maybeSingle();
  if (!plan || !(await userHasWorkspaceCapability(admin, uid, plan.workspace_id, 'moodboards.use'))) throw new HttpError(404, 'Scene not found');
  const { data: entitled } = await admin.rpc('is_workspace_entitled', { p_workspace_id: plan.workspace_id, p_module_slug: 'scene-studio' });
  if (entitled !== true) throw new HttpError(403, '3D rooms are not enabled for this workspace.');

  const { data: cfg } = await admin.from('system_settings').select('setting_value').eq('setting_key', 'scene_library_rate_limit').maybeSingle();
  const limit = Number((cfg?.setting_value as any)?.[`${action}_per_window`]);
  const windowSeconds = Number((cfg?.setting_value as any)?.window_seconds);
  if (!(limit > 0) || !(windowSeconds > 0)) throw new HttpError(503, 'The library is unavailable right now.');
  const { data: within, error: limitErr } = await admin.rpc('consume_user_rate_limit', { p_user_id: uid, p_bucket: `scene-library-${action}`, p_limit: limit, p_window_seconds: windowSeconds });
  if (limitErr) throw new HttpError(503, 'The library is unavailable right now.');
  if (within !== true) throw new HttpError(429, 'Several library requests in a short time. Try again in a few minutes.');

  const words = typeof body.query === 'string' ? body.query.slice(0, 200) : '';
  let kind: Kind; let category: string[] = []; let modelKind = ''; let text = words; let hex: string | null = null;
  let existing: any = null; let object: any = null; let room: any = null;
  let refusal: string | null = null;

  const objectOf = async (id: unknown) => {
    if (!isUuid(id)) throw new HttpError(400, 'object_id required');
    const { data } = await admin.from('floor_plan_objects').select('id, floor_plan_id, room_id, kind, label, product_id, colour_hex, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, size_source, level_index, model_status')
      .eq('id', id).eq('floor_plan_id', plan.id).is('removed_at', null).maybeSingle();
    if (!data) throw new HttpError(404, 'Object not found');
    return data;
  };
  const roomOf = async (id: unknown) => {
    if (!isUuid(id)) throw new HttpError(400, 'room_id required');
    const { data } = await admin.from('floor_plan_rooms').select('id, name, outline, level_index').eq('id', id).eq('floor_plan_id', plan.id).maybeSingle();
    if (!data) throw new HttpError(404, 'Room not found');
    return data;
  };

  if (t.kind === 'surface') {
    if (!['floor', 'walls', 'ceiling', 'wall'].includes(t.surface)) throw new HttpError(400, 'surface must be floor, walls, ceiling or wall');
    room = await roomOf(t.room_id);
    if (t.surface === 'wall' && !isUuid(t.wall_id)) throw new HttpError(400, 'wall_id required for one wall');
    let q = admin.from('floor_plan_surfaces').select('id, product_id, colour_hex').eq('room_id', room.id).eq('surface', t.surface).is('zone_key', null);
    q = t.surface === 'wall' ? q.eq('wall_id', t.wall_id as string) : q.is('wall_id', null);
    existing = (await q.maybeSingle()).data;
    kind = 'material'; category = SURFACE_CATEGORY[t.surface]; hex = existing?.colour_hex ?? null;
    text ||= `${t.surface} ${room.name}`;
    refusal = catalogueRefusal('surface', { productId: existing?.product_id ?? null });
  } else if (t.kind === 'finish') {
    object = await objectOf(t.object_id);
    if (!/^[a-z]{2,20}$/.test(t.slot ?? '')) throw new HttpError(400, 'slot required');
    existing = (await admin.from('floor_plan_object_finishes').select('id, product_id, colour_hex').eq('object_id', object.id).eq('slot', t.slot).maybeSingle()).data;
    kind = 'material'; category = SLOT_CATEGORY[t.slot] ?? []; hex = existing?.colour_hex ?? object.colour_hex ?? null;
    text ||= `${t.slot} ${object.label}`;
    refusal = catalogueRefusal('finish', { productId: existing?.product_id ?? null, objectProductId: object.product_id });
  } else if (t.kind === 'object') {
    object = await objectOf(t.object_id);
    let catalogueModel = false;
    if (object.product_id) {
      const { data: fit } = await admin.rpc('product_scene_fit', { p_ids: [object.product_id] });
      catalogueModel = ((fit ?? []) as any[]).some((r) => r.model_path);
    }
    if (object.model_status === 'processing') throw new HttpError(409, 'A 3D model is being made for this piece right now.');
    kind = 'model'; modelKind = object.kind === 'appliance' ? applianceKind(object.label) ?? 'appliance' : String(object.kind); hex = modelKind === 'plant' ? null : object.colour_hex ?? null;
    text ||= object.label;
    refusal = catalogueRefusal('object', { productId: null, objectHasCatalogueModel: catalogueModel });
  } else {
    if (!(t.prop in PROPS)) throw new HttpError(400, `prop must be one of ${Object.keys(PROPS).join(', ')}`);
    room = await roomOf(t.room_id);
    if (t.on_object_id) object = await objectOf(t.on_object_id);
    kind = 'model'; modelKind = t.prop; text ||= PROPS[t.prop];
    if (object && t.prop === 'cushion') hex = await accentFor(admin, plan.id, room.id, object);
  }
  if (refusal) throw new HttpError(409, refusal);

  const layMaterial = async (assetId: string): Promise<string> => {
    const { data, error } = t.kind === 'surface' ? await admin.from('floor_plan_surfaces').upsert({
      floor_plan_id: plan.id, workspace_id: plan.workspace_id, room_id: room.id, surface: t.surface, wall_id: t.surface === 'wall' ? t.wall_id : null,
      zone_key: null, band_from_mm: null, band_to_mm: null, product_id: null, colour_hex: existing?.colour_hex ?? null, library_asset_id: assetId,
    }, { onConflict: 'room_id,surface,wall_id,zone_key' }).select('id').single() : await admin.from('floor_plan_object_finishes').upsert({
      floor_plan_id: plan.id, workspace_id: plan.workspace_id, object_id: object.id, slot: (t as Extract<Target, { kind: 'finish' }>).slot, product_id: null, colour_hex: existing?.colour_hex ?? null,
      decor_brand: null, decor_code: null, decor_name: null, decor_sheet_mm: null, library_asset_id: assetId,
    }, { onConflict: 'object_id,slot' }).select('id').single();
    if (error) throw new HttpError(500, error.message);
    return data.id;
  };

  if (action === 'make') {
    if (t.kind !== 'surface' && t.kind !== 'finish') throw new HttpError(400, 'make draws a material for a surface or a part; a piece is made by object-3d from its description.');
    const description = words.replace(/\s+/g, ' ').trim();
    if (description.length < 3) throw new HttpError(400, 'query must describe the material.');
    const made = await makeMaterial(admin, { uid, workspaceId: plan.workspace_id, description, coversMm: MADE_COVERS_MM[t.kind], hex, tags: [...new Set([...queryWords(description), ...category.slice(0, 1)])] });
    if ('unpaid' in made) return json({ success: false, ...made.unpaid, service: 'surface-texture' }, 402);
    const target_id = await layMaterial(made.asset.id);
    const { error } = await admin.from('scene_library_uses').insert({
      workspace_id: plan.workspace_id, floor_plan_id: plan.id, asset_id: made.asset.id, target_kind: t.kind, target_id, query: description, score: 0, picked: body.picked === 'agent' ? 'agent' : 'user', others: [], created_by: uid,
    });
    if (error) console.error('scene_library_uses', error.message);
    const { id, label, source, source_id, source_url, license, authors, bytes, preview_url } = made.asset;
    return json({ success: true, kind, target_kind: t.kind, target_id, others: [], credit: [], charged: made.charged, credits_used: made.credits, asset: { id, label, source, source_id, source_url, license, authors, bytes, preview_url, reused: !made.charged } });
  }

  const propSpot = (p: PropTarget, size: { depth_mm: number }) => {
    const seated = object && ['bed', 'sofa', 'armchair'].includes(object.kind);
    const pts = (room.outline ?? []) as number[][];
    const centre = pts.length ? [pts.reduce((s, q) => s + Number(q[0]), 0) / pts.length, pts.reduce((s, q) => s + Number(q[1]), 0) / pts.length] : [0, 0];
    const clampMm = (v: unknown, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : null);
    const along = object && seated ? (Number(object.depth_mm) / 2 - size.depth_mm / 2 - 60) : 0;
    const deg = object ? (Number(object.rotation_deg) * Math.PI) / 180 : 0;
    const x = clampMm(p.x_mm, -1e6, 1e6) ?? (object ? Number(object.x_mm) + Math.sin(deg) * along : centre[0]);
    const y = clampMm(p.y_mm, -1e6, 1e6) ?? (object ? Number(object.y_mm) - Math.cos(deg) * along : centre[1]);
    return {
      x_mm: Math.round(x), y_mm: Math.round(y), rotation_deg: object ? Math.round(Number(object.rotation_deg)) : 0,
      elevation_mm: clampMm(p.elevation_mm, 0, 5000) ?? (object ? Math.round(Number(object.elevation_mm) + Number(object.height_mm) * (seated ? 0.55 : 1)) : 0),
    };
  };

  const unreachable: string[] = [];
  const own = t.kind === 'object' ? object : null;
  const roomStyle = kind === 'model' ? isRoomStyle(plan.room_style) ? plan.room_style : await placedStyle(admin, plan.id, object?.id ?? null) : null;
  const measured = own ? { width_mm: Number(own.width_mm), depth_mm: Number(own.depth_mm), height_mm: Number(own.height_mm) } : null;
  const face = measured ? faceOf(modelKind, measured) : null;
  const wanted: ModelWant = {
    width_mm: face?.width_mm || null, depth_mm: face?.depth_mm || null, height_mm: face?.height_mm || null,
    hex, words: queryWords(text), anyHeight: FREE_HEIGHT.has(modelKind), style: roomStyle,
  };
  const ownPool = kind === 'model' && modelKind !== 'appliance' && !own?.product_id ? await ownProducts(admin, plan.workspace_id, modelKind) : [];
  const lowOnly = t.kind === 'prop' && t.prop === 'plant' && object ? PLANT_ON_PIECE_MM : null;
  const ownModels = ownPool.filter(isReady).filter((p) => !lowOnly || p.height_mm <= lowOnly).map((p) => ownCandidate(p, wanted)).sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score);
  const free = kind === 'material'
    ? await searchMaterials(admin, plan.workspace_id, { words: queryWords(text), category, hex }, unreachable)
    : await searchModels(admin, modelKind, wanted, lowOnly);
  const { data: firstCfg } = ownPool.length ? await admin.from('system_settings').select('setting_value').eq('setting_key', 'scene_library_own_first').maybeSingle() : { data: null };
  const minReady = Number((firstCfg?.setting_value as any)?.min_ready) || 0;
  const ready = ownPool.filter(isReady).length;
  const pickedFirst = ownFirst(ownModels, free, { ready, minReady, unattended: body.picked === 'agent', list: LIST });
  const candidates = pickedFirst.candidates;
  const auto = modelKind === 'appliance' ? null : pickedFirst.auto;
  const canMake = ownPool.filter((p) => !p.model_path && p.model_status !== 'processing' && p.photo_url && p.width_mm && p.depth_mm && p.height_mm);
  const stock = ownPool.length ? {
    kind: modelKind, products: ownPool.length, ready, fits: ownModels.some((c) => c.fits), retired: pickedFirst.retired,
    can_make: canMake.length, make_next: canMake.slice(0, MAKE_AT_ONCE).map((p) => p.product_id),
  } : null;
  const credit = kind === 'material' ? ['Poly Haven', 'ambientCG'] : [...new Set(candidates.filter((c) => c.source !== 'catalogue').map((c) => SOURCE_NAMES[c.source]))];
  const missed = own && measured && modelKind !== 'appliance' && !body.pick ? missReason(candidates.length, ((c) => c ? { style: c.style ?? 'not_asked' } : null)(auto ?? free.find((c) => c.fits))) : null;
  if (missed) {
    const { error } = await admin.from('scene_library_misses').upsert({
      workspace_id: plan.workspace_id, floor_plan_id: plan.id, target_id: own.id, kind: modelKind, label: String(own.label).slice(0, 200), ...measured,
      colour_hex: hex, room_style: roomStyle, reason: missed, created_at: new Date().toISOString(),
    }, { onConflict: 'floor_plan_id,target_id,kind' });
    if (error) console.error('scene_library_misses', error.message);
  }
  const shown = candidates.map(({ own: _own, ...c }) => c);
  if (action === 'search') return json({ success: true, kind, query: text, candidates: shown, auto_pick: auto?.key ?? null, credit, unreachable, room_style: roomStyle, own: stock });

  let chosen: Candidate | null = auto;
  if (body.pick?.source || body.pick?.source_id) {
    const key = `${body.pick.source}:${body.pick.source_id}`;
    chosen = candidates.find((c) => c.key === key) ?? ownModels.find((c) => c.key === key) ?? null;
    if (!chosen && body.pick.source === 'catalogue') throw new HttpError(404, 'That product is not ready in 3D for this kind of piece.');
    if (!chosen && kind === 'model') {
      const { data: row } = await admin.from('scene_library_models').select(INDEX_COLUMNS).eq('is_active', true)
        .eq('source', String(body.pick.source)).eq('source_id', String(body.pick.source_id)).contains('kinds', [modelKind]).maybeSingle();
      if (!row) throw new HttpError(404, 'That model is not in the library for this kind of piece.');
      chosen = modelCandidate(row as ModelIndexRow, wanted);
    }
    if (!chosen && (body.pick.source === 'polyhaven' || body.pick.source === 'ambientcg') && /^[A-Za-z0-9_-]{1,80}$/.test(body.pick.source_id ?? '')) {
      chosen = { key, source: body.pick.source, source_id: body.pick.source_id!, label: body.pick.source_id!, thumbnail_url: null, license: LICENSE, authors: body.pick.source === 'ambientcg' ? ['ambientCG'] : [], score: 0, fits: false, colour: 'unknown', stored: false,
        source_url: body.pick.source === 'polyhaven' ? `https://polyhaven.com/a/${body.pick.source_id}` : `https://ambientcg.com/view?id=${body.pick.source_id}` };
    }
  }
  if (!chosen) {
    return json({ success: false, status: unreachable.length && !candidates.length ? 'library_unreachable' : 'no_match', kind, query: text, candidates: shown, credit, unreachable, own: stock, error: unreachable.length && !candidates.length ? `${unreachable.join(' and ')} could not be reached.` : stock?.retired ? `None of your ${ready} products of this kind fits here.` : kind === 'model' ? isFlatKind(modelKind) ? 'No library model clearly fits. It stays as it is drawn.' : 'No library model clearly fits. Make it 3D from a photo instead.' : 'No library material clearly fits.' });
  }
  if (chosen.source === 'polyhaven' && !chosen.stored) {
    const listed = (await polyHaven())[chosen.source_id];
    if (!listed) throw new HttpError(404, 'That library item does not exist.');
    chosen.authors = Object.keys(listed.authors ?? {}); chosen.thumbnail_url ??= listed.thumbnail_url ?? null; chosen.label = listed.name ?? chosen.label;
  }
  const picked = body.picked === 'agent' ? 'agent' : body.picked === 'user' ? 'user' : 'auto';
  const others = shown.filter((c) => c.key !== chosen!.key).slice(0, OTHERS).map(({ key, source, source_id, label, thumbnail_url, fits }) => ({ key, source, source_id, label, thumbnail_url, fits }));
  const recordUse = async (what: { asset_id: string } | { product_id: string }, target_id: string) => {
    const { error } = await admin.from('scene_library_uses').insert({
      workspace_id: plan.workspace_id, floor_plan_id: plan.id, ...what, target_kind: t.kind, target_id, query: text, score: chosen!.score, picked, others, created_by: uid,
    });
    if (error) console.error('scene_library_uses', error.message);
  };
  if (chosen.own && isReady(chosen.own)) {
    const p = chosen.own;
    const piece = { product_id: p.product_id, label: p.name.slice(0, 200), library_asset_id: null, model_status: null, model_storage_path: null, model_error: null, model_finish: null, size_source: 'manual' };
    const size = { width_mm: Math.round(p.width_mm), depth_mm: Math.round(p.depth_mm), height_mm: Math.round(p.height_mm) };
    let id: string;
    if (t.kind === 'object') {
      const at = placeOwn(object.kind, { ...measured!, x_mm: Number(object.x_mm), y_mm: Number(object.y_mm), rotation_deg: Number(object.rotation_deg), elevation_mm: Number(object.elevation_mm) }, size);
      const { error } = await admin.from('floor_plan_objects').update({ ...piece, ...size, ...at }).eq('id', object.id).eq('floor_plan_id', plan.id);
      if (error) throw new HttpError(500, error.message);
      id = object.id;
    } else {
      const { data, error } = await admin.from('floor_plan_objects').insert({ floor_plan_id: plan.id, workspace_id: plan.workspace_id, room_id: room.id, source: 'placed', kind: t.kind === 'prop' && t.prop === 'plant' ? 'plant' : 'other', level_index: object?.level_index ?? room.level_index ?? 0, ...propSpot(t as PropTarget, size), ...size, ...piece }).select('id').single();
      if (error) throw new HttpError(500, error.message);
      id = data.id;
    }
    await recordUse({ product_id: p.product_id }, id);
    return json({ success: true, kind, target_kind: t.kind, target_id: id, others, credit: [], own: stock, asset: { id: null, label: p.name, source: 'catalogue', source_id: p.product_id, source_url: '', license: '', authors: [], bytes: 0, reused: true } });
  }
  const { row: asset, reused } = await storeOnce(admin, kind, chosen);
  let targetId = '';

  if (t.kind === 'surface' || t.kind === 'finish') {
    targetId = await layMaterial(asset.id);
  } else {
    if (!asset.model_path) throw new HttpError(500, 'The library model was not stored.');
    const model = { model_status: 'ready', model_storage_path: asset.model_path, model_error: null, model_finish: null, model_updated_at: new Date().toISOString(), library_asset_id: asset.id };
    if (t.kind === 'object') {
      const natural = FREE_HEIGHT.has(object.kind) && object.size_source === 'estimated' && asset.height_mm && asset.width_mm && asset.depth_mm
        ? { height_mm: Math.round(asset.height_mm * Math.sqrt((Number(object.width_mm) / asset.width_mm) * (Number(object.depth_mm) / asset.depth_mm))) } : {};
      const flat = isFlatKind(object.kind) && !object.product_id && asset.width_mm && asset.depth_mm && asset.height_mm
        ? placeFlat(object.kind, { ...measured!, x_mm: Number(object.x_mm), y_mm: Number(object.y_mm), rotation_deg: Number(object.rotation_deg), elevation_mm: Number(object.elevation_mm) }, asset, object.size_source === 'estimated') : {};
      const { error } = await admin.from('floor_plan_objects').update({ ...model, ...natural, ...flat }).eq('id', object.id).eq('floor_plan_id', plan.id);
      if (error) throw new HttpError(500, error.message);
      targetId = object.id;
    } else {
      const size = { width_mm: asset.width_mm ?? 300, depth_mm: asset.depth_mm ?? 300, height_mm: asset.height_mm ?? 300 };
      const { data, error } = await admin.from('floor_plan_objects').insert({
        floor_plan_id: plan.id, workspace_id: plan.workspace_id, room_id: room.id, kind: t.prop === 'plant' ? 'plant' : 'other', label: PROPS[t.prop],
        product_id: null,
        ...propSpot(t, size), ...size, size_source: 'manual', colour_hex: hex, source: 'placed', level_index: object?.level_index ?? room.level_index ?? 0, ...model,
      }).select('id').single();
      if (error) throw new HttpError(500, error.message);
      targetId = data.id;
    }
  }
  await recordUse({ asset_id: asset.id }, targetId);
  return json({
    success: true, kind, target_kind: t.kind, target_id: targetId, others, credit,
    asset: { id: asset.id, label: asset.label, source: asset.source, source_id: asset.source_id, source_url: asset.source_url, license: asset.license, authors: asset.authors, bytes: asset.bytes, reused },
  });
}));
