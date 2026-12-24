/** The design's finished pictures for the client; one rendered from the camera of the room's own photo opens as a before/after. */
import React, { useMemo, useState } from 'react';
import { Images } from 'lucide-react';

import { BeforeAfterSlider } from '@/components/core/ui/before-after-slider';
import { cn } from '@/lib/utils';
import { galleryShots } from '@/lib/scene/clientGallery';
import { currentRenders, payloadLevels, type WalkthroughPayload } from '@/components/features/scenestudio/ScrollWalkthrough';

export const ClientGallery: React.FC<{ data: WalkthroughPayload }> = ({ data }) => {
  const shots = useMemo(() => galleryShots(currentRenders(data), data.rooms, data.walls, payloadLevels(data), data.source_photo_url ?? null), [data]);
  const [at, setAt] = useState(0);
  if (!shots.length) return null;
  const shot = shots[Math.min(at, shots.length - 1)];
  const pairs = shots.filter((s) => s.before).length;
  return (
    <section aria-labelledby="client-gallery">
      <h2 id="client-gallery" className="mb-1 flex items-center gap-2 text-lg font-semibold"><Images className="h-5 w-5 text-primary" /> Gallery</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {pairs ? 'The finished design. Where a picture was made from your own photo, drag the divider to compare.' : 'The finished design, room by room.'}
      </p>
      <div className="overflow-hidden rounded-md border border-hairline bg-card">
        {shot.before ? (
          <BeforeAfterSlider key={shot.url} className="aspect-[4/3] w-full sm:aspect-video" fit="contain"
            before={{ src: shot.before, alt: `Your photo of the ${shot.name}`, label: 'Before' }}
            after={{ src: shot.url, alt: `The ${shot.name}, finished`, label: 'After' }} />
        ) : (
          <img src={shot.url} alt={`The ${shot.name}, finished`} className="aspect-[4/3] w-full bg-surface-sunken object-contain sm:aspect-video" />
        )}
        <div className="flex items-center justify-between gap-3 border-t border-hairline bg-surface-sunken px-4 py-2 text-sm">
          <span className="truncate font-medium">{shot.name}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{Math.min(at, shots.length - 1) + 1} of {shots.length}</span>
        </div>
      </div>
      {shots.length > 1 && (
        <ul aria-label="Pictures" className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
          {shots.map((s, i) => (
            <li key={s.url}>
              <button type="button" aria-pressed={i === at} aria-label={`${s.name}${s.before ? ', before and after' : ''}`} onClick={() => setAt(i)}
                className={cn('relative block aspect-[4/3] w-full overflow-hidden rounded-sm border bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  i === at ? 'border-primary ring-1 ring-primary' : 'border-hairline hover:border-primary/60')}>
                <img src={s.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                {s.before && <span className="absolute bottom-1 left-1 rounded-xs border border-hairline bg-card px-1.5 py-0.5 text-[11px] font-medium text-foreground">Before / After</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default ClientGallery;
