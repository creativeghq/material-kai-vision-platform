/** Draws the trim `wallTrim` derives, merged into one mesh per finish so a home of trim costs two draw calls per wall run. */
import React, { useEffect, useMemo } from 'react';
import { Euler, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { wallTrim, type TrimBox, type TrimFace, type TrimKind } from '@/lib/scene/archTrim';
import { fitRadius, roundedBoxGeometry } from '@/lib/scene/partGeometry';
import type { PlanFrame, PlanOpening, PlanWall } from '@/lib/scene/sceneGeometry';

const TRIM_STEPS = 2;

const FINISH_OF: Record<TrimKind, 'paint' | 'insert'> = { skirting: 'paint', architrave: 'paint', board: 'paint', plate: 'paint', insert: 'insert' };

/** One merged geometry per finish; empty finishes are left out. */
export function trimGeometries(boxes: TrimBox[]): Array<{ finish: 'paint' | 'insert'; geometry: BufferGeometry }> {
  const bins = new Map<'paint' | 'insert', BufferGeometry[]>();
  const m = new Matrix4(); const q = new Quaternion(); const e = new Euler(); const one = new Vector3(1, 1, 1); const p = new Vector3();
  for (const b of boxes) {
    const g = roundedBoxGeometry(b.size, fitRadius(b.size, b.round), TRIM_STEPS);
    g.applyMatrix4(m.compose(p.set(...b.center), q.setFromEuler(e.set(0, b.rotationY, 0)), one));
    const key = FINISH_OF[b.kind];
    bins.set(key, [...(bins.get(key) ?? []), g]);
  }
  return [...bins].map(([finish, parts]) => {
    const geometry = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    return { finish, geometry };
  });
}

export const TRIM_LOOK = { paint: { color: '#f7f5f1', roughness: 0.42 }, insert: { color: '#e2e1dc', roughness: 0.55 } } as const;

export const WallTrim: React.FC<{
  wall: PlanWall; openings: PlanOpening[]; frame: PlanFrame; heightMm: number; run: { from: number; to: number }; faces: TrimFace[]; wireframe: boolean; visible: boolean;
}> = ({ wall, openings, frame, heightMm, run, faces, wireframe, visible }) => {
  const parts = useMemo(() => trimGeometries(wallTrim(wall, openings, frame, heightMm, run, faces)), [wall, openings, frame, heightMm, run, faces]);
  useEffect(() => () => parts.forEach((x) => x.geometry.dispose()), [parts]);
  return (
    <group visible={visible}>
      {parts.map(({ finish, geometry }) => (
        <mesh key={finish} geometry={geometry} castShadow receiveShadow>
          <meshStandardMaterial color={TRIM_LOOK[finish].color} roughness={TRIM_LOOK[finish].roughness} wireframe={wireframe} />
        </mesh>
      ))}
    </group>
  );
};

/** A box with eased edges, for door leaves and frames. */
export const EasedBox: React.FC<{ size: [number, number, number]; round: number; position?: [number, number, number]; castShadow?: boolean; receiveShadow?: boolean; children: React.ReactNode }> = ({ size, round, position, castShadow, receiveShadow, children }) => {
  const [x, y, z] = size;
  const geometry = useMemo(() => roundedBoxGeometry([x, y, z], fitRadius([x, y, z], round), TRIM_STEPS), [x, y, z, round]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={position} castShadow={castShadow} receiveShadow={receiveShadow}>{children}</mesh>;
};
