import React from 'react';

import { cn } from '@/lib/utils';

/** Isometric drawing parts for lab figures. x runs down-right, y down-left, z up. */
const COS = 0.866;
export type P3 = readonly [number, number, number];
export const iso = ([x, y, z]: P3): [number, number] => [(x - y) * COS, (x + y) * 0.5 - z];
export const poly = (ps: P3[]) => ps.map((p) => iso(p).map((n) => n.toFixed(1)).join(',')).join(' ');

/** Places flat drawing on a face: `top` takes (x, y), `front` (x, up), `side` (y, up). */
export const Plane: React.FC<{ face: 'top' | 'front' | 'side'; at: P3; children: React.ReactNode }> = ({ face, at, children }) => {
  const [e, f] = iso(at);
  const m = { top: `${COS} 0.5 ${-COS} 0.5`, front: `${COS} 0.5 0 -1`, side: `${-COS} 0.5 0 -1` }[face];
  return <g transform={`matrix(${m} ${e} ${f})`}>{children}</g>;
};

export const EDGE = 'stroke-[hsl(var(--muted-foreground))]';
export const ACCENT = 'stroke-[hsl(var(--accent-text))]';
export const ICE = 'stroke-sky-600 dark:stroke-sky-400';
export const EASE = 'transition-all duration-500 motion-reduce:transition-none';
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
export const TONE = {
  top: 'fill-[hsl(var(--card))]',
  front: 'fill-[hsl(var(--surface-sunken))]',
  side: 'fill-[hsl(var(--tile))]',
} as const;

export const Box: React.FC<{ at: P3; size: P3; lit?: boolean }> = ({ at: [x, y, z], size: [w, d, h], lit }) => {
  const edge = cn(lit ? 'stroke-[hsl(var(--accent-text))]' : EDGE);
  const sw = lit ? 1.8 : 0.9;
  return (
    <g strokeWidth={sw} strokeLinejoin="round" className={edge}>
      <polygon className={TONE.front} points={poly([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]])} />
      <polygon className={TONE.side} points={poly([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]])} />
      <polygon className={TONE.top} points={poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]])} />
    </g>
  );
};

export const Cylinder: React.FC<{ at: P3; r: number; h: number; lit?: boolean; rings?: number[] }> = ({ at: [x, y, z], r, h, lit, rings = [] }) => {
  const rx = r * 1.2247;
  const ry = r * 0.7071;
  const [cx, base] = iso([x, y, z]);
  const top = base - h;
  const wall = `M${cx - rx},${top} L${cx - rx},${base} A${rx},${ry} 0 0 0 ${cx + rx},${base} L${cx + rx},${top}`;
  return (
    <g strokeWidth={lit ? 1.8 : 0.9} className={lit ? 'stroke-[hsl(var(--accent-text))]' : EDGE}>
      <path d={`${wall} Z`} className={TONE.front} />
      <path d={`M${cx + rx * 0.35},${top} L${cx + rx * 0.35},${base + ry * 0.93} A${rx},${ry} 0 0 0 ${cx + rx},${base} L${cx + rx},${top} Z`} className={TONE.side} stroke="none" />
      <path d={wall} fill="none" />
      {rings.map((k) => <path key={k} d={`M${cx - rx},${base - k} A${rx},${ry} 0 0 0 ${cx + rx},${base - k}`} fill="none" strokeWidth={0.7} />)}
      <ellipse cx={cx} cy={top} rx={rx} ry={ry} className={TONE.top} />
    </g>
  );
};

const FLOW = {
  cold: 'stroke-sky-600 dark:stroke-sky-400',
  hot: 'stroke-orange-600 dark:stroke-orange-400',
  power: 'stroke-[hsl(var(--accent-text))]',
} as const;

export const Pipe: React.FC<{ path: P3[]; heat: keyof typeof FLOW; moving: boolean; width?: number; seconds?: number }> = ({ path, heat, moving, width = 7, seconds = 0.9 }) => {
  const pts = poly(path);
  return (
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <polyline points={pts} strokeWidth={width + 2} className={EDGE} />
      <polyline points={pts} strokeWidth={width} className="stroke-[hsl(var(--card))]" />
      <polyline points={pts} strokeWidth={width * 0.5} strokeDasharray="9 7" className={FLOW[heat]}>
        {moving && <animate attributeName="stroke-dashoffset" from="16" to="0" dur={`${seconds}s`} repeatCount="indefinite" />}
      </polyline>
    </g>
  );
};

export const Frame: React.FC<{ label: string; top: number; children: React.ReactNode }> = ({ label, top, children }) => (
  <svg viewBox={`-190 ${top} 480 ${254 - top}`} className="mx-auto block h-auto w-full max-w-[42rem] select-none" role="img" aria-label={label}>{children}</svg>
);
