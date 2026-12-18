// deno-lint-ignore-file no-explicit-any
/** Public product + 3D model read API for the embed SDK (#321 M1, #258). */
import { serviceClient } from '../_shared/supabase-client.ts';
import { captureException } from '../_shared/sentry.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import {
  authenticateEmbedKey, embedJson, intersectIdFilters, type EmbedKeyContext,
} from '../_shared/embed-key.ts';
import { embedCorsHeaders } from '../_shared/cors.ts';
import { associatedImagesByProduct, productImages } from '../_shared/product-media.ts';
import {
  PUBLIC_PRODUCT_STATUS, loadDefaultVatRate, normaliseVariantKey, productVatPct,
} from '../_shared/commerce/public-catalogue.ts';
// #447 — the embed runs the app's own format/pack parsers, so a product is PROJECTED to the keys
// they read rather than answered with a second derivation of the format.
import { pickProductSpec } from '../_shared/productSpecKeys.generated.ts';
import { verifyTurnstile, clientIp } from '../_shared/turnstile.ts';
import { grossFromNet } from '../_shared/money.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { findOrCreateParty, normalizeEmail } from '../_shared/crm-party.ts';
// Shared with public-project-plan so both anonymous surfaces answer identically (#382 Phase 1).
import { ANON_BLUEPRINT_ITEM_COLUMNS, foldCompositionForAnon, foldItemPricingForAnon, foldOverheadsForAnon } from '../_shared/blueprint/anon-pricing.ts';
import type { RateItemLike } from '../_shared/blueprint/composition.ts';
// ONE answer to "whose workspace is this", for the two paths a stranger can trigger: the AI
// impression that spends credits, and the plan a configurator lead becomes (#382 Phase 4).
import { resolveWorkspacePrincipal } from '../_shared/workspace-principal.ts';
import { callClaudeMessages } from '../_shared/ai-client.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { resolveTokenPrice, usageCostUsd } from '../_shared/ai-logger.ts';
import { PLACE_SPACE_SCHEMA, validatePlaceSpace } from '../_shared/place-space.ts';
import { normalizeShopOrigin, storeExternalIds } from '../_shared/shop-origin.ts';

/** Page size ceiling — an embed grid is a shelf, not a catalog dump. */
const MAX_LIMIT = 60;

const PLACE_SPACE_MODEL = 'claude-opus-5-5';
const PLACE_SPACE_MAX_TOKENS = 6000;
const PLACE_SPACE_INPUT_CEILING = 8000;
const PLACE_IMAGE_MAX_B64 = 2_000_000;

/** Ceiling on the id list used to pre-filter `only_3d` requests. See the comment at its use. */
const MAX_MODEL_ID_FILTER = 2000;

/** Ceiling on the id list resolved from a category scope. Same reasoning as above. */
const MAX_SCOPE_ID_FILTER = 5000;

/**
 * Embed events the ingest accepts. An allowlist, not free text: `event_type` is written by an
 * anonymous caller, and an open column becomes a place to store whatever anyone likes.
 */
// The allowlist IS the contract: an event the widget emits and this list omits is refused with a
// 400 the beacon swallows, so it reads as zero forever. `embed_configure` was on #258's list and in
// neither place until #341.
const EMBED_EVENT_TYPES = [
  'embed_view', 'embed_model_load', 'embed_ar_launch', 'embed_add_to_cart', 'embed_configure', 'embed_plan_room',
  // #447. These three are ALSO in manufacturer_analytics_events_event_type_check; adding one here
  // alone passes this gate and dies on a 23514 the beacon never reports.
  'embed_visualize_surface', 'embed_visualizer_share', 'embed_visualizer_quote',
  'embed_place_product', 'embed_place_quote', 'embed_place_ai',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ceiling on how many option ids one anonymous request may send. */
const MAX_OPTION_IDS = 40;

/** Ceiling on facets in a submitted spec — anonymous input that becomes a jsonb predicate. */
const MAX_SPEC_FACETS = 25;

/**
 * Ceiling on values offered per facet by `spec_options`.
 *
 * This renders as buttons inside someone else's page. A workspace whose colour taxonomy has grown
 * to 300 entries would otherwise push 300 chips into a partner's layout.
 */
const MAX_SPEC_VALUES = 30;

/**
 * Configurator options for one product, shaped for the embed (#258 Phase 2).
 *
 * `price_delta` is returned GROSS, like every other price on this surface. Returning the stored net
 * delta next to a VAT-inclusive price would make "+€40" and the total disagree, and the visitor
 * would be right.
 */
async function loadOptions(
  supabase: ReturnType<typeof serviceClient>,
  workspaceId: string,
  productId: string,
  vatPct: number,
) {
  const { data: groups } = await supabase
    .from('product_option_groups')
    .select('id, key, label, target_material_name, sort_order, is_required')
    .eq('workspace_id', workspaceId)
    .eq('product_id', productId)
    .order('sort_order', { ascending: true });
  if (!groups || groups.length === 0) return [];

  const { data: values } = await supabase
    .from('product_option_values')
    .select('id, group_id, label, price_delta, base_color_hex, roughness, metalness, sort_order, is_default')
    .in('group_id', groups.map((g: any) => g.id))
    .order('sort_order', { ascending: true });

  return groups.map((g: any) => ({
    id: g.id,
    key: g.key,
    label: g.label,
    target_material_name: g.target_material_name,
    is_required: g.is_required,
    values: (values ?? [])
      .filter((v: any) => v.group_id === g.id)
      .map((v: any) => ({
        id: v.id,
        label: v.label,
        price_delta: grossFromNet(v.price_delta, vatPct),
        base_color_hex: v.base_color_hex,
        roughness: v.roughness,
        metalness: v.metalness,
        is_default: v.is_default,
      })),
  }));
}

/** The product ids this KEY may read, or null when the key is unrestricted. */
async function scopeRestriction(
  supabase: ReturnType<typeof serviceClient>,
  ctx: EmbedKeyContext,
): Promise<string[] | null> {
  if (ctx.scopeType === 'all') return null;
  if (ctx.scopeValues.length === 0) return [];       // scoped to nothing — serve nothing
  if (ctx.scopeType === 'products') return ctx.scopeValues;
  // A BLUEPRINT-scoped key serves no products at all (#382). Spelled out rather than left to the
  // category branch below, which would happen to return nothing by querying `products.category_id`
  // against a list of blueprint ids — the right answer for the wrong reason, and one index change
  // away from becoming the wrong answer silently.
  if (ctx.scopeType === 'blueprints') return [];

  // categories → resolve to product ids. The workspace filter is applied here as well as on the
  // main query: `material_categories` is a GLOBAL taxonomy, so a category id alone says nothing
  // about tenancy and must never be the only thing narrowing the rows.
  const { data } = await supabase
    .from('products')
    .select('id')
    .eq('workspace_id', ctx.workspaceId)
    .in('category_id', ctx.scopeValues)
    .limit(MAX_SCOPE_ID_FILTER);
  return (data ?? []).map((p: any) => p.id as string);
}

/**
 * Is ONE product inside the key's scope? Asked exactly, not against the capped list above.
 *
 * The list path can tolerate `MAX_SCOPE_ID_FILTER` truncating a very large category scope — it
 * costs a few rows off the end of a shelf. The single-product path cannot: a truncated list would
 * 404 a product the key is genuinely entitled to, and that is what a deep link from the partner's
 * site hits. So the category case re-asks the question about this one id, which is an indexed
 * lookup with no ceiling.
 */
async function isProductInScope(
  supabase: ReturnType<typeof serviceClient>,
  ctx: EmbedKeyContext,
  productId: string,
): Promise<boolean> {
  // THE RULE LIVES IN SQL, and this is now a pass-through (#341 join 5).
  const { data, error } = await supabase.rpc('embed_scope_covers_product', {
    p_workspace_id: ctx.workspaceId,
    p_scope_type: ctx.scopeType,
    p_scope_values: ctx.scopeValues,
    p_product_id: productId,
  });
  if (error) {
    console.error('embed_scope_covers_product failed:', error.message);
    return false;
  }
  return data === true;
}

/**
 * Is ONE blueprint inside the key's scope AND published? (#382 Phase 1)
 *
 * The twin of `isProductInScope`, and deliberately the same shape: the rule is one SQL function,
 * the caller passes the scope it already holds, and an RPC error answers "no". Publication is
 * folded INTO the SQL rather than checked separately here, so there is no ordering in which a
 * caller can ask about scope and forget to ask about publication — the two are one question.
 */
async function isBlueprintInScope(
  supabase: ReturnType<typeof serviceClient>,
  ctx: EmbedKeyContext,
  blueprintId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('embed_scope_covers_blueprint', {
    p_workspace_id: ctx.workspaceId,
    p_scope_type: ctx.scopeType,
    p_scope_values: ctx.scopeValues,
    p_blueprint_id: blueprintId,
  });
  if (error) {
    console.error('embed_scope_covers_blueprint failed:', error.message);
    return false;
  }
  return data === true;
}

interface ModelRow {
  format: string;
  storage_bucket: string;
  storage_path: string;
  file_size_bytes: number | null;
  width_m: number | null;
  height_m: number | null;
  depth_m: number | null;
}

/**
 * Public URL for a model file.
 *
 * `generation-images` is a public-read bucket, so this is a durable URL rather than a signed one —
 * and that is the reason models live there. A signed URL would expire inside the customer's cached
 * page and the widget would break days after it rendered fine (CLAUDE.md pipeline convention 7 is
 * the same rule read from the other side: never PERSIST a signed URL; minting one per read is fine,
 * but a public bucket needs neither).
 */
function modelUrl(supabaseUrl: string, row: ModelRow): string {
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${row.storage_bucket}/${row.storage_path}`;
}

function serializeModels(supabaseUrl: string, rows: ModelRow[]) {
  return rows.map((m) => ({
    format: m.format,
    url: modelUrl(supabaseUrl, m),
    file_size_bytes: m.file_size_bytes ?? null,
    // Real-world dimensions drive true-to-scale AR and the room planner. Null means "unknown" —
    // the viewer then frames the model to a nominal size rather than pretending to a scale.
    width_m: m.width_m ?? null,
    height_m: m.height_m ?? null,
    depth_m: m.depth_m ?? null,
  }));
}

/**
 * Logged per ACTION, not as one flat name.
 *
 * This endpoint is a dispatcher, and `ops.silent_zero` flags an endpoint whose success rate is
 * under 5%. Logged flat, an action failing on 100% of its calls hides behind the two that work:
 * the `event` ingest 400'd on every request and the function's overall rate stayed healthy. That
 * is the dilution `monitoring-cron` demonstrated — 261 real 5xx sitting at ~74% of calls while a
 * feature was dead for three months.
 */
Deno.serve(withApiLogging((req) => {
  try {
    return `products-3d-api?action=${new URL(req.url).searchParams.get('action') ?? 'list'}`;
  } catch {
    return 'products-3d-api';
  }
}, async (req) => {
  // Both read the environment INSIDE the handler — the secrets bootstrap populates Deno.env at
  // handler entry, so a module-load capture would read undefined (CLAUDE.md secrets rule).
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const supabase = serviceClient();

  // ── Preflight ────────────────────────────────────────────────────────────────────────────────
  // A browser sends OPTIONS with NO custom headers, so `x-embed-key` is not readable here — the
  // preflight cannot know which key is coming. It is answered from `?key=` when the caller put it
  // there, and otherwise permissively.
  if (req.method === 'OPTIONS') {
    const key = new URL(req.url).searchParams.get('key');
    if (!key) {
      const origin = req.headers.get('Origin');
      return new Response(null, {
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': origin ?? '*',
          'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-embed-key',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Max-Age': '86400',
          'Vary': 'Origin',
        },
      });
    }
    // Key named in the query string — we can resolve the real allowlist, so refuse a disallowed
    // origin now instead of letting it discover the same answer on the next request.
    // Resolved against the stored key — correct here; see the note in
    // `_shared/embed-key.ts` on why embed keys are not hashed (#390, reverted).
    const { data } = await supabase
      .from('material_kai_keys')
      .select('allowed_origins')
      .eq('api_key', key)
      .eq('is_active', true)
      .maybeSingle();
    const cors = embedCorsHeaders(req, (data?.allowed_origins as string[] | null) ?? null);
    return new Response(null, { status: cors ? 200 : 403, headers: cors ?? { 'Vary': 'Origin' } });
  }

  const auth = await authenticateEmbedKey(supabase, req);
  if (!auth.ok) return auth.response;
  const { workspaceId, cors } = auth.ctx;

  // Params from the query string (GET) or the JSON body (POST) — the web component uses GET so
  // responses stay cacheable; POST is there for callers that prefer it.
  const url = new URL(req.url);
  let params: Record<string, any> = Object.fromEntries(url.searchParams.entries());
  if (req.method === 'POST') {
    // A BODYLESS POST is legitimate (the analytics beacon sends one); only a present, unparseable
    // body is a client error — 400ing it silently zeroed every embed metric.
    const raw = await req.text();
    if (raw.trim()) {
      try {
        const body = JSON.parse(raw);
        if (body && typeof body === 'object') params = { ...params, ...body };
      } catch {
        return embedJson({ error: 'Invalid JSON body' }, 400, cors);
      }
    }
  }

  const action = String(params.action ?? 'list');

  // The published set, always scoped to the key's workspace. `storefront_published` lives on
  // product_prices, so this join IS the publication gate — a product with no published price row
  // is not reachable through this endpoint at all. Only an `active` product is public.
  const anyPublished = () => supabase
    .from('product_prices')
    .select('product_id, variant_key, list_price, currency, unit, '
      + 'product:products!inner(id, name, description, metadata, item_type, status, mydata_vat_category)')
    .eq('workspace_id', workspaceId)
    .eq('storefront_published', true)
    .not('list_price', 'is', null)
    .eq('product.status', PUBLIC_PRODUCT_STATUS);
  // One price row per product: the base row unless a variant is named. Unique per
  // (workspace, product, variant_key), so `.maybeSingle()` over this cannot see two rows.
  const publishedQuery = (variantKey: string | null = null) =>
    variantKey ? anyPublished().eq('variant_key', variantKey) : anyPublished().is('variant_key', null);
  const isPublished = async (productId: string) => {
    const { data } = await anyPublished().eq('product_id', productId).limit(1);
    return (data ?? []).length > 0;
  };

  const vatRate = await loadDefaultVatRate(supabase, workspaceId);

  if (action === 'list') {
    const limit = Math.min(Math.max(Number(params.limit) || 24, 1), MAX_LIMIT);
    const offset = Math.max(Number(params.offset) || 0, 0);
    // `only_3d=true` powers a shelf of just the models — the common embed case.
    const only3d = String(params.only_3d ?? '') === 'true';
    const q = String(params.q ?? '').trim();

    let matchedIds: string[] | null = null;
    if (q) {
      // PostgREST parses `or` as an EXPRESSION: these characters change which rows come back
      // rather than being matched. Not an HTML escape — a different contract.
      const safe = q.replace(/[,.()\\:"*%]/g, ' ').trim();
      if (!safe) return embedJson({ ok: true, products: [] }, 200, cors);
      const { data: hits } = await supabase
        .from('products')
        .select('id')
        .eq('workspace_id', workspaceId)
        .or(`name.ilike.%${safe}%,description.ilike.%${safe}%,sku.ilike.%${safe}%`)
        .limit(MAX_MODEL_ID_FILTER);
      matchedIds = [...new Set((hits ?? []).map((h: any) => h.id as string))];
    }

    // Filter IN the query: a post-filtered page comes back short and reads as the end of the catalogue.
    let modelledIds: string[] | null = null;
    if (only3d) {
      const { data: modelled } = await supabase
        .from('product_3d_models')
        .select('product_id')
        .eq('workspace_id', workspaceId)
        .eq('status', 'ready')
        .limit(MAX_MODEL_ID_FILTER);
      modelledIds = [...new Set((modelled ?? []).map((m: any) => m.product_id as string))];
    }

    // The key's scope and the caller's only_3d are both id restrictions; `null` from either means
    // "did not restrict". Intersecting them keeps the scope authoritative — a caller cannot widen
    // past it, only narrow further.
    // A widget pre-picked by the merchant names its products; the key's scope still caps them.
    const pickedRaw = String(params.product_ids ?? '').trim();
    const pickedIds = pickedRaw
      ? pickedRaw.split(',').map((v) => v.trim()).filter((v) => UUID_RE.test(v)).slice(0, MAX_LIMIT)
      : null;

    const restrictIds = intersectIdFilters(
      await scopeRestriction(supabase, auth.ctx), modelledIds, matchedIds, pickedIds,
    );
    if (restrictIds !== null && restrictIds.length === 0) {
      return embedJson({ ok: true, products: [] }, 200, cors);
    }

    let query = publishedQuery();
    if (restrictIds) query = query.in('product_id', restrictIds);
    // Stable order, or `range()` paginates over an undefined sequence and pages can repeat or drop
    // rows between calls.
    const { data: rows, error } = await query
      .order('product_id', { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) return embedJson({ error: 'Could not load products' }, 500, cors);

    const priced = (rows ?? []).filter((r: any) => r.product);
    const ids = priced.map((r: any) => r.product_id);
    let images: Awaited<ReturnType<typeof associatedImagesByProduct>>;
    try {
      images = await associatedImagesByProduct(supabase, ids);
    } catch (e) {
      captureException(e as Error);
      return embedJson({ error: 'Could not load products' }, 500, cors);
    }

    // Which of these have a ready model, in one query rather than N — AND how big it is.
    const formatsByProduct = new Map<string, string[]>();
    const glbByProduct = new Map<string, string>();
    const sizeByProduct = new Map<string, { width_m: number | null; height_m: number | null; depth_m: number | null }>();
    if (ids.length) {
      const { data: models } = await supabase
        .from('product_3d_models')
        .select('product_id, format, width_m, height_m, depth_m, storage_bucket, storage_path')
        .eq('workspace_id', workspaceId)
        .eq('status', 'ready')
        .in('product_id', ids);
      for (const m of models ?? []) {
        const row = m as any;
        const list = formatsByProduct.get(row.product_id) ?? [];
        list.push(row.format);
        formatsByProduct.set(row.product_id, list);
        if (row.format === 'glb' && row.storage_path) glbByProduct.set(row.product_id, `${supabaseUrl}/storage/v1/object/public/${row.storage_bucket}/${row.storage_path}`);
        // usdz is a zip container measured from its glb sibling, so a format may carry nulls. Keep
        // the first row that actually has a measurement rather than whichever arrived last.
        const known = sizeByProduct.get(row.product_id);
        if (!known?.width_m && (row.width_m != null || row.depth_m != null || row.height_m != null)) {
          sizeByProduct.set(row.product_id, {
            width_m: row.width_m ?? null, height_m: row.height_m ?? null, depth_m: row.depth_m ?? null,
          });
        }
      }
      const unsized = ids.filter((id) => !sizeByProduct.get(id)?.width_m);
      if (unsized.length) {
        const { data: stated } = await supabase.rpc('product_stated_sizes', { p_ids: unsized });
        for (const r of (stated ?? []) as Array<{ product_id: string; width_mm: number; depth_mm: number; height_mm: number }>) {
          sizeByProduct.set(r.product_id, { width_m: Number(r.width_mm) / 1000, height_m: Number(r.height_mm) / 1000, depth_m: Number(r.depth_mm) / 1000 });
        }
      }
    }

    const cutoutByProduct = new Map<string, string>();
    if (ids.length) {
      const { data: cutouts } = await supabase.from('product_cutouts')
        .select('product_id, storage_bucket, storage_object_path')
        .eq('workspace_id', workspaceId).eq('cache_status', 'ready').in('product_id', ids);
      for (const c of (cutouts ?? []) as any[]) {
        if (c.storage_object_path) {
          cutoutByProduct.set(c.product_id, `${supabaseUrl}/storage/v1/object/public/${c.storage_bucket}/${c.storage_object_path}`);
        }
      }
    }

    const buyByProduct = new Map<string, Record<string, string>>();
    if (ids.length) {
      const [{ data: storefront }, { data: ws }] = await Promise.all([
        supabase.from('workspace_storefront').select('enabled').eq('workspace_id', workspaceId).maybeSingle(),
        supabase.from('workspaces').select('slug').eq('id', workspaceId).maybeSingle(),
      ]);
      if (storefront?.enabled && ws?.slug) {
        const app = new URL(Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').origin;
        for (const id of ids) {
          const buy = buyByProduct.get(id) ?? {};
          buy.storefront_url = `${app}/store/${encodeURIComponent(ws.slug)}?product=${id}&add=1`;
          buyByProduct.set(id, buy);
        }
      }
    }

    // No post-filter on only_3d: the query already restricted the rows, so a page is a full page.
    const products = priced.map((r: any) => ({
      product_id: r.product_id,
      name: r.product.name,
      description: r.product.description ?? null,
      unit: r.unit ?? null,
      item_type: r.product.item_type ?? 'good',
      price: grossFromNet(r.list_price, productVatPct(r.product.mydata_vat_category, vatRate)),
      currency: r.currency ?? 'EUR',
      images: productImages(images.get(r.product_id), r.product.metadata),
      cutout_url: cutoutByProduct.get(r.product_id) ?? null,
      buy: buyByProduct.get(r.product_id) ?? {},
      model_formats: formatsByProduct.get(r.product_id) ?? [],
      model_url: glbByProduct.get(r.product_id) ?? null,
      // Null means UNKNOWN, never a guessed size — a consumer that wants to place this at real
      // scale has to say out loud that it is assuming.
      width_m: sizeByProduct.get(r.product_id)?.width_m ?? null,
      height_m: sizeByProduct.get(r.product_id)?.height_m ?? null,
      depth_m: sizeByProduct.get(r.product_id)?.depth_m ?? null,
    }));

    return embedJson({ ok: true, products }, 200, cors);
  }

  if (action === 'product') {
    const productId = String(params.product_id ?? '').trim();
    if (!productId) return embedJson({ error: 'product_id is required' }, 400, cors);

    // Scope is enforced HERE too, not only on `list`. Checking it only on the listing would make
    // it decorative: a scoped key could still read any published product by naming its id, which
    // is the whole thing the scope exists to prevent. Same 404 as another tenant's product, so an
    // out-of-scope id and a non-existent one stay indistinguishable.
    if (!(await isProductInScope(supabase, auth.ctx, productId))) {
      return embedJson({ error: 'Product not found' }, 404, cors);
    }

    const variantKey = normaliseVariantKey(params.variant_key);
    const { data: row, error: rowErr } = await publishedQuery(variantKey).eq('product_id', productId).maybeSingle();
    if (rowErr) return embedJson({ error: 'Could not load the product' }, 500, cors);
    // 404 rather than 403 when the product belongs to another tenant or is unpublished — the two
    // must be indistinguishable, or the endpoint becomes a product-id oracle (invariant 1).
    if (!row || !(row as any).product) return embedJson({ error: 'Product not found' }, 404, cors);

    const { data: models } = await supabase
      .from('product_3d_models')
      .select('format, storage_bucket, storage_path, file_size_bytes, width_m, height_m, depth_m')
      .eq('workspace_id', workspaceId)
      .eq('product_id', productId)
      .eq('status', 'ready');

    // Configurator options (#258 Phase 2). Sent with the product so the widget can render the
    // picker on first paint rather than after a second round trip — the swatches ARE the product
    // on a configurable item, and revealing them late reads as a broken page.
    const product = (row as any).product;
    const vatPct = productVatPct(product.mydata_vat_category, vatRate);
    const options = await loadOptions(supabase, workspaceId, productId, vatPct);
    const [{ data: variantRows, error: variantErr }, images] = await Promise.all([
      anyPublished().eq('product_id', productId).not('variant_key', 'is', null),
      associatedImagesByProduct(supabase, [productId]).catch(() => null),
    ]);
    if (variantErr || !images) return embedJson({ error: 'Could not load the product' }, 500, cors);

    // HOW THIS TENANT WANTS THEIR PRODUCTS LIT (#335, wired to the embed in #382).
    const { data: scene } = await supabase.rpc('resolve_scene_settings', {
      p_workspace_id: workspaceId,
      p_product_id: productId,
      p_embed_key_id: auth.ctx.keyId,
    });

    return embedJson({
      ok: true,
      product: {
        product_id: (row as any).product_id,
        variant_key: (row as any).variant_key ?? null,
        name: product.name,
        description: product.description ?? null,
        unit: (row as any).unit ?? null,
        item_type: product.item_type ?? 'good',
        price: grossFromNet((row as any).list_price, vatPct),
        currency: (row as any).currency ?? 'EUR',
        images: productImages(images.get(productId), product.metadata, variantKey),
        variants: ((variantRows ?? []) as any[]).map((v) => ({
          variant_key: v.variant_key,
          unit: v.unit ?? null,
          price: grossFromNet(v.list_price, vatPct),
          currency: v.currency ?? 'EUR',
        })),
        models: serializeModels(supabaseUrl, (models ?? []) as ModelRow[]),
        options,
        scene: scene ?? null,
      },
    }, 200, cors);
  }

  if (action === 'configure') {
    // Price a set of choices for an anonymous visitor.
    //
    // The derivation is SECURITY DEFINER and NOT granted to `anon` — the embed reaches it through
    // this function's service-role client, after the key has been checked. That is the whole shape
    // of the embed surface: anonymous callers never touch a privileged routine directly.
    const productId = String(params.product_id ?? '').trim();
    if (!productId) return embedJson({ error: 'product_id is required' }, 400, cors);
    if (!(await isProductInScope(supabase, auth.ctx, productId))) {
      return embedJson({ error: 'Product not found' }, 404, cors);
    }
    const { data: published } = await anyPublished().eq('product_id', productId).limit(1);
    if (!published?.length) return embedJson({ error: 'Product not found' }, 404, cors);
    const vatPct = productVatPct((published[0] as any).product?.mydata_vat_category, vatRate);

    const raw = params.option_value_ids;
    const optionIds = (Array.isArray(raw) ? raw : String(raw ?? '').split(','))
      .map((v: unknown) => String(v).trim())
      .filter((v: string) => UUID_RE.test(v))
      .slice(0, MAX_OPTION_IDS);

    const { data: priced, error: priceErr } = await supabase.rpc('get_configured_product_price', {
      p_workspace_id: workspaceId,
      p_product_id: productId,
      p_option_value_ids: optionIds,
      // No company/contact and the BUYER audience: an anonymous visitor gets the public price, never
      // a negotiated one. Passing the seller audience here would leak cost and margin.
      p_audience: 'buyer',
    });
    if (priceErr) return embedJson({ error: 'Could not price this configuration' }, 500, cors);

    const p = priced as Record<string, unknown>;
    const net = p?.configured_price as number | null;
    return embedJson({
      ok: true,
      // Gross, matching the `price` every other action returns — a configurator that quotes ex-VAT
      // next to a VAT-inclusive list price is a support ticket.
      configured_price: net == null ? null : grossFromNet(net, vatPct),
      currency: (p?.currency as string) ?? 'EUR',
      options_applied: p?.options_applied ?? 0,
      options_requested: p?.options_requested ?? 0,
      // Rule violations (#260 Phase 2), evaluated by the same call that priced it. The widget has
      // no rules engine of its own — a second implementation would eventually disagree with the
      // quote the merchant's customer ends up signing.
      violations: p?.violations ?? [],
      is_valid: p?.is_valid ?? true,
    }, 200, cors);
  }

  // ── #382 Phase 1: the tenant's own configurator ──────────────────────────────────────────────
  if (action === 'blueprints') {
    // The shelf. Metadata only: enough to choose one, not enough to price anything — a listing
    // that shipped every item of every blueprint would hand the whole rate card to a page load.
    let query = supabase
      .from('blueprints')
      .select('id, title, description, project_type, source_currency')
      .eq('workspace_id', workspaceId)
      .eq('is_embed_published', true)
      .eq('status', 'active')
      .order('title', { ascending: true });
    // Scope narrows the shelf. `all` does not restrict; a blueprint-scoped key sees only its own
    // list; a product/category-scoped key sees NONE, because it is a key about products.
    if (auth.ctx.scopeType === 'blueprints') {
      if (auth.ctx.scopeValues.length === 0) return embedJson({ ok: true, blueprints: [] }, 200, cors);
      query = query.in('id', auth.ctx.scopeValues);
    } else if (auth.ctx.scopeType !== 'all') {
      return embedJson({ ok: true, blueprints: [] }, 200, cors);
    }
    const { data, error } = await query.limit(MAX_LIMIT);
    if (error) return embedJson({ error: 'Could not load configurators' }, 500, cors);
    return embedJson({ ok: true, blueprints: data ?? [] }, 200, cors);
  }

  if (action === 'blueprint') {
    const blueprintId = String(params.blueprint_id ?? '').trim();
    if (!blueprintId) return embedJson({ error: 'blueprint_id is required' }, 400, cors);

    // Scope AND publication in one question, before anything is read. Same 404 as a blueprint that
    // does not exist — an unpublished id and another tenant's id must stay indistinguishable, or
    // the endpoint becomes an id oracle (invariant 1).
    if (!(await isBlueprintInScope(supabase, auth.ctx, blueprintId))) {
      return embedJson({ error: 'Configurator not found' }, 404, cors);
    }

    const { data: bp } = await supabase
      .from('blueprints')
      .select('id, title, description, project_type, source_currency, dimensions_schema, composition_schema')
      .eq('id', blueprintId)
      .eq('workspace_id', workspaceId)
      .eq('is_embed_published', true)
      .eq('status', 'active')
      .maybeSingle();
    if (!bp) return embedJson({ error: 'Configurator not found' }, 404, cors);

    const { data: items, error: itemsErr } = await supabase
      .from('blueprint_items')
      .select(ANON_BLUEPRINT_ITEM_COLUMNS)
      .eq('blueprint_id', blueprintId)
      .order('sort_order', { ascending: true });
    if (itemsErr) return embedJson({ error: 'Could not load this configurator' }, 500, cors);

    return embedJson({
      ok: true,
      // The site key ships WITH the configurator, for the same reason `spec_options` ships it: the
      // widget must know whether to render a challenge BEFORE the visitor reaches the only action
      // that writes. `verifyTurnstile` fails closed when a secret is configured — and it is — so a
      // form that rendered no challenge would have every submission refused: the priced half
      // looking perfect while lead capture returns "Bot check failed" forever.
      turnstile_site_key: (await resolveSecret(supabase, 'TURNSTILE_SITE_KEY')
        .catch(() => ({ value: null })))?.value ?? null,
      blueprint: {
        ...bp,
        composition_schema: foldCompositionForAnon(bp.composition_schema, (items ?? []) as unknown as RateItemLike[]),
        // Through `unknown`: PostgREST types a select() row as a union that includes
        // GenericStringError, which does not overlap Record<string, unknown>. The itemsErr
        // guard above has already ruled that arm out.
        items: foldOverheadsForAnon((items ?? []) as unknown as Record<string, unknown>[]).map(foldItemPricingForAnon),
      },
    }, 200, cors);
  }

  // ── #337 the wizard's vocabulary ─────────────────────────────────────────────────────────────
  //
  // What the builder can OFFER, which is deliberately wider than what the catalog HOLDS. Values a
  // published product carries come back flagged `in_catalog`; the rest is the golden canonical
  // taxonomy. Offering only stocked values would make the builder a product picker with extra
  // steps, and the specs nobody stocks yet are exactly the leads this feature exists to capture.
  if (action === 'spec_options') {
    const scoped = await scopeRestriction(supabase, auth.ctx);
    // Told UP FRONT whether this key may generate, so the widget can decide whether to OFFER the
    // "see it" step at all. Discovering it only by pressing the button and getting nothing back is
    // how the stage ended up invisible in the first place.
    const { data: genKey } = await supabase
      .from('material_kai_keys')
      .select('allow_generation')
      .eq('id', auth.ctx.keyId)
      .maybeSingle();
    const { data, error } = await supabase.rpc('get_embed_spec_options', {
      p_workspace_id: workspaceId,
      // The key's scope, not a request parameter. A scoped key must not learn the attribute values
      // of products it cannot serve.
      p_product_ids: scoped,
      p_max_facets: MAX_SPEC_FACETS,
      p_max_values: MAX_SPEC_VALUES,
    });
    if (error) return embedJson({ error: 'Could not load specification options' }, 500, cors);

    // The SITE key is public by design — it is rendered into the widget in the page source. It ships
    // with the vocabulary because the builder needs to know whether to render a challenge BEFORE the
    // visitor reaches the quote form, and `request_quote` is the only write here.
    const siteKey = (await resolveSecret(supabase, 'TURNSTILE_SITE_KEY')
      .catch(() => ({ value: null })))?.value ?? null;

    return embedJson({
      ok: true,
      facets: data ?? [],
      turnstile_site_key: siteKey,
      generation_enabled: !!genKey?.allow_generation,
    }, 200, cors);
  }

  // ── #337 stage 3: "see it" when there is nothing to see ──────────────────────────────────────
  if (action === 'visualize') {
    const { data: keyRow } = await supabase
      .from('material_kai_keys')
      .select('allow_generation, generation_daily_cap')
      .eq('id', auth.ctx.keyId)
      .maybeSingle();

    if (!keyRow?.allow_generation) {
      return embedJson({ ok: true, available: false, reason: 'not_enabled' }, 200, cors);
    }

    const { data: slot, error: slotErr } = await supabase.rpc('consume_embed_generation_quota', {
      p_key_id: auth.ctx.keyId,
      p_cap: (keyRow.generation_daily_cap as number | null) ?? 20,
    });
    // Fail CLOSED, same reasoning as the read quota: an errored check is not evidence of headroom,
    // and here the thing on the other side of it costs money.
    if (slotErr || slot === false) {
      return embedJson({ ok: true, available: false, reason: 'daily_cap' }, 200, cors);
    }

    let spec: Record<string, unknown> = {};
    try {
      spec = typeof params.spec === 'string' ? JSON.parse(params.spec) : (params.spec ?? {});
    } catch { /* an unusable spec still gets a generic product shot */ }
    const safeSpec = Object.fromEntries(
      Object.entries(spec).slice(0, MAX_SPEC_FACETS).map(([k, v]) => [String(k).slice(0, 80), v]),
    );

    // Credits belong to the WORKSPACE that owns the key, attributed to its owner — the merchant is
    // the one whose website this is and whose pool pays. Never the visitor: there isn't one.
    // Owner → earliest active admin → workspaces.created_by. A bare `role = 'owner'` lookup was
    // returning nothing on a workspace whose only member is an admin, so this action had been
    // answering `no_billable_owner` there since it shipped — a 200 with `available:false`, which
    // reads to the merchant as "the feature does not work" and to us as nothing at all.
    const principal = await resolveWorkspacePrincipal(supabase, workspaceId);
    if (!principal) {
      return embedJson({ ok: true, available: false, reason: 'no_billable_owner' }, 200, cors);
    }

    // Server-to-server into the existing generator: it owns the credit preflight, the debit, the
    // routing and the logging. `mode: 'product-shot'` builds the prompt from the SPEC itself —
    // building it here would be a second copy of that derivation, free to drift.
    let imageUrl: string | null = null;
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-gemini`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
        },
        body: JSON.stringify({
          mode: 'product-shot',
          item_type: 'product',
          item_name: typeof params.item_name === 'string' ? params.item_name.slice(0, 120) : 'product',
          spec: safeSpec,
          user_id: principal,
          workspace_id: workspaceId,
          aspect_ratio: '1:1',
          // Attribution, not identity — the generator has already decided whose pool pays from
          // `user_id`/`workspace_id`. This says the spend came from the WIDGET, and from which key,
          // so "what did my website cost me this month" and "which key is burning credits" are
          // answerable. Both arrive as `mode: 'product-shot'` otherwise, exactly like an operator
          // generating a product shot in-app. Honoured only because this is a service-role call.
          source: 'embed',
          embed_key_id: auth.ctx.keyId,
        }),
      });
      const body = await res.json().catch(() => ({}));
      // The generator answers 200 with `success:false` for some failures, so status alone is not
      // the verdict — trusting it would hand the widget a null image and call it a success.
      if (!res.ok || body?.success === false) {
        // Insufficient credits is the merchant's business, not the visitor's — same shape as the
        // other refusals so the widget has one thing to handle.
        console.error('[products-3d-api] visualize failed', res.status, JSON.stringify(body).slice(0, 200));
        return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
      }
      imageUrl = body?.image_url ?? body?.images?.[0]?.url ?? body?.url ?? null;
    } catch (e) {
      console.error('[products-3d-api] visualize threw', e instanceof Error ? e.message : e);
      return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
    }

    if (!imageUrl) {
      return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
    }
    return embedJson({ ok: true, available: true, image_url: imageUrl }, 200, cors);
  }

  // ── #337 "price it" ──────────────────────────────────────────────────────────────────────────
  if (action === 'resolve') {
    let spec: Record<string, unknown>;
    try {
      spec = typeof params.spec === 'string' ? JSON.parse(params.spec) : (params.spec ?? {});
    } catch {
      return embedJson({ error: 'spec must be a JSON object' }, 400, cors);
    }
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      return embedJson({ error: 'spec must be a JSON object' }, 400, cors);
    }
    // Cap the spec: it is anonymous input that becomes a jsonb containment predicate.
    const entries = Object.entries(spec).slice(0, MAX_SPEC_FACETS);
    const safeSpec = Object.fromEntries(entries.map(([k, v]) => [String(k).slice(0, 80), v]));

    const { data: resolved, error: rErr } = await supabase.rpc('resolve_product_spec', {
      p_workspace_id: workspaceId,
      p_spec: safeSpec,
      p_limit: 5,
      // Scope goes INTO the query. The exact match is re-checked below anyway, but near matches
      // were not checked at all — a category-scoped key was being handed the names of every other
      // category's products as suggestions.
      p_product_ids: await scopeRestriction(supabase, auth.ctx),
    });
    if (rErr) return embedJson({ error: 'Could not resolve this specification' }, 500, cors);

    const res = resolved as Record<string, unknown>;
    const matches = (res?.matches ?? []) as Array<{ product_id: string; name: string }>;

    // Only an exact match gets priced, and the price comes from the same derivation the in-app
    // configurator and the quote line use — not a second one that could disagree.
    let priced: unknown = null;
    if (res?.match_kind === 'exact' && matches[0]) {
      // Scope still applies: an exact match the key may not serve is not a match for this caller.
      const { data: pub } = await anyPublished().eq('product_id', matches[0].product_id).limit(1);
      const vatPct = productVatPct((pub?.[0] as any)?.product?.mydata_vat_category, vatRate);
      if ((pub ?? []).length > 0 && await isProductInScope(supabase, auth.ctx, matches[0].product_id)) {
        const { data: p } = await supabase.rpc('get_configured_product_price', {
          p_workspace_id: workspaceId,
          p_product_id: matches[0].product_id,
          p_option_value_ids: [],
          p_audience: 'buyer',
        });
        const net = (p as Record<string, unknown>)?.configured_price as number | null;
        priced = {
          product_id: matches[0].product_id,
          name: matches[0].name,
          price: net == null ? null : grossFromNet(net, vatPct),
          currency: (p as Record<string, unknown>)?.currency ?? 'EUR',
        };
      }
    }

    return embedJson({
      ok: true,
      match_kind: priced ? 'exact' : (res?.match_kind === 'exact' ? 'none' : res?.match_kind ?? 'none'),
      spec_facets: res?.spec_facets ?? 0,
      // Present iff exact. Its absence IS the instruction to offer a quote.
      product: priced,
      near_matches: res?.near_matches ?? [],
    }, 200, cors);
  }

  // ── #337 "request a quote" ───────────────────────────────────────────────────────────────────
  //
  // The only other write on this surface, and it creates a CRM contact, so it is gated harder than
  // the analytics beacon: a bot gate BEFORE any row exists, and the workspace from the key.
  if (action === 'request_quote') {
    const name = String(params.name ?? '').trim();
    if (!name || !String(params.email ?? '').trim()) return embedJson({ error: 'name and email are required' }, 400, cors);
    const email = normalizeEmail(params.email);
    if (!email) return embedJson({ error: 'that email address does not look right' }, 400, cors);

    // Bot gate before ANY row is created — this endpoint mints a CRM contact and a request from an
    // anonymous caller, which is exactly the shape finance-storefront had to protect.
    const bot = await verifyTurnstile(supabase, params.turnstile_token, clientIp(req));
    if (!bot.ok) return embedJson({ error: 'Bot check failed. Please try again.' }, 400, cors);

    let spec: Record<string, unknown> = {};
    try {
      spec = typeof params.spec === 'string' ? JSON.parse(params.spec) : (params.spec ?? {});
    } catch { /* a malformed spec must not lose the lead — record the request without it */ }

    // Find-or-create the contact, the same way guest checkout does. The person asking is a CRM
    // contact, not a platform user.
    const party = await findOrCreateParty(
      supabase, 'crm_contacts', workspaceId, { email }, { name: name.slice(0, 200), email }, { nameFallback: 'never' },
    );
    if (party.status === 'unavailable' || party.status === 'failed') {
      return embedJson({ error: 'Could not record your request' }, 500, cors);
    }
    const contactId = party.id;

    // The AI impression the visitor was looking at when they asked (#341 join 7). Kept because the
    // operator quoting this is otherwise reading a facet list and imagining what the customer had
    // on screen — while the picture they are anchored on existed and was discarded.
    const generatedPrefix = `${supabaseUrl}/storage/v1/object/public/generation-images/`;
    const claimedImage = typeof params.generated_image_url === 'string' ? params.generated_image_url : null;
    const generatedImageUrl = claimedImage && claimedImage.startsWith(generatedPrefix) && claimedImage.length <= 2048
      ? claimedImage
      : null;

    const { data: request, error: qErr } = await supabase.from('quote_requests').insert({
      workspace_id: workspaceId,
      user_id: null,
      customer_contact_id: contactId,
      source: 'embed',
      status: 'pending',
      items_count: 1,
      // NO total_estimated. A request nobody has priced must not carry a number, or it anchors the
      // negotiation on a figure that came from nowhere.
      spec,
      embed_key_id: auth.ctx.keyId,
      generated_image_url: generatedImageUrl,
      notes: typeof params.message === 'string' ? params.message.slice(0, 1000) : null,
    }).select('id').single();
    if (qErr) return embedJson({ error: 'Could not record your request' }, 500, cors);
    const requestId = (request as { id: string }).id;

    // ── #382 Phase 4: the lead arrives as a PLAN, not a chip list ──────────────────────────────
    let planId: string | null = null;
    const blueprintId = String(params.blueprint_id ?? '').trim();
    if (blueprintId) {
      // Scope and publication, asked exactly as the `blueprint` action asks them. A composition is
      // anonymous input; the blueprint it claims to configure has to be one this key may serve.
      if (await isBlueprintInScope(supabase, auth.ctx, blueprintId)) {
        // The plan needs an owner and there is no visitor to attribute it to — the same question
        // `visualize` asks about credits, answered by the same function so the two cannot drift.
        const planOwner = await resolveWorkspacePrincipal(supabase, workspaceId);

        if (planOwner) {
          let composition: unknown = params.composition;
          if (typeof composition === 'string') {
            try { composition = JSON.parse(composition); } catch { composition = undefined; }
          }
          // Cap it: this becomes a jsonb column written by an anonymous caller. The ENGINE derives
          // every number from the blueprint's own schema and frozen rates, so an odd composition
          // can only describe an odd layout — it cannot invent a price basis.
          const safeComposition = composition && typeof composition === 'object' && !Array.isArray(composition)
            && JSON.stringify(composition).length <= 20_000
            ? composition
            : undefined;

          try {
            const res = await fetch(`${supabaseUrl}/functions/v1/project-plan-engine`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
              },
              body: JSON.stringify({
                action: 'create-from-blueprint',
                blueprint_id: blueprintId,
                composition: safeComposition,
                title: `${name.slice(0, 80)} — website enquiry`,
                user_id: planOwner,
              }),
            });
            const planBody = await res.json().catch(() => ({}));
            if (res.ok && planBody?.plan?.id) {
              planId = planBody.plan.id as string;
              await supabase.from('quote_requests').update({ plan_id: planId }).eq('id', requestId);
            } else {
              console.error('[products-3d-api] plan creation failed', res.status, JSON.stringify(planBody).slice(0, 200));
            }
          } catch (e) {
            console.error('[products-3d-api] plan creation threw', e instanceof Error ? e.message : e);
          }
        }
      }
    }

    // Without this the lead waits in Quote Requests for whoever opens that page. Role fanout:
    // the event name is the THIRD argument.
    await emitFlowEventToWorkspaceRoles(
      workspaceId,
      ['owner', 'admin', 'sales', 'sales_manager'],
      'quote_requested',
      (recipientUserId) => ({
        type: 'info',
        user_id: recipientUserId,
        workspace_id: workspaceId,
        quote_request_id: requestId,
        plan_id: planId,
        source: 'embed',
        title: 'New quote request from your website',
        body: `${name} asked for a quote through the embedded catalogue.`,
        action_url: '/quotes?tab=requests',
      }),
    );

    return embedJson({
      ok: true,
      quote_request_id: requestId,
      // Present only when the lead became a plan. Its absence is not an error — a spec-only
      // request from the facet builder has no layout to turn into one.
      plan_id: planId,
    }, 200, cors);
  }

  if (action === 'event') {
    // The ONLY write this anonymous surface has.
    const productId = String(params.product_id ?? '').trim();
    const eventType = String(params.event_type ?? '').trim();
    if (!productId || !eventType) {
      return embedJson({ error: 'product_id and event_type are required' }, 400, cors);
    }
    if (!EMBED_EVENT_TYPES.includes(eventType)) {
      return embedJson({ error: `Unsupported event_type: ${eventType}` }, 400, cors);
    }
    if (!(await isProductInScope(supabase, auth.ctx, productId))) {
      return embedJson({ error: 'Product not found' }, 404, cors);
    }
    if (!(await isPublished(productId))) return embedJson({ error: 'Product not found' }, 404, cors);

    // The merchant previewing in the app is not a visitor; counting it would report a widget live
    // on no website.
    const appOrigin = new URL(Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').origin;
    if (req.headers.get('Origin') === appOrigin) return embedJson({ ok: true, recorded: false, preview: true }, 200, cors);

    // session_id is NOT NULL and a uuid. A caller-supplied value that isn't one would fail the
    // insert, so anything unparseable is replaced rather than rejected — an analytics event is
    // never worth failing the visitor's page over.
    const sessionId = UUID_RE.test(String(params.session_id ?? ''))
      ? String(params.session_id)
      : crypto.randomUUID();

    const { error: insErr } = await supabase.from('manufacturer_analytics_events').insert({
      event_type: eventType,
      product_id: productId,
      workspace_id: workspaceId,
      session_id: sessionId,
      // Where the widget is embedded. Truncated — it is attacker-controlled free text.
      source_page: typeof params.source_page === 'string' ? params.source_page.slice(0, 500) : null,
      metadata: {
        embed_key_id: auth.ctx.keyId,
        origin: req.headers.get('Origin') ?? null,
      },
    });
    // Never 500 the widget over telemetry — a visitor's page must not break because an
    // analytics row would not write. But `console.error` + `{ ok: true }` meant an RLS or
    // schema regression left merchant analytics at exactly zero indefinitely while every
    // widget call reported success, which is the platform's dominant failure shape
    // (`ops.silent_zero`, #361 `EG-21`).
    if (insErr) {
      console.error('[products-3d-api] event insert failed', insErr.message);
      void captureException(new Error(`3D embed analytics insert failed: ${insErr.message}`), {
        tags: { function_name: 'products-3d-api', action: 'track_event' },
        extra: { event_type: eventType, product_id: productId, workspace_id: workspaceId },
        fingerprint: ['products-3d-api', 'analytics-insert-failed'],
      });
      return embedJson({ ok: true, recorded: false }, 200, cors);
    }
    return embedJson({ ok: true, recorded: true }, 200, cors);
  }

  // ── #447 surface visualizer ──────────────────────────────────────────────────────────────────
  if (action === 'form_config') {
    const siteKey = (await resolveSecret(supabase, 'TURNSTILE_SITE_KEY').catch(() => ({ value: null })))?.value ?? null;
    const { data: keyRow } = await supabase.from('material_kai_keys')
      .select('paid_tools_enabled, daily_usd_cap, allow_generation').eq('id', auth.ctx.keyId).maybeSingle();
    const placeAi = keyRow?.paid_tools_enabled === true && Number(keyRow?.daily_usd_cap ?? 0) > 0;
    return embedJson({ ok: true, turnstile_site_key: siteKey, place_ai: placeAi, realism: keyRow?.allow_generation === true }, 200, cors);
  }

  if (action === 'store_overlays') {
    const origin = normalizeShopOrigin(req.headers.get('origin'));
    const ids = storeExternalIds(params.ids);
    if (!origin || ids.length === 0) return embedJson({ ok: true, overlays: {} }, 200, cors);
    const { data: rows, error: ovErr } = await supabase.from('store_product_overlays')
      .select('external_id, width_cm, height_cm, cache_status, storage_bucket, storage_object_path')
      .eq('workspace_id', workspaceId).eq('shop_origin', origin).in('external_id', ids);
    if (ovErr) return embedJson({ error: 'Could not read product sizes' }, 500, cors);
    const base = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/`;
    const overlays: Record<string, { width_m: number | null; height_m: number | null; cutout_url: string | null }> = {};
    for (const r of rows ?? []) {
      overlays[r.external_id as string] = {
        width_m: r.width_cm == null ? null : Number(r.width_cm) / 100,
        height_m: r.height_cm == null ? null : Number(r.height_cm) / 100,
        cutout_url: r.cache_status === 'ready' && r.storage_object_path ? `${base}${r.storage_bucket}/${r.storage_object_path}` : null,
      };
    }
    return embedJson({ ok: true, overlays }, 200, cors);
  }

  if (action === 'realism') {
    if (req.method !== 'POST') return embedJson({ error: 'POST the image' }, 405, cors);
    const { data: keyRow } = await supabase.from('material_kai_keys')
      .select('allow_generation, generation_daily_cap').eq('id', auth.ctx.keyId).maybeSingle();
    if (!keyRow?.allow_generation) return embedJson({ ok: true, available: false, reason: 'not_enabled' }, 200, cors);
    const image = typeof params.image_base64 === 'string' ? params.image_base64.replace(/^data:image\/jpeg;base64,/, '') : '';
    if (!image || image.length > PLACE_IMAGE_MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200))) {
      return embedJson({ error: 'Send one JPEG under 1.5 MB' }, 400, cors);
    }
    const principal = await resolveWorkspacePrincipal(supabase, workspaceId);
    if (!principal) return embedJson({ ok: true, available: false, reason: 'no_billable_owner' }, 200, cors);
    const { data: slot, error: slotErr } = await supabase.rpc('consume_embed_generation_quota', {
      p_key_id: auth.ctx.keyId, p_cap: (keyRow.generation_daily_cap as number | null) ?? 20,
    });
    if (slotErr || slot === false) return embedJson({ ok: true, available: false, reason: 'daily_cap' }, 200, cors);

    let instruction: string;
    try {
      instruction = await loadPrompt(supabase, 'embed', 'embed_place_realism');
    } catch (e) {
      console.error('[products-3d-api] realism prompt unavailable', e instanceof Error ? e.message : e);
      return embedJson({ ok: true, available: false, reason: 'not_configured' }, 200, cors);
    }

    const inputPath = `embed/realism/${crypto.randomUUID()}.jpg`;
    const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
    const { error: upErr } = await supabase.storage.from('generation-images').upload(inputPath, bytes, { contentType: 'image/jpeg' });
    if (upErr) return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
    const publicPrefix = `${supabaseUrl}/storage/v1/object/public/generation-images/`;
    let outputPath: string | null = null;
    let jobId: string | null = null;
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-gemini`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
        body: JSON.stringify({
          mode: 'image-edit',
          reference_image_url: publicPrefix + inputPath,
          edit_instruction: instruction,
          user_id: principal,
          workspace_id: workspaceId,
          source: 'embed',
          embed_key_id: auth.ctx.keyId,
        }),
      });
      const body = await res.json().catch(() => ({}));
      jobId = typeof body?.job_id === 'string' ? body.job_id : null;
      const url: string | null = body?.image_url ?? null;
      if (!res.ok || body?.success === false || !url) {
        console.error('[products-3d-api] realism failed', res.status, JSON.stringify(body).slice(0, 200));
        return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
      }
      if (!url.startsWith(publicPrefix)) return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
      outputPath = url.slice(publicPrefix.length).split('?')[0];
      const out = await fetch(url);
      if (!out.ok) return embedJson({ ok: true, available: false, reason: 'generation_failed' }, 200, cors);
      const buf = new Uint8Array(await out.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const mime = out.headers.get('content-type') ?? 'image/png';
      return embedJson({ ok: true, available: true, image: `data:${mime};base64,${btoa(bin)}` }, 200, cors);
    } finally {
      await supabase.storage.from('generation-images').remove([inputPath, ...(outputPath ? [outputPath] : [])]).catch(() => undefined);
      if (jobId) await supabase.from('generation_3d').delete().eq('id', jobId);
    }
  }

  if (action === 'analyze_space') {
    if (req.method !== 'POST') return embedJson({ error: 'POST the photo' }, 405, cors);
    const { data: keyRow } = await supabase.from('material_kai_keys')
      .select('paid_tools_enabled, daily_usd_cap').eq('id', auth.ctx.keyId).maybeSingle();
    if (keyRow?.paid_tools_enabled !== true) {
      return embedJson({ ok: true, available: false, reason: 'not_enabled' }, 200, cors);
    }
    const image = typeof params.image_base64 === 'string' ? params.image_base64.replace(/^data:image\/jpeg;base64,/, '') : '';
    if (!image || image.length > PLACE_IMAGE_MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200))) {
      return embedJson({ error: 'Send one JPEG photo under 1.5 MB' }, 400, cors);
    }

    const price = await resolveTokenPrice(supabase, PLACE_SPACE_MODEL);
    if (!price) return embedJson({ ok: true, available: false, reason: 'not_configured' }, 200, cors);
    const ceilingUsd = usageCostUsd(price, { input_tokens: PLACE_SPACE_INPUT_CEILING, output_tokens: PLACE_SPACE_MAX_TOKENS });
    const creditsFor = (usd: number) => Math.round(usd * price.markup * 100 * 100) / 100;
    const ceilingCredits = creditsFor(ceilingUsd);

    const { data: reserved, error: capErr } = await supabase.rpc('embed_spend_reserve', {
      p_key_id: auth.ctx.keyId, p_cap: keyRow.daily_usd_cap ?? 1, p_usd: ceilingUsd,
    });
    if (capErr || reserved !== true) return embedJson({ ok: true, available: false, reason: 'daily_cap' }, 200, cors);
    const releaseSpend = (actualUsd: number) => supabase.rpc('embed_spend_settle', {
      p_key_id: auth.ctx.keyId, p_reserved: ceilingUsd, p_actual: actualUsd,
    }).then(() => undefined, () => undefined);

    const principal = await resolveWorkspacePrincipal(supabase, workspaceId);
    if (!principal) {
      await releaseSpend(0);
      return embedJson({ ok: true, available: false, reason: 'no_billable_owner' }, 200, cors);
    }

    let systemPrompt: string;
    try {
      systemPrompt = await loadPrompt(supabase, 'embed', 'embed_place_space');
    } catch (e) {
      console.error('[products-3d-api] place prompt unavailable', e instanceof Error ? e.message : e);
      await releaseSpend(0);
      return embedJson({ ok: true, available: false, reason: 'not_configured' }, 200, cors);
    }

    const { data: debitData, error: debitErr } = await supabase.rpc('debit_credits', {
      p_user_id: principal,
      p_amount: ceilingCredits,
      p_operation_type: 'embed_place_space_reserve',
      p_description: 'Product in Place room reading (reserve)',
      p_metadata: { embed_key_id: auth.ctx.keyId, reserve: true },
      p_workspace_id: workspaceId,
    });
    const debit = Array.isArray(debitData) ? debitData[0] : debitData;
    if (debitErr || !debit || debit.success === false) {
      await releaseSpend(0);
      return embedJson({ ok: true, available: false, reason: 'no_credits' }, 200, cors);
    }
    const refund = (credits: number, why: string) => credits > 0
      ? supabase.rpc('refund_credits', {
        p_user_id: principal,
        p_amount: credits,
        p_operation_type: 'embed_place_space_refund',
        p_description: `Product in Place room reading — ${why}`,
        p_metadata: { embed_key_id: auth.ctx.keyId },
        p_workspace_id: workspaceId,
      }).then(() => undefined, () => undefined)
      : Promise.resolve();

    let response: Awaited<ReturnType<typeof callClaudeMessages>>;
    try {
      response = await callClaudeMessages({
        model: PLACE_SPACE_MODEL,
        max_tokens: PLACE_SPACE_MAX_TOKENS,
        system: systemPrompt,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: PLACE_SPACE_SCHEMA } },
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
            { type: 'text', text: 'Measure the room in this photo.' },
          ],
        }],
      }, { task: 'embed_place_space', workspaceId, userId: principal, timeoutMs: 90_000 });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error('[products-3d-api] analyze_space failed', message);
      await refund(ceilingCredits, 'failed');
      await releaseSpend(0);
      void captureException(e instanceof Error ? e : new Error(message), {
        tags: { function_name: 'products-3d-api', action: 'analyze_space' },
        extra: { workspace_id: workspaceId, embed_key_id: auth.ctx.keyId },
      });
      return embedJson({ ok: true, available: false, reason: 'analysis_failed' }, 200, cors);
    }

    const usd = usageCostUsd(price, response.usage);
    await releaseSpend(usd);

    const text = (response.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    let parsed: unknown = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const space = response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens' ? null : validatePlaceSpace(parsed);
    if (!space) {
      await refund(ceilingCredits, 'no result');
      return embedJson({
        ok: true, available: false,
        reason: response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens' || parsed === null ? 'analysis_failed' : 'no_floor',
      }, 200, cors);
    }
    await refund(Math.round((ceilingCredits - Math.min(ceilingCredits, creditsFor(usd))) * 100) / 100, 'settled');
    return embedJson({ ok: true, available: true, space }, 200, cors);
  }

  if (action === 'scenes') {
    // A workspace scene is a photo somebody UPLOADED, often a customer's own room, and this is an
    // anonymous surface handing out permanent public URLs. The platform library is embeddable by
    // definition; a workspace's own scene only once someone opted it in.
    const { data: sceneRows, error: sceneErr } = await supabase
      .from('visualizer_scenes')
      .select('id, workspace_id, name, room_type, storage_bucket, image_path, width_px, height_px')
      .or(`workspace_id.is.null,and(workspace_id.eq.${workspaceId},is_embeddable.is.true)`)
      .order('workspace_id', { ascending: true, nullsFirst: true })
      .order('name')
      .limit(MAX_LIMIT);
    // A failed read is NOT an empty catalogue. Answering 200 with no scenes would tell the merchant
    // "nothing published yet" forever while the real fault stayed invisible.
    if (sceneErr) return embedJson({ error: 'Could not load scenes' }, 500, cors);

    const scenes = (sceneRows ?? []) as any[];
    const ids = scenes.map((s) => s.id);
    const { data: surfaceRows, error: surfErr } = ids.length === 0
      ? { data: [], error: null }
      : await supabase
        .from('visualizer_scene_surfaces')
        .select('id, scene_id, key, kind, quad, width_cm, depth_cm, mask_path, sort_order')
        .in('scene_id', ids)
        .order('sort_order');
    if (surfErr) return embedJson({ error: 'Could not load scenes' }, 500, cors);

    // The allowance per pattern, so the visitor's count is the merchant's count. An absent pattern
    // stays absent: the widget reports "not set" rather than ordering at a rate nobody chose.
    const { data: wastageRows, error: wastageErr } = await supabase
      .from('surface_pattern_wastage')
      .select('pattern, percent')
      .eq('workspace_id', workspaceId);
    // An unreadable allowance must not read as "no allowance set" — that is a different answer,
    // and this one would quietly withhold every order quantity.
    if (wastageErr) return embedJson({ error: 'Could not load scenes' }, 500, cors);
    const wastage: Record<string, number> = {};
    for (const w of (wastageRows ?? []) as any[]) {
      const n = Number(w.percent);
      if (Number.isFinite(n)) wastage[String(w.pattern)] = n;
    }

    const publicPath = (bucket: string, path: string) =>
      `${supabaseUrl}/storage/v1/object/public/${bucket}/${path}`;

    return embedJson({
      ok: true,
      wastage,
      // The widget has to know whether to draw a challenge BEFORE the visitor reaches the only
      // action that writes: `verifyTurnstile` fails closed, so a form with no challenge would have
      // every lead refused while the renderer looked perfect.
      turnstile_site_key: (await resolveSecret(supabase, 'TURNSTILE_SITE_KEY')
        .catch(() => ({ value: null })))?.value ?? null,
      scenes: scenes.map((s) => ({
        id: s.id,
        name: s.name,
        room_type: s.room_type ?? null,
        image_url: publicPath(s.storage_bucket, s.image_path),
        width_px: s.width_px,
        height_px: s.height_px,
        surfaces: ((surfaceRows ?? []) as any[])
          .filter((r) => r.scene_id === s.id)
          // A surface with no recorded size is WITHHELD, not published as 0 × 0 cm: `Number(null)`
          // is 0, and a 0 m² surface counts 0 pieces and 0 boxes while still calling itself an
          // order. Nothing renders at true scale without both numbers anyway.
          .filter((r) => Number.isFinite(Number(r.width_cm)) && Number(r.width_cm) > 0
            && Number.isFinite(Number(r.depth_cm)) && Number(r.depth_cm) > 0)
          .map((r) => ({
            key: r.key,
            kind: r.kind,
            quad: r.quad,
            width_cm: Number(r.width_cm),
            depth_cm: Number(r.depth_cm),
            mask_url: r.mask_path ? publicPath(s.storage_bucket, r.mask_path) : null,
          })),
      })),
    }, 200, cors);
  }

  if (action === 'faces') {
    const raw = Array.isArray(params.product_ids)
      ? params.product_ids
      : String(params.product_ids ?? '').split(',');
    const wanted = raw.map((v: unknown) => String(v).trim()).filter((v: string) => UUID_RE.test(v)).slice(0, MAX_LIMIT);

    // Published AND in scope, exactly like every other read here: naming an id must not reach a
    // product the key was never given. The scope stays authoritative — intersecting can only
    // narrow the caller's list, never widen it.
    const askFor = intersectIdFilters(await scopeRestriction(supabase, auth.ctx), wanted) ?? [];
    if (askFor.length === 0) return embedJson({ ok: true, faces: [] }, 200, cors);

    const { data: pubRows, error: pubErr } = await anyPublished().in('product_id', askFor);
    if (pubErr) return embedJson({ error: 'Could not load products' }, 500, cors);
    const publishedIds = [...new Set(((pubRows ?? []) as any[]).map((r) => r.product_id as string))];
    if (publishedIds.length === 0) return embedJson({ ok: true, faces: [] }, 200, cors);

    const [productsRes, mapsRes] = await Promise.all([
      supabase.from('products').select('id, attributes, metadata')
        .eq('workspace_id', workspaceId).in('id', publishedIds),
      // Scoped to the workspace like every other read here: a selected map row pointing at another
      // tenant's bucket would otherwise hand its storage URL to this key's visitors.
      supabase.from('product_material_maps').select('product_id, storage_bucket, albedo_path')
        .eq('workspace_id', workspaceId)
        .in('product_id', publishedIds).eq('is_selected', true).is('option_value_id', null),
    ]);
    // Same reasoning as `scenes`: a product with no face reads identically to a failed query, and
    // the widget would report an empty catalogue rather than a fault.
    if (productsRes.error || mapsRes.error) return embedJson({ error: 'Could not load products' }, 500, cors);
    const productRows = productsRes.data;
    const mapRows = mapsRes.data;
    let images: Awaited<ReturnType<typeof associatedImagesByProduct>>;
    try {
      images = await associatedImagesByProduct(supabase, publishedIds);
    } catch (e) {
      captureException(e as Error);
      return embedJson({ error: 'Could not load products' }, 500, cors);
    }

    const albedo = new Map<string, string>();
    for (const m of (mapRows ?? []) as any[]) {
      if (m.albedo_path) {
        albedo.set(m.product_id, `${supabaseUrl}/storage/v1/object/public/${m.storage_bucket}/${m.albedo_path}`);
      }
    }

    return embedJson({
      ok: true,
      faces: ((productRows ?? []) as any[]).map((p) => {
        const tile = albedo.get(p.id) ?? null;
        const photo = tile ? null : (productImages(images.get(p.id), p.metadata)[0] ?? null);
        return {
          product_id: p.id,
          url: tile ?? photo,
          source: tile ? 'albedo' : photo ? 'photo' : 'none',
          // The spec the parsers read, and nothing else — never the raw jsonb, which carries
          // fields nobody has classified as safe to publish.
          attributes: pickProductSpec(p.attributes) ?? {},
          metadata: pickProductSpec(p.metadata) ?? {},
        };
      }),
    }, 200, cors);
  }

  return embedJson({ error: `Unknown action: ${action}` }, 400, cors);
}));
