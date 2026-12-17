/** Creative Studio: renders a `creative` asset (background + brand kit + layout preset) to a PNG, or previews it without storing. */

// deno-lint-ignore-file no-explicit-any

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, authFailureStatus, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { guardedFetch } from '../_shared/ssrf-guard.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { renderCreative, type CreativeCopy, type ImageInput, type PresetLayout } from '../_shared/creative-studio/compose.ts';
import {
  CREATIVE_COPY_LIMITS, CREATIVE_FORMAT_PIXELS, DEFAULT_CREATIVE_PRESET,
  type CreativeAspectRatio, type CreativeCopyField,
} from '../_shared/creative-studio/creativeVocabulary.generated.ts';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { reviewPlan } from '../_shared/creative-studio/compliance.ts';

const MODULE_SLUG = 'creative-studio';
const CAPABILITY = 'marketing.seo';
const BUCKET = 'generation-images';
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
const RUNNABLE_PLAN_STATUSES = ['approved', 'running', 'partially_failed', 'completed'];

interface Body {
  asset_id?: string;
  preview?: boolean;
  copy?: Partial<Record<CreativeCopyField, unknown>>;
  preset?: string;
}

const fail = (error: string, status: number) => jsonResponse({ success: false, error }, status);

function cleanCopy(raw: Record<string, unknown> | undefined | null): CreativeCopy {
  const out: CreativeCopy = {};
  for (const key of Object.keys(CREATIVE_COPY_LIMITS) as CreativeCopyField[]) {
    const v = raw?.[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, CREATIVE_COPY_LIMITS[key]);
  }
  return out;
}

const sniffMime = (bytes: Uint8Array, declared: string | null): string => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return 'image/webp';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  return declared?.split(';')[0].trim() ?? 'application/octet-stream';
};

/** Only this project's PUBLIC storage objects: the public endpoint decides what is public, never the service role. */
async function fetchOwnPublicImage(url: string): Promise<ImageInput> {
  const base = new URL(Deno.env.get('SUPABASE_URL') ?? '');
  const u = new URL(url);
  if (u.host !== base.host || !u.pathname.startsWith('/storage/v1/object/public/')) {
    throw new Error('The background must be an image stored on this platform.');
  }
  const res = await guardedFetch(u.toString());
  if (!res.ok) { await res.body?.cancel(); throw new Error(`The background image could not be read (${res.status}).`); }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('The background image is over 15 MB.');
  const mime = sniffMime(bytes, res.headers.get('content-type'));
  if (!IMAGE_MIME.test(mime)) throw new Error('The background is not an image.');
  return { bytes, mime };
}

async function downloadLogo(db: DbClient, path: string | null | undefined): Promise<ImageInput | null> {
  if (!path) return null;
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  const mime = path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : sniffMime(bytes, data.type);
  return IMAGE_MIME.test(mime) ? { bytes, mime } : null;
}

/** The composite takes the raw background's place on the group's draft post, or opens one. */
async function attachToPost(db: DbClient, asset: any, siblings: any[], backgroundUrl: string, url: string, userId: string): Promise<string | null> {
  const postId = asset.social_post_id ?? siblings.find((s) => s.social_post_id)?.social_post_id ?? null;
  if (postId) {
    const { data: post } = await db.from('social_posts').select('image_urls').eq('id', postId).eq('workspace_id', asset.workspace_id).maybeSingle();
    if (!post) return null;
    const current: string[] = post.image_urls ?? [];
    const replaced = [asset.output_url, backgroundUrl].filter(Boolean) as string[];
    const at = current.findIndex((u) => replaced.includes(u));
    const next = at >= 0 ? current.map((u, i) => (i === at ? url : u)).filter((u, i) => i === at || !replaced.includes(u)) : [url, ...current];
    const { error } = await db.from('social_posts').update({ image_urls: next }).eq('id', postId);
    if (error) throw new Error(`The creative is stored but the draft post was not updated: ${error.message}`);
    return postId;
  }
  const { data, error } = await db.from('social_posts').insert({
    workspace_id: asset.workspace_id, user_id: userId, platform: asset.channel, post_type: 'image',
    image_urls: [url], status: 'draft', credits_used: 0, generation_model: 'compose', metadata: { creative_asset_id: asset.id },
  }).select('id').single();
  if (error) throw new Error(`The creative is stored but its draft post was not created: ${error.message}`);
  return data.id;
}

Deno.serve(withApiLogging('compose-creative', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  let body: Body;
  try { body = await req.json(); } catch { return fail('Invalid JSON', 400); }
  if (!body.asset_id || !/^[0-9a-f-]{36}$/i.test(body.asset_id)) return fail('asset_id is required.', 400);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return fail(auth.error || 'Unauthorized', authFailureStatus(auth));
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;

  const { data: asset } = await db.from('creative_assets')
    .select('id, plan_id, workspace_id, group_key, position, kind, channel, prompt, aspect_ratio, status, layout, reference_image_urls, social_post_id, output_url')
    .eq('id', body.asset_id).maybeSingle();
  if (!asset || !(await userHasWorkspaceCapability(db, auth.userId, asset.workspace_id, CAPABILITY))) return fail('Not found', 404);
  const ent = await assertEntitled(db, asset.workspace_id, MODULE_SLUG);
  if (!ent.ok) return ent.response;
  if (asset.kind !== 'creative') return fail('Only a branded creative asset is composed.', 400);

  const { data: plan } = await db.from('creative_plans').select('id, status, compliance')
    .eq('id', asset.plan_id).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (!plan) return fail('Not found', 404);
  if ((plan.compliance as any)?.verdict === 'blocked') return fail('This plan was blocked by the compliance review; nothing in it is composed.', 409);
  if (!body.preview && !RUNNABLE_PLAN_STATUSES.includes(plan.status)) {
    return fail(`This plan is ${plan.status}; a creative is stored only for an approved plan.`, 409);
  }

  const { data: siblingRows } = await db.from('creative_assets')
    .select('id, kind, status, output_url, social_post_id').eq('plan_id', asset.plan_id).eq('group_key', asset.group_key).neq('id', asset.id);
  const siblings = siblingRows ?? [];
  const backgroundUrl: string | null = siblings.find((s: any) => s.kind === 'image' && s.status === 'done' && s.output_url)?.output_url
    ?? asset.reference_image_urls?.[0] ?? null;
  if (!backgroundUrl) return fail('There is no picture to put the brand on yet: the post\'s image has not been generated.', 409);

  const stored = (asset.layout ?? {}) as Record<string, unknown>;
  const storedCopy = cleanCopy(stored);
  const copy = { ...storedCopy, ...cleanCopy(body.copy as Record<string, unknown>) };
  const copyChanged = (Object.keys(CREATIVE_COPY_LIMITS) as CreativeCopyField[]).some((k) => (copy[k] ?? '') !== (storedCopy[k] ?? ''));
  const presetSlug = typeof body.preset === 'string' && body.preset ? body.preset : (typeof stored.preset === 'string' ? stored.preset : DEFAULT_CREATIVE_PRESET);
  const { data: preset } = await db.from('creative_layout_presets').select('slug, layout').eq('slug', presetSlug).eq('is_active', true).maybeSingle();
  if (!preset) return fail(`There is no layout called "${presetSlug}".`, 400);

  let review: unknown = null;
  if (!body.preview && copyChanged) {
    const checked = await reviewPlan(db, { userId: auth.userId, workspaceId: asset.workspace_id, meta: { plan_id: asset.plan_id, asset_id: asset.id } }, [
      { position: asset.position, kind: 'creative', channel: asset.channel, prompt: asset.prompt ?? '', layout: { ...copy } },
    ]);
    if (!checked.ok) return fail(checked.error, checked.outOfCredits ? 402 : 503);
    if (checked.review.verdict === 'blocked') {
      return jsonResponse({
        success: false, error: `The compliance review blocked the new wording: ${checked.review.issues.map((i) => i.detail).join(' ')}`,
        compliance: checked.review,
      }, 422);
    }
    review = checked.review;
  }

  const [{ data: kit }, { data: identity }] = await Promise.all([
    db.from('workspace_brand_kits').select('*').eq('workspace_id', asset.workspace_id).maybeSingle(),
    db.from('finance_settings').select('business_logo_path').eq('workspace_id', asset.workspace_id).maybeSingle(),
  ]);
  const ratio = (asset.aspect_ratio ?? '4:5') as CreativeAspectRatio;
  const px = CREATIVE_FORMAT_PIXELS[ratio] ?? CREATIVE_FORMAT_PIXELS['4:5'];

  let png: Uint8Array;
  try {
    const [background, light, dark] = await Promise.all([
      fetchOwnPublicImage(backgroundUrl),
      downloadLogo(db, kit?.logo_storage_path ?? identity?.business_logo_path),
      downloadLogo(db, kit?.logo_dark_storage_path),
    ]);
    png = await renderCreative({
      width: px.width, height: px.height, background, logo: { light, dark },
      kit: kit ?? {}, copy, layout: preset.layout as PresetLayout,
    });
  } catch (e) {
    return fail(`The creative could not be rendered: ${(e as Error).message}`, 422);
  }

  if (body.preview) {
    return jsonResponse({ success: true, preview: `data:image/png;base64,${encodeBase64(png)}`, copy, preset: preset.slug });
  }

  const path = `creative-studio/${asset.workspace_id}/${asset.id}/${Date.now()}.png`;
  const { error: upErr } = await db.storage.from(BUCKET).upload(path, png, { contentType: 'image/png', upsert: false });
  if (upErr) return fail(`The creative could not be stored: ${upErr.message}`, 500);
  const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

  const postId = await attachToPost(db, asset, siblings, backgroundUrl, url, auth.userId);
  const { error } = await db.from('creative_assets').update({
    output_url: url, layout: { ...copy, preset: preset.slug }, status: 'done', error: null, credits_used: 0,
    model_used: 'compose', social_post_id: postId, finished_at: new Date().toISOString(),
    ...(review ? { compliance: review } : {}),
  }).eq('id', asset.id);
  if (error) return fail(`The creative is stored but its record was not updated: ${error.message}`, 500);
  return jsonResponse({ success: true, image_url: url, post_id: postId, copy, preset: preset.slug });
}));
