import { createClient } from '@supabase/supabase-js';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { generateImageWithGemini } from '../_shared/ai-client.ts';
import { debitExternalServiceCredits } from '../_shared/credit-utils.ts';
import { fetchImageGuarded } from '../_shared/fetch-image.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { captureException } from '../_shared/sentry.ts';
import { assertEditableSource } from '../_shared/image-edit-gate.ts';

const BUCKET = 'generation-images';
const STALE_MS = 15 * 60 * 1000;
const SERVICE = 'object-3d';
const PREMIUM_SERVICE = 'object-3d-premium';
const PREMIUM_GENERATORS = ['rodin-', 'tripo-', 'hunyuan-3d-'];
const isPremiumModel = (generator?: string | null) => PREMIUM_GENERATORS.some((p) => generator?.startsWith(p));

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const publicUrl = (admin: DbClient, path: string) => admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl as string;

interface Target {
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
  previousPath?: string;
}

/** Only a GLB mesh is a finished model; a splat left from before #617 is made again. */
const isMesh = (path: string | null | undefined): path is string => !!path && /\.glb$/i.test(path);

const objectNoun = (kind?: string): string => {
  const noun = (kind ?? '').replace(/_/g, ' ').trim().toLowerCase();
  return /^[\p{L} ]{2,40}$/u.test(noun) ? noun : '';
};

const statedSize = (w: unknown, d: unknown, h: unknown): Target['sizeM'] => {
  const m = [w, d, h].map((v) => Number(v) / 1000);
  return m.every((v) => Number.isFinite(v) && v > 0.01 && v <= 20) ? { width: m[0], depth: m[1], height: m[2] } : undefined;
};

const MIME_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

interface Charge { uid: string; credits: number; transactionId: string | null; workspaceId: string }

async function refund(admin: DbClient, charge: Charge, reason: string, meta: Record<string, unknown>) {
  if (charge.credits <= 0) return;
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

async function refundLost(admin: DbClient, t: Target, claimedAt: string | null) {
  const since = claimedAt ? new Date(Date.parse(claimedAt) - 5 * 60 * 1000).toISOString() : null;
  const { error } = await admin.rpc('refund_lost_job', {
    p_workspace_id: t.workspaceId, p_operation_types: ['object_3d', 'object_3d_premium'], p_subject_ids: [t.id, t.rowId],
    p_since: since, p_refund_type: 'object_3d_refund', p_reason: '3D generation never finished',
  });
  if (error) void captureException(new Error(`object-3d lost-run refund failed: ${error.message}`), { tags: { function: SERVICE } });
}

const productTable = (t: Target) => (t.kind === 'variant' ? 'product_3d_model_variants' : 'product_3d_models');

async function sha32(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function markFailed(admin: DbClient, t: Target, message: string) {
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
      { task: 'object-3d-clean-shot', userId: charge.uid, workspaceId: charge.workspaceId, chargedSeparately: true },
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

/** A matching object in the same room that already has a model in this finish: twins share it rather than paying for a second. */
async function readyTwin(admin: DbClient, objectId: string, finishText: string): Promise<string | null> {
  const { data: ids } = await admin.rpc('scene_object_twins', { p_object_id: objectId });
  const list = ((ids ?? []) as unknown[]).map((r) => (typeof r === 'string' ? r : (r as { scene_object_twins?: string }).scene_object_twins)).filter(Boolean) as string[];
  if (!list.length) return null;
  const { data } = await admin.from('floor_plan_objects').select('model_storage_path, model_finish').in('id', list).eq('model_status', 'ready')
    .order('model_updated_at', { ascending: false });
  const hit = ((data ?? []) as Array<{ model_storage_path: string | null; model_finish: string | null }>)
    .find((r) => isMesh(r.model_storage_path) && (r.model_finish ?? '') === finishText);
  return hit?.model_storage_path ?? null;
}

async function generate(admin: DbClient, t: Target, charge: Charge): Promise<void> {
  try {
    const stamp = Date.now();
    const { imagePath, maskPath, cleanBackground } = await modelInput(admin, t, charge, stamp);
    if (t.kind !== 'scene_object') {
      await admin.from(productTable(t)).update({ input_image_path: imagePath, source_image_url: t.source.url ?? null }).eq('id', t.rowId);
    } else {
      await admin.from('floor_plan_objects').update({ model_source_url: publicUrl(admin, imagePath) }).eq('id', t.rowId);
    }
    const res = await fetch(`${Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr'}/api/internal/object3d/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('CRON_SECRET') || '' },
      body: JSON.stringify({
        target: t.kind, row_id: t.rowId, image_path: imagePath, mask_path: maskPath, prompt: t.noun,
        product_id: t.kind === 'scene_object' ? null : t.id,
        size_m: t.kind === 'product' ? t.sizeM ?? null : null,
        fit_size_m: t.fitSizeM ?? null,
        out_path: `${t.folder}/${stamp}.glb`, link_object_id: t.linkObjectId ?? null,
        model_finish: t.finish?.text ?? null,
        clean_background: !!cleanBackground,
        premium: !!t.premium,
        previous_path: t.previousPath ?? null,
        refund: { user_id: charge.uid, credits: charge.credits, transaction_id: charge.transactionId, workspace_id: charge.workspaceId },
      }),
    });
    if (res.status !== 202) throw new Error(`The 3D generator did not accept the job (HTTP ${res.status}).`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await markFailed(admin, t, message);
    await refund(admin, charge, message, { target: t.kind, id: t.id });
    void captureException(err instanceof Error ? err : new Error(message), { tags: { function: SERVICE }, extra: { target: t.kind, id: t.id } });
  }
}

Deno.serve(withApiLogging(SERVICE, async (req: Request) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) throw new HttpError(401, auth.error || 'Invalid session');
  const uid = auth.userId;
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const body = (await req.json().catch(() => ({}))) as {
    product_id?: string; floor_plan_object_id?: string; workspace_id?: string; image_path?: string; mask_path?: string; object_kind?: string;
    size_mm?: { width?: number; depth?: number; height?: number };
    finish?: { description?: string; image_url?: string };
    quality?: string;
    reference?: { url?: string; fallback_url?: string; path?: string };
  };
  const premium = body.quality === 'premium';
  if (premium && !body.product_id) throw new HttpError(400, 'Premium Generation works from a product photo, not from a piece of a room.');
  const finishText = typeof body.finish?.description === 'string' ? body.finish.description.trim().slice(0, 600) : '';
  const finishImage = typeof body.finish?.image_url === 'string' && body.finish.image_url.startsWith('https://') ? body.finish.image_url : null;
  const finish = finishText ? { text: finishText, imageUrl: finishImage } : undefined;

  const https = (u?: string) => (typeof u === 'string' && u.startsWith('https://') ? u : undefined);
  const reference = body.reference && typeof body.reference === 'object'
    ? { url: https(body.reference.url), fallbackUrl: https(body.reference.fallback_url), path: typeof body.reference.path === 'string' ? body.reference.path : undefined }
    : null;
  if (reference && (body.product_id || (!reference.url && !reference.path))) {
    throw new HttpError(400, 'reference needs a photo (https url, or path of a capture of this room) and works on a piece of a room, not on a product.');
  }

  let target: Target;
  let productWorkspace = '';
  let ready: string | null = null;
  let processing = false;
  let stale = false;
  let claimedAt: string | null = null;

  if (body.product_id) {
    const ws = body.workspace_id;
    if (!ws || !(await userHasWorkspaceCapability(admin, uid, ws, 'moodboards.use'))) throw new HttpError(404, 'Product not found');
    const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: visible } = await caller.from('products').select('id').eq('id', body.product_id).maybeSingle();
    if (!visible) throw new HttpError(404, 'Product not found');
    const { data: product } = await admin.from('products').select('id, name, workspace_id').eq('id', body.product_id).maybeSingle();
    if (!product || product.workspace_id !== ws) throw new HttpError(404, 'Product not found');
    const { data: img } = await admin
      .from('image_product_associations')
      .select('overall_score, document_images(image_url)')
      .eq('product_id', product.id)
      .order('overall_score', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    productWorkspace = product.workspace_id;
    const imageUrl = (img?.document_images as { image_url?: string } | null)?.image_url;
    const variantKey = finish ? await sha32(`${finish.text}|${finish.imageUrl ?? ''}`) : null;
    target = {
      kind: variantKey ? 'variant' : 'product', id: product.id, rowId: '', what: `the product "${product.name}"`, noun: objectNoun(body.object_kind), workspaceId: ws,
      folder: variantKey ? `object-3d/products/${product.id}/variants/${variantKey}` : `object-3d/products/${product.id}`,
      source: { url: imageUrl }, finish, variantKey: variantKey ?? undefined, premium,
    };
    const { data: row } = variantKey
      ? await admin.from('product_3d_model_variants')
        .select('id, status, storage_path, updated_at, generator').eq('product_id', product.id).eq('variant_key', variantKey).maybeSingle()
      : await admin.from('product_3d_models')
        .select('id, status, storage_path, updated_at, source, generator').eq('product_id', product.id).eq('format', 'glb').maybeSingle();
    const supplied = !!row && 'source' in row && row.source !== 'generated';
    if (supplied && row.status !== 'ready') throw new HttpError(409, 'The supplier 3D model of this product is not ready yet.');
    if (supplied && premium) throw new HttpError(409, 'This product has its supplier\'s own 3D model, which is used as it is.');
    const upgrade = premium && !isPremiumModel(row?.generator);
    if (row?.status === 'ready' && (supplied || isMesh(row.storage_path)) && !upgrade) ready = row.storage_path;
    if (upgrade && row?.status === 'ready' && isMesh(row.storage_path)) target.previousPath = row.storage_path;
    else if (row?.status === 'processing' && Date.parse(row.updated_at) > Date.now() - STALE_MS) processing = true;
    else if (row?.status === 'processing') stale = true;
    else if (!imageUrl) throw new HttpError(409, 'This product has no photo to make a 3D model from.');
    target.rowId = row?.id ?? '';
    claimedAt = row?.updated_at ?? null;
    const { data: stated } = await admin.rpc('product_stated_sizes', { p_ids: [product.id] });
    const own = ((stated ?? []) as Array<{ width_mm: number; depth_mm: number; height_mm: number }>)[0];
    if (own) target.sizeM = statedSize(own.width_mm, own.depth_mm, own.height_mm);
    if (body.floor_plan_object_id) {
      const { data: link } = await admin.from('floor_plan_objects')
        .select('id, product_id, kind, width_mm, depth_mm, height_mm, size_source, floor_plans(workspace_id)').eq('id', body.floor_plan_object_id).maybeSingle();
      const linkWs = (link?.floor_plans as { workspace_id?: string } | null)?.workspace_id;
      if (!link || link.product_id !== product.id || linkWs !== ws) throw new HttpError(404, 'Object not found');
      target.linkObjectId = link.id;
      target.noun = String(link.kind).replace(/_/g, ' ');
      if (link.size_source === 'manual') target.sizeM ??= statedSize(link.width_mm, link.depth_mm, link.height_mm);
    }
    target.sizeM ??= body.size_mm ? statedSize(body.size_mm.width, body.size_mm.depth, body.size_mm.height) : undefined;
    if (!ready && !processing && !target.noun) {
      throw new HttpError(400, 'Say what the object is (object_kind, e.g. "sofa"): a product name does not tell the 3D model which object in the photo to build.');
    }
  } else if (body.floor_plan_object_id) {
    const { data: obj } = await admin.from('floor_plan_objects')
      .select('id, label, kind, colour_hex, floor_plan_id, product_id, width_mm, depth_mm, height_mm, model_status, model_storage_path, model_updated_at, model_finish, floor_plans(workspace_id)')
      .eq('id', body.floor_plan_object_id).maybeSingle();
    const ws = (obj?.floor_plans as { workspace_id?: string } | null)?.workspace_id;
    if (!obj || !ws || !(await userHasWorkspaceCapability(admin, uid, ws, 'moodboards.use'))) throw new HttpError(404, 'Object not found');
    const folder = `scene-studio/${ws}/${obj.floor_plan_id}`;
    target = {
      kind: 'scene_object', id: obj.id, rowId: obj.id, what: `the ${obj.label} (${String(obj.kind).replace(/_/g, ' ')})`,
      noun: String(obj.kind).replace(/_/g, ' '), workspaceId: ws,
      folder: `${folder}/object-3d/${obj.id}`, source: reference ?? { path: body.image_path, maskPath: body.mask_path }, finish, reference: !!reference, colourHex: /^#[0-9a-f]{6}$/i.test(obj.colour_hex ?? '') ? obj.colour_hex : undefined,
    };
    target.fitSizeM = statedSize(obj.width_mm, obj.depth_mm, obj.height_mm);
    claimedAt = obj.model_updated_at;
    const hasModel = obj.model_status === 'ready' && isMesh(obj.model_storage_path);
    if (hasModel) target.previousPath = obj.model_storage_path;
    const twin = !reference && !premium && !(hasModel && (obj.model_finish ?? '') === (finish?.text ?? '')) ? await readyTwin(admin, obj.id, finish?.text ?? '') : null;
    if (hasModel && !reference && (obj.model_finish ?? '') === (finish?.text ?? '')) ready = obj.model_storage_path;
    else if (twin) { ready = twin; target.linkObjectId = obj.id; }
    else if (obj.model_status === 'processing' && obj.model_updated_at && Date.parse(obj.model_updated_at) > Date.now() - STALE_MS) processing = true;
    else if (obj.model_status === 'processing') stale = true;
    else {
      const inScene = (p?: string) => !!p && p.startsWith(`${folder}/`) && !p.includes('..');
      if (reference ? !!reference.path && !inScene(reference.path) : !inScene(body.image_path)) throw new HttpError(400, 'image_path must be a capture of this 3D room.');
      if (body.mask_path !== undefined && !inScene(body.mask_path)) throw new HttpError(400, 'mask_path must be a capture of this 3D room.');
    }
  } else {
    throw new HttpError(400, 'product_id or floor_plan_object_id required');
  }

  const { data: entitled } = await admin.rpc('is_workspace_entitled', { p_workspace_id: target.workspaceId, p_module_slug: 'scene-studio' });
  if (entitled !== true) throw new HttpError(403, '3D rooms are not enabled for this workspace.');

  if (processing) return json({ success: true, status: 'processing', charged: false });
  if (stale) {
    const message = 'The previous 3D generation never finished. Start it again.';
    await refundLost(admin, target, claimedAt);
    await markFailed(admin, target, message);
    return json({ success: false, status: 'failed', charged: false, error: message }, 409);
  }

  if (!ready && (target.reference || (target.finish && target.source.path))) {
    for (const url of [target.source.path ? publicUrl(admin, target.source.path) : target.source.url, target.source.fallbackUrl]) {
      if (!url) continue;
      const verdict = await assertEditableSource(admin, url, target.finish?.text ?? `redraw ${target.what}`, false, uid, target.workspaceId);
      if (!verdict.allowed) throw new HttpError(422, verdict.message ?? 'This image cannot be edited.');
    }
  }

  if (!ready) {
    if (target.kind !== 'scene_object') {
      if (!target.rowId) {
        const { data: ins, error } = target.kind === 'variant'
          ? await admin.from('product_3d_model_variants').insert({
            product_id: target.id, workspace_id: productWorkspace, variant_key: target.variantKey,
            finish_description: target.finish!.text, finish_image_url: target.finish!.imageUrl,
            storage_bucket: BUCKET, status: 'processing', created_by: uid,
          }).select('id').maybeSingle()
          : await admin.from('product_3d_models').insert({
            product_id: target.id, workspace_id: productWorkspace,
            format: 'glb', storage_bucket: BUCKET, storage_path: `${target.folder}/pending`, status: 'processing', source: 'generated', created_by: uid,
          }).select('id').maybeSingle();
        if (error || !ins) return json({ success: true, status: 'processing', charged: false });
        target.rowId = ins.id;
      } else {
        const { data: claimed } = await admin.from(productTable(target))
          .update({ status: 'processing', error: null, created_by: uid })
          .eq('id', target.rowId)
          .or('status.eq.failed,status.eq.ready')
          .select('id');
        if (!claimed?.length) return json({ success: true, status: 'processing', charged: false });
      }
    } else {
      const { data: claimed } = await admin.from('floor_plan_objects')
        .update({ model_status: 'processing', model_error: null, model_updated_at: new Date().toISOString() })
        .eq('id', target.rowId)
        .or('model_status.is.null,model_status.eq.failed,model_status.eq.ready')
        .select('id');
      if (!claimed?.length) return json({ success: true, status: 'processing', charged: false });
    }
  }

  if (ready) {
    if (target.linkObjectId) {
      await admin.from('floor_plan_objects').update({
        model_status: 'ready', model_storage_path: ready, model_error: null, model_finish: finish?.text ?? null, model_updated_at: new Date().toISOString(),
      }).eq('id', target.linkObjectId);
    }
    return json({ success: true, status: 'ready', charged: false, credits_used: 0, url: publicUrl(admin, ready) });
  }

  const debit = await debitExternalServiceCredits(
    admin, uid, premium ? PREMIUM_SERVICE : SERVICE, premium ? 'object_3d_premium' : 'object_3d', 1, { target: target.kind, id: target.id }, target.workspaceId,
  );
  if (!debit.success) {
    await markFailed(admin, target, 'Not enough credits');
    return json({ success: false, error: debit.error ?? 'Insufficient credits', credits_required: debit.credits_debited, service: SERVICE }, 402);
  }

  if (target.linkObjectId) {
    await admin.from('floor_plan_objects').update({ model_status: 'processing', model_error: null, model_updated_at: new Date().toISOString() }).eq('id', target.linkObjectId);
  }
  const charge: Charge = { uid, credits: debit.credits_debited, transactionId: debit.transaction_id ?? null, workspaceId: target.workspaceId };
  const work = generate(admin, target, charge);
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
  else await work;
  return json({ success: true, status: 'processing', charged: true, credits_used: debit.credits_debited, row_id: target.rowId }, 202);
}));
