/** The client tour's way into the 360° views: one button, shown only while at least one view has a current panorama. */
import React, { Suspense, lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Orbit } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { PanoramaStop, SightPlan } from '@/lib/scene/panorama';

const PanoramaViewer = lazy(() => import('@/components/features/scenestudio/PanoramaViewer'));

export const PanoramaEntry: React.FC<{ views: PanoramaStop[]; viewId?: string; sight: SightPlan; root: React.RefObject<HTMLElement>; title: string; className?: string }> = ({ views, viewId, sight, root, title, className }) => {
  const stops = views.filter((v) => v.panorama);
  const [open, setOpen] = useState<string | null>(null);
  if (!stops.length) return null;
  const start = stops.find((s) => s.id === viewId) ?? stops[0];
  return (
    <>
      <button type="button" aria-label="360° View" title="360° View" onClick={() => setOpen(start.id)}
        className={cn('inline-flex h-10 items-center gap-1.5 rounded-sm px-3 text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-[18px] [&_svg]:w-[18px]', className)}>
        <Orbit /><span>360°</span>
      </button>
      {open && root.current && createPortal(
        <Suspense fallback={<div className="absolute inset-0 z-20 flex items-center justify-center bg-neutral-950"><Loader2 className="h-6 w-6 animate-spin text-neutral-300" /></div>}>
          <PanoramaViewer stops={stops} startId={open} sight={sight} title={title} onClose={() => setOpen(null)} />
        </Suspense>,
        root.current,
      )}
    </>
  );
};
