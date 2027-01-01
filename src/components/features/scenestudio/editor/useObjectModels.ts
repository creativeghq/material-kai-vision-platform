import { useCallback, useEffect, useMemo, useState } from 'react';

import type { LibraryOption } from '@/components/features/scenestudio/LibraryFind';
import { cropFromRender, objectsSeenIn } from '@/components/features/scenestudio/editor/objectCrop';
import { count, finishImage } from '@/components/features/scenestudio/editor/sceneWords';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { DESCRIBABLE_KINDS, FREE_STANDING_KINDS, LIBRARY_MODEL_KINDS, SCENE_SLOT_LABELS, slotsForKind } from '@/lib/scene/sceneReadSchema';
import { describeObjectFinishes } from '@/lib/scene/sceneSurfaces';
import { modelStalled } from '@/lib/scene/sceneUndo';
import { sceneLibraryService } from '@/services/sceneLibraryService';
import { publicUrl, sceneStudioService, type ModelReference, type SceneObject } from '@/services/sceneStudioService';

export const creditsLabel = (n: number | null) => (n == null ? '' : ` (${n} credits)`);

export function useObjectModels(sceneId: string, doc: SceneDocument) {
  const { data, objects, setObjects, surfaces, finishes, products, renders, fail, toast } = doc;
  const [making3d, setMaking3d] = useState<string | null>(null);
  const [words, setWords] = useState<Record<string, string>>({});
  const [credits3d, setCredits3d] = useState<{ standard: number | null; premium: number | null; texture: number | null; described: number | null }>({ standard: null, premium: null, texture: null, described: null });
  useEffect(() => {
    let live = true;
    void sceneStudioService.make3dCredits().then((c) => { if (live) setCredits3d(c); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const describeFinishes = (o: SceneObject): string => describeObjectFinishes(o, finishes, products);
  const refreshModels = useCallback(async () => {
    const states = new Map((await sceneStudioService.objectModelStates(sceneId)).map((r) => [r.id, r]));
    setObjects((list) => list.map((o) => (states.has(o.id) ? { ...o, ...states.get(o.id) } : o)));
  }, [sceneId, setObjects]);
  const staleModels = new Set(objects.filter((o) => o.model_status === 'ready' && (o.model_finish ?? '') !== describeFinishes(o)).map((o) => o.id));
  const modelUrls = useMemo(() => Object.fromEntries(objects.flatMap((o) => {
    if (o.model_status === 'ready' && o.model_storage_path) return [[o.id, publicUrl(o.model_storage_path)]];
    const own = o.product_id ? products[o.product_id]?.modelUrl : null;
    return own ? [[o.id, own]] : [];
  })), [objects, products]);

  const inProgress = (o: SceneObject) => o.model_status === 'processing' && !modelStalled(o);

  const [ownKinds, setOwnKinds] = useState<Record<string, number>>({});
  const sellingWorkspace = data?.scene.workspace_id;
  useEffect(() => {
    if (!sellingWorkspace) return;
    let live = true;
    sceneLibraryService.ownKinds(sellingWorkspace).then((k) => { if (live) setOwnKinds(k); }, (e) => console.error('scene_own_kinds', e));
    return () => { live = false; };
  }, [sellingWorkspace]);
  const makeOwn3d = async (productIds: string[], kind: string): Promise<number> => {
    if (!sellingWorkspace) return 0;
    let started = 0;
    for (const productId of productIds) {
      try { await sceneStudioService.make3d({ product_id: productId, workspace_id: sellingWorkspace, object_kind: kind }); started++; }
      catch (e) { if (!started) throw e; console.error('make3d', productId, e); }
    }
    return started;
  };

  const libraryOptions = (o: SceneObject): LibraryOption[] => {
    if (o.product_id || inProgress(o)) return [];
    if (modelUrls[o.id]) return o.library_asset_id && ownKinds[o.kind] ? [{ label: '3D Model', target: { kind: 'object', object_id: o.id }, model: true, ownReady: ownKinds[o.kind] }] : [];
    const own = finishes.filter((f) => f.object_id === o.id);
    const parts: LibraryOption[] = slotsForKind(o.kind).filter((slot) => !own.some((f) => f.slot === slot && f.product_id))
      .map((slot) => ({ label: SCENE_SLOT_LABELS[slot], target: { kind: 'finish', object_id: o.id, slot } }));
    return LIBRARY_MODEL_KINDS.has(o.kind) ? [{ label: '3D Model', target: { kind: 'object', object_id: o.id }, model: true }, ...parts] : parts;
  };
  const describable = (o: SceneObject) => !o.product_id && !inProgress(o) && DESCRIBABLE_KINDS.has(o.kind);
  const describedAs = (o: SceneObject) => words[o.id] ?? o.model_quality?.description;
  const roomLibraryOptions = (roomId: string): LibraryOption[] => (['floor', 'walls', 'ceiling'] as const)
    .filter((surface) => !surfaces.some((s) => s.room_id === roomId && s.surface === surface && !s.wall_id && s.product_id))
    .map((surface) => ({ label: surface === 'floor' ? 'Floor' : surface === 'walls' ? 'Walls' : 'Ceiling', target: { kind: 'surface', room_id: roomId, surface } }));
  const anyProcessing = objects.some(inProgress);
  useEffect(() => {
    if (!anyProcessing) return;
    const t = setInterval(async () => {
      try {
        await refreshModels();
      } catch { /* the next tick tries again */ }
    }, 5000);
    return () => clearInterval(t);
  }, [anyProcessing, refreshModels]);

  const make3d = async (o: SceneObject, quiet = false, premium = false, reference?: ModelReference) => {
    if (!data || (making3d && !quiet)) return false;
    setMaking3d(o.id);
    try {
      const fin = describeFinishes(o);
      const finish = fin ? { description: fin, image_url: finishImage(o, doc) } : undefined;
      const result = o.product_id
        ? await sceneStudioService.make3d({
          product_id: o.product_id, workspace_id: data.scene.workspace_id, floor_plan_object_id: o.id, finish, ...(premium ? { quality: 'premium' as const } : {}),
        })
        : await sceneStudioService.make3d({ floor_plan_object_id: o.id, ...(reference ? { reference } : await cropFromRender(o, renders, data.scene)), finish });
      await refreshModels().catch(() => undefined);
      if (quiet) return result.charged ? (result.credits_used ?? 0) : 0;
      const kind = premium ? 'Premium 3D model' : '3D model';
      toast({
        title: result.status === 'ready' ? `${o.label} is now 3D` : `Making the ${kind} of ${o.label}`,
        description: result.charged
          ? `${result.credits_used ?? 0} credits used.${result.status === 'processing' ? ` It appears in the room in ${premium ? 'about three minutes' : 'about a minute'}.` : ''}`
          : result.status === 'ready'
            ? `It already had a ${kind}, so it was placed for free.`
            : 'Another 3D model of it is being made right now. Try again in a minute; nothing was charged.',
      });
      return 0;
    } catch (e) {
      if (!quiet) fail('The object could not be made 3D', e);
      void refreshModels().catch(() => undefined);
      return false;
    } finally {
      setMaking3d(null);
    }
  };

  const makeDescribed = async (o: SceneObject, description: string): Promise<boolean> => {
    setMaking3d(o.id);
    setWords((w) => ({ ...w, [o.id]: description }));
    try {
      const fin = describeFinishes(o);
      const r = await sceneStudioService.make3d({ floor_plan_object_id: o.id, description, finish: fin ? { description: fin } : undefined });
      await refreshModels().catch(() => undefined);
      toast(r.charged
        ? { title: `Making ${o.label} from your description`, description: `${r.credits_used ?? 0} credits used. It is checked before it appears in the room, in about a minute; if it does not pass, the credits come back.` }
        : { title: `${o.label} is already being made`, description: 'Nothing was charged.' });
      return true;
    } catch (e) {
      fail('The piece could not be made', e);
      void refreshModels().catch(() => undefined);
      return false;
    } finally { setMaking3d(null); }
  };

  const twinSig = objects.filter((o) => !o.removed_at).map((o) => `${o.id}:${o.room_id}:${o.kind}:${o.label}:${o.product_id}`).join('|')
    + finishes.map((f) => `${f.object_id}:${f.slot}:${f.product_id}:${f.colour_hex}:${f.decor_code}`).join('|');
  const [twinKeys, setTwinKeys] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => { sceneStudioService.twinKeys(sceneId).then((k) => { if (live) setTwinKeys(k); }).catch(() => undefined); }, 800);
    return () => { live = false; window.clearTimeout(t); };
  }, [sceneId, twinSig]);
  const twinsOf = (o: SceneObject) => (twinKeys[o.id] ? objects.filter((x) => x.id !== o.id && !x.removed_at && twinKeys[x.id] === twinKeys[o.id]) : []);
  const shareModel = async (o: SceneObject) => {
    try {
      const n = await sceneStudioService.shareModelWithTwins(o.id);
      await refreshModels().catch(() => undefined);
      toast({ title: n ? `${count(n, 'matching piece')} now ${n === 1 ? 'shows' : 'show'} this model` : 'They already show this model' });
    } catch (e) { fail('The model could not be shared', e); }
  };
  const batchCandidates = objects.filter((o) => !o.removed_at && FREE_STANDING_KINDS.has(o.kind) && o.model_status !== 'ready' && !inProgress(o));
  const [visibleIds, setVisibleIds] = useState<Set<string> | null>(null);
  const idPassKey = renders.filter((r) => r.id_pass_path).map((r) => r.id).join(',');
  useEffect(() => {
    let live = true;
    setVisibleIds(null);
    void objectsSeenIn(renders).then((ids) => { if (live) setVisibleIds(ids); }).catch(() => { if (live) setVisibleIds(new Set()); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idPassKey]);
  const inRender = (o: SceneObject) => !!o.product_id || !!visibleIds?.has(o.id);
  const batchReady = batchCandidates.filter(inRender);
  const readyTwin = (o: SceneObject) => twinsOf(o).find((t) => t.model_status === 'ready' && !staleModels.has(t.id));
  const batchPaid = batchReady.filter((o, i) => !readyTwin(o) && !twinsOf(o).some(inProgress) && !batchReady.slice(0, i).some((p) => twinKeys[p.id] && twinKeys[p.id] === twinKeys[o.id]));
  const batchCost = credits3d.standard == null ? null : batchPaid.length * credits3d.standard;
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const runBatch = async () => {
    setBatchOpen(false);
    const list = [...batchPaid];
    const sources = [...new Set(batchReady.map(readyTwin).filter((t): t is SceneObject => !!t))];
    let shared = 0;
    for (const t of sources) shared += await sceneStudioService.shareModelWithTwins(t.id).catch(() => 0);
    if (shared) await refreshModels().catch(() => undefined);
    if (!list.length) {
      toast({ title: shared ? `${count(shared, 'matching piece')} now ${shared === 1 ? 'shows' : 'show'} a model that was already made` : 'Nothing new to make', description: 'No credits used.' });
      return;
    }
    setBatchProgress({ done: 0, total: list.length, failed: 0 });
    let failed = 0;
    let credits = 0;
    for (let i = 0; i < list.length; i++) {
      const used = await make3d(list[i], true);
      if (used === false) failed++; else credits += used;
      setBatchProgress({ done: i + 1, total: list.length, failed });
    }
    toast({
      ...(failed === list.length ? { variant: 'destructive' as const } : {}),
      title: `${list.length - failed} of ${list.length} objects are being made 3D`,
      description: `${credits} credits used.${failed ? ` ${failed} could not start and cost nothing.` : ''}${failed < list.length ? ' They appear in the room over the next minutes.' : ''}`,
    });
    setBatchProgress(null);
  };

  return {
    credits3d, making3d, make3d, makeDescribed, describable, describedAs, makeOwn3d, modelUrls, staleModels, inProgress, describeFinishes, libraryOptions, roomLibraryOptions, twinsOf, shareModel,
    visibleIds, inRender, batchCandidates, batchReady, batchPaid, batchCost, batchOpen, setBatchOpen, batchProgress, runBatch,
  };
}

export type ObjectModels = ReturnType<typeof useObjectModels>;
