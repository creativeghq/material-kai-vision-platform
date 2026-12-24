import { checkRenderFidelity, fidelityAllowance, fidelityRegionMask, maskOnRender, type FidelityRegion, type FidelityTarget, type FidelityVerdict, type Rgba } from '@/lib/scene/renderFidelity';
import { imagePixels, loadImage, maskToCanvas } from '@/lib/scene/sceneCompositing';
import { dilateMask, maskBox } from '@/lib/scene/sceneGeometry';
import { publicUrl, type SceneObject, type SceneRender } from '@/services/sceneStudioService';

export function fidelityTargets(
  r: Pick<SceneRender, 'id_map'>, objects: Array<Pick<SceneObject, 'id' | 'label' | 'kind'>>, rooms: Array<{ id: string; name: string }>,
): FidelityTarget[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const room = (id: string) => rooms.find((x) => x.id === id)?.name?.trim() || 'Room';
  return Object.entries(r.id_map ?? {}).flatMap(([hex, key]): FidelityTarget[] => {
    const [part, ref] = key.split(':');
    if (ref && part === 'wall') return [{ hex, key, label: 'Wall', kind: 'surface' }];
    if (ref && part === 'floor') return [{ hex, key, label: `${room(ref)} Floor`, kind: 'surface' }];
    if (ref && part === 'ceiling') return [{ hex, key, label: `${room(ref)} Ceiling`, kind: 'surface' }];
    const o = byId.get(key);
    return o ? [{ hex, key, label: o.label, kind: 'object', allow: fidelityAllowance(o.kind) }] : [];
  });
}

export const checkable = (r: SceneRender) => !!r.capture_path && !!r.id_pass_path && (r.kind === 'full' || r.kind === 'elevation' || r.kind === 'area_edit' || r.kind === 'object_edit');

function inWorker(job: { capture: Rgba; render: Rgba; idPass: Rgba; targets: FidelityTarget[] }): Promise<FidelityVerdict> {
  if (typeof Worker === 'undefined') return Promise.resolve(checkRenderFidelity(job.capture, job.render, job.idPass, job.targets));
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../../../lib/scene/renderFidelity.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ ok: boolean; verdict?: FidelityVerdict; error?: string }>) => {
      w.terminate();
      if (e.data.ok && e.data.verdict) resolve(e.data.verdict); else reject(new Error(e.data.error ?? 'The render check failed.'));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'The render check failed.')); };
    const buffers = [job.capture, job.render, job.idPass].map((x) => (x.data as Uint8ClampedArray).buffer);
    w.postMessage(job, buffers);
  });
}

export async function checkRender(r: SceneRender, targets: FidelityTarget[]): Promise<FidelityVerdict> {
  if (!r.capture_path || !r.id_pass_path) throw new Error('This render has no 3D capture to check it against.');
  const [capture, render, idPass] = await Promise.all([loadImage(publicUrl(r.capture_path)), loadImage(r.image_url), loadImage(publicUrl(r.id_pass_path))]);
  return inWorker({ capture: imagePixels(capture), render: imagePixels(render), idPass: imagePixels(idPass), targets });
}

export async function repairMask(r: SceneRender, region: FidelityRegion): Promise<{ base: HTMLImageElement; mask: HTMLCanvasElement; box: NonNullable<ReturnType<typeof maskBox>> }> {
  if (!r.id_pass_path || !r.fidelity) throw new Error('This render has not been checked.');
  const [base, idImg] = await Promise.all([loadImage(r.image_url), loadImage(publicUrl(r.id_pass_path))]);
  const ids = imagePixels(idImg);
  const own = fidelityRegionMask(ids, region);
  const w = base.naturalWidth; const h = base.naturalHeight;
  const onRender = dilateMask(maskOnRender(own, ids.width, ids.height, r.fidelity.align, w, h), w, h, Math.max(3, Math.round(Math.max(w, h) * 0.012)));
  const box = maskBox(onRender, w, h);
  if (!box) throw new Error(`${region.label} cannot be found in the picture.`);
  return { base, mask: maskToCanvas(onRender, w, h), box };
}

export async function designCrop(r: SceneRender, region: FidelityRegion): Promise<Blob> {
  if (!r.capture_path || !r.id_pass_path) throw new Error('This render has no 3D capture.');
  const [cap, idImg] = await Promise.all([loadImage(publicUrl(r.capture_path)), loadImage(publicUrl(r.id_pass_path))]);
  const ids = imagePixels(idImg);
  const box = maskBox(fidelityRegionMask(ids, region), ids.width, ids.height);
  if (!box) throw new Error(`${region.label} cannot be found in the 3D view.`);
  const W = cap.naturalWidth; const H = cap.naturalHeight;
  const x0 = Math.floor(box.x0 * W); const y0 = Math.floor(box.y0 * H);
  const cw = Math.max(8, Math.ceil((box.x1 - box.x0) * W)); const ch = Math.max(8, Math.ceil((box.y1 - box.y0) * H));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  c.getContext('2d')!.drawImage(cap, x0, y0, cw, ch, 0, 0, cw, ch);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The design sample could not be made.'))), 'image/jpeg', 0.92));
}

export function regionNames(regions: FidelityRegion[]): string[] {
  const counts = new Map<string, number>();
  regions.forEach((r) => counts.set(r.label, (counts.get(r.label) ?? 0) + 1));
  return regions.map((r) => {
    if ((counts.get(r.label) ?? 0) < 2 || !r.box) return r.label;
    const cx = (r.box[0] + r.box[2]) / 2;
    return `${r.label}, ${cx < 1 / 3 ? 'Left' : cx > 2 / 3 ? 'Right' : 'Centre'}`;
  });
}
