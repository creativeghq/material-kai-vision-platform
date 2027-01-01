import { loadPrompt } from './prompt-utils.ts';
import { generateImageWithGemini } from './ai-client.ts';
import { fetchImageGuarded } from './fetch-image.ts';
import type { DbClient } from './supabase-client.ts';
import { captureException } from './sentry.ts';

export const BUCKET = 'generation-images';
const SERVICE = 'object-3d';

export const publicUrl = (admin: DbClient, path: string) => admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl as string;

export interface Target {
  kind: 'product' | 'variant' | 'scene_object';
  finish?: { text: string; imageUrl: string | null };
  variantKey?: string;
  id: string;
  rowId: string;
  what: string;
  noun: string;
  workspaceId: string;
  folder: string;
  source: { url?: string; fallbackUrl?: string; path?: string; maskPath?: string };
  /** The source is another product's photo: it gives the shape, and is always redrawn alone on white. */
  reference?: boolean;
  colourHex?: string;
  linkObjectId?: string;
  sizeM?: { width: number; depth: number; height: number };
  /** The size the piece is drawn at; MIVAA refuses a mesh whose proportions are far from it. */
  fitSizeM?: { width: number; depth: number; height: number };
  premium?: boolean;
  described?: { text: string; kind: string; sizeMm: { width: number; depth: number; height: number } };
  previousPath?: string;
}

export const statedSize = (w: unknown, d: unknown, h: unknown): Target['sizeM'] => {
  const m = [w, d, h].map((v) => Number(v) / 1000);
  return m.every((v) => Number.isFinite(v) && v > 0.01 && v <= 20) ? { width: m[0], depth: m[1], height: m[2] } : undefined;
};

const MIME_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export interface Charge { uid: string | null; credits: number; transactionId: string | null; workspaceId: string }

async function refund(admin: DbClient, charge: Charge, reason: string, meta: Record<string, unknown>) {
  if (charge.credits <= 0 || !charge.uid) return;
  const { error } = await admin.rpc('refund_credits', {
    p_user_id: charge.uid,
    p_amount: charge.credits,
    p_operation_type: 'object_3d_refund',
    p_description: `3D generation failed: ${reason.slice(0, 120)}`,
    p_metadata: { ...meta, refunds_transaction_id: charge.transactionId },
    p_workspace_id: charge.workspaceId,
  });
  if (error) void captureException(new Error(`object-3d refund failed: ${error.message}`), { tags: { function: SERVICE } });
}

export const productTable = (t: Target) => (t.kind === 'variant' ? 'product_3d_model_variants' : 'product_3d_models');

export async function markFailed(admin: DbClient, t: Target, message: string) {
  const msg = message.slice(0, 500);
  if (t.previousPath && t.kind === 'scene_object') {
    await admin.from('floor_plan_objects').update({
      model_status: 'ready', model_storage_path: t.previousPath, model_error: msg, model_updated_at: new Date().toISOString(),
    }).eq('id', t.rowId);
    return;
  }
  if (t.previousPath) {
    await admin.from(productTable(t)).update({ status: 'ready', storage_path: t.previousPath, error: msg }).eq('id', t.rowId);
    if (t.linkObjectId) {
      await admin.from('floor_plan_objects').update({
        model_status: 'ready', model_storage_path: t.previousPath, model_error: msg, model_updated_at: new Date().toISOString(),
      }).eq('id', t.linkObjectId);
    }
    return;
  }
  if (t.linkObjectId) {
    await admin.from('floor_plan_objects').update({ model_status: 'failed', model_error: msg, model_updated_at: new Date().toISOString() }).eq('id', t.linkObjectId);
  }
  const { error } = t.kind !== 'scene_object'
    ? await admin.from(productTable(t)).update({ status: 'failed', error: msg }).eq('id', t.rowId)
    : await admin.from('floor_plan_objects').update({ model_status: 'failed', model_error: msg, model_updated_at: new Date().toISOString() }).eq('id', t.rowId);
  if (error) console.error('[object-3d] could not mark failed:', error.message);
}

async function readSource(admin: DbClient, t: Target): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (t.source.path) {
    const { data, error } = await admin.storage.from(BUCKET).download(t.source.path);
    if (error || !data) throw new Error('The object image could not be read.');
    return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: data.type || 'image/png' };
  }
  try {
    return await fetchImageGuarded(t.source.url!);
  } catch (err) {
    if (!t.source.fallbackUrl) throw err;
    return await fetchImageGuarded(t.source.fallbackUrl);
  }
}

async function store(admin: DbClient, path: string, bytes: Uint8Array, mimeType: string): Promise<void> {
  const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: mimeType, upsert: false });
  if (error) throw new Error(`The object image could not be stored: ${error.message}`);
}

/** The image SAM 3D reads: a finish variant is repainted first, a plain model uses the photo or capture as it is. */
async function modelInput(admin: DbClient, t: Target, charge: Charge, stamp: number): Promise<{ imagePath: string; maskPath: string | null; cleanBackground?: boolean }> {
  if (t.finish || t.reference) {
    const images = [(await readSource(admin, t)).bytes];
    if (t.finish?.imageUrl) images.push((await fetchImageGuarded(t.finish.imageUrl)).bytes);
    const prompt = (await loadPrompt(admin, 'generation', 'object_3d', 'clean_shot_finish'))
      .split('{object}').join(t.what).split('{finish}').join(t.finish?.text ?? (t.colourHex ? `main body in colour ${t.colourHex}` : 'in its own colours and materials, unchanged'));
    const shot = await generateImageWithGemini(
      { text: prompt, images },
      { task: 'object-3d-clean-shot', userId: charge.uid ?? undefined, workspaceId: charge.workspaceId, chargedSeparately: true },
    );
    const path = `${t.folder}/${stamp}-finish.png`;
    await store(admin, path, Uint8Array.from(atob(shot.base64), (c) => c.charCodeAt(0)), shot.mimeType || 'image/png');
    return { imagePath: path, maskPath: null, cleanBackground: true };
  }
  if (t.source.path) return { imagePath: t.source.path, maskPath: t.source.maskPath ?? null };
  const photo = await fetchImageGuarded(t.source.url!);
  const path = `${t.folder}/${stamp}-source.${MIME_EXT[photo.mimeType] ?? 'jpg'}`;
  await store(admin, path, photo.bytes, photo.mimeType);
  return { imagePath: path, maskPath: null };
}

async function accept(route: 'generate' | 'described', body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr'}/api/internal/object3d/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('CRON_SECRET') || '' },
    body: JSON.stringify(body),
  });
  if (res.status !== 202) throw new Error(`The 3D generator did not accept the job (HTTP ${res.status}).`);
}

export async function generate(admin: DbClient, t: Target, charge: Charge): Promise<void> {
  try {
    const stamp = Date.now();
    const refundTo = { user_id: charge.uid, credits: charge.credits, transaction_id: charge.transactionId, workspace_id: charge.workspaceId };
    if (t.described) {
      await accept('described', {
        row_id: t.rowId, description: t.described.text, kind: t.described.kind, size_mm: t.described.sizeMm, colour_hex: t.colourHex ?? null,
        out_path: `${t.folder}/${stamp}.glb`, model_finish: t.finish?.text ?? null, previous_path: t.previousPath ?? null, refund: refundTo,
      });
      return;
    }
    const { imagePath, maskPath, cleanBackground } = await modelInput(admin, t, charge, stamp);
    if (t.kind !== 'scene_object') {
      await admin.from(productTable(t)).update({ input_image_path: imagePath, source_image_url: t.source.url ?? null }).eq('id', t.rowId);
    } else {
      await admin.from('floor_plan_objects').update({ model_source_url: publicUrl(admin, imagePath) }).eq('id', t.rowId);
    }
    await accept('generate', {
      target: t.kind, row_id: t.rowId, image_path: imagePath, mask_path: maskPath, prompt: t.noun,
      product_id: t.kind === 'scene_object' ? null : t.id,
      size_m: t.kind === 'product' ? t.sizeM ?? null : null,
      fit_size_m: t.fitSizeM ?? null,
      out_path: `${t.folder}/${stamp}.glb`, link_object_id: t.linkObjectId ?? null,
      model_finish: t.finish?.text ?? null,
      clean_background: !!cleanBackground,
      premium: !!t.premium,
      previous_path: t.previousPath ?? null,
      refund: refundTo,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await markFailed(admin, t, message);
    await refund(admin, charge, message, { target: t.kind, id: t.id });
    void captureException(err instanceof Error ? err : new Error(message), { tags: { function: SERVICE }, extra: { target: t.kind, id: t.id } });
  }
}
