import { callClaudeMessages } from '../ai-client.ts';
import { CLAUDE_FABLE } from '../claude-models.ts';
import { debitExternalServiceCredits } from '../credit-utils.ts';
import { loadPrompt } from '../prompt-utils.ts';
import { serviceClient } from '../supabase-client.ts';
import { ROOM_STYLES, ROOM_STYLE_LABELS, isRoomStyle, type RoomStyle } from '../roomStyles.generated.ts';
import { LIBRARY_MODEL_KINDS, SCENE_OBJECT_KINDS } from '../sceneReadSchema.generated.ts';
import { checkLayout, layoutProblems, type FurnishItem, type FurnishOpening, type FurnishRoom, type LayoutProblems } from '../sceneFurnishCheck.generated.ts';

const SERVICE = 'scene-furnish';
const FURNISH_KINDS = SCENE_OBJECT_KINDS.filter((k) => !['stairs', 'tree', 'shrub', 'planter', 'pergola', 'parasol', 'sun_lounger', 'garden_light'].includes(k));
const LIBRARY_CONCURRENCY = 4;

const PIECES_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['style', 'pieces'],
  properties: {
    style: { type: 'string', enum: [...ROOM_STYLES], description: 'The one interior style the brief and these pieces belong to.' },
    pieces: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['space', 'kind', 'label', 'x_mm', 'y_mm', 'rotation_deg', 'width_mm', 'depth_mm', 'height_mm', 'elevation_mm', 'colour_hex'],
        properties: {
          space: { type: 'string' }, kind: { type: 'string', enum: FURNISH_KINDS }, label: { type: 'string' },
          x_mm: { type: 'integer' }, y_mm: { type: 'integer' }, rotation_deg: { type: 'integer' },
          width_mm: { type: 'integer' }, depth_mm: { type: 'integer' }, height_mm: { type: 'integer' }, elevation_mm: { type: 'integer' },
          colour_hex: { type: 'string' },
        },
      },
    },
  },
} as const;

type Piece = { space: string; kind: string; label: string; x_mm: number; y_mm: number; rotation_deg: number; width_mm: number; depth_mm: number; height_mm: number; elevation_mm: number; colour_hex: string };
export type FurnishPlan = { rooms: Array<FurnishRoom & { level_index: number }>; openings: Array<FurnishOpening & { level_index: number; width_mm: number }>; existing: FurnishItem[] };

/** The plan as the model reads it, and as the checker measures it. */
export async function furnishPlanOf(sb: any, sceneId: string, onlyRoom?: string): Promise<FurnishPlan | { error: string }> {
  const [rooms, walls, openings, objects] = await Promise.all([
    sb.from('floor_plan_rooms').select('id, name, outline, level_index').eq('floor_plan_id', sceneId).is('outdoor_kind', null),
    sb.from('floor_plan_walls').select('id, x1_mm, y1_mm, x2_mm, y2_mm, level_index').eq('floor_plan_id', sceneId),
    sb.from('floor_plan_openings').select('wall_id, kind, offset_mm, width_mm, sill_mm').eq('floor_plan_id', sceneId),
    sb.from('floor_plan_objects').select('room_id, kind, label, x_mm, y_mm, rotation_deg, width_mm, depth_mm, height_mm, elevation_mm').eq('floor_plan_id', sceneId).is('removed_at', null),
  ]);
  const failed = [rooms, walls, openings, objects].find((r) => r.error);
  if (failed) return { error: failed.error.message };
  const allRooms = ((rooms.data ?? []) as any[]).map((r) => ({
    id: r.id as string, name: r.name as string, level_index: Number(r.level_index ?? 0),
    outline: ((r.outline ?? []) as number[][]).map((p) => [Number(p[0]), Number(p[1])]),
  })).filter((r) => r.outline.length >= 3);
  const wanted = onlyRoom?.trim().toLowerCase();
  const picked = wanted ? allRooms.filter((r) => r.name.toLowerCase() === wanted || r.name.toLowerCase().includes(wanted)) : allRooms;
  if (!picked.length) return { error: wanted ? `No space called "${onlyRoom}" in this 3D room.` : 'This 3D room has no spaces to furnish.' };
  const wallById = new Map(((walls.data ?? []) as any[]).map((w) => [w.id as string, w]));
  const ops = ((openings.data ?? []) as any[]).flatMap((o) => {
    const w = wallById.get(o.wall_id);
    if (!w) return [];
    const [x1, y1, x2, y2] = [Number(w.x1_mm), Number(w.y1_mm), Number(w.x2_mm), Number(w.y2_mm)];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / len; const uy = (y2 - y1) / len;
    const a = Number(o.offset_mm); const b = a + Number(o.width_mm);
    return [{
      kind: o.kind, level_index: Number(w.level_index ?? 0), width_mm: Number(o.width_mm), sill_mm: Number(o.sill_mm ?? 0),
      x1: Math.round(x1 + ux * a), y1: Math.round(y1 + uy * a), x2: Math.round(x1 + ux * b), y2: Math.round(y1 + uy * b),
    }];
  });
  const ids = new Set(picked.map((r) => r.id));
  const existing = ((objects.data ?? []) as any[]).filter((o) => ids.has(o.room_id) && o.kind !== 'stairs').map((o) => ({
    room_id: o.room_id, kind: o.kind, label: o.label, fixed: true,
    x_mm: Number(o.x_mm), y_mm: Number(o.y_mm), rotation_deg: Number(o.rotation_deg), width_mm: Number(o.width_mm), depth_mm: Number(o.depth_mm),
    height_mm: Number(o.height_mm), elevation_mm: Number(o.elevation_mm),
  }));
  return { rooms: picked, openings: ops, existing };
}

const planText = (p: FurnishPlan) => JSON.stringify({
  spaces: p.rooms.map((r) => ({ name: r.name, storey: r.level_index, outline_mm: r.outline })),
  doors_and_windows: p.openings.map((o) => ({ kind: o.kind, storey: o.level_index, from_mm: [o.x1, o.y1], to_mm: [o.x2, o.y2], width_mm: o.width_mm, sill_mm: o.sill_mm })),
  already_there: p.existing.map((e) => ({ space: p.rooms.find((r) => r.id === e.room_id)?.name, kind: e.kind, label: e.label, x_mm: e.x_mm, y_mm: e.y_mm, rotation_deg: e.rotation_deg, width_mm: e.width_mm, depth_mm: e.depth_mm })),
});

function toItems(p: FurnishPlan, pieces: Piece[]): FurnishItem[] {
  return pieces.flatMap((x) => {
    const room = p.rooms.find((r) => r.name.toLowerCase() === x.space.trim().toLowerCase());
    if (!room || !(FURNISH_KINDS as readonly string[]).includes(x.kind)) return [];
    const pos = (n: number, lo: number, hi: number) => Math.min(Math.max(Math.round(n), lo), hi);
    return [{
      room_id: room.id, kind: x.kind, label: x.label.trim().slice(0, 200) || x.kind,
      x_mm: Math.round(x.x_mm), y_mm: Math.round(x.y_mm), rotation_deg: ((Math.round(x.rotation_deg) % 360) + 360) % 360,
      width_mm: pos(x.width_mm, 50, 6000), depth_mm: pos(x.depth_mm, 10, 4000), height_mm: pos(x.height_mm, 5, 3000), elevation_mm: pos(x.elevation_mm, 0, 2900),
      colour_hex: /^#[0-9a-fA-F]{6}$/.test(x.colour_hex) ? x.colour_hex : null,
    }];
  });
}

/** Checks every storey on its own, so a door upstairs never clears a bed downstairs. */
function checkByStorey(p: FurnishPlan, items: FurnishItem[]) {
  const levels = [...new Set(p.rooms.map((r) => r.level_index))];
  const out = { items: [] as FurnishItem[], fixes: [] as string[], problems: [] as string[] };
  for (const lv of levels) {
    const rooms = p.rooms.filter((r) => r.level_index === lv);
    const ids = new Set(rooms.map((r) => r.id));
    const r = checkLayout(rooms, p.openings.filter((o) => o.level_index === lv), items.filter((i) => ids.has(i.room_id)));
    out.items.push(...r.items); out.fixes.push(...r.fixes); out.problems.push(...r.problems);
  }
  return out;
}

function countProblems(p: FurnishPlan, items: FurnishItem[]): LayoutProblems {
  const total: LayoutProblems = { outside: 0, overlaps: 0, facing_wall: 0, off_wall: 0, tight_gaps: 0, door_blocked: 0, window_blocked: 0 };
  for (const lv of [...new Set(p.rooms.map((r) => r.level_index))]) {
    const rooms = p.rooms.filter((r) => r.level_index === lv);
    const ids = new Set(rooms.map((r) => r.id));
    const n = layoutProblems(rooms, p.openings.filter((o) => o.level_index === lv), items.filter((i) => ids.has(i.room_id))) as LayoutProblems;
    for (const k of Object.keys(total) as Array<keyof LayoutProblems>) total[k] += n[k];
  }
  return total;
}

async function propose(admin: any, uid: string, ws: string, subcategory: 'propose' | 'revise', vars: Record<string, string>): Promise<{ style: string; pieces: Piece[] }> {
  let text = await loadPrompt(admin, 'generation', 'scene_furnish', subcategory);
  for (const [k, v] of Object.entries({ ...vars, kinds: FURNISH_KINDS.join(', ') })) text = text.split(`{${k}}`).join(v);
  const started = Date.now();
  const res = await callClaudeMessages({
    model: CLAUDE_FABLE, max_tokens: 16000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PIECES_SCHEMA } },
    messages: [{ role: 'user', content: text }],
  }, { task: `scene-furnish:${subcategory}`, userId: uid, workspaceId: ws, timeoutMs: 240_000, costLoggedByCaller: true }) as {
    stop_reason?: string; content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number };
  };
  await admin.from('ai_call_logs').insert({
    task: `scene-furnish:${subcategory}`, model: CLAUDE_FABLE, input_tokens: res.usage?.input_tokens ?? 0, output_tokens: res.usage?.output_tokens ?? 0,
    cost: null, latency_ms: Date.now() - started, action: 'use_ai_result', error_message: res.stop_reason === 'end_turn' ? null : res.stop_reason ?? null,
  });
  if (res.stop_reason !== 'end_turn') throw new Error(res.stop_reason === 'refusal' ? 'The designer declined the brief.' : `The layout came back incomplete (${res.stop_reason}).`);
  const json = (res.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  return JSON.parse(json) as { style: string; pieces: Piece[] };
}

export interface FurnishOutcome {
  placed: Array<{ id: string; label: string; kind: string; space: string }>;
  fixes: string[]; problems: string[]; revised: boolean;
  checks: { proposed: LayoutProblems; placed: LayoutProblems };
  credits_used: number;
  style: RoomStyle | null;
}

/** Proposes the pieces of a brief, corrects them with the checker, asks once more if problems remain, and stands them in the room. */
export async function furnishScene(
  sb: any, uid: string, ws: string, sceneId: string, brief: string, onlyRoom?: string,
): Promise<FurnishOutcome | { error: string; status?: number }> {
  const plan = await furnishPlanOf(sb, sceneId, onlyRoom);
  if ('error' in plan) return plan;
  const admin = serviceClient();
  const debit = await debitExternalServiceCredits(admin, uid, SERVICE, 'scene_studio_furnish', 1, { floor_plan_id: sceneId, room: onlyRoom ?? null }, ws);
  if (!debit.success) return { error: debit.error ?? 'Not enough credits to furnish.', status: 402 };
  const refund = (why: string) => admin.rpc('refund_credits', {
    p_user_id: uid, p_amount: debit.credits_debited, p_operation_type: 'scene_studio_furnish_refund',
    p_description: `Furnish refunded: ${why.slice(0, 120)}`, p_metadata: { refunds_transaction_id: debit.transaction_id ?? null }, p_workspace_id: ws,
  }).then(() => {}, () => {});

  let checked: ReturnType<typeof checkByStorey>;
  let proposed: LayoutProblems;
  let revised = false;
  const { data: sceneRow } = await sb.from('floor_plans').select('room_style').eq('id', sceneId).maybeSingle();
  let style: RoomStyle | null = isRoomStyle(sceneRow?.room_style) ? sceneRow.room_style : null;
  try {
    const vars = { plan: planText(plan), brief: brief.slice(0, 2000) + (style ? `\nRoom style already chosen: ${ROOM_STYLE_LABELS[style]}.` : '') };
    const design = await propose(admin, uid, ws, 'propose', vars);
    const first = toItems(plan, design.pieces);
    if (!style && isRoomStyle(design.style)) {
      style = design.style;
      await sb.from('floor_plans').update({ room_style: style }).eq('id', sceneId).is('room_style', null);
    }
    if (!first.length) throw new Error('The designer proposed nothing that fits the spaces of this room.');
    proposed = countProblems(plan, [...plan.existing, ...first]);
    checked = checkByStorey(plan, [...plan.existing, ...first]);
    if (checked.problems.length) {
      const layout = JSON.stringify(checked.items.filter((i) => !i.fixed).map((i) => ({ ...i, space: plan.rooms.find((r) => r.id === i.room_id)?.name, room_id: undefined })));
      const second = toItems(plan, (await propose(admin, uid, ws, 'revise', { ...vars, layout, problems: checked.problems.map((s) => `- ${s}`).join('\n') })).pieces);
      if (second.length) {
        const again = checkByStorey(plan, [...plan.existing, ...second]);
        if (again.problems.length <= checked.problems.length) { checked = again; revised = true; }
      }
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    await refund(why);
    return { error: `${why} You were not charged.` };
  }

  const fresh = checked.items.filter((i) => !i.fixed);
  const levelOf = new Map(plan.rooms.map((r) => [r.id, r.level_index]));
  const { data: rows, error } = await sb.from('floor_plan_objects').insert(fresh.map((i) => ({
    floor_plan_id: sceneId, room_id: i.room_id, level_index: levelOf.get(i.room_id) ?? 0, kind: i.kind, label: i.label,
    x_mm: i.x_mm, y_mm: i.y_mm, rotation_deg: i.rotation_deg, width_mm: i.width_mm, depth_mm: i.depth_mm, height_mm: i.height_mm,
    elevation_mm: i.elevation_mm, colour_hex: i.colour_hex ?? null, size_source: 'estimated', source: 'placed',
  }))).select('id, label, kind, room_id');
  if (error) return { error: `The layout was made but could not be saved: ${error.message}` };
  const nameOf = new Map(plan.rooms.map((r) => [r.id, r.name]));
  return {
    placed: ((rows ?? []) as any[]).map((r) => ({ id: r.id, label: r.label, kind: r.kind, space: nameOf.get(r.room_id) ?? '' })),
    fixes: checked.fixes, problems: checked.problems, revised,
    checks: { proposed, placed: countProblems(plan, checked.items) },
    credits_used: debit.credits_debited, style,
  };
}

/** Find-or-make for the pieces just placed: a free library model where one fits; the rest stay drawn and can be made 3D on request. */
export async function dressFromLibrary(jwt: string, sceneId: string, placed: FurnishOutcome['placed']) {
  const todo = placed.filter((p) => LIBRARY_MODEL_KINDS.has(p.kind));
  const found: string[] = [];
  const drawn: string[] = [];
  for (let i = 0; i < todo.length; i += LIBRARY_CONCURRENCY) {
    await Promise.all(todo.slice(i, i + LIBRARY_CONCURRENCY).map(async (p) => {
      const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/scene-library`, {
        method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'use', floor_plan_id: sceneId, target: { kind: 'object', object_id: p.id }, picked: 'agent' }),
      }).catch(() => null);
      const body = res ? await res.json().catch(() => ({})) as Record<string, any> : {};
      (res?.ok && body.success === true ? found : drawn).push(p.label);
    }));
  }
  return { library_models: found, drawn_shapes: drawn, swap: found.length ? 'The room\'s side panel lists these under Picked for You, each with up to 3 others to swap in with one click. Tell the user.' : undefined };
}
