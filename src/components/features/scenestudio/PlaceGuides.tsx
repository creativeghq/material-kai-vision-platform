import { useEffect, useMemo, useState } from 'react';
import { Line } from '@react-three/drei/legacy';
import type { ThreeEvent } from '@react-three/fiber/legacy';

import { Html } from '@/components/features/scenestudio/SceneHtml';
import { gapsAround, metres, overlapping, straighten, type Placed } from '@/lib/scene/placeSnap';
import { toScene, type PlanFrame } from '@/lib/scene/sceneGeometry';

type P3 = [number, number, number];
const LINE = '#ff7a3d';
const helper = { userData: { helper: true }, raycast: () => undefined };

const Tag: React.FC<{ at: P3; bad?: boolean; children: React.ReactNode }> = ({ at, bad, children }) => (
  <Html position={at} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
    <span className={`whitespace-nowrap rounded-sm border bg-card px-1.5 py-0.5 text-xs font-medium tabular-nums shadow-overlay ${bad ? 'border-destructive text-destructive' : 'border-hairline'}`}>{children}</span>
  </Html>
);

export const PlaceGuides: React.FC<{ item: Placed; others: Placed[]; outline: number[][]; frame: PlanFrame; base: number }> = ({ item, others, outline, frame, base }) => {
  const gaps = useMemo(() => gapsAround(item, outline, others), [item, outline, others]);
  const hits = useMemo(() => overlapping(item, others), [item, others]);
  const y = base + Math.max(0.03, item.elevation_mm / 1000);
  const at = ([px, py]: [number, number]): P3 => { const [x, z] = toScene(px, py, frame); return [x, y, z]; };
  const [cx, cz] = toScene(item.x_mm, item.y_mm, frame);
  return (
    <>
      {gaps.map((g, i) => (
        <group key={i}>
          <Line points={[at(g.from), at(g.to)]} color={LINE} lineWidth={2} depthTest={false} {...helper} />
          <Tag at={at([(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2])}>{metres(g.mm)}</Tag>
        </group>
      ))}
      {hits.length > 0 && <Tag bad at={[cx, y + item.height_mm / 1000 + 0.2, cz]}>Overlaps {hits.map((h) => h.label).join(', ')}</Tag>}
    </>
  );
};

export function useTape(on: boolean) {
  const [points, setPoints] = useState<P3[]>([]);
  const [ahead, setAhead] = useState<P3 | null>(null);
  useEffect(() => {
    if (!on) { setPoints([]); setAhead(null); }
  }, [on]);
  const measuring = points.length > 0;
  useEffect(() => {
    if (!measuring) return;
    // Ahead of the dialog around the room, which closes on Escape.
    const clear = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setPoints([]); setAhead(null); } };
    window.addEventListener('keydown', clear, true);
    return () => window.removeEventListener('keydown', clear, true);
  }, [measuring]);
  const spot = (e: ThreeEvent<PointerEvent | MouseEvent>): P3 => (points.length === 1 ? straighten(points[0], e.point.toArray()) : e.point.toArray());
  const handlers = on ? {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > 4) return;
      e.stopPropagation();
      const p = spot(e);
      setAhead(null);
      setPoints((was) => (was.length === 1 ? [was[0], p] : [p]));
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => { if (points.length === 1) { e.stopPropagation(); setAhead(spot(e)); } },
  } : {};
  return { handlers, from: points[0] ?? null, to: points[1] ?? ahead };
}

export const Tape: React.FC<{ from: P3 | null; to: P3 | null }> = ({ from, to }) => {
  if (!from) return null;
  const mm = to ? Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * 1000 : 0;
  return (
    <>
      {[from, to].map((p, i) => p && (
        <mesh key={i} position={p} renderOrder={10} {...helper}>
          <sphereGeometry args={[0.025, 16, 12]} />
          <meshBasicMaterial color={LINE} depthTest={false} />
        </mesh>
      ))}
      {to && mm > 5 && (
        <>
          <Line points={[from, to]} color={LINE} lineWidth={2} depthTest={false} {...helper} />
          <Tag at={[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]}>{metres(mm)}</Tag>
        </>
      )}
    </>
  );
};
