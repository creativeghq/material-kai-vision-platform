import { useEffect, useMemo, useRef, useState } from 'react';

import type { RegionEditResult } from '@/components/features/ai/RegionEditCanvas';
import type { SceneEditorProps, SceneRenderedEvent } from '@/components/features/scenestudio/editor/editorTypes';
import { finishImage, layoutOf, materialImages, sceneLines } from '@/components/features/scenestudio/editor/sceneWords';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import { checkable, checkRender, designCrop, fidelityTargets, repairMask } from '@/components/features/scenestudio/renderCheck';
import type { SceneCanvasHandle } from '@/components/features/scenestudio/SceneCanvas';
import type { StyleChoice } from '@/components/features/scenestudio/ScenePanels';
import { applyColourPlan, colourPlanLines, defaultColourPlan, type ColourPlanEntry } from '@/lib/scene/colourPlan';
import { KITCHEN_KINDS } from '@/lib/scene/kitchenComposition';
import { elevationShot, elevationSignature, kitchenElevations, type DrawRun } from '@/lib/scene/kitchenDrawings';
import { levelAt } from '@/lib/scene/levels';
import type { FidelityRegion } from '@/lib/scene/renderFidelity';
import { compositeMasked, loadImage, objectMask, paintedMask } from '@/lib/scene/sceneCompositing';
import { describeBox, effectiveSize } from '@/lib/scene/sceneGeometry';
import { describeObjectFinishes, finishSignature } from '@/lib/scene/sceneSurfaces';
import { publicUrl, sceneStudioService, type SceneObject, type SceneProduct, type SceneRender } from '@/services/sceneStudioService';
import { loadVocabulary, type VocabularyTerm } from '@/services/vocabularies';

type NewRender = Parameters<typeof sceneStudioService.saveRender>[0];
const SQUARE_ON = 'A straight-on elevation of one kitchen wall: keep the flat, square-on view and every unit exactly where it is.';
const loadStyles = () => loadVocabulary('interior_styles');
const twoFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

const keptFrom = (r: SceneRender) => ({
  parent_render_id: r.id, camera: r.camera, capture_path: r.capture_path, id_pass_path: r.id_pass_path, id_map: r.id_map,
  style_reference_url: r.style_reference_url, style_label: r.style_label, colour_plan: r.colour_plan ?? null, layout_snapshot: r.layout_snapshot,
});

export function useRenders(
  sceneId: string, doc: SceneDocument, stage: Stage, paintProduct: SceneProduct | null,
  { onRendered, onBeforeAfter }: Pick<SceneEditorProps, 'onRendered' | 'onBeforeAfter'>,
) {
  const { data, objects, surfaces, finishes, products, renders, setRenders, setSelectedId, fail, toast } = doc;
  const { exteriorRef, in3d, photo, photoNow, showRender, setShowRender } = stage;
  const [activeRenderId, setActiveRenderId] = useState<string | null>(null);
  const [styleChoice, setStyleChoice] = useState<StyleChoice | null>(null);
  const [colourPlan, setColourPlan] = useState<ColourPlanEntry[]>([]);
  const [rendering, setRendering] = useState(false);
  const [applying, setApplying] = useState(false);
  const [checkingIds, setCheckingIds] = useState<Set<string>>(() => new Set());
  const [fixingKey, setFixingKey] = useState<string | null>(null);
  const checkTried = useRef(new Set<string>());
  const lazyCheck = useRef<(renderId: string) => void>(() => undefined);
  const [styles, setStyles] = useState<VocabularyTerm[]>([]);
  const [areaEditing, setAreaEditing] = useState(false);
  const [elevationProgress, setElevationProgress] = useState<string | null>(null);
  useEffect(() => { loadStyles().then(setStyles).catch(() => setStyles([])); }, []);

  const activeRender = renders.find((r) => r.id === activeRenderId) ?? null;
  const uncheckedShown = data && showRender && activeRender && activeRender.fidelity == null && checkable(activeRender) && !checkTried.current.has(activeRender.id) ? activeRender.id : null;
  useEffect(() => { if (uncheckedShown) lazyCheck.current(uncheckedShown); }, [uncheckedShown]);
  const viewed = useMemo(
    () => applyColourPlan(colourPlan, objects, finishes, surfaces, (data?.rooms ?? []).map((r) => r.id)),
    [colourPlan, objects, finishes, surfaces, data?.rooms],
  );

  const planFor = (choice: StyleChoice | null) => (choice?.kind === 'style' ? defaultColourPlan(choice.palette ?? [], objects) : []);
  const pickStyle = (choice: StyleChoice) => { setStyleChoice(choice); setColourPlan(planFor(choice)); setShowRender(false); };

  const chooseStyle = async (named: string | undefined, referenceUrl?: string): Promise<StyleChoice | null> => {
    const label = named?.trim();
    if (referenceUrl) return { kind: 'reference', url: referenceUrl, label: label || 'Reference' };
    if (!label) return styleChoice;
    const wanted = label.toLowerCase();
    const list = styles.length ? styles : await loadStyles().catch(() => []);
    const term = list.find((t) => t.label.toLowerCase() === wanted || t.value.toLowerCase() === wanted);
    if (!term) return { kind: 'style', value: wanted, label, brief: label };
    const meta = term.metadata as { brief?: string; palette?: string[] } | null;
    return { kind: 'style', value: term.value, label: term.label, brief: String(meta?.brief ?? term.label), palette: meta?.palette };
  };

  const keepPaid = (result: { image_url: string; credits_used: number }, label: string, kind: SceneRenderedEvent['kind'], e: unknown) => {
    onRendered?.({ image_url: result.image_url, label, credits_used: result.credits_used, kind });
    toast({
      title: 'Made, but not saved to this room',
      description: `${result.credits_used} credits used. The picture is in the conversation; do not make it again.${e instanceof Error ? ` ${e.message}` : ''}`,
      variant: 'destructive',
    });
  };

  const upload = (blob: Blob, tag: string) => {
    if (!data) throw new Error('The room is not loaded.');
    return sceneStudioService.uploadCapture(data.scene, blob, tag);
  };

  /** Pays for one picture and saves it. When saving fails the picture is handed to the conversation, and null comes back. */
  const makePicture = async (
    request: Record<string, unknown>, kind: SceneRenderedEvent['kind'], label: string, row: (imageUrl: string) => Promise<Omit<NewRender, 'floor_plan_id' | 'kind'>>,
  ): Promise<{ saved: SceneRender; credits: number } | null> => {
    const result = await sceneStudioService.generate({ ...request, model_tier: 'fast', workspace_id: data?.scene.workspace_id });
    let saved: SceneRender;
    try {
      saved = await sceneStudioService.saveRender({ floor_plan_id: sceneId, kind, ...await row(result.image_url) });
    } catch (e) {
      keepPaid(result, label, kind, e);
      return null;
    }
    setRenders((list) => [saved, ...list]);
    onRendered?.({ image_url: saved.image_url, label, credits_used: result.credits_used, kind });
    return { saved, credits: result.credits_used };
  };
  const show = (r: SceneRender) => { setActiveRenderId(r.id); setShowRender(true); };

  const runCheck = async (r: SceneRender) => {
    if (!data || !checkable(r)) return;
    checkTried.current.add(r.id);
    setCheckingIds((s) => new Set(s).add(r.id));
    try {
      const fidelity = await checkRender(r, fidelityTargets(r, objects, data.rooms));
      setRenders((list) => list.map((x) => (x.id === r.id ? { ...x, fidelity } : x)));
      await sceneStudioService.saveFidelity(r.id, fidelity);
    } catch (e) {
      fail('The render could not be checked against the design', e);
    } finally {
      setCheckingIds((s) => { const n = new Set(s); n.delete(r.id); return n; });
    }
  };

  lazyCheck.current = (renderId) => { const r = renders.find((x) => x.id === renderId); if (r) void runCheck(r); };

  const fixRegion = async (r: SceneRender, region: FidelityRegion, name: string) => {
    if (!data || fixingKey) return;
    setFixingKey(region.key);
    try {
      const { base, mask, box } = await repairMask(r, region);
      const o = region.kind === 'object' ? objects.find((x) => x.id === region.key) : undefined;
      const p = o?.product_id ? products[o.product_id] : undefined;
      const fin = o ? describeObjectFinishes(o, finishes, products) : '';
      const sample = (p?.imageUrl?.startsWith('https://') ? p.imageUrl : undefined) ?? (o ? finishImage(o, doc) : undefined)
        ?? publicUrl(await upload(await designCrop(r, region), 'design'));
      const what = o ? `the ${o.label}` : region.kind === 'area' ? 'the walls and floor' : `the ${region.label.toLowerCase()}`;
      const instruction = `Restore ${what} in the ${describeBox(box)} to its design: the first image shows its material and colour${fin ? ` (${fin})` : ''}. `
        + 'Remove everything the design does not have there: panelling, wainscoting, mouldings, battens, slats, fluting, grooves, tiles or a new colour. A plain surface stays plain and flat. '
        + 'Keep its shape, its position, the light and every other part of the picture exactly as it is.';
      const label = `${name} restored to the design`;
      const made = await makePicture(
        { mode: 'image-edit', reference_image_url: r.image_url, style_reference_url: sample, edit_instruction: instruction },
        o ? 'object_edit' : 'area_edit', label,
        async (url) => ({
          ...keptFrom(r), edited_object_id: o?.id ?? null, instruction,
          image_url: publicUrl(await upload(await compositeMasked(base, await loadImage(url), mask), 'repair')),
        }),
      );
      if (!made) return;
      show(made.saved);
      toast({ title: label, description: `${made.credits} credits used. Everything outside it is unchanged.` });
      void runCheck(made.saved);
    } catch (e) {
      fail(`${name} could not be fixed`, e);
    } finally {
      setFixingKey(null);
    }
  };

  const renderCapture = async (
    cap: Awaited<ReturnType<SceneCanvasHandle['capture']>>, choice: StyleChoice | null, plan: ColourPlanEntry[],
    as: { kind: 'full' | 'elevation'; label: string; camera: Record<string, unknown>; view?: 'exterior' | 'interior' },
  ) => {
    const [capturePath, idPath] = await Promise.all([upload(cap.colour, 'view'), upload(cap.idPass, 'ids')]);
    const outside = exteriorRef.current;
    const brief = choice?.kind === 'style' ? `${choice.label} — ${choice.brief}` : undefined;
    return makePicture({
      mode: 'scene-render',
      reference_image_url: publicUrl(capturePath),
      style: as.kind === 'elevation' ? (brief ? `${brief}. ${SQUARE_ON}` : SQUARE_ON) : brief,
      style_reference_url: choice?.kind === 'reference' ? choice.url : undefined,
      material_images: materialImages(data!, doc, outside),
      scene_objects: sceneLines(data!, doc, outside),
      colour_plan: colourPlanLines(plan),
      ...(as.view ? { scene_view: as.view } : {}),
    }, as.kind, as.label, async (url) => ({
      parent_render_id: null, edited_object_id: null, camera: { ...cap.camera, ...as.camera } as unknown as Record<string, unknown>,
      capture_path: capturePath, id_pass_path: idPath, id_map: cap.idMap,
      style_reference_url: choice?.kind === 'reference' ? choice.url : null, style_label: choice?.label ?? null, colour_plan: plan.length ? plan : null,
      instruction: null, image_url: url, layout_snapshot: layoutOf(objects, finishes),
    }));
  };

  const render = async (choice: StyleChoice | null, opts: { fromPhoto?: boolean } = {}): Promise<void> => {
    if (!data || rendering) return;
    setRendering(true);
    const plan = choice === styleChoice ? colourPlan : planFor(choice);
    setStyleChoice(choice);
    setColourPlan(plan);
    try {
      setShowRender(false);
      setSelectedId(null);
      const canvas = await in3d();
      await twoFrames();
      const cap = await canvas.capture({ photoFrame: photo && photoNow.current.n >= 24 });
      const outside = exteriorRef.current;
      const made = await renderCapture(cap, choice, plan, {
        kind: 'full', label: choice?.label ?? 'Render', view: outside ? 'exterior' : 'interior',
        camera: { ...(opts.fromPhoto ? { from_photo: true } : {}), ...(outside ? { exterior: true } : {}) },
      });
      if (!made) return;
      show(made.saved);
      void runCheck(made.saved);
      const photoPath = data.scene.source_storage_path;
      if (opts.fromPhoto && photoPath && data.scene.source_kind === 'photo') onBeforeAfter?.(publicUrl(photoPath), made.saved.image_url);
      toast({ title: 'Rendered', description: `${made.credits} credits used. The render is also in the conversation.` });
    } catch (e) {
      fail('The render failed', e);
    } finally {
      setRendering(false);
    }
  };

  const renderElevations = async (choice: StyleChoice | null): Promise<number> => {
    if (!data || rendering) return 0;
    const runs: DrawRun[] = objects.filter((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind)).map((o) => ({
      id: o.id, label: o.label, kind: o.kind, x_mm: o.x_mm, y_mm: o.y_mm, rotation_deg: o.rotation_deg,
      width_mm: o.width_mm, depth_mm: o.depth_mm, height_mm: o.height_mm, elevation_mm: o.elevation_mm, kitchen_layout: o.kitchen_layout, level_index: o.level_index ?? 0,
    }));
    const walls = kitchenElevations(runs, data.walls, data.openings);
    if (!walls.length) { toast({ title: 'No kitchen to render', description: 'Rendered elevations are made from the kitchen runs in the room.' }); return 0; }
    const plan = choice === styleChoice ? colourPlan : planFor(choice);
    setRendering(true);
    setShowRender(false);
    setSelectedId(null);
    let done = 0;
    try {
      const canvas = await in3d();
      await twoFrames();
      for (const [i, e] of walls.entries()) {
        const letter = String.fromCharCode(65 + i);
        setElevationProgress(`Wall ${letter}, ${i + 1} of ${walls.length}`);
        const flat = elevationShot(e, canvas.aspect());
        if (!flat) continue;
        const shot = { ...flat, eye_mm: flat.eye_mm + levelAt(data.levels, e.level_index ?? 0).elevation_mm };
        const made = await renderCapture(await canvas.captureOrtho(shot), choice, plan, {
          kind: 'elevation', label: `elevation of wall ${letter} (${e.runs.join(', ')})`,
          camera: { ortho: shot, elevation_key: e.key, elevation_sig: elevationSignature(e) },
        });
        if (!made) return done;
        void runCheck(made.saved);
        done += 1;
      }
    } catch (e) {
      fail(done ? `${done} of ${walls.length} walls were rendered; the next one failed` : 'The elevations could not be rendered', e);
    } finally {
      setRendering(false);
      setElevationProgress(null);
    }
    return done;
  };

  const changedSinceRender = (o: SceneObject | null) => {
    if (!o || !activeRender) return false;
    const was = activeRender.layout_snapshot?.[o.id];
    if (!was) return false;
    return was.colour_hex !== o.colour_hex || was.product_id !== o.product_id || (was.finishes ?? '') !== finishSignature(o.id, finishes);
  };

  const applyToRender = async (o: SceneObject) => {
    if (!data || !activeRender || !activeRender.id_pass_path) return;
    setApplying(true);
    try {
      const pose = activeRender.camera as unknown as Parameters<SceneCanvasHandle['captureIdPassAt']>[0];
      const fresh = await (await in3d()).captureIdPassAt(pose);
      const oldHex = Object.entries(activeRender.id_map ?? {}).find(([, objId]) => objId === o.id)?.[0];
      const newHex = Object.entries(fresh.idMap).find(([, objId]) => objId === o.id)?.[0];
      const [oldPass, newPass, base] = await Promise.all([
        loadImage(publicUrl(activeRender.id_pass_path)),
        loadImage(fresh.idPass),
        loadImage(activeRender.image_url),
      ]);
      const passes = [
        ...(oldHex ? [{ image: oldPass, hex: oldHex }] : []),
        ...(newHex && newPass.naturalWidth === oldPass.naturalWidth ? [{ image: newPass, hex: newHex }] : []),
      ];
      if (!passes.length) throw new Error('This object is not in the render. Render the room again first.');
      const mask = await objectMask(passes);
      if (!mask.box) throw new Error('This object cannot be seen from the render’s camera, so there is nothing to change in the picture.');
      const p = o.product_id ? products[o.product_id] : undefined;
      const size = effectiveSize(o, p);
      const cm = (mm: number) => Math.round(mm / 10);
      const where = describeBox(mask.box);
      const fin = describeObjectFinishes(o, finishes, products);
      const finImage = finishImage(o, doc);
      const instruction = p
        ? `Replace the ${o.label} in the ${where} with the product shown in the first image ("${p.name}"), about ${cm(size.width_mm)} × ${cm(size.depth_mm)} cm and ${cm(size.height_mm)} cm high, standing in the same place, at the same scale and perspective${fin ? `, with its ${fin}` : o.colour_hex ? `, in colour ${o.colour_hex}` : ''}. Change nothing else in the picture.`
        : fin
          ? `Give the ${o.label} in the ${where} its new materials: ${fin}${finImage ? ' (the first image shows the material)' : ''}. Keep its shape, its proportions, its position and every other part of the picture exactly as it is.`
          : `Change the colour of the ${o.label} in the ${where} to ${o.colour_hex}. Keep its shape, its material and texture, its position and every other part of the picture exactly as it is.`;
      const idPath = await upload(fresh.idPass, 'ids');
      const made = await makePicture(
        { mode: 'image-edit', reference_image_url: activeRender.image_url, style_reference_url: p?.imageUrl?.startsWith('https://') ? p.imageUrl : finImage, edit_instruction: instruction },
        'object_edit', `${o.label} changed`,
        async (url) => ({
          ...keptFrom(activeRender), edited_object_id: o.id, id_pass_path: idPath, id_map: fresh.idMap, instruction,
          image_url: publicUrl(await upload(await compositeMasked(base, await loadImage(url), mask.canvas), `edit-${o.id.slice(0, 8)}`)),
          layout_snapshot: { ...activeRender.layout_snapshot, ...layoutOf([o], finishes) },
        }),
      );
      if (!made) return;
      show(made.saved);
      toast({ title: `${o.label} updated in the render`, description: `${made.credits} credits used. Everything outside it is unchanged.` });
    } catch (e) {
      fail('The object could not be applied to the render', e);
    } finally {
      setApplying(false);
    }
  };

  const applyArea = async (r: RegionEditResult) => {
    if (!data || !activeRender) return;
    try {
      const base = await loadImage(activeRender.image_url);
      const mask = paintedMask(await loadImage(r.maskDataUrl));
      if (!mask.box) throw new Error('Paint over the area to change first.');
      const materialImage = paintProduct?.albedoUrl ?? paintProduct?.imageUrl;
      const instruction = `In the ${describeBox(mask.box)} of this photograph only: ${r.prompt}`
        + (paintProduct ? ` The material to use is shown in the second image ("${paintProduct.name}"); lay it at a realistic real-world scale, following the surface's perspective.` : '');
      const made = await makePicture(
        { mode: 'image-edit', reference_image_url: activeRender.image_url, style_reference_url: materialImage?.startsWith('https://') ? materialImage : undefined, edit_instruction: instruction },
        'area_edit', 'Area Changed',
        async (url) => ({
          ...keptFrom(activeRender), edited_object_id: null, instruction,
          image_url: publicUrl(await upload(await compositeMasked(base, await loadImage(url), mask.canvas, 4), 'area')),
        }),
      );
      setAreaEditing(false);
      if (!made) return;
      setActiveRenderId(made.saved.id);
      toast({ title: 'The area is changed in the render', description: `${made.credits} credits used. Everything outside it is exactly as it was.` });
    } catch (e) {
      fail('The area could not be changed', e);
    }
  };

  const references = useMemo(() => renders.filter((r) => r.kind === 'full').slice(0, 9).map((r) => ({ url: r.image_url, label: r.style_label ?? 'Earlier render' })), [renders]);

  return {
    activeRender, activeRenderId, show, styles, styleChoice, pickStyle, colourPlan, setColourPlan, chooseStyle, viewed, references, rendering, applying, checkingIds, fixingKey,
    runCheck, fixRegion, render, renderElevations, elevationProgress, changedSinceRender, applyToRender, areaEditing, setAreaEditing, applyArea,
  };
}

export type Renders = ReturnType<typeof useRenders>;
