/** Two pictures of the same view, one wiped over the other; the divider is a slider, so arrows, Page keys, Home and End move it. */
import React, { useRef, useState } from 'react';
import { ChevronsLeftRight } from 'lucide-react';

import { cn } from '@/lib/utils';

export interface BeforeAfterImage { src: string; alt: string; label: string }

export const BeforeAfterSlider: React.FC<{ before: BeforeAfterImage; after: BeforeAfterImage; className?: string; fit?: 'cover' | 'contain'; initial?: number }> = ({
  before, after, className, fit = 'cover', initial = 50,
}) => {
  const [pos, setPos] = useState(initial);
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const fromX = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    setPos(Math.min(100, Math.max(0, ((x - r.left) / Math.max(1, r.width)) * 100)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const to: Record<string, number> = { ArrowLeft: pos - 5, ArrowDown: pos - 5, ArrowRight: pos + 5, ArrowUp: pos + 5, PageDown: pos - 20, PageUp: pos + 20, Home: 0, End: 100 };
    if (!(e.key in to)) return;
    e.preventDefault();
    setPos(Math.min(100, Math.max(0, to[e.key])));
  };
  const img = cn('pointer-events-none absolute inset-0 h-full w-full select-none bg-surface-sunken', fit === 'cover' ? 'object-cover' : 'object-contain');
  const tag = 'pointer-events-none absolute top-2 rounded-sm border border-hairline bg-card px-2 py-1 text-xs font-medium text-foreground';
  return (
    <div ref={box} className={cn('relative select-none overflow-hidden touch-pan-y', className)}
      onPointerDown={(e) => { box.current?.setPointerCapture?.(e.pointerId); handle.current?.focus({ preventScroll: true }); fromX(e.clientX); }}
      onPointerMove={(e) => { if (box.current?.hasPointerCapture?.(e.pointerId)) fromX(e.clientX); }}>
      <img src={after.src} alt={after.alt} draggable={false} className={img} />
      <img src={before.src} alt={before.alt} draggable={false} className={img} style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
      <span className={cn(tag, 'left-2', pos < 12 && 'opacity-0')}>{before.label}</span>
      <span className={cn(tag, 'right-2', pos > 88 && 'opacity-0')}>{after.label}</span>
      <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" style={{ left: `${pos}%` }} />
      <div ref={handle} role="slider" tabIndex={0} aria-label={`${before.label} and ${after.label}`} aria-orientation="horizontal"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)} aria-valuetext={`${Math.round(pos)}% ${before.label.toLowerCase()}`}
        onKeyDown={onKey}
        className="absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 border-primary bg-card text-primary shadow-overlay focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        style={{ left: `${pos}%` }}>
        <ChevronsLeftRight className="h-5 w-5" />
      </div>
    </div>
  );
};
