import React from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService } from '../services/creativeStudioService';
import { cleanVideoCopy, cleanVideoSettings } from '../videoScene';
import { cleanVideoModel } from '../videoModel';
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
      mode="asset" template={template} brand={loaded.brand} tracks={loaded.tracks} ratio={asset.aspect_ratio ?? '9:16'}
      photos={photos.slice(0, template.photos_max)} model={cleanVideoModel(asset.layout?.model)}
      picker={{ choices: loaded.choices, shown: loaded.shown, upload: (file) => creativeStudioService.uploadVideoPhoto(workspaceId, file) }}
      initial={{ name: '', copy: cleanVideoCopy(asset.layout), settings: cleanVideoSettings(asset.layout, template.default_style, template.default_music) }}
      submitLabel="Make the video" onClose={onClose}
      onSubmit={async ({ photos: chosen, ...draft }) => {
        const changed = JSON.stringify(chosen) !== JSON.stringify(photos.slice(0, template.photos_max));
        await creativeStudioService.renderVideo(asset.id, { ...draft, ...(changed ? { photos: chosen } : {}) });
        toast({ title: 'Video started', description: 'It takes about a minute and replaces the one on the draft post.' });
        await onSaved();
      }}
    />
  );
};
