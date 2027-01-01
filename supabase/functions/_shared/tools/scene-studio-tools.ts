const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { moduleGate } from './module-gate.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { callerDbClient } from '../caller-client.ts';
import { serviceClient } from '../supabase-client.ts';
import { fetchBinaryGuarded, fetchImageGuarded } from '../fetch-image.ts';
import { emitFlowEvent } from '../flow-events.ts';
import {
  BOUNDARY_DEFAULTS, GARDEN_OBJECT_KINDS, GARDEN_OBJECT_LABELS, GARDEN_OBJECT_SIZES, OUTDOOR_KINDS, OUTDOOR_KIND_LABELS, ROOF_SHAPES, ROOF_SHAPE_LABELS,
  SCENE_OBJECT_KINDS, SCENE_OBJECT_SLOTS, SCENE_SLOT_LABELS, STAIR_SHAPES, STAIR_SHAPE_LABELS, WALL_KIND_LABELS, canFindSimilar, madeColour, slotsForKind,
} from '../sceneReadSchema.generated.ts';
import { layoutFits, furnitureLayout, sameLayout, type PlacedItem } from '../sceneRoomLayout.generated.ts';
import { HOUSE_SIDES, facadeAreaM2, houseBounds, isBuildingWall, outdoorAreas, plotAround, roofPlan, boundaryAlong, zoneBeside } from '../sceneEnvelope.generated.ts';
import { levelAt, levelSummaries, nextLevelAbove, resolveLevels, riserCount, type PlanLevel } from '../sceneLevels.generated.ts';
import {
  KITCHEN_KINDS, KITCHEN_MODULE_TYPES, MODULE_LABELS, assemblyPiecesOf, autoLayout, drawingChecks, kitchenCompositionFromRoom, kitchenServices, placeRun, servicesNotOnPlan, runContext, runModulesOf, SERVICE_TRADES, spansBehind, unitStated, zoneOfKind,
  type KitchenLayout, type RoomComposition,
} from '../kitchenComposition.generated.ts';
import { CABINET_HARDWARE, CABINET_HARDWARE_OPTIONS } from '../cabinetHardware.generated.ts';
import { ROOM_STYLES, ROOM_STYLE_LABELS } from '../roomStyles.generated.ts';
import { CLIENT_LOOKS, CLIENT_LOOK_LABELS } from '../sceneClientLook.generated.ts';
import { dressFromLibrary, furnishScene } from './scene-furnish.ts';
import { cabinetAssemblies, DEFAULT_CONSTRUCTION, hingeBandsOfSchema, type BoardSlot } from '../cabinetPanels.generated.ts';

const MODULE_SLUG = 'scene-studio';
const BUCKET = 'generation-images';
const SCENE_COLUMNS = 'id, name, source_kind, extract_status, extract_error, extract_notes, created_at, updated_at';

async function houseOf(sb: any, sceneId: string) {
  const [{ data: scene, error }, levelRows, roomRows, wallRows, stairRows] = await Promise.all([
    sb.from('floor_plans').select(SCENE_COLUMNS + ', default_wall_height_mm').eq('id', sceneId).maybeSingle(),
    sb.from('floor_plan_levels').select('level_index, name, elevation_mm, height_mm').eq('floor_plan_id', sceneId),
    sb.from('floor_plan_rooms').select('id, name, outline, height_mm, level_index, floor_void').eq('floor_plan_id', sceneId).is('outdoor_kind', null),
    sb.from('floor_plan_walls').select('level_index').eq('floor_plan_id', sceneId),
    sb.from('floor_plan_objects').select('level_index, stair_shape, stair_to_level').eq('floor_plan_id', sceneId).eq('kind', 'stairs').is('removed_at', null),
  ]);
  const failed = [levelRows, roomRows, wallRows, stairRows].find((r) => r.error);
  if (error || failed) return { error: (error ?? failed.error).message as string };
  if (!scene) return { error: 'Scene not found.' };
  const rooms = ((roomRows.data ?? []) as any[]).map((r) => ({
    id: r.id as string, name: r.name as string, height_mm: r.height_mm == null ? null : Number(r.height_mm),
    level_index: Number(r.level_index ?? 0), floor_void: r.floor_void === true,
    outline: ((r.outline ?? []) as number[][]).map((p) => [Number(p[0]), Number(p[1])] as [number, number]),
  }));
  const stairs = (stairRows.data ?? []) as Array<{ level_index: number; stair_shape: string | null; stair_to_level: number | null }>;
  const levels = resolveLevels(
    ((levelRows.data ?? []) as any[]).map((l) => ({ id: null, level_index: Number(l.level_index), name: l.name, elevation_mm: Number(l.elevation_mm), height_mm: Number(l.height_mm) })),
    [...rooms.map((r) => r.level_index), ...((wallRows.data ?? []) as any[]).map((w) => Number(w.level_index ?? 0)), ...stairs.flatMap((o) => (o.stair_to_level == null ? [] : [o.stair_to_level]))],
    Number(scene.default_wall_height_mm ?? 2700),
  );
  return { scene, levels, rooms, stairs };
}

const extOf = (mime: string) => (mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg');

const MAX_PAGE_BYTES = 20_000_000;
const MAX_SHEETS = 6;

type KitchenRun = { id: string; label: string; kind: string; x_mm: number; y_mm: number; rotation_deg: number; width_mm: number; depth_mm: number; height_mm: number; elevation_mm: number; kitchen_layout: KitchenLayout | null };

async function kitchenRunsOf(sb: ReturnType<typeof callerDbClient>, sceneId: string): Promise<KitchenRun[]> {
  const { data, error } = await sb.from('floor_plan_objects').select('id, label, kind, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, kitchen_layout')
    .eq('floor_plan_id', sceneId).is('removed_at', null);
  if (error) throw new Error(`The kitchen could not be read: ${error.message}`);
  return ((data ?? []) as Array<Record<string, unknown>>).map((o) => ({
    id: String(o.id), label: String(o.label), kind: String(o.kind), kitchen_layout: (o.kitchen_layout as KitchenLayout | null) ?? null,
    x_mm: Number(o.x_mm) || 0, y_mm: Number(o.y_mm) || 0, rotation_deg: Number(o.rotation_deg) || 0, width_mm: Number(o.width_mm) || 0,
    depth_mm: Number(o.depth_mm) || 0, height_mm: Number(o.height_mm) || 0, elevation_mm: Number(o.elevation_mm) || 0,
  }));
}

function servicesReport(runs: KitchenRun[]) {
  const s = kitchenServices(runs);
  if (!s) return { out: {}, failed: 0 };
  const trade = (t: (typeof SERVICE_TRADES)[number]) => ({ drawing: s[t].title, points: s[t].points, failed_checks: s[t].failed, passed_checks: s[t].checks.filter((c) => c.ok).map((c) => c.rule) });
  const failed = s.electrical.failed.length + s.plumbing.failed.length;
  return {
    failed,
    out: {
      electrical: trade('electrical'), plumbing: trade('plumbing'),
      ...(failed ? { services_warning: 'Name every failing electrical and plumbing check to the person, per trade. A check about something nobody decided (fridge, hob, dishwasher, extractor) is a question to ask, not a fault to hide.' } : {}),
    },
  };
}

async function drawingPage(
  sb: ReturnType<typeof callerDbClient>, workspaceId: string, drawing: string, project: string | undefined, pages: number[],
): Promise<{ bytes: Uint8Array; project_id: string; label: string } | { error: string; drawings?: string[] }> {
  let q = sb.from('project_document_revisions')
    .select('id, rev_label, storage_bucket, storage_object_path, is_current, project_documents!inner(id, title, drawing_number, project_id, projects!inner(id, name, workspace_id))')
    .eq('project_documents.projects.workspace_id', workspaceId).not('storage_object_path', 'is', null).limit(200);
  if (/^[0-9a-f-]{36}$/i.test(drawing.trim())) q = q.eq('id', drawing.trim());
  const { data, error } = await q;
  if (error) return { error: error.message };
  type Rev = { id: string; rev_label: string | null; storage_bucket: string | null; storage_object_path: string; is_current: boolean | null; project_documents: { id: string; title: string | null; drawing_number: string | null; project_id: string; projects: { id: string; name: string } } };
  let revs = (data ?? []) as unknown as Rev[];
  if (project) {
    const p = project.trim().toLowerCase();
    revs = revs.filter((r) => r.project_documents.project_id === project.trim() || r.project_documents.projects.name.toLowerCase().includes(p));
  }
  const needle = drawing.trim().toLowerCase();
  const label = (r: Rev) => [r.project_documents.drawing_number, r.project_documents.title].filter(Boolean).join(' ') || 'Drawing';
  const hits = revs.filter((r) => r.id === drawing.trim() || label(r).toLowerCase().includes(needle));
  const current = hits.filter((r) => r.is_current !== false);
  const pick = (current.length ? current : hits);
  if (!pick.length) return { error: `No project drawing called "${drawing}".`, drawings: [...new Set(revs.filter((r) => r.is_current !== false).map(label))].slice(0, 30) };
  if (new Set(pick.map((r) => r.project_documents.id)).size > 1) return { error: 'More than one drawing matches; name one exactly.', drawings: [...new Set(pick.map(label))].slice(0, 30) };
  const rev = pick[0];
  const doc = rev.project_documents;
  if (rev.storage_bucket !== 'pdf-documents' || rev.storage_object_path.includes('..') || !rev.storage_object_path.startsWith(`project-docs/${doc.project_id}/${doc.id}/`)) {
    return { error: 'That drawing has no readable file.' };
  }
  const { data: file, error: dlErr } = await sb.storage.from('pdf-documents').download(rev.storage_object_path);
  if (dlErr || !file) return { error: `The drawing could not be read: ${dlErr?.message ?? 'no file'}` };
  const cut = await pdfPages(new Uint8Array(await file.arrayBuffer()), pages);
  if ('error' in cut) return cut;
  return { bytes: cut.bytes, project_id: doc.project_id, label: `${label(rev)}${cut.count > 1 ? ` p.${pages.join(',')}` : ''}` };
}

async function pdfPages(source: Uint8Array, pages: number[] | null): Promise<{ bytes: Uint8Array; count: number } | { error: string }> {
  const { PDFDocument } = await import('npm:pdf-lib@1.17.1');
  const src = await PDFDocument.load(source, { ignoreEncryption: true });
  const count = src.getPageCount();
  const wanted = pages ?? Array.from({ length: Math.min(count, MAX_SHEETS) }, (_, i) => i + 1);
  if (!pages && count > MAX_SHEETS) return { error: `The PDF has ${count} pages; pass pages with the plan pages (at most ${MAX_SHEETS}).` };
  if (wanted.some((p) => p < 1 || p > count)) return { error: `The drawing has ${count} ${count === 1 ? 'page' : 'pages'}; pass pages from 1 to ${count}.` };
  const out = await PDFDocument.create();
  for (const copied of await out.copyPages(src, wanted.map((p) => p - 1))) out.addPage(copied);
  const bytes = await out.save();
  if (bytes.byteLength > MAX_PAGE_BYTES) return { error: 'Those pages are too large to read together; read fewer pages, or export each plan as an image and attach them.' };
  return { bytes, count };
}

async function sheetsToPdf(images: Array<{ bytes: Uint8Array; mimeType: string }>): Promise<Uint8Array | { error: string }> {
  const { PDFDocument } = await import('npm:pdf-lib@1.17.1');
  const doc = await PDFDocument.create();
  for (const img of images) {
    if (img.mimeType !== 'image/png' && img.mimeType !== 'image/jpeg') return { error: 'Several plans are read together only as PNG or JPEG images.' };
    const embedded = img.mimeType === 'image/png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    doc.addPage([embedded.width, embedded.height]).drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
  }
  const bytes = await doc.save();
  return bytes.byteLength > MAX_PAGE_BYTES ? { error: 'Those images are too large to read together; send fewer or smaller ones.' } : bytes;
}

type CatalogueHit = { id: string; name: string; colour_name: string | null };

async function catalogueProduct(sb: ReturnType<typeof callerDbClient>, workspaceId: string, product: string, colour: string | undefined): Promise<CatalogueHit | { error: string; [k: string]: unknown }> {
  const isId = /^[0-9a-f-]{36}$/i.test(product.trim());
  const q = sb.from('products').select('id, name, metadata').eq('workspace_id', workspaceId).limit(10);
  const { data: found, error } = isId ? await q.eq('id', product.trim()) : await q.ilike('name', `%${product.trim().replace(/[%_,()]/g, ' ')}%`);
  if (error) return { error: `The catalogue could not be read: ${error.message}` };
  const list = (found ?? []) as Array<{ id: string; name: string; metadata: Record<string, unknown> | null }>;
  const hit = list.find((p) => p.name.toLowerCase() === product.trim().toLowerCase()) ?? list[0] ?? null;
  if (!hit) return { error: `No product called "${product}" in this workspace's catalogue.` };
  if (list.length > 1 && hit.name.toLowerCase() !== product.trim().toLowerCase()) return { error: 'More than one product matches; name one exactly.', matches: list.map((p) => p.name) };
  const options = (Array.isArray(hit.metadata?.colour_options) ? hit.metadata!.colour_options : []) as Array<{ hex?: string; name?: string }>;
  const option = colour ? options.find((o) => (o.hex ?? '').toLowerCase() === colour.toLowerCase()) : undefined;
  if (colour && !option) return { error: `${hit.name} is not sold in ${colour}.`, colourways: options.map((o) => ({ name: o.name, hex: o.hex })) };
  return { id: hit.id, name: hit.name, colour_name: option?.name ?? null };
}

/** A part of an object takes only products from the categories that part is made of (scene_slot_categories): no wall panel as a cabinet front. */
async function slotRefusal(sb: ReturnType<typeof callerDbClient>, productId: string, slot: string): Promise<string | null> {
  const [{ data: p }, { data: cats }] = await Promise.all([
    sb.from('products').select('name, material_categories(category_key, name)').eq('id', productId).maybeSingle(),
    sb.from('scene_slot_categories').select('category_key').eq('slot', slot),
  ]);
  const cat = (p as { material_categories?: { category_key?: string; name?: string } | null } | null)?.material_categories;
  if (!cats?.length || (cat?.category_key && cats.some((c) => (c as { category_key: string }).category_key === cat.category_key))) return null;
  return `${(p as { name?: string } | null)?.name ?? 'This product'} is ${cat?.name ? `a ${cat.name} product` : 'not filed in a category'}, which is not used for ${slot}. Pick a product from: ${cats.map((c) => (c as { category_key: string }).category_key.replace(/_/g, ' ')).join(', ')}.`;
}

const called = <T,>(list: T[], q: string, name: (x: T) => string): T | undefined => {
  const needle = q.trim().toLowerCase();
  return list.find((x) => name(x).toLowerCase() === needle) ?? list.find((x) => name(x).toLowerCase().includes(needle));
};

const CHOICE_ACTIONS: ReadonlySet<string> = new Set(['choices', 'offer_choice', 'offer_layout', 'withdraw_choice', 'accept_choices']);

const isGeneratedImage = (url: string) => /\/generation-images\/(gemini\/|u\/[^/]+\/sessions\/[^/]+\/gen\/)/.test(url);

async function creditsOf(sb: ReturnType<typeof callerDbClient>, key: 'object-3d-described' | 'surface-texture'): Promise<number | null> {
  const { data } = await sb.from('ai_model_pricing').select('credits').eq('model_key', key).eq('is_active', true).maybeSingle();
  const v = Number((data as { credits?: number } | null)?.credits);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

async function make3dCredits(sb: ReturnType<typeof callerDbClient>): Promise<number | null> {
  const { data } = await sb.from('ai_model_pricing').select('credits').eq('model_key', 'object-3d').eq('is_active', true).maybeSingle();
  const v = Number((data as { credits?: number } | null)?.credits);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

export const createManageScenesTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
  uploads: string[] = [],
) => tool(
  async ({ action, storey, stair_shape, image_url, kind, name, scene_id: sceneIdArg, object, mode, room, area, part, product, colour, project, fronts, handles, room_style, look, blueprint, units, seating_cm, sun_hour, night, note, hide, line, series, option_name, price_delta, recipient_email, recipient_name, confirm, style, style_reference_url, drawing, page, pages, image_urls, rerender, video_model: mode_model, roof_shape, pitch_deg, overhang_m, zone_kind, side, depth_m, margin_m, fence_kind, plant, quote, answer_id, brief }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    if (!userId || !jwt) return JSON.stringify({ success: false, error: 'Scene Studio needs a signed-in user.' });
    const sb = callerDbClient(jwt, userId, workspaceId);

    if (action === 'list') {
      const { data, error } = await sb.from('floor_plans').select(SCENE_COLUMNS)
        .eq('workspace_id', workspaceId).order('updated_at', { ascending: false }).limit(20);
      if (error) return JSON.stringify({ success: false, error: error.message });
      const scenes = data ?? [];
      onChunk?.({ type: 'scene_studio_scenes', scenes, timestamp: Date.now() });
      return JSON.stringify({ success: true, count: scenes.length, scenes });
    }

    let scene_id = sceneIdArg;
    if (!scene_id && name?.trim() && action !== 'create') {
      const wanted = name.trim().toLowerCase();
      const { data: hits, error: findError } = await sb.from('floor_plans').select('id, name')
        .eq('workspace_id', workspaceId).ilike('name', `%${name.trim().replace(/[%_,()]/g, ' ')}%`).order('updated_at', { ascending: false }).limit(6);
      if (findError) return JSON.stringify({ success: false, error: findError.message });
      const list = (hits ?? []) as Array<{ id: string; name: string }>;
      const pick = list.find((h) => (h.name ?? '').trim().toLowerCase() === wanted) ?? (list.length === 1 ? list[0] : null);
      if (!pick) {
        return JSON.stringify(list.length
          ? { success: false, error: `More than one 3D room matches "${name}". Ask which one.`, matches: list }
          : { success: false, error: `No 3D room called "${name}". List the scenes to see their names.` });
      }
      scene_id = pick.id;
    }

    if (action === 'furnish') {
      if (!scene_id || !brief?.trim()) return JSON.stringify({ success: false, error: 'furnish needs the 3D room (scene_id or name) and the brief.' });
      const out = await furnishScene(sb, userId, workspaceId, scene_id, brief, room);
      if ('error' in out) return JSON.stringify({ success: false, error: out.error });
      const dressed = await dressFromLibrary(jwt, scene_id, out.placed);
      const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...(scene as Record<string, unknown>), intent: { mode: 'view', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true, room_style: out.style ? ROOM_STYLE_LABELS[out.style] : null, placed: out.placed.map((p) => `${p.label} (${p.space})`), credits_used: out.credits_used,
        corrected_by_checker: out.fixes, still_wrong: out.problems, asked_designer_again: out.revised,
        problems_as_proposed: out.checks.proposed, problems_as_placed: out.checks.placed, ...dressed,
        message: `${out.placed.length} pieces stand in the room at estimated sizes. Say what the checker corrected in a line, and name every item in still_wrong. `
          + 'Pieces in drawn_shapes have no library model: offer to make one 3D (paid, the user confirms) or to place a catalogue product instead.',
      });
    }

    if (action === 'storeys' || action === 'add_storey' || action === 'add_stairs') {
      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs scene_id (list the scenes first).` });
      const house = await houseOf(sb, scene_id);
      if ('error' in house) return JSON.stringify({ success: false, error: house.error });
      const { scene, levels, rooms } = house;
      const pickStorey = (q: string | undefined): PlanLevel | null => {
        if (!q?.trim()) return null;
        const needle = q.trim().toLowerCase();
        return levels.find((l) => l.name.toLowerCase() === needle) ?? levels.find((l) => l.name.toLowerCase().includes(needle)) ?? null;
      };
      if (action === 'add_storey') {
        const next = nextLevelAbove(levels, scene.default_wall_height_mm);
        const below = rooms.filter((r) => r.level_index === next.level_index - 1);
        const pts = (below.length ? below : rooms).flatMap((r) => r.outline);
        if (!pts.length) return JSON.stringify({ success: false, error: 'This 3D room has no spaces yet to build a storey over.' });
        const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
        const outline = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)], [Math.min(...xs), Math.max(...ys)]];
        const level = { ...next, name: storey?.trim().slice(0, 60) || next.name };
        const { error } = await sb.rpc('add_scene_level', {
          p_floor_plan_id: scene_id,
          p_levels: [...levels, level].map((l) => ({ level_index: l.level_index, name: l.name, elevation_mm: l.elevation_mm, height_mm: l.height_mm })),
          p_shell: { level_index: level.level_index, name: level.name, outline },
        });
        if (error) return JSON.stringify({ success: false, error: error.message });
        onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: null, level: level.level_index, nonce: Date.now() } }, timestamp: Date.now() });
        return JSON.stringify({ success: true, storey: level, message: `${level.name} is on top, ${(level.elevation_mm / 1000).toFixed(2)} m above the ground floor, as one open space over the storey below. Add stairs to reach it; its spaces and walls are edited like any other.` });
      }
      if (action === 'add_stairs') {
        if (levels.length < 2) return JSON.stringify({ success: false, error: 'This 3D room has one storey; add a storey first.' });
        const fromLevel = pickStorey(storey) ?? levels[0];
        const up = levels.find((l) => l.level_index > fromLevel.level_index);
        if (!up) return JSON.stringify({ success: false, error: `${fromLevel.name} is the top storey; stairs start on the storey below the one they lead to.` });
        const host = (room ? rooms.find((r) => r.level_index === fromLevel.level_index && r.name.toLowerCase().includes(room.trim().toLowerCase())) : null)
          ?? rooms.find((r) => r.level_index === fromLevel.level_index && !r.floor_void);
        if (!host) return JSON.stringify({ success: false, error: `${fromLevel.name} has no space to stand the stairs in.`, spaces: rooms.filter((r) => r.level_index === fromLevel.level_index).map((r) => r.name) });
        const xs = host.outline.map((p) => p[0]); const ys = host.outline.map((p) => p[1]);
        const rise = Math.abs(up.elevation_mm - fromLevel.elevation_mm);
        const shape = stair_shape ?? 'straight';
        const { data: created, error } = await sb.from('floor_plan_objects').insert({
          floor_plan_id: scene_id, room_id: host.id, kind: 'stairs', label: 'Stairs', level_index: fromLevel.level_index,
          stair_shape: shape, stair_to_level: up.level_index, stair_going_mm: 250,
          x_mm: Math.round((Math.min(...xs) + Math.max(...xs)) / 2), y_mm: Math.round((Math.min(...ys) + Math.max(...ys)) / 2), rotation_deg: 0,
          width_mm: 900, depth_mm: riserCount(rise) * 250, height_mm: rise, elevation_mm: 0, size_source: 'manual', source: 'placed',
        }).select('id').single();
        if (error || !created) return JSON.stringify({ success: false, error: error?.message ?? 'The stairs could not be added.' });
        onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: created.id, room_id: host.id, level: up.level_index, nonce: Date.now() } }, timestamp: Date.now() });
        return JSON.stringify({
          success: true,
          stairs: { shape: STAIR_SHAPE_LABELS[shape], from: fromLevel.name, to: up.name, risers: riserCount(rise), riser_mm: Math.round(rise / riserCount(rise)), in: host.name },
          message: `${STAIR_SHAPE_LABELS[shape]} stairs from ${fromLevel.name} to ${up.name} stand in ${host.name}, selected on the canvas: the person drags them into place and sets width and going in the side panel. The slab above opens over them and walk mode climbs them.`,
        });
      }
      const summary = levelSummaries(levels, rooms).map((x) => ({
        storey: x.level.name, floor_level_m: x.level.elevation_mm / 1000, ceiling_m: x.ceilingM, interior_m2: Math.round(x.areaM2 * 10) / 10,
        spaces: rooms.filter((r) => r.level_index === x.level.level_index).map((r) => (r.floor_void ? `${r.name} (open to below)` : r.name)),
        ...(x.openToBelowM2 ? { open_to_below_m2: Math.round(x.openToBelowM2 * 10) / 10 } : {}),
      }));
      const stairs = house.stairs.map((o) => ({ from: levelAt(levels, o.level_index).name, to: o.stair_to_level == null ? null : levelAt(levels, o.stair_to_level).name, shape: o.stair_shape ? STAIR_SHAPE_LABELS[o.stair_shape as keyof typeof STAIR_SHAPE_LABELS] : 'read from the picture' }));
      return JSON.stringify({ success: true, storeys: summary, stairs, interior_m2: Math.round(summary.reduce((s2, x) => s2 + x.interior_m2, 0) * 10) / 10 });
    }

    const OUTSIDE_ACTIONS = ['outside', 'set_roof', 'set_facade', 'set_plot', 'add_zone', 'add_fence', 'add_plant'];
    if (OUTSIDE_ACTIONS.includes(action)) {
      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs scene_id (list the scenes first).` });
      const house = await houseOf(sb, scene_id);
      if ('error' in house) return JSON.stringify({ success: false, error: house.error });
      const { scene, levels } = house;
      const [roomQ, wallQ, openQ, roofQ, facadeQ, plotQ] = await Promise.all([
        sb.from('floor_plan_rooms').select('id, name, outline, height_mm, level_index, floor_void, outdoor_kind').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_walls').select('id, x1_mm, y1_mm, x2_mm, y2_mm, thickness_mm, height_mm, level_index, wall_kind').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_openings').select('wall_id, kind, offset_mm, width_mm, sill_mm, head_mm').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_roofs').select('level_index, shape, pitch_deg, overhang_mm, ridge_axis, parapet_mm, outline, product_id, colour_hex').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_facades').select('wall_id, product_id, colour_hex').eq('floor_plan_id', scene_id),
        sb.from('floor_plans').select('site_outline').eq('id', scene_id).maybeSingle(),
      ]);
      const failed = [roomQ, wallQ, openQ, roofQ, facadeQ, plotQ].find((r) => r.error);
      if (failed) return JSON.stringify({ success: false, error: failed.error?.message ?? 'The outside could not be read.' });
      const num = (v: unknown) => Number(v ?? 0);
      const rooms = ((roomQ.data ?? []) as any[]).map((r) => ({ ...r, level_index: num(r.level_index), outline: ((r.outline ?? []) as number[][]).map((p) => [num(p[0]), num(p[1])] as [number, number]) }));
      const walls = ((wallQ.data ?? []) as any[]).map((w) => ({ ...w, level_index: num(w.level_index), x1_mm: num(w.x1_mm), y1_mm: num(w.y1_mm), x2_mm: num(w.x2_mm), y2_mm: num(w.y2_mm), thickness_mm: num(w.thickness_mm), height_mm: w.height_mm == null ? null : num(w.height_mm) }));
      const openings = ((openQ.data ?? []) as any[]).map((o) => ({ ...o, offset_mm: num(o.offset_mm), width_mm: num(o.width_mm), sill_mm: num(o.sill_mm), head_mm: num(o.head_mm) }));
      const roofs = ((roofQ.data ?? []) as any[]).map((r) => ({ ...r, level_index: num(r.level_index), pitch_deg: num(r.pitch_deg), overhang_mm: num(r.overhang_mm), parapet_mm: num(r.parapet_mm) }));
      const plot = (plotQ.data?.site_outline ?? null) as Array<[number, number]> | null;
      if (!houseBounds(rooms, walls)) return JSON.stringify({ success: false, error: 'This 3D room has no building on the ground floor yet; the outside is laid around it.' });
      const show = (extra: Record<string, unknown> = {}) => onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: null, level: 'all', exterior: true, nonce: Date.now(), ...extra } }, timestamp: Date.now() });
      const findProduct = async (): Promise<{ id: string; name: string } | string | null> => {
        if (!product) return null;
        const q = sb.from('products').select('id, name').eq('workspace_id', workspaceId).limit(10);
        const isId = /^[0-9a-f-]{36}$/i.test(product.trim());
        const { data: found, error } = isId ? await q.eq('id', product.trim()) : await q.ilike('name', `%${product.trim().replace(/[%_,()]/g, ' ')}%`);
        if (error) return `The catalogue could not be read: ${error.message}`;
        const list = (found ?? []) as Array<{ id: string; name: string }>;
        const hit = list.find((p) => p.name.toLowerCase() === product.trim().toLowerCase()) ?? (list.length === 1 ? list[0] : null);
        if (!hit) return list.length ? `More than one product matches "${product}"; name one exactly: ${list.map((p) => p.name).join(', ')}.` : `No product called "${product}" in this workspace's catalogue.`;
        return hit;
      };
      const report = () => {
        const roofList = roofs.flatMap((r) => {
          const plan = roofPlan(r, levels, rooms);
          return plan ? [{ over: levelAt(levels, r.level_index).name, shape: ROOF_SHAPE_LABELS[r.shape as keyof typeof ROOF_SHAPE_LABELS], pitch_deg: r.pitch_deg, plan_m2: Math.round(plan.planAreaM2 * 10) / 10, roofing_m2: Math.round(plan.slopeAreaM2 * 10) / 10, ridge_m: Math.round(plan.riseMm / 10) / 100 }] : [];
        });
        return {
          roofs: roofList,
          outside_walls_m2: Math.round(facadeAreaM2(walls, openings, rooms, levels) * 10) / 10,
          garden: outdoorAreas(rooms).map((a) => ({ kind: OUTDOOR_KIND_LABELS[a.kind as keyof typeof OUTDOOR_KIND_LABELS] ?? a.kind, m2: Math.round(a.areaM2 * 10) / 10, zones: a.zones })),
          boundaries: Object.entries(walls.filter((w) => !isBuildingWall(w)).reduce((acc: Record<string, number>, w) => {
            acc[w.wall_kind] = (acc[w.wall_kind] ?? 0) + Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm) / 1000; return acc;
          }, {})).map(([k, m]) => ({ kind: WALL_KIND_LABELS[k as keyof typeof WALL_KIND_LABELS] ?? k, m: Math.round(m * 10) / 10 })),
          gates: openings.filter((o) => o.kind === 'gate').length,
          plot_drawn: !!plot,
        };
      };
      if (action === 'outside') return JSON.stringify({ success: true, ...report() });
      if (action === 'set_roof') {
        const target = storey?.trim()
          ? levels.find((l) => l.name.toLowerCase().includes(storey.trim().toLowerCase()))
          : [...levels].reverse().find((l) => roofPlan({ level_index: l.level_index, shape: 'flat', pitch_deg: 0, overhang_mm: 0, ridge_axis: null, parapet_mm: 0, outline: null }, levels, rooms));
        if (!target) return JSON.stringify({ success: false, error: storey ? `No storey called "${storey}".` : 'No storey has open sky above it to roof.', storeys: levels.map((l) => l.name) });
        const found = await findProduct();
        if (typeof found === 'string') return JSON.stringify({ success: false, error: found });
        const prev = roofs.find((r) => r.level_index === target.level_index);
        const shape = roof_shape ?? prev?.shape ?? 'gable';
        const row: Record<string, unknown> = {
          floor_plan_id: scene_id, level_index: target.level_index, shape,
          pitch_deg: Math.min(60, Math.max(0, pitch_deg ?? ((shape !== 'flat' && prev?.pitch_deg) || (shape === 'flat' ? 0 : shape === 'shed' ? 15 : 30)))),
          overhang_mm: Math.round(Math.min(1.5, Math.max(0, overhang_m ?? (prev ? prev.overhang_mm / 1000 : 0.4))) * 1000),
        };
        if (found) { row.product_id = found.id; row.colour_hex = null; } else if (colour) row.colour_hex = colour.toLowerCase();
        const { error } = await sb.from('floor_plan_roofs').upsert(row, { onConflict: 'floor_plan_id,level_index' });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const plan = roofPlan({ ...row, ridge_axis: prev?.ridge_axis ?? null, parapet_mm: prev?.parapet_mm ?? 0, outline: null } as any, levels, rooms);
        show();
        return JSON.stringify({ success: true, roof: { over: target.name, shape: ROOF_SHAPE_LABELS[shape as keyof typeof ROOF_SHAPE_LABELS], pitch_deg: row.pitch_deg, roofing_m2: plan ? Math.round(plan.slopeAreaM2 * 10) / 10 : null, finish: found?.name ?? colour ?? null }, message: `The roof over ${target.name} is on, shown from outside; Open roof lifts it off.` });
      }
      if (action === 'set_facade') {
        const found = await findProduct();
        if (typeof found === 'string') return JSON.stringify({ success: false, error: found });
        if (!found && !colour) return JSON.stringify({ success: false, error: 'set_facade needs a catalogue product (cladding, brick, stone, render) or a colour for a painted render.' });
        const { error } = await sb.from('floor_plan_facades').upsert({ floor_plan_id: scene_id, wall_id: null, product_id: found?.id ?? null, colour_hex: found ? null : colour!.toLowerCase() }, { onConflict: 'floor_plan_id,wall_id' });
        if (error) return JSON.stringify({ success: false, error: error.message });
        show();
        return JSON.stringify({ success: true, finish: found?.name ?? colour, outside_walls_m2: report().outside_walls_m2, message: `Every outside wall now shows ${found?.name ?? colour}, net of its doors and windows.` });
      }
      if (action === 'set_plot') {
        const outline = plotAround(rooms, walls, Math.round((margin_m ?? 5) * 1000));
        const { error } = await sb.from('floor_plans').update({ site_outline: outline }).eq('id', scene_id);
        if (error) return JSON.stringify({ success: false, error: error.message });
        show();
        return JSON.stringify({ success: true, margin_m: margin_m ?? 5, message: `The plot runs ${margin_m ?? 5} m clear of the house on every side. A fence or hedge can now run round it.` });
      }
      if (action === 'add_zone') {
        const kindOf = zone_kind ?? 'terrace';
        const outline = zoneBeside(rooms, walls, side ?? 'front', Math.round((depth_m ?? 3) * 1000));
        if (!outline) return JSON.stringify({ success: false, error: 'The zone could not be placed beside the house.' });
        const label = name?.trim().slice(0, 80) || OUTDOOR_KIND_LABELS[kindOf];
        const { error } = await sb.from('floor_plan_rooms').insert({ floor_plan_id: scene_id, name: label, room_type: 'outdoor', outdoor_kind: kindOf, level_index: 0, outline: outline.map(([x, y]) => [Math.round(x), Math.round(y)]) });
        if (error) return JSON.stringify({ success: false, error: error.message });
        show();
        const [[ax, ay], , [bx, by]] = outline;
        return JSON.stringify({ success: true, zone: { name: label, kind: OUTDOOR_KIND_LABELS[kindOf], side: side ?? 'front', m2: Math.round(Math.abs((bx - ax) * (by - ay)) / 1e5) / 10 }, message: `${label} is laid along the ${side ?? 'front'} of the house; its floor is finished like any space.` });
      }
      if (action === 'add_fence') {
        if (!plot) return JSON.stringify({ success: false, error: 'Draw the plot first (set_plot); the fence runs round it.' });
        const kindOf = fence_kind ?? 'fence';
        const up = boundaryAlong(plot, walls);
        if (up) return JSON.stringify({ success: false, error: `A ${WALL_KIND_LABELS[up as keyof typeof WALL_KIND_LABELS].toLowerCase()} already runs along this plot. It is changed or removed in Roof & garden.` });
        const d = BOUNDARY_DEFAULTS[kindOf];
        const rows = plot.map((a, i) => { const b = plot[(i + 1) % plot.length]; return { floor_plan_id: scene_id, x1_mm: Math.round(a[0]), y1_mm: Math.round(a[1]), x2_mm: Math.round(b[0]), y2_mm: Math.round(b[1]), thickness_mm: d.thickness_mm, height_mm: d.height_mm, wall_kind: kindOf, level_index: 0, source: 'manual' }; });
        const { data: made, error } = await sb.from('floor_plan_walls').insert(rows).select('id, x1_mm, y1_mm, x2_mm, y2_mm');
        if (error) return JSON.stringify({ success: false, error: error.message });
        const front = ((made ?? []) as any[]).sort((p, q) => Math.max(q.y1_mm, q.y2_mm) - Math.max(p.y1_mm, p.y2_mm))[0];
        if (kindOf !== 'hedge' && front) {
          const len = Math.hypot(front.x2_mm - front.x1_mm, front.y2_mm - front.y1_mm);
          const { error: gateErr } = await sb.from('floor_plan_openings').insert({ floor_plan_id: scene_id, wall_id: front.id, kind: 'gate', offset_mm: Math.round((len - 1000) / 2), width_mm: 1000, sill_mm: 0, head_mm: d.height_mm });
          if (gateErr) return JSON.stringify({ success: false, error: `The ${WALL_KIND_LABELS[kindOf].toLowerCase()} is up but the gate could not be added: ${gateErr.message}` });
        }
        show();
        const total = rows.reduce((t, r) => t + Math.hypot(r.x2_mm - r.x1_mm, r.y2_mm - r.y1_mm), 0) / 1000;
        return JSON.stringify({ success: true, boundary: { kind: WALL_KIND_LABELS[kindOf], length_m: Math.round(total * 10) / 10, height_m: d.height_mm / 1000, gate: kindOf !== 'hedge' }, message: `A ${WALL_KIND_LABELS[kindOf].toLowerCase()} runs ${total.toFixed(1)} m round the plot${kindOf !== 'hedge' ? ', with a gate at the front' : ''}.` });
      }
      if (action === 'add_plant') {
        const { data: models } = await sb.from('scene_models').select('kind, label, words, width_mm, depth_mm, height_mm').eq('is_active', true);
        const lib = (models ?? []) as Array<{ kind: string; label: string; words: string[]; width_mm: number; depth_mm: number; height_mm: number }>;
        const needle = (plant ?? '').trim().toLowerCase();
        const model = needle ? lib.find((m) => m.label.toLowerCase() === needle) ?? lib.find((m) => m.label.toLowerCase().includes(needle) || m.words.some((w) => needle.includes(w.toLowerCase()))) : null;
        const kindOf = model?.kind ?? (GARDEN_OBJECT_KINDS as readonly string[]).find((k) => needle.includes(k.replace('_', ' '))) ?? null;
        if (!kindOf) return JSON.stringify({ success: false, error: `"${plant ?? ''}" is not in the plant and garden library.`, library: [...lib.map((m) => m.label), ...GARDEN_OBJECT_KINDS.map((k) => GARDEN_OBJECT_LABELS[k])] });
        const size = model ? { width_mm: model.width_mm, depth_mm: model.depth_mm, height_mm: model.height_mm } : GARDEN_OBJECT_SIZES[kindOf as keyof typeof GARDEN_OBJECT_SIZES];
        const zone = rooms.find((r) => r.outdoor_kind && r.level_index === 0 && (room ? r.name.toLowerCase().includes(room.trim().toLowerCase()) : ['lawn', 'planting'].includes(r.outdoor_kind)))
          ?? rooms.find((r) => r.outdoor_kind && r.level_index === 0);
        const b = houseBounds(rooms, walls)!;
        const at = zone ? zone.outline.reduce((acc: number[], p: number[]) => [acc[0] + p[0] / zone.outline.length, acc[1] + p[1] / zone.outline.length], [0, 0]) : [(b.x0 + b.x1) / 2, b.y1 + 1500 + size.depth_mm / 2];
        const label = model?.label ?? GARDEN_OBJECT_LABELS[kindOf as keyof typeof GARDEN_OBJECT_LABELS];
        const { data: created, error } = await sb.from('floor_plan_objects').insert({
          floor_plan_id: scene_id, room_id: zone?.id ?? null, kind: kindOf, label, level_index: 0, x_mm: Math.round(at[0]), y_mm: Math.round(at[1]), rotation_deg: 0,
          ...size, elevation_mm: 0, size_source: 'estimated', source: 'placed',
        }).select('id').single();
        if (error || !created) return JSON.stringify({ success: false, error: error?.message ?? 'The plant could not be added.' });
        show({ object_id: created.id });
        return JSON.stringify({ success: true, placed: { label, in: zone?.name ?? 'in front of the house', height_m: size.height_mm / 1000 }, message: `${label} stands ${zone ? `in ${zone.name}` : 'in front of the house'}, selected: the person drags it into place.` });
      }
    }

    if (action === 'open') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'open needs scene_id (list the scenes first).' });
      const { data: scene, error } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      let target: { id: string; label: string } | null = null;
      if (object) {
        const { data: objs } = await sb.from('floor_plan_objects').select('id, label, kind, product_id')
          .eq('floor_plan_id', scene_id).is('removed_at', null);
        const list = (objs ?? []) as Array<{ id: string; label: string; kind: string; product_id: string | null }>;
        const needle = object.trim().toLowerCase();
        const found = list.find((o) => o.label.toLowerCase() === needle)
          ?? list.find((o) => o.label.toLowerCase().includes(needle) || o.kind.replace(/_/g, ' ').includes(needle));
        if (!found) {
          return JSON.stringify({ success: false, error: `No object called "${object}" in this room.`, objects: list.map((o) => o.label).slice(0, 30) });
        }
        if (mode === 'find_similar' && !canFindSimilar(found)) {
          return JSON.stringify({ success: false, error: `${found.label} cannot be searched for: it is a catalogue product already, or it is built in.` });
        }
        target = { id: found.id, label: found.label };
      }
      let roomId: string | null = null;
      if (room) {
        const { data: rooms } = await sb.from('floor_plan_rooms').select('id, name').eq('floor_plan_id', scene_id);
        const list = (rooms ?? []) as Array<{ id: string; name: string }>;
        const needle = room.trim().toLowerCase();
        const hit = list.find((r) => r.name.toLowerCase() === needle) ?? list.find((r) => r.name.toLowerCase().includes(needle));
        if (!hit) return JSON.stringify({ success: false, error: `No space called "${room}" in this 3D room.`, spaces: list.map((r) => r.name) });
        roomId = hit.id;
      }
      let level: number | 'all' | undefined;
      if (storey?.trim()) {
        const house = await houseOf(sb, scene_id);
        if ('error' in house) return JSON.stringify({ success: false, error: house.error });
        const needle = storey.trim().toLowerCase();
        const hit = /whole|all|exterior|outside/.test(needle) ? 'all' : (house.levels.find((l) => l.name.toLowerCase() === needle) ?? house.levels.find((l) => l.name.toLowerCase().includes(needle)))?.level_index;
        if (hit === undefined) return JSON.stringify({ success: false, error: `No storey called "${storey}".`, storeys: house.levels.map((l) => l.name) });
        level = hit;
      }
      const intent = { mode: mode === 'exterior' ? 'view' : (mode ?? 'view'), ...(mode === 'exterior' ? { exterior: true, level: 'all' } : {}), object_id: target?.id ?? null, room_id: roomId, ...(level !== undefined ? { level } : {}), ...(fronts ? { fronts } : {}), ...(sun_hour != null ? { sun_hour } : {}), ...(night ? { night: true } : {}), nonce: Date.now() };
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent }, timestamp: Date.now() });
      const price = mode === 'make_3d' ? await make3dCredits(sb) : null;
      const next = mode === 'make_3d'
        ? `${target?.label ?? 'The object'} is selected in the room; the user presses "Make 3D${price ? ` (${price} credits)` : ''}" to confirm.`
        : mode === 'find_similar' ? `${target?.label ?? 'The object'} is selected. Under Find Something Similar the user searches for a photo (1 credit) or uploads one, picks it, and presses Make 3D; the model takes its shape from the photo and its colours from the room.`
        : mode === 'plan' ? 'The 2D floor plan is open: walls, doors and windows, rooms with their areas, furniture, scale bar and legend. The person pans, zooms, clicks anything to inspect it, switches storey, exports a PDF, or switches back to 3D.'
        : mode === 'walk' ? 'The room is open in walk mode: WASD or arrows, drag to look, click the floor to go there.'
          : mode === 'tour' ? 'The tour is playing: the camera visits each space in turn, then returns to the whole home. A click on the room stops it.'
            : mode === 'drawings' ? 'The kitchen drawings are open: floor plan with dimensions, an elevation per wall, the electrical and the plumbing drawings and the cut list; Print is in the dialog.' : 'The room is open on the canvas.';
      const services = mode === 'drawings' ? servicesReport(await kitchenRunsOf(sb, scene_id)).out : {};
      return JSON.stringify({ success: true, scene_id, object: target, mode: intent.mode, ...services, message: next });
    }

    if (action === 'callout') {
      if (!scene_id || !object) return JSON.stringify({ success: false, error: 'callout needs scene_id and the object to label.' });
      const { data: objs, error: objErr } = await sb.from('floor_plan_objects').select('id, label, kind').eq('floor_plan_id', scene_id).is('removed_at', null);
      if (objErr) return JSON.stringify({ success: false, error: objErr.message });
      const list = (objs ?? []) as Array<{ id: string; label: string; kind: string }>;
      const needle = object.trim().toLowerCase();
      const found = list.find((o) => o.label.toLowerCase() === needle)
        ?? list.find((o) => o.label.toLowerCase().includes(needle) || o.kind.replace(/_/g, ' ').includes(needle));
      if (!found) return JSON.stringify({ success: false, error: `No object called "${object}" in this room.`, objects: list.map((o) => o.label).slice(0, 30) });
      const row = hide ? { callout: false } : { callout: true, callout_note: note?.trim().slice(0, 80) || null };
      const { error: upErr } = await sb.from('floor_plan_objects').update(row).eq('id', found.id);
      if (upErr) return JSON.stringify({ success: false, error: upErr.message });
      const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: found.id, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({ success: true, object: found.label, shown: !hide, note: hide ? null : row.callout_note ?? null, message: hide ? `${found.label} no longer has a label.` : `${found.label} is labelled in the 3D room${row.callout_note ? ` with "${row.callout_note}"` : ''}. Labels show while Labels is on in the control bar.` });
    }

    if (action === 'finish') {
      if (!scene_id || (!object && (!room || !area))) return JSON.stringify({ success: false, error: 'finish needs scene_id and either an object, or a room and an area.' });
      if (!product) return JSON.stringify({ success: false, error: 'finish needs a catalogue product: a bare colour is not something the business sells. Search the catalogue and name the product; colour picks one of its colourways.' });
      const productRow = await catalogueProduct(sb, workspaceId, product, colour);
      if ('error' in productRow) return JSON.stringify({ success: false, ...productRow });
      if (object) {
        const { data: objs } = await sb.from('floor_plan_objects').select('id, label, kind').eq('floor_plan_id', scene_id).is('removed_at', null);
        const list = (objs ?? []) as Array<{ id: string; label: string; kind: string }>;
        const needle = object.trim().toLowerCase();
        const found = list.find((o) => o.label.toLowerCase() === needle)
          ?? list.find((o) => o.label.toLowerCase().includes(needle) || o.kind.replace(/_/g, ' ').includes(needle));
        if (!found) return JSON.stringify({ success: false, error: `No object called "${object}" in this room.`, objects: list.map((o) => o.label).slice(0, 30) });
        const slots = slotsForKind(found.kind);
        const slot = part ?? slots[0];
        if (!slots.includes(slot)) return JSON.stringify({ success: false, error: `A ${found.kind.replace(/_/g, ' ')} has no ${slot}.`, parts: slots });
        const refused = await slotRefusal(sb, productRow.id, slot);
        if (refused) return JSON.stringify({ success: false, error: refused });
        const { error: finErr } = await sb.from('floor_plan_object_finishes').upsert(
          { floor_plan_id: scene_id, object_id: found.id, slot, product_id: productRow.id, colour_hex: colour?.toLowerCase() ?? null },
          { onConflict: 'object_id,slot' },
        );
        if (finErr) return JSON.stringify({ success: false, error: finErr.message });
        const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
        if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: found.id, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
        return JSON.stringify({
          success: true, object: found.label, part: slot, product: productRow.name, colour: colour ?? null,
          message: `The ${slot} of the ${found.label} now shows ${productRow.name}. Render, or "Apply to render" on the object, shows it photo-real.`,
        });
      }
      const { data: rooms } = await sb.from('floor_plan_rooms').select('id, name').eq('floor_plan_id', scene_id);
      const spaces = (rooms ?? []) as Array<{ id: string; name: string }>;
      const needle = room!.trim().toLowerCase();
      const hit = spaces.find((r) => r.name.toLowerCase() === needle) ?? spaces.find((r) => r.name.toLowerCase().includes(needle));
      if (!hit) return JSON.stringify({ success: false, error: `No space called "${room}" in this 3D room.`, spaces: spaces.map((r) => r.name) });
      const { error: upErr } = await sb.from('floor_plan_surfaces').upsert(
        { floor_plan_id: scene_id, room_id: hit.id, surface: area, wall_id: null, band_from_mm: null, band_to_mm: null, product_id: productRow.id, colour_hex: colour?.toLowerCase() ?? null },
        { onConflict: 'room_id,surface,wall_id,zone_key' },
      );
      if (upErr) return JSON.stringify({ success: false, error: upErr.message });
      if (area === 'walls') {
        const { error: wallErr } = await sb.from('floor_plan_surfaces').delete().eq('room_id', hit.id).eq('surface', 'wall');
        if (wallErr) return JSON.stringify({ success: false, error: `${productRow.name} is on the walls of ${hit.name}, but the finishes of single walls could not be cleared: ${wallErr.message}` });
      }
      const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: hit.id, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true, room: hit.name, area, product: productRow.name, colour: colour ?? null,
        message: `The ${area} of ${hit.name} now show ${productRow.name}. One wall or a backsplash is picked by clicking it with Paint in the room.`,
      });
    }

    if (action === 'layout') {
      if (!scene_id || !object) return JSON.stringify({ success: false, error: 'layout needs scene_id and object (the kitchen run, by name).' });
      const [{ data: objs, error: objErr }, { data: walls, error: wallErr }, { data: openings, error: openErr }] = await Promise.all([
        sb.from('floor_plan_objects').select('id, label, kind, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm, level_index, kitchen_layout').eq('floor_plan_id', scene_id).is('removed_at', null),
        sb.from('floor_plan_walls').select('id, x1_mm, y1_mm, x2_mm, y2_mm, thickness_mm, level_index').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_openings').select('wall_id, kind, offset_mm, width_mm, sill_mm, head_mm').eq('floor_plan_id', scene_id),
      ]);
      const readErr = objErr ?? wallErr ?? openErr;
      if (readErr) return JSON.stringify({ success: false, error: readErr.message });
      const n = (v: unknown) => Number(v) || 0;
      const runs = ((objs ?? []) as Array<Record<string, unknown>>).filter((o) => KITCHEN_KINDS.has(String(o.kind)));
      const needle = object.trim().toLowerCase();
      const found = runs.find((o) => String(o.label).toLowerCase() === needle)
        ?? runs.find((o) => String(o.label).toLowerCase().includes(needle) || String(o.kind).replace(/_/g, ' ').includes(needle));
      if (!found) return JSON.stringify({ success: false, error: `No kitchen run called "${object}" in this room.`, runs: runs.map((o) => o.label) });
      const run = {
        kind: String(found.kind), x_mm: n(found.x_mm), y_mm: n(found.y_mm), rotation_deg: n(found.rotation_deg),
        width_mm: n(found.width_mm), depth_mm: n(found.depth_mm), height_mm: n(found.height_mm), elevation_mm: n(found.elevation_mm),
      };
      const wallRows = ((walls ?? []) as Array<Record<string, unknown>>).filter((w) => n(w.level_index) === n(found.level_index)).map((w) => ({ id: String(w.id), x1_mm: n(w.x1_mm), y1_mm: n(w.y1_mm), x2_mm: n(w.x2_mm), y2_mm: n(w.y2_mm), thickness_mm: n(w.thickness_mm) }));
      const openingRows = ((openings ?? []) as Array<Record<string, unknown>>).map((o) => ({ wall_id: String(o.wall_id), kind: String(o.kind), offset_mm: n(o.offset_mm), width_mm: n(o.width_mm), sill_mm: n(o.sill_mm), head_mm: n(o.head_mm) }));
      const ctx = runContext(run, spansBehind(run, wallRows, openingRows));
      if (!ctx) return JSON.stringify({ success: false, error: 'That object is not a kitchen run.' });
      const optionsOf = (u: { fuel?: string; extraction?: string }) => {
        const o: Record<string, string> = {};
        if (u.fuel) o.fuel = u.fuel;
        if (u.extraction) o.extraction = u.extraction;
        return Object.keys(o).length ? { options: o } : {};
      };
      const asked = units?.length ? units.map((u) => ({ type: u.type, width_mm: Math.round(u.width_cm * 10), ...optionsOf(u) })) : autoLayout(run.kind, ctx);
      const placed = placeRun(asked, ctx);
      const previous = found.kitchen_layout as { seating_mm?: number } | null;
      const seating = seating_cm != null ? Math.round(seating_cm * 10) : previous?.seating_mm;
      const layout = {
        modules: placed.built.filter((m) => !m.auto).map((m) => ({ type: m.type, width_mm: m.width_mm, ...(m.options ? { options: m.options } : {}) })),
        ...(seating ? { seating_mm: seating } : {}),
      };
      const { error: upErr } = await sb.from('floor_plan_objects').update({ kitchen_layout: layout }).eq('id', found.id);
      if (upErr) return JSON.stringify({ success: false, error: upErr.message });
      const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: found.id, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true,
        run: found.label,
        built: placed.built.map((m) => `${MODULE_LABELS[m.type] ?? m.type} ${Math.round(m.width_mm / 10)} cm${m.auto ? ' (added)' : ''}`),
        not_built: placed.rejected.map((r) => ({ unit: MODULE_LABELS[r.module.type] ?? r.module.type, reason: r.reason })),
        issues: placed.issues,
        ...servicesReport(await kitchenRunsOf(sb, scene_id)).out,
        message: placed.rejected.length
          ? 'Some units were refused by the placement engine; tell the user which and why. Once every run is laid out, drawing_set makes the electrical and plumbing drawings again from it; price_kitchen updates the price.'
          : 'The run is laid out in the room. Once every run is laid out, drawing_set makes the electrical and plumbing drawings again from it; price_kitchen updates the price.',
      });
    }

    if (CHOICE_ACTIONS.has(action)) {
      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs scene_id (list the scenes first).` });
      const [roomQ, objQ, choiceQ, sentQ] = await Promise.all([
        sb.from('floor_plan_rooms').select('id, name').eq('floor_plan_id', scene_id),
        sb.from('floor_plan_objects').select('id, label, kind, room_id, x_mm, y_mm, rotation_deg, elevation_mm, removed_at, model_status, model_finish').eq('floor_plan_id', scene_id).is('removed_at', null),
        sb.from('floor_plan_choices').select('id, object_id, slot, room_id, surface, layout, label, product_id, colour_hex, price_delta, currency').eq('floor_plan_id', scene_id).order('created_at'),
        sb.from('client_view_feedback').select('id, body, author_name, created_at, request_id, choice_ids, choices_applied_at, project_client_views!inner(project_id, walkthrough_floor_plan_id)')
          .eq('project_client_views.walkthrough_floor_plan_id', scene_id).not('choice_ids', 'is', null).order('created_at', { ascending: false }).limit(5),
      ]);
      const failed = [roomQ, objQ, choiceQ, sentQ].find((r) => r.error);
      if (failed) return JSON.stringify({ success: false, error: failed.error!.message });
      type Offer = { id: string; object_id: string | null; slot: (typeof SCENE_OBJECT_SLOTS)[number] | null; room_id: string | null; surface: string | null; layout: PlacedItem[] | null; label: string; product_id: string | null; colour_hex: string | null; price_delta: number | null; currency: string };
      type Sent = { id: string; body: string | null; author_name: string | null; created_at: string; request_id: string | null; choices_applied_at: string | null; project_client_views: { project_id: string } };
      const spaces = (roomQ.data ?? []) as Array<{ id: string; name: string }>;
      const things = ((objQ.data ?? []) as any[]).map((o) => ({ ...o, label: String(o.label), kind: String(o.kind) })) as Array<{ id: string; label: string; kind: string; room_id: string | null; x_mm: number; y_mm: number; rotation_deg: number; elevation_mm: number; model_status: string | null; model_finish: string | null }>;
      const offers = (choiceQ.data ?? []) as unknown as Offer[];
      const sent = (sentQ.data ?? []) as unknown as Sent[];
      const partOf = (c: Offer) => (c.object_id ? `${things.find((o) => o.id === c.object_id)?.label ?? 'Removed object'} · ${SCENE_SLOT_LABELS[c.slot!]}`
        : `${spaces.find((r) => r.id === c.room_id)?.name ?? 'Room'} · ${c.layout ? 'Furniture Layout' : c.surface}`);
      const show = (c: Offer) => ({
        part: partOf(c), option: c.label, price_difference: c.price_delta == null ? null : `${Number(c.price_delta)} ${c.currency}`,
        ...(c.layout && !layoutFits(c.layout, furnitureLayout(things, c.room_id!)) ? { hidden_from_client: 'The furniture in this room has changed since; arrange it and offer the layout again.' } : {}),
      });
      const openRoom = async (objectId: string | null, roomId: string | null) => {
        const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
        if (scene) onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: objectId, room_id: roomId, nonce: Date.now() } }, timestamp: Date.now() });
      };

      if (action === 'choices') {
        return JSON.stringify({
          success: true, offered: offers.map(show),
          sent_by_client: wrapUntrusted('client feedback', JSON.stringify(sent.map((f) => ({ from: f.author_name ?? 'Client', sent_at: f.created_at, chose: f.body, accepted: !!f.choices_applied_at })))),
          message: offers.length || sent.length
            ? 'An option the room already shows is not listed to the client. accept_choices puts the newest answer into the room, after the user approves.'
            : 'Nothing is offered yet. offer_choice offers a material or colour, offer_layout the way a room is arranged now.',
        });
      }

      if (action === 'withdraw_choice') {
        if (!option_name) return JSON.stringify({ success: false, error: 'withdraw_choice needs option_name.', offered: offers.map(show) });
        const at = object ?? room;
        const hits = offers.filter((c) => c.label.toLowerCase() === option_name.trim().toLowerCase() && (!at || partOf(c).toLowerCase().includes(at.trim().toLowerCase())));
        if (hits.length !== 1) return JSON.stringify({ success: false, error: hits.length ? 'That option is offered on more than one part; name the object or room.' : `No option called "${option_name}" is offered.`, offered: offers.map(show) });
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'manage_scenes',
            input: { action: 'withdraw_choice', scene_id, option_name, object, room, confirm: true },
            title: `Stop offering "${hits[0].label}"?`,
            summary: `${partOf(hits[0])}: the client will no longer see this option. The room itself does not change.`,
            danger: false,
            toolkit_id: 'generation',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Waiting for the user to approve on the card. Do not retry.' });
        }
        const { error } = await sb.from('floor_plan_choices').delete().eq('id', hits[0].id);
        if (error) return JSON.stringify({ success: false, error: error.message });
        return JSON.stringify({ success: true, withdrawn: show(hits[0]), message: 'The client no longer sees it. The room itself did not change.' });
      }

      if (action === 'accept_choices') {
        const answer = answer_id ? sent.find((f) => f.id === answer_id) : sent[0];
        if (answer_id && !answer) return JSON.stringify({ success: false, error: 'The answer on that card is no longer among the newest ones. Run choices, then accept_choices again.' });
        if (!answer) return JSON.stringify({ success: false, error: 'No choices of the client are here for this 3D room. Only the project owner and whoever made the client view can read them.' });
        if (answer.choices_applied_at) return JSON.stringify({ success: false, error: 'These choices of the client are already in the room.', chose: wrapUntrusted('client feedback', answer.body ?? '') });
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'manage_scenes',
            input: { action: 'accept_choices', scene_id, answer_id: answer.id, confirm: true },
            title: 'Accept what the client chose?',
            summary: `${answer.body ?? ''}\n\nThe 3D room changes to these and the request is resolved. Putting them on the quote is a separate step.`,
            toolkit_id: 'generation',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Waiting for the user to approve on the card. Do not retry.' });
        }
        const { error } = await sb.rpc('apply_client_choices', { p_feedback_id: answer.id });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const { error: closeErr } = answer.request_id ? await sb.from('project_requests').update({ status: 'resolved' }).eq('id', answer.request_id) : { error: null };
        await openRoom(null, null);
        return JSON.stringify({
          success: true, accepted: answer.body, link: `/projects/${answer.project_client_views.project_id}?tab=requests`,
          message: `The room and the client walkthrough now show them.${closeErr ? ` The request could not be closed: ${closeErr.message}.` : ''} Offer to put them on the quote: add_to_quote without a quote uses the draft quote of the project.`,
        });
      }

      const draft = { object_id: null as string | null, slot: null as string | null, room_id: null as string | null, surface: null as string | null, layout: null as PlacedItem[] | null, product_id: null as string | null, colour_hex: null as string | null };
      let label = option_name?.trim() ?? '';
      const space = room ? called(spaces, room, (r) => r.name) : undefined;
      if (room && !space) return JSON.stringify({ success: false, error: `No space called "${room}" in this 3D room.`, spaces: spaces.map((r) => r.name) });

      if (action === 'offer_layout') {
        if (!space) return JSON.stringify({ success: false, error: 'offer_layout needs room.', spaces: spaces.map((r) => r.name) });
        draft.room_id = space.id;
        draft.layout = furnitureLayout(things, space.id);
        if (!draft.layout.length) return JSON.stringify({ success: false, error: `${space.name} has no furniture to arrange. Kitchen units and stairs are fixed.` });
        const saved = offers.filter((c) => c.layout && c.room_id === space.id);
        const twin = saved.find((c) => sameLayout(c.layout!, draft.layout!));
        if (twin) return JSON.stringify({ success: false, error: `${space.name} stands as "${twin.label}", which is already offered. The user moves the furniture on the canvas first, then this offers the new arrangement.` });
        label ||= `Layout ${saved.length + 1}`;
      } else {
        const thing = object ? called(things, object, (o) => o.label) ?? called(things, object, (o) => o.kind.replace(/_/g, ' ')) : undefined;
        if (object && !thing) return JSON.stringify({ success: false, error: `No object called "${object}" in this room.`, objects: things.map((o) => o.label).slice(0, 30) });
        if (!thing && (!space || !area)) return JSON.stringify({ success: false, error: 'offer_choice needs an object, or a room and an area.' });
        if (thing) {
          const slots = slotsForKind(thing.kind);
          const slot = part ?? slots[0];
          if (!slots.includes(slot)) return JSON.stringify({ success: false, error: `A ${thing.kind.replace(/_/g, ' ')} has no ${slot}.`, parts: slots });
          draft.object_id = thing.id; draft.slot = slot;
          if (thing.model_status === 'ready' && (!madeColour(thing, slot) || (product && !colour))) {
            return JSON.stringify({ success: false, error: madeColour(thing, slot) ? 'This 3D model can only change to a plain colour; pass one of the product\'s colourways as colour.' : 'This 3D model was not made in a plain colour, so it cannot show the client another one.' });
          }
        } else { draft.room_id = space!.id; draft.surface = area!; }
        if (product) {
          const hit = await catalogueProduct(sb, workspaceId, product, colour);
          if ('error' in hit) return JSON.stringify({ success: false, ...hit });
          draft.product_id = hit.id; draft.colour_hex = colour?.toLowerCase() ?? null;
          label ||= hit.colour_name ? `${hit.name} ${hit.colour_name}` : hit.name;
        } else {
          const { data: now } = thing
            ? await sb.from('floor_plan_object_finishes').select('product_id, colour_hex, products(name)').eq('object_id', thing.id).eq('slot', draft.slot!).maybeSingle()
            : await sb.from('floor_plan_surfaces').select('product_id, colour_hex, products(name)').eq('room_id', space!.id).eq('surface', area!).is('wall_id', null).maybeSingle();
          const row = now as { product_id: string | null; colour_hex: string | null; products: { name: string } | null } | null;
          if (!row?.product_id && !row?.colour_hex) return JSON.stringify({ success: false, error: 'That part has no finish yet. Name the catalogue product to offer.' });
          draft.product_id = row.product_id; draft.colour_hex = row.colour_hex;
          label ||= row.products?.name ?? row.colour_hex ?? '';
        }
        const twin = offers.find((c) => c.object_id === draft.object_id && c.slot === draft.slot && c.room_id === draft.room_id && c.surface === draft.surface && c.product_id === draft.product_id && c.colour_hex === draft.colour_hex);
        if (twin) return JSON.stringify({ success: false, error: `That is already offered as "${twin.label}".` });
      }
      const { data: saved, error } = await sb.from('floor_plan_choices').insert({ ...draft, floor_plan_id: scene_id, label: label.slice(0, 80), price_delta: price_delta ?? null })
        .select('id, object_id, slot, room_id, surface, layout, label, product_id, colour_hex, price_delta, currency').single();
      if (error) return JSON.stringify({ success: false, error: error.message });
      await openRoom(draft.object_id, draft.room_id);
      return JSON.stringify({
        success: true, offered: show(saved as unknown as Offer),
        message: 'The client can try it under Your Choices in the shared walkthrough when the client view takes feedback; share_walkthrough sends the link. An option appears there once the room shows something else.',
      });
    }

    if (action === 'share_walkthrough') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'share_walkthrough needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select('id, name, project_id').eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      if (!scene.project_id) return JSON.stringify({ success: false, error: 'This 3D room is not on a project. Price the kitchen on a project first, or open the project and attach the room on its Client View tab.' });
      const { data: views } = await sb.from('project_client_views').select('id, title, public_share_token, public_share_enabled, cover')
        .eq('project_id', scene.project_id).eq('public_share_enabled', true).order('updated_at', { ascending: false }).limit(1);
      const view = ((views ?? []) as Array<{ id: string; title: string; public_share_token: string | null; cover: { client_name?: string } | null }>)[0];
      if (!view?.public_share_token) {
        return JSON.stringify({ success: false, error: 'The project has no shared client view yet. Create and share one on the project\u2019s Client View tab first.', link: `/projects/${scene.project_id}?tab=client-view` });
      }
      const email = recipient_email?.trim() ?? '';
      if (email && !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) return JSON.stringify({ success: false, error: `"${email}" is not an email address.` });
      if (confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'manage_scenes',
          input: { action: 'share_walkthrough', scene_id, recipient_email: email || undefined, recipient_name: recipient_name || undefined, confirm: true },
          title: email ? `Share the walkthrough with ${email}?` : 'Add the walkthrough to the client view?',
          summary: `Shows the scroll walkthrough of **${scene.name}** on the client view **${view.title}**`
            + (email ? ` and emails its link to ${email}.` : '.')
            + ' The link is live: later changes to the room are visible to the client at once. No prices are shown.',
          danger: true,
          toolkit_id: 'generation',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Waiting for the user to approve on the card. Do not retry.' });
      }
      const { error: upErr } = await sb.from('project_client_views').update({ embed_walkthrough: true, walkthrough_floor_plan_id: scene.id }).eq('id', view.id);
      if (upErr) return JSON.stringify({ success: false, error: upErr.message });
      const appBase = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
      const link = `${appBase}/cv/${view.public_share_token}`;
      if (email) {
        const name = recipient_name?.trim() || view.cover?.client_name || '';
        const { data: me } = await sb.from('user_profiles').select('full_name').eq('user_id', userId).maybeSingle();
        const sender = (me as { full_name?: string | null } | null)?.full_name || 'Your designer';
        await emitFlowEvent('client_view_sent', {
          workspace_id: workspaceId, user_id: userId, client_view_id: view.id, project_id: scene.project_id,
          recipient_email: email, recipient_name: name || null, subject: `${view.title} — from ${sender}`, link,
          greeting: name ? ` ${name}` : '', sender_name: sender, view_title: view.title,
          title: `${view.title} sent to ${email}`, body: `The online presentation was emailed to ${email}.`,
          action_url: `/projects/${scene.project_id}?tab=client-view`, type: 'info',
        });
      }
      return JSON.stringify({
        success: true, client_view: view.title, link, emailed: email || null,
        message: email ? `The walkthrough is on the client view and its link was emailed to ${email}.` : 'The walkthrough is on the client view; share its link or send it from the Client View tab.',
      });
    }

    if (action === 'materials' || action === 'add_to_quote') {
      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs scene_id.` });
      if (action === 'materials') {
        const { data, error } = await sb.rpc('scene_material_quantities', { p_floor_plan_id: scene_id });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const rows = (data ?? []) as Array<{ product_name: string; unit: string | null; quantity: number; area_m2: number | null; waste_pct: number | null; faces: string | null; placed_count: number | null }>;
        return JSON.stringify({
          success: true,
          materials: rows.map((r) => ({ product: r.product_name, quantity: Number(r.quantity), unit: r.unit === 'sqm' ? 'm²' : 'pieces', net_m2: r.area_m2, waste_pct: r.waste_pct, where: r.faces, ...(r.unit === 'sqm' && r.placed_count ? { plus_placed_pieces: r.placed_count } : {}) })),
          message: rows.length ? 'Measured from the room: finishes less doors and windows, plus waste. add_to_quote puts them on a quote.' : 'No product is laid or placed in this room yet.',
        });
      }
      const { data: placed } = quote ? { data: null } : await sb.from('floor_plans').select('project_id').eq('id', scene_id).maybeSingle();
      if (!quote && !placed?.project_id) {
        const { data: open } = await sb.from('quotes').select('id, name').eq('workspace_id', workspaceId).eq('status', 'draft').order('updated_at', { ascending: false }).limit(10);
        return JSON.stringify({ success: false, error: 'This 3D room is not in a project, so name the quote (quote: its name or id).', open_quotes: ((open ?? []) as Array<{ name: string | null }>).map((q) => q.name ?? 'Untitled quote') });
      }
      let quoteId: string | null = null;
      if (quote) {
        const isId = /^[0-9a-f-]{36}$/i.test(quote.trim());
        const q = sb.from('quotes').select('id, name').eq('workspace_id', workspaceId).eq('status', 'draft').limit(6);
        const { data: found, error } = isId ? await q.eq('id', quote.trim()) : await q.ilike('name', `%${quote.trim().replace(/[%_,()]/g, ' ')}%`);
        if (error) return JSON.stringify({ success: false, error: `The quotes could not be read: ${error.message}` });
        const list = (found ?? []) as Array<{ id: string; name: string | null }>;
        const hit = list.find((x) => (x.name ?? '').toLowerCase() === quote.trim().toLowerCase()) ?? (list.length === 1 ? list[0] : null);
        if (!hit) return JSON.stringify({ success: false, error: list.length ? `More than one draft quote matches "${quote}".` : `No draft quote called "${quote}". A quote that has gone out takes no new lines.`, quotes: list.map((x) => x.name) });
        quoteId = hit.id;
      }
      const { data, error } = await sb.rpc('add_scene_to_quote', { p_quote_id: quoteId, p_floor_plan_id: scene_id });
      if (error) return JSON.stringify({ success: false, error: error.message });
      const r = data as { quote_id: string; quote_name: string; quote_created: boolean; lines_added: number; lines_without_price: number; reduction: number; reduction_left: number; currency: string; choices_changed: string | null; already_sent_on: string | null };
      const { data: lines } = await sb.from('scene_quote_lines').select('quote_items(custom_product_name, quantity, unit_price, line_total, pricing_status, products(name))').eq('quote_id', r.quote_id).eq('floor_plan_id', scene_id);
      return JSON.stringify({
        success: true, quote: r.quote_name, quote_created: r.quote_created, quote_url: `/quotes/${r.quote_id}`, currency: r.currency,
        lines: ((lines ?? []) as any[]).map(({ quote_items: i }) => ({ name: i?.custom_product_name ?? i?.products?.name ?? 'Item', quantity: Number(i?.quantity), total: i?.line_total == null ? null : Number(i.line_total), ...(i?.pricing_status === 'priced' ? {} : { price: 'call for price' }) })),
        lines_without_price: r.lines_without_price, discount_for_client_choices: r.reduction, discount_not_placed: r.reduction_left,
        choices_left_out_because_the_room_changed: r.choices_changed, already_sent_on: r.already_sent_on,
        message: `The room is on the draft quote ${r.quote_name}; adding it again updates its lines. Name the lines marked call for price, and any other point above that is set. The user reviews and sends the quote.`,
      });
    }

    if (action === 'place_product') {
      if (!scene_id || !product) return JSON.stringify({ success: false, error: 'place_product needs scene_id and product (its name or id).' });
      const isId = /^[0-9a-f-]{36}$/i.test(product.trim());
      const pq = sb.from('products').select('id, name').eq('workspace_id', workspaceId).limit(10);
      const { data: found, error: findErr } = isId ? await pq.eq('id', product.trim()) : await pq.ilike('name', `%${product.trim().replace(/[%_,()]/g, ' ')}%`);
      if (findErr) return JSON.stringify({ success: false, error: `The catalogue could not be read: ${findErr.message}` });
      const list = (found ?? []) as Array<{ id: string; name: string }>;
      const hit = list.find((p) => p.name.toLowerCase() === product.trim().toLowerCase()) ?? (list.length === 1 ? list[0] : null);
      if (!hit) return JSON.stringify({ success: false, error: list.length ? `More than one product matches "${product}"; name one exactly.` : `No product called "${product}" in this workspace's catalogue.`, matches: list.map((p) => p.name) });
      const [{ data: scene }, { data: roomRows }, { data: fit }] = await Promise.all([
        sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle(),
        sb.from('floor_plan_rooms').select('id, name, outline, level_index, outdoor_kind').eq('floor_plan_id', scene_id),
        sb.rpc('product_scene_fit', { p_ids: [hit.id] }),
      ]);
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const roomsList = ((roomRows ?? []) as Array<{ id: string; name: string; outline: number[][]; level_index: number | null; outdoor_kind: string | null }>).filter((r) => !r.outdoor_kind);
      const target = (room ? roomsList.find((r) => r.name.toLowerCase().includes(room.trim().toLowerCase())) : null) ?? roomsList.find((r) => (r.level_index ?? 0) === 0) ?? roomsList[0];
      if (!target) return JSON.stringify({ success: false, error: 'This 3D room has no room to place it in.' });
      const f = ((fit ?? []) as Array<{ width_mm: number | null; depth_mm: number | null; height_mm: number | null; basis: string | null; model_path: string | null }>)[0];
      const known = !!(f?.width_mm && f.depth_mm && f.height_mm);
      const size = known ? { width_mm: Math.round(Number(f.width_mm)), depth_mm: Math.round(Number(f.depth_mm)), height_mm: Math.round(Number(f.height_mm)) } : { width_mm: 600, depth_mm: 600, height_mm: 750 };
      const at = target.outline.reduce((acc, p) => [acc[0] + p[0] / target.outline.length, acc[1] + p[1] / target.outline.length], [0, 0]);
      const { data: created, error } = await sb.from('floor_plan_objects').insert({
        floor_plan_id: scene_id, room_id: target.id, kind: 'other', label: hit.name.slice(0, 200), product_id: hit.id, level_index: target.level_index ?? 0,
        x_mm: Math.round(at[0]), y_mm: Math.round(at[1]), rotation_deg: 0, ...size, elevation_mm: 0, size_source: known ? 'manual' : 'estimated', source: 'placed',
      }).select('id').single();
      if (error || !created) return JSON.stringify({ success: false, error: error?.message ?? 'The product could not be placed.' });
      const hasModel = !!f?.model_path;
      const [{ count: photos }, price] = hasModel ? [{ count: 0 }, null] : await Promise.all([
        sb.from('image_product_associations').select('product_id', { count: 'exact', head: true }).eq('product_id', hit.id),
        make3dCredits(sb),
      ]);
      const modelNote = hasModel ? ' It is drawn with its own 3D model.'
        : photos
          ? ` It has no 3D model yet, so it is drawn as a plain block. Offer to make one: ${price ? `${price} credits, ` : ''}charged once, and every later placement of this product, in any room, uses it free. Only if the person says yes, run open with object "${hit.name}" and mode make_3d: their press of Make 3D is the confirmation. Never start it unasked.`
          : ' It has no 3D model and no photo to make one from, so it stays a plain block. Say so.';
      onChunk?.({ type: 'scene_studio_scene', scene: { ...(scene as Record<string, unknown>), intent: { mode: 'view', object_id: created.id, room_id: target.id, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true, placed: hit.name, in: target.name, size_m: [size.width_mm / 1000, size.depth_mm / 1000, size.height_mm / 1000],
        has_3d_model: hasModel, ...(hasModel ? {} : { can_make_3d: !!photos, make_3d_credits: price }),
        message: (known
          ? `${hit.name} stands in ${target.name} at its real size, selected: the person drags it into place.`
          : `${hit.name} stands in ${target.name} at an ASSUMED 60 × 60 cm: nobody has stated its size. Say so.`) + modelNote,
      });
    }

    if (action === 'price_line') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'price_line needs scene_id.' });
      const { data: codes, error: codeErr } = await sb.from('ready_made_cabinet_codes').select('supplier, product_line, prices').not('module_type', 'is', null);
      if (codeErr) return JSON.stringify({ success: false, error: codeErr.message });
      const lines = new Map<string, { supplier: string; product_line: string; series: Set<string> }>();
      for (const r of (codes ?? []) as Array<{ supplier: string; product_line: string; prices: Record<string, number> | null }>) {
        const k = `${r.supplier}|${r.product_line}`;
        const l = lines.get(k) ?? { supplier: r.supplier, product_line: r.product_line, series: new Set<string>() };
        for (const s of Object.keys(r.prices ?? {})) l.series.add(s);
        lines.set(k, l);
      }
      const offer = [...lines.values()].map((l) => ({ line: `${l.supplier} · ${l.product_line}`, series: [...l.series].sort() }));
      const wanted = line?.trim().toLowerCase();
      const pick = wanted ? [...lines.values()].find((l) => `${l.supplier} ${l.product_line}`.toLowerCase().includes(wanted) || l.product_line.toLowerCase() === wanted) : undefined;
      if (!pick) return JSON.stringify({ success: false, error: wanted ? `No ready-made line called "${line}".` : 'Name the ready-made line (line) and its front series (series).', lines: offer });
      const chosen = series ? [...pick.series].find((s) => s.toLowerCase() === series.trim().toLowerCase()) ?? [...pick.series].find((s) => s.toLowerCase().includes(series.trim().toLowerCase())) : undefined;
      if (!chosen) return JSON.stringify({ success: false, error: `Name the front series of ${pick.product_line}.`, series: [...pick.series].sort() });
      const { data: objs, error: objErr } = await sb.from('floor_plan_objects').select('kind, label, width_mm, height_mm, elevation_mm, kitchen_layout').eq('floor_plan_id', scene_id).is('removed_at', null);
      if (objErr) return JSON.stringify({ success: false, error: objErr.message });
      const modules = ((objs ?? []) as Array<{ kind: string; label: string; width_mm: number; height_mm: number; elevation_mm: number; kitchen_layout: KitchenLayout | null }>)
        .filter((o) => KITCHEN_KINDS.has(o.kind))
        .flatMap((o) => runModulesOf({ ...o, width_mm: Number(o.width_mm), height_mm: Number(o.height_mm), elevation_mm: Number(o.elevation_mm) })
          .map((m) => ({ zone: zoneOfKind(o.kind), type: m.type, width_mm: m.width_mm, label: o.label, ...(m.type === 'drawers' ? { drawers: 3 } : {}) })));
      if (!modules.length) return JSON.stringify({ success: false, error: 'There is no kitchen in this 3D room to price.' });
      const { data: priced, error: priceErr } = await sb.rpc('price_kitchen_from_line', { p_supplier: pick.supplier, p_line: pick.product_line, p_series: chosen, p_modules: modules });
      if (priceErr) return JSON.stringify({ success: false, error: priceErr.message });
      const r = priced as { total: number; matched: number; unmatched: number; units: Array<{ label: string; type: string; width_mm: number; code: string | null; price: number | null }> };
      return JSON.stringify({
        success: true, line: `${pick.supplier} · ${pick.product_line}`, series: chosen, supplier_net_total: Number(r.total), matched: r.matched, unmatched: r.unmatched,
        units: r.units.map((u) => ({ unit: `${MODULE_LABELS[u.type] ?? u.type} ${Math.round(Number(u.width_mm) / 10)} cm (${u.label})`, code: u.code, price: u.price })),
        message: r.unmatched ? 'Units with no code in this line are left out of the total; say which.' : 'Every unit matched a code in this line. The total is the supplier net price, before margin and VAT.',
      });
    }

    if (action === 'handles') {
      if (!scene_id || !handles) return JSON.stringify({ success: false, error: 'handles needs scene_id and handles.' });
      const { data: scene, error } = await sb.from('floor_plans').update({ cabinet_hardware: handles }).eq('id', scene_id).select(SCENE_COLUMNS).maybeSingle();
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({ success: true, handles: CABINET_HARDWARE_OPTIONS[handles].label, message: `The kitchen fronts now show ${CABINET_HARDWARE_OPTIONS[handles].label.toLowerCase()} in the room.` });
    }

    if (action === 'room_style') {
      if (!scene_id || !room_style) return JSON.stringify({ success: false, error: 'room_style needs scene_id and room_style.' });
      const { data: scene, error } = await sb.from('floor_plans').update({ room_style }).eq('id', scene_id).select(SCENE_COLUMNS).maybeSingle();
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({ success: true, room_style: ROOM_STYLE_LABELS[room_style], message: `Library models found from now on are matched to ${ROOM_STYLE_LABELS[room_style]}. Pieces already in the room stay; look one up again with scene_library to swap it.` });
    }

    if (action === 'client_look') {
      if (!scene_id || !look) return JSON.stringify({ success: false, error: 'client_look needs scene_id and look.' });
      if (confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'manage_scenes',
          input: { action: 'client_look', scene_id, look, confirm: true },
          title: 'Change what the client sees?',
          summary: `The shared walkthrough will show: ${CLIENT_LOOK_LABELS[look]}. The client sees the change at once.`,
          danger: false,
          toolkit_id: 'generation',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Waiting for the user to approve on the card. Do not retry.' });
      }
      const { data: scene, error } = await sb.from('floor_plans').update({ client_look: look }).eq('id', scene_id).select(SCENE_COLUMNS).maybeSingle();
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'view', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({ success: true, client_sees: CLIENT_LOOK_LABELS[look], message: 'The shared walkthrough shows this from now on.' });
    }

    if (action === 'cut_list') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'cut_list needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select('id, project_plan_id').eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      if (!scene.project_plan_id) return JSON.stringify({ success: false, error: 'The kitchen has not been priced yet; run price_kitchen first. The cut list comes from its plan, so it always matches the price.' });
      const { data: lines, error } = await sb.from('project_plan_items').select('label, unit, quantity, quantity_formula')
        .eq('plan_id', scene.project_plan_id).eq('is_schedule', true).order('sort_order');
      if (error) return JSON.stringify({ success: false, error: error.message });
      const rows = (lines ?? []) as Array<{ label: string; unit: string | null; quantity: number; quantity_formula: string | null }>;
      const cut = (r: { quantity_formula: string | null }) => ['total_board_m2_', 'total_edge_m_'].some((k) => (r.quantity_formula ?? '').includes(k));
      const fmt = (r: { label: string; unit: string | null; quantity: number }) => ({ item: r.label, quantity: Number(r.quantity), unit: r.unit });
      const boards = rows.filter(cut).map(fmt);
      if (!boards.length) return JSON.stringify({ success: false, error: "This kitchen's blueprint is not built from boards, so it has no cut list. Its hardware schedule is on the plan." });
      return JSON.stringify({
        success: true, plan_id: scene.project_plan_id, boards, hardware: rows.filter((r) => !cut(r)).map(fmt),
        message: 'Board areas and edge tape come from the cabinets on the kitchen plan. If the room has changed since it was priced, run price_kitchen again first.',
      });
    }

    if (action === 'price_kitchen') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'price_kitchen needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select(`${SCENE_COLUMNS}, workspace_id, project_id, project_plan_id`).eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const { data: objs, error: objErr } = await sb.from('floor_plan_objects').select('id, kind, width_mm, depth_mm, height_mm, removed_at').eq('floor_plan_id', scene_id);
      if (objErr) return JSON.stringify({ success: false, error: objErr.message });
      const objects = ((objs ?? []) as Array<{ id: string; kind: string; width_mm: number; depth_mm: number; height_mm: number; removed_at: string | null }>)
        .map((o) => ({ ...o, width_mm: Number(o.width_mm), depth_mm: Number(o.depth_mm), height_mm: Number(o.height_mm) }));
      if (!objects.some((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind))) return JSON.stringify({ success: false, error: 'There is no kitchen in this 3D room to price.' });
      const engine = async (body: Record<string, unknown>) => {
        const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/project-plan-engine`, {
          method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const out = await res.json().catch(() => ({})) as { plan?: { id: string; subtotal: number; source_currency: string; project_id: string | null }; error?: string };
        if (!res.ok || !out.plan) throw new Error(out.error ?? `The plan engine answered HTTP ${res.status}.`);
        return out.plan;
      };
      try {
        let plan;
        if (scene.project_plan_id) {
          const { data: existing } = await sb.from('project_plans').select('id, dimensions, composition').eq('id', scene.project_plan_id).maybeSingle();
          const previous = ((existing?.composition as { config?: RoomComposition } | null)?.config) ?? {};
          plan = await engine({ action: 'rescale', plan_id: scene.project_plan_id, dimensions: existing?.dimensions ?? {}, composition: kitchenCompositionFromRoom(objects, previous) });
        } else {
          let projectId = scene.project_id as string | null;
          if (!projectId && project) {
            const { data: found } = await sb.from('projects').select('id, name').eq('workspace_id', workspaceId).ilike('name', `%${project.trim().replace(/[%_,()]/g, ' ')}%`).limit(5);
            const list = (found ?? []) as Array<{ id: string; name: string }>;
            if (list.length > 1) return JSON.stringify({ success: false, error: 'More than one project matches; name one exactly.', matches: list.map((p) => p.name) });
            projectId = list[0]?.id ?? null;
          }
          if (!projectId) return JSON.stringify({ success: false, error: 'This 3D room is not on a project yet. Ask which project the kitchen is quoted on and pass project.' });
          const { data: bps } = await sb.from('blueprints').select('id, title, workspace_id, created_at, updated_at').eq('project_type', 'kitchen_cabinets').eq('status', 'active')
            .or(`workspace_id.eq.${workspaceId},is_platform_starter.eq.true`);
          const bpRows = (bps ?? []) as Array<{ id: string; title: string; workspace_id: string | null; created_at: string; updated_at: string }>;
          const bpList = [
            ...bpRows.filter((b) => b.workspace_id === workspaceId).sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
            ...bpRows.filter((b) => b.workspace_id !== workspaceId).sort((a, b) => a.created_at.localeCompare(b.created_at)),
          ];
          const wanted = blueprint?.trim().toLowerCase();
          const chosen = wanted
            ? bpList.find((b) => b.title.toLowerCase() === wanted) ?? bpList.find((b) => b.title.toLowerCase().includes(wanted))
            : bpList[0];
          if (!chosen) {
            return JSON.stringify({ success: false, error: wanted ? `No kitchen blueprint called "${blueprint}".` : 'No kitchen blueprint is available to price from.', blueprints: bpList.map((b) => b.title) });
          }
          plan = await engine({ action: 'create-from-blueprint', project_id: projectId, blueprint_id: chosen.id, title: `${scene.name} — kitchen`.slice(0, 200), composition: kitchenCompositionFromRoom(objects) });
          const { error: linkErr } = await sb.from('floor_plans').update({ project_id: projectId, project_plan_id: plan.id }).eq('id', scene_id);
          if (linkErr) return JSON.stringify({ success: false, plan_id: plan.id, error: `The kitchen was priced but the room could not be linked to its plan: ${linkErr.message}` });
        }
        onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, project_plan_id: plan.id, intent: { mode: 'view', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
        const { data: sched } = await sb.from('project_plan_items').select('label, quantity, quantity_formula').eq('plan_id', plan.id).eq('is_schedule', true);
        const lines = (sched ?? []) as Array<{ label: string; quantity: number; quantity_formula: string | null }>;
        const not_on_plan = servicesNotOnPlan(await kitchenRunsOf(sb, scene_id), lines).map((m) => `${m.trade}: ${m.count} × ${m.key.replace(/_/g, ' ')}`);
        return JSON.stringify({
          success: true, plan_id: plan.id, subtotal: plan.subtotal, currency: plan.source_currency,
          ...servicesReport(await kitchenRunsOf(sb, scene_id)).out,
          ...(not_on_plan.length ? { services_not_on_plan: not_on_plan, services_not_on_plan_note: 'These electrical or plumbing points are on the drawings and have no counted line on the plan, so the quote does not carry them. Say so.' } : {}),
          plan_link: plan.project_id ? `/projects/${plan.project_id}?tab=plan` : null,
          message: 'The kitchen is priced on its project plan. Door model and worktop are chosen in the room (Kitchen Price) or on the plan; "Create quote" there turns it into a draft quote.',
        });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (action === 'assembly_sheets') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'assembly_sheets needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const runs = (await kitchenRunsOf(sb, scene_id)).filter((r) => KITCHEN_KINDS.has(r.kind));
      const build = { plinth_mm: DEFAULT_CONSTRUCTION.plinth_mm, front_mm: DEFAULT_CONSTRUCTION.front_mm, worktop_mm: 40 };
      const { data: owner } = await sb.from('floor_plans').select('workspace_id, project_plan_id').eq('id', scene_id).maybeSingle();
      let blueprintId: string | null = null;
      if (owner?.project_plan_id) blueprintId = ((await sb.from('project_plans').select('blueprint_id').eq('id', owner.project_plan_id).maybeSingle()).data as { blueprint_id: string | null } | null)?.blueprint_id ?? null;
      if (!blueprintId && owner?.workspace_id) {
        const { data: bps } = await sb.from('blueprints').select('id, workspace_id, created_at, updated_at').eq('project_type', 'kitchen_cabinets').eq('status', 'active')
          .or(`workspace_id.eq.${owner.workspace_id},is_platform_starter.eq.true`);
        const rows = (bps ?? []) as Array<{ id: string; workspace_id: string | null; created_at: string; updated_at: string }>;
        blueprintId = (rows.filter((r) => r.workspace_id === owner.workspace_id).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]
          ?? rows.filter((r) => r.workspace_id !== owner.workspace_id).sort((a, b) => a.created_at.localeCompare(b.created_at))[0])?.id ?? null;
      }
      const hinge_bands = blueprintId ? hingeBandsOfSchema(((await sb.from('blueprints').select('composition_schema').eq('id', blueprintId).maybeSingle()).data as { composition_schema: unknown } | null)?.composition_schema) : {};
      const { data: finishes } = await sb.from('floor_plan_object_finishes').select('object_id, slot, decor_code, decor_sheet_mm').eq('floor_plan_id', scene_id);
      const sheets = (objectId: string) => {
        const out: Partial<Record<BoardSlot, [number, number]>> = {};
        for (const f of (finishes ?? []) as Array<{ object_id: string; slot: string; decor_code: string | null; decor_sheet_mm: number[] | null }>) {
          if (f.object_id !== objectId || !f.decor_code || f.decor_sheet_mm?.length !== 2) continue;
          if (f.slot === 'carcass' || f.slot === 'fronts' || f.slot === 'plinth') out[f.slot] = [Math.max(...f.decor_sheet_mm), Math.min(...f.decor_sheet_mm)];
        }
        return out;
      };
      const assemblies = cabinetAssemblies(runs.flatMap((r) => assemblyPiecesOf(r, build).map((p) => ({ ...p, sheets: sheets(r.id) }))), {}, { hinge_bands });
      if (!assemblies.length) return JSON.stringify({ success: false, error: 'This room has no cabinets built from boards, so there is nothing to assemble.' });
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'drawings', set: 'assembly', object_id: null, room_id: null, save: true, nonce: Date.now() } }, timestamp: Date.now() });
      const cabinets = assemblies.map((a) => ({
        cabinet: `${MODULE_LABELS[a.type] ?? a.type} ${Math.round(a.width_mm / 10)} × ${Math.round(a.height_mm / 10)} × ${Math.round(a.depth_mm / 10)} cm`,
        count: a.count, parts: a.parts.reduce((n, p) => n + p.qty, 0), doors: a.hardware.doors, hinges: a.hardware.hinges, failed_checks: a.checks.filter((c) => !c.ok).map((c) => `${c.rule}: ${c.detail}`),
      }));
      const failing = cabinets.filter((c) => c.failed_checks.length);
      return JSON.stringify({
        success: true, scene_id, distinct_cabinets: assemblies.length, cabinets,
        ...(failing.length ? { warning: `${failing.length} of ${cabinets.length} cabinets fail a check before cutting. Name each one to the person; the workshop should not cut those until they pass.` } : {}),
        message: 'One sheet per distinct cabinet (exploded view, numbered panel list with sizes and edge banding, hardware, checks) is being saved as a PDF; the link arrives in this conversation. Hinges per cabinet are counted by door height from the kitchen blueprint\'s hinge bands; each panel is checked against its chosen decor\'s sheet size.',
      });
    }

    if (action === 'before_after') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'before_after needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select(`${SCENE_COLUMNS}, source_storage_path, view_camera`).eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const photo = scene.source_storage_path as string | null;
      const cam = scene.view_camera as { x_mm?: number; y_mm?: number } | null;
      if (scene.source_kind !== 'photo' || !photo || photo.endsWith('.pdf')) {
        return JSON.stringify({ success: false, error: 'A before and after needs a 3D room read from a site photo: the photo is the before. Make one with create kind photo from the person\'s own photo.' });
      }
      if (!cam || (!cam.x_mm && !cam.y_mm)) return JSON.stringify({ success: false, error: 'The camera of this photo was not read, so the render could not match it. Read the photo again with create.' });
      const before_image_url = serviceClient().storage.from(BUCKET).getPublicUrl(photo).data.publicUrl;
      const { data: shots } = await sb.from('scene_renders').select('image_url, created_at').eq('floor_plan_id', scene_id).eq('kind', 'full')
        .eq('camera->>from_photo', 'true').order('created_at', { ascending: false }).limit(1);
      const after = ((shots ?? []) as Array<{ image_url: string }>)[0]?.image_url;
      if (after && !rerender) {
        if (mode_model) {
          return JSON.stringify({
            success: true, before_image_url, after_image_url: after,
            next_step: { tool: 'generate_video', video_type: 'before_after', model: mode_model, source_image_url: before_image_url, before_image_url, last_frame_url: after },
            message: 'Call generate_video with next_step: the AI clip starts on the site photo and ends on the render taken from its camera. It is charged; say the price first.',
          });
        }
        onChunk?.({ type: 'before_after_video', before_image_url, after_image_url: after, timestamp: Date.now() });
        return JSON.stringify({ success: true, credits_used: 0, before_image_url, after_image_url: after, message: 'The before and after is being drawn from the site photo and the render taken from its camera (free, about 10 seconds) and arrives in this conversation. If the room has changed since that render, call again with rerender. Do not call again otherwise.' });
      }
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'render', from_photo: true, object_id: null, room_id: null, ...(style ? { style } : {}), nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true, before_image_url,
        message: `The room is rendering from the camera read off the site photo${style ? ` in ${style}` : ''} (charged like a render; the tab must stay in front); the render arrives in this conversation and the before and after is drawn from the two pictures straight after, free. The camera is read from the photo, so the two line up closely, not to the pixel. Do not call again.`,
      });
    }

    if (action === 'elevation_renders') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'elevation_renders needs scene_id.' });
      const { data: scene } = await sb.from('floor_plans').select(`${SCENE_COLUMNS}, project_id`).eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const runs = (await kitchenRunsOf(sb, scene_id)).filter((r) => KITCHEN_KINDS.has(r.kind));
      if (!runs.length) return JSON.stringify({ success: false, error: 'This room has no kitchen runs, so it has no elevations to render.' });
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'drawings', set: 'elevations', render: true, save: true, object_id: null, room_id: null, ...(style ? { style } : {}), nonce: Date.now() } }, timestamp: Date.now() });
      return JSON.stringify({
        success: true, scene_id, runs: runs.map((r) => r.label),
        message: `Each kitchen wall is being rendered square-on${style ? ` in ${style}` : ''} on the canvas (each wall is charged like a render; the tab must stay in front), then one sheet per wall pairs the render with its dimensioned elevation and is saved as a PDF${scene.project_id ? ' to the project' : ''}; the link arrives in this conversation. The render is an illustration: every size is on the drawing. Do not call again.`,
      });
    }

    if (action === 'render' || action === 'drawing_set' || action === 'walkthrough_video' || action === 'photograph' || action === 'bake_light') {
      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs scene_id.` });
      const { data: scene } = await sb.from('floor_plans').select(`${SCENE_COLUMNS}, project_id`).eq('id', scene_id).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found.' });
      let roomId: string | null = null;
      if (room) {
        const { data: rooms } = await sb.from('floor_plan_rooms').select('id, name').eq('floor_plan_id', scene_id);
        const list = (rooms ?? []) as Array<{ id: string; name: string }>;
        const needle = room.trim().toLowerCase();
        const hit = list.find((r) => r.name.toLowerCase() === needle) ?? list.find((r) => r.name.toLowerCase().includes(needle));
        if (!hit) return JSON.stringify({ success: false, error: `No space called "${room}" in this 3D room.`, spaces: list.map((r) => r.name) });
        roomId = hit.id;
      }
      const intent = action === 'render'
        ? { mode: 'render', object_id: null, room_id: mode === 'exterior' ? null : roomId, ...(mode === 'exterior' ? { exterior: true, level: 'all' } : {}), ...(style ? { style } : {}), ...(style_reference_url ? { style_reference_url } : {}), nonce: Date.now() }
        : action === 'drawing_set'
          ? { mode: 'drawings', object_id: null, room_id: null, save: true, nonce: Date.now() }
          : { mode: action === 'photograph' ? 'photograph' : action === 'bake_light' ? 'bake_light' : 'record_walkthrough', object_id: null, room_id: null, nonce: Date.now() };
      onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent }, timestamp: Date.now() });
      const setRuns = action === 'drawing_set' ? await kitchenRunsOf(sb, scene_id) : [];
      const checks = drawingChecks(setRuns);
      const services = servicesReport(setRuns);
      const failing = checks.filter((c) => !c.ok).length + services.failed;
      return JSON.stringify({
        success: true, scene_id, mode: intent.mode,
        ...(action === 'drawing_set' ? {
          checks, ...services.out,
          ...(failing ? { warning: `The set is saved with ${failing} failing ${failing === 1 ? 'check' : 'checks'} (drawing checks on sheet 1, electrical and plumbing checks on their own sheets). Name each failure to the person; the drawings are not ready to build from, and the electrician and plumber not ready to first-fix, until they pass.` } : {}),
        } : {}),
        message: action === 'render'
          ? `${mode === 'exterior' ? 'The house is rendering from outside, roof, outside walls and garden included,' : 'The room is rendering'} on the canvas${style ? ` in ${style}` : ''}${roomId && mode !== 'exterior' ? `, from eye height in ${room}` : ''}; it is charged like a render from the room and arrives in this conversation, where every image tool can take it. Do not call again.`
          : action === 'drawing_set'
            ? 'The drawings (plan with wall lengths and areas; for a kitchen also the elevations, a sheet labelled Electrical and a sheet labelled Plumbing per wall that has points, and the cut list) are being saved to the project as one PDF; the link arrives in this conversation. Lay out each kitchen run first if it is not confirmed.'
            : action === 'bake_light'
              ? 'The light of the whole home is being baked on the canvas (free, about five minutes; the tab must stay in front). Walking around and the shared walkthrough show it when it is done. Do not call again.'
            : action === 'photograph'
              ? 'Every room is being photographed in Photo Mode on the canvas (free, a few minutes; the tab must stay in front). Each picture arrives in this conversation, and the shared walkthrough ends that room on it. Do not call again.'
            : 'The walkthrough of the real plan is recording on the canvas (free, about half a minute; the tab must stay in front). The video arrives in this conversation and can be shared or fed to the next step.',
      });
    }

    if (action === 'renders') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'renders needs scene_id.' });
      const { data, error } = await sb.from('scene_renders').select('id, kind, style_label, image_url, created_at')
        .eq('floor_plan_id', scene_id).order('created_at', { ascending: false }).limit(20);
      if (error) return JSON.stringify({ success: false, error: error.message });
      const renders = (data ?? []) as Array<{ id: string; kind: string; style_label: string | null; image_url: string; created_at: string }>;
      return JSON.stringify({
        success: true, count: renders.length,
        renders: renders.map((r) => ({ id: r.id, kind: r.kind, style: r.style_label, image_url: r.image_url, created_at: r.created_at })),
        message: renders.length ? 'Any image_url here can be the source of the next generator (video, staging, lighting, a sheet).' : 'No renders yet; render the room first.',
      });
    }

    if (action === 'status') {
      if (!scene_id) return JSON.stringify({ success: false, error: 'status needs scene_id.' });
      const { data, error } = await sb.from('floor_plans').select(SCENE_COLUMNS).eq('id', scene_id).maybeSingle();
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!data) return JSON.stringify({ success: false, error: 'Scene not found.' });
      const list = await kitchenRunsOf(sb, scene_id);
      const checks = drawingChecks(list);
      const services = servicesReport(list);
      const failing = checks.filter((c) => !c.ok).length + services.failed;
      const kitchen_runs = list.filter((o) => KITCHEN_KINDS.has(o.kind)).map((o) => ({
        run: o.label, kind: o.kind,
        length_cm: Math.round(Number(o.width_mm) / 10), height_cm: Math.round(Number(o.height_mm) / 10), above_floor_cm: Math.round(Number(o.elevation_mm) / 10),
        units: runModulesOf(o).filter((m) => m.type !== 'gap').map((m) => `${MODULE_LABELS[m.type] ?? m.type} ${unitStated(o.kitchen_layout, m) ? '' : '≈'}${Math.round(m.width_mm / 10)} cm`),
        units_from: o.kitchen_layout ? (o.kitchen_layout.source === 'read' && !o.kitchen_layout.confirmed ? 'read from the drawing, not confirmed' : 'laid out') : 'none: automatic layout until set',
      }));
      const scene = { ...data, object_count: list.length };
      onChunk?.({ type: 'scene_studio_scene', scene, timestamp: Date.now() });
      return JSON.stringify({
        success: true, scene, kitchen_runs, checks, ...services.out,
        ...(kitchen_runs.length && data.extract_status === 'ready'
          ? { message: `Show the person each run as read (≈ marks a width that was not printed) and the assumptions in extract_notes, ask about anything that does not add up, then layout each run with the confirmed units and run drawing_set: a kitchen is never finished without its electrical and plumbing drawings.${(data.extract_notes as { drawings_due?: boolean } | null)?.drawings_due ? ' They have not been made for this room yet, so run drawing_set now.' : ''}${failing ? ` ${failing} ${failing === 1 ? 'check fails' : 'checks fail'} across the drawings, electrical and plumbing: name each one; never call the drawings finished while one fails.` : ''}` }
          : {}),
      });
    }

    let image: { bytes: Uint8Array; mimeType: string };
    let sourceKind: string = kind;
    let projectId: string | null = null;
    let sourceLabel = name ?? '';
    if (drawing) {
      const picked = await drawingPage(sb, workspaceId, drawing, project, pages?.length ? pages : [page ?? 1]);
      if ('error' in picked) return JSON.stringify({ success: false, ...picked });
      image = { bytes: picked.bytes, mimeType: 'application/pdf' };
      sourceKind = 'plan_image';
      projectId = picked.project_id;
      sourceLabel ||= picked.label;
    } else if (image_urls && image_urls.length > 1) {
      const sheets: Array<{ bytes: Uint8Array; mimeType: string }> = [];
      for (const url of image_urls) {
        if (isGeneratedImage(url) && !uploads.includes(url)) return JSON.stringify({ success: false, error: `${url} is a generated image, so its numbers are invented. Read only the user's own plans.` });
        try { sheets.push(await fetchImageGuarded(url)); } catch (e) {
          return JSON.stringify({ success: false, error: `${url} could not be fetched: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      const pdf = await sheetsToPdf(sheets);
      if ('error' in pdf) return JSON.stringify({ success: false, error: pdf.error });
      image = { bytes: pdf, mimeType: 'application/pdf' };
      sourceKind = 'plan_image';
    } else {
      const ownUpload = uploads[uploads.length - 1];
      const source = image_url ?? ownUpload;
      if (!source) return JSON.stringify({ success: false, error: 'create needs image_url (an image the user attached or a render from this conversation) or drawing (a project drawing).' });
      if (kind === 'plan_image' && ownUpload && source !== ownUpload && !uploads.includes(source) && isGeneratedImage(source)) {
        return JSON.stringify({ success: false, error: `That is a generated image, so its numbers are invented. Read the user's own sketch instead: create again without image_url, or with image_url ${ownUpload}.` });
      }
      try {
        if (/\.pdf(\?|$)/i.test(source)) {
          const raw = await fetchBinaryGuarded(source, { maxBytes: 40_000_000 });
          if (raw.bytes[0] !== 0x25 || raw.bytes[1] !== 0x50) throw new Error('that link is not a PDF');
          const cut = await pdfPages(raw.bytes, pages?.length ? pages : page ? [page] : null);
          if ('error' in cut) return JSON.stringify({ success: false, error: cut.error });
          image = { bytes: cut.bytes, mimeType: 'application/pdf' };
          sourceKind = 'plan_image';
        } else {
          image = await fetchImageGuarded(source);
        }
      } catch (e) {
        return JSON.stringify({ success: false, error: `The image could not be fetched: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
    const { data: created, error: createErr } = await sb.from('floor_plans')
      .insert({ workspace_id: workspaceId, name: sourceLabel.trim().slice(0, 200) || '3D room from chat', source_kind: sourceKind, ...(projectId ? { project_id: projectId } : {}) })
      .select('id, workspace_id, name').single();
    if (createErr || !created) return JSON.stringify({ success: false, error: createErr?.message ?? 'The scene could not be created.' });

    const isPdf = image.mimeType === 'application/pdf';
    const path = `scene-studio/${created.workspace_id}/${created.id}/source.${isPdf ? 'pdf' : extOf(image.mimeType)}`;
    const admin = serviceClient();
    const { error: upErr } = await admin.storage.from(isPdf ? 'pdf-documents' : BUCKET).upload(path, image.bytes, { contentType: image.mimeType, upsert: false });
    if (upErr) return JSON.stringify({ success: false, error: `Upload failed: ${upErr.message}` });
    const { error: pathErr } = await sb.from('floor_plans').update({ source_storage_path: path }).eq('id', created.id);
    if (pathErr) return JSON.stringify({ success: false, error: pathErr.message });

    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/scene-studio-read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ floor_plan_id: created.id }),
    });
    const body = await res.json().catch(() => ({})) as { error?: string };
    const scene = { id: created.id, name: created.name, source_kind: sourceKind, extract_status: res.ok ? 'extracting' : 'failed' };
    onChunk?.({ type: 'scene_studio_scene', scene, timestamp: Date.now() });
    if (!res.ok) {
      return JSON.stringify({ success: false, scene, error: body.error ?? `The image could not be sent for reading (HTTP ${res.status}).` });
    }
    return JSON.stringify({
      success: true, scene,
      message: 'The 3D room is open on the canvas and the image is being read into rooms, walls and furniture (about a minute). The user rearranges it there and clicks a style to render it; renders come back into this conversation. When it holds a kitchen, the electrical and plumbing drawings are made and saved to this conversation as soon as it is read; tell the user, then use status to name the checks that fail.',
    });
  },
  {
    name: 'manage_scenes',
    description:
      '3D rooms: turn a floor plan, a room photo or a render into an editable 3D room on the canvas, where the user '
      + 'rearranges it, recolours or swaps products, and renders it photo-real in any style. '
      + 'ONLY ON REQUEST: create from a photo or render only when the person asks for a 3D room, a walkthrough, a before and after, or to move things around in the room themselves. '
      + '"Redesign this", "make it modern" and "show it from all sides" ask for PICTURES: make the redesign with the image tool, and if it cannot be made say so, never create a room instead. That tool keeps the camera of the photo, so for the other sides say that, offer the 3D room in one sentence (it is charged) and wait for a yes. '
      + 'create: reads image_url (an image the user attached, or a render from this conversation; omit it to read the image the user attached) as kind '
      + 'plan_image (a floor plan, or a kitchen sketch or elevation with printed sizes, hand-drawn or CAD), photo (a photo of a room) or render (a generated image); it is '
      + 'charged once and takes about a minute. create with drawing (a project drawing by number, title or revision id, + page, + project when names repeat) reads one page of that '
      + 'project PDF as a plan and puts the room on the project; pages (several pages) or image_urls (several plan images) read a whole house at once: '
      + 'every storey, the stairs between them, voids, and from a site plan the plot, garden zones, fences and trees. status: one scene by scene_id, with each kitchen run and the units read for it. list: the workspace\'s scenes. '
      + 'render: renders the room photo-real on the canvas in style (a style name or free words) or after style_reference_url, from the saved view or from eye height in room; '
      + 'the render arrives in the conversation and every image tool can take it. renders: the room\'s stored renders with their URLs. '
      + 'before_after: for a 3D room read from a site photo (create kind photo), the before is that photo and the after a render from the camera read off it; renders first when there is none (charged like a render) and then draws the before and after free; rerender renders again after the room changed; video_model makes an AI clip instead (you then call generate_video with the next_step it returns). '
      + 'elevation_renders: renders every kitchen wall square-on (each wall charged like a render) and saves one sheet per wall with the render above its dimensioned elevation, for the client; style as for render; failing checks (a wall changed since it was rendered) come back with the PDF. '
      + 'assembly_sheets: workshop sheets, one per distinct cabinet (exploded view, panel list with sizes and edge banding, hardware), saved as a PDF into the conversation; name every failed check per cabinet. '
        + 'drawing_set: saves the drawings (dimensioned plan of any room; elevations, separate sheets labelled Electrical and Plumbing for the electrician and plumber, and cut list for a kitchen) as a PDF: on the project as a sheet for the client view and deck, or into the conversation when the room is on no project; it returns checks, electrical and plumbing, name each failure. A KITCHEN MADE FROM A DESIGN (plan, sketch or render) ALWAYS GETS ITS ELECTRICAL AND PLUMBING DRAWINGS: status, layout, price_kitchen and drawing_set all return the electrical and plumbing checks; report them every time. '
      + 'walkthrough_video: only when the person asks for a video; records the walkthrough of the real plan, free; it arrives in the conversation. '
      + 'bake_light: lights every wall, floor and ceiling of the home once with real daylight, free, so walking and the shared walkthrough look like the pictures; bake again after furniture or finishes change. '
      + 'photograph: takes one Photo Mode picture of every room, free; they arrive in the conversation and end each room of the shared walkthrough. '
      + 'room_style: the interior style free library models are matched to (room_style: ' + ROOM_STYLES.join(', ') + '). '
      + 'client_look: what the shared walkthrough shows (look drawn: the live 3D rooms and their Photo Mode pictures; renders: also every stored render). '
      + 'A DRAWING SOMEONE BUILDS FROM (plan, elevations, dimensions for a builder or carpenter) comes only from here, never from an image generator: '
      + 'create kind plan_image from the person\'s OWN sketch or plan (never from a generated drawing), status until ready, show the person the runs and units read and ask about anything that does not add up, '
      + 'layout each run with the confirmed units, then open mode drawings. '
      + 'open: opens a scene on the canvas, by scene_id or by name ("open my Demo Apartment" = open with name); mode walk lets the user walk through it, object + mode make_3d selects that object '
      + 'for Make 3D (10 credits, the user confirms). '
      + 'finish: lays a catalogue product (by name), optionally in one of its own colourways, on the floor, walls or ceiling of one space, '
      + 'or on one part of an object (object + part, e.g. the sofa upholstery or the kitchen fronts); free. '
      + 'price_kitchen: prices the kitchen units standing in the room on a project plan from the kitchen blueprint '
      + '(runs, cabinet counts, sizes; the door model and worktop chosen on the plan are kept) and returns the subtotal. '
      + 'handles: sets how the kitchen fronts open (handles: bar_handles, knobs, gola, push_to_open, edge_pull, cup_pulls). '
      + 'layout: lays out one kitchen run (object) through the placement engine, from units left to right or automatically; each unit is built or refused with the reason (a wall unit over a window, a unit that does not fit). '
      + 'share_walkthrough: puts the room\'s scroll walkthrough on the project\'s shared client view and, with recipient_email, emails the link; the user approves on a card first. '
      + 'THE CLIENT CHOOSES: offer_choice (object + part, or room + area; product and colour, or the finish it has now) and offer_layout (room: its furniture as it stands now) let the client try that option in the shared walkthrough, with option_name and price_delta; the room does not change. '
      + 'choices: everything offered and what the client sent back. accept_choices: puts the newest answer of the client into the room; the user approves on a card first. withdraw_choice (option_name): stops offering it. '
      + 'A piece the catalogue does not have: open with object and mode find_similar. '
      + 'price_line: prices the kitchen from a supplier ready-made cabinet line (line + series): every unit matched to a cabinet code, units with no code listed. '
      + 'materials: the bill of materials, every laid finish in m² (less doors and windows, plus waste) and every placed product. add_to_quote puts it all on a draft quote, priced, with the price differences of the choices the client made; leave quote out to use the draft of the project (created if there is none). Adding the room again updates its lines. place_product (product, room) stands a catalogue product in the room at its real size, drawn with its own 3D model when it has one; with none, offer Make 3D (paid once per product) and open it only on a yes. '
      + 'cut_list: the board areas (carcass, fronts, back, plinth, m²), edge tape (m) and hardware the priced kitchen needs; price_kitchen first. '
      + 'open with fronts closed/half/open shows the cabinets with their doors and drawers that way. '
      + 'storeys: the storeys of a house (floor level, ceiling height, interior m² and spaces per storey) and its stairs. '
      + 'add_storey: puts a storey on top as one open space over the footprint below; add_stairs: stairs from a storey (storey, room) up to the next, shape by stair_shape; '
      + 'open with storey shows that storey and everything below it, or the whole house. '
      + 'outside: the roof (shape, pitch, m² of roofing), outside wall m² net of openings, garden zones by kind and m², fences and gates. '
      + 'set_roof: puts a roof (roof_shape, pitch_deg, overhang_m, a roofing product or colour) over the top of a storey; set_facade: one finish on every outside wall (cladding, brick or stone product, or a render colour); '
      + 'set_plot: the plot round the house (margin_m); add_zone: a lawn, terrace, deck, pool or driveway along one side; add_fence: a fence, hedge, railing or low wall round the plot with a gate; '
      + 'add_plant: a real 3D tree, shrub or garden piece from the plant library. open mode exterior shows it all from outside. '
      + 'furnish (brief, optionally room): furnishes the spaces from a brief, charged once: a designer model proposes every piece, a checker then sets pieces back on their walls, keeps doors, low windows and 800 mm walkways clear and separates overlaps, the designer gets one more pass at what is still wrong, and free library models dress the pieces where one fits; existing pieces stay where they are. '
      + 'Every render, drawing set and video returns to the conversation.',
    schema: z.object({
      action: z.enum(['create', 'status', 'list', 'open', 'finish', 'price_kitchen', 'handles', 'room_style', 'cut_list', 'layout', 'price_line', 'share_walkthrough', 'render', 'renders', 'drawing_set', 'elevation_renders', 'before_after', 'assembly_sheets', 'walkthrough_video', 'photograph', 'bake_light', 'client_look', 'callout', 'storeys', 'add_storey', 'add_stairs', 'outside', 'set_roof', 'set_facade', 'set_plot', 'add_zone', 'add_fence', 'add_plant', 'materials', 'add_to_quote', 'place_product', 'choices', 'offer_choice', 'offer_layout', 'withdraw_choice', 'accept_choices', 'furnish']).describe('What to do. callout labels an object in the 3D room with its name and a short note.'),
      storey: z.string().max(60).optional().describe('open: the storey to show (e.g. First Floor, or whole house); add_storey: a name for the new storey; add_stairs: the storey the stairs start on (default the lowest).'),
      stair_shape: z.enum(STAIR_SHAPES).optional().describe('add_stairs: straight, l_shape, u_shape or spiral (default straight).'),
      image_url: z.string().url().optional().describe('create: the https URL of the plan, photo or render.'),
      kind: z.enum(['plan_image', 'photo', 'render']).default('photo').describe('create: what the image shows; a dimensioned sketch or elevation is plan_image.'),
      name: z.string().max(200).optional().describe('create: a name for the scene. Any other action: the scene by its name when scene_id is not known (e.g. "Demo Apartment").'),
      scene_id: z.string().uuid().optional().describe('status/open/finish: the scene.'),
      object: z.string().max(120).optional().describe('open/finish/callout: the object, by its name in the room (e.g. sofa).'),
      mode: z.enum(['view', 'plan', 'walk', 'tour', 'make_3d', 'find_similar', 'drawings', 'exterior']).optional().describe('open: what to do in the room; plan opens the 2D floor plan of a storey square-on (walls, doors and windows, rooms with areas, furniture, scale bar, legend; pan, zoom, click to inspect, PDF) with a 2D / 3D toggle; find_similar (with object) selects a piece the catalogue does not have, so the user finds a photo of something like it and makes it 3D in the room\'s colours; exterior shows the house from outside with its roof on (render with mode exterior renders the house and garden photo-real from outside); tour flies the camera through every space in turn; drawings opens the kitchen drawing set (plan, elevations, cut list) to print.'),
      room: z.string().max(120).optional().describe('open/finish/render/offer_choice/offer_layout/furnish: the space, by name (e.g. living room).'),
      area: z.enum(['floor', 'walls', 'ceiling']).optional().describe('finish / offer_choice: which surface of the space.'),
      part: z.enum(SCENE_OBJECT_SLOTS).optional().describe('finish / offer_choice with object: which part (upholstery, legs, fronts, worktop, handles…); default the main one.'),
      product: z.string().max(200).optional().describe('finish / offer_choice: the catalogue product, by exact name or id.'),
      colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('finish: one of the product\'s own colourways, as its #rrggbb (never a free colour). set_roof / set_facade with no product: the paint or tile colour.'),
      roof_shape: z.enum(ROOF_SHAPES).optional().describe('set_roof: flat, gable, hip or shed (mono-pitch); default gable.'),
      pitch_deg: z.number().min(0).max(60).optional().describe('set_roof: roof pitch in degrees (default 30, 15 for shed).'),
      overhang_m: z.number().min(0).max(1.5).optional().describe('set_roof: how far the eaves stand out past the walls, m (default 0.4).'),
      zone_kind: z.enum(OUTDOOR_KINDS).optional().describe('add_zone: lawn, paving, deck, gravel, planting, pool, terrace or driveway.'),
      side: z.enum(HOUSE_SIDES).optional().describe('add_zone: which side of the house the zone runs along (front is the bottom of the plan).'),
      depth_m: z.number().min(0.5).max(50).optional().describe('add_zone: how far the zone reaches out from the house, m (default 3).'),
      margin_m: z.number().min(0).max(100).optional().describe('set_plot: the clear distance from the house to the plot boundary on every side, m (default 5).'),
      fence_kind: z.enum(['fence', 'hedge', 'railing', 'low_wall']).optional().describe('add_fence: what runs round the plot (default fence); a gate is added at the front except on a hedge.'),
      plant: z.string().max(80).optional().describe('add_plant: the plant or garden piece by name (olive tree, cypress, palm tree, boxwood, pergola, parasol, sun lounger, garden light).'),
      project: z.string().max(200).optional().describe('price_kitchen: the project to price on, by name, when the room has none yet; create with drawing: the project the drawing is on.'),
      fronts: z.enum(['closed', 'half', 'open']).optional().describe('open: show the kitchen doors and drawers closed, half open or open.'),
      room_style: z.enum(ROOM_STYLES).optional().describe('room_style: the interior style of the room.'),
      look: z.enum(CLIENT_LOOKS).optional().describe('client_look: drawn or renders.'),
      handles: z.enum(CABINET_HARDWARE).optional().describe('handles: how the kitchen fronts open.'),
      units: z.array(z.object({
        type: z.enum(KITCHEN_MODULE_TYPES), width_cm: z.number(),
        fuel: z.enum(['electric', 'gas']).optional().describe('oven_base only: the hob above it. Ask; never assume.'),
        extraction: z.enum(['ducted', 'recirculation']).optional().describe('extractor only: ducted to outside, or recirculating through a carbon filter. Ask; never assume.'),
      })).optional().describe('layout: the units of the run left to right; omit for an automatic layout. Give each hob its fuel and each extractor its extraction once the person says.'),
      seating_cm: z.number().optional().describe('layout: seating overhang of an island worktop, cm.'),
      option_name: z.string().max(80).optional().describe('offer_choice / offer_layout / withdraw_choice: the name the client sees (e.g. Navy Linen, Sofa by the Window).'),
      price_delta: z.number().optional().describe('offer_choice / offer_layout: what the option adds to the price, negative when it saves. Only a figure the user gave.'),
      recipient_email: z.string().max(200).optional().describe('share_walkthrough: email the client view link to this address (optional).'),
      recipient_name: z.string().max(120).optional().describe('share_walkthrough: the recipient\'s name for the greeting.'),
      confirm: z.boolean().optional().describe('Leave unset. share_walkthrough, accept_choices, withdraw_choice and client_look preview and ask the user to approve; the Approve button re-invokes them with confirm:true.'),
      answer_id: z.string().uuid().optional().describe('accept_choices: leave unset; the approval card fills it with the answer it showed.'),
      line: z.string().max(200).optional().describe('price_line: the ready-made cabinet line, by name (e.g. Trend Line).'),
      quote: z.string().max(200).optional().describe('add_to_quote: the draft quote, by name or id. Leave out for the project\'s own draft.'),
      series: z.string().max(120).optional().describe('price_line: the front series of that line (e.g. BONO).'),
      sun_hour: z.number().min(6).max(20).optional().describe('open: light the room by the sun at this hour of the day (6 to 20).'),
      note: z.string().max(80).optional().describe('callout: the short note shown under the object name (e.g. pivot door).'),
      hide: z.boolean().optional().describe('callout: true removes the label from the object.'),
      night: z.boolean().optional().describe('open: show the room at night, lit by its own lamps and pendants (and a ceiling light in every space without one).'),
      style: z.string().max(200).optional().describe('render / elevation_renders: the style, by name (e.g. Japandi) or in a few words.'),
      style_reference_url: z.string().url().optional().describe('render: an image whose look the render follows, instead of a style name.'),
      drawing: z.string().max(200).optional().describe('create: a project drawing (number, title or revision id) to read instead of image_url.'),
      page: z.number().int().min(1).max(500).optional().describe('create with drawing: which page holds the plan (default 1).'),
      pages: z.array(z.number().int().min(1).max(500)).min(1).max(MAX_SHEETS).optional().describe('create with drawing or a PDF image_url: several pages read into ONE house, one per storey (ground first) plus a site plan, e.g. [3,4,5].'),
      image_urls: z.array(z.string().url()).min(2).max(MAX_SHEETS).optional().describe('create: several plan images read into ONE house, one per storey (ground first) plus a site plan.'),
      rerender: z.boolean().optional().describe('before_after: render from the photo again even when one exists (the room changed since).'),
      video_model: z.string().max(80).optional().describe('before_after: an AI video model key for a generated clip instead of the free drawn one; only when the person asks for it.'),
      brief: z.string().max(2000).optional().describe('furnish: who lives there and what each space needs, in the person\'s words (e.g. a young couple, warm modern; island with 3 stools, 3-seat sofa and TV, double bed with two bedside tables).'),
      blueprint: z.string().max(200).optional().describe('price_kitchen: the kitchen blueprint to price with, by name: New Kitchen From Boards prices from the boards, New Kitchen per running metre; default the first one listed.'),
    }),
  },
);

const LIBRARY_PROP_KINDS = ['plant', 'vase', 'books', 'cushion', 'fruit_bowl', 'kettle', 'toaster', 'coffee_machine'] as const;

export const createSceneLibraryTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => tool(
  async ({ action, scene_id: sceneIdArg, name, room, area, object, part, prop, on_object, query, pick, new_piece, confirm }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    if (!userId || !jwt) return JSON.stringify({ success: false, error: 'Scene Studio needs a signed-in user.' });
    const sb = callerDbClient(jwt, userId, workspaceId);
    let sceneId = sceneIdArg;
    if (!sceneId) {
      if (!name?.trim()) return JSON.stringify({ success: false, error: 'Say which 3D room (scene_id or name).' });
      const { data: hits } = await sb.from('floor_plans').select('id, name').eq('workspace_id', workspaceId)
        .ilike('name', `%${name.trim().replace(/[%_,()]/g, ' ')}%`).order('updated_at', { ascending: false }).limit(6);
      const list = (hits ?? []) as Array<{ id: string; name: string }>;
      const hit = list.find((h) => h.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? (list.length === 1 ? list[0] : null);
      if (!hit) return JSON.stringify({ success: false, error: list.length ? `More than one 3D room matches "${name}".` : `No 3D room called "${name}".`, matches: list });
      sceneId = hit.id;
    }
    const byName = <T extends { name?: string; label?: string }>(rows: T[], q: string) => {
      const n = q.trim().toLowerCase();
      return rows.find((r) => (r.name ?? r.label ?? '').toLowerCase() === n) ?? rows.find((r) => (r.name ?? r.label ?? '').toLowerCase().includes(n)) ?? null;
    };
    const [{ data: rooms }, { data: objects }] = await Promise.all([
      sb.from('floor_plan_rooms').select('id, name').eq('floor_plan_id', sceneId).is('outdoor_kind', null),
      sb.from('floor_plan_objects').select('id, label, kind, room_id').eq('floor_plan_id', sceneId).is('removed_at', null),
    ]);
    const roomRow = room ? byName((rooms ?? []) as Array<{ id: string; name: string }>, room) : null;
    const inRoom = ((objects ?? []) as Array<{ id: string; label: string; kind: string; room_id: string | null }>).filter((o) => !roomRow || o.room_id === roomRow.id);
    const objRow = object ? byName(inRoom, object) : null;
    const hostRow = on_object ? byName(inRoom, on_object) : null;
    if (room && !roomRow) return JSON.stringify({ success: false, error: `No space called "${room}" in this 3D room.`, spaces: (rooms ?? []).map((r: any) => r.name) });
    if (object && !objRow && !(action === 'make' && new_piece)) return JSON.stringify({ success: false, error: `No "${object}" in ${roomRow ? roomRow.name : 'this 3D room'}.` });

    if (action === 'make') {
      const what = query?.trim() ?? '';
      if (what.length < 3) return JSON.stringify({ success: false, error: 'make needs query: what it should look like, in the person\'s words.' });
      const material = objRow ? !!part : !!(roomRow && area);
      if (!material && !objRow && !(new_piece && roomRow && object)) {
        return JSON.stringify({ success: false, error: 'Name a surface (room + area), a part (object + part), a piece in the room (object), or a new piece (room + object as its name + new_piece with its kind and size).' });
      }
      const price = await creditsOf(sb, material ? 'surface-texture' : 'object-3d-described');
      const where = material ? (objRow ? `the ${part} of ${objRow.label}` : `the ${area} of ${roomRow!.name}`) : objRow ? objRow.label : `${object} in ${roomRow!.name}`;
      if (confirm !== true) {
        onChunk?.({
          type: 'action_confirmation', tool: 'scene_library', input: { action, scene_id: sceneId, room, area, object, part, query: what, new_piece, confirm: true },
          title: `Make ${material ? 'this material' : 'this piece'}${price ? ` for ${price} credits` : ''}?`,
          summary: `"${what}", for ${where}. It is checked before it is shown; if it does not pass, the credits come back.`,
          danger: false, toolkit_id: 'generation', timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, credits: price, message: 'Waiting for the user to approve on the card. Do not retry.' });
      }
      const post = async (fn: string, payload: Record<string, unknown>) => {
        const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const b = await r.json().catch(() => ({})) as Record<string, any>;
        return { b, error: r.ok && b.success ? null : String(b.error ?? `It answered HTTP ${r.status}.`) };
      };
      const show = (objectId: string | null) => onChunk?.({ type: 'scene_studio_scene', scene: { id: sceneId, name: name ?? '3D room', intent: { mode: 'view', object_id: objectId, room_id: roomRow?.id ?? null, nonce: Date.now() } }, timestamp: Date.now() });
      if (material) {
        const r = await post('scene-library', { action: 'make', floor_plan_id: sceneId, query: what, picked: 'agent', target: objRow ? { kind: 'finish', object_id: objRow.id, slot: part } : { kind: 'surface', room_id: roomRow!.id, surface: area } });
        if (r.error) return JSON.stringify({ success: false, error: r.error, credits_required: r.b.credits_required });
        show(objRow?.id ?? null);
        return JSON.stringify({ success: true, made: r.b.asset?.label, on: where, credits_used: r.b.credits_used, message: 'It is laid in the room and kept for this business. It is a picture of a material, not a product they sell.' });
      }
      let objectId = objRow?.id ?? '';
      if (!objectId) {
        const { data: host } = await sb.from('floor_plan_rooms').select('outline, level_index').eq('id', roomRow!.id).single();
        const at = host as { outline?: number[][]; level_index?: number } | null;
        const pts = at?.outline?.length ? at.outline : [[2000, 2000]];
        const mid = (i: number) => Math.round((Math.min(...pts.map((p) => p[i])) + Math.max(...pts.map((p) => p[i]))) / 2);
        const { data: created, error } = await sb.from('floor_plan_objects').insert({
          floor_plan_id: sceneId, room_id: roomRow!.id, kind: new_piece!.kind, label: object!.slice(0, 200), level_index: at?.level_index ?? 0,
          x_mm: mid(0), y_mm: mid(1), rotation_deg: 0, width_mm: new_piece!.width_mm, depth_mm: new_piece!.depth_mm, height_mm: new_piece!.height_mm, elevation_mm: 0, size_source: 'manual', source: 'placed',
        }).select('id').single();
        if (error || !created) return JSON.stringify({ success: false, error: error?.message ?? 'The piece could not be placed.' });
        objectId = created.id;
      }
      const r = await post('object-3d', { floor_plan_object_id: objectId, description: what });
      show(objectId);
      if (r.error) return JSON.stringify({ success: false, error: r.error, credits_required: r.b.credits_required, ...(objRow ? {} : { note: 'The piece stands in the room as a plain block.' }) });
      return JSON.stringify({ success: true, status: 'processing', piece: objRow?.label ?? object, credits_used: r.b.credits_used ?? 0, message: 'It is being made and checked; it appears in the room in about a minute. If it does not pass the check, the credits come back and the side panel says why.' });
    }

    const listOnly = action === 'search';
    let target: Record<string, unknown>;
    if (action === 'add_prop') {
      const host = hostRow ?? objRow;
      const roomId = roomRow?.id ?? host?.room_id;
      if (!prop || !roomId) return JSON.stringify({ success: false, error: 'add_prop needs prop and room (or on_object).' });
      target = { kind: 'prop', room_id: roomId, prop, on_object_id: host?.id ?? null };
    } else if (objRow) {
      target = part ? { kind: 'finish', object_id: objRow.id, slot: part } : { kind: 'object', object_id: objRow.id };
    } else if (roomRow && area) {
      target = { kind: 'surface', room_id: roomRow.id, surface: area };
    } else {
      return JSON.stringify({ success: false, error: 'Name a surface (room + area), a part (object + part), an object (its 3D model), or add_prop.' });
    }
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/scene-library`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: listOnly ? 'search' : 'use', floor_plan_id: sceneId, target, query: query || undefined,
        picked: 'agent', pick: pick ? { source: pick.split(':')[0], source_id: pick.split(':')[1] } : undefined,
      }),
    });
    const body = await res.json().catch(() => ({})) as Record<string, any>;
    if (!res.ok) return JSON.stringify({ success: false, error: body.error ?? `The library answered HTTP ${res.status}.` });
    const candidates = ((body.candidates ?? []) as any[]).map((c) => ({ key: c.key, label: c.label, source: c.source, license: c.license, authors: c.authors, fits: c.fits, stored: c.stored, thumbnail_url: c.thumbnail_url }));
    onChunk?.({ type: 'scene_library_result', action, scene_id: sceneId, candidates, auto_pick: body.auto_pick ?? null, asset: body.asset ?? null, credit: body.credit ?? [], timestamp: Date.now() });
    if (!listOnly && body.success) onChunk?.({ type: 'scene_studio_scene', scene: { id: sceneId, name: name ?? '3D room' }, timestamp: Date.now() });
    return JSON.stringify({
      success: body.success === true, status: body.status ?? (body.success ? 'used' : undefined), error: body.error,
      used: body.asset ? { label: body.asset.label, source: body.asset.source, licence: body.asset.license, reused: body.asset.reused } : undefined,
      candidates: wrapUntrusted('library results', JSON.stringify(candidates.map((c) => ({ key: c.key, label: c.label, fits: c.fits, stored: c.stored })))),
      auto_pick: body.auto_pick ?? null,
      others_offered: body.others?.length && target.kind !== 'prop' ? { count: body.others.length, where: 'the room\'s side panel, under Picked for You, one click swaps' } : undefined,
      own_products: body.own ? { kind: body.own.kind, in_catalogue: body.own.products, ready_in_3d: body.own.ready, one_fits: body.own.fits, without_3d_model: body.own.can_make } : undefined,
      next_step: body.status === 'no_match' && target.kind === 'object' ? objRow && ['rug', 'artwork', 'mirror'].includes(objRow.kind) ? 'No library model fits; it stays as it is drawn. A catalogue product can take its place.' : 'No library model fits: offer action make with the person\'s words (straight and round shapes; not sofas, plants or carved pieces), or manage_scenes open with object and mode make_3d from the render. Both are paid and the user confirms.'
        : body.status === 'no_match' ? 'Nothing in the library is close: offer action make, which draws the material from the person\'s words (paid, the user confirms).' : undefined,
      credit: body.credit?.length ? `From ${body.credit.join(', ')}${candidates.some((c) => c.source !== 'catalogue' && c.license !== 'CC0-1.0') ? ` (CC BY 4.0, modified${candidates.some((c) => c.source === 'hssd') ? '; HSSD used with permission' : ''})` : ' (CC0)'}.` : undefined,
    });
  },
  {
    name: 'scene_library',
    description:
      'Free library materials (Poly Haven, ambientCG) and real-size furniture models (Amazon Berkeley Objects, imagine.io kitchen appliances, and vetted plants, books and bathroom pieces) for a 3D room. The workspace\'s own products with a 3D model always come first (source catalogue), and once it has enough of a kind the free ones are offered only when none fits: say so when own_products shows it. A surface or part '
      + 'that already has a catalogue product, or a product with its own 3D model, is always kept and refused here. '
      + 'search: the closest library items for a surface (room + area), a part of an object (object + part), or an object with no 3D model (object), nothing stored. '
      + 'use: puts the clear best match (or pick, a key from search) on it; each item is downloaded once and reused by every room. '
      + 'add_prop: a styling prop (plant, vase, books, cushion, fruit bowl, kettle, toaster, coffee machine) in a room, or on a piece (on_object: cushions on the sofa or bed, a vase on the table). '
      + 'make: when neither the catalogue nor the library has it, or the person describes something of their own: a material (room + area, or object + part) or a piece (object; or a new one with room + object as its name + new_piece) from query, their words. Paid, a card asks first. Regular shapes only: for a sofa, a plant or a carved piece use the library or a photo. '
      + 'When no library model fits an object, make it from words, or make it 3D from the render (manage_scenes open, mode make_3d). Models are matched on kind, real size and colour, are for styling only, and are never products the workspace sells. Name the source in credit when showing results.',
    schema: z.object({
      action: z.enum(['search', 'use', 'add_prop', 'make']).describe('search lists, use applies, add_prop places a prop, make creates from words (paid).'),
      scene_id: z.string().uuid().optional().describe('The 3D room.'),
      name: z.string().max(200).optional().describe('The 3D room by name when scene_id is not known.'),
      room: z.string().max(120).optional().describe('The space, by name (e.g. living room).'),
      area: z.enum(['floor', 'walls', 'ceiling']).optional().describe('With room: which surface.'),
      object: z.string().max(120).optional().describe('The object by its name in the room (e.g. island). Without part: its 3D model.'),
      part: z.enum(SCENE_OBJECT_SLOTS).optional().describe('With object: which part (worktop, upholstery, fabric…).'),
      prop: z.enum(LIBRARY_PROP_KINDS).optional().describe('add_prop: what to place.'),
      on_object: z.string().max(120).optional().describe('add_prop: the piece it sits on (e.g. bed, sofa, coffee table).'),
      query: z.string().max(600).optional().describe('Plain words for what is wanted (e.g. white marble); built from the room when omitted. make: the full description, colours and parts included.'),
      new_piece: z.object({
        kind: z.enum(SCENE_OBJECT_KINDS).describe('What kind of piece it is; other when none fits.'),
        width_mm: z.number().int().min(20).max(20000), depth_mm: z.number().int().min(20).max(20000), height_mm: z.number().int().min(20).max(20000),
      }).optional().describe('make: a piece that is not in the room yet, with its real size.'),
      confirm: z.boolean().optional().describe('Leave unset. make asks the user on a card; the Approve button re-invokes it with confirm:true.'),
      pick: z.string().max(120).optional().describe('use: a candidate key from search (source:id). Leave out for the clear best match.'),
    }),
  },
);
