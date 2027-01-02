import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Play, Square, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { HubSegmented } from '@/components/core/hub';

import { creativeStudioService, type FilmLibrary, type FilmScene, type VideoTrack, type VideoVoiceRow } from '../services/creativeStudioService';
import { privatePhoto } from '../privatePhotos';
import {
  VIDEO_COPY_LABELS, VIDEO_COPY_LIMITS, VIDEO_FOOTAGE, VIDEO_FOOTAGE_CREDITS, VIDEO_FOOTAGE_LABELS, VIDEO_MUSIC_NONE, VIDEO_SAY_CHARS, VIDEO_TEMPO_RATES, cleanVideoCopy, cleanVideoExtras, cleanVideoFilm,
  cleanVideoSettings, cleanVideoVoice, filmVoiceText, keepFilmClips, timeVideoFilm, videoFields, videoFilmProblems, videoSpeechFits, type VideoFilm, type VideoFilmShot, type VideoFootage,
} from '../videoScene';
import type { VideoAssetProps } from './useVideoAsset';
import { VideoPhotosField } from './VideoPhotosField';
import { VideoScenePreview, type VideoBrand } from './VideoScenePreview';

interface Loaded { library: FilmLibrary; brand: VideoBrand; tracks: VideoTrack[]; voices: VideoVoiceRow[]; choices: string[]; shown: Record<string, string> }

const SceneFields: React.FC<{
  n: number; shot: VideoFilmShot; kind: FilmScene; kept: boolean; loaded: Loaded; upload: (file: File) => Promise<string>;
  onChange: (next: VideoFilmShot) => void; onUploaded: (ref: string) => void;
}> = ({ n, shot, kind, kept, loaded, upload, onChange, onUploaded }) => {
  const fields = videoFields(kind.scene);
  const details = shot.copy.details ?? [];
  const film = kind.can_film && !shot.photos.some(privatePhoto);
  const level: VideoFootage = shot.footage ?? 'photo';
  const setFootage = (f: VideoFootage) => onChange({ ...shot, footage: f === 'photo' ? undefined : f, move: f === 'photo' ? shot.move : shot.move ?? loaded.library.moves[0]?.slug });
  return (
    <FormSection title={`${n}. ${kind.name}`} description={kind.description}>
      <FormGrid>
        {fields.copy.map((f) => (
          <FormField key={f} label={VIDEO_COPY_LABELS[f]} optional={!kind.required.includes(f)}>
            <Input value={shot.copy[f] ?? ''} maxLength={VIDEO_COPY_LIMITS[f]} onChange={(e) => onChange({ ...shot, copy: { ...shot.copy, [f]: e.target.value } })} />
          </FormField>
        ))}
      </FormGrid>
      {fields.details && (
        <FormField label={VIDEO_COPY_LABELS.details} optional={!kind.required.includes('details')} hint={kind.needs_marks ? 'One per line. Each keeps its place on the photo, so the number of lines stays the same; ask the agent for other places.' : 'One per line.'}>
          <Textarea
            rows={Math.max(2, details.length)} value={details.join('\n')}
            onChange={(e) => { const lines = e.target.value.split('\n'); if (!kind.needs_marks || lines.length === details.length) onChange({ ...shot, copy: { ...shot.copy, details: lines } }); }}
          />
        </FormField>
      )}
      <FormField label="Spoken Line" optional hint={`${(shot.say ?? '').length} of ${VIDEO_SAY_CHARS} characters`}>
        <Textarea rows={2} maxLength={VIDEO_SAY_CHARS} value={shot.say ?? ''} onChange={(e) => onChange({ ...shot, say: e.target.value })} />
      </FormField>
      {kind.photos_max > 0 && !kind.needs_marks && (
        <VideoPhotosField
          photos={shot.photos} min={kind.photos_min} max={kind.photos_max} onChange={(photos) => onChange({ ...shot, photos })}
          picker={{ choices: loaded.choices, shown: loaded.shown, upload }} onUploaded={onUploaded}
        />
      )}
      {film && (
        <FormGrid>
          <FormField label="Footage" hint={level === 'photo' ? 'The photo stays still.' : kept ? 'The clip it has is used again.' : `Filming it adds ${VIDEO_FOOTAGE_CREDITS[level]} credits.`}>
            <HubSegmented aria-label={`Footage of scene ${n}`} value={level} onChange={setFootage} options={VIDEO_FOOTAGE.map((f) => ({ value: f, label: VIDEO_FOOTAGE_LABELS[f] }))} />
          </FormField>
          {level !== 'photo' && (
            <FormField label="What Moves">
              <Select value={shot.move ?? ''} onValueChange={(move) => onChange({ ...shot, move })}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{loaded.library.moves.map((m) => <SelectItem key={m.slug} value={m.slug}>{m.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
        </FormGrid>
      )}
    </FormSection>
  );
};

export const FilmDialog: React.FC<Omit<VideoAssetProps, 'groupImage'> & { draft: boolean }> = ({ workspaceId, websiteId, asset, draft, onClose, onSaved }) => {
  const { toast } = useToast();
  const stored = useMemo(() => cleanVideoFilm(asset.layout?.film), [asset.layout?.film]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [film, setFilm] = useState<VideoFilm | null>(stored);
  const [music, setMusic] = useState(() => cleanVideoSettings(asset.layout, 'calm', null).music);
  const [voice, setVoice] = useState(asset.layout?.voice ?? '');
  const [playing, setPlaying] = useState(false);
  const [misfit, setMisfit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);
  const planned = draft && asset.status === 'planned';
  const product = asset.product_id ?? null;
  const project = asset.project_id ?? null;

  useEffect(() => {
    let live = true;
    const own = [...new Set((stored?.shots ?? []).flatMap((s) => s.photos))];
    const read = async (): Promise<Loaded> => {
      const [library, brand, tracks, voices, found] = await Promise.all([
        creativeStudioService.filmLibrary(), creativeStudioService.getVideoBrand(workspaceId, websiteId), creativeStudioService.listVideoMusic(), creativeStudioService.listVideoVoices(),
        creativeStudioService.videoPhotoChoices(product, project, own),
      ]);
      const choices = [...new Set([...own, ...found])];
      return { library, brand, tracks, voices, choices, shown: await creativeStudioService.signVideoPhotos(choices) };
    };
    read().then((next) => { if (live) setLoaded(next); }).catch((e: Error) => {
      if (!live) return;
      toast({ title: 'Could not open the film', description: e.message, variant: 'destructive' });
      onClose();
    });
    return () => { live = false; };
  }, [stored, product, project, workspaceId, websiteId, toast, onClose]);

  const settings = useMemo(() => ({ ...cleanVideoSettings(asset.layout, 'calm', null), music }), [asset.layout, music]);
  const script = useMemo(() => film && { ...film, shots: film.shots.map((s) => ({ ...s, copy: cleanVideoCopy(s.copy), say: s.say?.trim() || undefined })) }, [film]);
  const now = useMemo(() => script && keepFilmClips(script, stored), [script, stored]);
  const kinds = useMemo(() => new Map((loaded?.library.scenes ?? []).map((k) => [k.slug, k])), [loaded]);
  const shown = useMemo(() => (loaded && now ? { film: { ...now, shots: now.shots.map((s) => ({ ...s, photos: s.photos.map((p) => loaded.shown[p] ?? p) })) }, kinds: loaded.library.scenes } : null), [loaded, now]);
  if (!loaded || !film || !script || !now || !shown) return null;

  const text = filmVoiceText(script);
  const spokenBy = voice || loaded.voices[0]?.slug || '';
  const speech = cleanVideoExtras(asset.layout).speech ?? null;
  const heard = videoSpeechFits(speech, cleanVideoVoice({ voice_text: text, voice: spokenBy }), null) ? speech : null;
  const timed = timeVideoFilm(script, kinds, VIDEO_TEMPO_RATES[settings.tempo], heard, Boolean(text));
  const problem = videoFilmProblems(script, kinds, Boolean(text))[0] ?? timed.problem ?? misfit;
  const change = (i: number, next: VideoFilmShot) => setFilm((f) => f && { ...f, shots: f.shots.map((s, n) => (n === i ? next : s)) });

  const submit = async () => {
    setBusy(true);
    try {
      await creativeStudioService.changeFilm(asset.id, { film: script, settings, voice: text ? spokenBy : null, save: planned });
      toast(planned ? { title: 'Script saved', description: 'Nothing was made yet. The plan shows the new estimate.' } : { title: 'Film started', description: 'It takes a few minutes and replaces the one on the draft post.' });
      await onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Not saved', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{loaded.library.stories.find((s) => s.slug === film.story)?.name ?? 'Premium Film'}</DialogTitle>
          <DialogDescription>{planned ? 'Read and change the script. Nothing is made before you approve the plan.' : 'Change a scene and make the film again. Scenes that stay the same keep their clip.'}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_minmax(0,18rem)]">
          <div className="space-y-4">
            {film.shots.map((s, i) => {
              const kind = kinds.get(s.shot);
              return kind ? (
                <SceneFields
                  key={i} n={i + 1} shot={s} kind={kind} kept={Boolean(now.shots[i].clip_url)} loaded={loaded} onChange={(next) => change(i, next)}
                  upload={(file) => creativeStudioService.uploadVideoPhoto(workspaceId, file)}
                  onUploaded={(ref) => setLoaded((l) => l && { ...l, choices: [...l.choices, ref], shown: { ...l.shown, [ref]: ref } })}
                />
              ) : null;
            })}
            <FormSection title="Sound">
              <FormGrid>
                <FormField label="Music">
                  <Select value={music} onValueChange={setMusic}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={VIDEO_MUSIC_NONE}>No Music</SelectItem>
                      {loaded.tracks.map((t) => <SelectItem key={t.slug} value={t.slug}>{`${t.title} (${t.mood})`}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
                {text && (
                  <FormField label="Voice">
                    <Select value={spokenBy} onValueChange={setVoice}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{loaded.voices.map((v) => <SelectItem key={v.slug} value={v.slug}>{`${v.name} (${v.description})`}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                )}
              </FormGrid>
            </FormSection>
          </div>
          <div className="space-y-2 md:sticky md:top-0 md:self-start">
            <VideoScenePreview film={shown} settings={settings} extras={{ speech: heard }} brand={loaded.brand} ratio={asset.aspect_ratio ?? '9:16'} playing={playing} poster={0.06} audible onEnd={stop} onProblem={setMisfit} />
            <p className={problem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} role={problem ? 'alert' : undefined}>{problem ?? `${Math.round(timed.duration)} seconds, ${film.shots.length} scenes.`}</p>
            {text && !heard && <p className="text-xs text-muted-foreground">The voice is recorded when the film is made; this preview has none yet.</p>}
            {now.shots.some((s) => s.footage && !s.clip_url) && <p className="text-xs text-muted-foreground">Scenes that will be filmed show their photo here.</p>}
            <Button variant="outline" size="sm" className="w-full" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Square className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}{playing ? 'Stop' : 'Play with Sound'}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy || Boolean(problem)}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{planned ? 'Save the Script' : 'Make the Film'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
