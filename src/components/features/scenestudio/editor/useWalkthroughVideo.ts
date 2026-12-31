import { useState } from 'react';

import type { SceneEditorProps } from '@/components/features/scenestudio/editor/editorTypes';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { WalkthroughPayload } from '@/components/features/scenestudio/ScrollWalkthrough';
import { rendersForLook } from '@/config/sceneClientLook';
import type { Pose } from '@/lib/scene/walkthroughTimeline';
import { sceneStudioService, type SceneLightmap } from '@/services/sceneStudioService';

export function useWalkthroughVideo(
  { data, objects, surfaces, finishes, products, renders, fail, toast }: SceneDocument,
  modelUrls: Record<string, string>, lightmap: SceneLightmap | null, onWalkthroughVideo: SceneEditorProps['onWalkthroughVideo'],
) {
  const [recording, setRecording] = useState<{ auto: boolean } | null>(null);
  const walkthroughPayload = (): WalkthroughPayload => {
    const shared = rendersForLook(data?.scene.client_look, renders.filter((r) => r.kind === 'full' && r.image_url));
    const latest = shared[0];
    return {
      name: data?.scene.name ?? '3D room', default_wall_height_mm: data?.scene.default_wall_height_mm ?? 2600, cabinet_hardware: data?.scene.cabinet_hardware ?? null,
      rooms: data?.rooms ?? [], walls: data?.walls ?? [], openings: data?.openings ?? [], levels: data?.levels ?? [],
      roofs: data?.roofs ?? [], facades: data?.facades ?? [], site_outline: data?.scene.site_outline ?? null,
      objects: objects.map((o) => ({ ...o, model_url: modelUrls[o.id] ?? null })), surfaces, finishes, products,
      renders: shared.map((r) => ({ image_url: r.image_url, camera: (r.camera as unknown as Pose | null) ?? null, source: r.source, sig: r.room_sig })),
      lightmap: lightmap ? { url: lightmap.url, intensity: lightmap.intensity, atlas_sig: lightmap.atlasSig, home_sig: lightmap.homeSig, room_gain: lightmap.roomGain, atlas_layout: lightmap.layout, sun_scale: lightmap.sunScale } : null,
      render: latest ? { image_url: latest.image_url, camera: (latest.camera as unknown as Pose | null) ?? null } : null,
    };
  };

  const saveWalkthrough = async (blob: Blob) => {
    if (!data) return;
    try {
      const saved = await sceneStudioService.saveWalkthroughVideo(data.scene, blob);
      setRecording(null);
      onWalkthroughVideo?.({ ...saved, label: `${data.scene.name} walkthrough` });
      toast({ title: 'Walkthrough recorded', description: 'The video is in the conversation, ready to share or to feed the next step.' });
    } catch (e) {
      fail('The walkthrough could not be saved', e);
    }
  };

  return { recording, setRecording, walkthroughPayload, saveWalkthrough };
}
