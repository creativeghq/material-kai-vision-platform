import { useEffect, useMemo, useRef, useState } from 'react';

import type { SceneEditorProps } from '@/components/features/scenestudio/editor/editorTypes';
import { count, layoutOf } from '@/components/features/scenestudio/editor/sceneWords';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { wait, type Stage } from '@/components/features/scenestudio/editor/useStage';
import { walkPlanOf } from '@/components/features/scenestudio/ScrollWalkthrough';
import { cameraInRoom, walkableRooms } from '@/lib/scene/cameraRoom';
import { homeSignature, roomSignature } from '@/lib/scene/roomSignature';
import { planBounds, planFrame, type PlanRoom } from '@/lib/scene/sceneGeometry';
import { roomPoses, type Pose } from '@/lib/scene/walkthroughTimeline';
import { publicUrl, sceneStudioService, type SceneLightmap } from '@/services/sceneStudioService';

const PHOTO_LIMIT_MS = 600_000;
const AUTO_BAKE_AFTER_MS = 20_000;


export function useLightAndPhotos(sceneId: string, { data, objects, surfaces, finishes, renders, setRenders, fail, toast }: SceneDocument, stage: Stage, onRendered: SceneEditorProps['onRendered']) {
  const { canvasRef, webgl, photo, setPhoto, photoNow, setPhotoSamples, wireframe, exterior, showRender, planView, levelView, setWalkRoomId, clearStage, in3d } = stage;
  const planFrameNow = useMemo(() => (data ? planFrame(planBounds(data.rooms, data.walls)) : null), [data]);
  const shotOf = (room: PlanRoom) => (planFrameNow && data ? renders.find((r) => r.kind === 'full' && !!r.image_url
    && cameraInRoom((r.camera as { position?: number[] } | null)?.position, room, data.levels, planFrameNow)) ?? null : null);
  const [photographing, setPhotographing] = useState<string | null>(null);
  const [lightmap, setLightmap] = useState<SceneLightmap | null>(null);
  const [baking, setBaking] = useState<number | null>(null);
  const bakeStop = useRef(false);
  useEffect(() => { void sceneStudioService.latestLightmap(sceneId).then(setLightmap).catch(() => setLightmap(null)); }, [sceneId]);
  const homeSigNow = data ? homeSignature(data.rooms.map((r) => r.id), objects, surfaces, finishes) : '';
  const lightCurrent = !!lightmap && lightmap.homeSig === homeSigNow;
  const bakingSig = useRef<string | null>(null);
  const bake = async (auto = false) => {
    if (!data || baking !== null) return;
    bakeStop.current = false;
    if (!auto) clearStage();
    setBaking(0);
    const sig = homeSignature(data.rooms.map((r) => r.id), objects, surfaces, finishes);
    bakingSig.current = sig;
    try {
      const canvas = await in3d();
      await wait(600);
      const result = await canvas.bakeLight((x) => setBaking(Math.round(x * 100)), () => bakeStop.current);
      if (bakeStop.current) return;
      setLightmap(await sceneStudioService.saveLightmap(data.scene, result, sig));
      if (!auto) toast({ title: 'Light baked', description: 'Walking around and the shared walkthrough now show it. It bakes again by itself a little after each change while this editor is open.' });
    } catch (e) {
      if (!bakeStop.current) fail('The light could not be baked', e);
    } finally {
      bakingSig.current = null;
      setBaking(null);
    }
  };
  const canAutoBake = !!lightmap && !lightCurrent && webgl && !!data && (data.rooms.length > 0 || data.walls.length > 0)
    && baking === null && !photographing && !photo && !wireframe && !exterior && !showRender && !planView && levelView === 'all';
  useEffect(() => {
    if (!canAutoBake) return;
    const t = window.setTimeout(() => { if (document.visibilityState === 'visible') void bake(true); }, AUTO_BAKE_AFTER_MS);
    return () => window.clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-armed by every change to the home, which is what homeSigNow is
  }, [canAutoBake, homeSigNow]);
  useEffect(() => { if (bakingSig.current && bakingSig.current !== homeSigNow) bakeStop.current = true; }, [homeSigNow]);
  const photoStop = useRef(false);
  useEffect(() => () => { photoStop.current = true; bakeStop.current = true; }, []);
  const savePhoto = async (): Promise<boolean> => {
    if (!data || !canvasRef.current || !planFrameNow) return false;
    const shot = await canvasRef.current.picture();
    const room = [...walkableRooms(data.rooms), ...data.rooms].find((r) => cameraInRoom(shot.camera.position, r, data.levels, planFrameNow));
    if (!room) throw new Error('Stand inside a room first: a picture belongs to the room it is taken in.');
    const path = await sceneStudioService.uploadCapture(data.scene, shot.blob, 'view');
    const saved = await sceneStudioService.saveRender({
      floor_plan_id: sceneId, parent_render_id: null, kind: 'full', edited_object_id: null,
      camera: shot.camera as unknown as Record<string, unknown>, capture_path: null, id_pass_path: null, id_map: {},
      style_reference_url: null, style_label: 'Photo Mode', colour_plan: null, instruction: null, image_url: publicUrl(path),
      layout_snapshot: layoutOf(objects, finishes), source: 'photo_mode', room_sig: roomSignature(room.id, objects, surfaces, finishes),
    });
    setRenders((list) => [saved, ...list]);
    onRendered?.({ image_url: saved.image_url, label: `${room.name}, Photo Mode`, credits_used: 0, kind: 'full' });
    return true;
  };
  const takePhoto = async () => {
    try {
      if (await savePhoto()) toast({ title: 'Picture saved', description: 'It is in the conversation, and the shared walkthrough ends this room on it.' });
    } catch (e) { fail('The picture could not be saved', e); }
  };
  const photographRooms = async () => {
    if (!data || !planFrameNow || photographing) return;
    photoStop.current = false;
    clearStage();
    setWalkRoomId(undefined);
    setPhoto(true);
    let done = 0;
    try {
      await in3d();
      const ordered = walkableRooms(data.rooms);
      const { walk } = walkPlanOf(data.rooms, data.walls, objects, [], data.levels);
      for (let i = 0; i < ordered.length; i++) {
        setPhotographing(`${ordered[i].name} (${i + 1} of ${ordered.length})`);
        const old = shotOf(ordered[i]);
        const pose = (old?.camera as unknown as Pose | null) ?? roomPoses(walk[i])[1];
        setPhotoSamples({ n: 0, settled: false, preparing: true });
        canvasRef.current?.setPose(pose);
        await wait(1500);
        for (const until = performance.now() + PHOTO_LIMIT_MS; performance.now() < until && !photoStop.current && !photoNow.current.settled;) await wait(500);
        if (photoStop.current) break;
        if (!photoNow.current.settled) throw new Error(`${ordered[i].name} took too long on this device.`);
        if (await savePhoto()) done += 1;
      }
      if (done) toast({ title: `${count(done, 'room')} photographed`, description: 'The pictures are in the conversation, and the shared walkthrough ends each room on its own.' });
    } catch (e) {
      fail(done ? `${count(done, 'room')} photographed, then it stopped` : 'The rooms could not be photographed', e);
    } finally {
      setPhotographing(null);
      setPhoto(photo);
    }
  };

  return {
    planFrameNow, homeSigNow, lightmap, lightCurrent, baking, bake: () => void bake(), stopBake: () => { bakeStop.current = true; },
    photographing, photographRooms, takePhoto, stopPhotographs: () => { photoStop.current = true; },
  };
}

export type LightAndPhotos = ReturnType<typeof useLightAndPhotos>;
