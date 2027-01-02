import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clapperboard, Loader2, List } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState, HubSegmented, HubTabNav, type HubTabItem } from '@/components/core/hub';

import { creativeStudioService, type BrandWebsite, type SavedVideoTemplate, type VideoTemplate, type VideoTemplateResult, type VideoTrack } from '../services/creativeStudioService';
import { VIDEO_FOOTAGE, VIDEO_FOOTAGE_CREDITS, VIDEO_FOOTAGE_LABELS, videoTakesFootage, type VideoFootage, VIDEO_CATEGORIES, VIDEO_CATEGORY_LABELS, cleanVideoExtras, videoNeedsClip, videoNeedsModel, type VideoScene } from '../videoScene';
import { BrandGapNotice } from './BrandGapNotice';
import { BrandPicker, brandForAgent } from './BrandPicker';
import type { VideoBrand } from './VideoScenePreview';
import { VideoTemplateCard, templateDraft, type OpenTemplate } from './VideoTemplateCard';
import { PremiumFilms } from './PremiumFilms';
import { VideoSuggestions } from './VideoSuggestions';
import { useClipPicker } from './useClipPicker';
import { VideoTemplateDialog } from './VideoTemplateDialog';

const FILTERS: HubTabItem[] = [{ id: 'all', label: 'All' }, ...VIDEO_CATEGORIES.map((c) => ({ id: c, label: VIDEO_CATEGORY_LABELS[c] }))];

const FOOTAGE_ASK: Record<VideoFootage, string> = {
  photo: 'Keep the photo still. ', moving: 'Turn the photo into moving footage (footage). ', full_hd: 'Turn the photo into moving footage in Full HD (full_hd). ',
};

const agentUrl = (name: string, ref: string, scene: VideoScene, site: BrandWebsite | null, footage: VideoFootage, clip?: string) =>
  `/agent-hub?capability=creative-studio&prompt=${encodeURIComponent(`Make a video with the video template "${name}" (template ${ref}).${brandForAgent(site)} ${clip ? `My clip is ${clip}. ` : videoTakesFootage(scene) ? FOOTAGE_ASK[footage] : ''}Ask me what it is about, ${clip ? 'and the headline to open with' : videoNeedsModel(scene) ? 'which product and which colour to show' : 'which photos or clips to use'}, then propose the plan with its credit estimate.`)}`;

export const VideoTemplatesTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<VideoTemplate[] | null>(null);
  const [saved, setSaved] = useState<SavedVideoTemplate[]>([]);
  const [tracks, setTracks] = useState<VideoTrack[]>([]);
  const [brand, setBrand] = useState<VideoBrand | null>(null);
  const [results, setResults] = useState<Record<string, VideoTemplateResult>>({});
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState<OpenTemplate | null>(null);

  const [site, setSite] = useState<BrandWebsite | null>(null);
  const siteId = site?.id;
  const [footage, setFootage] = useState<VideoFootage>('photo');
  const [clipFor, setClipFor] = useState<OpenTemplate | null>(null);
  const go = (item: OpenTemplate, clip?: string) => navigate(agentUrl(item.saved?.name ?? item.template.name, item.saved?.id ?? item.template.slug, item.template.scene, site, footage, clip));
  const clips = useClipPicker(workspaceId, (url) => { if (clipFor) go(clipFor, url); });
  const use = (item: OpenTemplate) => {
    if (!videoNeedsClip(item.template.scene)) { go(item); return; }
    setClipFor(item);
    clips.pick();
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const [starters, own, look, music, past] = await Promise.all([
        creativeStudioService.listVideoTemplates(),
        creativeStudioService.listSavedVideoTemplates(workspaceId),
        creativeStudioService.getVideoBrand(workspaceId, siteId),
        creativeStudioService.listVideoMusic(),
        creativeStudioService.videoTemplateResults(workspaceId),
      ]);
      setResults(past);
      setTracks(music);
      setTemplates(starters);
      setSaved(own);
      setBrand(look);
    } catch (e) { setError((e as Error).message); }
  }, [workspaceId, siteId]);

  useEffect(() => { setSite(null); }, [workspaceId]);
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

  const own = saved.flatMap((s): OpenTemplate[] => {
    const template = templates.find((t) => t.slug === s.template_slug);
    return template ? [{ template, saved: s }] : [];
  });
  const starters = templates.filter((t) => filter === 'all' || t.category === filter);
  const grid = 'grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3 px-6 pb-6 pt-3';

  return (
    <div className="space-y-4">
      {clips.input}
      {clips.busy && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Uploading your clip</p>}
      <BrandPicker workspaceId={workspaceId} siteId={siteId} onPick={setSite} />
      <BrandGapNotice brand={brand} />
      <VideoSuggestions workspaceId={workspaceId} site={site} />
      <PremiumFilms brand={brand} site={site} />
      {own.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>My Templates</CardTitle>
            <CardDescription>Your saved versions. The agent can use them by name.</CardDescription>
          </CardHeader>
          <div className={grid}>
            {own.map((item) => (
              <VideoTemplateCard
                key={item.saved!.id} item={item} brand={brand} onOpen={() => setOpen(item)}
                onUse={() => use(item)} onDelete={() => void remove(item.saved!)}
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
          <div className="flex flex-wrap items-center gap-2">
            <HubSegmented aria-label="Footage" value={footage} onChange={setFootage} options={VIDEO_FOOTAGE.map((f) => ({ value: f, label: VIDEO_FOOTAGE_LABELS[f] }))} />
            <p className="text-xs text-muted-foreground">
              {footage === 'photo' ? 'Your photos stay still; the words and shapes move.'
                : `${footage === 'full_hd' ? 'The photo becomes a Full HD moving clip' : 'The photo becomes a moving clip'}, ${VIDEO_FOOTAGE_CREDITS[footage]} credits more. Designs that cannot use one keep the photo.`}
            </p>
          </div>
          <HubTabNav items={FILTERS} activeId={filter} onSelect={setFilter} aria-label="Template category" />
        </CardHeader>
        {starters.length === 0 ? (
          <HubEmptyState
            icon={Clapperboard} variant="filtered" title="No templates in this category"
            action={<Button size="sm" variant="outline" onClick={() => setFilter('all')}><List className="h-4 w-4" />Show All</Button>}
          />
        ) : (
          <div className={grid}>
            {starters.map((t) => (
              <VideoTemplateCard
                key={t.slug} item={{ template: t, saved: null }} brand={brand} result={results[t.slug]}
                onOpen={() => setOpen({ template: t, saved: null })} onUse={() => use({ template: t, saved: null })}
              />
            ))}
          </div>
        )}
      </Card>
      {open && (
        <VideoTemplateDialog
          mode="library" template={open.template} initial={templateDraft(open)} photos={open.template.sample.photos} extras={cleanVideoExtras(open.template.sample)} brand={brand} tracks={tracks}
          submitLabel={open.saved ? 'Save' : 'Save My Copy'}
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
