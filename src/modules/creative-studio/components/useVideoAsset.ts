import { useEffect, useState } from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService, type VideoTemplate, type VideoTrack, type VideoVoiceRow } from '../services/creativeStudioService';
import { isVideoClip } from '../videoScene';
import type { CreativeAssetView } from './CreativePlanView';
import type { VideoBrand } from './VideoScenePreview';

export interface VideoAssetProps {
  workspaceId: string;
  websiteId: string | null;
  asset: CreativeAssetView;
  groupImage: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** The photos a planned video plays now, in order, as the references its row keeps. */
export function videoAssetPhotos(asset: CreativeAssetView, groupImage: string | null): string[] {
  const stored = asset.layout?.photos ?? [groupImage, ...(asset.reference_image_urls ?? [])];
  const photos = [...new Set(stored.filter((p): p is string => Boolean(p)))];
  const clip = asset.layout?.clip_url;
  if (clip) photos.splice(Math.max(0, photos.findIndex((p) => !isVideoClip(p))), 1, clip);
  return photos;
}

export function useVideoAsset({ workspaceId, websiteId, asset, groupImage, onClose }: VideoAssetProps) {
  const { toast } = useToast();
  const [loaded, setLoaded] = useState<{ template: VideoTemplate; brand: VideoBrand; tracks: VideoTrack[]; voices: VideoVoiceRow[]; shown: Record<string, string>; choices: string[] } | null>(null);
  const slug = asset.layout?.template;
  const photos = JSON.stringify(videoAssetPhotos(asset, groupImage));
  const product = asset.product_id ?? null;
  const project = asset.project_id ?? null;

  useEffect(() => {
    let live = true;
    const current = JSON.parse(photos) as string[];
    const read = async () => {
      const [all, brand, tracks, voices, found] = await Promise.all([
        creativeStudioService.listVideoTemplates(), creativeStudioService.getVideoBrand(workspaceId, websiteId), creativeStudioService.listVideoMusic(), creativeStudioService.listVideoVoices(),
        creativeStudioService.videoPhotoChoices(product, project, current),
      ]);
      const template = all.find((t) => t.slug === slug);
      if (!template) throw new Error('This video\'s template was withdrawn.');
      const choices = [...new Set([...current, ...found])];
      return { template, brand, tracks, voices, choices, shown: await creativeStudioService.signVideoPhotos(choices) };
    };
    read().then((next) => { if (live) setLoaded(next); }).catch((e: Error) => {
      if (!live) return;
      toast({ title: 'Could not open the video', description: e.message, variant: 'destructive' });
      onClose();
    });
    return () => { live = false; };
  }, [slug, photos, product, project, workspaceId, websiteId, toast, onClose]);

  return loaded ? { ...loaded, photos: JSON.parse(photos) as string[] } : null;
}
