import React, { useEffect, useState } from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService, type VideoTemplate, type VideoTrack } from '../services/creativeStudioService';
import { cleanVideoCopy, cleanVideoSettings, isVideoClip } from '../videoScene';
import { cleanVideoModel } from '../videoModel';
import type { CreativeAssetView } from './CreativePlanView';
import type { VideoBrand } from './VideoScenePreview';
import { VideoTemplateDialog } from './VideoTemplateDialog';

/** Changes the words or movement of one planned video and renders it again. */
export const PlanVideoDialog: React.FC<{
  workspaceId: string;
  asset: CreativeAssetView;
  groupImage: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}> = ({ workspaceId, asset, groupImage, onClose, onSaved }) => {
  const { toast } = useToast();
  const [loaded, setLoaded] = useState<{ template: VideoTemplate; brand: VideoBrand; tracks: VideoTrack[]; shown: Record<string, string> } | null>(null);
  const slug = asset.layout?.template;
  const stored = JSON.stringify([...new Set([groupImage, ...(asset.reference_image_urls ?? [])].filter((p): p is string => Boolean(p)))]);

  useEffect(() => {
    let live = true;
    Promise.all([creativeStudioService.listVideoTemplates(), creativeStudioService.getVideoBrand(workspaceId), creativeStudioService.listVideoMusic(), creativeStudioService.signVideoPhotos(JSON.parse(stored) as string[])]).then(([all, brand, tracks, shown]) => {
      if (!live) return;
      const template = all.find((t) => t.slug === slug);
      if (template) { setLoaded({ template, brand, tracks, shown }); return; }
      toast({ title: 'Template unavailable', description: 'This video\'s template was withdrawn, so it cannot be edited.', variant: 'destructive' });
      onClose();
    }).catch((e: Error) => {
      if (!live) return;
      toast({ title: 'Could not open the video', description: e.message, variant: 'destructive' });
      onClose();
    });
    return () => { live = false; };
  }, [slug, stored, workspaceId, toast, onClose]);

  if (!loaded) return null;
  const photos = (JSON.parse(stored) as string[]).map((p) => loaded.shown[p]).filter(Boolean);
  if (asset.layout?.clip_url) photos.splice(Math.max(0, photos.findIndex((p) => !isVideoClip(p))), 1, asset.layout.clip_url);
  return (
    <VideoTemplateDialog
      mode="asset" template={loaded.template} brand={loaded.brand} tracks={loaded.tracks} ratio={asset.aspect_ratio ?? '9:16'}
      photos={photos.slice(0, loaded.template.photos_max)} model={cleanVideoModel(asset.layout?.model)}
      initial={{ name: '', copy: cleanVideoCopy(asset.layout), settings: cleanVideoSettings(asset.layout, loaded.template.default_style, loaded.template.default_music) }}
      submitLabel="Make the video" onClose={onClose}
      onSubmit={async (draft) => {
        await creativeStudioService.renderVideo(asset.id, draft);
        toast({ title: 'Video started', description: 'It takes about a minute and replaces the one on the draft post.' });
        await onSaved();
      }}
    />
  );
};
