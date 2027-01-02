import React from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService } from '../services/creativeStudioService';
import { cleanVideoCopy, cleanVideoExtras, cleanVideoSettings, cleanVideoVoice, videoFootageOf } from '../videoScene';
import { VideoTemplateDialog } from './VideoTemplateDialog';
import { useVideoAsset, type VideoAssetProps } from './useVideoAsset';

export const PlanVideoDialog: React.FC<VideoAssetProps> = (props) => {
  const { workspaceId, asset, onClose, onSaved } = props;
  const { toast } = useToast();
  const loaded = useVideoAsset(props);
  if (!loaded) return null;
  const { template, photos } = loaded;
  return (
    <VideoTemplateDialog
      mode="asset" template={template} brand={loaded.brand} tracks={loaded.tracks} voices={loaded.voices} ratio={asset.aspect_ratio ?? '9:16'}
      photos={photos.slice(0, template.photos_max)} extras={cleanVideoExtras(asset.layout)}
      picker={{ choices: loaded.choices, shown: loaded.shown, upload: (file) => creativeStudioService.uploadVideoPhoto(workspaceId, file) }}
      initial={{ name: '', copy: cleanVideoCopy(asset.layout), settings: cleanVideoSettings(asset.layout, template.default_style, template.default_music), voice: cleanVideoVoice(asset.layout), footage: videoFootageOf(asset.layout?.footage) }}
      clip={asset.layout?.clip_url ?? null}
      submitLabel="Make the Video" onClose={onClose}
      onSubmit={async ({ photos: chosen, ...draft }) => {
        const changed = JSON.stringify(chosen) !== JSON.stringify(photos.slice(0, template.photos_max));
        await creativeStudioService.renderVideo(asset.id, { ...draft, ...(changed ? { photos: chosen } : {}) });
        toast({ title: 'Video started', description: 'It takes one to five minutes and replaces the one on the draft post.' });
        await onSaved();
      }}
    />
  );
};
