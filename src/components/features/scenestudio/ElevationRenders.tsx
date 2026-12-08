/** One A4 sheet per kitchen wall: its square-on render above, the dimensioned elevation below, both at one scale and aligned. */
import React, { useMemo } from 'react';

import {
  ConflictHatch, DRAWING, DrawingReadingPanel, DrawingSheet, ElevationFigure,
} from '@/components/features/scenestudio/KitchenDrawings';
import {
  elevationRenderChecks, elevationShot, kitchenElevations, type DrawRun, type Elevation, type ElevationRenderRef, type ElevationShot,
} from '@/lib/scene/kitchenDrawings';
import type { PlanOpening, PlanWall } from '@/lib/scene/sceneGeometry';

const { SHEET_W, SHEET_H, MARGIN, BLOCK_H, SIDE_W, FAINT, INK } = DRAWING;
const GAP = 7;
const DRAWING_ROOM_MM = 1000;

export interface ElevationRenderRow { image_url: string; created_at: string; camera: Record<string, unknown> | null }

interface Stored extends ElevationRenderRef { shot: ElevationShot | null }

/** The newest render of each wall, keyed by the elevation it was taken of. */
export function latestElevationRenders(rows: ElevationRenderRow[]): Map<string, Stored> {
  const out = new Map<string, Stored>();
  for (const r of [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const cam = r.camera ?? {};
    const key = typeof cam.elevation_key === 'string' ? cam.elevation_key : null;
    if (!key || out.has(key) || !r.image_url) continue;
    const shot = cam.ortho && typeof cam.ortho === 'object' ? cam.ortho as ElevationShot : null;
    out.set(key, { image_url: r.image_url, sig: typeof cam.elevation_sig === 'string' ? cam.elevation_sig : null, ortho: !!shot, shot });
  }
  return out;
}

const PairedSheet: React.FC<{ e: Elevation; render: Stored | null }> = ({ e, render }) => {
  const shot = render?.shot ?? elevationShot(e, 1.6);
  if (!shot) return null;
  const areaW = SHEET_W - 2 * MARGIN - SIDE_W - 4;
  const areaH = SHEET_H - 2 * MARGIN - BLOCK_H - 8;
  const spanW = shot.along[1] - shot.along[0];
  const spanH = shot.rise[1] - shot.rise[0];
  const s = Math.min(areaW / spanW, (areaH - GAP) / (spanH + e.height_mm + DRAWING_ROOM_MM));
  const w = spanW * s;
  const h = spanH * s;
  const x = MARGIN + (areaW - w) / 2;
  const y = MARGIN + 4;
  const x0 = x - shot.along[0] * s;
  const y0 = y + h + GAP + (e.height_mm + DRAWING_ROOM_MM / 2) * s;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="#f3f1ec" stroke={INK} strokeWidth={0.25} />
      {render
        ? <image href={render.image_url} x={x} y={y} width={w} height={h} preserveAspectRatio="none" />
        : <text x={x + w / 2} y={y + h / 2} fontSize={3} textAnchor="middle" fill={FAINT} fontFamily="Arial, sans-serif">Not rendered yet</text>}
      <text x={x} y={y + h + 3.2} fontSize={1.9} fill={FAINT} fontFamily="Arial, sans-serif">
        Illustration of the 3D room, square-on. Every size is on the drawing below; nothing is measured from the picture.
      </text>
      <ElevationFigure e={e} place={{ x0, y0, s }} />
      <DrawingReadingPanel notes={[]} checks={elevationRenderChecks(e, render)} />
    </g>
  );
};

export const ElevationRenderSheets: React.FC<{
  project: string; company?: string; runs: DrawRun[]; walls: PlanWall[]; openings: PlanOpening[]; renders: ElevationRenderRow[];
}> = ({ project, company, runs, walls, openings, renders }) => {
  const elevations = useMemo(() => kitchenElevations(runs, walls, openings), [runs, walls, openings]);
  const latest = useMemo(() => latestElevationRenders(renders), [renders]);
  return (
    <div className="space-y-4">
      {elevations.map((e, i) => (
        <DrawingSheet
          key={e.key} title="Kitchen · Rendered Elevation" company={company} project={project}
          sheet={`Wall ${String.fromCharCode(65 + i)} · ${e.runs.join(', ')}`} index={i + 1} total={elevations.length} scaleNote="Dimensions in cm · not to scale"
        >
          <ConflictHatch />
          <PairedSheet e={e} render={latest.get(e.key) ?? null} />
        </DrawingSheet>
      ))}
    </div>
  );
};
