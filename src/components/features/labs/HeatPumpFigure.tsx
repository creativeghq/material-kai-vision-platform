import React from 'react';

import { Box, Cylinder, Pipe, Plane } from './iso';

const EDGE = 'stroke-[hsl(var(--muted-foreground))]';
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

interface Props {
  stage: string | null;
  onStage: (stage: string) => void;
  moving: boolean;
  outdoorC: number;
  flowC: number;
  frost: number;
  electricKW: number;
}

export const HeatPumpFigure: React.FC<Props> = ({ stage, onStage, moving, outdoorC, flowC, frost, electricKW }) => {
  const part = (key: string) => ({ onClick: () => onStage(key), className: 'cursor-pointer' });
  const needle = -120 + Math.min(1, electricKW / 6) * 240;
  return (
    <svg
      viewBox="-300 -62 640 388"
      className="mx-auto block h-auto w-full max-w-[46rem] select-none"
      role="img"
      aria-label={`Heat pump. Outdoor air at ${outdoorC} °C passes the coil, the compressor heats the refrigerant, the condenser warms the water to ${flowC} °C for the radiator, and the expansion valve cools the refrigerant again.`}
    >
      <Box at={[0, 0, -16]} size={[290, 300, 16]} />
      <Plane face="top" at={[0, 0, 0]}>
        <rect x={7} y={7} width={276} height={286} rx={8} fill="none" className={EDGE} strokeWidth={0.6} />
        {[[14, 14], [276, 14], [14, 286], [276, 286]].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={3} fill="none" className={EDGE} strokeWidth={0.8} />
        ))}
      </Plane>
      <Box at={[312, 8, -16]} size={[42, 150, 16]} />

      <Box at={[112, 12, 0]} size={[40, 14, 56]} />
      <Plane face="front" at={[132, 26, 34]}>
        <circle r={15} className={`fill-[hsl(var(--card))] ${EDGE}`} strokeWidth={0.9} />
        {range(9).map((i) => <line key={i} x1={0} y1={11} x2={0} y2={14} transform={`rotate(${-120 + i * 30})`} className={EDGE} strokeWidth={0.8} />)}
        <line x1={0} y1={-3} x2={0} y2={11} transform={`rotate(${-needle})`} className="stroke-[hsl(var(--accent-text))] transition-transform duration-500 motion-reduce:transition-none" strokeWidth={1.8} />
        <circle r={1.8} className="fill-[hsl(var(--accent-text))]" />
      </Plane>
      <Pipe path={[[112, 19, 8], [84, 40, 8]]} heat="power" moving={moving} width={3} />

      <g {...part('compress')}>
        <Cylinder at={[60, 60, 0]} r={33} h={6} />
        <Cylinder at={[60, 60, 6]} r={27} h={78} rings={[10, 40, 68]} lit={stage === 'compress'} />
        <Cylinder at={[60, 60, 84]} r={10} h={6} />
      </g>

      <Pipe path={[[88, 60, 62], [226, 60, 62]]} heat="hot" moving={moving} />
      <Pipe path={[[60, 244, 40], [60, 90, 40]]} heat="cold" moving={moving} />

      <g {...part('release')}>
        <Box at={[224, 26, 0]} size={[44, 84, 96]} lit={stage === 'release'} />
        <Plane face="front" at={[224, 110, 0]}>
          {range(9).map((i) => <line key={i} x1={5 + i * 4.25} x2={5 + i * 4.25} y1={7} y2={89} className={EDGE} strokeWidth={0.7} />)}
        </Plane>
        <Plane face="top" at={[224, 26, 96]}>
          {range(9).map((i) => <line key={i} x1={5 + i * 4.25} x2={5 + i * 4.25} y1={5} y2={79} className={EDGE} strokeWidth={0.6} />)}
        </Plane>
        <Plane face="side" at={[268, 26, 0]}>
          {[[10, 12], [74, 12], [10, 84], [74, 84]].map(([y, z]) => <circle key={`${y}-${z}`} cx={y} cy={z} r={3} fill="none" className={EDGE} strokeWidth={0.8} />)}
        </Plane>
      </g>

      <Pipe path={[[268, 48, 74], [324, 48, 74]]} heat="hot" moving={moving} width={6} />
      <Pipe path={[[324, 92, 22], [268, 92, 22]]} heat="cold" moving={moving} width={6} />
      <Box at={[324, 20, 6]} size={[14, 124, 82]} />
      <Plane face="side" at={[338, 20, 6]}>
        {range(13).map((i) => (
          <line key={i} x1={8 + i * 9} x2={8 + i * 9} y1={8} y2={74} strokeWidth={2.6} strokeLinecap="round"
            className="stroke-orange-600 dark:stroke-orange-400" opacity={0.25 + ((flowC - 30) / 35) * 0.6} />
        ))}
      </Plane>

      <g {...part('collect')}>
        <Box at={[14, 244, 0]} size={[104, 40, 112]} lit={stage === 'collect'} />
        <Plane face="top" at={[14, 244, 112]}>
          {range(20).map((i) => <line key={i} x1={5 + i * 5} x2={5 + i * 5} y1={3} y2={14} className={EDGE} strokeWidth={0.6} />)}
        </Plane>
        <Plane face="side" at={[118, 244, 0]}>
          {range(17).map((i) => <line key={i} x1={4} x2={18} y1={8 + i * 6} y2={8 + i * 6} className={EDGE} strokeWidth={0.6} />)}
          <g opacity={frost} className="fill-sky-600 dark:fill-sky-400 transition-opacity duration-500 motion-reduce:transition-none">
            {range(26).map((i) => <circle key={i} cx={5 + ((i * 7) % 13)} cy={9 + i * 3.8} r={1.5} />)}
          </g>
        </Plane>
        <Plane face="front" at={[66, 284, 58]}>
          <circle r={43} className={`fill-[hsl(var(--tile))] ${EDGE}`} strokeWidth={1} />
          <g className={`fill-[hsl(var(--card))] ${EDGE}`} strokeWidth={0.8}>
            {range(5).map((i) => <path key={i} d="M0,6 C14,10 22,24 12,38 C2,40 -6,30 -4,6 Z" transform={`rotate(${i * 72})`} />)}
            {moving && <animateTransform attributeName="transform" type="rotate" from="0" to="-360" dur="2.4s" repeatCount="indefinite" />}
          </g>
          {[14, 24, 34].map((r) => <circle key={r} r={r} fill="none" className={EDGE} strokeWidth={0.6} />)}
          <circle r={6} className={`fill-[hsl(var(--card))] ${EDGE}`} strokeWidth={0.9} />
          {[[-46, -52], [46, -52], [-46, 48], [46, 48]].map(([x, z]) => <circle key={`${x}-${z}`} cx={x} cy={z} r={2} fill="none" className={EDGE} strokeWidth={0.8} />)}
        </Plane>
      </g>

      <Pipe path={[[246, 110, 24], [246, 236, 24]]} heat="hot" moving={moving} />
      <Pipe path={[[236, 258, 24], [120, 258, 24]]} heat="cold" moving={moving} />
      <g {...part('expand')}>
        <Box at={[232, 236, 8]} size={[30, 36, 30]} lit={stage === 'expand'} />
        <Cylinder at={[247, 254, 38]} r={8} h={10} />
        <Cylinder at={[247, 254, 48]} r={13} h={7} lit={stage === 'expand'} />
      </g>
    </svg>
  );
};
