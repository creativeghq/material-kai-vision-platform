import { describe, expect, it } from 'vitest';
import { checkLayout, layoutProblems, type FurnishItem, type FurnishOpening, type FurnishRoom } from '@/lib/scene/furnishCheck';

const room: FurnishRoom = { id: 'R', name: 'Living Room', outline: [[0, 0], [4000, 0], [4000, 5000], [0, 5000]] };
const door: FurnishOpening = { kind: 'door', x1: 0, y1: 3800, x2: 0, y2: 4700, sill_mm: 0 };
const piece = (p: Partial<FurnishItem> & Pick<FurnishItem, 'kind' | 'label' | 'x_mm' | 'y_mm'>): FurnishItem => ({
  room_id: 'R', rotation_deg: 0, width_mm: 1000, depth_mm: 600, height_mm: 800, elevation_mm: 0, ...p,
});

describe('furnish layout checker', () => {
  it('backs a wardrobe left mid-room onto the nearest wall, facing in', () => {
    const r = checkLayout([room], [], [piece({ kind: 'wardrobe', label: 'Wardrobe', x_mm: 2000, y_mm: 700, rotation_deg: 180, width_mm: 2000 })]);
    const w = r.items[0];
    expect(w.y_mm).toBe(310);
    expect(w.rotation_deg).toBe(0);
    expect(layoutProblems([room], [], r.items)).toMatchObject({ off_wall: 0, facing_wall: 0 });
  });

  it('corrects swapped width and depth on a long piece', () => {
    const r = checkLayout([room], [], [piece({ kind: 'kitchen_base', label: 'Run', x_mm: 2000, y_mm: 1000, width_mm: 600, depth_mm: 2400 })]);
    expect(r.items[0]).toMatchObject({ width_mm: 2400, depth_mm: 600 });
  });

  it('moves a piece out of a door swing and never moves a fixed one', () => {
    const r = checkLayout([room], [door], [
      piece({ kind: 'armchair', label: 'Armchair', x_mm: 500, y_mm: 4200, width_mm: 800, depth_mm: 800 }),
      piece({ kind: 'cabinet', label: 'Old Cabinet', x_mm: 2000, y_mm: 4690, rotation_deg: 180, fixed: true }),
    ]);
    expect(layoutProblems([room], [door], r.items)).toMatchObject({ door_blocked: 0 });
    expect(r.items[1]).toMatchObject({ x_mm: 2000, y_mm: 4690 });
  });

  it('separates two overlapping pieces', () => {
    const r = checkLayout([room], [], [
      piece({ kind: 'dining_table', label: 'Table', x_mm: 2000, y_mm: 2500, width_mm: 1600, depth_mm: 900 }),
      piece({ kind: 'armchair', label: 'Armchair', x_mm: 2100, y_mm: 2600, width_mm: 800, depth_mm: 800 }),
    ]);
    expect(layoutProblems([room], [], r.items)).toMatchObject({ overlaps: 0 });
  });

  it('leaves a sound layout alone, with nightstands riding with their bed', () => {
    const items = [
      piece({ kind: 'bed', label: 'Bed', x_mm: 2000, y_mm: 1010, width_mm: 1600, depth_mm: 2000 }),
      piece({ kind: 'nightstand', label: 'Left', x_mm: 925, y_mm: 210, width_mm: 450, depth_mm: 400 }),
      piece({ kind: 'nightstand', label: 'Right', x_mm: 3075, y_mm: 210, width_mm: 450, depth_mm: 400 }),
    ];
    const r = checkLayout([room], [], items);
    expect(r.fixes).toEqual([]);
    expect(r.problems).toEqual([]);
  });
});
