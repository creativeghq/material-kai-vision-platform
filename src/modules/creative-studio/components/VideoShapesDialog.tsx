import React, { useState } from 'react';
import { Loader2, RectangleVertical, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { countOf } from '@/utils/countOf';

import { CREATIVE_ASPECT_LABELS, CREATIVE_ASPECT_RATIOS, type CreativeAspectRatio } from '../creativeVocabulary';
import { creativeStudioService } from '../services/creativeStudioService';
import { cleanVideoModel } from '../videoModel';
import { cleanVideoCopy, cleanVideoSettings } from '../videoScene';
import { VideoScenePreview } from './VideoScenePreview';
import { useVideoAsset, type VideoAssetProps } from './useVideoAsset';

export const VideoShapesDialog: React.FC<VideoAssetProps> = (props) => {
  const { asset, onClose, onSaved } = props;
  const { toast } = useToast();
  const loaded = useVideoAsset(props);
  const others = CREATIVE_ASPECT_RATIOS.filter((r) => r !== (asset.aspect_ratio ?? '9:16'));
  const [chosen, setChosen] = useState<CreativeAspectRatio[]>(others.filter((r) => r !== '4:5'));
  const [misfits, setMisfits] = useState<Partial<Record<CreativeAspectRatio, string | null>>>({});
  const [busy, setBusy] = useState(false);
  if (!loaded) return null;
  const { template } = loaded;
  const photos = loaded.photos.slice(0, template.photos_max).map((p) => loaded.shown[p]).filter(Boolean);
  const settings = cleanVideoSettings(asset.layout, template.default_style, template.default_music);
  const ready = chosen.filter((r) => !misfits[r]);

  const make = async () => {
    setBusy(true);
    try {
      const { problems } = await creativeStudioService.makeVideoShapes(asset.id, ready);
      toast(problems.length
        ? { title: 'Some shapes were not started', description: problems.join(' '), variant: 'destructive' }
        : { title: `${countOf(ready.length, 'video')} started`, description: 'They appear in this plan in about a minute.' });
      await onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Not started', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Other Shapes</DialogTitle>
          <DialogDescription>The same video for other places: square and portrait for feeds, wide for YouTube and websites. Your draft post keeps its own.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
          {others.map((ratio) => (
            <label key={ratio} className="space-y-2">
              <VideoScenePreview
                scene={template.scene} settings={settings} copy={cleanVideoCopy(asset.layout)} photos={photos} model={cleanVideoModel(asset.layout?.model)} brand={loaded.brand} ratio={ratio} playing={false}
                onProblem={(p) => setMisfits((m) => ({ ...m, [ratio]: p }))}
              />
              <span className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={chosen.includes(ratio)} disabled={Boolean(misfits[ratio])}
                  onCheckedChange={(on) => setChosen((c) => (on ? [...c, ratio] : c.filter((r) => r !== ratio)))}
                />
                {CREATIVE_ASPECT_LABELS[ratio]}
              </span>
              {misfits[ratio] && <span className="block text-xs text-destructive">{misfits[ratio]}</span>}
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button onClick={() => void make()} disabled={busy || !ready.length}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RectangleVertical className="h-4 w-4" />}Make {countOf(ready.length, 'video')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
