import React, { useCallback, useMemo, useState } from 'react';
import { PencilLine, Sparkles, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { countOf } from '@/utils/countOf';

import type { SavedVideoTemplate, VideoTemplate, VideoTemplateResult } from '../services/creativeStudioService';
import { VIDEO_TEMPO_RATES, cleanVideoExtras, cleanVideoSettings, paceVideoScene, timeVideoScene, videoDuration, videoNeedsClip, videoNeedsModel, type VideoCopy } from '../videoScene';
import { VideoScenePreview, type VideoBrand } from './VideoScenePreview';
import type { VideoDraft } from './VideoTemplateDialog';

export type OpenTemplate = { template: VideoTemplate; saved: SavedVideoTemplate | null };

export const templateDraft = ({ template, saved }: OpenTemplate): VideoDraft => ({
  name: saved?.name ?? `My ${template.name}`,
  settings: cleanVideoSettings(saved?.settings, template.default_style, template.default_music),
  copy: { ...template.sample.copy, ...(typeof saved?.settings.cta === 'string' ? { cta: saved.settings.cta } : {}) } as VideoCopy,
});

const resultLine = (r: VideoTemplateResult) => `${countOf(r.posts, 'post')}${r.status === 'ok' && r.against_usual !== null ? `, ${r.against_usual}× your usual views`
  : r.status === 'few_posts' ? ', too few to judge' : ', nothing to compare with yet'}`;

export const VideoTemplateCard: React.FC<{
  item: OpenTemplate; brand: VideoBrand; useLabel?: string; note?: string; result?: VideoTemplateResult;
  subject?: { photos: string[]; copy: VideoCopy };
  onUse: () => void; onOpen?: () => void; onDelete?: () => void;
}> = ({ item, brand, useLabel = 'Use', note, result, subject, onUse, onOpen, onDelete }) => {
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);
  const { template, saved } = item;
  const draft = useMemo(() => templateDraft({ template, saved }), [template, saved]);
  const copy = subject?.copy ?? draft.copy;
  const shown = subject?.photos ?? template.sample.photos;
  const tempo = VIDEO_TEMPO_RATES[draft.settings.tempo];
  const extras = cleanVideoExtras(template.sample);
  const timed = timeVideoScene(paceVideoScene(template.scene, copy, tempo, shown.length), tempo, null, extras.speech?.seconds ?? null);
  const seconds = Math.round(videoDuration(timed.scene, timed.tempo));
  const photos = template.photos_min === template.photos_max ? `${template.photos_min}` : `${template.photos_min}–${template.photos_max}`;
  const needs = videoNeedsModel(template.scene) ? 'one product, in 3D' : videoNeedsClip(template.scene) ? 'a clip you filmed' : template.photos_max === 0 ? 'no photo' : `${photos} photo${photos === '1' ? '' : 's'}`;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-hairline bg-card p-2">
      <button
        type="button" onClick={onOpen ?? (() => setPlaying((on) => !on))} onMouseEnter={() => setPlaying(true)} onMouseLeave={stop} onFocus={() => setPlaying(true)} onBlur={stop}
        aria-label={`${onOpen ? 'Open' : 'Play'} ${saved?.name ?? template.name}`}
      >
        <VideoScenePreview scene={template.scene} settings={draft.settings} copy={copy} photos={shown} extras={extras} voiceSeconds={extras.speech?.seconds} brand={brand} playing={playing} onEnd={stop} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{saved?.name ?? template.name}</p>
        <p className="text-xs text-muted-foreground">{saved ? `Your copy of ${template.name}` : template.description}</p>
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">{note ?? `${videoNeedsClip(template.scene) ? 'As long as your clip' : `${seconds}s`} · ${needs}`}</p>
        {result && <p className="text-xs text-muted-foreground tabular-nums">{resultLine(result)}</p>}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="secondary" onClick={onUse}><Sparkles className="mr-1 h-3.5 w-3.5" />{useLabel}</Button>
        {onOpen && <Button size="sm" variant="ghost" onClick={onOpen}><PencilLine className="mr-1 h-3.5 w-3.5" />{saved ? 'Edit' : 'Customise'}</Button>}
        {onDelete && <Button size="sm" variant="ghost" onClick={onDelete} aria-label={`Delete ${saved?.name}`}><Trash2 className="h-3.5 w-3.5" /></Button>}
      </div>
    </div>
  );
};
