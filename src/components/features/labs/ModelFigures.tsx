import React from 'react';

import type { ModelLabKey } from '@/lib/labs/labModels';
import { ACCENT, Box, Cylinder, EASE, EDGE, Frame, ICE, iso, Pipe, Plane, poly, range, type P3 } from './iso';

interface FigureProps {
  f: Record<string, number | string>;
  stage: string | null;
  onStage: (stage: string) => void;
  moving: boolean;
  label: string;
}

const WARM = 'stroke-orange-600 dark:stroke-orange-400';
const WARM_FILL = 'fill-orange-600 dark:fill-orange-400';
const WATER = 'fill-sky-600 dark:fill-sky-400';
const n = (v: number | string) => Number(v);
const Base: React.FC = () => <Box at={[0, 0, -14]} size={[290, 180, 14]} />;
const parts = ({ stage, onStage }: FigureProps) => (key: string) => ({ g: { onClick: () => onStage(key), className: 'cursor-pointer' }, lit: stage === key });

const FloorText: React.FC<{ at: P3; children: string }> = ({ at, children }) => (
  <Plane face="top" at={at}><text className="fill-[hsl(var(--muted-foreground))] text-[13px]" stroke="none">{children}</text></Plane>
);

const Arrow: React.FC<{ path: P3[]; tone: string; opacity?: number; width?: number; moving?: boolean }> = ({ path, tone, opacity = 1, width = 2.4, moving }) => {
  const [a, b] = [iso(path[path.length - 2]), iso(path[path.length - 1])];
  const turn = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  return (
    <g fill="none" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" opacity={opacity} className={`${tone} ${EASE}`}>
      <polyline points={poly(path)} strokeDasharray={moving ? '10 6' : undefined}>
        {moving && <animate attributeName="stroke-dashoffset" from="16" to="0" dur="1.1s" repeatCount="indefinite" />}
      </polyline>
      <path d="M-8,-5 L0,0 L-8,5" transform={`translate(${b[0].toFixed(1)} ${b[1].toFixed(1)}) rotate(${turn.toFixed(1)})`} />
    </g>
  );
};

const Drops: React.FC<{ state: string | number; w: number; h: number }> = ({ state, w, h }) => (
  <g opacity={state === 'wet' ? 1 : state === 'damp' ? 0.4 : 0} className={EASE}>
    {range(state === 'wet' ? 34 : 18).map((i) => (
      <ellipse key={i} cx={6 + ((i * 47) % (w - 12))} cy={8 + ((i * 29) % (h - 16))} rx={2} ry={3.4} className={WATER} />
    ))}
  </g>
);

const Radiator: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const share = n(p.f.share);
  const glow = 0.15 + ((n(p.f.flow) - 30) / 50) * 0.8;
  return (
    <Frame top={-190} label={p.label}>
      <Base />
      <Box at={[0, 0, 0]} size={[290, 10, 176]} />
      {range(7).map((i) => (
        <Arrow key={i} moving={p.moving && share > 0} tone={WARM} opacity={share} path={[[70 + i * 24, 26, 128], [76 + i * 24, 26, 140], [68 + i * 24, 26, 152], [72 + i * 24, 26, 134 + 44 * Math.max(0.55, share)]]} />
      ))}
      <Pipe path={[[266, 24, 0], [266, 24, 108], [236, 24, 108]]} heat="hot" moving={p.moving} />
      <g {...part('size').g}>
        <Box at={[52, 14, 26]} size={[184, 8, 92]} />
        <Box at={[52, 28, 26]} size={[184, 8, 92]} lit={part('size').lit} />
        <Plane face="front" at={[52, 36, 26]}>
          {range(17).map((i) => <line key={i} x1={11 + i * 10.2} x2={11 + i * 10.2} y1={9} y2={83} strokeWidth={4.4} strokeLinecap="round" opacity={glow} className={`${WARM} ${EASE}`} />)}
        </Plane>
        <Plane face="top" at={[52, 14, 118]}>
          {range(22).map((i) => <line key={i} x1={6 + i * 8} x2={6 + i * 8} y1={3} y2={19} className={EDGE} strokeWidth={0.6} />)}
        </Plane>
      </g>
      <g {...part('water').g}>
        <Pipe path={[[52, 24, 34], [26, 24, 34], [26, 24, 0]]} heat="cold" moving={p.moving} />
        <Cylinder at={[250, 24, 100]} r={9} h={16} lit={part('water').lit} />
      </g>
    </Frame>
  );
};

const Wall: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const t = n(p.f.thickness) * 4;
  const x = 124;
  const y = (share: number) => 18 + share * 104;
  const outer = x - t;
  const line: Array<[number, number]> = [[6, y(0)], [outer - 12, y(0)], [outer, y(n(p.f.t1))], [x, y(n(p.f.t2))], [x + 62, y(n(p.f.t3))], [x + 78, y(1)], [282, y(1)]];
  return (
    <Frame top={-160} label={p.label}>
      <Base />
      <FloorText at={[8, 172, 0]}>Outside</FloorText>
      <FloorText at={[228, 172, 0]}>Inside</FloorText>
      {t > 0 && (
        <g {...part('insulation').g}>
          <Box at={[outer, 20, 0]} size={[t, 116, 150]} lit={part('insulation').lit} />
          <Plane face="front" at={[outer, 136, 0]}>
            {range(12).map((i) => <path key={i} fill="none" className={EDGE} strokeWidth={0.6} d={`M2,${6 + i * 12} C${t * 0.3},${14 + i * 12} ${t * 0.7},${-2 + i * 12} ${t - 2},${6 + i * 12}`} />)}
          </Plane>
        </g>
      )}
      <g {...part('surface').g}>
        <Box at={[x, 20, 0]} size={[62, 116, 150]} lit={part('surface').lit} />
        <Plane face="front" at={[x, 136, 0]}>
          {range(9).map((i) => <g key={i} className={EDGE} strokeWidth={0.7}><line x1={0} x2={62} y1={16.6 * i} y2={16.6 * i} /><line x1={i % 2 ? 20 : 42} x2={i % 2 ? 20 : 42} y1={16.6 * i} y2={16.6 * (i + 1)} /></g>)}
        </Plane>
        <Plane face="side" at={[x + 62, 20, 0]}><Drops state={p.f.state} w={116} h={150} /></Plane>
      </g>
      <Plane face="front" at={[0, 137, 0]}>
        {[[y(0), `${p.f.outdoor} °C`, 6], [y(1), `${p.f.room} °C`, 246]].map(([up, text, tx]) => (
          <g key={text}>
            <line x1={6} x2={282} y1={n(up)} y2={n(up)} strokeDasharray="3 5" className={EDGE} strokeWidth={0.8} />
            <text transform={`translate(${tx} ${n(up) + 7}) scale(1 -1)`} className="fill-[hsl(var(--muted-foreground))] text-[13px]">{text}</text>
          </g>
        ))}
        <polyline points={line.map((q) => q.join(',')).join(' ')} fill="none" strokeWidth={part('heat').lit ? 4 : 2.8} strokeLinejoin="round" className={ACCENT} />
        {line.slice(2, 5).map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r={3.6} className="fill-[hsl(var(--accent-text))]" />)}
      </Plane>
      <g {...part('heat').g}>
        {[50, 84].map((up) => <Arrow key={up} moving={p.moving} tone={WARM} width={2 + n(p.f.loss) * 7} opacity={0.35 + n(p.f.loss) * 0.65} path={[[280, 60, up], [204, 60, up]]} />)}
      </g>
    </Frame>
  );
};

const Window: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const panes = n(p.f.panes);
  const from = 146 - (panes - 1) * 15;
  const sun = n(p.f.sun);
  return (
    <Frame top={-170} label={p.label}>
      <Base />
      <FloorText at={[8, 172, 0]}>Outside</FloorText>
      <FloorText at={[228, 172, 0]}>Inside</FloorText>
      <Box at={[92, 8, 0]} size={[112, 146, 16]} />
      <Box at={[92, 8, 16]} size={[112, 12, 128]} />
      <g {...part('sun').g}>
        {[52, 88, 124].map((y) => <Arrow key={y} moving={p.moving} tone="stroke-amber-500 dark:stroke-amber-300" width={part('sun').lit ? 4 : 2.6} path={[[6, y, 150], [from - 8, y, 96]]} />)}
      </g>
      {range(panes).map((i) => {
        const last = i === panes - 1;
        return (
          <g key={i} {...part('glass').g}>
            <g opacity={last ? 0.82 : 0.9}><Box at={[from + i * 30, 20, 16]} size={[5, 126, 128]} lit={part('glass').lit || (last && part('surface').lit)} /></g>
            {last && <Plane face="side" at={[from + i * 30 + 5, 20, 16]}><Drops state={p.f.state} w={126} h={128} /></Plane>}
          </g>
        );
      })}
      <Box at={[92, 8, 144]} size={[112, 146, 14]} />
      <g {...part('sun').g}>
        {[52, 88, 124].map((y) => <Arrow key={y} moving={p.moving} tone="stroke-amber-500 dark:stroke-amber-300" opacity={sun} width={1 + sun * 3} path={[[212, y, 66], [262, y, 42]]} />)}
      </g>
      <Arrow moving={p.moving} tone={WARM} width={2 + n(p.f.loss) * 7} opacity={0.3 + n(p.f.loss) * 0.7} path={[[284, 40, 104], [210, 40, 104]]} />
    </Frame>
  );
};

const Underfloor: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const gap = n(p.f.spacing) * 1.55;
  const loops = Math.max(1, Math.floor(236 / (gap * 2) + 0.5));
  const heat = n(p.f.heat);
  return (
    <Frame top={-120} label={p.label}>
      <Base />
      <Box at={[10, 8, 0]} size={[270, 164, 18]} />
      <Plane face="top" at={[10, 8, 18]}>
        {range(13).map((i) => <line key={i} x1={10 + i * 21} x2={10 + i * 21} y1={80} y2={160} className={EDGE} strokeWidth={0.4} strokeDasharray="2 4" />)}
      </Plane>
      <Box at={[10, 8, 18]} size={[270, 78, 34]} />
      <g {...part('cover').g}>
        <Box at={[10, 8, 52]} size={[270, 78, p.f.cover === 'carpet' ? 13 : p.f.cover === 'tile' ? 6 : 9]} lit={part('cover').lit || n(p.f.hot) === 1} />
        <Plane face="top" at={[10, 8, p.f.cover === 'carpet' ? 65 : p.f.cover === 'tile' ? 58 : 61]}>
          {p.f.cover === 'tile'
            ? <>{range(6).map((i) => <line key={i} x1={45 * (i + 1)} x2={45 * (i + 1)} y1={0} y2={78} className={EDGE} strokeWidth={0.8} />)}<line x1={0} x2={270} y1={39} y2={39} className={EDGE} strokeWidth={0.8} /></>
            : p.f.cover === 'carpet'
              ? range(120).map((i) => <circle key={i} cx={5 + ((i * 37) % 262)} cy={4 + ((i * 23) % 72)} r={0.9} className="fill-[hsl(var(--muted-foreground))]" />)
              : range(5).map((i) => <g key={i} className={EDGE} strokeWidth={0.7}><line x1={0} x2={270} y1={15.6 * i} y2={15.6 * i} /><line x1={60 + ((i * 83) % 170)} x2={60 + ((i * 83) % 170)} y1={15.6 * i} y2={15.6 * (i + 1)} /></g>)}
        </Plane>
      </g>
      <g {...part('spacing').g}>
        {range(loops).map((i) => {
          const x = 28 + i * gap * 2;
          return x + gap > 274 ? null : <Pipe key={i} heat="hot" moving={p.moving} width={part('spacing').lit ? 9 : 7} path={[[x, 88, 26], [x, 152, 26], [x + gap, 152, 26], [x + gap, 88, 26]]} />;
        })}
      </g>
      <g {...part('heat').g}>
        {range(8).map((i) => <Arrow key={i} moving={p.moving && heat > 0} tone={WARM} opacity={0.2 + heat * 0.8} width={part('heat').lit ? 3.4 : 2.4} path={[[32 + i * 32, 44, 66], [32 + i * 32, 44, 78 + heat * 60]]} />)}
      </g>
    </Frame>
  );
};

const AirConditioner: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const load = n(p.f.load);
  const shine = p.f.sun === 'full' ? 1 : p.f.sun === 'some' ? 0.6 : 0.2;
  const [sx, sy] = iso([30, 60, 190]);
  return (
    <Frame top={-190} label={p.label}>
      <Base />
      <FloorText at={[8, 172, 0]}>Outside</FloorText>
      <FloorText at={[228, 172, 0]}>Inside</FloorText>
      <g {...part('room').g}>
        <g transform={`translate(${sx} ${sy})`} opacity={shine} className={`stroke-amber-500 dark:stroke-amber-300 ${EASE}`} fill="none" strokeWidth={2.2} strokeLinecap="round">
          <circle r={14} />{range(8).map((i) => <line key={i} x1={20} x2={28} y1={0} y2={0} transform={`rotate(${i * 45})`} />)}
        </g>
        {[40, 70].map((y) => <Arrow key={y} moving={p.moving} tone="stroke-amber-500 dark:stroke-amber-300" opacity={shine} path={[[70, y, 170], [138, y, 132]]} />)}
      </g>
      <g {...part('outdoor').g}>
        <Box at={[14, 104, 6]} size={[76, 40, 76]} lit={part('outdoor').lit} />
        <Plane face="front" at={[46, 144, 44]}>
          <circle r={27} className={`fill-[hsl(var(--tile))] ${EDGE}`} />
          <g className={`fill-[hsl(var(--card))] ${EDGE}`} strokeWidth={0.8}>
            {range(4).map((i) => <path key={i} d="M0,4 C9,6 14,15 8,24 C1,25 -4,19 -3,4 Z" transform={`rotate(${i * 90})`} />)}
            {p.moving && load > 0 && <animateTransform attributeName="transform" type="rotate" from="0" to="-360" dur={`${3 - load * 2}s`} repeatCount="indefinite" />}
          </g>
        </Plane>
        {[24, 44, 64].map((up) => <Arrow key={up} moving={p.moving} tone={WARM} opacity={0.3 + load * 0.7} path={[[46, 152, up], [46, 184, up]]} />)}
      </g>
      <Pipe path={[[90, 118, 24], [146, 118, 24], [146, 118, 120]]} heat="cold" moving={p.moving && load > 0} width={5} />
      <Pipe path={[[90, 132, 24], [150, 132, 24]]} heat="hot" moving={p.moving && load > 0} width={5} />
      <Box at={[152, 8, 0]} size={[12, 160, 166]} />
      <g {...part('indoor').g}>
        <Box at={[164, 38, 112]} size={[24, 96, 32]} lit={part('indoor').lit} />
        <Plane face="side" at={[188, 38, 112]}>
          <line x1={6} x2={90} y1={7} y2={7} className={EDGE} strokeWidth={3} /><line x1={6} x2={90} y1={13} y2={13} className={EDGE} strokeWidth={0.7} />
        </Plane>
        {range(5).map((i) => <Arrow key={i} moving={p.moving && load > 0} tone={ICE} opacity={load > 0 ? 0.35 + load * 0.65 : 0} path={[[194, 48 + i * 19, 114], [216, 48 + i * 19, 84], [226 + load * 28, 48 + i * 19, 50]]} />)}
      </g>
    </Frame>
  );
};

const HeatRecovery: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const seconds = 1.6 - Math.min(1.2, n(p.f.airflow) / 300);
  const run = { moving: p.moving, width: 15, seconds };
  return (
    <Frame top={-90} label={p.label}>
      <Base />
      <FloorText at={[8, 172, 0]}>Outside</FloorText>
      <FloorText at={[228, 172, 0]}>Inside</FloorText>
      <Box at={[84, 26, 0]} size={[124, 118, 22]} />
      <g {...part('stale').g}><Pipe path={[[116, 56, 78], [6, 56, 78]]} heat="cold" {...run} /></g>
      <g {...part('fresh').g}><Pipe path={[[6, 112, 48], [116, 112, 48]]} heat="cold" {...run} /></g>
      <g {...part('core').g}>
        <Box at={[108, 38, 22]} size={[78, 92, 78]} lit={part('core').lit} />
        <Plane face="front" at={[108, 130, 22]}>
          {range(12).map((i) => <line key={i} x1={5} x2={73} y1={7 + i * 5.8} y2={7 + i * 5.8} strokeWidth={2.4} className={i % 2 ? WARM : ICE} opacity={0.35 + n(p.f.warmth) * 0.6} />)}
        </Plane>
        <Plane face="top" at={[108, 38, 100]}>
          {range(12).map((i) => <line key={i} x1={4} x2={74} y1={6 + i * 7.2} y2={6 + i * 7.2} className={EDGE} strokeWidth={0.6} />)}
        </Plane>
      </g>
      <g {...part('fresh').g}><Pipe path={[[190, 56, 78], [284, 56, 78]]} heat={n(p.f.warmth) >= 0.5 ? 'hot' : 'cold'} {...run} /></g>
      <g {...part('stale').g}><Pipe path={[[284, 112, 48], [190, 112, 48]]} heat="hot" {...run} /></g>
    </Frame>
  );
};

const RoomLight: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const scale = 46;
  const h = n(p.f.distance) * scale;
  const r = Math.min(86, n(p.f.distance) * Math.tan((n(p.f.beam) * Math.PI) / 360) * scale);
  const [cx, floor] = iso([145, 90, 0]);
  const k = n(p.f.kelvin);
  const tone = k < 3500 ? 'fill-amber-400 dark:fill-amber-300' : k < 5000 ? 'fill-yellow-300 dark:fill-yellow-100' : 'fill-sky-300 dark:fill-sky-200';
  const lux = n(p.f.lux);
  return (
    <Frame top={-120} label={p.label}>
      <Base />
      <Plane face="top" at={[0, 0, 0]}>
        {range(9).map((i) => <line key={i} x1={29 * (i + 1)} x2={29 * (i + 1)} y1={0} y2={180} className={EDGE} strokeWidth={0.4} />)}
        {range(5).map((i) => <line key={i} x1={0} x2={290} y1={30 * (i + 1)} y2={30 * (i + 1)} className={EDGE} strokeWidth={0.4} />)}
      </Plane>
      <g {...part('surface').g}>
        <Plane face="top" at={[145, 90, 0]}>
          <circle r={r} className={`${tone} ${EASE}`} opacity={0.25 + lux * 0.75} />
          <circle r={r} fill="none" className={part('surface').lit ? ACCENT : EDGE} strokeWidth={part('surface').lit ? 1.8 : 0.8} strokeDasharray="5 4" />
        </Plane>
      </g>
      <g {...part('beam').g}>
        <polygon points={`${cx - 8},${floor - h} ${cx + 8},${floor - h} ${cx + r * 1.2247},${floor} ${cx - r * 1.2247},${floor}`} className={tone} opacity={0.12 + lux * 0.28} />
        <path d={`M${cx - 8},${floor - h} L${cx - r * 1.2247},${floor} M${cx + 8},${floor - h} L${cx + r * 1.2247},${floor}`} fill="none" strokeDasharray="4 4" className={part('beam').lit ? ACCENT : EDGE} strokeWidth={part('beam').lit ? 1.6 : 0.7} />
      </g>
      <line x1={cx} x2={cx} y1={floor - h - 24} y2={-120} className={EDGE} strokeWidth={1.4} />
      <g {...part('lamp').g}><Cylinder at={[145, 90, h]} r={13} h={24} rings={[8]} lit={part('lamp').lit} /></g>
    </Frame>
  );
};

const Tank: React.FC<{ at: P3; r: number; h: number; level: number; lit: boolean }> = ({ at, r, h, level, lit }) => {
  const [cx, base] = iso(at);
  const [rx, ry] = [r * 1.2247, r * 0.7071];
  const top = base - h * Math.min(1, level);
  return (
    <g>
      <Cylinder at={at} r={r} h={h} lit={lit} />
      <path d={`M${cx - rx},${top} L${cx - rx},${base} A${rx},${ry} 0 0 0 ${cx + rx},${base} L${cx + rx},${top} A${rx},${ry} 0 0 1 ${cx - rx},${top} Z`} className={`${WATER} ${EASE}`} opacity={0.55} />
      <ellipse cx={cx} cy={top} rx={rx} ry={ry} className={`${WATER} ${EASE}`} opacity={0.4} />
      {range(5).map((i) => <line key={i} x1={cx - rx} x2={cx - rx + (i % 2 ? 9 : 15)} y1={base - (h * (i + 1)) / 6} y2={base - (h * (i + 1)) / 6 + 2} className={EDGE} strokeWidth={0.9} />)}
    </g>
  );
};

const WaterUse: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const [cx, cy] = iso([92, 92, 166]);
  return (
    <Frame top={-190} label={p.label}>
      <Base />
      <Pipe path={[[60, 14, 0], [60, 14, 186], [92, 88, 186]]} heat="hot" moving={p.moving} width={6} />
      <g {...part('time').g}><Tank at={[92, 92, 0]} r={52} h={118} level={n(p.f.shower) / 160} lit={part('time').lit} /></g>
      <g {...part('flow').g}>
        {range(9).map((i) => (
          <line key={i} x1={cx - 20 + i * 5} x2={cx - 24 + i * 6} y1={cy + 6} y2={cy + 62} strokeWidth={0.8 + n(p.f.flow) / 9} strokeDasharray="8 6" className={ICE}>
            {p.moving && <animate attributeName="stroke-dashoffset" from="14" to="0" dur={`${1.2 - Math.min(0.8, n(p.f.flow) / 30)}s`} repeatCount="indefinite" />}
          </line>
        ))}
        <Cylinder at={[92, 92, 166]} r={22} h={7} lit={part('flow').lit} />
      </g>
      <g {...part('flush').g}>
        <Tank at={[214, 46, 0]} r={27} h={76} level={n(p.f.big) / 10} lit={part('flush').lit} />
        <Tank at={[236, 126, 0]} r={27} h={76} level={n(p.f.small) / 10} lit={part('flush').lit} />
      </g>
    </Frame>
  );
};

const Gauge: React.FC<{ x: number; bar: number; lit: boolean }> = ({ x, bar, lit }) => (
  <g>
    <Cylinder at={[x, 90, 40]} r={5} h={34} />
    <Box at={[x - 9, 84, 62]} size={[18, 10, 12]} />
    <Plane face="front" at={[x, 95, 98]}>
      <circle r={30} className={`fill-[hsl(var(--card))] ${lit ? ACCENT : EDGE}`} strokeWidth={lit ? 1.8 : 1} />
      {range(9).map((i) => <line key={i} x1={0} x2={0} y1={22} y2={27} transform={`rotate(${120 - i * 30})`} className={EDGE} strokeWidth={0.9} />)}
      <line x1={0} x2={0} y1={-5} y2={22} transform={`rotate(${120 - (Math.max(0, Math.min(4, bar)) / 4) * 240})`} className={`${ACCENT} ${EASE}`} strokeWidth={2.2} />
      <circle r={3} className="fill-[hsl(var(--accent-text))]" />
    </Plane>
  </g>
);

const PipeFlow: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const width = Math.min(46, Math.max(8, n(p.f.bore) * 1.05));
  return (
    <Frame top={-110} label={p.label}>
      <Base />
      {[60, 230].map((x) => <Box key={x} at={[x - 9, 74, 0]} size={[18, 32, 14]} />)}
      <g {...part('bore').g}>
        <Pipe path={[[8, 90, 28], [282, 90, 28]]} heat="cold" moving={p.moving} width={width} seconds={Math.max(0.15, 0.9 / Math.max(0.2, n(p.f.velocity)))} />
        {part('bore').lit && <polyline points={poly([[8, 90, 28 + width / 2 + 5], [282, 90, 28 + width / 2 + 5]])} fill="none" className={ACCENT} strokeWidth={1.8} />}
      </g>
      <g {...part('pressure').g}>
        <Gauge x={60} bar={3} lit={part('pressure').lit} />
        <Gauge x={230} bar={3 - n(p.f.bar)} lit={part('pressure').lit} />
      </g>
      <g {...part('speed').g}><Arrow moving={p.moving} tone={ICE} width={part('speed').lit ? 5 : 3} path={[[110, 150, 0], [110 + 30 + Math.min(110, n(p.f.velocity) * 34), 150, 0]]} /></g>
    </Frame>
  );
};

const Adhesive: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const side = Math.min(250, n(p.f.size) * 1.6);
  const count = Math.max(1, Math.floor(252 / (side + 3)));
  const failed = n(p.f.enough) === 0;
  const pull = 14 + Math.min(1, n(p.f.moves) / 0.3) * 46;
  return (
    <Frame top={-90} label={p.label}>
      <Base />
      <Box at={[18, 12, 0]} size={[254, 156, 34]} />
      <Plane face="front" at={[18, 168, 0]}>
        {range(40).map((i) => <circle key={i} cx={6 + ((i * 0.7549) % 1) * 240} cy={4 + ((i * 0.5698) % 1) * 26} r={1 + (i % 3) * 0.7} fill="none" className={EDGE} strokeWidth={0.6} />)}
      </Plane>
      <g {...part('bed').g}>
        <Box at={[18, 12, 34]} size={[254, 156, 9]} lit={part('bed').lit} />
        <Plane face="top" at={[18, 12, 43]}>
          {range(31).map((i) => <line key={i} x1={5 + i * 8.1} x2={5 + i * 8.1} y1={96} y2={154} strokeWidth={3} className="stroke-[hsl(var(--track-strong))]" />)}
        </Plane>
      </g>
      <g {...part('tile').g}>
        {range(count).map((i) => <Box key={i} at={[19 + i * (side + 3), 12, 43]} size={[side, 92, 11]} lit={part('tile').lit} />)}
        {failed && <Plane face="top" at={[19, 12, 54]}><path d={`M${side * 0.5},0 L${side * 0.42},22 L${side * 0.56},44 L${side * 0.46},66 L${side * 0.55},92`} fill="none" strokeWidth={2.6} className={WARM} /></Plane>}
      </g>
      <g {...part('movement').g}>
        <Arrow tone={failed ? WARM : ACCENT} width={part('movement').lit ? 4 : 2.8} path={[[145, 58, 72], [145 + pull, 58, 72]]} />
        <Arrow tone={failed ? WARM : ACCENT} width={part('movement').lit ? 4 : 2.8} path={[[130, 58, 72], [130 - pull, 58, 72]]} />
      </g>
    </Frame>
  );
};

const Vinyl: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const core = 8 + n(p.f.thickness) * 4;
  const wear = 3 + n(p.f.wear) * 20;
  const print = core + 26;
  const top = print + 3 + 26;
  const worn = n(p.f.enough) === 0;
  return (
    <Frame top={-120} label={p.label}>
      <Base />
      <g {...part('core').g}><Box at={[24, 18, 0]} size={[242, 144, core]} lit={part('core').lit} /></g>
      <g {...part('print').g}>
        <Box at={[24, 18, print]} size={[242, 144, 3]} lit={part('print').lit} />
        <Plane face="top" at={[24, 18, print + 3]}>
          {range(12).map((i) => <path key={i} d={`M4,${8 + i * 12} C70,${2 + i * 12 + (i % 3) * 4} 150,${16 + i * 12 - (i % 4) * 3} 238,${7 + i * 12}`} fill="none" className={ACCENT} strokeWidth={0.9} opacity={0.6} />)}
        </Plane>
      </g>
      <g {...part('wear').g}>
        <g opacity={0.5}><Box at={[24, 18, top]} size={[242, 144, wear]} lit={part('wear').lit} /></g>
        <Plane face="top" at={[24, 18, top + wear]}>
          <g fill="none" opacity={worn ? 1 : 0.12 + n(p.f.traffic) * 0.03} className={`${worn ? WARM : EDGE} ${EASE}`} strokeWidth={worn ? 1.8 : 1}>
            {range(14).map((i) => <path key={i} d={`M${22 + ((i * 53) % 170)},${16 + ((i * 31) % 106)} q14,${i % 2 ? 6 : -6} 30,${i % 3 ? 3 : -4}`} />)}
          </g>
        </Plane>
      </g>
    </Frame>
  );
};

const Sauna: React.FC<FigureProps> = (p) => {
  const part = parts(p);
  const s = Math.min(176, Math.sqrt(n(p.f.volume) / 2.1) * 58);
  const glass = Math.min(s - 12, (n(p.f.glass) / 1.9) * 58);
  const boards = (len: number) => range(12).map((i) => <line key={i} x1={0} x2={len} y1={9 + i * 10} y2={9 + i * 10} className={EDGE} strokeWidth={0.5} />);
  const power = n(p.f.power);
  const [mx, my] = iso([(290 - s) / 2, (180 - s) / 2, 0]);
  return (
    <Frame top={-140} label={p.label}>
      <Base />
      <g transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)})`}>
        <g {...part('cabin').g}>
          <Box at={[0, 0, 0]} size={[s, 8, 122]} lit={part('cabin').lit} />
          <Box at={[0, 8, 0]} size={[8, s - 8, 122]} lit={part('cabin').lit} />
          <Plane face="front" at={[8, 8, 0]}>{boards(s - 8)}</Plane>
          <Plane face="side" at={[8, 8, 0]}>{boards(s - 8)}</Plane>
          <Box at={[8, 8, 50]} size={[s - 8, 26, 6]} />
          <Box at={[8, 34, 24]} size={[s - 44, 22, 6]} />
        </g>
        <g {...part('heater').g}>
          <Box at={[s - 34, 44, 0]} size={[28, 26, 42]} lit={part('heater').lit} />
          <Plane face="front" at={[s - 34, 70, 0]}>{range(4).map((i) => <line key={i} x1={5} x2={23} y1={9 + i * 8} y2={9 + i * 8} strokeWidth={3} strokeLinecap="round" opacity={power} className={WARM} />)}</Plane>
          <Plane face="top" at={[s - 34, 44, 42]}>{range(9).map((i) => <circle key={i} cx={5 + (i % 3) * 9} cy={5 + Math.floor(i / 3) * 8} r={4} className={`${WARM_FILL} ${EDGE}`} fillOpacity={power * 0.5} strokeWidth={0.8} />)}</Plane>
          {range(3).map((i) => <Arrow key={i} moving={p.moving} tone={WARM} opacity={0.3 + power * 0.7} path={[[s - 28 + i * 8, 56, 52], [s - 31 + i * 8, 56, 66], [s - 28 + i * 8, 56, 72 + power * 28]]} />)}
        </g>
        {glass > 0 && (
          <g {...part('glass').g}>
            <Plane face="front" at={[8, s, 0]}>
              <rect width={glass} height={110} className={`${WATER} ${part('glass').lit ? ACCENT : EDGE}`} fillOpacity={0.16} strokeWidth={part('glass').lit ? 2 : 1} />
              <path d={`M${glass * 0.2},24 L${glass * 0.6},84 M${glass * 0.4},20 L${glass * 0.8},80`} className={ICE} strokeWidth={0.9} />
            </Plane>
          </g>
        )}
      </g>
    </Frame>
  );
};

export const MODEL_FIGURES: Record<ModelLabKey, React.FC<FigureProps>> = {
  radiator: Radiator, wall_insulation: Wall, window: Window, underfloor: Underfloor, air_conditioner: AirConditioner,
  heat_recovery: HeatRecovery, room_light: RoomLight, water_use: WaterUse, pipe_flow: PipeFlow, tile_adhesive: Adhesive,
  vinyl_layers: Vinyl, sauna: Sauna,
};
