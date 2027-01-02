import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Play, Square, Volume2, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Slider } from '@/components/core/ui/slider';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import { HubSegmented } from '@/components/core/hub';
import { brandPageUrl } from '@/utils/brandPage';
import { countOf } from '@/utils/countOf';

import type { CreativeAspectRatio } from '../creativeVocabulary';
import type { VideoTemplate, VideoTrack, VideoVoiceRow } from '../services/creativeStudioService';
import {
  VIDEO_COPY_LABELS, VIDEO_COPY_LIMITS, VIDEO_DETAILS_MAX, VIDEO_DETAIL_CHARS, VIDEO_MUSIC_NONE, VIDEO_STYLES, VIDEO_STYLE_LABELS, VIDEO_TEMPOS, VIDEO_TEMPO_LABELS,
  VIDEO_TEMPO_RATES, cleanVideoCopy, missingVideoCopy, paceVideoScene, videoDetailsProblem, videoDuration, videoFields, videoLengthProblem, videoNeedsFootage, videoNeedsMap, type VideoCopy, type VideoExtras, type VideoFocus, type VideoSettings, type VideoStyle, type VideoTempo,
  VIDEO_FOOTAGE, VIDEO_FOOTAGE_CREDITS, VIDEO_FOOTAGE_LABELS, videoTakesFootage, type VideoFootage,
  VIDEO_VOICE_CHARS, cleanVideoVoice, editVideoCaptions, isVideoClip, timeVideoScene, videoNeedsClip, videoSpeechFits, videoVoiceSeconds, type VideoVoice,
} from '../videoScene';
import { privatePhoto } from '../privatePhotos';
import { VideoPhotosField, type VideoPhotoPicker } from './VideoPhotosField';
import { VideoScenePreview, useClipSeconds, type VideoBrand } from './VideoScenePreview';

export interface VideoDraft { copy: VideoCopy; settings: VideoSettings; name: string; photos?: string[]; focus?: VideoFocus; voice?: VideoVoice | null; captions?: string[]; footage?: VideoFootage }

export const VideoTemplateDialog: React.FC<{
  template: VideoTemplate;
  initial: VideoDraft;
  photos: string[];
  /** Lets the photos be changed; `photos` are then the references a video keeps. */
  picker?: VideoPhotoPicker;
  clip?: string | null;
  extras?: VideoExtras;
  brand: VideoBrand;
  ratio?: CreativeAspectRatio;
  /** `library` names and keeps a copy; `asset` renders one video of a plan again. */
  mode: 'library' | 'asset';
  submitLabel: string;
  tracks: VideoTrack[];
  voices?: VideoVoiceRow[];
  onClose: () => void;
  onSubmit: (draft: VideoDraft) => Promise<void>;
}> = ({ template, initial, photos: given, picker, clip = null, extras, brand, ratio, mode, submitLabel, tracks, voices = [], onClose, onSubmit }) => {
  const { toast } = useToast();
  const [copy, setCopy] = useState<VideoCopy>(initial.copy);
  const [details, setDetails] = useState((initial.copy.details ?? []).join('\n'));
  const [chosen, setChosen] = useState(given);
  const [uploaded, setUploaded] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<VideoSettings>(initial.settings);
  const [name, setName] = useState(initial.name);
  const [focus, setFocus] = useState(extras?.focus ?? null);
  const [footage, setFootage] = useState<VideoFootage>(initial.footage ?? 'photo');
  const [playing, setPlaying] = useState(false);
  const [misfit, setMisfit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState({ text: initial.voice?.text ?? '', voice: initial.voice?.voice ?? voices[0]?.slug ?? '' });
  const [captions, setCaptions] = useState(extras?.speech?.captions.map((c) => c.text) ?? []);
  const sample = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => sample.current?.pause(), []);
  const hearSample = () => {
    sample.current?.pause();
    sample.current = new Audio(`/static/video-voices/${voice.voice}.mp3`);
    void sample.current.play().catch(() => toast({ title: 'Sample not played', description: 'Your browser blocked the sound.', variant: 'destructive' }));
  };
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
  const filmed = videoNeedsClip(template.scene) ? photos[0] ?? null : null;
  const clipSeconds = useClipSeconds(filmed && isVideoClip(filmed) ? filmed : null);
  const spoken = cleanVideoVoice({ voice_text: voice.text, voice: voice.voice });
  const speech = videoSpeechFits(extras?.speech, spoken, filmed) ? { ...extras.speech, captions: editVideoCaptions(extras.speech.captions, captions) } : null;
  const voiceSeconds = spoken ? speech?.seconds ?? videoVoiceSeconds(spoken.text) : mode === 'library' ? extras?.speech?.seconds ?? null : null;
  const timed = timeVideoScene(paced, tempo, clipSeconds, voiceSeconds);
  const noClip = mode === 'asset' && videoNeedsClip(template.scene) && !(filmed && isVideoClip(filmed)) ? 'This design needs a clip you filmed as its first picture.' : null;
  const living = mode === 'asset' && videoNeedsFootage(template.scene);
  const canMove = mode === 'asset' && videoTakesFootage(template.scene) && !chosen.some((p) => privatePhoto(p) || (isVideoClip(p) && p !== clip));
  const level: VideoFootage = living && footage === 'photo' ? 'moving' : footage;
  const newClip = canMove && level !== 'photo' && !(clip && chosen.includes(clip) && level === initial.footage);
  const newMap = mode === 'asset' && videoNeedsMap(template.scene) && words.subhead !== extras?.map?.address;
  const problem = tooFew ?? noClip ?? videoDetailsProblem(template.scene, words) ?? videoLengthProblem(paced, tempo) ?? timed.problem ?? misfit;
  const blocked = busy || (mode === 'library' ? !name.trim() : missing.length > 0 || Boolean(problem));

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({ copy: words, settings, name: name.trim(), ...(picker ? { photos: chosen } : {}), ...(focus ? { focus } : {}), ...(canMove ? { footage: level } : {}), ...(mode === 'asset' ? { voice: spoken, ...(speech ? { captions } : {}) } : {}) });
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
            <Link className="text-primary underline" to={brandPageUrl(brand.website_id)}>brand{brand.logo.name ? ` of ${brand.logo.name}` : ''}</Link>.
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
            {canMove && (
              <FormSection title="Footage" description="Moving turns the photo into an AI clip under your words and logo. Full HD is the same clip, sharper.">
                <HubSegmented
                  aria-label="Footage" value={level} onChange={setFootage}
                  options={VIDEO_FOOTAGE.filter((f) => !living || f !== 'photo').map((f) => ({ value: f, label: VIDEO_FOOTAGE_LABELS[f] }))}
                />
                <p className="text-xs text-muted-foreground">
                  {newClip ? `A new clip adds ${VIDEO_FOOTAGE_CREDITS[level]} credits and takes a few minutes. An upright photo looks sharpest in an upright video.`
                    : level === 'photo' ? 'The photo stays as it is.' : 'The clip this video already has is used again, at no extra cost.'}
                </p>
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
            {mode === 'asset' && voices.length > 0 && (
              <FormSection title="Voice-Over" description={`Read aloud over the video, with the music lowered under it. A new text or voice adds its credits.${filmed ? ' It replaces the sound of your clip.' : ''}`}>
                <FormField label="Spoken Text" optional hint={`${voice.text.length} of ${VIDEO_VOICE_CHARS} characters${spoken ? `, about ${Math.round(videoVoiceSeconds(spoken.text))} seconds` : ''}. Write numbers and units as you want them said.`}>
                  <Textarea rows={3} maxLength={VIDEO_VOICE_CHARS} value={voice.text} onChange={(e) => setVoice((v) => ({ ...v, text: e.target.value }))} />
                </FormField>
                <FormField label="Voice">
                  <div className="flex gap-2">
                    <Select value={voice.voice} onValueChange={(v) => setVoice((c) => ({ ...c, voice: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{voices.map((v) => <SelectItem key={v.slug} value={v.slug}>{`${v.name} (${v.description})`}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button type="button" variant="outline" onClick={hearSample}><Volume2 className="h-4 w-4" />Listen</Button>
                  </div>
                </FormField>
              </FormSection>
            )}
            {filmed && speech && captions.length > 0 && (
              <FormSection title="Captions" description="What was heard, line by line. Correct a wrong word; clear a line to hide it.">
                <ol className="space-y-1">
                  {captions.map((line, i) => (
                    <li key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="w-10 shrink-0 tabular-nums">{speech.captions[i].at.toFixed(1)}s</span>
                      <Input aria-label={`Caption ${i + 1}`} value={line} maxLength={80} onChange={(e) => setCaptions((all) => all.map((c, n) => (n === i ? e.target.value : c)))} />
                    </li>
                  ))}
                </ol>
              </FormSection>
            )}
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
              scene={template.scene} settings={settings} copy={words} photos={photos} extras={{ ...extras, focus, speech: mode === 'asset' ? speech : extras?.speech }} voiceSeconds={voiceSeconds} brand={brand} ratio={ratio}
              playing={playing} audible onEnd={stop} onProblem={setMisfit}
            />
            <p className={problem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} role={problem ? 'alert' : undefined}>
              {problem ?? `${Math.round(videoDuration(timed.scene, timed.tempo))} seconds, timed so every line can be read.`}
            </p>
            {mode === 'asset' && !speech && (spoken || filmed) && <p className="text-xs text-muted-foreground">{spoken ? 'The voice is recorded when the video is made; this preview has no voice yet.' : 'The captions are written when the video is made. Open it again to correct them.'}</p>}
            {newMap && <p className="text-xs text-muted-foreground">The map is drawn again for the new address when the video is made.</p>}
            <Button variant="outline" size="sm" className="w-full" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Square className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}{playing ? 'Stop' : 'Play with Sound'}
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
