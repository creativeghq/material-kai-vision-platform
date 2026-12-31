import { useCallback, useEffect, useRef, useState } from 'react';

import type { ChoiceDraft } from '@/components/features/scenestudio/ClientChoices';
import { targetOf } from '@/components/features/scenestudio/editor/sceneWords';
import { useToast } from '@/hooks/use-toast';
import { decorOfRow, type BoardDecorRef } from '@/lib/scene/boardDecor';
import { SCENE_SLOT_LABELS, type SceneObjectSlot } from '@/lib/scene/sceneReadSchema';
import { surfaceKey } from '@/lib/scene/sceneSurfaces';
import { readStalled, restoreObjects } from '@/lib/scene/sceneUndo';
import {
  sceneStudioService,
  type SceneData, type SceneObject, type SceneObjectFinish, type SceneProduct, type SceneRender, type SceneSurface, type SceneView,
} from '@/services/sceneStudioService';

interface Snapshot { objects: SceneObject[]; surfaces: SceneSurface[]; finishes: SceneObjectFinish[] }
type SceneChoiceField = 'client_look' | 'room_style' | 'cabinet_hardware';

export function useSceneDocument(id: string, opened: number | undefined) {
  const { toast } = useToast();
  const [data, setData] = useState<SceneData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [objects, setObjects] = useState<SceneObject[]>([]);
  const [surfaces, setSurfaces] = useState<SceneSurface[]>([]);
  const [finishes, setFinishes] = useState<SceneObjectFinish[]>([]);
  const [products, setProducts] = useState<Record<string, SceneProduct>>({});
  const [renders, setRenders] = useState<SceneRender[]>([]);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const openedWith = useRef<SceneObject[]>([]);
  const dragStart = useRef<Snapshot | null>(null);
  const [views, setViews] = useState<SceneView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<number | undefined>(undefined);
  const [productsSaved, setProductsSaved] = useState(0);

  const fail = (title: string, e: unknown) => toast({ title, description: e instanceof Error ? e.message : undefined, variant: 'destructive' });

  const apply = useCallback((d: SceneData) => {
    setData(d);
    setObjects(d.objects);
    setSurfaces(d.surfaces);
    setFinishes(d.finishes);
    setProducts(d.products);
    setRenders(d.renders);
    setViews(d.views);
    openedWith.current = d.objects;
    setHistory([]);
  }, []);

  const saving = useRef({ tail: Promise.resolve(), pending: 0, failed: false });
  const openScene = useRef(id);
  openScene.current = id;
  const load = useCallback(async () => {
    try {
      await saving.current.tail;
      const d = await sceneStudioService.load(id);
      if (openScene.current !== id) return;
      if (!d) { setLoadError('This 3D room does not exist or you cannot open it.'); return; }
      apply(d);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'The 3D room could not be loaded.');
    }
  }, [id, apply]);

  useEffect(() => { void load().then(() => setLoadedFor(opened)); }, [load, opened]);

  const stalledRead = !!data && readStalled(data.scene);
  const reading = data?.scene.extract_status === 'extracting' && !stalledRead;
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(async () => {
      try {
        const s = await sceneStudioService.getScene(id);
        if (s && s.extract_status !== 'extracting') void load();
        else if (s) setData((d) => (d ? { ...d, scene: s } : d));
      } catch { /* the next tick tries again */ }
    }, 3000);
    return () => clearInterval(t);
  }, [reading, id, load]);

  const forget = () => setHistory((h) => h.slice(0, -1));
  const remember = () => setHistory((h) => [...h.slice(-49), { objects, surfaces, finishes }]);

  const keepProduct = (p: SceneProduct) => setProducts((map) => ({ ...map, [p.id]: p }));

  const persistObjects = (next: SceneObject[], prev: SceneObject[]) => {
    const before = new Map(prev.map((o) => [o.id, o]));
    const changed = next.filter((o) => JSON.stringify(before.get(o.id)) !== JSON.stringify(o));
    if (!changed.length) return;
    const q = saving.current;
    q.pending += 1;
    q.tail = q.tail.then(async () => {
      try {
        await sceneStudioService.saveObjects(id, changed, prev);
        if (changed.some((o) => o.product_id || before.get(o.id)?.product_id)) setProductsSaved((n) => n + 1);
      } catch (e) { q.failed = true; fail('The change could not be saved', e); }
      q.pending -= 1;
      if (q.pending || !q.failed) return;
      const kept = await sceneStudioService.load(id).catch(() => null);
      if (kept && !q.pending && openScene.current === id) { q.failed = false; apply(kept); }
    });
  };

  const changeObjects = (fn: (list: SceneObject[]) => SceneObject[]) => {
    remember();
    const next = fn(objects);
    setObjects(next);
    persistObjects(next, objects);
  };

  const patchObject = (objId: string, patch: Partial<SceneObject>) =>
    changeObjects((list) => list.map((o) => (o.id === objId ? { ...o, ...patch } : o)));

  const onMoveObject = (objId: string, patch: Partial<SceneObject>, commit: boolean) => {
    if (!dragStart.current) dragStart.current = { objects, surfaces, finishes };
    setObjects((list) => list.map((o) => (o.id === objId ? { ...o, ...patch } : o)));
    if (commit) {
      const start = dragStart.current;
      dragStart.current = null;
      setHistory((h) => [...h.slice(-49), start]);
      const next = start.objects.map((o) => (o.id === objId ? { ...o, ...patch } : o));
      persistObjects(next, start.objects);
    }
  };

  const removeObject = (objId: string) => {
    patchObject(objId, { removed_at: new Date().toISOString() });
    if (selectedId === objId) setSelectedId(null);
  };
  const restoreObject = (objId: string) => patchObject(objId, { removed_at: null });
  const deleteForever = async (objId: string) => {
    try {
      await saving.current.tail;
      await sceneStudioService.deleteObject(objId);
      setObjects((list) => list.filter((o) => o.id !== objId));
      setHistory((h) => h.map((snap) => ({ ...snap, objects: snap.objects.filter((o) => o.id !== objId) })));
      openedWith.current = openedWith.current.filter((o) => o.id !== objId);
    } catch (e) { fail('The object could not be deleted', e); }
  };
  const emptyRoom = () => {
    const now = new Date().toISOString();
    changeObjects((list) => list.map((o) => (o.removed_at ? o : { ...o, removed_at: now })));
    setSelectedId(null);
  };
  const resetLayout = () => changeObjects((list) => restoreObjects(list, openedWith.current, new Date().toISOString()));

  const undo = async () => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    const back = restoreObjects(objects, last.objects, new Date().toISOString());
    setObjects(back);
    persistObjects(back, objects);
    const now = new Map(surfaces.map((s) => [surfaceKey(s), s]));
    const restored = new Map(last.surfaces.map((s) => [surfaceKey(s), s]));
    const restoredRows: SceneSurface[] = [];
    try {
      await sceneStudioService.clearSurfaces([...now].filter(([key]) => !restored.has(key)).map(([, s]) => s.id));
      for (const [key, old] of restored) {
        const cur = now.get(key);
        if (cur && cur.product_id === old.product_id && cur.colour_hex === old.colour_hex && cur.band_to_mm === old.band_to_mm) { restoredRows.push(cur); continue; }
        restoredRows.push(await sceneStudioService.setSurface(id, targetOf(old), { product_id: old.product_id, colour_hex: old.colour_hex }));
      }
      setSurfaces(restoredRows);
      const nowF = new Map(finishes.map((f) => [`${f.object_id}:${f.slot}`, f]));
      const wasF = new Map(last.finishes.map((f) => [`${f.object_id}:${f.slot}`, f]));
      await sceneStudioService.clearObjectFinishes([...nowF].filter(([key]) => !wasF.has(key)).map(([, f]) => f.id));
      const restoredF: SceneObjectFinish[] = [];
      for (const [key, old] of wasF) {
        const cur = nowF.get(key);
        if (cur && cur.product_id === old.product_id && cur.colour_hex === old.colour_hex && JSON.stringify(decorOfRow(cur)) === JSON.stringify(decorOfRow(old))) { restoredF.push(cur); continue; }
        restoredF.push(await sceneStudioService.setObjectFinish(id, old.object_id, old.slot, { product_id: old.product_id, colour_hex: old.colour_hex, decor: decorOfRow(old) }));
      }
      setFinishes(restoredF);
    } catch (e) {
      fail('The paint could not be undone', e);
      void load();
    }
  };

  const setSlot = async (o: SceneObject, slot: SceneObjectSlot, patch: { product: SceneProduct | null; colour_hex: string | null; decor?: BoardDecorRef | null }) => {
    remember();
    try {
      const saved = await sceneStudioService.setObjectFinish(id, o.id, slot, { product_id: patch.product?.id ?? null, colour_hex: patch.colour_hex, decor: patch.decor ?? null });
      if (patch.product) keepProduct(patch.product);
      setFinishes((list) => [...list.filter((f) => !(f.object_id === o.id && f.slot === slot)), saved]);
    } catch (e) { forget(); fail(`The ${SCENE_SLOT_LABELS[slot].toLowerCase()} could not be changed`, e); }
  };
  const resetSlot = async (o: SceneObject, slot: SceneObjectSlot) => {
    const row = finishes.find((f) => f.object_id === o.id && f.slot === slot);
    if (!row) return;
    remember();
    try {
      await sceneStudioService.clearObjectFinishes([row.id]);
      setFinishes((list) => list.filter((f) => f.id !== row.id));
    } catch (e) { forget(); fail('The material could not be reset', e); }
  };

  const offerChoice = async (draft: ChoiceDraft): Promise<boolean> => {
    try {
      const saved = await sceneStudioService.offerChoice(id, draft);
      setData((d) => (d ? { ...d, choices: [...d.choices, saved] } : d));
      return true;
    } catch (e) { fail('The choice could not be offered', e); return false; }
  };
  const withdrawChoice = async (choiceId: string) => {
    try {
      await sceneStudioService.withdrawChoice(choiceId);
      setData((d) => (d ? { ...d, choices: d.choices.filter((c) => c.id !== choiceId) } : d));
    } catch (e) { fail('The choice could not be removed', e); }
  };
  const setObjectProduct = (objId: string, p: SceneProduct | null) => {
    if (p) keepProduct(p);
    patchObject(objId, { product_id: p?.id ?? null, ...(p ? { label: p.name.slice(0, 200) } : {}) });
  };

  const setCallout = async (obj: SceneObject, on: boolean, note: string | null) => {
    const before = { callout: obj.callout ?? false, callout_note: obj.callout_note ?? null };
    setObjects((list) => list.map((o) => (o.id === obj.id ? { ...o, callout: on, callout_note: note } : o)));
    try {
      await sceneStudioService.setCallout(obj.id, on, note);
    } catch (e) {
      setObjects((list) => list.map((o) => (o.id === obj.id ? { ...o, ...before } : o)));
      fail('The label could not be saved', e);
    }
  };

  const patchScene = (patch: Partial<SceneData['scene']>) => setData((d) => (d ? { ...d, scene: { ...d.scene, ...patch } } : d));
  const changeScene = async <K extends SceneChoiceField>(key: K, value: SceneData['scene'][K], save: (sceneId: string) => Promise<void>, failed: string) => {
    if (!data) return;
    const previous = data.scene[key];
    patchScene({ [key]: value });
    try { await save(data.scene.id); } catch (e) { patchScene({ [key]: previous }); fail(failed, e); }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); void undo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return {
    data, setData, loadError, objects, setObjects, surfaces, setSurfaces, finishes, products, renders, setRenders, views, setViews,
    selectedId, setSelectedId, loadedFor, reading, stalledRead, productsSaved, canUndo: history.length > 0,
    load, fail, toast, remember, forget, keepProduct, changeObjects, patchObject, onMoveObject, removeObject, restoreObject, deleteForever, emptyRoom, resetLayout,
    undo, setSlot, resetSlot, offerChoice, withdrawChoice, setObjectProduct, setCallout, patchScene, changeScene,
  };
}

export type SceneDocument = ReturnType<typeof useSceneDocument>;
