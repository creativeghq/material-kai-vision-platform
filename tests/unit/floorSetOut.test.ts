import { describe, it, expect } from 'vitest';

import { floorSetOutGroups } from '@/lib/scene/floorSetOut';
import type { PlanRoom } from '@/lib/scene/sceneGeometry';
import type { SceneProduct, SceneSurface } from '@/services/sceneStudioService';

const tile = (id: string, w: number, l: number): SceneProduct => ({ id, name: `Tile ${id}`, imageUrl: null, attributes: { width_mm: w, length_mm: l }, metadata: null });
const floor = (room_id: string, product_id: string | null): SceneSurface => ({
  id: `s-${room_id}`, room_id, surface: 'floor', wall_id: null, band_from_mm: null, band_to_mm: null, product_id, colour_hex: null,
});
const rect = (id: string, name: string, w: number, d: number): PlanRoom => ({ id, name, outline: [[0, 0], [w, 0], [w, d], [0, d]], height_mm: null });

describe('setting out a tiled floor from Scene Studio', () => {
  it('groups tiled floors by product with each room set out from its own outline', () => {
    const rooms = [rect('k', 'Kitchen', 3100, 2400), rect('b', 'Bath', 1800, 2000), { id: 'l', name: 'Hall', outline: [[0, 0], [3000, 0], [3000, 1000], [1000, 1000], [1000, 3000], [0, 3000]] as Array<[number, number]>, height_mm: null }];
    const products = { a: tile('a', 600, 600), b: tile('b', 300, 600) };
    const groups = floorSetOutGroups(rooms, [floor('k', 'a'), floor('l', 'a'), floor('b', 'b')], products);
    expect(groups).toHaveLength(2);
    const a = groups.find((g) => g.product_id === 'a')!;
    expect([a.tileLengthMm, a.tileWidthMm]).toEqual([600, 600]);
    expect(a.rooms[0]).toEqual({ label: 'Kitchen', width_m: 3.1, depth_m: 2.4, stated: true });
    expect(a.rooms[1]).toMatchObject({ width_m: 3, depth_m: 3, stated: false });
    expect(a.rooms[1].label).toMatch(/not a rectangle/);
    expect(groups.find((g) => g.product_id === 'b')).toMatchObject({ tileLengthMm: 600, tileWidthMm: 300 });
  });

  it('offers nothing for a painted floor, a colour, or a product with no recorded format', () => {
    const rooms = [rect('k', 'Kitchen', 3100, 2400)];
    const bare: SceneProduct = { id: 'x', name: 'Paint', imageUrl: null, attributes: null, metadata: null };
    expect(floorSetOutGroups(rooms, [floor('k', 'x')], { x: bare })).toEqual([]);
    expect(floorSetOutGroups(rooms, [{ ...floor('k', null), colour_hex: '#ffffff' }], {})).toEqual([]);
  });
});
