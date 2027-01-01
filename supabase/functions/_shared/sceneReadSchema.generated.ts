// GENERATED MIRROR of src/lib/scene/sceneReadSchema.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const SCENE_OBJECT_KINDS = [
  'sofa', 'armchair', 'chair', 'stool', 'dining_table', 'coffee_table', 'side_table', 'desk', 'bed', 'nightstand',
  'wardrobe', 'cabinet', 'shelving', 'tv_unit', 'tv', 'rug', 'lamp', 'pendant', 'plant', 'artwork', 'mirror', 'curtain',
  'kitchen_base', 'kitchen_wall', 'kitchen_tall', 'island', 'appliance', 'sink', 'toilet', 'bathtub', 'shower', 'vanity',
  'stairs', 'fireplace', 'radiator',
  'tree', 'shrub', 'planter', 'pergola', 'parasol', 'sun_lounger', 'garden_light', 'other',
] as const;
export type SceneObjectKind = typeof SCENE_OBJECT_KINDS[number];

export const SCENE_OBJECT_SLOTS = [
  'upholstery', 'legs', 'frame', 'bedding', 'top', 'seat', 'fronts', 'carcass', 'worktop', 'handles', 'plinth',
  'shade', 'base', 'fabric', 'body',
] as const;
export type SceneObjectSlot = typeof SCENE_OBJECT_SLOTS[number];

export const SCENE_SLOT_LABELS: Record<SceneObjectSlot, string> = {
  upholstery: 'Upholstery', legs: 'Legs', frame: 'Frame', bedding: 'Bedding', top: 'Top', seat: 'Seat',
  fronts: 'Fronts', carcass: 'Carcass', worktop: 'Worktop', handles: 'Handles', plinth: 'Plinth',
  shade: 'Shade', base: 'Base', fabric: 'Fabric', body: 'Body',
};

export const SCENE_KIND_SLOTS: Partial<Record<SceneObjectKind, readonly SceneObjectSlot[]>> = {
  sofa: ['upholstery', 'legs'], armchair: ['upholstery', 'legs'], bed: ['frame', 'bedding'],
  dining_table: ['top', 'legs'], coffee_table: ['top', 'legs'], side_table: ['top', 'legs'], desk: ['top', 'legs'],
  chair: ['seat', 'legs'], stool: ['seat', 'legs'],
  kitchen_base: ['fronts', 'carcass', 'worktop', 'handles', 'plinth'], island: ['fronts', 'carcass', 'worktop', 'handles', 'plinth'],
  sink: ['fronts', 'carcass', 'worktop', 'handles', 'plinth'], kitchen_wall: ['fronts', 'carcass', 'handles'],
  kitchen_tall: ['fronts', 'carcass', 'handles', 'plinth'], wardrobe: ['fronts', 'carcass', 'handles', 'plinth'],
  cabinet: ['fronts', 'handles', 'legs'], nightstand: ['fronts', 'handles', 'legs'], tv_unit: ['fronts', 'handles', 'legs'],
  vanity: ['fronts', 'handles', 'legs'], lamp: ['shade', 'base'], pendant: ['shade'], rug: ['fabric'], curtain: ['fabric'],
  pergola: ['frame'], parasol: ['fabric'], sun_lounger: ['upholstery'],
};

export const SCENE_SLOT_FOLLOWS: Partial<Record<SceneObjectSlot, SceneObjectSlot>> = { carcass: 'fronts' };

export const slotsForKind = (kind: string): readonly SceneObjectSlot[] =>
  SCENE_KIND_SLOTS[kind as SceneObjectKind] ?? ['body'];

export const madeColour = (obj: { model_finish?: string | null }, slot: SceneObjectSlot): string | null =>
  obj.model_finish?.match(new RegExp(`(?:^|, )${SCENE_SLOT_LABELS[slot].toLowerCase()} in colour (#[0-9a-f]{6})`, 'i'))?.[1] ?? null;

export const FREE_STANDING_KINDS: ReadonlySet<string> = new Set([
  'sofa', 'armchair', 'chair', 'stool', 'dining_table', 'coffee_table', 'side_table', 'desk', 'bed', 'nightstand',
  'wardrobe', 'cabinet', 'shelving', 'tv_unit', 'lamp', 'plant', 'toilet', 'bathtub', 'vanity',
]);

export const LIBRARY_MODEL_KINDS: ReadonlySet<string> = new Set([
  ...FREE_STANDING_KINDS, 'pendant', 'appliance', 'rug', 'artwork', 'mirror', 'fireplace', 'radiator', 'shower',
]);

export const DESCRIBABLE_KINDS: ReadonlySet<string> = new Set([
  ...[...LIBRARY_MODEL_KINDS].filter((k) => !['rug', 'artwork', 'plant', 'sofa', 'armchair'].includes(k)),
  'sink', 'tv', 'planter', 'pergola', 'parasol', 'sun_lounger', 'garden_light', 'other',
]);

export const canFindSimilar = (o: { kind: string; product_id?: string | null }) =>
  !o.product_id && (FREE_STANDING_KINDS.has(o.kind) || o.kind === 'pendant');

export const STAIR_SHAPES = ['straight', 'l_shape', 'u_shape', 'spiral'] as const;
export type StairShape = typeof STAIR_SHAPES[number];
export const STAIR_SHAPE_LABELS: Record<StairShape, string> = { straight: 'Straight', l_shape: 'L-Shaped', u_shape: 'U-Shaped', spiral: 'Spiral' };

export const GARDEN_OBJECT_KINDS = ['tree', 'shrub', 'planter', 'pergola', 'parasol', 'sun_lounger', 'garden_light'] as const;
export const GARDEN_OBJECT_LABELS: Record<typeof GARDEN_OBJECT_KINDS[number], string> = {
  tree: 'Tree', shrub: 'Shrub', planter: 'Planter', pergola: 'Pergola', parasol: 'Parasol', sun_lounger: 'Sun Lounger', garden_light: 'Garden Light',
};
export const GARDEN_OBJECT_SIZES: Record<typeof GARDEN_OBJECT_KINDS[number], { width_mm: number; depth_mm: number; height_mm: number }> = {
  tree: { width_mm: 3500, depth_mm: 3500, height_mm: 4200 }, shrub: { width_mm: 1000, depth_mm: 1000, height_mm: 900 },
  planter: { width_mm: 900, depth_mm: 900, height_mm: 1700 }, pergola: { width_mm: 3600, depth_mm: 3000, height_mm: 2600 },
  parasol: { width_mm: 3000, depth_mm: 3000, height_mm: 2500 }, sun_lounger: { width_mm: 700, depth_mm: 1950, height_mm: 350 },
  garden_light: { width_mm: 150, depth_mm: 150, height_mm: 600 },
};

export const ROOF_SHAPES = ['flat', 'gable', 'hip', 'shed'] as const;
export type RoofShape = typeof ROOF_SHAPES[number];
export const ROOF_SHAPE_LABELS: Record<RoofShape, string> = { flat: 'Flat', gable: 'Gable', hip: 'Hip', shed: 'Mono-Pitch' };

export const OUTDOOR_KINDS = ['lawn', 'paving', 'deck', 'gravel', 'planting', 'pool', 'terrace', 'driveway'] as const;
export type OutdoorKind = typeof OUTDOOR_KINDS[number];
export const OUTDOOR_KIND_LABELS: Record<OutdoorKind, string> = {
  lawn: 'Lawn', paving: 'Paving', deck: 'Deck', gravel: 'Gravel', planting: 'Planting Bed', pool: 'Pool', terrace: 'Terrace', driveway: 'Driveway',
};

export const WALL_KINDS = ['wall', 'fence', 'hedge', 'railing', 'low_wall'] as const;
export type WallKind = typeof WALL_KINDS[number];
export const WALL_KIND_LABELS: Record<WallKind, string> = { wall: 'Wall', fence: 'Fence', hedge: 'Hedge', railing: 'Railing', low_wall: 'Low Wall' };
export const BOUNDARY_DEFAULTS: Record<Exclude<WallKind, 'wall'>, { height_mm: number; thickness_mm: number }> = {
  fence: { height_mm: 1500, thickness_mm: 60 }, hedge: { height_mm: 1600, thickness_mm: 600 },
  railing: { height_mm: 1000, thickness_mm: 60 }, low_wall: { height_mm: 900, thickness_mm: 200 },
};

export const SCENE_OPENING_KINDS = ['door', 'window', 'opening', 'gate'] as const;
export type SceneOpeningKind = typeof SCENE_OPENING_KINDS[number];

export const SCENE_SCALE_BASES = ['printed_dimensions', 'typical_sizes', 'assumed'] as const;
export type SceneScaleBasis = typeof SCENE_SCALE_BASES[number];

export interface ScenePoint { x: number; y: number }
export interface SceneReadRoom {
  name: string; room_type: string; outline: ScenePoint[]; floor_colour_hex: string; wall_colour_hex: string;
  level: number; outdoor_kind: OutdoorKind | ''; open_to_below: boolean;
}
export interface SceneReadWall { x1: number; y1: number; x2: number; y2: number; thickness_mm: number; level: number; wall_kind: WallKind; height_mm: number | null }
export interface SceneReadLevel { level_index: number; name: string; height_mm: number }
export interface SceneReadRoof { level: number; shape: RoofShape; pitch_deg: number }
export interface SceneReadOpening { wall: number; kind: SceneOpeningKind; offset_mm: number; width_mm: number; sill_mm: number; head_mm: number }
export interface SceneReadObject {
  label: string; kind: SceneObjectKind; room: number;
  x_mm: number; y_mm: number; rotation_deg: number;
  width_mm: number; depth_mm: number; height_mm: number; elevation_mm: number; colour_hex: string;
  units: Array<{ type: string; width_mm: number; printed: boolean }>;
  level: number; stair_shape: StairShape | ''; stair_to_level: number;
}
export interface SceneReadCamera { x_mm: number; y_mm: number; height_mm: number; look_x_mm: number; look_y_mm: number; fov_deg: number }

export interface SceneRead {
  read_ok: boolean;
  reason: string;
  scale_basis: SceneScaleBasis;
  wall_height_mm: number;
  assumptions: string[];
  rooms: SceneReadRoom[];
  walls: SceneReadWall[];
  openings: SceneReadOpening[];
  objects: SceneReadObject[];
  camera: SceneReadCamera;
  levels: SceneReadLevel[];
  roofs: SceneReadRoof[];
  site_outline: ScenePoint[];
}

const str = { type: 'string' } as const;
const num = { type: 'number' } as const;
const int = { type: 'integer' } as const;
const bool = { type: 'boolean' } as const;
const closed = <P extends Record<string, unknown>>(properties: P) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
}) as const;

export const SCENE_READ_SCHEMA = closed({
  read_ok: bool,
  reason: str,
  scale_basis: { type: 'string', enum: [...SCENE_SCALE_BASES] },
  wall_height_mm: int,
  assumptions: { type: 'array', items: str },
  rooms: {
    type: 'array',
    items: closed({
      name: str, room_type: str,
      outline: { type: 'array', items: closed({ x: num, y: num }) },
      floor_colour_hex: str, wall_colour_hex: str,
      level: int, outdoor_kind: str, open_to_below: bool, storey_height_mm: int, roof_shape: str, roof_pitch_deg: num,
    }),
  },
  walls: { type: 'array', items: closed({ x1: num, y1: num, x2: num, y2: num, thickness_mm: int, level: int, wall_kind: str }) },
  openings: {
    type: 'array',
    items: closed({
      wall: int, kind: { type: 'string', enum: [...SCENE_OPENING_KINDS] },
      offset_mm: num, width_mm: num, sill_mm: int, head_mm: int,
    }),
  },
  objects: {
    type: 'array',
    items: closed({
      label: str, kind: { type: 'string', enum: [...SCENE_OBJECT_KINDS] }, room: int,
      x_mm: num, y_mm: num, rotation_deg: num,
      width_mm: num, depth_mm: num, height_mm: num, elevation_mm: num, colour_hex: str,
      units: { type: 'array', items: closed({ type: str, width_mm: num, printed: { type: 'boolean' } }) },
      level: int, stair_shape: str, stair_to_level: int,
    }),
  },
  camera: closed({ x_mm: num, y_mm: num, height_mm: num, look_x_mm: num, look_y_mm: num, fov_deg: num }),
});

const MAX_ROOMS = 30;
const MAX_WALLS = 240;
const MAX_OPENINGS = 160;
const MAX_OBJECTS = 160;
const MAX_EXTENT_MM = 100_000;
const MAX_LEVEL = 5;
const level = (v: unknown, top: number) => Math.round(clamp(finite(v), -1, top));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const finite = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const mm = (v: unknown) => Math.round(clamp(finite(v), -MAX_EXTENT_MM, MAX_EXTENT_MM));
const size = (v: unknown, lo: number, hi: number, fallback: number) => Math.round(clamp(finite(v, fallback), lo, hi));
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  (list as readonly string[]).includes(v as string) ? (v as T) : fallback;
const hex = (v: unknown): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '');

export function wallsFromRooms(rooms: SceneReadRoom[]): SceneReadWall[] {
  const seen = new Set<string>();
  const out: SceneReadWall[] = [];
  for (const room of rooms.filter((r) => !r.outdoor_kind)) {
    const pts = room.outline;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a.x === b.x && a.y === b.y) continue;
      const key = [`${a.x},${a.y}`, `${b.x},${b.y}`].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, thickness_mm: 120, level: room.level, wall_kind: 'wall', height_mm: null });
    }
  }
  return out.slice(0, MAX_WALLS);
}

export function sanitizeSceneRead(raw: unknown): SceneRead {
  const o = isObj(raw) ? raw : {};
  const wallHeight = size(o.wall_height_mm, 2000, 6000, 2700);
  const rawRooms = (Array.isArray(o.rooms) ? o.rooms : []).map((r) => (isObj(r) ? r : {}));
  const isPlot = (r: Record<string, unknown>) => r.outdoor_kind === 'plot';
  const levelOf = (r: Record<string, unknown>) => Math.round(clamp(finite(r.level), -1, MAX_LEVEL));
  const indoor = rawRooms.filter((r) => !isPlot(r) && !(OUTDOOR_KINDS as readonly unknown[]).includes(r.outdoor_kind));
  const levels: SceneReadLevel[] = [...new Set(indoor.map(levelOf))].sort((a, b) => a - b).map((idx) => ({
    level_index: idx, name: '',
    height_mm: size(Math.max(0, ...indoor.filter((r) => levelOf(r) === idx).map((r) => finite(r.storey_height_mm))) || wallHeight, 2000, 6000, wallHeight),
  }));
  const top = levels.length ? levels[levels.length - 1].level_index : 0;
  const roofs: SceneReadRoof[] = levels.flatMap(({ level_index }) => {
    const roofed = indoor.filter((r) => levelOf(r) === level_index && (ROOF_SHAPES as readonly unknown[]).includes(r.roof_shape));
    if (!roofed.length) return [];
    const count = new Map<RoofShape, number>();
    for (const r of roofed) count.set(r.roof_shape as RoofShape, (count.get(r.roof_shape as RoofShape) ?? 0) + 1);
    const shape = [...count].sort((a, b) => b[1] - a[1])[0][0];
    const pitches = roofed.filter((r) => r.roof_shape === shape).map((r) => finite(r.roof_pitch_deg, shape === 'flat' ? 0 : 30));
    return [{ level: level_index, shape, pitch_deg: Math.round(clamp(pitches.reduce((a, b) => a + b, 0) / pitches.length, 0, 60)) }];
  });
  const plot = rawRooms.find(isPlot);
  const site = plot && Array.isArray(plot.outline) ? plot.outline.filter(isObj).map((p) => ({ x: mm(p.x), y: mm(p.y) })).slice(0, 64) : [];

  const rooms: SceneReadRoom[] = [];
  const roomIndex = new Map<number, number>();
  rawRooms.forEach((r, rawIndex) => {
    if (isPlot(r) || rooms.length >= MAX_ROOMS) return;
    const outline = (Array.isArray(r.outline) ? r.outline : []).filter(isObj).map((p) => ({ x: mm(p.x), y: mm(p.y) })).slice(0, 64);
    if (outline.length < 3) return;
    const outdoor = oneOf(r.outdoor_kind, ['', ...OUTDOOR_KINDS] as const, '');
    roomIndex.set(rawIndex, rooms.length);
    rooms.push({
      name: text(r.name, 80) || `Room ${rooms.length + 1}`,
      room_type: text(r.room_type, 40),
      outline,
      floor_colour_hex: hex(r.floor_colour_hex),
      wall_colour_hex: hex(r.wall_colour_hex),
      level: outdoor ? 0 : level(r.level, top),
      outdoor_kind: outdoor,
      open_to_below: r.open_to_below === true && !outdoor && level(r.level, top) > 0,
    });
  });

  let walls: SceneReadWall[] = [];
  for (const w of Array.isArray(o.walls) ? o.walls : []) {
    if (!isObj(w) || walls.length >= MAX_WALLS) continue;
    const kind = oneOf(w.wall_kind, WALL_KINDS, 'wall');
    const boundary = kind === 'wall' ? null : BOUNDARY_DEFAULTS[kind];
    const wall: SceneReadWall = {
      x1: mm(w.x1), y1: mm(w.y1), x2: mm(w.x2), y2: mm(w.y2), thickness_mm: size(w.thickness_mm, 40, 800, boundary?.thickness_mm ?? 120),
      level: boundary ? 0 : level(w.level, top), wall_kind: kind, height_mm: boundary?.height_mm ?? null,
    };
    if (Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) < 100) continue;
    walls.push(wall);
  }
  const wallsWereRead = walls.length > 0;
  if (!wallsWereRead) walls = wallsFromRooms(rooms);

  const openings: SceneReadOpening[] = [];
  if (wallsWereRead) {
    for (const p of Array.isArray(o.openings) ? o.openings : []) {
      if (!isObj(p) || openings.length >= MAX_OPENINGS) continue;
      const wall = Math.round(finite(p.wall, -1));
      if (wall < 0 || wall >= walls.length) continue;
      const w = walls[wall];
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      const width = clamp(finite(p.width_mm, 900), 300, len);
      const kind = oneOf(p.kind, SCENE_OPENING_KINDS, 'opening');
      const sill = kind === 'window' ? size(p.sill_mm, 0, wallHeight - 300, 900) : 0;
      const head = size(p.head_mm, sill + 300, wallHeight, kind === 'window' ? 2100 : 2100);
      openings.push({ wall, kind, offset_mm: Math.round(clamp(finite(p.offset_mm), 0, len - width)), width_mm: Math.round(width), sill_mm: sill, head_mm: head });
    }
  }

  const objects: SceneReadObject[] = [];
  for (const b of Array.isArray(o.objects) ? o.objects : []) {
    if (!isObj(b) || objects.length >= MAX_OBJECTS) continue;
    const room = roomIndex.get(Math.round(finite(b.room, -1))) ?? -1;
    const kind = oneOf(b.kind, SCENE_OBJECT_KINDS, 'other');
    const onLevel = level(b.level, top);
    const to = Math.round(finite(b.stair_to_level, -9));
    const climbs = kind === 'stairs' && to !== onLevel && to >= -1 && to <= top && levels.length > 1;
    objects.push({
      label: text(b.label, 120) || 'Object',
      kind,
      level: onLevel,
      stair_shape: climbs ? oneOf(b.stair_shape, STAIR_SHAPES, 'straight') : '',
      stair_to_level: climbs ? to : -9,
      room,
      x_mm: mm(b.x_mm), y_mm: mm(b.y_mm),
      rotation_deg: ((Math.round(finite(b.rotation_deg)) % 360) + 360) % 360,
      width_mm: size(b.width_mm, 50, 12000, 600),
      depth_mm: size(b.depth_mm, 20, 12000, 600),
      height_mm: size(b.height_mm, 5, 5000, 800),
      elevation_mm: size(b.elevation_mm, 0, 5000, 0),
      colour_hex: hex(b.colour_hex),
      units: (Array.isArray(b.units) ? b.units : []).filter(isObj).slice(0, 40)
        .map((u) => ({ type: text(u.type, 40), width_mm: Math.round(clamp(finite(u.width_mm), 0, 3000)), printed: u.printed === true }))
        .filter((u) => u.type && u.width_mm > 0),
    });
  }

  const c = isObj(o.camera) ? o.camera : {};
  return {
    read_ok: o.read_ok === true && rooms.length > 0,
    reason: text(o.reason, 400),
    scale_basis: oneOf(o.scale_basis, SCENE_SCALE_BASES, 'assumed'),
    wall_height_mm: wallHeight,
    assumptions: (Array.isArray(o.assumptions) ? o.assumptions : []).map((t) => text(t, 240)).filter(Boolean).slice(0, 12),
    rooms,
    walls,
    openings,
    objects,
    camera: {
      x_mm: mm(c.x_mm), y_mm: mm(c.y_mm), height_mm: size(c.height_mm, 300, 20000, 1500),
      look_x_mm: mm(c.look_x_mm), look_y_mm: mm(c.look_y_mm), fov_deg: size(c.fov_deg, 20, 110, 60),
    },
    levels: levels.length > 1 || (levels[0] && levels[0].level_index !== 0) ? levels : [],
    roofs,
    site_outline: site.length >= 3 ? site : [],
  };
}
