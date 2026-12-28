import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clapperboard, Loader2, PencilLine, Sparkles, Trash2, List } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState, HubTabNav, type HubTabItem } from '@/components/core/hub';

import { creativeStudioService, type SavedVideoTemplate, type VideoTemplate, type VideoTrack } from '../services/creativeStudioService';
import { VIDEO_CATEGORIES, VIDEO_CATEGORY_LABELS, VIDEO_TEMPO_RATES, cleanVideoSettings, paceVideoScene, videoDuration, videoNeedsModel, type VideoCopy, type VideoScene } from '../videoScene';
import { VideoScenePreview, type VideoBrand } from './VideoScenePreview';
import { VideoTemplateDialog, type VideoDraft } from './VideoTemplateDialog';

type Open = { template: VideoTemplate; saved: SavedVideoTemplate | null };

const FILTERS: HubTabItem[] = [{ id: 'all', label: 'All' }, ...VIDEO_CATEGORIES.map((c) => ({ id: c, label: VIDEO_CATEGORY_LABELS[c] }))];

const agentUrl = (name: string, ref: string, scene: VideoScene) =>
  `/agent-hub?capability=creative-studio&prompt=${encodeURIComponent(`Make a video with the video template "${name}" (template ${ref}). Ask me what it is about, ${videoNeedsModel(scene) ? 'which product and which colour to show' : 'which photos or clips to use, and whether to turn the photo into moving footage'}, then propose the plan with its credit estimate.`)}`;

const draftOf = ({ template, saved }: Open): VideoDraft => ({
  name: saved?.name ?? `My ${template.name}`,
  settings: cleanVideoSettings(saved?.settings, template.default_style, template.default_music),
  copy: { ...template.sample.copy, ...(typeof saved?.settings.cta === 'string' ? { cta: saved.settings.cta } : {}) } as VideoCopy,
});

function TemplateCard({ item, brand, onOpen, onUse, onDelete }: {
  item: Open; brand: VideoBrand; onOpen: () => void; onUse: () => void; onDelete?: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);
  const { template, saved } = item;
  const draft = useMemo(() => draftOf({ template, saved }), [template, saved]);
  const seconds = Math.round(videoDuration(
    paceVideoScene(template.scene, draft.copy, VIDEO_TEMPO_RATES[draft.settings.tempo], template.sample.photos.length), VIDEO_TEMPO_RATES[draft.settings.tempo]));
  const photos = template.photos_min === template.photos_max ? `${template.photos_min}` : `${template.photos_min}–${template.photos_max}`;
  const needs = videoNeedsModel(template.scene) ? 'one product, in 3D' : `${photos} photo${photos === '1' ? '' : 's'}`;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-hairline bg-card p-2">
      <button type="button" onClick={onOpen} onMouseEnter={() => setPlaying(true)} onMouseLeave={stop} onFocus={() => setPlaying(true)} onBlur={stop} aria-label={`Open ${draft.name}`}>
        <VideoScenePreview scene={template.scene} settings={draft.settings} copy={draft.copy} photos={template.sample.photos} model={template.sample.model} brand={brand} playing={playing} onEnd={stop} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{saved?.name ?? template.name}</p>
        <p className="text-xs text-muted-foreground">{saved ? `Your copy of ${template.name}` : template.description}</p>
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">{seconds}s · {needs}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="secondary" onClick={onUse}><Sparkles className="mr-1 h-3.5 w-3.5" />Use</Button>
        <Button size="sm" variant="ghost" onClick={onOpen}><PencilLine className="mr-1 h-3.5 w-3.5" />{saved ? 'Edit' : 'Customise'}</Button>
        {onDelete && <Button size="sm" variant="ghost" onClick={onDelete} aria-label={`Delete ${saved?.name}`}><Trash2 className="h-3.5 w-3.5" /></Button>}
      </div>
    </div>
  );
}

export const VideoTemplatesTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<VideoTemplate[] | null>(null);
  const [saved, setSaved] = useState<SavedVideoTemplate[]>([]);
  const [tracks, setTracks] = useState<VideoTrack[]>([]);
  const [brand, setBrand] = useState<VideoBrand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState<Open | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [starters, own, look, music] = await Promise.all([
        creativeStudioService.listVideoTemplates(),
        creativeStudioService.listSavedVideoTemplates(workspaceId),
        creativeStudioService.getVideoBrand(workspaceId),
        creativeStudioService.listVideoMusic(),
      ]);
      setTracks(music);
      setTemplates(starters);
      setSaved(own);
      setBrand(look);
    } catch (e) { setError((e as Error).message); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const remove = async (row: SavedVideoTemplate) => {
    if (!window.confirm(`Delete "${row.name}"? Videos already made with it stay.`)) return;
    try {
      await creativeStudioService.deleteVideoTemplate(workspaceId, row.id);
      await load();
    } catch (e) { toast({ title: 'Not deleted', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (error) return <Card><CardContent className="p-6 text-sm text-destructive">Could not load the video templates: {error}</CardContent></Card>;
  if (!templates || !brand) {
    return <Card><CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading video templates</CardContent></Card>;
  }

  const own = saved.flatMap((s): Open[] => {
    const template = templates.find((t) => t.slug === s.template_slug);
    return template ? [{ template, saved: s }] : [];
  });
  const starters = templates.filter((t) => filter === 'all' || t.category === filter);
  const grid = 'grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3 px-6 pb-6 pt-3';

  return (
    <div className="space-y-4">
      {own.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>My Templates</CardTitle>
            <CardDescription>Your saved versions. The agent can use them by name.</CardDescription>
          </CardHeader>
          <div className={grid}>
            {own.map((item) => (
              <TemplateCard
                key={item.saved!.id} item={item} brand={brand} onOpen={() => setOpen(item)}
                onUse={() => navigate(agentUrl(item.saved!.name, item.saved!.id, item.template.scene))} onDelete={() => void remove(item.saved!)}
              />
            ))}
          </div>
        </Card>
      )}
      <Card>
        <CardHeader className="space-y-2">
          <div>
            <CardTitle>Video Templates</CardTitle>
            <CardDescription>Finished designs for your own photos and words, in your brand. Point at one to play it.</CardDescription>
          </div>
          <HubTabNav items={FILTERS} activeId={filter} onSelect={setFilter} aria-label="Template category" />
        </CardHeader>
        {starters.length === 0 ? (
          <HubEmptyState
            icon={Clapperboard} variant="filtered" title="No templates in this category"
            action={<Button size="sm" variant="outline" onClick={() => setFilter('all')}><List className="h-4 w-4" />Show all</Button>}
          />
        ) : (
          <div className={grid}>
            {starters.map((t) => (
              <TemplateCard
                key={t.slug} item={{ template: t, saved: null }} brand={brand}
                onOpen={() => setOpen({ template: t, saved: null })} onUse={() => navigate(agentUrl(t.name, t.slug, t.scene))}
              />
            ))}
          </div>
        )}
      </Card>
      {open && (
        <VideoTemplateDialog
          mode="library" template={open.template} initial={draftOf(open)} photos={open.template.sample.photos} model={open.template.sample.model} brand={brand} tracks={tracks}
          submitLabel={open.saved ? 'Save' : 'Save my copy'}
          onClose={() => setOpen(null)}
          onSubmit={async (draft) => {
            await creativeStudioService.saveVideoTemplate(workspaceId, open.saved?.id ?? null, open.template.slug, draft);
            toast({ title: 'Template saved', description: `"${draft.name}" is in My Templates.` });
            await load();
          }}
        />
      )}
    </div>
  );
};
