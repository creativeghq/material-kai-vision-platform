import React, { useEffect, useState } from 'react';
import { Check, Loader2, TextQuote, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { formatNumber } from '@/utils/decimal';

import { creativeStudioService, type VideoOpeningResult } from '../services/creativeStudioService';
import type { VideoOpening } from '../videoCoach';
import { VIDEO_TEMPO_RATES, cleanVideoCopy, cleanVideoExtras, cleanVideoSettings, paceVideoScene, videoDuration, videoOpeningAt } from '../videoScene';
import { VideoScenePreview } from './VideoScenePreview';
import { useVideoAsset, type VideoAssetProps } from './useVideoAsset';

const LANDED = 1.2;

/** Competing first lines, each on the video's own first picture: take one, or two as two posts. */
export const VideoOpeningsDialog: React.FC<VideoAssetProps> = (props) => {
  const { workspaceId, asset, onClose, onSaved } = props;
  const { toast } = useToast();
  const loaded = useVideoAsset(props);
  const now = asset.layout?.headline ?? '';
  const [lines, setLines] = useState<VideoOpening[]>(asset.openings?.lines ?? []);
  const [chosen, setChosen] = useState<string[]>([]);
  const [misfits, setMisfits] = useState<Record<string, string | null>>({});
  const [results, setResults] = useState<VideoOpeningResult[]>([]);
  const [busy, setBusy] = useState<'writing' | 'making' | null>(null);

  useEffect(() => {
    let live = true;
    creativeStudioService.openingResults(workspaceId).then((r) => { if (live) setResults(r); })
      .catch((e: Error) => { if (live) toast({ title: 'Earlier results not loaded', description: e.message, variant: 'destructive' }); });
    return () => { live = false; };
  }, [workspaceId, toast]);

  if (!loaded) return null;
  const { template } = loaded;
  const photos = loaded.photos.slice(0, template.photos_max).map((p) => loaded.shown[p]).filter(Boolean);
  const settings = cleanVideoSettings(asset.layout, template.default_style, template.default_music);
  const copy = cleanVideoCopy(asset.layout);
  const tempo = VIDEO_TEMPO_RATES[settings.tempo];
  const planned = asset.status === 'planned';
  const second = videoOpeningAt(template.scene) ?? 0;
  const options = [{ text: now, why: '' }, ...lines.filter((l) => l.text !== now)];
  const fresh = chosen.filter((l) => l !== now);

  const posterFor = (headline: string) => {
    const paced = paceVideoScene(template.scene, { ...copy, headline }, tempo, photos.length);
    return Math.min(0.95, ((videoOpeningAt(paced) ?? 0) / tempo + LANDED) / videoDuration(paced, tempo));
  };
  const past = (line: string) => results.find((r) => r.headline === line && r.against_usual != null);
  const toggle = (line: string, on: boolean) => setChosen((c) => (on ? [...c, line].slice(-2) : c.filter((l) => l !== line)));

  const write = async () => {
    setBusy('writing');
    try {
      setLines((await creativeStudioService.writeOpenings(asset.id)).lines);
      setChosen([]);
      await onSaved();
    } catch (e) {
      toast({ title: 'Lines not written', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(null); }
  };
  const make = async () => {
    setBusy('making');
    try {
      const { started } = await creativeStudioService.useOpenings(asset.id, chosen);
      toast(planned
        ? { title: 'First line saved', description: chosen.length > 1 ? 'The plan now has two videos. Approve it when you are ready.' : 'The plan uses it when you approve.' }
        : { title: started > 1 ? 'Two videos started' : 'Video started', description: chosen.length > 1 ? 'Each gets its own draft post. Publish them on different days and compare the views here.' : 'It takes about a minute and replaces the one on the draft post.' });
      await onSaved();
      onClose();
    } catch (e) {
      toast({ title: planned ? 'Not saved' : 'Not started', description: (e as Error).message, variant: 'destructive' });
      await onSaved();
    } finally { setBusy(null); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>First Lines</DialogTitle>
          <DialogDescription>
            The first words decide whether people keep watching. Choose one, or two to make two videos and see which gets more views.
            {second > 3 && ` This design shows its first line at second ${Math.round(second)}; a design that opens with words may hold people better.`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 items-start gap-4 md:grid-cols-4">
          {options.map(({ text, why }) => {
            const result = past(text);
            return (
              <label key={text} className="block space-y-2">
                <VideoScenePreview
                  scene={template.scene} settings={settings} copy={{ ...copy, headline: text }} photos={photos} extras={{ ...cleanVideoExtras(asset.layout), speech: null }}
                  brand={loaded.brand} ratio={asset.aspect_ratio ?? '9:16'} playing={false} poster={posterFor(text)}
                  onProblem={(p) => setMisfits((m) => ({ ...m, [text]: p }))}
                />
                <span className="flex items-start gap-2 text-sm">
                  <Checkbox className="mt-0.5" checked={chosen.includes(text)} disabled={Boolean(busy) || (text !== now && Boolean(misfits[text]))} onCheckedChange={(on) => toggle(text, on === true)} />
                  <span>{text}</span>
                </span>
                {text === now ? <span className="block text-xs text-muted-foreground">The line it has now.</span> : why && <span className="block text-xs text-muted-foreground">{why}</span>}
                {result && <span className="block text-xs text-muted-foreground tabular-nums">{formatNumber(result.against_usual)} times your usual views</span>}
                {text !== now && misfits[text] && <span className="block text-xs text-destructive">{misfits[text]}</span>}
              </label>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={Boolean(busy)}><X />Cancel</Button>
          <Button variant={lines.length ? 'outline' : 'default'} onClick={() => void write()} disabled={Boolean(busy)}>
            {busy === 'writing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <TextQuote className="h-4 w-4" />}{lines.length ? 'Write New Ones' : 'Write Three Lines'}
          </Button>
          {lines.length > 0 && (
            <Button onClick={() => void make()} disabled={Boolean(busy) || !fresh.length}>
              {busy === 'making' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {chosen.length > 1 ? (planned ? 'Use Both' : 'Make Both') : planned ? 'Use This Line' : 'Make the Video'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
