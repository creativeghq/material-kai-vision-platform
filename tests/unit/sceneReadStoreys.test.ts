import { describe, expect, it } from 'vitest';
import { SCENE_READ_SCHEMA, sanitizeSceneRead } from '@/lib/scene/sceneReadSchema';

const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

describe('reading a whole house from several sheets', () => {
  const read = sanitizeSceneRead({
    read_ok: true,
    levels: [{ level_index: 1, name: 'First', height_mm: 2600 }, { level_index: 0, name: '', height_mm: 2700 }, { level_index: 9, name: 'Bogus', height_mm: 2700 }],
    rooms: [
      { name: 'Living', outline: sq(0, 0, 5000), level: 0, outdoor_kind: '' },
      { name: 'Void', outline: sq(0, 0, 2000), level: 1, outdoor_kind: '', open_to_below: true },
      { name: 'Lawn', outline: sq(0, 5000, 5000), level: 3, outdoor_kind: 'lawn', open_to_below: true },
    ],
    walls: [
      { x1: 0, y1: 0, x2: 5000, y2: 0, thickness_mm: 250, level: 1, wall_kind: 'wall' },
      { x1: 0, y1: 10000, x2: 5000, y2: 10000, thickness_mm: 60, level: 1, wall_kind: 'fence' },
    ],
    objects: [
      { label: 'Stair', kind: 'stairs', level: 0, stair_shape: 'u_shape', stair_to_level: 1 },
      { label: 'Stair copy', kind: 'stairs', level: 1, stair_shape: 'straight', stair_to_level: 1 },
      { label: 'Sofa', kind: 'sofa', level: 0, stair_shape: 'spiral', stair_to_level: 1 },
    ],
    roofs: [{ level: 1, shape: 'hip', pitch_deg: 80 }, { level: 1, shape: 'flat', pitch_deg: 0 }],
    site_outline: sq(-2000, -2000, 14000),
  });

  it('keeps storeys in order and clamps one past the cap', () => {
    expect(read.levels.map((l) => l.level_index)).toEqual([0, 1, 5]);
  });
  it('puts outdoor zones and boundaries on the ground and never voids a zone', () => {
    expect(read.rooms[2]).toMatchObject({ level: 0, outdoor_kind: 'lawn', open_to_below: false });
    expect(read.rooms[1].open_to_below).toBe(true);
    expect(read.walls[1]).toMatchObject({ wall_kind: 'fence', level: 0, height_mm: 1500 });
    expect(read.walls[0]).toMatchObject({ wall_kind: 'wall', level: 1, height_mm: null });
  });
  it('a stair climbs only to another storey, and only stairs climb', () => {
    expect(read.objects[0]).toMatchObject({ stair_shape: 'u_shape', stair_to_level: 1 });
    expect(read.objects[1]).toMatchObject({ stair_shape: '', stair_to_level: -9 });
    expect(read.objects[2]).toMatchObject({ stair_shape: '', stair_to_level: -9 });
  });
  it('one roof per storey, pitch capped; the plot is kept', () => {
    expect(read.roofs).toEqual([{ level: 1, shape: 'hip', pitch_deg: 60 }]);
    expect(read.site_outline).toHaveLength(4);
  });
  it('a single-storey read stores no storeys', () => {
    expect(sanitizeSceneRead({ read_ok: true, levels: [{ level_index: 0, name: '', height_mm: 2700 }], rooms: [{ outline: sq(0, 0, 3000) }] }).levels).toEqual([]);
  });
  it('the schema asks for every storey and site field', () => {
    const props = SCENE_READ_SCHEMA.properties;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(['levels', 'roofs', 'site_outline']));
    expect(props.rooms.items.required).toEqual(expect.arrayContaining(['level', 'outdoor_kind', 'open_to_below']));
    expect(props.objects.items.required).toEqual(expect.arrayContaining(['stair_shape', 'stair_to_level']));
  });
});
