/** Play, pause and drag the guided walk; its stops are the timeline's own captions. */
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { WalkStop } from '@/lib/scene/walkthroughTimeline';

export interface WalkScrubberHandle { set(p: number, caption: string): void }

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const LABEL_PX = 76;

export const stopIndex = (stops: WalkStop[], p: number) => {
  let i = 0;
  for (let k = 0; k < stops.length; k++) if (stops[k].at <= p + 1e-6) i = k;
  return i;
};

export const WalkScrubber = forwardRef<WalkScrubberHandle, {
  stops: WalkStop[]; playing: boolean; onTogglePlay(): void; onSeek(p: number): void; onScrub(): void; className?: string;
}>(({ stops, playing, onTogglePlay, onSeek, onScrub, className }, ref) => {
  const track = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLSpanElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const at = useRef(0);
  const [width, setWidth] = useState(0);

  useImperativeHandle(ref, () => ({
    set(p, text) {
      at.current = p;
      const pct = `${(p * 100).toFixed(2)}%`;
      if (fill.current) fill.current.style.width = pct;
      if (thumb.current) thumb.current.style.left = pct;
      if (caption.current) caption.current.textContent = text;
      if (count.current) count.current.textContent = `${stopIndex(stops, p) + 1} of ${stops.length}`;
      const el = track.current;
      if (el) { el.setAttribute('aria-valuenow', String(Math.round(p * 100))); el.setAttribute('aria-valuetext', `${text}, ${Math.round(p * 100)}%`); }
    },
  }), [stops]);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fromX = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / Math.max(1, r.width)));
  };
  const onDown = (e: React.PointerEvent) => {
    onScrub();
    track.current?.setPointerCapture?.(e.pointerId);
    track.current?.focus({ preventScroll: true });
    onSeek(fromX(e.clientX));
  };
  const onMove = (e: React.PointerEvent) => { if (track.current?.hasPointerCapture?.(e.pointerId)) onSeek(fromX(e.clientX)); };
  const onKey = (e: React.KeyboardEvent) => {
    const p = at.current;
    const i = stopIndex(stops, p);
    const to: Record<string, number | undefined> = {
      ArrowRight: p + 0.02, ArrowUp: p + 0.02, ArrowLeft: p - 0.02, ArrowDown: p - 0.02,
      PageDown: stops[i + 1]?.to ?? 1, PageUp: stops[p - stops[i].to > 0.01 ? i : Math.max(0, i - 1)].to, Home: 0, End: 1,
    };
    if (e.key === ' ') { e.preventDefault(); onTogglePlay(); return; }
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onScrub();
    onSeek(Math.min(1, Math.max(0, next)));
  };

  return (
    <div data-walk-scrubber className={cn('pointer-events-auto flex items-center gap-3 rounded-md border border-hairline bg-card/95 p-2 shadow-overlay', className)}>
      <button type="button" onClick={onTogglePlay} aria-label={playing ? 'Pause Guided Walk' : 'Play Guided Walk'} aria-keyshortcuts="Space"
        className={cn('inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground transition-colors hover:bg-primary/90', FOCUS)}>
        {playing ? <Pause className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <span ref={caption} aria-live="polite" className="truncate font-semibold text-foreground" />
          <span ref={count} className="shrink-0 tabular-nums text-muted-foreground" />
        </div>
        <div className="relative mt-1 pb-5">
          <div ref={track} role="slider" tabIndex={0} aria-label="Guided Walk" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}
            aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown Home End Space"
            onPointerDown={onDown} onPointerMove={onMove} onKeyDown={onKey}
            className={cn('relative flex h-6 cursor-pointer touch-none items-center rounded-sm', FOCUS)}>
            <div className="h-1 w-full overflow-hidden rounded-xs bg-hairline">
              <div ref={fill} className="h-full w-0 bg-[hsl(var(--accent-text))]" />
            </div>
            <div ref={thumb} aria-hidden className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-[hsl(var(--accent-text))] shadow-overlay" style={{ left: 0 }} />
          </div>
          {stops.map((s, i) => {
            const room = (stops[i + 1]?.at ?? 1) - s.at;
            const shows = width > 0 && room * width >= LABEL_PX;
            return (
              <button key={`${i}-${s.label}`} type="button" title={s.label} aria-label={`Go to ${s.label}`}
                onClick={() => { onScrub(); onSeek(s.to); }}
                className={cn('group absolute top-6 flex h-5 -translate-x-px items-start', FOCUS)} style={{ left: `${s.at * 100}%` }}>
                <span aria-hidden className="mt-[-14px] block h-2.5 w-0.5 bg-muted-foreground/60" />
                <span style={shows ? { maxWidth: room * width - 10 } : undefined} className={cn('ml-1 truncate text-[11px] leading-5 text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground',
                  !shows && 'sr-only group-hover:not-sr-only group-hover:absolute group-hover:left-0 group-hover:top-0 group-hover:rounded-sm group-hover:bg-card group-hover:px-1.5 group-hover:shadow-overlay')}>
                  {s.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
WalkScrubber.displayName = 'WalkScrubber';
