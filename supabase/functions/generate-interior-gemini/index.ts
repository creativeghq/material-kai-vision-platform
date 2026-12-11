/** generate-interior-gemini */

import type { DbClient } from '../_shared/supabase-client.ts';
import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { resolveReplicateToken, REPLICATE_NOT_CONFIGURED } from '../_shared/replicate-token.ts';
import { resolveOutputPath, isPlatformGeneratedImage, type SessionPathCtx } from '../_shared/storage-paths.ts';
import {
  generateImageWithGemini as _generateImageWithGemini,
  generateWithGemini,
  generateImageWithGrok as _generateImageWithGrok,
  editImageWithGrok as _editImageWithGrok,
  generateImageWithOpenAI as _generateImageWithOpenAI,
  editImageWithOpenAI as _editImageWithOpenAI,
  type OpenAIImageResult,
  IMAGE_ASPECT_RATIOS,
  type GeminiImageModel,
  type ImageAspectRatio,
} from '../_shared/ai-client.ts';
import { aspectRatioOfImage, readImageSize, type ImageSize } from '../_shared/image-dimensions.ts';
import {
  buildNarrativePrompt,
  buildFloorPlanRenderPrompt,
  buildFloorPlan3DPrompt,
  buildFloorPlanDiagramPrompt,
  buildDualReferenceStylePrompt,
} from '../_shared/interior-prompt-builder.ts';
import { getGenerationPrompt, loadPrompt, renderPromptTemplate } from '../_shared/prompt-utils.ts';
import { resolveGenerationRouting, PRICING_KEY_BY_LABEL } from '../_shared/generation-routing.ts';
import { checkGenerationModelHealth, unavailableMessage } from '../_shared/generation-health.ts';
import {
  buildProductShotPrompt,
  buildProductLifestylePrompt,
  buildMaterialTexturePrompt,
} from '../_shared/product-prompt-builder.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { getServicePricing } from '../_shared/credit-utils.ts';
import { captureException } from '../_shared/sentry.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertSafeUrl, SSRFError } from '../_shared/ssrf-guard.ts';

import { fetchImageGuarded } from '../_shared/fetch-image.ts';
import { assertEditableSource } from '../_shared/image-edit-gate.ts';
const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

/**
 * Safe chunked base64 encoder — avoids call-stack overflow on large images.
 */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Step 1 of the two-step style-transfer pipeline.
 * Sends the inspiration image to Gemini Vision and returns a structured text
 * design specification covering every visible surface, material, and finish.
 * This spec is then used in Step 2 to edit the room — the inspiration image
 * never reaches the image generator, eliminating spatial bleed entirely.
 */
async function extractDesignSpec(
  supabase: DbClient, imageBuffer: Uint8Array, style: string | undefined,
  billing: { userId: string; workspaceId?: string | null },
): Promise<string> {
  const instruction = renderPromptTemplate(
    await loadPrompt(supabase, 'tool', 'interior_aesthetic_analyst'),
    { style: style ? `\nDESIGN STYLE: ${style}` : '' },
  );
  const result = await generateWithGemini(instruction, {
    images: [{ data: imageBuffer, mediaType: 'image/jpeg' }],
    timeoutMs: 12_000,
    task: 'interior_design_spec',
    userId: billing.userId,
    workspaceId: billing.workspaceId ?? undefined,
  });
  if (!result.text) throw new Error('Gemini returned no design spec');
  return result.text;
}

/**
 * Step 2 prompt: applies an extracted text design spec to a room image.
 * Used for image-edit mode with a style reference — cosmetic changes only, no fixture replacement.
 * The inspiration image is NOT passed here — only text + room photo.
 */
async function buildApplySpecPrompt(supabase: DbClient, designSpec: string, userInstruction?: string): Promise<string> {
  return renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_apply_spec'), { design_spec: designSpec, user_instruction: userInstruction ? `\nADDITIONAL INSTRUCTION: ${userInstruction}` : '' });
}

/**
 * Step 2 prompt for copy-style mode.
 * Like buildApplySpecPrompt but allows fixture replacement — if the design spec describes
 * a different fixture type (e.g. walk-in shower where a bathtub exists), replace it fully.
 */
async function buildCopyStyleApplyPrompt(supabase: DbClient, designSpec: string, userInstruction?: string): Promise<string> {
  return renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_copy_style_apply'), { design_spec: designSpec, user_instruction: userInstruction ? `\nADDITIONAL INSTRUCTION: ${userInstruction}` : '' });
}

// ── Flux Depth Pro (Replicate) ────────────────────────────────────────────────

const STYLE_VOCAB: Record<string, string> = {
  modern: 'clean lines, neutral palette, functional furniture, minimal clutter, recessed lighting',
  minimalist: 'white surfaces, hidden storage, no ornamentation, single accent material, flooded with natural light',
  scandinavian: 'light birch wood, linen textiles, hygge warmth, muted sage and white palette, indoor plants',
  industrial: 'exposed brick, raw steel, polished concrete, Edison bulbs, dark moody palette',
  luxury: 'marble surfaces, bespoke furniture, statement lighting, rich jewel tones, layered textures',
  mediterranean: 'terracotta tiles, whitewashed plaster, wrought iron, arched openings, warm ochre tones',
  japandi: 'dark stained oak, limewash walls, wabi-sabi textures, low-profile furniture, deep calm palette',
  traditional: 'ornate mouldings, warm walnut wood, plush upholstery, Persian rugs, warm ambient lighting',
  cabin: 'exposed timber beams, wide plank flooring, natural stone, cozy fireside, warm wood tones',
  contemporary: 'bold geometric forms, mixed materials, statement art, dynamic lighting, open plan',
};

/**
 * Build a Flux text prompt for single-image room redesign.
 * No source image content — just the style direction we want applied.
 */
function buildFluxRedesignPrompt(style?: string, roomType?: string, instruction?: string): string {
  const room = roomType || 'interior space';
  const styleName = style || 'contemporary';
  const styleVocab = STYLE_VOCAB[styleName.toLowerCase()] || styleName;
  const base = `A photorealistic ${styleName} ${room}. ${styleVocab}. Premium materials, precise textures, professional interior photography quality.`;
  const extra = instruction ? ` ${instruction}.` : '';
  return `${base}${extra} Ultra-realistic physically accurate materials and lighting. 24mm architectural lens, corrected verticals, no fisheye distortion.`;
}

/**
 * Step 2 of the 3-step copy-style pipeline.
 * Gemini replaces ONLY the fixtures that differ from the design spec — keeping surfaces and
 * colors unchanged. The resulting intermediate image is then fed into Flux Depth Pro (step 3)
 * so its depth map reflects the correct fixtures rather than the originals.
 */
async function buildFixtureReplacementPrompt(supabase: DbClient, designSpec: string): Promise<string> {
  return renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_fixture_replacement'), { design_spec: designSpec });
}

/**
 * Build a Flux text prompt that applies an extracted design spec to a room.
 * Used for Copy Style — the spec was extracted from the inspiration image by Gemini Vision.
 */
async function buildFluxCopyStylePrompt(supabase: DbClient, designSpec: string, roomType?: string, userInstruction?: string): Promise<string> {
  const room = roomType || 'interior space';
  return renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_apply_aesthetic'), { room: room, design_spec: designSpec, user_instruction: userInstruction ? `\nAdditional instruction: ${userInstruction}\n` : '' });
}

/**
 * Call Flux Depth Pro on Replicate.
 * Uses depth-map extraction from the control image to lock spatial structure,
 * then applies the style prompt on top — positions are preserved by the model.
 *
 * @param controlImageUrl Public URL of the room image (structure donor)
 * @param prompt          Style description to apply
 * @returns               Replicate output image URL (temporary)
 */
async function callFluxDepthPro(
  controlImageUrl: string,
  prompt: string,
): Promise<string> {
  const { token: replicateToken } = await resolveReplicateToken();
  if (!replicateToken) throw new Error(REPLICATE_NOT_CONFIGURED);

  const requestBody = {
    input: {
      control_image: controlImageUrl,
      prompt,
      guidance: 15,
      steps: 28,
      output_format: 'jpg',
    },
  };

  console.log('[flux-depth-pro] control_image:', controlImageUrl);
  console.log('[flux-depth-pro] prompt length:', prompt.length);

  const createRes = await fetch(
    'https://api.replicate.com/v1/models/black-forest-labs/flux-depth-pro/predictions',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${replicateToken}`,
        'Content-Type': 'application/json',
        Prefer: 'wait',
      },
      body: JSON.stringify(requestBody),
    },
  );

  if (!createRes.ok) {
    const err = await createRes.text();
    console.error('[flux-depth-pro] API error:', createRes.status, err);
    throw new Error(`Flux Depth Pro creation failed (${createRes.status}): ${err}`);
  }

  const prediction = await createRes.json();
  console.log('[flux-depth-pro] prediction status:', prediction.status, 'id:', prediction.id);

  if (prediction.status === 'succeeded') {
    const out = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output;
    return out as string;
  }
  if (prediction.status === 'failed') {
    throw new Error(`Flux Depth Pro failed: ${prediction.error}`);
  }

  // Poll until done (up to 3 min: 60 × 3s)
  const predictionId = prediction.id;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const statusRes = await fetch(
      `https://api.replicate.com/v1/predictions/${predictionId}`,
      { headers: { Authorization: `Bearer ${replicateToken}` } },
    );
    const status = await statusRes.json();
    if (status.status === 'succeeded') {
      const out = Array.isArray(status.output) ? status.output[0] : status.output;
      return out as string;
    }
    if (status.status === 'failed') {
      throw new Error(`Flux Depth Pro failed: ${status.error}`);
    }
  }

  throw new Error('Flux Depth Pro timed out after 3 minutes');
}

// Credit costs and provider routing now live in _shared/generation-routing.ts so the
// billed model and the invoked model come from one derivation.

type GenerationMode = 'text-to-image' | 'image-edit' | 'redesign' | 'copy-style' | 'floor-plan-render' | 'floor-plan-3d' | 'floor-plan-text' | 'materials-selection-board' | 'product-shot' | 'product-lifestyle' | 'material-texture' | 'unstage' | 'scene-render';
type BoardMode = 'presentation-board' | 'selection-board' | 'photorealistic-render';

interface GenerateInteriorRequest {
  mode?: GenerationMode;
  prompt?: string;
  room_type?: string;
  style?: string;
  sqm?: number;
  /** floor-plan-render only: which room to photograph and from where. */
  room_view?: string;
  aspect_ratio?: ImageAspectRatio;
  model_tier?: 'fast' | 'pro' | 'grok' | 'chatgpt';
  material_images?: string[]; // up to 14 catalog product image URLs
  reference_image_url?: string;
  edit_instruction?: string;
  // Second uploaded image: style/mood reference for dual-image Copy Style and Redesign modes
  style_reference_url?: string;
  board_mode?: BoardMode;
  // Product shot (purchase-sheet doors/windows, and catalog products): a clean studio
  // render of ONE item, driven by its structured spec rather than a room scene.
  // `item_name` + `spec` are reused by product-lifestyle and material-texture, which
  // describe the same "one named thing" rather than a room.
  item_type?: 'door' | 'window' | string;
  item_name?: string;
  spec?: Record<string, unknown>;
  scene_objects?: string[];
  scene_view?: 'interior' | 'exterior';
  colour_plan?: string[];
  user_id?: string;
  workspace_id?: string;
  conversation_id?: string;
  // Call-site attribution, for the cost views (see ATTRIBUTION_SOURCES). Server-to-server only.
  source?: string;
  embed_key_id?: string;
}

/** Where a generation was triggered from, for `ai_usage_logs.metadata.source`. */
const ATTRIBUTION_SOURCES = ['embed'] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Fetch a remote image and return as Uint8Array. */
async function fetchImageBuffer(url: string): Promise<Uint8Array> {
  const { bytes } = await fetchImageGuarded(url);
  return bytes;
}

/** Upload base64 image to Supabase Storage, return permanent public URL */
async function uploadToStorage(
  supabase: DbClient,
  base64: string,
  mimeType: string,
  jobId: string,
  ctx: Partial<SessionPathCtx> = {},
  suffix = '',
): Promise<string> {
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  const path = resolveOutputPath(ctx, 'gemini', `${jobId}${suffix}.${ext}`);
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

  const { error } = await supabase.storage
    .from('generation-images')
    .upload(path, bytes, { contentType: mimeType, upsert: true });

  if (error) throw new Error(`Storage upload failed: ${error.message}`);

  const { data } = supabase.storage.from('generation-images').getPublicUrl(path);
  return data.publicUrl;
}

/** Delete a file from Supabase Storage by its storage path (e.g. "gemini/job123-intermediate.webp") */
async function deleteFromStorage(
  supabase: DbClient,
  path: string,
): Promise<void> {
  const { error } = await supabase.storage.from('generation-images').remove([path]);
  if (error) console.warn(`[storage] Failed to delete ${path}:`, error.message);
}

/** Extract storage path from a public URL (e.g. ".../generation-images/gemini/x.webp" → "gemini/x.webp") */
function storagePathFromUrl(publicUrl: string): string {
  const marker = '/generation-images/';
  const idx = publicUrl.indexOf(marker);
  return idx >= 0 ? publicUrl.slice(idx + marker.length) : publicUrl;
}

/** Check user has enough credits before starting generation (fail fast, no wasted API calls) */
async function checkCredits(
  supabase: DbClient,
  userId: string,
  required: number,
  workspaceId?: string | null,
): Promise<void> {
  // Fail-fast via preflight_credits — mirrors the debit decision (pool-if-member-else-personal) AND
  // enforces the per-member monthly cap, so a capped member is rejected BEFORE the paid Gemini call
  // rather than after. Don't echo a foreign pool's balance back to the caller (info leak).
  const { data: pf, error } = await supabase.rpc('preflight_credits', {
    p_user_id: userId, p_amount: required, p_workspace_id: workspaceId ?? null,
  });
  if (error) throw new Error(`Credit check failed: ${error.message}`);
  const row = Array.isArray(pf) ? pf[0] : pf;
  if (!row?.sufficient) {
    throw new Error(`Insufficient credits. This operation needs ${required} credits.`);
  }
}

/** Deduct credits — from the workspace pool when funded (with per-member cap), else personal. */
async function deductCredits(
  supabase: DbClient,
  userId: string,
  credits: number,
  description: string,
  workspaceId?: string | null,
): Promise<void> {
  const { data, error } = await supabase.rpc('debit_credits', {
    p_user_id: userId,
    p_amount: credits,
    p_operation_type: 'interior_generation',
    p_description: description,
    p_workspace_id: workspaceId ?? null,
  });
  if (error) throw new Error(`Credit deduction failed: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  if (row && !row.success) throw new Error(`Credit deduction failed: ${row.error_message}`);
}

/** Refund a prior debit — to the same wallet the debit came from (refund_credits mirrors the decision). */
async function refundCredits(
  supabase: DbClient,
  userId: string,
  credits: number,
  description: string,
  workspaceId?: string | null,
): Promise<void> {
  const { error } = await supabase.rpc('refund_credits', {
    p_user_id: userId,
    p_amount: credits,
    p_operation_type: 'interior_generation_refund',
    p_description: description,
    p_workspace_id: workspaceId ?? null,
  });
  if (error) console.warn(`[generate-interior-gemini] refund failed: ${error.message}`);
}

// buildMaterialsBoardPrompt lived here. The DB rows (generation/materials_board_*) always
// won over it, and those rows used single-brace {style}/{room_type} that nothing substituted
// — so the model received the literal braces while this correct builder never ran (#347 3P).

// Studio product shot for a made-to-order door/window on a purchase spec sheet. NOT a room
// scene — a single isolated item on seamless white, front elevation, true-to-spec proportions,
// so the buyer/supplier sees exactly the configured item. Driven by the structured `spec`.
Deno.serve(withApiLogging('generate-interior-gemini', async (req) => {
  // Every OpenAI call this request makes, priced from its returned usage; one unpriced call makes the total unknown.
  let openAiCalls = 0;
  let openAiCost: { rawUsd: number; markup: number } | null = { rawUsd: 0, markup: 0 };
  const tallyOpenAi = (r: OpenAIImageResult): OpenAIImageResult => {
    openAiCalls++;
    openAiCost = openAiCost && r.cost ? { rawUsd: openAiCost.rawUsd + r.cost.rawUsd, markup: r.cost.markup } : null;
    return r;
  };
  // This function writes its own success row; the client logs only failures, under the same operation.
  const ownRow = () => ({ task: 'interior_design_generation', userId: resolvedUserId, workspaceId: body.workspace_id, logUsage: false });
  const generateImageWithGemini = (...[p, c]: Parameters<typeof _generateImageWithGemini>) => _generateImageWithGemini(p, { ...c, ...ownRow() });
  const generateImageWithGrok = (...[p, c]: Parameters<typeof _generateImageWithGrok>) => _generateImageWithGrok(p, { ...c, ...ownRow() });
  const editImageWithGrok = (...[p, i, c]: Parameters<typeof _editImageWithGrok>) => _editImageWithGrok(p, i, { ...c, ...ownRow() });
  const generateImageWithOpenAI = async (...[p, c]: Parameters<typeof _generateImageWithOpenAI>) => tallyOpenAi(await _generateImageWithOpenAI(p, { ...c, ...ownRow() }));
  const editImageWithOpenAI = async (...[p, i, c]: Parameters<typeof _editImageWithOpenAI>) => tallyOpenAi(await _editImageWithOpenAI(p, i, { ...c, ...ownRow() }));
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Parse body first (needed for both auth paths)
  let body: GenerateInteriorRequest;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
  }

  // Auth: accept service role key (internal server-to-server) OR user JWT
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  let resolvedUserId: string;
  let keyWorkspaceId: string | null | undefined;
  // Only a server-to-server caller may attribute the spend to something other than "the app" —
  // see ATTRIBUTION_SOURCES. Set here, next to the check that establishes it, rather than
  // re-derived at the log insert where the reason would no longer be visible.
  const isServiceCall = token === supabaseServiceKey;

  if (isServiceCall && body.user_id) {
    // Internal server-to-server call (agent-chat, Python backend, etc.)
    resolvedUserId = body.user_id;
  } else {
    const auth = await authenticate(req, { requireUser: true });
    if (!auth.success || !auth.userId) {
      return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
    }
    resolvedUserId = auth.userId;
    keyWorkspaceId = auth.apiKey ? auth.apiKey.workspace_id : undefined;
  }

  // Invariant 1 (#364 EX-1). `body.workspace_id` decides which pool is debited, which workspace
  // the `generation_3d` row belongs to, and which admins can read the `ai_usage_logs` row through
  // its `is_workspace_admin(workspace_id)` policy. Unverified, any signed-in user could name a
  // workspace they have never belonged to and write generation history and cost rows into it.
  // `debit_credits` already falls back to the personal wallet for a non-member, so this was never
  // credit theft — but the ROWS still landed in the victim's tenant, visible to their admins.
  if (!isServiceCall && body.workspace_id && (
    (keyWorkspaceId !== undefined && body.workspace_id !== keyWorkspaceId)
    || !(await userHasWorkspaceCapability(supabase, resolvedUserId, body.workspace_id, ['agent.use', 'moodboards.use', 'projects.use'])))) {
    return jsonResponse({ success: false, error: 'Not found' }, 404);
  }

  // Invariant 7 (#364 EX-7). Validate EVERY inbound image URL here, at the input, rather than
  // relying on `fetchImageBuffer` — because `redesign` and `copy-style` hand
  // `reference_image_url` straight to `callFluxDepthPro`, i.e. to Replicate, which fetches it
  // from THEIR network before anything here ever downloads it. A provider fetching an internal
  // address on our behalf is the same primitive as fetching it ourselves. Validating at the
  // input means a new mode cannot reintroduce the gap by forgetting to fetch first.
  try {
    for (const candidate of [
      body.reference_image_url,
      body.style_reference_url,
      ...(body.material_images ?? []).slice(0, 14),
    ]) {
      if (candidate) await assertSafeUrl(candidate, { allowSchemes: ['https:'] });
    }
  } catch (e) {
    // Never echo the URL or the upstream status — that turns the error into a response oracle.
    return jsonResponse(
      { success: false, error: e instanceof SSRFError ? `Rejected image URL: ${e.message}` : 'Invalid image URL' },
      400,
    );
  }

  const jobId = crypto.randomUUID();
  const uploadCtx: Partial<SessionPathCtx> = { userId: resolvedUserId, conversationId: body.conversation_id };
  const aspectRatio: ImageAspectRatio = body.aspect_ratio ?? '16:9';
  const mode: GenerationMode = body.mode ?? detectMode(body);

  /** The shape a TRANSFORMED photo comes back in. */
  const aspectRatioForSource = (source: Uint8Array): ImageAspectRatio =>
    body.aspect_ratio ?? aspectRatioOfImage(source, IMAGE_ASPECT_RATIOS) ?? aspectRatio;

  /**
   * The same thing for a mode that never had the bytes in hand (redesign and copy-style hand a
   * URL straight to Flux). The download is for MEASUREMENT, so it must not be able to fail the
   * generation: `fetchImageGuarded` throws above its size cap, and turning a working redesign
   * into a post-debit 500 to get a nicer crop is a bad trade. Returns the buffer too, so the
   * paths that need it later do not fetch twice.
   */
  const measureSource = async (url: string): Promise<{ buffer: Uint8Array | null; aspectRatio: ImageAspectRatio }> => {
    try {
      const buffer = await fetchImageBuffer(url);
      return { buffer, aspectRatio: aspectRatioForSource(buffer) };
    } catch (err) {
      console.warn('[generate-interior-gemini] could not measure the source image, using the default ratio:', String(err));
      return { buffer: null, aspectRatio };
    }
  };

  // ── What may be edited (see _shared/image-edit-gate.ts) ──────────────────────────────
  // This function is the chokepoint for every image the platform alters: the agent's
  // generate_gemini tool, AgentHub's edit modal, projectsService, productMaterialMapsService
  // all land here. The gate goes HERE and not in the agent's prompt
  // because three of those five callers never involve a model turn at all.
  const EDIT_MODES: GenerationMode[] = ['image-edit', 'redesign', 'copy-style', 'floor-plan-render', 'floor-plan-3d', 'unstage', 'scene-render'];
  const gatedSources = EDIT_MODES.includes(mode)
    ? [body.reference_image_url, body.style_reference_url].filter((u): u is string => typeof u === 'string' && !!u)
    : [];
  for (const gatedSource of gatedSources) {
    // An image this platform generated is exempt — we made it, and re-classifying every
    // "warmer lighting" on our own render would tax the normal design loop for nothing.
    // Recognised by its storage path, not by the caller's word for it.
    const isOurs = isPlatformGeneratedImage(gatedSource);
    const gate = await assertEditableSource(
      supabase,
      gatedSource,
      body.edit_instruction ?? body.prompt ?? '',
      isOurs,
      resolvedUserId,
      body.workspace_id ?? null,
    );
    if (!gate.allowed) {
      console.warn(`[generate-interior-gemini] edit refused (${gate.documentKind ?? 'unknown'}) user=${resolvedUserId} mode=${mode}`);
      return jsonResponse({ success: false, error: gate.message, refused: true }, 422);
    }
  }
  // Single source for provider + price (see _shared/generation-routing.ts): credits
  // are keyed off the label of the model that actually runs, so the two can't drift.
  // Pinned catalog materials make this a multi-image prompt, which only Gemini takes —
  // the routing collapses the tier to Gemini so the price collapses with it.
  const routing = resolveGenerationRouting(mode, body.model_tier, {
    // A material reference on an EDIT makes it a two-image brief, and Grok's and gpt-image-1's
    // edit endpoints take exactly one image. Left on those tiers the reference is accepted, gated
    // (and charged for), and then silently dropped — the user's tile never reaches the model at
    // all, which is the whole defect this file was just fixed for. `multiReference` is the
    // existing mechanism for that: it collapses the tier to Gemini and prices it as Gemini.
    multiReference: (body.material_images?.length ?? 0) > 0
      || (mode === 'image-edit' && !!body.style_reference_url)
      || mode === 'scene-render',
  });
  const useGrok = routing.provider === 'grok';
  // ChatGPT (gpt-image-1): the same single-image generate-or-edit shape as Grok, so it
  // sits beside `useGrok` in every branch below and is never derived from the tier here.
  const useOpenAI = routing.provider === 'openai';
  const isFluxMode = routing.provider === 'flux';
  const model: GeminiImageModel = routing.geminiModel;
  const credits = routing.credits;
  const modelLabel = routing.modelLabel;

  // Ask the registry whether this model can run BEFORE taking any money. Without this a
  // `redesign` on the unfunded/uncredentialled Flux path debited 20 credits, failed, and
  // refunded 20 — a ledger that nets to zero and a user who waited for nothing and was told
  // nothing useful. Fails open, so an unreadable registry cannot block generation.
  // `PRICING_KEY_BY_LABEL` maps the response-payload label to the registry id for the one
  // case where they differ (`grok-aurora` → `xai-aurora`).
  const health = await checkGenerationModelHealth(
    supabase,
    PRICING_KEY_BY_LABEL[modelLabel] ?? modelLabel,
  );
  if (!health.runnable) {
    return jsonResponse(
      { success: false, error: unavailableMessage(modelLabel, health.reason), model: modelLabel },
      503,
    );
  }

  let debited = false;
  try {
    // Fail fast before spending 20-30s on generation
    await checkCredits(supabase, resolvedUserId, credits, body.workspace_id);
    // Debit BEFORE the paid Gemini call (invariant #10): the per-member cap is enforced atomically
    // at debit time, so concurrent over-cap requests can't all run paid compute before a debit lands.
    // Refunded in the catch below if generation fails.
    // `modelLabel`, not `model`: `model` is only meaningful when the provider IS Gemini, so a
    // Grok or Flux run wrote a ledger line reading "gemini-nano-banana-2.1" beside the Grok
    // charge.
    await deductCredits(supabase, resolvedUserId, credits, `Interior design generation (${modelLabel}, ${mode})`, body.workspace_id);
    debited = true;

    let imageUrl: string;

    // ── Provenance for the caller ─────────────────────────────────────────────────────────
    // What this run ACTUALLY edited. The agent never sees the picture it produced — it gets a
    // URL — so with nothing else in the response it can only assert or hedge. It did both:
    // "the base photo was locked in as the edit source" on a run that had edited a tile swatch,
    // then, once that was genuinely fixed, "I can't tell you whether the base photo actually got
    // through this time" on a run that had worked (conversation b520cc11).
    let sourceSize: ImageSize | null = null;
    let outputSize: ImageSize | null = null;

    /**
     * Upload, and measure what we are uploading on the way past.
     *
     * Reads the header off the first 3KB of the base64 rather than decoding the whole image a
     * second time — enough for PNG/JPEG/WebP, and `readImageSize` returns null rather than a
     * guess when it is not, which reports as "unknown" instead of as a wrong number.
     */
    const persistMeasured = async (b64: string, mimeType: string): Promise<string> => {
      try {
        outputSize = readImageSize(Uint8Array.from(atob(b64.slice(0, 4096)), (c) => c.charCodeAt(0)));
      } catch {
        outputSize = null;
      }
      return uploadToStorage(supabase, b64, mimeType, jobId, uploadCtx);
    };

    // ── Mode 1: text-to-image ──────────────────────────────────────────────
    if (mode === 'text-to-image') {
      const narrative = await buildNarrativePrompt(supabase, {
        room_type: body.room_type,
        style: body.style,
        materials: body.material_images ? undefined : undefined,
        user_prompt: body.prompt,
        // The same pair the debit above used, so the prompt-build call and the image it feeds
        // land on the same tenant's cost line instead of one of them landing on nobody's.
        user_id: resolvedUserId,
        workspace_id: body.workspace_id,
      });

      // If material_images provided, fetch them as reference inputs
      let prompt: string | { text: string; images: (Uint8Array | string)[] } = narrative;
      if (body.material_images && body.material_images.length > 0) {
        const materialBuffers = await Promise.all(
          body.material_images.slice(0, 14).map(fetchImageBuffer),
        );
        prompt = { text: narrative, images: materialBuffers };
      }

      // Honour model_tier here too — this was the LAST generative mode still ignoring
      // it, so `model_tier: 'grok'` billed grok-aurora and ran Gemini Flash. It is also
      // now the hot path: the interior grid renders one tile per tier, so a silently
      // Gemini-serving Grok tile would be a duplicate image at the Grok price.
      // `useGrok`/`useOpenAI` are already false when material_images made this multi-reference.
      const result = useGrok
        ? await generateImageWithGrok(narrative)
        : useOpenAI
          ? await generateImageWithOpenAI(narrative, { userId: resolvedUserId, workspaceId: body.workspace_id })
          : await generateImageWithGemini(prompt, { model, aspectRatio });
      imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
    }

    // ── Mode: product-shot (purchase-sheet door/window) ────────────────────
    // A single isolated item on seamless white, rendered true to its spec. Portrait by
    // default for doors, landscape-ish for windows. Used when a purchase item is NOT a
    // catalog product (no real photo), so the spec sheet still shows the configured item.
    else if (mode === 'product-shot') {
      const itemType = body.item_type ?? 'door';
      const hasName = Boolean(body.item_name && body.item_name.trim());
      const shotPrompt = buildProductShotPrompt(
        itemType,
        hasName ? body.item_name! : (body.prompt ?? ''),
        body.spec ?? {},
        hasName ? body.prompt : undefined,
      );
      const shotRatio = (body.aspect_ratio
        ?? (itemType.toLowerCase() === 'window' ? '4:3' : '3:4')) as ImageAspectRatio;
      // Honour model_tier here too. This mode was Gemini-only, so asking for Grok
      // silently billed the Grok rate and ran Gemini anyway.
      const result = useGrok
        ? await generateImageWithGrok(shotPrompt)
        : useOpenAI
          ? await generateImageWithOpenAI(shotPrompt, { userId: resolvedUserId, workspaceId: body.workspace_id })
          : await generateImageWithGemini(shotPrompt, { model, aspectRatio: shotRatio });
      imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
    }

    // ── Mode: product-lifestyle ────────────────────────────────────────────
    // A catalog product staged in a room. With a reference photo the product is
    // preserved and only the room is generated around it.
    else if (mode === 'product-lifestyle') {
      const lifePrompt = buildProductLifestylePrompt(
        body.item_name ?? '',
        body.room_type,
        body.style,
        body.prompt,
        Boolean(body.reference_image_url),
      );
      const lifeRatio = (body.aspect_ratio ?? '4:3') as ImageAspectRatio;

      if (body.reference_image_url) {
        const productBuffer = await fetchImageBuffer(body.reference_image_url);
        const result = useGrok
          ? await editImageWithGrok(lifePrompt, productBuffer)
          : useOpenAI
            ? await editImageWithOpenAI(lifePrompt, productBuffer, { userId: resolvedUserId, workspaceId: body.workspace_id })
            : await generateImageWithGemini(
                { text: lifePrompt, images: [productBuffer] },
                { model, aspectRatio: lifeRatio },
              );
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      } else {
        const result = useGrok
          ? await generateImageWithGrok(lifePrompt)
          : useOpenAI
            ? await generateImageWithOpenAI(lifePrompt, { userId: resolvedUserId, workspaceId: body.workspace_id })
            : await generateImageWithGemini(lifePrompt, { model, aspectRatio: lifeRatio });
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      }
    }

    // ── Mode: material-texture ─────────────────────────────────────────────
    // A seamless swatch destined for a 3D material slot (#321/#260), not for display.
    // Square by default — a non-square tile distorts when repeated across UVs.
    else if (mode === 'material-texture') {
      const texPrompt = buildMaterialTexturePrompt(body.item_name ?? body.prompt ?? '', body.prompt);
      const texRatio = (body.aspect_ratio ?? '1:1') as ImageAspectRatio;

      if (body.reference_image_url) {
        // Flatten a real supplier swatch into a tileable version of ITSELF, rather
        // than inventing a material that the customer will not receive.
        const swatchBuffer = await fetchImageBuffer(body.reference_image_url);
        const result = useGrok
          ? await editImageWithGrok(texPrompt, swatchBuffer)
          : useOpenAI
            ? await editImageWithOpenAI(texPrompt, swatchBuffer, { userId: resolvedUserId, workspaceId: body.workspace_id, size: '1024x1024' })
            : await generateImageWithGemini(
                { text: texPrompt, images: [swatchBuffer] },
                { model, aspectRatio: texRatio },
              );
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      } else {
        const result = useGrok
          ? await generateImageWithGrok(texPrompt)
          : useOpenAI
            ? await generateImageWithOpenAI(texPrompt, { userId: resolvedUserId, workspaceId: body.workspace_id, size: '1024x1024' })
            : await generateImageWithGemini(texPrompt, { model, aspectRatio: texRatio });
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      }
    }

    // ── Mode 2: image-edit ─────────────────────────────────────────────────
    else if (mode === 'image-edit') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for image-edit mode' }, 400);
      }

      const sourceBuffer = await fetchImageBuffer(body.reference_image_url);
      const instruction = body.edit_instruction ?? body.prompt ?? 'Redesign this room with updated materials and finishes';
      const editAspectRatio = aspectRatioForSource(sourceBuffer);
      sourceSize = readImageSize(sourceBuffer);

      if (useGrok) {
        // Grok Aurora edit — sends image directly, superior spatial accuracy
        const grokPrompt = renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_targeted_edit'), { instruction: instruction });

        const result = await editImageWithGrok(grokPrompt, sourceBuffer);
        imageUrl = await persistMeasured(result.base64, result.mimeType);
      } else if (useOpenAI) {
        // ChatGPT (gpt-image-1) edit — the source photo goes to /v1/images/edits with the
        // same targeted-edit template Grok uses; no mask, so the whole frame is re-rendered
        // under the instruction while the template pins the architecture.
        const openAiPrompt = renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_targeted_edit'), { instruction: instruction });

        const result = await editImageWithOpenAI(openAiPrompt, sourceBuffer, { userId: resolvedUserId, workspaceId: body.workspace_id });
        imageUrl = await persistMeasured(result.base64, result.mimeType);
      } else if (body.style_reference_url) {
        // A reference image on a TARGETED EDIT means "use THIS one" — this tile, this finish,
        // this fabric. So its PIXELS go to the model, next to the room, in the order
        // `IMAGE_LABELS` names them (reference first, room second).
        const styleBuffer = await fetchImageBuffer(body.style_reference_url);
        const editWithRefText = renderPromptTemplate(
          await getGenerationPrompt(supabase, 'interior_targeted_edit_with_reference'),
          { instruction: instruction },
        );
        const result = await generateImageWithGemini(
          { text: editWithRefText, images: [styleBuffer, sourceBuffer] },
          { model, aspectRatio: editAspectRatio },
        );
        imageUrl = await persistMeasured(result.base64, result.mimeType);
      } else {
        // Gemini direct edit
        const editText = renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_reference_redesign'), { instruction: instruction });

        const result = await generateImageWithGemini(
          { text: editText, images: [sourceBuffer] },
          { model, aspectRatio: editAspectRatio },
        );
        imageUrl = await persistMeasured(result.base64, result.mimeType);
      }
    }

    // ── Mode 2b: unstage — strip the room back to its architecture ─────────
    // Deliberately NOT folded into image-edit. That mode's prompt is built to preserve
    // "every fixed element ... sink, vanity, toilet, shower, bath" AND the furniture, and
    // only restyle surfaces — the exact opposite instruction. Reusing it and hoping the
    // free-text overrode it is how a mode ends up quietly doing something else.
    else if (mode === 'unstage') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for unstage mode' }, 400);
      }

      const sourceBuffer = await fetchImageBuffer(body.reference_image_url);
      // The caller's own carve-outs ("leave the built-in wardrobe", "keep the curtains").
      // Rendered into the template rather than concatenated, so an empty value is a stated
      // "none" instead of a dangling placeholder the model has to interpret.
      sourceSize = readImageSize(sourceBuffer);
      const keepInstruction = (body.edit_instruction ?? '').trim();
      const unstagePrompt = renderPromptTemplate(
        await getGenerationPrompt(supabase, 'interior_unstage'),
        { instruction: keepInstruction || 'None — remove every movable item.' },
      );

      const result = await generateImageWithGemini(
        { text: unstagePrompt, images: [sourceBuffer] },
        { model, aspectRatio: aspectRatioForSource(sourceBuffer) },
      );
      imageUrl = await persistMeasured(result.base64, result.mimeType);
    }

    // ── Mode 3: redesign — Gemini restyles, the prompt keeps the room ─────
    else if (mode === 'redesign') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for redesign mode' }, 400);
      }

      const sourceBuffer = await fetchImageBuffer(body.reference_image_url);
      sourceSize = readImageSize(sourceBuffer);
      const extra = (body.edit_instruction ?? body.prompt ?? '').trim();
      const redesignPrompt = renderPromptTemplate(
        await getGenerationPrompt(supabase, 'interior_redesign_gemini'),
        {
          style: body.style || 'contemporary',
          room: body.room_type || 'interior space',
          instruction: extra ? `ADDITIONAL INSTRUCTION: ${extra}` : '',
        },
      );
      const result = await generateImageWithGemini(
        { text: redesignPrompt, images: [sourceBuffer] },
        { model, aspectRatio: aspectRatioForSource(sourceBuffer) },
      );
      imageUrl = await persistMeasured(result.base64, result.mimeType);
    }

    // ── Mode 4: copy-style ─────────────────────────────────────────────────
    // Grok path (1-step): both images sent directly — Aurora natively understands
    //   "take the style from image 1, apply it to the room in image 2".
    //   Eliminates spec extraction delay and hallucination risk.
    // Gemini+Flux path (2-step): Gemini Vision extracts spec → Flux Depth Pro applies
    //   it depth-locked to the room. Inspiration never reaches Flux → zero spatial bleed.
    else if (mode === 'copy-style') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for copy-style mode' }, 400);
      }
      if (!body.style_reference_url) {
        return jsonResponse({ success: false, error: 'style_reference_url (inspiration image) required for copy-style mode' }, 400);
      }

      if (useGrok) {
        // Grok 1-step: inspiration + room → apply style directly
        // Aurora handles multi-image context natively via the edits endpoint
        const roomBuffer = await fetchImageBuffer(body.reference_image_url);
        const inspirationBuffer = await fetchImageBuffer(body.style_reference_url);

        // Encode inspiration as base64 data URL for embedding in the prompt
        const inspirationB64 = toBase64(inspirationBuffer);
        const grokCopyStylePrompt = renderPromptTemplate(await getGenerationPrompt(supabase, 'interior_style_transfer'), { body: body.prompt ? `\nADDITIONAL INSTRUCTION: ${body.prompt}` : '', inspiration_b64: inspirationB64 });

        const result = await editImageWithGrok(grokCopyStylePrompt, roomBuffer);
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      } else {
        // Gemini + Flux 2-step pipeline (primary for non-grok)
        const inspirationBuffer = await fetchImageBuffer(body.style_reference_url);
        // Measured up front rather than inside the failure path: it is what pins the OUTPUT SHAPE
        // to the user's room, and the buffer is reused by both fallbacks below. Tolerant — a room
        // photo too large to download for measurement must not fail a Flux run that never needed
        // the bytes.
        const measuredRoom = await measureSource(body.reference_image_url);
        const roomAspectRatio = measuredRoom.aspectRatio;
        let fluxPrompt: string;
        let designSpec: string | null = null;
        try {
          designSpec = await extractDesignSpec(supabase, inspirationBuffer, body.style, { userId: resolvedUserId, workspaceId: body.workspace_id });
          fluxPrompt = await buildFluxCopyStylePrompt(supabase, designSpec, body.room_type, body.prompt);
        } catch (specErr) {
          console.warn('[copy-style] Spec extraction failed, using fallback:', specErr);
          fluxPrompt = buildFluxRedesignPrompt(body.style, body.room_type, body.prompt ?? 'Apply a high-end complete visual transformation.');
        }

        try {
          const replicateUrl = await callFluxDepthPro(body.reference_image_url, fluxPrompt);
          if (!replicateUrl) throw new Error('Flux returned empty output URL');
          const imgBuffer = await fetchImageBuffer(replicateUrl);
          imageUrl = await uploadToStorage(supabase, toBase64(imgBuffer), 'image/jpeg', jobId, uploadCtx);
        } catch (fluxErr) {
          console.warn('[copy-style] Flux failed, falling back to Gemini:', String(fluxErr));
          // Only the Gemini fallbacks genuinely need the pixels — if the measuring fetch failed,
          // this is where it is allowed to throw, exactly as it did before.
          const roomBuffer = measuredRoom.buffer ?? await fetchImageBuffer(body.reference_image_url);
          if (designSpec) {
            const applyPrompt = await buildCopyStyleApplyPrompt(supabase, designSpec, body.prompt);
            const result = await generateImageWithGemini(
              { text: applyPrompt, images: [roomBuffer] },
              { model, aspectRatio: roomAspectRatio },
            );
            imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
          } else {
            const dualPrompt = await buildDualReferenceStylePrompt(supabase, body.style, body.prompt);
            const result = await generateImageWithGemini(
              { text: dualPrompt, images: [inspirationBuffer, roomBuffer] },
              { model, aspectRatio: roomAspectRatio },
            );
            imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
          }
        }
      }
    }

    // ── Mode 5: floor-plan-render (image input → photorealistic top-down) ──
    else if (mode === 'floor-plan-render') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for floor-plan-render mode' }, 400);
      }

      const sourceBuffer = await fetchImageBuffer(body.reference_image_url);

      if (body.style_reference_url) {
        // Two-step style-transfer pipeline (same as image-edit mode)
        const styleBuffer = await fetchImageBuffer(body.style_reference_url);
        let applyPrompt: string;
        try {
          const designSpec = await extractDesignSpec(supabase, styleBuffer, body.style, { userId: resolvedUserId, workspaceId: body.workspace_id });
          applyPrompt = await buildApplySpecPrompt(supabase, designSpec, body.prompt);
        } catch (specErr) {
          console.warn('[generate-interior-gemini] Spec extraction failed (floor-plan-render), using fallback:', specErr);
          applyPrompt = await buildApplySpecPrompt(supabase, 
            `Apply a complete visual transformation matching the style of the provided inspiration: ${body.style ?? 'high-end contemporary'}. Copy all surface materials, colors, tile patterns, fixture finishes, and hardware from the inspiration image.`,
            body.prompt,
          );
        }
        const result = await generateImageWithGemini(
          { text: applyPrompt, images: [sourceBuffer] },
          { model, aspectRatio: '1:1' },
        );
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      } else {
        // Single image: floor plan → perspective render, or style reference → new design
        const basePrompt = await buildFloorPlanRenderPrompt(supabase, body.style, body.prompt);
        const roomView = typeof body.room_view === 'string' ? body.room_view.trim().slice(0, 1200) : '';
        const renderPrompt = roomView
          ? `${basePrompt}

VIEW OVERRIDE — the camera position above is replaced. Photograph this specific room from inside, at eye level, keeping its walls, doors, windows and furniture arrangement as shown in the attached image: ${roomView}`
          : basePrompt;
        const result = await generateImageWithGemini(
          { text: renderPrompt, images: [sourceBuffer] },
          { model, aspectRatio: body.aspect_ratio ?? '1:1' },
        );
        imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
      }
    }

    else if (mode === 'scene-render') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url (the 3D capture) required for scene-render mode' }, 400);
      }
      const captureBuffer = await fetchImageBuffer(body.reference_image_url);
      sourceSize = readImageSize(captureBuffer);
      const styleBuffer = body.style_reference_url ? await fetchImageBuffer(body.style_reference_url) : null;
      const materialBuffers: Uint8Array[] = [];
      for (const url of (body.material_images ?? []).slice(0, 6)) {
        try { materialBuffers.push(await fetchImageBuffer(url)); } catch (err) {
          console.warn('[generate-interior-gemini] scene-render material image skipped:', String(err));
        }
      }
      const roles: string[] = [];
      if (styleBuffer) roles.push('IMAGE 1 is a STYLE reference: take its mood, palette, materials and lighting. Take NOTHING of its layout, room or furniture positions.');
      if (materialBuffers.length) {
        const first = styleBuffer ? 2 : 1;
        roles.push(`IMAGES ${first}–${first + materialBuffers.length - 1} are product or material samples for objects listed below: reproduce their look on the matching object.`);
      }
      roles.push('The LAST image is the 3D layout to photograph.');
      const objects = (body.scene_objects ?? []).slice(0, 80)
        .map((line) => `- ${String(line).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n') || '- (no listed objects)';
      const renderText = renderPromptTemplate(await getGenerationPrompt(supabase, body.scene_view === 'exterior' ? 'scene_studio_render_exterior' : 'scene_studio_render'), {
        objects,
        image_roles: roles.join('\n'),
        style: (body.style ?? 'as the room already suggests').slice(0, 200),
        instruction: body.prompt ? `ADDITIONAL INSTRUCTION: ${body.prompt.slice(0, 600)}` : '',
        colour_plan: (body.colour_plan ?? []).length
          ? `COLOUR PLAN (use every colour in it; it sets each named part's colour even where the 3D view shows another):\n${(body.colour_plan ?? []).slice(0, 16).map((l) => `- ${String(l).replace(/\s+/g, ' ').slice(0, 120)}`).join('\n')}`
          : '',
      });
      const result = await generateImageWithGemini(
        { text: renderText, images: [...(styleBuffer ? [styleBuffer] : []), ...materialBuffers, captureBuffer] },
        { model, aspectRatio: aspectRatioForSource(captureBuffer) },
      );
      imageUrl = await persistMeasured(result.base64, result.mimeType);
    }

    // ── floor-plan-3d: the WHOLE plan as one top-down 3D cutaway, built on the plan's own walls ──
    else if (mode === 'floor-plan-3d') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for floor-plan-3d mode' }, 400);
      }
      const planBuffer = await fetchImageBuffer(body.reference_image_url);
      const planPrompt = await buildFloorPlan3DPrompt(supabase, body.style, body.prompt);
      // A plan is rarely square: take the output shape from the plan so the building is not cropped.
      const planShape = await measureSource(body.reference_image_url);
      const result = await generateImageWithGemini(
        { text: planPrompt, images: [planBuffer] },
        { model, aspectRatio: body.aspect_ratio ?? planShape.aspectRatio },
      );
      imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
    }

    // ── Mode 4: floor-plan-text (text → 2D floor plan diagram) ─────────────
    else if (mode === 'floor-plan-text') {
      const diagramPrompt = await buildFloorPlanDiagramPrompt(supabase, {
        room_type: body.room_type,
        style: body.style,
        sqm: body.sqm,
        user_description: body.prompt,
      });

      const diagramResult = await generateImageWithGemini(
        diagramPrompt,
        { model, aspectRatio: '1:1' },
      );
      imageUrl = await uploadToStorage(supabase, diagramResult.base64, diagramResult.mimeType, jobId, uploadCtx);
    }

    // ── Mode 5: materials-selection-board ──────────────────────────────────
    else if (mode === 'materials-selection-board') {
      if (!body.reference_image_url) {
        return jsonResponse({ success: false, error: 'reference_image_url required for materials-selection-board mode' }, 400);
      }

      const boardMode: BoardMode = body.board_mode ?? 'selection-board';
      // Defaults match the builder this replaced — an empty {{room_type}} would render
      // "a  presentation sheet for a  ", which is how the single-brace bug looked to the model.
      const boardPrompt = renderPromptTemplate(
        await getGenerationPrompt(supabase, `materials_board_${boardMode}`),
        {
          room_type: body.room_type ?? 'interior space',
          style: body.style ?? 'contemporary',
          user_prompt: body.prompt ?? '',
        },
      );
      const sourceBuffer = await fetchImageBuffer(body.reference_image_url);
      const result = await generateImageWithGemini(
        { text: boardPrompt, images: [sourceBuffer] },
        { model, aspectRatio: body.aspect_ratio ?? '1:1' },
      );
      imageUrl = await uploadToStorage(supabase, result.base64, result.mimeType, jobId, uploadCtx);
    }

    else {
      return jsonResponse({ success: false, error: `Unknown mode: ${mode}` }, 400);
    }

    // Image models are priced PER IMAGE, not per token, so there is no token-cost path
    // for them. Until 2026-08-02 this insert set no cost columns at all — every
    // interior_design_generation row carried a NULL raw/billed cost, so image generation
    // was invisible to every USD cost view while still debiting credits.
    // `getServicePricing` reads the same `ai_model_pricing` table as everything else.
    const pricingKey = routing.pricingKey;
    const imagePricing = await getServicePricing(supabase, pricingKey);
    if (!imagePricing) {
      console.warn(`[generate-interior-gemini] no ai_model_pricing row for "${pricingKey}" — cost logged as null`);
    }
    const openAiPriced = routing.provider === 'openai' && openAiCalls > 0;
    const rawCostUsd = openAiPriced ? (openAiCost?.rawUsd ?? null) : imagePricing ? imagePricing.cost_per_unit : null;
    const markup = openAiPriced ? (openAiCost?.markup ?? null) : imagePricing?.markup_multiplier ?? null;
    const billedCostUsd = rawCostUsd !== null && markup !== null ? rawCostUsd * markup : null;

    // WHO the spend belongs to, not just who it was billed to.
    const attributedSource = isServiceCall
      && (ATTRIBUTION_SOURCES as readonly string[]).includes(String(body.source ?? ''))
      ? String(body.source)
      : null;
    const attributedKeyId = attributedSource && UUID_RE.test(String(body.embed_key_id ?? ''))
      ? String(body.embed_key_id)
      : null;

    // Billing row: never throw (credits are already debited and the upstream call already
    // happened), but never silent either — the old `.then(() => {}, () => {})` discarded the
    // outcome, which is the `stamp_job_refresh_cost` shape: spend charged to a tenant and
    // reported against nobody. try/catch covers both failure modes, since supabase-js RESOLVES
    // with `{ error }` on an RLS denial and REJECTS on a transport error (#347 audit).
    try {
      const { error: usageErr } = await supabase.from('ai_usage_logs').insert({
        user_id: resolvedUserId,
        workspace_id: body.workspace_id ?? null,
        operation_type: 'interior_design_generation',
        model_name: modelLabel,
        credits_debited: credits,
        raw_cost_usd: rawCostUsd,
        billed_cost_usd: billedCostUsd,
        markup_multiplier: markup,
        metadata: {
          mode,
          model: modelLabel,
          billing_type: openAiPriced ? 'token_based' : 'per_unit',
          units: openAiPriced ? openAiCalls : 1,
          success: true,
          ...(attributedSource ? { source: attributedSource } : {}),
          ...(attributedKeyId ? { embed_key_id: attributedKeyId } : {}),
        },
      });
      if (usageErr) throw usageErr;
    } catch (usageErr) {
      console.error('[generate-interior-gemini] ai_usage_logs insert FAILED — spend is unattributed', usageErr);
      await captureException(
        usageErr instanceof Error ? usageErr : new Error(String((usageErr as { message?: string })?.message ?? usageErr)),
        {
          tags: { area: 'billing', operation: 'interior_design_generation' },
          extra: { user_id: resolvedUserId, workspace_id: body.workspace_id ?? null, credits },
          fingerprint: ['ai-usage-log-write-failed', 'interior_design_generation'],
        },
      );
    }

    // Persist to generation_3d.
    // `request_type` is CHECK-constrained to exactly 'text_to_image' | 'image_to_image' |
    // 'hybrid'. This used to write the raw `mode` — 'text-to-image', 'image-edit',
    // 'product-shot', or 'materials_selection_board_<board_mode>' — none of which satisfy it.
    // The insert therefore failed EVERY time, its result was never destructured, and the
    // function still returned success:true.
    const REQUEST_TYPE_BY_MODE: Record<string, 'text_to_image' | 'image_to_image' | 'hybrid'> = {
      'text-to-image': 'text_to_image',
      'floor-plan-text': 'text_to_image',
      'image-edit': 'image_to_image',
      'unstage': 'image_to_image',
      'redesign': 'image_to_image',
      'copy-style': 'image_to_image',
      'floor-plan-render': 'image_to_image',
      'floor-plan-3d': 'image_to_image',
      'scene-render': 'image_to_image',
      'product-shot': 'image_to_image',
      // A reference image plus a prompt-driven board layout — neither pure branch fits.
      'materials-selection-board': 'hybrid',
    };
    const requestType = REQUEST_TYPE_BY_MODE[mode] ?? 'hybrid';

    const { error: genErr } = await supabase.from('generation_3d').insert({
      id: jobId,
      user_id: resolvedUserId,
      workspace_id: body.workspace_id,
      prompt: body.prompt ?? '',
      room_type: body.room_type,
      style: body.style,
      generation_status: 'completed',
      progress_percentage: 100,
      request_type: requestType,
      // The output URL, in the column every reader actually looks at. It was written ONLY into
      // `models_results[<label>].image_url`, so `image_urls` was `[]` on every row this function
      // has ever written: ProgressiveImageGrid's restore reads `image_urls`, the admin image
      // tally counts `image_urls`, and when the chat message that carried the URL fails to save
      // (client navigates away mid-turn — which happened, twice, in b520cc11) a paid render was
      // reachable from nothing at all.
      image_urls: [imageUrl],
      models_queue: (mode === 'redesign' || mode === 'copy-style')
        ? [{ id: 'flux-depth-pro', name: 'Flux Depth Pro', provider: 'replicate' }]
        : [{ id: model, name: `Gemini ${model}`, provider: 'google' }],
      models_results: {
        // `mode` is kept here because request_type can only hold one of three coarse values —
        // this is where the specific generation mode survives.
        mode,
        [modelLabel]: { success: true, image_url: imageUrl, board_mode: body.board_mode },
      },
      workflow_status: 'completed',
      completed_at: new Date().toISOString(),
    });
    if (genErr) {
      // Loud. The credits are already spent and the image already delivered; a history row
      // that silently fails to write is how this went unnoticed in the first place.
      console.error('[generate-interior-gemini] generation_3d insert failed:', genErr.message, 'mode:', mode);
    }

    return jsonResponse({
      success: true,
      job_id: jobId,
      mode,
      board_mode: body.board_mode,
      model: modelLabel,
      image_url: imageUrl,
      credits_used: credits,
      // What ran, so the caller can SAY what ran instead of guessing at it. Null on the modes
      // that invent an image from words — there is no source, which is itself the fact.
      source_image_url: body.reference_image_url ?? null,
      material_reference_url: body.style_reference_url ?? null,
      source_size: sourceSize,
      output_size: outputSize,
    });

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[generate-interior-gemini] Error (mode=${mode}):`, message);
    // Generation failed after we debited → refund so the user isn't charged for nothing.
    if (debited) {
      await refundCredits(supabase, resolvedUserId, credits, `Interior generation failed (${mode})`, body.workspace_id);
    }
    // Insufficient credits is a client-state condition → 402, not a server error.
    const status = message.startsWith('Insufficient credits') ? 402 : 500;
    return jsonResponse({ success: false, error: message }, status);
  }
}));

function detectMode(body: GenerateInteriorRequest): GenerationMode {
  // With a reference image, default to image-edit regardless of edit_instruction presence.
  // Callers that want floor-plan-render or copy-style MUST pass mode explicitly.
  if (body.reference_image_url) return 'image-edit';
  if (!body.reference_image_url && (body.prompt?.toLowerCase().includes('floor plan') || body.sqm)) {
    return 'floor-plan-text';
  }
  return 'text-to-image';
}
