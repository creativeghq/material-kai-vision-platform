import React, { useCallback, useEffect, useRef, useState } from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService, type BrandWebsite } from '../services/creativeStudioService';
import { BrandPicker } from './BrandPicker';
import { CreativeOverlayDialog } from './CreativeOverlayDialog';
import { CreativePlanView, type CreativeAssetView, type CreativePlanViewModel, type VideoAction } from './CreativePlanView';
import { FilmDialog } from './FilmDialog';
import { PlanVideoDialog } from './PlanVideoDialog';
import { VideoCoverDialog } from './VideoCoverDialog';
import { VideoOpeningsDialog } from './VideoOpeningsDialog';
import { VideoShapesDialog } from './VideoShapesDialog';

/** A plan with everything that can be done to its results. `plan` may be an old copy from a conversation, so the current one is read. */
export const CreativePlanPanel: React.FC<{ workspaceId: string; plan: CreativePlanViewModel }> = ({ workspaceId, plan: given }) => {
  const { toast } = useToast();
  const [plan, setPlan] = useState(given);
  const [tool, setTool] = useState<{ action: VideoAction | 'edit'; asset: CreativeAssetView } | null>(null);
  const [switching, setSwitching] = useState(false);
  const known = useRef(0);
  const [coaching, setCoaching] = useState(false);
  const close = useCallback(() => setTool(null), []);
  const reload = useCallback(async () => {
    const next = await creativeStudioService.getPlan(workspaceId, given.id).catch(() => null);
    if (next) setPlan(next);
  }, [workspaceId, given.id]);

  useEffect(() => { setPlan(given); void reload(); }, [given, reload]);

  const waiting = plan.assets.filter((a) => a.layout?.template && (a.status === 'rendering' || (a.status === 'done' && a.quality?.verdict === 'checking'))).map((a) => a.id).join(',');
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const timer = setInterval(() => {
      void Promise.all(waiting.split(',').map((id) => creativeStudioService.videoStatus(id))).then((all) => {
        const settled = all.filter((s) => s.status !== 'rendering' && !s.checking);
        const checking = all.filter((s) => s.checking).length;
        if (live && checking > known.current) void reload();
        known.current = checking;
        if (!live || !settled.length) return;
        const problem = settled.find((s) => s.status === 'failed' || s.status === 'held' || s.attach_error);
        if (problem) toast({ title: problem.status === 'held' ? 'Video held back' : 'Video not finished', description: problem.error ?? problem.attach_error, variant: 'destructive' });
        void reload();
      }).catch(() => undefined);
    }, 5000);
    return () => { live = false; clearInterval(timer); };
  }, [waiting, reload, toast]);

  const coach = async (action: 'critique' | 'apply', asset: CreativeAssetView) => {
    if (coaching) return;
    setCoaching(true);
    if (action === 'critique') toast({ title: 'Watching the video', description: 'A fresh reviewer looks for the one change that would help most. About 20 seconds.' });
    try {
      await (action === 'critique' ? creativeStudioService.critiqueVideo(asset.id) : creativeStudioService.applyCritique(asset.id));
      if (action === 'apply') toast({ title: 'Video started', description: 'It takes about a minute and replaces the one on the draft post.' });
      await reload();
    } catch (e) {
      toast({ title: action === 'critique' ? 'Video not reviewed' : 'Video not started', description: (e as Error).message, variant: 'destructive' });
    } finally { setCoaching(false); }
  };
  const onVideo = (action: VideoAction, asset: CreativeAssetView) => {
    if (action === 'critique' || action === 'apply') { void coach(action, asset); return; }
    if (action === 'again') {
      creativeStudioService.makeAgain(asset.id)
        .then(() => { toast({ title: 'Video started', description: 'Only the scene that failed is filmed again; the good clips are kept.' }); return reload(); })
        .catch((e: Error) => toast({ title: 'Video not started', description: e.message, variant: 'destructive' }));
      return;
    }
    if (action !== 'use') { setTool({ action, asset }); return; }
    creativeStudioService.useVideoOnPost(asset.id)
      .then(() => { toast({ title: 'Draft post changed', description: 'It now carries this video.' }); return reload(); })
      .catch((e: Error) => toast({ title: 'Draft post not changed', description: e.message, variant: 'destructive' }));
  };
  const setBrand = async (site: BrandWebsite) => {
    setSwitching(true);
    try {
      await creativeStudioService.setPlanWebsite(plan.id, site.id);
      await reload();
      const made = plan.assets.some((a) => a.status === 'done' && (a.kind === 'video' || a.kind === 'creative'));
      toast({ title: `Brand changed to ${site.name}`, description: made ? 'What is already made keeps its old look until you edit and make it again.' : 'Everything in this plan is made in it.' });
    } catch (e) {
      toast({ title: 'Brand not changed', description: (e as Error).message, variant: 'destructive' });
    } finally { setSwitching(false); }
  };
  const asset = tool?.asset;
  const groupImage = plan.assets.find((a) => a.group === asset?.group && a.kind === 'image' && a.status === 'done')?.output_url ?? null;

  return (
    <>
      <div className="mb-3"><BrandPicker workspaceId={workspaceId} siteId={plan.website_id ?? null} busy={switching} onPick={(s) => void setBrand(s)} /></div>
      <CreativePlanView plan={plan} onEditCreative={(a) => setTool({ action: 'edit', asset: a })} onVideo={onVideo} />
      {asset && tool.action === 'cover' && <VideoCoverDialog asset={asset} onClose={close} onSaved={reload} />}
      {asset && tool.action === 'shapes' && <VideoShapesDialog workspaceId={workspaceId} websiteId={plan.website_id ?? null} asset={asset} groupImage={groupImage} onClose={close} onSaved={reload} />}
      {asset && tool.action === 'openings' && <VideoOpeningsDialog workspaceId={workspaceId} websiteId={plan.website_id ?? null} asset={asset} groupImage={groupImage} onClose={close} onSaved={reload} />}
      {asset?.layout?.film && tool?.action === 'edit' && <FilmDialog workspaceId={workspaceId} websiteId={plan.website_id ?? null} asset={asset} draft={plan.status === 'draft'} onClose={close} onSaved={reload} />}
      {asset?.layout?.template && !asset.layout.film && tool?.action === 'edit' && <PlanVideoDialog workspaceId={workspaceId} websiteId={plan.website_id ?? null} asset={asset} groupImage={groupImage} onClose={close} onSaved={reload} />}
      <CreativeOverlayDialog asset={tool?.action === 'edit' && !asset?.layout?.template ? asset ?? null : null} websiteId={plan.website_id ?? null} onClose={close} onSaved={reload} />
    </>
  );
};
