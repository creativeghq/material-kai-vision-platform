/** Kitchen objects drawn from their boards (#604): one merged geometry per board slot per run, UVs in metres so a decor lays at its real size. */
import { createContext } from 'react';
import { BoxGeometry, Euler, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fitRadius, roundedBoxGeometry } from '@/lib/scene/partGeometry';
import { DEFAULT_CONSTRUCTION, generateCabinet, type BoardSlot, type CabinetConstruction, type Fitting, type Vec3 } from '@/lib/scene/cabinetPanels';
import { kitchenPieces, type KitchenLayout } from '@/lib/scene/kitchenComposition';
import { nounOfFront, type FrontMove } from '@/components/features/scenestudio/MovingFront';

export interface CabinetView {
  /** 0 closed … 1 open. */
  open: number;
  hardware: string;
  construction?: Partial<CabinetConstruction>;
}

export const CabinetViewContext = createContext<CabinetView>({ open: 0, hardware: 'bar_handles' });

/** The worktop thickness the scene's kitchen objects are read with; the worktop itself is drawn by objectParts. */
export const SCENE_WORKTOP_MM = 40;

export type FittingGroup = 'metal' | 'hardware' | 'gola' | 'appliance';

export interface BoardMeshes {
  slots: Array<{ slot: BoardSlot; geometry: BufferGeometry }>;
  fittings: Array<{ group: FittingGroup; geometry: BufferGeometry }>;
}

export interface KitchenGeometry extends BoardMeshes {
  /** Every door, drawer and flap, drawn closed, with how it opens. */
  fronts: Array<BoardMeshes & { move: FrontMove }>;
  /** Where each module stands along the run, metres. */
  spots: Array<{ type: string; x: number; w: number }>;
  openings: Array<{ type: string; pos: Vec3; size: Vec3 }>;
  dispose(): void;
}

const FITTING_GROUP: Record<Fitting['kind'], FittingGroup> = { handle: 'metal', knob: 'metal', hinge: 'hardware', runner: 'hardware', gola: 'gola', appliance: 'appliance' };

/** Board edges are eased like a real edge-banded panel; boards thinner than this stay square. */
const BOARD_EDGE_M = 0.0015;
const ROUNDED_FROM_M = 0.008;

/** A box whose UVs run in metres along each face, placed by centre and Euler rotation (mm in, metres out). */
function placedBox(size: Vec3, pos: Vec3, rot: Vec3 | undefined, offset: Vec3): BufferGeometry {
  const [sx, sy, sz] = size.map((v) => v / 1000);
  const r = Math.min(sx, sy, sz) >= ROUNDED_FROM_M ? fitRadius([sx, sy, sz], BOARD_EDGE_M) : 0;
  const g = r > 0 ? roundedBoxGeometry([sx, sy, sz], r, 1) : new BoxGeometry(sx, sy, sz);
  const uv = g.getAttribute('uv');
  const perFace = uv.count / 6;
  const faceDims: Array<[number, number]> = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
  for (let i = 0; i < uv.count; i++) {
    const [du, dv] = faceDims[Math.floor(i / perFace)];
    uv.setXY(i, uv.getX(i) * du, uv.getY(i) * dv);
  }
  const q = new Quaternion().setFromEuler(new Euler(rot?.[0] ?? 0, rot?.[1] ?? 0, 0, 'YXZ'));
  const p = new Vector3((pos[0] + offset[0]) / 1000, (pos[1] + offset[1]) / 1000, (pos[2] + offset[2]) / 1000);
  g.applyMatrix4(new Matrix4().compose(p, q, new Vector3(1, 1, 1)));
  return g;
}

class Bins {
  slots = new Map<BoardSlot, BufferGeometry[]>();
  groups = new Map<FittingGroup, BufferGeometry[]>();
  add<K>(map: Map<K, BufferGeometry[]>, key: K, g: BufferGeometry) { map.set(key, [...(map.get(key) ?? []), g]); }
  merged(): BoardMeshes {
    const merge = (parts: BufferGeometry[]) => {
      const out = mergeGeometries(parts, false);
      for (const part of parts) part.dispose();
      return out;
    };
    return {
      slots: Array.from(this.slots, ([slot, parts]) => ({ slot, geometry: merge(parts) })),
      fittings: Array.from(this.groups, ([group, parts]) => ({ group, geometry: merge(parts) })),
    };
  }
}

const disposeMeshes = (m: BoardMeshes) => {
  for (const s of m.slots) s.geometry.dispose();
  for (const f of m.fittings) f.geometry.dispose();
};

/** Every cabinet one kitchen object stands for, in object space: x centred, y up from its base, front at +d/2. Fronts come back closed; the caller opens them. */
export function buildKitchenGeometry(kind: string, w: number, d: number, h: number, view: Omit<CabinetView, 'open'>, layout?: KitchenLayout | null): KitchenGeometry | null {
  const c = { ...DEFAULT_CONSTRUCTION, ...(view.construction ?? {}) };
  const pieces = kitchenPieces(
    { kind, width_mm: w * 1000, depth_mm: d * 1000, height_mm: h * 1000, kitchen_layout: layout },
    { plinth_mm: c.plinth_mm, front_mm: c.front_mm, worktop_mm: SCENE_WORKTOP_MM },
  );
  if (!pieces.length) return null;
  const fixed = new Bins();
  const fronts: Array<{ bins: Bins; move: FrontMove }> = [];
  const openings: KitchenGeometry['openings'] = [];
  const m = (v: Vec3, offset: Vec3) => v.map((x, i) => (x + offset[i]) / 1000) as [number, number, number];
  for (const piece of pieces) {
    const cab = generateCabinet({
      zone: piece.zone, type: piece.type, width_mm: piece.width_mm, height_mm: piece.height_mm, depth_mm: piece.depth_mm,
      construction: c, open: 0, hardware: view.hardware, drawers: piece.drawers,
    });
    if (!cab) continue;
    const offset: Vec3 = [piece.x_mm, 0, -d * 500];
    const first = fronts.length;
    for (const mo of cab.motions) {
      const pin = m([mo.centre[0], mo.centre[1], mo.centre[2] + mo.size[2] / 2 + 30], offset);
      fronts.push({ bins: new Bins(), move: { kind: mo.kind, pivot: m(mo.pivot, offset), axis: mo.axis, angle: mo.angle, travel: mo.travel / 1000, pin, noun: nounOfFront(mo.role) } });
    }
    const binOf = (front: number | undefined) => (front == null ? fixed : fronts[first + front]?.bins ?? fixed);
    for (const p of cab.panels) {
      const bins = binOf(p.front);
      bins.add(bins.slots, p.slot, placedBox(p.size, p.pos, p.rot, offset));
    }
    for (const f of cab.fittings) {
      const bins = binOf(f.front);
      bins.add(bins.groups, FITTING_GROUP[f.kind], placedBox(f.size, f.pos, f.rot, offset));
      if (f.kind === 'appliance') openings.push({ type: piece.type, pos: m(f.pos, offset), size: f.size.map((v) => v / 1000) as Vec3 });
    }
  }
  const body = fixed.merged();
  const moving = fronts.map((f) => ({ ...f.bins.merged(), move: f.move }));
  return {
    ...body,
    fronts: moving,
    spots: pieces.map((p) => ({ type: p.type, x: p.x_mm / 1000, w: p.width_mm / 1000 })),
    openings,
    dispose() {
      disposeMeshes(body);
      moving.forEach(disposeMeshes);
    },
  };
}
