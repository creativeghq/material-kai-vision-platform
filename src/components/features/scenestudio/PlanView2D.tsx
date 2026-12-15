/** The 2D plan of a 3D room: the same walls, openings, rooms and furniture the 3D editor holds, drawn square-on. Read-only; pan, zoom, inspect, export. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, Maximize2, Minus, Plus } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { legendOf, levelPlan, type PlanDrawing, type PlanObjectInput, type Pt, type WallStyle } from '@/lib/scene/planDrawing';
import type { PlanOpening, PlanRoom, PlanWall } from '@/lib/scene/sceneGeometry';

const INK = '#262b36';
const WALL_FILL: Record<WallStyle, string> = { wall: INK, low_wall: '#8d8a84', fence: '#8d6e4a', hedge: '#5f8f4a', railing: '#5b6577' };
const WINDOW = '#2e86c1';
const OBJECT_STROKE = '#9a9791';
const SELECT = '#e8590c';

type Picked = { kind: 'room' | 'wall' | 'opening' | 'object'; id: string } | null;

export interface PlanView2DProps {
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  objects: PlanObjectInput[];
  levels: Array<{ level_index: number; name: string }>;
  title: string;
  /** The storey to start on; the lowest one when omitted. */
  level?: number | 'all';
  /** The object or room to start selected (an agent opened the plan on it). */
  focusId?: string | null;
}

const pts = (p: Pt[]) => p.map(([x, y]) => `${x.toFixed(0)},${y.toFixed(0)}`).join(' ');
const m = (mm: number) => (mm >= 1000 ? `${(mm / 1000).toFixed(2).replace(/\.?0+$/, '')} m` : `${Math.round(mm)} mm`);

interface View { x: number; y: number; w: number; h: number }

function fitView(d: PlanDrawing, aspect: number): View {
  const pad = Math.max(d.bounds.maxX - d.bounds.minX, d.bounds.maxY - d.bounds.minY) * 0.08 + 300;
  let w = d.bounds.maxX - d.bounds.minX + pad * 2; let h = d.bounds.maxY - d.bounds.minY + pad * 2;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  return { x: (d.bounds.minX + d.bounds.maxX) / 2 - w / 2, y: (d.bounds.minY + d.bounds.maxY) / 2 - h / 2, w, h };
}

export const PlanSvg: React.FC<{ d: PlanDrawing; view: View; picked: Picked; onPick?: (p: Picked) => void; forExport?: boolean }> = ({ d, view, picked, onPick, forExport }) => {
  const span = d.bounds.maxX - d.bounds.minX;
  const fs = Math.max(170, span / 55);
  const sel = (kind: 'room' | 'wall' | 'opening' | 'object', id: string) => picked?.kind === kind && picked.id === id;
  const click = (kind: 'room' | 'wall' | 'opening' | 'object', id: string) => (e: React.MouseEvent) => { e.stopPropagation(); onPick?.({ kind, id }); };
  const sb = d.scale_bar_mm;
  const bx = d.bounds.minX; const by = d.bounds.maxY + fs * 2.6;
  return (
    <svg viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="block h-full w-full" role="img" aria-label="Floor plan" fontFamily="Arial, sans-serif">
      {!forExport && (
        <defs>
          <pattern id="plan-grid" width={1000} height={1000} patternUnits="userSpaceOnUse">
            <path d="M 1000 0 L 0 0 0 1000" fill="none" stroke="#e7e5df" strokeWidth={6} />
          </pattern>
        </defs>
      )}
      {!forExport && <rect x={view.x - 1e5} y={view.y - 1e5} width={view.w + 2e5} height={view.h + 2e5} fill="url(#plan-grid)" onClick={() => onPick?.(null)} />}

      {d.rooms.map((r) => (
        <polygon key={r.id} points={pts(r.outline)} fill={r.outdoor ? '#eef3e6' : sel('room', r.id) ? '#fdebd9' : '#fbfaf7'} stroke="none" className="cursor-pointer" onClick={click('room', r.id)} />
      ))}

      {d.objects.map((o) => (
        <polygon key={o.id} points={pts(o.corners)} fill={sel('object', o.id) ? '#fdebd9' : '#f2f1ed'} stroke={sel('object', o.id) ? SELECT : OBJECT_STROKE}
          strokeWidth={sel('object', o.id) ? 2.5 : 1.4} vectorEffect="non-scaling-stroke" className="cursor-pointer" onClick={click('object', o.id)} />
      ))}

      {d.walls.map((w) => (
        <polygon key={w.id} points={pts(w.polygon)} fill={WALL_FILL[w.style]} stroke={sel('wall', w.id) ? SELECT : 'none'} strokeWidth={3}
          vectorEffect="non-scaling-stroke" className="cursor-pointer" onClick={click('wall', w.id)} />
      ))}

      {d.openings.map((o) => (
        <g key={o.id} className="cursor-pointer" onClick={click('opening', o.id)}>
          <polygon points={pts(o.cut)} fill="#fbfaf7" />
          {o.kind === 'window' && (
            <>
              <line x1={o.a[0]} y1={o.a[1]} x2={o.b[0]} y2={o.b[1]} stroke={WINDOW} strokeWidth={Math.max(o.thickness_mm * 0.55, 40)} />
              <line x1={o.a[0]} y1={o.a[1]} x2={o.b[0]} y2={o.b[1]} stroke="#fbfaf7" strokeWidth={Math.max(o.thickness_mm * 0.18, 14)} />
            </>
          )}
          {o.swing && (
            <>
              <line x1={o.swing.hinge[0]} y1={o.swing.hinge[1]} x2={o.swing.leaf[0]} y2={o.swing.leaf[1]} stroke={INK} strokeWidth={2.2} vectorEffect="non-scaling-stroke" />
              <path d={`M ${o.swing.leaf[0]} ${o.swing.leaf[1]} A ${o.swing.radius_mm} ${o.swing.radius_mm} 0 0 ${arcSweep(o)} ${o.swing.end[0]} ${o.swing.end[1]}`}
                fill="none" stroke="#8a8780" strokeWidth={1.3} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            </>
          )}
          {sel('opening', o.id) && <polygon points={pts(o.cut)} fill="none" stroke={SELECT} strokeWidth={3} vectorEffect="non-scaling-stroke" />}
        </g>
      ))}

      {d.rooms.map((r) => (
        <g key={`t-${r.id}`} pointerEvents="none" textAnchor="middle" fill="#8a8780">
          <text x={r.label_at[0]} y={r.label_at[1]} fontSize={fs} fontWeight={700}>{r.name}</text>
          <text x={r.label_at[0]} y={r.label_at[1] + fs * 1.15} fontSize={fs * 0.78}>{r.area_m2.toFixed(1).replace('.', ',')} m²</text>
        </g>
      ))}

      <g pointerEvents="none" fill={INK} fontSize={fs * 0.8}>
        <rect x={bx} y={by} width={sb} height={fs * 0.28} fill="none" stroke={INK} strokeWidth={fs * 0.06} />
        <rect x={bx} y={by} width={sb / 2} height={fs * 0.28} fill={INK} />
        <text x={bx} y={by + fs * 1.3}>0</text>
        <text x={bx + sb} y={by + fs * 1.3} textAnchor="end">{m(sb)}</text>
      </g>
    </svg>
  );
};

/** Which way the door's swing arc turns, from the leaf to the closed position, so it always bows into the room the leaf swings into. */
function arcSweep(o: PlanDrawing['openings'][number]): 0 | 1 {
  if (!o.swing) return 0;
  const [hx, hy] = o.swing.hinge; const [lx, ly] = o.swing.leaf; const [ex, ey] = o.swing.end;
  return (lx - hx) * (ey - hy) - (ly - hy) * (ex - hx) > 0 ? 1 : 0;
}

export const PlanView2D: React.FC<PlanView2DProps> = ({ rooms, walls, openings, objects, levels, title, level: levelProp, focusId }) => {
  const { toast } = useToast();
  const lowest = useMemo(() => Math.min(0, ...rooms.map((r) => r.level_index ?? 0), ...walls.map((w) => w.level_index ?? 0)), [rooms, walls]);
  const [level, setLevel] = useState<number>(typeof levelProp === 'number' ? levelProp : lowest);
  const d = useMemo(() => levelPlan({ rooms, walls, openings, objects, level }), [rooms, walls, openings, objects, level]);
  const box = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(1.6);
  const [view, setView] = useState<View>(() => fitView(d, 1.6));
  const [picked, setPicked] = useState<Picked>(null);
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);
  const legend = useMemo(() => legendOf(d), [d]);
  const storeys = useMemo(() => [...new Set([...levels.map((l) => l.level_index), level])].sort((a, b) => a - b), [levels, level]);

  const fit = useCallback(() => setView(fitView(d, aspect)), [d, aspect]);
  useEffect(() => { fit(); }, [fit]);
  useEffect(() => { setPicked(null); }, [level]);
  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    const ro = new ResizeObserver(() => { if (el.clientHeight > 0) setAspect(el.clientWidth / el.clientHeight); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!focusId) return;
    const kind = d.objects.some((o) => o.id === focusId) ? 'object' : d.rooms.some((r) => r.id === focusId) ? 'room' : null;
    if (kind) setPicked({ kind, id: focusId });
  }, [focusId, d]);

  const zoom = (factor: number, at?: { fx: number; fy: number }) => setView((v) => {
    const fx = at?.fx ?? 0.5; const fy = at?.fy ?? 0.5;
    const w = Math.min(Math.max(v.w * factor, 500), 400_000); const h = w / (v.w / v.h);
    return { x: v.x + (v.w - w) * fx, y: v.y + (v.h - h) * fy, w, h };
  });

  const onWheel = (e: React.WheelEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height });
  };
  const onDown = (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, view }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); };
  const onMove = (e: React.PointerEvent) => {
    const s = drag.current; if (!s) return;
    const r = e.currentTarget.getBoundingClientRect();
    setView({ ...s.view, x: s.view.x - ((e.clientX - s.x) / r.width) * s.view.w, y: s.view.y - ((e.clientY - s.y) / r.height) * s.view.h });
  };
  const onUp = () => { drag.current = null; };

  const info = useMemo(() => {
    if (!picked) return null;
    if (picked.kind === 'room') { const r = d.rooms.find((x) => x.id === picked.id); return r ? { title: r.name, rows: [['Area', `${r.area_m2.toFixed(1)} m²`], ['Kind', r.outdoor ? 'Outdoor' : 'Room']] } : null; }
    if (picked.kind === 'wall') { const w = d.walls.find((x) => x.id === picked.id); return w ? { title: 'Wall', rows: [['Length', m(w.length_mm)], ['Thickness', m(w.thickness_mm)], ['Type', w.style.replace('_', ' ')]] } : null; }
    if (picked.kind === 'opening') { const o = d.openings.find((x) => x.id === picked.id); return o ? { title: o.kind[0].toUpperCase() + o.kind.slice(1), rows: [['Width', m(o.width_mm)]] } : null; }
    const o = d.objects.find((x) => x.id === picked.id);
    const src = objects.find((x) => x.id === picked.id);
    return o && src ? { title: o.label, rows: [['Size', `${m(src.width_mm)} × ${m(src.depth_mm)}`], ['Kind', o.kind.replace(/_/g, ' ')]] } : null;
  }, [picked, d, objects]);

  const exportPdf = async () => {
    try {
      const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
      const { createRoot } = await import('react-dom/client');
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-9999px;top:0;width:1100px;height:680px';
      document.body.appendChild(host);
      const root = createRoot(host);
      const ev = fitView(d, 1100 / 680);
      root.render(<div style={{ width: 1100, height: 680 }}><PlanSvg d={d} view={ev} picked={null} forExport /></div>);
      await new Promise((r) => setTimeout(r, 60));
      const svg = host.querySelector('svg');
      if (!svg) throw new Error('The plan could not be drawn.');
      svg.setAttribute('width', '1100'); svg.setAttribute('height', '680');
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(title, 10, 12);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      doc.text(`${storeyName(levels, level)} · ${d.total_area_m2.toFixed(1)} m² · ${d.rooms.length} spaces`, 10, 17);
      await doc.svg(svg, { x: 10, y: 20, width: 277, height: 171 });
      root.unmount(); host.remove();
      doc.save(`${title.replace(/[^\w-]+/g, '-').toLowerCase() || 'plan'}-${storeyName(levels, level).toLowerCase().replace(/\W+/g, '-')}.pdf`);
    } catch (e) {
      toast({ title: 'The plan could not be exported', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  if (!d.rooms.length && !d.walls.length) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Nothing is drawn on this storey yet.</div>;
  }

  return (
    <div ref={box} className="relative h-full w-full select-none overflow-hidden bg-[#faf9f6]" data-testid="plan-view-2d">
      <div className="h-full w-full cursor-grab touch-none active:cursor-grabbing" onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        <PlanSvg d={d} view={view} picked={picked} onPick={setPicked} />
      </div>

      <div className="pointer-events-none absolute left-3 top-12 w-52 rounded-lg border border-hairline bg-card/95 p-3 text-xs shadow-sm">
        <div className="mb-1.5 font-medium">{storeyName(levels, level)}</div>
        <div className="mb-2 text-muted-foreground">{d.total_area_m2.toFixed(1).replace('.', ',')} m² · {d.rooms.length} spaces</div>
        <ul className="space-y-1">
          {legend.map((l) => (
            <li key={l.key} className="flex items-center gap-2">
              <LegendSwatch k={l.key} />{l.label}
            </li>
          ))}
        </ul>
      </div>

      <div className="absolute right-3 top-3 flex items-center gap-1 rounded-lg border border-hairline bg-card/95 p-1 shadow-sm">
        {storeys.length > 1 && (
          <select aria-label="Storey" className="h-8 rounded-md bg-transparent px-2 text-xs" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
            {storeys.map((i) => <option key={i} value={i}>{storeyName(levels, i)}</option>)}
          </select>
        )}
        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom out" onClick={() => zoom(1.25)}><Minus className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom in" onClick={() => zoom(1 / 1.25)}><Plus className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Fit to screen" onClick={fit}><Maximize2 className="h-4 w-4" /></Button>
        <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-xs" onClick={() => void exportPdf()}><FileDown className="h-3.5 w-3.5" />PDF</Button>
      </div>

      {info && (
        <div className="absolute bottom-3 right-3 w-56 rounded-lg border border-hairline bg-card/95 p-3 text-xs shadow-sm">
          <div className="mb-1.5 text-sm font-medium">{info.title}</div>
          <dl className="space-y-0.5">{info.rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 text-[11px] text-muted-foreground">Drag to pan · scroll to zoom · click to inspect</div>
    </div>
  );
};

const storeyName = (levels: Array<{ level_index: number; name: string }>, i: number) => levels.find((l) => l.level_index === i)?.name || (i === 0 ? 'Ground floor' : `Storey ${i}`);

const LegendSwatch: React.FC<{ k: string }> = ({ k }) => {
  if (k.startsWith('wall:')) return <span className="inline-block h-2.5 w-6 rounded-[1px] ring-1 ring-white/40" style={{ background: WALL_FILL[k.slice(5) as WallStyle] }} />;
  if (k === 'window') return <span className="inline-block h-1.5 w-6" style={{ background: WINDOW }} />;
  if (k === 'door') return <span className="inline-block h-3 w-6 rounded-tr-full border-l-2 border-t border-[#8a8780]" style={{ borderLeftColor: INK }} />;
  if (k === 'opening') return <span className="inline-block h-2.5 w-6 border border-dashed border-[#8a8780]" />;
  return <span className="inline-block h-2.5 w-6 border" style={{ borderColor: OBJECT_STROKE, background: '#f2f1ed' }} />;
};

export default PlanView2D;
