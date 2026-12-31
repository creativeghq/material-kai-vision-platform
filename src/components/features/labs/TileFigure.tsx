import React from 'react';

import { ABSORPTION_GROUPS, SLIP_CLASSES, type AbsorptionGroup, type SlipClass } from '@/lib/labs/tileRatings';
import { Box, Cylinder, iso, Plane, type P3, TONE } from './iso';

const EDGE = 'stroke-[hsl(var(--muted-foreground))]';
const ACCENT = 'stroke-[hsl(var(--accent-text))]';
const ICE = 'stroke-sky-600 dark:stroke-sky-400';
const EASE = 'transition-all duration-500 motion-reduce:transition-none';
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const poly = (ps: P3[]) => ps.map((p) => iso(p).map((n) => n.toFixed(1)).join(',')).join(' ');
const rad = (deg: number) => (deg * Math.PI) / 180;

const Frame: React.FC<{ label: string; top: number; children: React.ReactNode }> = ({ label, top, children }) => (
  <svg viewBox={`-190 ${top} 480 ${254 - top}`} className="mx-auto block h-auto w-full max-w-[42rem] select-none" role="img" aria-label={label}>{children}</svg>
);

/** Work boot, heel to toe: distance along the ramp, height above it. */
const BOOT: Array<[number, number]> = [[0, 0], [66, 0], [70, 12], [58, 22], [34, 28], [31, 62], [2, 62], [0, 12]];
const HINGE = 18;
const RADIUS = 254;

export const SlipFigure: React.FC<{ angle: number; ramp: SlipClass; slipping: boolean }> = ({ angle, ramp, slipping }) => {
  const [c, s] = [Math.cos(rad(angle)), Math.sin(rad(angle))];
  const on = (d: number, y: number, h = 0): P3 => [HINGE + d * c - h * s, y, d * s + h * c];
  const [sx, sy] = [iso(on(slipping ? 8 : 104, 0))[0] - iso(on(104, 0))[0], iso(on(slipping ? 8 : 104, 0))[1] - iso(on(104, 0))[1]];
  const at = (deg: number, r: number) => `${(r * Math.cos(rad(deg))).toFixed(1)},${(r * Math.sin(rad(deg))).toFixed(1)}`;
  const arc = (from: number, to: number, r: number) => `M${at(from, r)} A${r},${r} 0 0 1 ${at(to, r)}`;
  return (
    <Frame top={-96} label={`A tiled ramp at ${angle} degrees with a work boot that ${slipping ? 'has slid down' : 'still holds'}. The scale beside it marks the angles of the classes R9 to R13.`}>
      <Box at={[0, 0, -14]} size={[290, 156, 14]} />
      <Plane face="front" at={[HINGE, 6, 0]}>
        <g fill="none">
          {(Object.keys(SLIP_CLASSES) as SlipClass[]).map((key) => {
            const { from, to } = SLIP_CLASSES[key];
            const end = to ?? 42;
            const [tx, ty] = at((from + end) / 2, RADIUS + 20).split(',');
            return (
              <g key={key}>
                <path d={arc(from + 0.4, end - 0.4, RADIUS)} strokeWidth={9} className={key === ramp ? ACCENT : 'stroke-[hsl(var(--track-strong))]'} />
                <text transform={`translate(${tx} ${ty}) scale(1 -1)`} textAnchor="middle" dominantBaseline="middle" stroke="none"
                  className={`text-[13px] ${key === ramp ? 'fill-[hsl(var(--accent-text))] font-semibold' : 'fill-[hsl(var(--muted-foreground))]'}`}>{key}</text>
              </g>
            );
          })}
          {range(9).map((i) => <line key={i} x1={RADIUS - 14} x2={RADIUS - 7} y1={0} y2={0} transform={`rotate(${i * 5})`} className={EDGE} strokeWidth={0.8} />)}
          <line x1={RADIUS - 28} y1={0} x2={RADIUS + 6} y2={0} transform={`rotate(${angle})`} className={ACCENT} strokeWidth={1.8} />
        </g>
      </Plane>
      <polyline points={poly([[210, 40, 0], on(170, 40)])} fill="none" className={EDGE} strokeWidth={5} strokeLinecap="round" />
      <g strokeWidth={0.9} strokeLinejoin="round" className={EDGE}>
        <polygon className={TONE.front} points={poly([on(0, 130), on(224, 130), on(224, 130, 9), on(0, 130, 9)])} />
        <polygon className={TONE.side} points={poly([on(224, 14), on(224, 130), on(224, 130, 9), on(224, 14, 9)])} />
        <polygon className={TONE.top} points={poly([on(0, 14, 9), on(224, 14, 9), on(224, 130, 9), on(0, 130, 9)])} />
        {[56, 112, 168].map((d) => <polyline key={d} points={poly([on(d, 14, 9), on(d, 130, 9)])} fill="none" />)}
        {[52.7, 91.3].map((y) => <polyline key={y} points={poly([on(0, y, 9), on(224, y, 9)])} fill="none" />)}
      </g>
      <g style={{ transform: `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)` }} className={EASE}>
        <g strokeWidth={1} strokeLinejoin="round" className={slipping ? 'stroke-orange-600 dark:stroke-orange-400' : EDGE}>
          {[1, 2, 3, 4, 5].map((i) => {
            const [a, b] = [BOOT[i], BOOT[i + 1]];
            return <polygon key={i} className={i === 1 || i === 4 ? TONE.side : TONE.top} points={poly([on(104 + a[0], 54, 9 + a[1]), on(104 + b[0], 54, 9 + b[1]), on(104 + b[0], 82, 9 + b[1]), on(104 + a[0], 82, 9 + a[1])])} />;
          })}
          <polygon className={TONE.front} points={poly(BOOT.map(([d, h]) => on(104 + d, 82, 9 + h)))} />
          <polyline fill="none" points={poly([on(104, 82, 17), on(172, 82, 17)])} />
          {[36, 43, 50].map((h) => <polyline key={h} fill="none" points={poly([on(122, 82, 9 + h), on(135, 82, 9 + h)])} />)}
        </g>
      </g>
    </Frame>
  );
};

export const WearFigure: React.FC<{ wear: number; moving: boolean }> = ({ wear, moving }) => (
  <Frame top={-26} label={`A tile under an abrasion head. The tested spot is ${wear > 0.6 ? 'clearly worn' : wear > 0.2 ? 'slightly worn' : 'unmarked'}.`}>
    <Box at={[0, 0, -14]} size={[290, 180, 14]} />
    <Box at={[30, 16, 0]} size={[232, 144, 12]} />
    <Plane face="top" at={[30, 16, 12]}>
      <rect x={6} y={6} width={220} height={132} fill="none" className={EDGE} strokeWidth={0.5} />
      <g transform="translate(64 78)">
        <circle r={46} fill="none" className={EDGE} strokeWidth={0.7} strokeDasharray="4 4" />
        <g opacity={wear} className={EASE}>
          <circle r={43} className="fill-[hsl(var(--track-strong))]" />
          {range(34).map((i) => {
            const r = 8 + ((i * 13) % 32);
            return <path key={i} d={`M${r},0 A${r},${r} 0 0 1 ${(r * Math.cos(0.7)).toFixed(1)},${(r * Math.sin(0.7)).toFixed(1)}`} transform={`rotate(${i * 47})`} fill="none" className={EDGE} strokeWidth={1.1} />;
          })}
        </g>
      </g>
    </Plane>
    <Box at={[224, 0, 0]} size={[26, 14, 112]} />
    <Box at={[180, 8, 98]} size={[44, 12, 14]} />
    <Cylinder at={[196, 80, 12]} r={42} h={9} />
    <Cylinder at={[196, 80, 21]} r={38} h={34} rings={[8, 26]} lit />
    <Plane face="top" at={[196, 80, 55]}>
      <g className={EDGE} fill="none" strokeWidth={1}>
        {range(6).map((i) => <line key={i} x1={12} x2={33} y1={0} y2={0} transform={`rotate(${i * 60})`} />)}
        {moving && <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="3s" repeatCount="indefinite" />}
      </g>
    </Plane>
    <Cylinder at={[196, 80, 55]} r={9} h={46} rings={[30]} />
    <Box at={[188, 20, 98]} size={[16, 66, 12]} />
  </Frame>
);

const PORES: Record<AbsorptionGroup, number> = { BIa: 5, BIb: 18, BIIa: 34, BIIb: 52, BIII: 78 };

export const FrostFigure: React.FC<{ temperature: number; group: AbsorptionGroup; cracked: boolean }> = ({ temperature, group, cracked }) => {
  const frozen = temperature < 0;
  const level = Math.min(1, Math.max(0, (temperature + 20) / 40));
  return (
    <Frame top={-58} label={`A tile cut open at ${temperature} °C. The water in its pores is ${frozen ? 'ice' : 'liquid'}${cracked ? ' and the body has cracked' : ''}.`}>
      <Box at={[0, 0, -14]} size={[290, 180, 14]} />
      <Box at={[24, 30, 0]} size={[206, 116, 66]} />
      <Box at={[24, 30, 66]} size={[206, 116, 6]} lit />
      <Plane face="front" at={[24, 146, 0]}>
        {range(PORES[group]).map((i) => {
          const [x, y] = [8 + ((i * 61.8) % 190), 7 + ((i * 23.3) % 52)];
          return frozen
            ? <g key={i} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} className={ICE} strokeWidth={1.1}>{[0, 60, 120].map((r) => <line key={r} x1={-3.6} x2={3.6} y1={0} y2={0} transform={`rotate(${r})`} />)}</g>
            : <circle key={i} cx={x} cy={y} r={2.6} className="fill-sky-600 dark:fill-sky-400" />;
        })}
        <path d="M52,66 L60,50 L54,38 L70,22 L64,0 M60,50 L78,42 M138,66 L130,48 L144,34 L136,16 L142,0 M144,34 L162,26" fill="none"
          strokeWidth={2.2} strokeLinejoin="round" opacity={cracked ? 1 : 0} className={`stroke-orange-600 dark:stroke-orange-400 ${EASE}`} />
      </Plane>
      <Plane face="top" at={[24, 30, 72]}>
        {range(16).map((i) => {
          const [x, y] = [14 + ((i * 67) % 178), 12 + ((i * 41) % 92)];
          return frozen
            ? <g key={i} transform={`translate(${x} ${y})`} className={ICE} strokeWidth={1}>{[0, 60, 120].map((r) => <line key={r} x1={-5} x2={5} y1={0} y2={0} transform={`rotate(${r})`} />)}</g>
            : <circle key={i} cx={x} cy={y} r={3 + (i % 3)} fill="none" className={ICE} strokeWidth={1} />;
        })}
      </Plane>
      <Box at={[252, 40, 0]} size={[24, 30, 130]} />
      <Plane face="front" at={[252, 70, 0]}>
        <rect x={9} y={16} width={6} height={104} rx={3} className={`fill-[hsl(var(--card))] ${EDGE}`} strokeWidth={0.7} />
        <rect x={10.5} y={16} width={3} height={8 + level * 92} className={`fill-[hsl(var(--accent-text))] ${EASE}`} />
        {range(9).map((i) => <line key={i} x1={17} x2={21} y1={24 + i * 11.5} y2={24 + i * 11.5} className={EDGE} strokeWidth={0.7} />)}
      </Plane>
    </Frame>
  );
};

export const solidEnough = (group: AbsorptionGroup): boolean => ABSORPTION_GROUPS.findIndex((g) => g.group === group) < 2;
