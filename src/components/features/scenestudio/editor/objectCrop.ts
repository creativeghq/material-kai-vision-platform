import { idPassCoverage, loadImage, objectMask } from '@/lib/scene/sceneCompositing';
import { publicUrl, sceneStudioService, type SceneObject, type SceneRender, type SceneRow } from '@/services/sceneStudioService';

const MIN_VISIBLE_COVERAGE = 0.0004;
const withIdPass = (renders: SceneRender[]) => renders.filter((r) => r.id_pass_path);

export async function objectsSeenIn(renders: SceneRender[]): Promise<Set<string>> {
  const lists = await Promise.all(withIdPass(renders).slice(0, 8).map(async (r) => {
    const map = Object.entries(r.id_map ?? {});
    const cov = idPassCoverage(await loadImage(publicUrl(r.id_pass_path!)), map.map(([hex]) => hex));
    return map.filter(([hex]) => (cov.get(hex) ?? 0) >= MIN_VISIBLE_COVERAGE).map(([, objId]) => objId);
  }));
  return new Set(lists.flat());
}

export async function cropFromRender(o: SceneObject, renders: SceneRender[], scene: SceneRow): Promise<{ image_path: string; mask_path: string }> {
  const hexIn = (r: SceneRender) => Object.entries(r.id_map ?? {}).find(([, objId]) => objId === o.id)?.[0];
  const candidates = withIdPass(renders).filter(hexIn).slice(0, 8);
  if (!candidates.length) {
    throw new Error(renders.length
      ? 'This object is not in any render yet. Render the room again, then make it 3D.'
      : 'Render the room first: the 3D model is made from how the object looks in a render.');
  }
  const seen = await Promise.all(candidates.map(async (r) => {
    const mask = await objectMask([{ image: await loadImage(publicUrl(r.id_pass_path!)), hex: hexIn(r)! }], 0.004);
    return { r, mask, area: mask.box?.coverage ?? 0 };
  }));
  const { r: source, mask, area } = seen.reduce((a, b) => (b.area > a.area ? b : a));
  if (!mask.box || area < MIN_VISIBLE_COVERAGE) throw new Error('This object cannot be seen in any render. Render a view that shows it, then make it 3D.');
  const base = await loadImage(source.image_url);
  const W = base.naturalWidth; const H = base.naturalHeight;
  const padX = (mask.box.x1 - mask.box.x0) * 0.15; const padY = (mask.box.y1 - mask.box.y0) * 0.15;
  const x0 = Math.max(0, (mask.box.x0 - padX) * W); const y0 = Math.max(0, (mask.box.y0 - padY) * H);
  const x1 = Math.min(W, (mask.box.x1 + padX) * W); const y1 = Math.min(H, (mask.box.y1 + padY) * H);
  const scale = Math.max(1, 1024 / Math.max(x1 - x0, y1 - y0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((x1 - x0) * scale); canvas.height = Math.round((y1 - y0) * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(base, x0, y0, x1 - x0, y1 - y0, 0, 0, canvas.width, canvas.height);
  const mw = mask.canvas.width / W; const mh = mask.canvas.height / H;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = canvas.width; maskCanvas.height = canvas.height;
  const mctx = maskCanvas.getContext('2d')!;
  mctx.fillStyle = '#000';
  mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
  mctx.drawImage(mask.canvas, x0 * mw, y0 * mh, (x1 - x0) * mw, (y1 - y0) * mh, 0, 0, maskCanvas.width, maskCanvas.height);
  const png = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Crop failed'))), 'image/png'));
  const tag = `object-${o.id.slice(0, 8)}`;
  const [image_path, mask_path] = await Promise.all([
    sceneStudioService.uploadCapture(scene, await png(canvas), tag),
    sceneStudioService.uploadCapture(scene, await png(maskCanvas), `${tag}-mask`),
  ]);
  return { image_path, mask_path };
}
