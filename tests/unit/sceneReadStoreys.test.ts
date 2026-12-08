import { describe, expect, it } from 'vitest';
import { SCENE_READ_SCHEMA, sanitizeSceneRead } from '@/lib/scene/sceneReadSchema';

const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

describe('reading a whole house from several sheets', () => {
  const read = sanitizeSceneRead({
    read_ok: true,
    rooms: [
      { name: 'Plot', outline: sq(-2000, -2000, 14000), level: 0, outdoor_kind: 'plot' },
      { name: 'Living', outline: sq(0, 0, 5000), level: 0, outdoor_kind: '', storey_height_mm: 2700, roof_shape: 'flat', roof_pitch_deg: 0 },
      { name: 'Void', outline: sq(0, 0, 2000), level: 1, outdoor_kind: '', open_to_below: true, storey_height_mm: 2600, roof_shape: 'hip', roof_pitch_deg: 80 },
      { name: 'Bed', outline: sq(2000, 0, 3000), level: 1, outdoor_kind: '', storey_height_mm: 2500, roof_shape: 'hip', roof_pitch_deg: 30 },
      { name: 'Lawn', outline: sq(0, 5000, 5000), level: 3, outdoor_kind: 'lawn', open_to_below: true },
      { name: 'Attic', outline: sq(0, 0, 3000), level: 9, outdoor_kind: '' },
    ],
    walls: [
      { x1: 0, y1: 0, x2: 5000, y2: 0, thickness_mm: 250, level: 1, wall_kind: 'wall' },
      { x1: 0, y1: 10000, x2: 5000, y2: 10000, thickness_mm: 60, level: 1, wall_kind: 'fence' },
    ],
    objects: [
      { label: 'Stair', kind: 'stairs', room: 1, level: 0, stair_shape: 'u_shape', stair_to_level: 1 },
      { label: 'Stair copy', kind: 'stairs', room: 3, level: 1, stair_shape: 'straight', stair_to_level: 1 },
      { label: 'Sofa', kind: 'sofa', room: 1, level: 0, stair_shape: 'spiral', stair_to_level: 1 },
      { label: 'Tree', kind: 'tree', room: 0, level: 0 },
    ],
  });

  it('derives storeys from the rooms, tallest room sets the height, a level past the cap is clamped', () => {
    expect(read.levels.map((l) => [l.level_index, l.height_mm])).toEqual([[0, 2700], [1, 2600], [5, 2700]]);
  });
  it('the plot becomes the site outline, not a room, and object rooms still point at the right room', () => {
    expect(read.site_outline).toHaveLength(4);
    expect(read.rooms.map((r) => r.name)).not.toContain('Plot');
    expect(read.objects[0].room).toBe(0);
    expect(read.rooms[read.objects[2].room].name).toBe('Living');
    expect(read.objects[3].room).toBe(-1);
  });
  it('puts outdoor zones and boundaries on the ground and never voids a zone', () => {
    const lawn = read.rooms.find((r) => r.name === 'Lawn')!;
    expect(lawn).toMatchObject({ level: 0, outdoor_kind: 'lawn', open_to_below: false });
    expect(read.rooms.find((r) => r.name === 'Void')!.open_to_below).toBe(true);
    expect(read.walls[1]).toMatchObject({ wall_kind: 'fence', level: 0, height_mm: 1500 });
    expect(read.walls[0]).toMatchObject({ wall_kind: 'wall', level: 1, height_mm: null });
  });
  it('a stair climbs only to another storey, and only stairs climb', () => {
    expect(read.objects[0]).toMatchObject({ stair_shape: 'u_shape', stair_to_level: 1 });
    expect(read.objects[1]).toMatchObject({ stair_shape: '', stair_to_level: -9 });
    expect(read.objects[2]).toMatchObject({ stair_shape: '', stair_to_level: -9 });
  });
  it('one roof per storey from its rooms, pitch averaged and capped', () => {
    expect(read.roofs).toEqual([{ level: 0, shape: 'flat', pitch_deg: 0 }, { level: 1, shape: 'hip', pitch_deg: 55 }]);
  });
  it('a single-storey read stores no storeys', () => {
    expect(sanitizeSceneRead({ read_ok: true, rooms: [{ outline: sq(0, 0, 3000), level: 0 }] }).levels).toEqual([]);
  });
  it('the schema carries the storey and site facts on the rooms, with no extra top-level lists', () => {
    const props = SCENE_READ_SCHEMA.properties;
    expect(Object.keys(props)).not.toEqual(expect.arrayContaining(['levels']));
    expect(props.rooms.items.required).toEqual(expect.arrayContaining(['level', 'outdoor_kind', 'open_to_below', 'storey_height_mm', 'roof_shape', 'roof_pitch_deg']));
    expect(props.objects.items.required).toEqual(expect.arrayContaining(['stair_shape', 'stair_to_level']));
  });
});
