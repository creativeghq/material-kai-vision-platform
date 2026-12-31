import { useEffect, useMemo, useState } from 'react';

import { areaLabel } from '@/components/features/scenestudio/editor/sceneWords';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import { facadeAreaM2, outdoorAreas, roofPlan } from '@/lib/scene/envelope';
import { sceneStudioService, type SceneView } from '@/services/sceneStudioService';

const TOUR_STOP_MS = 4000;

export function useViews({ data, views, setViews, fail }: SceneDocument, stage: Stage) {
  const { canvasRef, touring, setTouring, planView, eyeLevel, setFocusRoomId, setExterior, setOpenRoof, setLevelView, setWalkRoomId, setShowRender } = stage;
  const [tourStop, setTourStop] = useState<{ title: string; caption: string | null; n: number; of: number } | null>(null);
  const [viewDialog, setViewDialog] = useState<'new' | 'manage' | null>(null);
  const [newView, setNewView] = useState({ name: '', caption: '' });

  const envelope = useMemo(() => {
    if (!data) return null;
    const outdoorM2 = outdoorAreas(data.rooms).reduce((s, a) => s + a.areaM2, 0);
    const roofM2 = data.roofs.reduce((s, r) => s + (roofPlan(r, data.levels, data.rooms)?.slopeAreaM2 ?? 0), 0);
    const facadeM2 = data.roofs.length || data.facades.length ? facadeAreaM2(data.walls, data.openings, data.rooms, data.levels) : 0;
    return outdoorM2 || roofM2 || facadeM2 ? { outdoorM2, roofM2, facadeM2 } : null;
  }, [data]);
  useEffect(() => {
    if (!touring || !data || planView) { setTourStop(null); return; }
    const hasOutside = data.roofs.length > 0 || data.rooms.some((r) => r.outdoor_kind) || (data.scene.site_outline?.length ?? 0) >= 3;
    const outsideStop = hasOutside && !views.length
      ? [{ title: 'Outside', caption: envelope ? `Garden ${envelope.outdoorM2.toFixed(0)} m² · Roof ${envelope.roofM2.toFixed(0)} m²` : null, go: () => { setFocusRoomId(null); setExterior(true); setOpenRoof(false); setLevelView('all'); canvasRef.current?.resetView(); } }]
      : [];
    const stops = views.length
      ? views.map((v) => ({ title: v.name, caption: v.caption, go: () => { setFocusRoomId(null); canvasRef.current?.flyTo(v.camera); } }))
      : [...outsideStop, ...data.rooms.filter((r) => r.outline.length > 2 && !r.outdoor_kind && !r.floor_void).map((r) => ({
        title: r.name, caption: `${areaLabel(r.outline)}`, go: () => { setExterior(false); setFocusRoomId(r.id); canvasRef.current?.focusRoom(r.id, eyeLevel); },
      }))];
    let i = 0;
    const step = () => {
      if (i < stops.length) {
        setWalkRoomId(undefined);
        setShowRender(false);
        stops[i].go();
        setTourStop({ title: stops[i].title, caption: stops[i].caption, n: i + 1, of: stops.length });
        i += 1;
        return;
      }
      setFocusRoomId(null);
      canvasRef.current?.resetView();
      setTouring(false);
    };
    step();
    const timer = window.setInterval(step, TOUR_STOP_MS);
    return () => window.clearInterval(timer);
  }, [touring, planView, data, eyeLevel, views, envelope, canvasRef, setExterior, setFocusRoomId, setLevelView, setOpenRoof, setShowRender, setTouring, setWalkRoomId]);

  const saveView = async () => {
    const pose = canvasRef.current?.pose();
    if (!data || !pose || !newView.name.trim()) return;
    try {
      const saved = await sceneStudioService.addView(data.scene.id, {
        name: newView.name, caption: newView.caption || null, camera: pose, sort_order: (views.at(-1)?.sort_order ?? 0) + 10,
      });
      setViews((list) => [...list, saved]);
      setViewDialog(null);
      setNewView({ name: '', caption: '' });
    } catch (e) { fail('The view could not be saved', e); }
  };

  const editView = async (id: string, patch: Partial<Pick<SceneView, 'name' | 'caption' | 'camera'>>) => {
    if (patch.name !== undefined && !patch.name.trim()) return;
    const before = views;
    setViews((list) => list.map((v) => (v.id === id ? { ...v, ...patch } : v)));
    try { await sceneStudioService.updateView(id, patch); } catch (e) { setViews(before); fail('The view could not be saved', e); }
  };

  const moveView = async (id: string, by: -1 | 1) => {
    const list = [...views];
    const at = list.findIndex((v) => v.id === id);
    const to = at + by;
    if (at < 0 || to < 0 || to >= list.length) return;
    [list[at], list[to]] = [list[to], list[at]];
    const renumbered = list.map((v, i) => ({ ...v, sort_order: (i + 1) * 10 }));
    setViews(renumbered);
    try {
      await Promise.all(renumbered.filter((v) => v.sort_order !== views.find((o) => o.id === v.id)?.sort_order)
        .map((v) => sceneStudioService.updateView(v.id, { sort_order: v.sort_order })));
    } catch (e) { setViews(views); fail('The order could not be saved', e); }
  };

  const removeView = async (id: string) => {
    const before = views;
    setViews((list) => list.filter((v) => v.id !== id));
    try { await sceneStudioService.deleteView(id); } catch (e) { setViews(before); fail('The view could not be deleted', e); }
  };

  return { envelope, tourStop, viewDialog, setViewDialog, newView, setNewView, saveView, editView, moveView, removeView };
}

export type Views = ReturnType<typeof useViews>;
