import React, { useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Slider } from '@/components/core/ui/slider';

import { creativeStudioService } from '../services/creativeStudioService';
import { VIDEO_COVER_POINT } from '../videoScene';
import type { CreativeAssetView } from './CreativePlanView';

export const VideoCoverDialog: React.FC<{ asset: CreativeAssetView; onClose: () => void; onSaved: () => Promise<void> }> = ({ asset, onClose, onSaved }) => {
  const { toast } = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const [length, setLength] = useState(0);
  const [at, setAt] = useState(asset.cover_at ?? 0);
  const [busy, setBusy] = useState(false);

  const show = (t: number) => { setAt(t); if (video.current) video.current.currentTime = t; };
  const save = async () => {
    setBusy(true);
    try {
      await creativeStudioService.setVideoCover(asset.id, at);
      toast({ title: 'Cover saved', description: 'It is sent with the video when the post is published.' });
      await onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Cover not saved', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Cover Picture</DialogTitle>
          <DialogDescription>What people see before the video plays. Drag to the moment you want.</DialogDescription>
        </DialogHeader>
        <video
          ref={video} src={asset.output_url ?? ''} muted playsInline preload="auto" className="max-h-[55vh] w-full rounded-sm bg-surface-sunken object-contain"
          onLoadedMetadata={(e) => { const d = e.currentTarget.duration; setLength(d); show(asset.cover_at ?? d * VIDEO_COVER_POINT); }}
        />
        <Slider min={0} max={Math.max(0.1, length - 0.1)} step={0.1} value={[at]} disabled={!length} onValueChange={([v]) => show(v)} aria-label="Moment of the video" />
        <p className="text-xs text-muted-foreground tabular-nums">{at.toFixed(1)} of {length.toFixed(1)} seconds. No credits.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button onClick={() => void save()} disabled={busy || !length}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}Use This Picture</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
