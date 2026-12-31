import { useEffect, useMemo, useRef, useState } from 'react';

import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { FrontsState } from '@/components/features/scenestudio/editor/editorTypes';
import type { SceneCanvasHandle, SceneTool } from '@/components/features/scenestudio/SceneCanvas';
import type { LevelView } from '@/components/features/scenestudio/SceneLevels';

const hasWebGL2 = () => {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
};
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const CANVAS_OPENS_MS = 15_000;
const CANVAS_SETTLES_MS = 2000;
const FRESH_PHOTO = { n: 0, settled: false, preparing: true };

export function useStage({ data, fail, setSelectedId }: Pick<SceneDocument, 'data' | 'fail' | 'setSelectedId'>) {
  const canvasRef = useRef<SceneCanvasHandle>(null);
  const [tool, setTool] = useState<SceneTool>('view');
  const [wireframe, setWireframe] = useState(false);
  const [fronts, setFronts] = useState<FrontsState>('closed');
  const [sunHour, setSunHour] = useState<number | null>(null);
  const [night, setNight] = useState(false);
  const [showRender, setShowRender] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [photoSamples, setPhotoSamples] = useState<{ n: number; settled: boolean; preparing: boolean }>(FRESH_PHOTO);
  const photoNow = useRef(photoSamples);
  photoNow.current = photoSamples;
  const [focusRoomId, setFocusRoomId] = useState<string | null>(null);
  const [eyeLevel, setEyeLevel] = useState(false);
  const [labels, setLabels] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [clean, setClean] = useState(false);
  const [touring, setTouring] = useState(false);
  const [walkRoomId, setWalkRoomId] = useState<string | null | undefined>(undefined);
  const [levelView, setLevelView] = useState<LevelView>('all');
  const [exterior, setExterior] = useState(false);
  const [planView, setPlanView] = useState(false);
  const exteriorRef = useRef(exterior);
  exteriorRef.current = exterior;
  const [openRoof, setOpenRoof] = useState(false);
  const walking = walkRoomId !== undefined;
  useEffect(() => { if (walking || touring || photo) setPlanView(false); }, [walking, touring, photo]);
  const startWalk = (roomId: string | null) => { setShowRender(false); setSelectedId(null); setTool('view'); setWalkRoomId(roomId ?? focusRoomId ?? data?.rooms[0]?.id ?? null); };
  const webgl = useMemo(hasWebGL2, []);

  /** The 3D canvas, opened first when the 2D plan is on: the plan takes the canvas off the page. */
  const openCanvas = async (): Promise<SceneCanvasHandle> => {
    setPlanView(false);
    for (const until = Date.now() + CANVAS_OPENS_MS; !canvasRef.current && Date.now() < until;) await wait(100);
    if (!canvasRef.current) throw new Error('The 3D view is not open on this device.');
    return canvasRef.current;
  };
  /** The canvas ready to be pictured: one that has just opened first gets time to load its furniture. */
  const in3d = async (): Promise<SceneCanvasHandle> => {
    const opening = !canvasRef.current;
    const canvas = await openCanvas();
    if (opening) await wait(CANVAS_SETTLES_MS);
    return canvas;
  };
  const go = (move: (canvas: SceneCanvasHandle) => void) => {
    setShowRender(false);
    void openCanvas().then(move).catch((e) => fail('The view could not be opened', e));
  };
  const goToRoom = (roomId: string | undefined, inside: boolean) => {
    if (!roomId) return;
    setWalkRoomId(undefined);
    setFocusRoomId(roomId);
    go((c) => c.focusRoom(roomId, inside));
  };
  const wholeHome = () => { setFocusRoomId(null); go((c) => c.resetView()); };
  const pickLight = (hour: number | null, dark = false) => { setNight(dark); setSunHour(hour); };
  const togglePhoto = (on: boolean) => { setPhoto(on); setWireframe(false); setPhotoSamples(FRESH_PHOTO); };
  /** The whole home, still and undecorated, before the light, a photograph or a 360° view is made from it. */
  const clearStage = () => {
    setShowRender(false); setSelectedId(null); setTool('view'); setWireframe(false); setPhoto(false);
    setLevelView('all'); setExterior(false); setTouring(false); setAutoRotate(false);
  };

  return {
    canvasRef, webgl, tool, setTool, wireframe, setWireframe, fronts, setFronts, sunHour, night, pickLight, showRender, setShowRender,
    photo, setPhoto, togglePhoto, photoSamples, setPhotoSamples, photoNow, focusRoomId, setFocusRoomId, eyeLevel, setEyeLevel, labels, setLabels,
    autoRotate, setAutoRotate, clean, setClean, touring, setTouring, walkRoomId, setWalkRoomId, walking, startWalk, levelView, setLevelView,
    exterior, setExterior, exteriorRef, planView, setPlanView, openRoof, setOpenRoof, in3d, go, goToRoom, wholeHome, clearStage,
  };
}

export type Stage = ReturnType<typeof useStage>;
