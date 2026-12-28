import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Play, Square, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Slider } from '@/components/core/ui/slider';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import { countOf } from '@/utils/countOf';

import type { CreativeAspectRatio } from '../creativeVocabulary';
import type { VideoTemplate, VideoTrack } from '../services/creativeStudioService';
import {
  VIDEO_COPY_LABELS, VIDEO_COPY_LIMITS, VIDEO_DETAILS_MAX, VIDEO_DETAIL_CHARS, VIDEO_MUSIC_NONE, VIDEO_STYLES, VIDEO_STYLE_LABELS, VIDEO_TEMPOS, VIDEO_TEMPO_LABELS,
  VIDEO_TEMPO_RATES, cleanVideoCopy, missingVideoCopy, paceVideoScene, videoDetailsProblem, videoDuration, videoFields, videoLengthProblem, videoNeedsFootage, videoNeedsMap, type VideoCopy, type VideoExtras, type VideoFocus, type VideoSettings, type VideoStyle, type VideoTempo,
} from '../videoScene';
import { VideoPhotosField, type VideoPhotoPicker } from './VideoPhotosField';
import { VideoScenePreview, type VideoBrand } from './VideoScenePreview';

export interface VideoDraft { copy: VideoCopy; settings: VideoSettings; name: string; photos?: string[]; focus?: VideoFocus }

export const VideoTemplateDialog: React.FC<{
  template: VideoTemplate;
  initial: VideoDraft;
  photos: string[];
  /** Lets the photos be changed; `photos` are then the references a video keeps. */
  picker?: VideoPhotoPicker;
  extras?: VideoExtras;
  brand: VideoBrand;
  ratio?: CreativeAspectRatio;
  /** `library` names and keeps a copy; `asset` renders one video of a plan again. */
  mode: 'library' | 'asset';
  submitLabel: string;
  tracks: VideoTrack[];
  onClose: () => void;
  onSubmit: (draft: VideoDraft) => Promise<void>;
}> = ({ template, initial, photos: given, picker, extras, brand, ratio, mode, submitLabel, tracks, onClose, onSubmit }) => {
  const { toast } = useToast();
  const [copy, setCopy] = useState<VideoCopy>(initial.copy);
  const [details, setDetails] = useState((initial.copy.details ?? []).join('\n'));
  const [chosen, setChosen] = useState(given);
  const [uploaded, setUploaded] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<VideoSettings>(initial.settings);
  const [name, setName] = useState(initial.name);
  const [focus, setFocus] = useState(extras?.focus ?? null);
  const [playing, setPlaying] = useState(false);
  const [misfit, setMisfit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);

  useEffect(() => { setPlaying(false); }, [settings.style, settings.tempo, settings.music]);

  const photos = useMemo(() => (picker ? chosen.map((p) => uploaded[p] ?? picker.shown[p]).filter(Boolean) : given), [picker, chosen, uploaded, given]);
  const tooFew = photos.length < template.photos_min ? `This design needs ${countOf(template.photos_min, 'photo')}.` : null;
  const fields = videoFields(template.scene);
  const words = cleanVideoCopy({ ...copy, details: details.split('\n') });
  const missing = missingVideoCopy(template.required, words);
  const optional = (f: string) => !template.required.includes(f);
  const tempo = VIDEO_TEMPO_RATES[settings.tempo];
  const paced = paceVideoScene(template.scene, words, tempo, photos.length);
  const living = mode === 'asset' && videoNeedsFootage(template.scene);
  const newMap = mode === 'asset' && videoNeedsMap(template.scene) && words.subhead !== extras?.map?.address;
  const problem = tooFew ?? videoDetailsProblem(template.scene, words) ?? videoLengthProblem(paced, tempo) ?? misfit;
  const blocked = busy || (mode === 'library' ? !name.trim() : missing.length > 0 || Boolean(problem));

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({ copy: words, settings, name: name.trim(), ...(picker ? { photos: chosen } : {}), ...(focus ? { focus } : {}) });
      onClose();
    } catch (e) {
      toast({ title: 'Not saved', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{mode === 'asset' ? 'Edit Video' : template.name}</DialogTitle>
          <DialogDescription>
            {template.description} Logo, colours and font come from the{' '}
            <Link className="text-primary underline" to="/creative-studio?tab=brand-kit">Brand Kit</Link>.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_minmax(0,18rem)]">
          <div className="space-y-4">
            {mode === 'library' && (
              <FormSection title="Your Copy" description="The name, movement, sound and button are saved. The words below only change this preview.">
                <FormField label="Name"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></FormField>
              </FormSection>
            )}
            {picker && template.photos_max > 0 && (
              <FormSection title="Photos">
                <VideoPhotosField
                  photos={chosen} min={template.photos_min} max={template.photos_max} onChange={setChosen}
                  picker={{ ...picker, choices: [...picker.choices, ...Object.keys(uploaded)], shown: { ...picker.shown, ...uploaded } }}
                  onUploaded={(ref) => setUploaded((u) => ({ ...u, [ref]: ref }))}
                />
              </FormSection>
            )}
            {living && (
              <FormSection title="Moving Area" description="Only this area moves; the rest of the photo stays still. A new photo needs a new moving clip, which adds its credits.">
                <FormGrid>
                  {([['x', 'Left to Right'], ['y', 'Top to Bottom']] as const).map(([axis, label]) => (
                    <FormField key={axis} label={label}>
                      <Slider aria-label={label} min={0} max={100} step={1} value={[Math.round((focus?.[axis] ?? 0.5) * 100)]} onValueChange={([v]) => setFocus((f) => ({ x: 0.5, y: 0.5, ...f, [axis]: v / 100 }))} />
                    </FormField>
                  ))}
                </FormGrid>
              </FormSection>
            )}
            <FormSection title="Movement and Sound">
              <FormGrid>
                <FormField label="Style">
                  <Select value={settings.style} onValueChange={(v) => setSettings((s) => ({ ...s, style: v as VideoStyle }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{VIDEO_STYLES.map((v) => <SelectItem key={v} value={v}>{VIDEO_STYLE_LABELS[v]}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                <FormField label="Speed">
                  <Select value={settings.tempo} onValueChange={(v) => setSettings((s) => ({ ...s, tempo: v as VideoTempo }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{VIDEO_TEMPOS.map((v) => <SelectItem key={v} value={v}>{VIDEO_TEMPO_LABELS[v]}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                <FormField label="Music">
                  <Select value={settings.music} onValueChange={(v) => setSettings((s) => ({ ...s, music: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={VIDEO_MUSIC_NONE}>No Music</SelectItem>
                      {[...new Set(tracks.map((t) => t.mood))].map((mood) => (
                        <SelectGroup key={mood}>
                          <SelectLabel>{mood}</SelectLabel>
                          {tracks.filter((t) => t.mood === mood).map((t) => <SelectItem key={t.slug} value={t.slug}>{t.title}</SelectItem>)}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Sound Effects">
                  <div className="flex h-9 items-center">
                    <Switch checked={settings.sound} onCheckedChange={(v) => setSettings((s) => ({ ...s, sound: v }))} aria-label="Sound effects" />
                  </div>
                </FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Words">
              <FormGrid>
                {fields.copy.map((f) => (
                  <FormField key={f} label={VIDEO_COPY_LABELS[f]} optional={optional(f)}>
                    <Input value={copy[f] ?? ''} maxLength={VIDEO_COPY_LIMITS[f]} onChange={(e) => setCopy((c) => ({ ...c, [f]: e.target.value }))} />
                  </FormField>
                ))}
              </FormGrid>
              {fields.details && (
                <FormField label={VIDEO_COPY_LABELS.details} optional={optional('details')} hint={`One per line, up to ${VIDEO_DETAILS_MAX} lines of ${VIDEO_DETAIL_CHARS} characters.`}>
                  <Textarea rows={4} value={details} onChange={(e) => setDetails(e.target.value)} />
                </FormField>
              )}
            </FormSection>
          </div>
          <div className="space-y-2">
            <VideoScenePreview
              scene={template.scene} settings={settings} copy={words} photos={photos} extras={{ ...extras, focus }} brand={brand} ratio={ratio}
              playing={playing} audible onEnd={stop} onProblem={setMisfit}
            />
            <p className={problem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} role={problem ? 'alert' : undefined}>
              {problem ?? `${Math.round(videoDuration(paced, tempo))} seconds, timed so every line can be read.`}
            </p>
            {newMap && <p className="text-xs text-muted-foreground">The map is drawn again for the new address when the video is made.</p>}
            <Button variant="outline" size="sm" className="w-full" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Square className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}{playing ? 'Stop' : 'Play with sound'}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button onClick={() => void submit()} disabled={blocked}>
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
