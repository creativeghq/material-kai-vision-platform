import React, { useEffect, useMemo } from 'react';
import { BackSide, BufferGeometry, DoubleSide, Float32BufferAttribute, Matrix4, Object3D, Path, Shape, type InstancedMesh } from 'three';
import { FinishMaterial } from '@/components/features/scenestudio/sceneDetail';
import { toScene, wallPieces, type PlanFrame, type PlanOpening, type PlanWall } from '@/lib/scene/sceneGeometry';
import type { RoofPlan } from '@/lib/scene/envelope';
import type { Finish } from '@/lib/scene/sceneSurfaces';

type V3 = [number, number, number];
const ROOF_DEPTH_MM = 160;
type Pt = [number, number];

function faceGeometry(points: V3[], uvs: Pt[]): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    for (const k of [0, i, i + 1]) { pos.push(...points[k]); uv.push(...uvs[k]); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

interface Face { points: V3[]; uvs: Pt[]; w: number; h: number; role: 'surface:roof' | 'surface:facade' }

export function roofFaces(plan: RoofPlan, frame: PlanFrame): Face[] {
  const { rect, axis } = plan;
  const tan = Math.tan((plan.pitchDeg * Math.PI) / 180);
  const along = axis === 'x' ? [rect.x0, rect.x1] : [rect.y0, rect.y1];
  const across = axis === 'x' ? [rect.y0, rect.y1] : [rect.x0, rect.x1];
  const toV3 = (u: number, v: number, yMm: number): V3 => {
    const [x, z] = axis === 'x' ? toScene(u, v, frame) : toScene(v, u, frame);
    return [x, yMm / 1000, z];
  };
  const spanMm = across[1] - across[0];
  const lenMm = along[1] - along[0];
  const o = plan.overhangMm;
  const eave = plan.baseMm + ROOF_DEPTH_MM - o * tan;
  const mid = (across[0] + across[1]) / 2;
  const slope = (run: number) => Math.hypot(run, run * tan) / 1000;
  const faces: Face[] = [];
  const quad = (pts: V3[], w: number, h: number, role: Face['role'] = 'surface:roof') => faces.push({ points: pts, uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], w, h, role });
  const tri = (pts: V3[], uvs: Pt[], w: number, h: number, role: Face['role']) => faces.push({ points: pts, uvs, w, h, role });
  if (plan.shape === 'shed') {
    const top = eave + spanMm * tan;
    quad([toV3(along[0], across[0], eave), toV3(along[1], across[0], eave), toV3(along[1], across[1], top), toV3(along[0], across[1], top)], lenMm / 1000, slope(spanMm));
    const a0 = along[0] + o; const a1 = along[1] - o; const c0 = across[0] + o; const c1 = across[1] - o;
    const hi = plan.baseMm + ROOF_DEPTH_MM + (c1 - c0) * tan;
    for (const a of [a0, a1]) tri([toV3(a, c0, plan.baseMm), toV3(a, c1, plan.baseMm), toV3(a, c1, hi)], [[0, 0], [1, 0], [1, 1]], (c1 - c0) / 1000, (hi - plan.baseMm) / 1000, 'surface:facade');
    quad([toV3(a0, c1, plan.baseMm), toV3(a1, c1, plan.baseMm), toV3(a1, c1, hi), toV3(a0, c1, hi)], (a1 - a0) / 1000, (hi - plan.baseMm) / 1000, 'surface:facade');
    return faces;
  }
  const ridgeY = eave + (spanMm / 2) * tan;
  if (plan.shape === 'gable') {
    for (const side of [across[0], across[1]]) {
      quad([toV3(along[0], side, eave), toV3(along[1], side, eave), toV3(along[1], mid, ridgeY), toV3(along[0], mid, ridgeY)], lenMm / 1000, slope(spanMm / 2));
    }
    const c0 = across[0] + o; const c1 = across[1] - o;
    for (const a of [along[0] + o, along[1] - o]) {
      tri([toV3(a, c0, plan.baseMm), toV3(a, c1, plan.baseMm), toV3(a, mid, ridgeY)], [[0, 0], [1, 0], [0.5, 1]], (c1 - c0) / 1000, (ridgeY - plan.baseMm) / 1000, 'surface:facade');
    }
    return faces;
  }
  const hip = Math.min(spanMm / 2, lenMm / 2);
  const r0 = along[0] + hip; const r1 = along[1] - hip;
  for (const side of [across[0], across[1]]) {
    const k = (r0 - along[0]) / lenMm;
    tri([toV3(along[0], side, eave), toV3(along[1], side, eave), toV3(r1, mid, ridgeY)], [[0, 0], [1, 0], [1 - k, 1]], lenMm / 1000, slope(spanMm / 2), 'surface:roof');
    tri([toV3(along[0], side, eave), toV3(r1, mid, ridgeY), toV3(r0, mid, ridgeY)], [[0, 0], [1 - k, 1], [k, 1]], lenMm / 1000, slope(spanMm / 2), 'surface:roof');
  }
  for (const end of [along[0], along[1]]) {
    const r = end === along[0] ? r0 : r1;
    tri([toV3(end, across[0], eave), toV3(end, across[1], eave), toV3(r, mid, ridgeY)], [[0, 0], [1, 0], [0.5, 1]], spanMm / 1000, slope(hip), 'surface:roof');
  }
  return faces;
}

const FaceMesh: React.FC<{ face: Face; finish: Finish | null; wireframe: boolean; userData: Record<string, unknown> }> = ({ face, finish, wireframe, userData }) => {
  const g = useMemo(() => faceGeometry(face.points, face.uvs), [face]);
  useEffect(() => () => g.dispose(), [g]);
  return (
    <mesh geometry={g} castShadow receiveShadow userData={userData}>
      <FinishMaterial finish={finish} role={face.role} fallback={face.role === 'surface:roof' ? '#9a5a3c' : '#efe9df'} w={face.w} h={face.h} wireframe={wireframe} side={DoubleSide} />
    </mesh>
  );
};

const outerEdges = (polys: Pt[][]): Array<[Pt, Pt]> => {
  const count = new Map<string, number>();
  const key = (a: Pt, b: Pt) => [`${a[0]},${a[1]}`, `${b[0]},${b[1]}`].sort().join('|');
  const all: Array<[Pt, Pt]> = polys.flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]] as [Pt, Pt]));
  for (const [a, b] of all) count.set(key(a, b), (count.get(key(a, b)) ?? 0) + 1);
  return all.filter(([a, b]) => count.get(key(a, b)) === 1);
};

const planShape = (outline: Pt[], frame: PlanFrame): Shape => {
  const s = new Shape();
  outline.forEach(([x, y], i) => { const [sx, sz] = toScene(x, y, frame); if (i === 0) s.moveTo(sx, -sz); else s.lineTo(sx, -sz); });
  s.closePath();
  return s;
};

export const RoofMesh: React.FC<{ plan: RoofPlan; frame: PlanFrame; roof: Finish | null; facade: Finish | null; wireframe: boolean }> = ({ plan, frame, roof, facade, wireframe }) => {
  const faces = useMemo(() => (plan.shape === 'flat' ? [] : roofFaces(plan, frame)), [plan, frame]);
  const userData = { surface: 'roof' };
  if (plan.shape !== 'flat') {
    return <group>{faces.map((f, i) => <FaceMesh key={i} face={f} finish={f.role === 'surface:roof' ? roof : facade} wireframe={wireframe} userData={userData} />)}</group>;
  }
  const base = plan.baseMm / 1000;
  return (
    <group>
      {plan.covers.map((c, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[0, base, 0]} castShadow receiveShadow userData={userData}>
          <extrudeGeometry args={[planShape(c, frame), { depth: 0.25, bevelEnabled: false }]} />
          <FinishMaterial finish={roof} role="surface:roof_flat" fallback="#8d8a85" w={1} h={1} wireframe={wireframe} />
        </mesh>
      ))}
      {plan.parapetMm > 0 && outerEdges(plan.covers).map(([a, b], i) => {
        const [ax, az] = toScene(a[0], a[1], frame); const [bx, bz] = toScene(b[0], b[1], frame);
        const len = Math.hypot(bx - ax, bz - az); const h = plan.parapetMm / 1000;
        return (
          <mesh key={`p${i}`} position={[(ax + bx) / 2, base + 0.25 + h / 2, (az + bz) / 2]} rotation={[0, -Math.atan2(bz - az, bx - ax), 0]} castShadow receiveShadow userData={userData}>
            <boxGeometry args={[len + 0.2, h, 0.2]} />
            <FinishMaterial finish={facade} role="surface:facade" fallback="#efe9df" w={len} h={h} wireframe={wireframe} />
          </mesh>
        );
      })}
    </group>
  );
};

export const SiteGround: React.FC<{ outline: Pt[] | null; holes: Pt[][]; frame: PlanFrame; span: number; lawn: Finish | null; wireframe: boolean }> = ({ outline, holes, frame, span, lawn, wireframe }) => {
  const shape = useMemo(() => (outline && outline.length > 2 ? withHoles(planShape(outline, frame), holes, frame) : null), [outline, holes, frame]);
  const field = useMemo(() => {
    const s = new Shape();
    s.absarc(0, 0, span * 6, 0, Math.PI * 2, false);
    return withHoles(s, outline && outline.length > 2 ? [outline] : holes, frame);
  }, [span, outline, holes, frame]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]} receiveShadow userData={{ helper: true, ground: true }}>
        <shapeGeometry args={[field, 64]} />
        <meshStandardMaterial color="#c9c6bd" roughness={1} wireframe={wireframe} />
      </mesh>
      {shape && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]} receiveShadow userData={{ surface: 'site' }}>
          <shapeGeometry args={[shape]} />
          <FinishMaterial finish={lawn} role="zone:lawn" fallback="#6f8f4e" w={1} h={1} wireframe={wireframe} />
        </mesh>
      )}
    </group>
  );
};

const withHoles = (s: Shape, holes: Pt[][], frame: PlanFrame): Shape => {
  for (const h of holes) {
    const path = new Path();
    h.forEach(([x, y], i) => { const [sx, sz] = toScene(x, y, frame); if (i === 0) path.moveTo(sx, -sz); else path.lineTo(sx, -sz); });
    path.closePath();
    s.holes.push(path);
  }
  return s;
};

export const POOL_DEPTH_M = 1.4;

export const PoolWater: React.FC<{ outline: Pt[]; frame: PlanFrame; wireframe: boolean }> = ({ outline, frame, wireframe }) => {
  const shape = useMemo(() => planShape(outline, frame), [outline, frame]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -POOL_DEPTH_M, 0]} receiveShadow userData={{ helper: true }}>
        <extrudeGeometry args={[shape, { depth: POOL_DEPTH_M - 0.02, bevelEnabled: false }]} />
        <meshStandardMaterial color="#7cc4dc" roughness={0.3} side={BackSide} wireframe={wireframe} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.12, 0]} userData={{ helper: true }}>
        <shapeGeometry args={[shape]} />
        <meshStandardMaterial color="#2f8fb3" roughness={0.04} metalness={0.15} transparent opacity={0.78} wireframe={wireframe} />
      </mesh>
    </group>
  );
};

const SLAT = 0.09;
const SLAT_GAP = 0.025;
const tmp = new Object3D();

export const BoundaryMesh: React.FC<{ wall: PlanWall; openings: PlanOpening[]; frame: PlanFrame; facade: Finish | null; wireframe: boolean }> = ({ wall, openings, frame, facade, wireframe }) => {
  const kind = wall.wall_kind ?? 'fence';
  const height = wall.height_mm ?? 1500;
  const pieces = useMemo(() => wallPieces(wall, openings, frame, height).filter((p) => p.bottom < 0.01), [wall, openings, frame, height]);
  const slats = useMemo(() => {
    if (kind !== 'fence') return [];
    return pieces.flatMap((p) => {
      const n = Math.max(1, Math.floor(p.length / (SLAT + SLAT_GAP)));
      return Array.from({ length: n }, (_, i) => {
        const off = -p.length / 2 + (p.length / n) * (i + 0.5);
        return new Matrix4().compose(
          tmp.position.set(p.center[0] + Math.cos(p.rotationY) * off, p.height / 2, p.center[2] - Math.sin(p.rotationY) * off).clone(),
          tmp.quaternion.setFromAxisAngle(tmp.up, p.rotationY).clone(),
          tmp.scale.set(1, 1, 1).clone(),
        );
      });
    });
  }, [kind, pieces]);
  const setSlats = (m: InstancedMesh | null) => {
    if (!m) return;
    slats.forEach((mat, i) => m.setMatrixAt(i, mat));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  };
  const userData = { boundary: wall.id };
  if (kind === 'fence') {
    return (
      <group>
        {slats.length > 0 && (
          <instancedMesh key={slats.length} ref={setSlats} args={[undefined, undefined, slats.length]} castShadow receiveShadow userData={userData}>
            <boxGeometry args={[SLAT, height / 1000, 0.02]} />
            <meshStandardMaterial color="#8a6a4b" roughness={0.8} wireframe={wireframe} />
          </instancedMesh>
        )}
        {pieces.map((p, i) => [0.25, 0.8].map((k) => (
          <mesh key={`${i}-${k}`} position={[p.center[0], (height / 1000) * k, p.center[2]]} rotation={[0, p.rotationY, 0]} castShadow userData={userData}>
            <boxGeometry args={[p.length, 0.06, 0.04]} />
            <meshStandardMaterial color="#6e533a" roughness={0.8} wireframe={wireframe} />
          </mesh>
        )))}
      </group>
    );
  }
  return (
    <group>
      {pieces.map((p, i) => (
        <group key={i} position={[p.center[0], 0, p.center[2]]} rotation={[0, p.rotationY, 0]}>
          {kind === 'hedge' && (
            <mesh position={[0, p.height / 2, 0]} castShadow receiveShadow userData={userData}>
              <boxGeometry args={[p.length, p.height, p.thickness, Math.max(1, Math.round(p.length * 3)), Math.max(1, Math.round(p.height * 3)), 2]} />
              <meshStandardMaterial color="#3f6b30" roughness={0.95} flatShading wireframe={wireframe} />
            </mesh>
          )}
          {kind === 'low_wall' && (
            <>
              <mesh position={[0, p.height / 2, 0]} castShadow receiveShadow userData={userData}>
                <boxGeometry args={[p.length, p.height, p.thickness]} />
                <FinishMaterial finish={facade} role="surface:facade" fallback="#efe9df" w={p.length} h={p.height} wireframe={wireframe} />
              </mesh>
              <mesh position={[0, p.height + 0.025, 0]} castShadow userData={userData}>
                <boxGeometry args={[p.length + 0.04, 0.05, p.thickness + 0.06]} />
                <meshStandardMaterial color="#e3ddd2" roughness={0.6} wireframe={wireframe} />
              </mesh>
            </>
          )}
          {kind === 'railing' && (
            <>
              <mesh position={[0, p.height - 0.025, 0]} castShadow userData={userData}>
                <boxGeometry args={[p.length, 0.05, 0.06]} />
                <meshStandardMaterial color="#2b2a28" roughness={0.4} metalness={0.7} wireframe={wireframe} />
              </mesh>
              <mesh position={[0, (p.height - 0.05) / 2 + 0.04, 0]} userData={userData}>
                <boxGeometry args={[p.length - 0.04, p.height - 0.12, 0.012]} />
                <meshStandardMaterial color="#d6ebf5" roughness={0.03} metalness={0.1} transparent opacity={0.25} wireframe={wireframe} />
              </mesh>
              {postsAlong(p.length).map((x, k) => (
                <mesh key={k} position={[x, p.height / 2, 0]} castShadow userData={userData}>
                  <boxGeometry args={[0.04, p.height, 0.04]} />
                  <meshStandardMaterial color="#2b2a28" roughness={0.4} metalness={0.7} wireframe={wireframe} />
                </mesh>
              ))}
            </>
          )}
        </group>
      ))}
    </group>
  );
};

const postsAlong = (len: number) => {
  const n = Math.max(2, Math.ceil(len / 1.5) + 1);
  return Array.from({ length: n }, (_, k) => -len / 2 + (len / (n - 1)) * k);
};

export const Gate: React.FC<{ width: number; height: number; wireframe: boolean }> = ({ width, height, wireframe }) => {
  const n = Math.max(3, Math.floor(width / (SLAT + SLAT_GAP)));
  return (
    <group>
      {Array.from({ length: n }, (_, i) => (
        <mesh key={i} position={[-width / 2 + (width / n) * (i + 0.5), 0, 0]} castShadow>
          <boxGeometry args={[SLAT, height - 0.05, 0.03]} />
          <meshStandardMaterial color="#5d4632" roughness={0.75} wireframe={wireframe} />
        </mesh>
      ))}
      {[-0.3, 0.3].map((k) => (
        <mesh key={k} position={[0, height * k, -0.02]} castShadow>
          <boxGeometry args={[width - 0.04, 0.06, 0.03]} />
          <meshStandardMaterial color="#4a3827" roughness={0.75} wireframe={wireframe} />
        </mesh>
      ))}
    </group>
  );
};
