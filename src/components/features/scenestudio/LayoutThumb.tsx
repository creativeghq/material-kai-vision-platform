import React from 'react';

import { FIXED_KINDS, type PlacedItem } from '@/lib/scene/roomLayout';
import { cn } from '@/lib/utils';

interface ThumbObject { id: string; kind: string; room_id?: string | null; x_mm: number; y_mm: number; rotation_deg: number; width_mm: number; depth_mm: number; removed_at?: string | null }

/** One room from above with its furniture where a saved layout puts it. */
export const LayoutThumb: React.FC<{ outline: Array<[number, number]>; roomId: string; objects: ThumbObject[]; layout: PlacedItem[] | null; className?: string }> = ({ outline, roomId, objects, layout, className }) => {
  if (outline.length < 3) return null;
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const [x, y, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  const pad = Math.max(w, h) * 0.04;
  const places = new Map(layout?.map((p) => [p.object_id, p]));
  return (
    <svg viewBox={`${x - pad} ${y - pad} ${w + pad * 2} ${h + pad * 2}`} className={cn('shrink-0 rounded-sm border border-hairline bg-surface-sunken', className)} aria-hidden="true">
      <polygon points={outline.map((p) => p.join(',')).join(' ')} className="fill-card stroke-muted-foreground" strokeWidth={pad / 2} />
      {objects.filter((o) => !o.removed_at && o.room_id === roomId).map((o) => {
        const at = places.get(o.id) ?? o;
        const tone = o.kind === 'rug' ? 'fill-muted-foreground/20' : FIXED_KINDS.has(o.kind) ? 'fill-muted-foreground/40' : 'fill-primary/70';
        return <rect key={o.id} x={at.x_mm - o.width_mm / 2} y={at.y_mm - o.depth_mm / 2} width={o.width_mm} height={o.depth_mm} transform={`rotate(${at.rotation_deg} ${at.x_mm} ${at.y_mm})`} className={tone} />;
      })}
    </svg>
  );
};
