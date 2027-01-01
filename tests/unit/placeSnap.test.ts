import { describe, expect, it } from 'vitest';
import { BoxGeometry, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three';
import { freeSpot, gapsAround, overlapping, snapPlace, straighten, type Placed } from '@/lib/scene/placeSnap';
import { shadowSignature } from '@/components/features/scenestudio/shadowsOnChange';

const room = [[0, 0], [5000, 0], [5000, 4000], [0, 4000]];
const thing = (p: Partial<Placed>): Placed => ({ id: 'a', kind: 'sofa', label: 'Sofa', x_mm: 2500, y_mm: 2000, rotation_deg: 0, width_mm: 2000, depth_mm: 900, height_mm: 800, elevation_mm: 0, ...p });

describe('moving an object', () => {
  it('lines up with a wall it comes near, in a corner with both, and is left alone in the open', () => {
    expect(snapPlace(thing({ y_mm: 540 }), room, [])).toEqual({ x_mm: 2500, y_mm: 460 });
    expect(snapPlace(thing({ x_mm: 1090, y_mm: 540 }), room, [])).toEqual({ x_mm: 1010, y_mm: 460 });
    expect(snapPlace(thing({}), room, [])).toEqual({ x_mm: 2500, y_mm: 2000 });
  });

  it('comes back out of a wall it was pushed into, turned or not', () => {
    expect(snapPlace(thing({ y_mm: 100 }), room, [])).toEqual({ x_mm: 2500, y_mm: 460 });
    expect(snapPlace(thing({ x_mm: 4900, rotation_deg: 90 }), room, [])).toEqual({ x_mm: 4540, y_mm: 2000 });
  });

  it('lines up with a neighbour, but not with what hangs above it', () => {
    const cabinet = thing({ id: 'b', kind: 'cabinet', label: 'Cabinet', x_mm: 4200, width_mm: 1000 });
    expect(snapPlace(thing({ x_mm: 2650 }), room, [cabinet]).x_mm).toBe(2700);
    expect(snapPlace(thing({ x_mm: 2650 }), room, [{ ...cabinet, elevation_mm: 1500 }]).x_mm).toBe(2650);
  });

  it('names what it runs into, and lets a chair under its table', () => {
    const table = thing({ id: 'b', kind: 'dining_table', label: 'Table', x_mm: 3200 });
    expect(overlapping(thing({}), [table]).map((o) => o.label)).toEqual(['Table']);
    expect(overlapping(thing({ kind: 'chair' }), [table])).toEqual([]);
    expect(overlapping(thing({ x_mm: 1190 }), [table])).toEqual([]);
  });

  it('gives the free space on each side, to the nearest thing', () => {
    expect(gapsAround(thing({}), room, []).map((g) => g.mm)).toEqual([1500, 1500, 1550, 1550]);
    const lamp = thing({ id: 'b', kind: 'lamp', x_mm: 4000, width_mm: 400, depth_mm: 400 });
    expect(gapsAround(thing({}), room, [lamp])[0].mm).toBe(300);
  });

  it('straightens an almost level measurement and leaves a diagonal', () => {
    expect(straighten([0, 1, 0], [3, 1.02, 0])).toEqual([3, 1, 0]);
    expect(straighten([0, 0, 0], [3, 2, 0])).toEqual([3, 2, 0]);
  });
});

describe('when shadows are redrawn', () => {
  it('is on a move, a hidden wall, a new shape or a moved sun, and never on the camera', () => {
    const scene = new Scene(); const sun = new DirectionalLight(); const camera = new PerspectiveCamera();
    const box = new Mesh(new BoxGeometry(), new MeshStandardMaterial()); box.castShadow = true;
    scene.add(sun, box);
    const now = () => { scene.updateMatrixWorld(true); camera.updateMatrixWorld(true); return shadowSignature([sun], scene, camera); };
    let was = now();
    camera.position.set(3, 4, 5);
    expect(now()).toBe(was);
    for (const change of [() => { box.position.x = 0.001; }, () => { box.visible = false; }, () => { box.visible = true; box.geometry = new BoxGeometry(2); }, () => { sun.position.x = 2; }]) {
      change();
      expect(now()).not.toBe(was);
      was = now();
    }
  });
});

it('a new piece lands on free floor, not under the table in the middle', () => {
  const room: Array<[number, number]> = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
  const at = (id: string, x_mm: number, y_mm: number, width_mm: number, depth_mm: number) => ({ id, label: id, kind: 'planter', x_mm, y_mm, rotation_deg: 0, width_mm, depth_mm, height_mm: 500, elevation_mm: 0 });
  const table = { ...at('table', 2000, 1500, 1200, 700), kind: 'coffee_table' };
  const piece = at('new', 2000, 1500, 400, 400);
  const spot = freeSpot(piece, room, [table]);
  expect(overlapping({ ...piece, ...spot }, [table])).toEqual([]);
  expect(spot.x_mm).toBeGreaterThanOrEqual(200);
  expect(spot.y_mm).toBeLessThanOrEqual(2800);
  expect(freeSpot(piece, room, [])).toEqual({ x_mm: 2000, y_mm: 1500 });
  expect(freeSpot(piece, room, [{ ...table, width_mm: 4000, depth_mm: 3000 }])).toEqual({ x_mm: 2000, y_mm: 1500 });
});
