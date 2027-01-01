import { useState } from 'react';

import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import { isBuildingWall } from '@/lib/scene/envelope';
import { nextLevelAbove } from '@/lib/scene/levels';
import { freeSpot } from '@/lib/scene/placeSnap';
import { effectiveSize, planBounds, polygonCentroid } from '@/lib/scene/sceneGeometry';
import { GARDEN_OBJECT_SIZES, type GARDEN_OBJECT_KINDS } from '@/lib/scene/sceneReadSchema';
import { STAIR_DEFAULT_GOING_MM, STAIR_DEFAULT_WIDTH_MM, stairLayout, stairRise } from '@/lib/scene/stairs';
import { sceneModels } from '@/services/sceneMaterialsService';
import { sceneStudioService, type SceneObject, type SceneProduct } from '@/services/sceneStudioService';

export function useSceneAdding(
  sceneId: string,
  { data, objects, setObjects, setSelectedId, remember, forget, fail, toast, keepProduct, load }: SceneDocument,
  { focusRoomId, levelView, setLevelView, setTool, setExterior }: Stage,
) {
  const [adding, setAdding] = useState<null | 'form' | 'product'>(null);
  const [newObj, setNewObj] = useState({ label: '', kind: 'other' });
  const [storeysOpen, setStoreysOpen] = useState(false);
  const [outsideOpen, setOutsideOpen] = useState(false);
  const place = (created: SceneObject) => {
    setObjects((list) => [...list, created]);
    setSelectedId(created.id);
    setTool('move');
  };

  const activeLevel = levelView === 'all' ? Math.min(...(data?.levels ?? [{ level_index: 0 }]).map((l) => l.level_index)) : levelView;
  const roomsOnActive = (data?.rooms ?? []).filter((r) => (r.level_index ?? 0) === activeLevel);
  const addObject = async (input: { label: string; kind: string; product?: SceneProduct; roomId?: string; size?: { width_mm: number; depth_mm: number; height_mm: number } }): Promise<SceneObject | undefined> => {
    if (!data) return;
    const room = data.rooms.find((r) => r.id === input.roomId) ?? (focusRoomId ? roomsOnActive.find((r) => r.id === focusRoomId) : null) ?? roomsOnActive.find((r) => !r.floor_void && !r.outdoor_kind) ?? roomsOnActive[0];
    const [cx, cy] = room ? polygonCentroid(room.outline) : [2000, 2000];
    const size = input.product ? effectiveSize({ width_mm: 800, depth_mm: 600, height_mm: 800, size_source: 'estimated' }, input.product) : input.size ?? null;
    const box = { width_mm: size?.width_mm ?? 800, depth_mm: size?.depth_mm ?? 600, height_mm: size?.height_mm ?? 800 };
    const at = room ? freeSpot({ id: '', kind: input.kind, label: input.label, x_mm: cx, y_mm: cy, rotation_deg: 0, elevation_mm: 0, ...box }, room.outline, objects.filter((o) => !o.removed_at && o.room_id === room.id)) : { x_mm: cx, y_mm: cy };
    try {
      remember();
      const created = await sceneStudioService.addObject(sceneId, {
        room_id: room?.id ?? null, kind: input.kind, label: input.label, product_id: input.product?.id ?? null,
        ...at, rotation_deg: 0, ...box,
        elevation_mm: 0, size_source: input.size ? 'manual' : 'estimated', colour_hex: null, source: 'placed', level_index: room?.level_index ?? activeLevel,
      });
      if (input.product) keepProduct(input.product);
      place(created);
      setAdding(null);
      setNewObj({ label: '', kind: 'other' });
      return created;
    } catch (e) { forget(); fail('The object could not be added', e); }
  };

  const addStairs = async () => {
    if (!data || data.levels.length < 2) return;
    const above = data.levels.find((l) => l.level_index > activeLevel);
    const below = [...data.levels].reverse().find((l) => l.level_index < activeLevel);
    const to = (above ?? below)!.level_index;
    const from = Math.min(activeLevel, to);
    const host = data.rooms.filter((r) => (r.level_index ?? 0) === from && !r.floor_void && !r.outdoor_kind)[0];
    const [cx, cy] = host ? polygonCentroid(host.outline) : [2000, 2000];
    const draft = { kind: 'stairs', level_index: from, stair_shape: 'straight' as const, stair_to_level: Math.max(activeLevel, to), stair_going_mm: STAIR_DEFAULT_GOING_MM, width_mm: STAIR_DEFAULT_WIDTH_MM, height_mm: 0 };
    const layout = stairLayout('straight', STAIR_DEFAULT_WIDTH_MM, STAIR_DEFAULT_GOING_MM, stairRise(draft, data.levels));
    try {
      remember();
      const created = await sceneStudioService.addObject(sceneId, {
        room_id: host?.id ?? null, kind: 'stairs', label: 'Stairs', product_id: null,
        x_mm: cx, y_mm: cy, rotation_deg: 0,
        width_mm: STAIR_DEFAULT_WIDTH_MM, depth_mm: layout.footprint.d, height_mm: layout.riseMm,
        elevation_mm: 0, size_source: 'manual', colour_hex: null, source: 'placed',
        level_index: from, stair_shape: 'straight', stair_to_level: draft.stair_to_level, stair_going_mm: STAIR_DEFAULT_GOING_MM,
      });
      place(created);
      setLevelView(draft.stair_to_level);
    } catch (e) { forget(); fail('The stairs could not be added', e); }
  };

  const addStorey = async () => {
    if (!data) return;
    const next = nextLevelAbove(data.levels, data.scene.default_wall_height_mm);
    const indoor = data.rooms.filter((r) => !r.outdoor_kind);
    const built = data.walls.filter(isBuildingWall);
    const top = indoor.filter((r) => (r.level_index ?? 0) === next.level_index - 1);
    const b = planBounds(top.length ? top : indoor, top.length ? built.filter((w) => (w.level_index ?? 0) === next.level_index - 1) : built);
    const outline: Array<[number, number]> = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
    try {
      await sceneStudioService.addLevel(sceneId, data.levels, next, outline);
      setLevelView(next.level_index);
      await load();
      toast({ title: `${next.name} added`, description: 'One open space over the storey below. Add stairs to reach it.' });
    } catch (e) { fail('The storey could not be added', e); }
  };

  const storeyChange = async (fn: () => Promise<void>) => {
    try { await fn(); await load(); } catch (e) { fail('The storey could not be changed', e); }
  };

  const outsideChange = async (fn: () => Promise<void>, product?: SceneProduct) => {
    try {
      await fn();
      if (product) keepProduct(product);
      await load();
      setExterior(true);
    } catch (e) { fail('The outside could not be changed', e); }
  };

  const addGarden = async (kind: string, label: string) => {
    if (!data) return;
    const zones = data.rooms.filter((r) => r.outdoor_kind && (r.level_index ?? 0) === 0);
    const zone = zones.find((z) => z.outdoor_kind === 'lawn' || z.outdoor_kind === 'planting') ?? zones[0];
    const house = planBounds(data.rooms.filter((r) => !r.outdoor_kind), data.walls.filter(isBuildingWall));
    const model = (await sceneModels().catch(() => [])).find((m) => m.kind === kind && m.label === label);
    const size = model?.size ? { width_mm: model.size.w, depth_mm: model.size.d, height_mm: model.size.h }
      : GARDEN_OBJECT_SIZES[kind as typeof GARDEN_OBJECT_KINDS[number]] ?? { width_mm: 1000, depth_mm: 1000, height_mm: 1000 };
    const placed = objects.filter((o) => !o.removed_at && o.level_index === 0 && GARDEN_OBJECT_SIZES[o.kind as typeof GARDEN_OBJECT_KINDS[number]]).length;
    const [cx, cy] = zone ? polygonCentroid(zone.outline) : [house.minX + ((placed * 1800) % Math.max(1, house.maxX - house.minX)), house.maxY + 1500 + size.depth_mm / 2];
    try {
      remember();
      const created = await sceneStudioService.addObject(sceneId, {
        room_id: zone?.id ?? null, kind, label, product_id: null,
        x_mm: Math.round(cx + (zone ? ((placed % 3) - 1) * 900 : 0)), y_mm: Math.round(cy), rotation_deg: 0,
        ...size, elevation_mm: 0, size_source: 'estimated', colour_hex: null, source: 'placed', level_index: 0,
      });
      place(created);
      setOutsideOpen(false);
      setExterior(true);
    } catch (e) { forget(); fail('The plant could not be added', e); }
  };

  return { adding, setAdding, newObj, setNewObj, storeysOpen, setStoreysOpen, outsideOpen, setOutsideOpen, addObject, addStairs, addStorey, storeyChange, outsideChange, addGarden };
}

export type SceneAdding = ReturnType<typeof useSceneAdding>;
