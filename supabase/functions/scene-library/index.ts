import { createClient } from '@supabase/supabase-js';
import { unzipSync } from 'npm:fflate@0.8.2';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertSafeUrl } from '../_shared/ssrf-guard.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { simplifyGlb } from './simplify.ts';
import { catalogueRefusal, judge, libraryUrl, packGlb, queryWords, textileAccent, PALETTE_KINDS, TEXTILE_SLOTS, type LibraryWant } from './match.ts';

const SERVICE = 'scene-library';
const BUCKET = 'generation-images';
const UA = 'SceneStudio/1.0 (interior 3D room planner)';
const LICENSE = 'CC0-1.0';
const MAX_JSON = 4_000_000;
const MAX_MAP = 4_000_000;
const MAX_ZIP = 16_000_000;
const MAX_MODEL = 25_000_000;
const MAX_POLYS = 120_000;
const STORED_TRIS = 8_000;
const LIST = 8;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

type Kind = 'material' | 'model';
type Source = 'polyhaven' | 'ambientcg';
const PROPS = { plant: 'Plant', vase: 'Vase', books: 'Books', cushion: 'Cushions', throw: 'Throw' } as const;
type Prop = keyof typeof PROPS;

type Target =
  | { kind: 'surface'; room_id: string; surface: 'floor' | 'walls' | 'ceiling' | 'wall'; wall_id?: string | null }
  | { kind: 'finish'; object_id: string; slot: string }
  | { kind: 'object'; object_id: string }
  | { kind: 'prop'; room_id: string; prop: Prop; on_object_id?: string | null; x_mm?: number; y_mm?: number; elevation_mm?: number };

interface Candidate {
  key: string; source: Source; source_id: string; label: string; thumbnail_url: string | null; source_url: string;
  license: string; authors: string[]; score: number; fits: boolean; colour: string; stored: boolean; asset_id?: string;
  files_hash?: string; download?: string | null; colours?: string[];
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
const KIND_WORDS: Record<string, string[]> = {
  plant: ['plant', 'plants', 'potted', 'flowers', 'succulent'], vase: ['vase', 'vases'], books: ['book', 'books'],
  cushion: ['pillow', 'pillows', 'cushion'], throw: ['blanket', 'blankets', 'quilt'], sofa: ['sofa', 'couch'], armchair: ['armchair', 'chair'],
  chair: ['chair'], stool: ['stool'], lamp: ['lamp'], pendant: ['pendant', 'chandelier', 'lamp'], side_table: ['table'], coffee_table: ['table'],
  dining_table: ['table'], desk: ['desk', 'table'], nightstand: ['nightstand', 'cabinet', 'table'], shelving: ['shelf', 'shelves'],
  cabinet: ['cabinet'], mirror: ['mirror'], artwork: ['picture', 'frame', 'painting'], bed: ['bed'],
};

async function libFetch(raw: string, maxBytes: number): Promise<Uint8Array> {
  let url = libraryUrl(raw);
  for (let hop = 0; hop < 2; hop++) {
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

interface PhAsset { name: string; type: number; tags?: string[]; categories?: string[]; authors?: Record<string, string>; dimensions?: number[]; polycount?: number; files_hash?: string; thumbnail_url?: string }

const phListing = new Map<Kind, Promise<Record<string, PhAsset>>>();
const polyHaven = (kind: Kind) => {
  if (!phListing.has(kind)) phListing.set(kind, libJson<Record<string, PhAsset>>(`https://api.polyhaven.com/assets?type=${kind === 'material' ? 'textures' : 'models'}`));
  return phListing.get(kind)!;
};

interface AcgAsset { id: string; tags?: string[]; colors?: string[]; thumbnails?: Record<string, string>; downloads?: Array<{ attributes: string; url: string; size: number; extension: string }> }

async function ambientCg(want: LibraryWant): Promise<AcgAsset[]> {
  const q = want.words.find((w) => want.category.includes(w)) ?? want.category[0] ?? want.words[0];
  if (!q) return [];
  const body = await libJson<{ assets?: AcgAsset[] }>(`https://ambientcg.com/api/v3/assets?type=material&q=${encodeURIComponent(q)}&include=downloads,colors,tags,thumbnails&limit=24`);
  return body.assets ?? [];
}

async function search(admin: DbClient, kind: Kind, want: LibraryWant, unreachable: string[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const { data: stored } = await admin.from('scene_library_assets')
    .select('id, source, source_id, files_hash, label, source_url, license, authors, tags, colours, preview_url')
    .eq('asset_type', kind).eq('is_active', true).overlaps('tags', [...want.words, ...want.category]).limit(40);
  for (const a of (stored ?? []) as any[]) {
    const j = judge(want, { name: a.label, tags: a.tags ?? [], categories: [], colours: a.source === 'ambientcg' ? a.colours : undefined });
    out.push({ key: `${a.source}:${a.source_id}`, source: a.source, source_id: a.source_id, label: a.label, thumbnail_url: a.preview_url, source_url: a.source_url, license: a.license, authors: a.authors ?? [], ...j, stored: true, asset_id: a.id, files_hash: a.files_hash });
  }
  const live: Candidate[] = [];
  const ph = await polyHaven(kind).catch(() => { unreachable.push('Poly Haven'); return {} as Record<string, PhAsset>; });
  for (const [id, a] of Object.entries(ph)) {
    if (kind === 'model' && (a.polycount ?? 0) > MAX_POLYS) continue;
    const j = judge(want, { name: a.name ?? id, tags: a.tags ?? [], categories: a.categories ?? [] });
    if (j.score < 2) continue;
    live.push({ key: `polyhaven:${id}`, source: 'polyhaven', source_id: id, label: a.name ?? id, thumbnail_url: a.thumbnail_url ?? null, source_url: `https://polyhaven.com/a/${id}`, license: LICENSE, authors: Object.keys(a.authors ?? {}), ...j, stored: false, files_hash: a.files_hash });
  }
  if (kind === 'material') {
    for (const a of await ambientCg(want).catch(() => { unreachable.push('ambientCG'); return [] as AcgAsset[]; })) {
      const zip = (a.downloads ?? []).find((d) => d.attributes === '1K-JPG' && d.extension === 'zip');
      if (!zip || !/^[A-Za-z0-9_-]{1,80}$/.test(a.id)) continue;
      const j = judge(want, { name: a.id.replace(/\d+$/, ''), tags: a.tags ?? [], categories: [], colours: a.colors ?? [] });
      if (j.score < 2) continue;
      live.push({ key: `ambientcg:${a.id}`, source: 'ambientcg', source_id: a.id, label: a.id, thumbnail_url: a.thumbnails?.['256-JPG-FFFFFF'] ?? a.thumbnails?.['256-PNG'] ?? null, source_url: `https://ambientcg.com/view?id=${a.id}`, license: LICENSE, authors: ['ambientCG'], ...j, stored: false, files_hash: `1K-JPG-${zip.size}`, download: zip.url, colours: a.colors ?? [] });
    }
  }
  const have = new Set(out.map((c) => c.key));
  const rank = (a: Candidate, b: Candidate) => Number(b.fits) - Number(a.fits) || b.score - a.score;
  return [...out.sort(rank), ...live.filter((c) => !have.has(c.key)).sort(rank)].slice(0, LIST);
}

function wantOf(kind: Kind, category: string[], text: string, hex: string | null): LibraryWant {
  return { words: queryWords(text), category, hex: kind === 'material' ? hex : null };
}

async function upload(admin: DbClient, path: string, bytes: Uint8Array, type: string) {
  const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw new HttpError(502, `Storing the library file failed: ${error.message}`);
}

/** The stored copy of one library item, downloading and storing it the first time it is ever used. */
async function storeOnce(admin: DbClient, kind: Kind, c: Candidate): Promise<{ row: any; reused: boolean }> {
  let info: PhAsset | null = null;
  if (c.source === 'polyhaven') {
    info = await libJson<PhAsset>(`https://api.polyhaven.com/info/${encodeURIComponent(c.source_id)}`);
    if ((info.type === 0 ? 'hdri' : info.type === 1 ? 'material' : 'model') !== kind) throw new HttpError(400, 'That library item is not a ' + kind + '.');
    c.files_hash = info.files_hash ?? c.files_hash;
  }
  if (!c.files_hash || !/^[A-Za-z0-9_.-]{1,80}$/.test(c.files_hash)) throw new HttpError(502, 'The library did not say which version of the item this is.');
  const { data: hit } = await admin.from('scene_library_assets').select('*').eq('source', c.source).eq('source_id', c.source_id).eq('files_hash', c.files_hash).maybeSingle();
  if (hit) return { row: hit, reused: true };

  const prefix = `scene-library/${c.source}/${c.source_id}/${c.files_hash}/`;
  const kept: Array<{ name: string; path: string; bytes: number; from: string }> = [];
  const row: Record<string, unknown> = {
    source: c.source, source_id: c.source_id, files_hash: c.files_hash, asset_type: kind, label: (info?.name ?? c.label).slice(0, 200), source_url: c.source_url,
    license: LICENSE, authors: c.authors, tags: [...new Set([...(info?.tags ?? []), ...(info?.categories ?? [])].map((t) => t.toLowerCase()))].slice(0, 40),
    storage_bucket: BUCKET, storage_prefix: prefix, preview_url: c.thumbnail_url,
  };
  const put = async (name: string, bytes: Uint8Array, type: string, from: string) => {
    await upload(admin, prefix + name, bytes, type);
    kept.push({ name, path: prefix + name, bytes: bytes.byteLength, from });
    return prefix + name;
  };

  if (c.source === 'polyhaven' && kind === 'material') {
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
    const files = await libJson<{ gltf?: Record<string, { gltf: { url: string; include?: Record<string, { url: string; size: number }> } }> }>(`https://api.polyhaven.com/files/${encodeURIComponent(c.source_id)}`);
    const g = files.gltf?.['1k']?.gltf;
    if (!g) throw new HttpError(502, 'This library model has no glTF download.');
    const total = Object.values(g.include ?? {}).reduce((s, f) => s + (f.size || 0), 0);
    if (total > MAX_MODEL) throw new HttpError(502, 'This library model is larger than allowed.');
    const gltf = JSON.parse(new TextDecoder().decode(await libFetch(g.url, MAX_JSON)));
    const parts = new Map<string, Uint8Array>();
    for (const [rel, f] of Object.entries(g.include ?? {})) parts.set(rel, await libFetch(f.url, MAX_MODEL));
    const cut = await simplifyGlb(packGlb(gltf, parts), STORED_TRIS);
    row.model_path = await put('model.glb', cut.glb, 'model/gltf-binary', g.url);
    const [w, d, h] = (info?.dimensions ?? []).map((v) => Math.round(Number(v)));
    Object.assign(row, { width_mm: w || null, depth_mm: d || null, height_mm: h || null, polycount: cut.after, resolution: '1k' });
  }
  row.kept_files = kept;
  row.bytes = kept.reduce((s, f) => s + f.bytes, 0);
  const { data: made, error } = await admin.from('scene_library_assets').upsert(row, { onConflict: 'source,source_id,files_hash', ignoreDuplicates: true }).select('*').maybeSingle();
  if (error) throw new HttpError(500, `The library item could not be recorded: ${error.message}`);
  if (made) return { row: made, reused: false };
  const { data: again } = await admin.from('scene_library_assets').select('*').eq('source', c.source).eq('source_id', c.source_id).eq('files_hash', c.files_hash).single();
  return { row: again, reused: true };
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
  if (action !== 'search' && action !== 'use') throw new HttpError(400, 'action must be search or use');
  if (!isUuid(body.floor_plan_id)) throw new HttpError(400, 'floor_plan_id required');
  const t = body.target;
  if (!t || !['surface', 'finish', 'object', 'prop'].includes(t.kind)) throw new HttpError(400, 'target required');

  const { data: plan } = await admin.from('floor_plans').select('id, workspace_id').eq('id', body.floor_plan_id).maybeSingle();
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
  let kind: Kind; let category: string[]; let text = words; let hex: string | null = null;
  let existing: any = null; let object: any = null; let room: any = null;
  let refusal: string | null = null;

  const objectOf = async (id: unknown) => {
    if (!isUuid(id)) throw new HttpError(400, 'object_id required');
    const { data } = await admin.from('floor_plan_objects').select('id, floor_plan_id, room_id, kind, label, product_id, colour_hex, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, level_index, model_status')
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
    kind = 'model'; category = KIND_WORDS[object.kind] ?? [String(object.kind).replace(/_/g, ' ')];
    text ||= `${object.label} ${String(object.kind).replace(/_/g, ' ')}`;
    refusal = catalogueRefusal('object', { productId: null, objectHasCatalogueModel: catalogueModel });
  } else {
    if (!(t.prop in PROPS)) throw new HttpError(400, `prop must be one of ${Object.keys(PROPS).join(', ')}`);
    room = await roomOf(t.room_id);
    if (t.on_object_id) object = await objectOf(t.on_object_id);
    kind = 'model'; category = KIND_WORDS[t.prop]; text ||= category.join(' ');
  }
  if (refusal) throw new HttpError(409, refusal);

  const want = wantOf(kind, category, text, hex);
  const unreachable: string[] = [];
  const candidates = await search(admin, kind, want, unreachable);
  const auto = candidates.find((c) => c.fits) ?? null;
  const credit = kind === 'material' ? ['Poly Haven', 'ambientCG'] : ['Poly Haven'];
  if (action === 'search') return json({ success: true, kind, query: text, candidates, auto_pick: auto?.key ?? null, credit, unreachable });

  let chosen: Candidate | null = auto;
  if (body.pick?.source || body.pick?.source_id) {
    const key = `${body.pick.source}:${body.pick.source_id}`;
    chosen = candidates.find((c) => c.key === key) ?? null;
    if (!chosen && (body.pick.source === 'polyhaven' || body.pick.source === 'ambientcg') && /^[A-Za-z0-9_-]{1,80}$/.test(body.pick.source_id ?? '')) {
      chosen = { key, source: body.pick.source, source_id: body.pick.source_id!, label: body.pick.source_id!, thumbnail_url: null, license: LICENSE, authors: body.pick.source === 'ambientcg' ? ['ambientCG'] : [], score: 0, fits: false, colour: 'unknown', stored: false,
        source_url: body.pick.source === 'polyhaven' ? `https://polyhaven.com/a/${body.pick.source_id}` : `https://ambientcg.com/view?id=${body.pick.source_id}` };
    }
  }
  if (!chosen) {
    return json({ success: false, status: unreachable.length && !candidates.length ? 'library_unreachable' : 'no_match', kind, query: text, candidates, credit, unreachable, error: unreachable.length && !candidates.length ? `${unreachable.join(' and ')} could not be reached.` : kind === 'model' ? 'No library model clearly fits. Make it 3D from a photo instead.' : 'No library material clearly fits.' });
  }
  if (chosen.source === 'polyhaven' && !chosen.stored) {
    const ph = await polyHaven(kind);
    const own = ph[chosen.source_id];
    if (!own) throw new HttpError(404, 'That library item does not exist.');
    chosen.authors = Object.keys(own.authors ?? {}); chosen.thumbnail_url ??= own.thumbnail_url ?? null; chosen.label = own.name ?? chosen.label;
  }
  const { row: asset, reused } = await storeOnce(admin, kind, chosen);
  const picked = body.picked === 'agent' ? 'agent' : body.picked === 'user' ? 'user' : 'auto';
  let targetId = '';

  if (t.kind === 'surface') {
    const { data, error } = await admin.from('floor_plan_surfaces').upsert({
      floor_plan_id: plan.id, workspace_id: plan.workspace_id, room_id: room.id, surface: t.surface, wall_id: t.surface === 'wall' ? t.wall_id : null,
      zone_key: null, band_from_mm: null, band_to_mm: null, product_id: null, colour_hex: existing?.colour_hex ?? null, library_asset_id: asset.id,
    }, { onConflict: 'room_id,surface,wall_id,zone_key' }).select('id').single();
    if (error) throw new HttpError(500, error.message);
    targetId = data.id;
  } else if (t.kind === 'finish') {
    const { data, error } = await admin.from('floor_plan_object_finishes').upsert({
      floor_plan_id: plan.id, workspace_id: plan.workspace_id, object_id: object.id, slot: t.slot, product_id: null, colour_hex: existing?.colour_hex ?? null,
      decor_brand: null, decor_code: null, decor_name: null, decor_sheet_mm: null, library_asset_id: asset.id,
    }, { onConflict: 'object_id,slot' }).select('id').single();
    if (error) throw new HttpError(500, error.message);
    targetId = data.id;
  } else {
    if (!asset.model_path) throw new HttpError(500, 'The library model was not stored.');
    const model = { model_status: 'ready', model_storage_path: asset.model_path, model_error: null, model_finish: null, model_updated_at: new Date().toISOString(), library_asset_id: asset.id };
    if (t.kind === 'object') {
      const { error } = await admin.from('floor_plan_objects').update(model).eq('id', object.id).eq('floor_plan_id', plan.id);
      if (error) throw new HttpError(500, error.message);
      targetId = object.id;
    } else {
      const size = { width_mm: asset.width_mm ?? 300, depth_mm: asset.depth_mm ?? 300, height_mm: asset.height_mm ?? 300 };
      const seated = object && ['bed', 'sofa', 'armchair'].includes(object.kind);
      const pts = (room.outline ?? []) as number[][];
      const centre = pts.length ? [pts.reduce((s, p) => s + Number(p[0]), 0) / pts.length, pts.reduce((s, p) => s + Number(p[1]), 0) / pts.length] : [0, 0];
      const clampMm = (v: unknown, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : null);
      const along = object && seated ? (Number(object.depth_mm) / 2 - size.depth_mm / 2 - 60) * (t.prop === 'throw' ? -1 : 1) : 0;
      const deg = object ? (Number(object.rotation_deg) * Math.PI) / 180 : 0;
      const x = clampMm(t.x_mm, -1e6, 1e6) ?? (object ? Number(object.x_mm) + Math.sin(deg) * along : centre[0]);
      const y = clampMm(t.y_mm, -1e6, 1e6) ?? (object ? Number(object.y_mm) - Math.cos(deg) * along : centre[1]);
      const elevation = clampMm(t.elevation_mm, 0, 5000) ?? (object ? Math.round(Number(object.elevation_mm) + Number(object.height_mm) * (seated ? 0.55 : 1)) : 0);
      let colour: string | null = null;
      if (object && (t.prop === 'cushion' || t.prop === 'throw')) {
        const { data: inRoom } = await admin.from('floor_plan_objects').select('id, kind, colour_hex').eq('floor_plan_id', plan.id).eq('room_id', room.id).is('removed_at', null);
        const ids = ((inRoom ?? []) as any[]).map((o) => o.id);
        const { data: soft } = ids.length ? await admin.from('floor_plan_object_finishes').select('object_id, colour_hex').in('object_id', ids).in('slot', [...TEXTILE_SLOTS]) : { data: [] };
        const own = ((soft ?? []) as any[]).filter((f) => f.object_id === object.id).map((f) => f.colour_hex);
        const palette = [...((inRoom ?? []) as any[]).filter((o) => PALETTE_KINDS.includes(o.kind)).map((o) => o.colour_hex), ...((soft ?? []) as any[]).filter((f) => f.object_id !== object.id).map((f) => f.colour_hex)];
        colour = textileAccent(own[0] ?? object.colour_hex, palette);
      }
      const { data, error } = await admin.from('floor_plan_objects').insert({
        floor_plan_id: plan.id, workspace_id: plan.workspace_id, room_id: room.id, kind: t.prop === 'plant' ? 'plant' : 'other', label: PROPS[t.prop],
        product_id: null, x_mm: Math.round(x), y_mm: Math.round(y), rotation_deg: object ? Math.round(Number(object.rotation_deg)) : 0, ...size,
        elevation_mm: elevation, size_source: 'manual', colour_hex: colour, source: 'placed', level_index: object?.level_index ?? room.level_index ?? 0, ...model,
      }).select('id').single();
      if (error) throw new HttpError(500, error.message);
      targetId = data.id;
    }
  }
  await admin.from('scene_library_uses').insert({
    workspace_id: plan.workspace_id, floor_plan_id: plan.id, asset_id: asset.id, target_kind: t.kind, target_id: targetId,
    query: text, score: chosen.score, picked, created_by: uid,
  });
  return json({
    success: true, kind, target_kind: t.kind, target_id: targetId, credit,
    asset: { id: asset.id, label: asset.label, source: asset.source, source_id: asset.source_id, source_url: asset.source_url, license: asset.license, authors: asset.authors, bytes: asset.bytes, reused },
  });
}));
