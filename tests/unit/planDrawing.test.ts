import { describe, expect, it } from 'vitest';

import { labelPoint, legendOf, levelPlan, niceScaleBar, polygonArea } from '@/lib/scene/planDrawing';

const room = (id: string, name: string, w: number, h: number, level = 0) => ({
  id, name, outline: [[0, 0], [w, 0], [w, h], [0, h]] as Array<[number, number]>, height_mm: null, level_index: level,
});
const wall = (id: string, x1: number, y1: number, x2: number, y2: number, level = 0, kind = 'wall') => ({
  id, x1_mm: x1, y1_mm: y1, x2_mm: x2, y2_mm: y2, thickness_mm: 200, height_mm: null, level_index: level, wall_kind: kind,
});

describe('levelPlan: one storey drawn as plain shapes', () => {
  const rooms = [room('r1', 'Kitchen', 4000, 3000), room('r2', 'Bedroom', 3000, 3000, 1)];
  const walls = [wall('w1', 0, 0, 4000, 0), wall('w2', 4000, 0, 4000, 3000), wall('w3', 0, 0, 3000, 0, 1), wall('f1', 0, 3000, 4000, 3000, 0, 'fence')];
  const openings = [
    { id: 'o1', wall_id: 'w1', kind: 'door' as const, offset_mm: 500, width_mm: 900, sill_mm: 0, head_mm: 2100 },
    { id: 'o2', wall_id: 'w2', kind: 'window' as const, offset_mm: 1000, width_mm: 1200, sill_mm: 900, head_mm: 2100 },
    { id: 'o3', wall_id: 'w3', kind: 'door' as const, offset_mm: 0, width_mm: 800, sill_mm: 0, head_mm: 2100 },
  ];
  const objects = [
    { id: 'a', label: 'Table', kind: 'table', x_mm: 1000, y_mm: 1000, rotation_deg: 0, width_mm: 1000, depth_mm: 500, level_index: 0 },
    { id: 'b', label: 'Bed', kind: 'bed', x_mm: 500, y_mm: 500, rotation_deg: 0, width_mm: 1000, depth_mm: 500, level_index: 1 },
    { id: 'c', label: 'Gone', kind: 'chair', x_mm: 0, y_mm: 0, rotation_deg: 0, width_mm: 400, depth_mm: 400, level_index: 0, removed_at: '2026-12-15' },
  ];
  const d = levelPlan({ rooms, walls, openings, objects, level: 0 });

  it('keeps only the chosen storey and drops removed objects', () => {
    expect(d.rooms.map((r) => r.name)).toEqual(['Kitchen']);
    expect(d.walls.map((w) => w.id).sort()).toEqual(['f1', 'w1', 'w2']);
    expect(d.openings.map((o) => o.id).sort()).toEqual(['o1', 'o2']);
    expect(d.objects.map((o) => o.id)).toEqual(['a']);
    expect(levelPlan({ rooms, walls, openings, objects, level: 1 }).openings.map((o) => o.id)).toEqual(['o3']);
  });

  it('measures rooms in square metres', () => {
    expect(d.rooms[0].area_m2).toBeCloseTo(12, 6);
    expect(d.total_area_m2).toBeCloseTo(12, 6);
    expect(polygonArea([[0, 0], [2000, 0], [2000, 2000], [0, 2000]])).toBe(4_000_000);
  });

  it('draws a wall as a rectangle as thick as the wall', () => {
    const w = d.walls.find((x) => x.id === 'w1')!;
    const ys = w.polygon.map((p) => p[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(200, 6);
    expect(w.length_mm).toBe(4000);
    expect(d.walls.find((x) => x.id === 'f1')!.style).toBe('fence');
  });

  it('places an opening along its wall and swings only doors', () => {
    const door = d.openings.find((o) => o.id === 'o1')!;
    expect(door.a).toEqual([500, 0]);
    expect(door.b).toEqual([1400, 0]);
    expect(door.swing?.radius_mm).toBe(900);
    expect(d.openings.find((o) => o.id === 'o2')!.swing).toBeNull();
  });

  it('clips an opening that runs past the end of its wall', () => {
    const long = levelPlan({ rooms, walls, openings: [{ id: 'x', wall_id: 'w1', kind: 'window', offset_mm: 3500, width_mm: 2000, sill_mm: 900, head_mm: 2100 }], objects: [], level: 0 });
    expect(long.openings[0].width_mm).toBe(500);
  });

  it('rotates furniture about its centre', () => {
    const turned = levelPlan({ rooms, walls, openings: [], objects: [{ ...objects[0], rotation_deg: 90 }], level: 0 });
    const xs = turned.objects[0].corners.map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(500, 6);
    expect(turned.objects[0].center).toEqual([1000, 1000]);
  });

  it('lists in the legend only what the storey draws', () => {
    expect(legendOf(d).map((l) => l.key)).toEqual(['wall:wall', 'wall:fence', 'door', 'window', 'object']);
    expect(legendOf(levelPlan({ rooms, walls: [], openings: [], objects: [], level: 0 }))).toEqual([]);
  });

  it('survives an empty storey and picks a round scale bar', () => {
    const none = levelPlan({ rooms: [], walls: [], openings: [], objects: [], level: 3 });
    expect(none.rooms).toEqual([]);
    expect(Number.isFinite(none.scale_bar_mm)).toBe(true);
    expect(niceScaleBar(10_000)).toBe(2000);
    expect(niceScaleBar(2_500)).toBe(500);
  });

  it('labels an L-shaped room inside itself', () => {
    const l: Array<[number, number]> = [[0, 0], [6000, 0], [6000, 1000], [1000, 1000], [1000, 6000], [0, 6000]];
    const [x, y] = labelPoint(l);
    expect(x >= 0 && x <= 6000 && y >= 0 && y <= 6000).toBe(true);
  });
});
