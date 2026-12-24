/** The corner plan while touring: the storey you are on, where you stand and which way you look; a room on it is a way to go there. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Map as MapIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { levelAt } from '@/lib/scene/levels';
import { insetLevel, insetMarker, insideBox } from '@/lib/scene/planInset';
import { planBounds, planFrame, polygonCentroid } from '@/lib/scene/sceneGeometry';
import type { Explore } from '@/components/features/scenestudio/WalkthroughExplore';

const CONE = 'M0 0 L1500 -900 A1750 1750 0 0 1 1500 900 Z';

export const PlanInset: React.FC<{ explore: Explore; open: boolean; onToggle(): void; className?: string }> = ({ explore, open, onToggle, className }) => {
  const { plan: { rooms, walls, levels }, room, go } = explore;
  const frame = useMemo(() => planFrame(planBounds(rooms, walls)), [rooms, walls]);
  const [live, setLive] = useState<{ roomId: string | null; level: number | null }>({ roomId: null, level: null });
  const level = live.level ?? room?.level_index ?? levels.reduce((lo, l) => (l.elevation_mm < levelAt(levels, lo).elevation_mm ? l.level_index : lo), 0);
  const storey = useMemo(() => insetLevel(rooms, walls, level), [rooms, walls, level]);
  const marker = useRef<SVGGElement>(null);
  const lookRef = useRef(explore.look);
  lookRef.current = explore.look;

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const at = lookRef.current();
      const g = marker.current;
      if (!at || !g) return;
      const m = insetMarker(at.position, [at.facing[0], at.facing[2]], rooms, levels, frame);
      const seen = insideBox(m, storey.box) && (m.level === null || m.level === storey.level);
      g.style.display = seen ? '' : 'none';
      if (seen) g.setAttribute('transform', `translate(${m.x} ${m.y}) rotate(${m.deg})`);
      setLive((prev) => (prev.roomId === m.roomId && (m.level === null || prev.level === m.level) ? prev
        : { roomId: m.roomId, level: m.level ?? prev.level }));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, rooms, levels, frame, storey]);

  const { box } = storey;
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const unit = Math.max(w, h) / 100;
  const here = live.roomId ?? room?.id ?? null;
  const name = levels.length > 1 ? levelAt(levels, level).name : 'Plan';

  return (
    <section aria-label="Mini Plan" className={cn('pointer-events-auto rounded-md border border-hairline bg-card/95 shadow-overlay', className)}>
      <button type="button" aria-expanded={open} onClick={onToggle} aria-keyshortcuts="M"
        className="flex h-9 w-full items-center gap-2 rounded-sm px-2.5 text-xs font-semibold text-foreground hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <MapIcon className="h-4 w-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform motion-reduce:transition-none', !open && '-rotate-90')} />
      </button>
      {open && (
        <svg viewBox={`${box.minX} ${box.minY} ${w} ${h}`} className="block w-full border-t border-hairline" style={{ aspectRatio: `${w} / ${h}`, maxHeight: '11rem' }}
          role="group" aria-label={`Rooms on the ${name}`}>
          {storey.rooms.map((r) => {
            const [cx, cy] = polygonCentroid(r.outline);
            const on = r.id === here;
            return (
              <g key={r.id} role="button" tabIndex={0} aria-label={`Go to ${r.name}`} aria-current={on ? 'location' : undefined}
                className="cursor-pointer outline-none [&:focus-visible>polygon]:stroke-ring"
                onClick={() => go({ type: 'room', id: r.id })}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go({ type: 'room', id: r.id }); } }}>
                <title>{r.name}</title>
                <polygon points={r.outline.map((p) => p.join(',')).join(' ')} strokeWidth={unit * 0.6}
                  className={cn('transition-colors', on ? 'fill-primary/25 stroke-primary' : r.outdoor_kind ? 'fill-muted/40 stroke-hairline hover:fill-primary/10' : 'fill-surface-sunken stroke-hairline hover:fill-primary/10')} />
                {w < 40000 && <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 4.2} className="pointer-events-none fill-muted-foreground">{r.name.length > 14 ? `${r.name.slice(0, 13)}…` : r.name}</text>}
              </g>
            );
          })}
          {storey.walls.map((wl) => (
            <line key={wl.id} x1={wl.x1_mm} y1={wl.y1_mm} x2={wl.x2_mm} y2={wl.y2_mm} strokeWidth={Math.max(wl.thickness_mm, unit * 0.8)} strokeLinecap="square" className="pointer-events-none stroke-foreground/70" />
          ))}
          <g ref={marker} style={{ display: 'none' }} className="pointer-events-none" aria-hidden>
            <g transform={`scale(${unit / 140})`}>
              <path d={CONE} className="fill-primary/30" />
              <circle r={330} className="fill-primary stroke-card" strokeWidth={110} />
            </g>
          </g>
        </svg>
      )}
    </section>
  );
};
