import React, { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Upload, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { countOf } from '@/utils/countOf';

import { VIDEO_MAX_PHOTOS, isVideoClip } from '../videoScene';

export interface VideoPhotoPicker {
  choices: string[];
  shown: Record<string, string>;
  upload: (file: File) => Promise<string>;
}

const Thumb: React.FC<{ src: string; className: string }> = ({ src, className }) => (isVideoClip(src)
  ? <video src={src} className={className} muted preload="metadata" />
  : <img src={src} alt="" className={className} loading="lazy" />);

export const VideoPhotosField: React.FC<{
  photos: string[]; min: number; max: number; picker: VideoPhotoPicker;
  onChange: (photos: string[]) => void; onUploaded: (ref: string) => void;
}> = ({ photos, min, max, picker, onChange, onUploaded }) => {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const room = photos.length < Math.min(max, VIDEO_MAX_PHOTOS);
  const others = picker.choices.filter((c) => !photos.includes(c) && picker.shown[c]);
  const move = (from: number, to: number) => {
    const next = [...photos];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  /** With no room left, a new photo takes the last place. */
  const add = (ref: string) => onChange(room ? [...photos, ref] : [...photos.slice(0, -1), ref]);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const ref = await picker.upload(file);
      onUploaded(ref);
      add(ref);
    } catch (e) {
      toast({ title: 'Photo not uploaded', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <ol className="space-y-1">
        {photos.map((p, i) => (
          <li key={p} className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-4 tabular-nums">{i + 1}</span>
            <Thumb src={picker.shown[p] ?? p} className="h-12 w-12 rounded-sm border border-hairline object-cover" />
            <span className="flex-1">{isVideoClip(p) ? 'Clip' : i === 0 ? 'First photo' : ''}</span>
            <Button type="button" size="icon" variant="ghost" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move photo ${i + 1} up`}><ArrowUp className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" disabled={i === photos.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move photo ${i + 1} down`}><ArrowDown className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" onClick={() => onChange(photos.filter((x) => x !== p))} aria-label={`Remove photo ${i + 1}`}><X className="h-4 w-4" /></Button>
          </li>
        ))}
      </ol>
      {others.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{room ? 'Click a photo to add it.' : 'Click a photo to put it in the last place.'}</p>
          <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
            {others.map((c) => (
              <button key={c} type="button" onClick={() => add(c)} aria-label="Add this photo" className="rounded-sm border border-hairline hover:border-primary">
                <Thumb src={picker.shown[c]} className="h-14 w-14 rounded-sm object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }}
        />
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Upload a photo or clip
        </Button>
        <span className="text-xs text-muted-foreground">{min === max ? `This design shows ${countOf(max, 'photo')}.` : `This design shows ${min} to ${max} photos.`}</span>
      </div>
    </div>
  );
};
