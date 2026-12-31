/**
 * Search Tools: material_search, visual_search, knowledge_base_search, analyze_inspiration_url
 */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

import { reserveCredits, refundCredits, settleCredits } from '../credit-reserve.ts';
import { rerankResults, type RerankCandidate } from '../rerank.ts';
import { resolveTokenPrice, tokenCostParts } from '../ai-logger.ts';
// One wording for every untrusted block (security invariant 9).
import { wrapUntrusted, UNTRUSTED_FIELDS_NOTE } from '../untrusted.ts';
import { inlineImageForModel } from '../model-images.ts';
import { loadPrompt, renderPromptTemplate } from '../prompt-utils.ts';
import { clipText } from '../tool-result-shape.ts';
import { supplierLinesNote } from './price-supplier-lines.ts';
import { CLAUDE_HAIKU, langchainThinking } from '../claude-models.ts';

/** Rerank whichever result array a MIVAA /api/rag/search payload came back with, in place. */
const RERANKABLE_KEYS = ['results', 'chunks', 'products'] as const;

const clip = clipText;

/** A product's spec fields (finish, size, colour list, …) — scalars and short string lists only, so a nested blob cannot ride along. */
// deno-lint-ignore no-explicit-any
function scalarMetadata(md: any): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(md ?? {})) {
    if (Object.keys(out).length >= 30) break;
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && v && v.length <= 200) out[k] = v;
    else if (Array.isArray(v) && v.length <= 20 && v.length > 0 && v.every((x) => typeof x === 'string' && x.length <= 100)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The fields a person needs plus the ones agent-chat reads to build product cards. */
// deno-lint-ignore no-explicit-any
function projectProductRow(r: any): Record<string, unknown> {
  const md = r.metadata && typeof r.metadata === 'object' ? r.metadata : {};
  const imageUrl = r.image_url || r.thumbnail || r.related_images?.[0]?.url || md.image_url;
  const out: Record<string, unknown> = {
    id: r.id ?? r.product_id,
    product_id: r.product_id,
    product_name: r.product_name || r.name || r.title,
    category: r.category || md.category,
    description: clip(r.description || md.description || r.content, 1000),
    metadata: scalarMetadata(md),
    image_url: imageUrl,
    score: r.score ?? r.similarity_score ?? r.relevance_score,
    sku: r.sku || md.sku,
    factory: r.factory || md.factory_name || r.manufacturer,
    type: r.type || md.material,
    price: r.price ?? md.price,
    currency: r.cost_currency || r.currency,
    unit: r.unit,
    stock: r.stock,
    tags: Array.isArray(r.tags) ? r.tags.slice(0, 8) : undefined,
    matched_by: r.matched_by,
    shared_from: r.shared_from,
    page: r.shared_from ? `/discover?product=${r.id ?? r.product_id}` : undefined,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null || out[k] === '') delete out[k];
  return out;
}

/**
 * Catalogue text is supplier/PDF content (invariant 9). The payload stays JSON because agent-chat
 * parses it into product cards, so product rows carry the structured-result note and chunk text
 * is clipped and fenced.
 */
// deno-lint-ignore no-explicit-any
export function fenceSearchPayload(data: any): any {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  for (const key of RERANKABLE_KEYS) {
    const arr = data[key];
    if (!Array.isArray(arr)) continue;
    data[key] = arr.map((r) => {
      if (!r || typeof r !== 'object') return r;
      const isProduct = key === 'products' || r.product_id || r.product_name || r.name;
      if (isProduct) return projectProductRow(r);
      const out: Record<string, unknown> = {
        id: r.id ?? r.chunk_id,
        document_id: r.document_id,
        title: r.title ?? r.document_title ?? r.document_name ?? r.heading,
        page_number: r.page_number,
        score: r.score ?? r.similarity_score ?? r.relevance_score,
      };
      for (const f of ['content', 'text', 'chunk_text']) {
        const t = clip(r[f], 800);
        if (t) out[f] = wrapUntrusted('catalogue excerpt', t);
      }
      for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null) delete out[k];
      return out;
    });
  }
  delete data.search_metadata;
  data._untrusted = UNTRUSTED_FIELDS_NOTE;
  return data;
}

// deno-lint-ignore no-explicit-any
const toCandidate = (r: any, i: number): RerankCandidate => ({
  id: String(r?.id ?? r?.product_id ?? r?.chunk_id ?? r?.document_id ?? `idx-${i}`),
  name: String(r?.product_name ?? r?.name ?? r?.title ?? r?.document_title ?? r?.heading ?? '').slice(0, 200),
  description: String(r?.description ?? r?.content ?? r?.text ?? '') || undefined,
  category: r?.category ?? r?.category_name ?? undefined,
  relevanceScore: typeof r?.relevance_score === 'number' ? r.relevance_score : undefined,
  semanticScore: typeof r?.similarity_score === 'number'
    ? r.similarity_score
    : (typeof r?.score === 'number' ? r.score : undefined),
  understandingScore: typeof r?.understanding_score === 'number' ? r.understanding_score : undefined,
});

/** Why a search came back empty — "nothing matched" or "there is nothing to match". */
async function describeEmptyResult(
  corpus: 'products' | 'kb_docs',
  workspaceId: string,
  shared = false,
): Promise<Record<string, unknown>> {
  let size: number | null = null;
  try {
    const q = shared
      ? supabase.rpc('catalog_search_products', { p_workspace_id: workspaceId, p_include_shared: true }, { count: 'exact', head: true })
      : supabase.from(corpus).select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
    const { count, error } = corpus === 'kb_docs' ? await q.eq('status', 'published') : await q;
    if (!error) size = count ?? 0;
  } catch { /* leave null — unknown, not empty */ }

  const label = corpus === 'products' ? 'product catalogue' : 'knowledge base';
  if (size === null) {
    return {
      corpus_size: null,
      guidance:
        `No matches. The size of this workspace's ${label} could not be checked, so it is not ` +
        `known whether this is a wording problem or an empty ${label}. Try ONE rephrasing at most.`,
    };
  }
  if (size === 0) {
    return {
      corpus_size: 0,
      corpus_empty: true,
      guidance:
        `This workspace's ${label} is EMPTY — it contains 0 items, so no query can return ` +
        `anything. Do NOT rephrase or retry: no wording will help. Tell the user plainly that ` +
        `nothing has been added to their ${label} yet, and answer from your own knowledge or ` +
        `another tool if you can.`,
    };
  }
  return {
    corpus_size: size,
    corpus_empty: false,
    guidance:
      `No matches, but the ${label} holds ${size} items — so this is a wording or filter ` +
      `problem, not an empty ${label}. One broader rephrasing is worth trying; if that also ` +
      `returns nothing, say so rather than continuing to guess synonyms.`,
  };
}

/** Which corpora in this workspace actually contain anything. */
const CORPUS_TABLE: Record<string, string> = {
  kb_docs: 'kb_docs',
  chunks: 'document_chunks',
  products: 'products',
  entities: 'document_entities',
};
const CORPUS_TTL_MS = 60_000;
const corpusCache = new Map<string, { at: number; nonEmpty: Set<string> }>();

async function nonEmptyCorpora(workspaceId: string, requested: string[]): Promise<Set<string>> {
  const cached = corpusCache.get(workspaceId);
  if (cached && Date.now() - cached.at < CORPUS_TTL_MS) {
    return new Set(requested.filter((t) => cached.nonEmpty.has(t)));
  }
  const nonEmpty = new Set<string>();
  await Promise.all(
    Object.entries(CORPUS_TABLE).map(async ([type, table]) => {
      try {
        const { data, error } = await supabase.from(table).select('id').eq('workspace_id', workspaceId).limit(1);
        // On error, ASSUME NON-EMPTY. A failed probe must never silently narrow the search —
        // that would turn a transient DB hiccup into "we have no documents", which is the
        // silent-zero shape wearing a performance optimisation.
        if (error || (data && data.length > 0)) nonEmpty.add(type);
      } catch { nonEmpty.add(type); }
    }),
  );
  corpusCache.set(workspaceId, { at: Date.now(), nonEmpty });
  return new Set(requested.filter((t) => nonEmpty.has(t)));
}

/**
 * A multi_vector product list is MIVAA's fused ranking over every channel, ordered by `score`.
 * That order beats a text-only rerank (which cannot see the image channels), so it is kept.
 */
// deno-lint-ignore no-explicit-any
function isMivaaFusedRanking(arr: any[]): boolean {
  return arr.every((r) => r && typeof r === 'object' && r.search_type === 'hybrid_multi_source' && typeof r.score === 'number');
}

async function rerankMivaaPayload(
  // deno-lint-ignore no-explicit-any
  data: any,
  query: string,
  task: string,
  // deno-lint-ignore no-explicit-any
): Promise<any> {
  if (!data || typeof data !== 'object') return data;
  for (const key of RERANKABLE_KEYS) {
    const arr = data[key];
    if (!Array.isArray(arr) || arr.length < 2) continue;
    if (isMivaaFusedRanking(arr)) {
      data.ranking = 'mivaa_multi_vector';
      continue;
    }
    const outcome = await rerankResults(query, arr, toCandidate, { supabase, task });
    if (outcome.reranked) {
      data[key] = outcome.items;
      data.reranked = true;
    }
  }
  return data;
}

/** A catalogue product named verbatim in the query IS the result; vector neighbours are dropped. */
// deno-lint-ignore no-explicit-any
async function pinNamedProducts(data: any, query: string, workspaceId: string, shared: boolean): Promise<any> {
  if (!data || typeof data !== 'object') return data;
  const { data: named, error } = await supabase.rpc('catalog_series_in_query', {
    p_workspace_id: workspaceId,
    p_query: query,
    p_include_shared: shared,
  });
  if (error) {
    console.warn('catalog name match failed', error.message);
    return data;
  }
  if (!Array.isArray(named) || named.length === 0) return dropIfNameNotCatalogued(data, query, workspaceId, shared);
  // deno-lint-ignore no-explicit-any
  const existing: any[] = Array.isArray(data.results) ? data.results : [];
  // deno-lint-ignore no-explicit-any
  const idOf = (r: any) => r?.id ?? r?.product_id;
  const namedIds = new Set(named.map((n) => n.product_id));
  // deno-lint-ignore no-explicit-any
  const pinned = named.map((n: any) => ({
    ...(existing.find((r) => idOf(r) === n.product_id) ?? {
      id: n.product_id,
      product_name: n.name,
      description: n.description,
      category: n.category,
      metadata: n.metadata ?? {},
      image_url: n.image_url ?? undefined,
      factory: n.factory ?? undefined,
      shared_from: n.is_shared ? 'MaterialsHub' : undefined,
    }),
    matched_by: 'name',
  }));
  // The query named the product, so vector neighbours are other tiles, not answers.
  data.results = pinned;
  data.dropped_neighbours = existing.filter((r) => !namedIds.has(idOf(r))).length;
  data.name_matches = named.map((n) => ({ name: n.name, factory: n.factory }));
  return data;
}

// deno-lint-ignore no-explicit-any
async function dropIfNameNotCatalogued(data: any, query: string, workspaceId: string, shared: boolean): Promise<any> {
  const { data: missing, error } = await supabase.rpc('catalog_names_not_held', {
    p_workspace_id: workspaceId,
    p_query: query,
    p_include_shared: shared,
  });
  if (error) {
    console.warn('catalog_names_not_held failed', error.message);
    return data;
  }
  if (!Array.isArray(missing) || missing.length === 0) return noteUncataloguedWords(data, query, workspaceId, shared);
  let dropped = 0;
  for (const key of RERANKABLE_KEYS) {
    if (Array.isArray(data[key])) {
      dropped += data[key].length;
      data[key] = [];
    }
  }
  data.dropped_neighbours = dropped;
  data.not_in_catalogue = missing;
  data.guidance = `"${missing.join('", "')}" appears in supplier price lists but in no catalogue product, so the ` +
    'catalogue holds no match and the nearest-looking tiles were withheld. Say it is not catalogued yet; ' +
    'for its price use knowledge_base_search with categorySlug="pricing". Do not offer other tiles as if they were it.';
  return data;
}

async function noteUncataloguedWords(data: Record<string, unknown>, query: string, workspaceId: string, shared: boolean) {
  const { data: words, error } = await supabase.rpc('catalog_names_not_held', {
    p_workspace_id: workspaceId, p_query: query, p_max_suppliers: 100_000, p_include_shared: shared,
  });
  if (error || !Array.isArray(words) || words.length === 0) return data;
  data.words_in_no_product = words;
  data.guidance = `No catalogue product mentions "${words.join('", "')}", so these are the nearest products, not exact ` +
    'matches. Offer one only if it really fits the request; if the user asked for a different kind of thing, say the ' +
    'catalogue has none and look for it with knowledge_base_search, categorySlug="pricing".';
  return data;
}

// MIVAA's /api/rag/* search endpoints now require authentication.
// The agent is trusted infrastructure: it authenticates as the Material Kai platform
// service with MIVAA_API_KEY and passes the user's workspace_id, which MIVAA trusts
// for the service identity. Without this header these calls 401.
const MIVAA_API_KEY = () => Deno.env.get('MIVAA_API_KEY') || Deno.env.get('MATERIAL_KAI_API_KEY') || '';
const mivaaAuthHeaders = (): Record<string, string> => {
  const k = MIVAA_API_KEY();
  return {
    'Content-Type': 'application/json',
    ...(k ? { Authorization: `Bearer ${k}` } : {}),
  };
};

// Lazy imports — loaded only when inspiration URL tool is actually called
// (keeps boot time fast for agent-chat which imports this module at startup)
let _scrapeUrl: typeof import('../utils/web-scraper.ts').scrapeUrl | null = null;
let _debitCredits: typeof import('../credit-utils.ts').debitExternalServiceCredits | null = null;

async function getScrapeUrl() {
  if (!_scrapeUrl) {
    const mod = await import('../utils/web-scraper.ts');
    _scrapeUrl = mod.scrapeUrl;
  }
  return _scrapeUrl;
}

// Normalize product metadata before handing it to the LLM. Stage 0 writes
// `{value, confidence}` envelopes on every field; Stage 4.7 writes
// primitives. If the agent sees `color: {value: "red", confidence: 0.9}`
// it can hallucinate or follow the literal JSON shape in its reply.
// Strip wrappers + drop internal/provenance keys so the agent sees a clean
// dict of plain values.
const _INTERNAL_KEYS = new Set([
  '_extraction_metadata',
  '_discovered_extra',
  'confidence',
  'source',
  'extraction_method',
  'extraction_timestamp',
]);
function _unwrapAgentValue(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) {
    return v.map(_unwrapAgentValue).filter(x => x !== null && x !== undefined && x !== '');
  }
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    if ('value' in obj) return _unwrapAgentValue(obj.value);
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(obj)) {
      if (_INTERNAL_KEYS.has(k)) continue;
      const unwrapped = _unwrapAgentValue(val);
      if (unwrapped !== null && unwrapped !== undefined && unwrapped !== '') {
        out[k] = unwrapped;
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }
  return v;
}
function normalizeMetadataForAgent(md: unknown): Record<string, unknown> {
  const unwrapped = _unwrapAgentValue(md);
  return unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped)
    ? (unwrapped as Record<string, unknown>)
    : {};
}

async function getDebitCredits() {
  if (!_debitCredits) {
    const mod = await import('../credit-utils.ts');
    _debitCredits = mod.debitExternalServiceCredits;
  }
  return _debitCredits;
}

async function coloursNearHexes(hexes: string[] | undefined, workspaceId: string, shared: boolean) {
  const wanted = (hexes ?? []).filter((h) => /^#?[0-9a-f]{6}$/i.test(h.trim())).slice(0, 4);
  const results = await Promise.all(wanted.map(async (hex) => {
    const { data, error } = await supabase.rpc('search_products_by_colour_hex', {
      p_hex: hex.trim(), p_max_delta_e: 10, p_limit: 10, p_workspace_id: workspaceId, p_include_shared: shared,
    });
    if (error) {
      console.warn('colour hex search failed', error.message);
      return [];
    }
    return (data ?? []).map((r: Record<string, unknown>) => ({ query_hex: hex.trim(), ...r }));
  }));
  return results.flat();
}

/**
 * LangChain Tool: Material Search using MIVAA API
 * Supports optional search_spec for explainable search — the LLM fills in the spec
 * which is emitted to the frontend via onChunk for display in SearchSpecCard
 */
export const createSearchTool = (workspaceId: string, onChunk?: (chunk: any) => void, shared = false) => {
  return tool(
    async ({ query, limit = 10, search_spec, aspect }) => {
      try {
        // Emit search spec to frontend if provided
        if (search_spec && onChunk) {
          try {
            onChunk({
              type: 'search_spec',
              spec: search_spec,
              query,
            });
          } catch { /* stream may be closed */ }
        }
        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';
        const strategy = 'multi_vector';
        const url = new URL(`${MIVAA_GATEWAY_URL}/api/rag/search`);
        url.searchParams.set('strategy', strategy);

        const startTime = Date.now();

        // Add timeout to prevent edge function from hanging
        // Set timeout to 300 seconds (5 minutes) to leave buffer for edge function (400s limit)
        const TIMEOUT_MS = 300000; // 5 minutes

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
          const response = await fetch(url.toString(), {
            method: 'POST',
            headers: mivaaAuthHeaders(),
            body: JSON.stringify({
              query,
              workspace_id: workspaceId,
              top_k: Math.min(Math.max(Math.round(Number(limit) || 10), 1), 20),
              // Admin search prompts = four serial Haiku calls (~12s); the agent ranks results itself.
              use_search_prompts: false,
              include_related_products: false,
              include_shared_catalogue: shared,
              // Aspect bias: when the user asks for similar color/texture/style/material,
              // MIVAA weights that per-aspect embedding collection. Omitted = full 7-vector fusion.
              ...(aspect ? { aspect } : {}),
            }),
            signal: controller.signal,
          });

          clearTimeout(timeoutId);
          const elapsed = Date.now() - startTime;
          console.log(`⏱️ MIVAA API responded in ${elapsed}ms`);

          if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ MIVAA API error: ${response.status} - ${errorText}`);
            throw new Error(`MIVAA API error: ${response.status} ${response.statusText}`);
          }

          const data = await response.json();
          const ranked = await pinNamedProducts(
            await rerankMivaaPayload(data, query, 'material_search_rerank'),
            query,
            workspaceId,
            shared,
          );
          // Say WHY it is empty, so the agent stops guessing synonyms at an empty catalogue.
          const hitCount = RERANKABLE_KEYS.reduce(
            (n, k) => n + (Array.isArray(ranked?.[k]) ? ranked[k].length : 0),
            0,
          );
          const colourMatches = await coloursNearHexes(search_spec?.color_hex, workspaceId, shared);
          if (hitCount === 0 && colourMatches.length === 0 && !ranked?.not_in_catalogue) {
            Object.assign(ranked ?? {}, await describeEmptyResult('products', workspaceId, shared));
          }
          if (colourMatches.length) Object.assign(ranked ?? {}, { colour_hex_matches: colourMatches });
          return JSON.stringify(fenceSearchPayload(ranked));
        } catch (fetchError) {
          clearTimeout(timeoutId);

          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            const elapsed = Date.now() - startTime;
            console.error(`⏱️ MIVAA API timeout after ${elapsed}ms (limit: ${TIMEOUT_MS}ms)`);
            return JSON.stringify({
              error: `Search timeout - MIVAA API took longer than ${TIMEOUT_MS / 1000} seconds. Please try a simpler query or contact support.`,
              timeout: true,
            });
          }
          throw fetchError;
        }
      } catch (error) {
        console.error('Material search error:', error);
        return JSON.stringify({
          error: error instanceof Error ? error.message : 'Search failed',
        });
      }
    },
    {
      name: 'material_search',
      description: 'Search for materials, products, and technical information using RAG. Uses multi_vector strategy (7-vector fusion) for best accuracy. A row with shared_from is not this business’s own product: it comes from that catalogue, so say so and link its page. ALWAYS provide a search_spec to explain your interpretation of the query — this helps users understand why results were selected.',
      schema: z.object({
        query: z.string().describe('Search query - be specific and detailed'),
        limit: z.number().optional().describe('Maximum number of results to return (1-20, default 10)'),
        aspect: z.enum(['color', 'texture', 'style', 'material']).optional()
          .describe('Bias results toward one aspect when the user asks for similar COLOR, TEXTURE, STYLE, or MATERIAL specifically. Omit for a normal all-round search.'),
        search_spec: z.object({
          intent: z.string().describe('Brief description of what the user is looking for'),
          color_keywords: z.array(z.string()).optional().describe('Color terms extracted from query (e.g. ["warm grey", "charcoal"])'),
          color_hex: z.array(z.string()).optional().describe('Hex codes for the colors (e.g. ["#8B8680", "#36454F"]). Each is also matched against the colour measured from every catalogue tile, returned as colour_hex_matches nearest first'),
          material_types: z.array(z.string()).optional().describe('Material types (e.g. ["porcelain", "marble", "wood"])'),
          style_keywords: z.array(z.string()).optional().describe('Style/aesthetic terms (e.g. ["minimalist", "industrial", "japandi"])'),
          texture_finish: z.string().optional().describe('Texture or finish description (e.g. "matte honed", "glossy polished")'),
          specifications: z.string().optional().describe('Technical specs if mentioned (e.g. "R11 slip-resistant, outdoor-rated")'),
        }).optional().describe('Structured interpretation of the search query across dimensions — always provide this for transparency'),
      }),
    }
  );
};

/**
 * LangChain Tool: Visual Search using MIVAA API
 * Sends user-attached images to MIVAA's image similarity endpoint (CLIP/SigLIP embeddings)
 * Only created when images are actually attached to the request
 *
 * `userId` is appended rather than moved to the front to match the `(userId, workspaceId)`
 * convention used elsewhere: both are strings, so a reordered call site would type-check
 * perfectly while metering the wrong subject and scoping results to a user id.
 */
export const createVisualSearchTool = (workspaceId: string, images: string[], userId?: string, shared = false) => {
  return tool(
    async ({ query, aspect }) => {
      try {
        if (!images[0]) return JSON.stringify({ success: false, error: 'No image provided by user' });

        // The composer uploads first and sends a storage URL; MIVAA wants the bytes.
        const base64Data = (await inlineImageForModel(images[0])).match(/^data:[^,]*;base64,(.+)$/s)?.[1];
        if (!base64Data) return JSON.stringify({ success: false, error: 'The attached picture could not be read.' });

        // Gate BEFORE the upstream spend (invariant 10). MIVAA runs a Claude vision analysis
        // of this image in exactly two cases: an aspect search, and an image search with no
        // text for the text channels to stand on. Both are gated; an image PLUS words reuses
        // stored vectors and stays free. Reserve-then-refund mirrors analyze_inspiration_url:
        // it turns away a 0-credit caller without double-charging, since MIVAA meters the
        // analysis itself.
        const willRunVision = Boolean(aspect) || !(query || '').trim();
        if (willRunVision) {
          const gate = await reserveCredits(supabase, userId, workspaceId, 1, 'visual_aspect_search');
          if (!gate.ok) {
            return JSON.stringify({ error: gate.message, insufficient_credits: true });
          }
          await refundCredits(supabase, userId, workspaceId, 1, 'visual_aspect_search');
        }

        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

        // Two different endpoints, on purpose.
        const url = new URL(
          aspect
            ? `${MIVAA_GATEWAY_URL}/api/search/by-${aspect}`
            : `${MIVAA_GATEWAY_URL}/api/rag/search`,
        );
        // Without an aspect this used `strategy=image`, which ranks on the SLIG vector alone
        // and returns bare `{image_id, similarity_score}` — UUIDs the agent cannot turn into
        // an answer, since the route's enrichment keys on a product id these rows do not
        // carry. multi_vector returns named products with related images, and now that an
        // empty query is valid it answers an image-only search FROM the image: SLIG visual
        // plus the four aspect vectors and understanding, all derived from one vision call.
        if (!aspect) url.searchParams.set('strategy', 'multi_vector');

        const startTime = Date.now();

        const TIMEOUT_MS = 300000; // 5 minutes
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
          const response = await fetch(url.toString(), {
            method: 'POST',
            headers: mivaaAuthHeaders(),
            body: JSON.stringify(
              aspect
                ? {
                    query_image: base64Data,
                    workspace_id: workspaceId,
                    include_shared_catalogue: shared,
                    limit: 10,
                    // The endpoint's own default is 0.5. Aspect strings are short
                    // descriptors ("matte honed, fine grain"), so their cosine scores sit
                    // lower than full-text chunks'; 0.3 is the floor the rest of the
                    // platform's vector search uses. Inheriting the stricter default here
                    // would return an empty list far more often than a bad match.
                    min_similarity: 0.3,
                  }
                : {
                    // Empty is meaningful and now valid: "match this picture, I have no
                    // words." MIVAA stands the text-only channels down rather than embedding
                    // the empty string, instead of us inventing a query to satisfy a
                    // min_length that no longer exists.
                    query: query || '',
                    workspace_id: workspaceId,
                    image_base64: base64Data,
                    include_shared_catalogue: shared,
                    top_k: 10,
                    use_search_prompts: false,
                  },
            ),
            signal: controller.signal,
          });

          clearTimeout(timeoutId);
          const elapsed = Date.now() - startTime;
          console.log(`⏱️ Visual search API responded in ${elapsed}ms`);

          if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ Visual search API error: ${response.status} - ${errorText}`);
            // A 400 from /api/search/by-<aspect> is a semantic refusal the agent can act on
            // ("the image carried no texture content"), not an outage. Passing the detail
            // back lets it retry without the aspect instead of reporting search as down.
            if (aspect && response.status === 400) {
              return JSON.stringify({
                error: `Could not run ${aspect} search on this image: ${errorText}`,
                aspect_unavailable: true,
              });
            }
            throw new Error(`Visual search API error: ${response.status} ${response.statusText}`);
          }

          const data = await response.json();
          if (aspect) {
            // Deliberately not reranked. This ordering IS what was asked for — a ranking by
            // one aspect — and re-sorting it by text relevance to a phrase like "similar
            // texture" would discard the bias a vision call was just spent computing.
            // `query_summary` carries the exact text the server embedded, so the agent can
            // tell the user what it actually matched on.
            return JSON.stringify(fenceSearchPayload(data));
          }
          return JSON.stringify(fenceSearchPayload(await rerankMivaaPayload(data, query || '', 'visual_search_rerank')));
        } catch (fetchError) {
          clearTimeout(timeoutId);
          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            return JSON.stringify({ error: 'Visual search timeout', timeout: true });
          }
          throw fetchError;
        }
      } catch (error) {
        console.error('Visual search error:', error);
        return JSON.stringify({
          error: error instanceof Error ? error.message : 'Visual search failed',
        });
      }
    },
    {
      name: 'visual_search',
      description: 'Search for visually similar materials using the user\'s uploaded image. Uses CLIP/SigLIP embeddings to find products matching the visual appearance, color, texture, and style of the image. Use this when the user attaches an image and wants to find similar materials, match colors, or identify products.',
      schema: z.object({
        query: z.string().default('').describe('Optional text description to refine visual search results. Ignored when `aspect` is set — an aspect search is grounded in the image itself.'),
        aspect: z.enum(['color', 'texture', 'style', 'material']).optional()
          .describe('Match ONE aspect of the image instead of its overall look — set this when the user asks for a similar COLOR, TEXTURE, STYLE, or MATERIAL specifically. Costs a vision analysis of the image, so omit it for a general "find similar" request.'),
      }),
    }
  );
};

/**
 * LangChain Tool: Knowledge Base Search
 * Searches Knowledge Base for articles, guides, and documentation
 * Returns relevant articles if found, helping the agent answer user questions
 */
export const createKnowledgeBaseSearchTool = (workspaceId: string, isAdmin = false, agentId?: string) => {
  return tool(
    async ({ query, searchTypes = ['kb_docs', 'chunks', 'products'], topK = 5, categorySlug, categoryId, priceDocType, productId }) => {
      try {
        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

        const startTime = Date.now();

        // Add timeout to prevent edge function from hanging
        const TIMEOUT_MS = 60000; // 1 minute for KB search

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
          // Ask only for corpora that hold something. See nonEmptyCorpora: searching the two
          // empty ones cost 13 of every 15 seconds and returned nothing, by construction.
          const scopedToDocs = Boolean(categorySlug || categoryId || priceDocType);
          const docTypes = searchTypes.filter((t: string) => t !== 'products');
          const wantedTypes = scopedToDocs && docTypes.length > 0 ? docTypes : searchTypes;
          const liveTypes = [...(await nonEmptyCorpora(workspaceId, wantedTypes))];
          if (liveTypes.length === 0) {
            // Every requested corpus is empty — there is no query to run. Answer from the same
            // derivation the zero-result path uses, so the agent gets one consistent story.
            return JSON.stringify({
              found: false, totalResults: 0, articles: [], products: [], entities: [],
              ...(await describeEmptyResult(searchTypes.includes('products') && !searchTypes.includes('kb_docs') ? 'products' : 'kb_docs', workspaceId)),
            });
          }
          if (liveTypes.length < searchTypes.length) {
            console.log(`🗂️ KB search: ${searchTypes.length - liveTypes.length} empty corpus/corpora skipped (${searchTypes.filter((t: string) => !liveTypes.includes(t)).join(', ')})`);
          }

          const body: Record<string, any> = {
            query,
            workspace_id: workspaceId,
            search_types: liveTypes,
            top_k: topK,
            similarity_threshold: 0.6, // Lower threshold to catch more relevant articles
            caller: isAdmin ? 'admin' : 'agent',
          };
          // Per-doc agent allow-list enforcement happens server-side in MIVAA:
          // docs with a non-empty allowed_agents return only when this agent is listed.
          if (agentId && !isAdmin) body.agent_id = agentId;
          if (categorySlug) body.category_slug = categorySlug;
          if (categoryId) body.category_id = categoryId;
          if (priceDocType) body.price_doc_type = priceDocType;
          if (productId) body.product_id = productId;

          const response = await fetch(`${MIVAA_GATEWAY_URL}/api/rag/search/knowledge-base`, {
            method: 'POST',
            headers: mivaaAuthHeaders(),
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          clearTimeout(timeoutId);
          const elapsed = Date.now() - startTime;
          console.log(`⏱️ Knowledge Base API responded in ${elapsed}ms`);

          if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ Knowledge Base API error: ${response.status} - ${errorText}`);
            throw new Error(`Knowledge Base API error: ${response.status} ${response.statusText}`);
          }

          const data = await response.json();

          // Format results for the agent
          const results = {
            found: false,
            totalResults: data.total_results || 0,
            articles: [] as any[],
            products: [] as any[],
            entities: [] as any[],
          };

          // Process chunks as articles/documentation
          if (data.chunks && data.chunks.length > 0) {
            results.found = true;
            results.articles = data.chunks.map((chunk: any) => ({
              docId: chunk.id,
              // chunkIndex + heading are the ADDRESS of this section inside the doc.
              // They're what makes `read_document_section` usable as a follow-up —
              // without them the agent knows what it found but not where it is, and
              // can only re-query with new keywords when an answer runs past the
              // section boundary.
              chunkIndex: chunk.chunk_index,
              heading: chunk.heading ?? chunk.metadata?.heading ?? null,
              // Security invariant 9 (#352 A6). A KB chunk is whatever a supplier PDF happened
              // to contain, ingested once and returned to EVERY future turn that searches for
              // it — a PERSISTENT instruction channel, which is worse than a one-shot scrape.
              // It looks like our own content, which is exactly why it needs saying out loud.
              content: wrapUntrusted('knowledge base excerpt', chunk.content || chunk.text),
              documentTitle: chunk.document_title || chunk.metadata?.title || 'Knowledge Base Article',
              category: chunk.category || chunk.metadata?.category || 'general',
              categorySlug: chunk.category_slug,
              categoryName: chunk.category_name,
              priceDocType: chunk.price_doc_type,
              relevanceScore: chunk.relevance_score || chunk.similarity_score || 0,
              // Which corpus this hit is addressed in. `read_document_section` needs
              // it: the two id spaces are disjoint, and a PDF document id sent to the
              // kb reader 404s. PDF hits also carry productId, because chunkIndex
              // restarts at 0 for each product inside a document.
              source: chunk.source === 'pdf' ? 'pdf' : 'kb',
              productId: chunk.product_id ?? null,
              pageNumber: chunk.page_number ?? null,
              // Set when structure expansion pulled neighbouring chunks in around the
              // match, so the agent can tell the matched text from its context.
              matchedContent: chunk.matched_content ?? null,
              expandedChunkIndexes: chunk.metadata?.expanded_chunk_indexes ?? null,
            }));
          }

          // Include product information if relevant. Normalize metadata
          // through `normalizeMetadataForAgent` so the LLM sees plain
          // primitives instead of {value, confidence} envelopes — those
          // confuse the agent into either echoing the JSON or hallucinating
          // around the wrapper shape.
          if (data.products && data.products.length > 0) {
            results.found = true;
            results.products = data.products.map((product: any) => ({
              name: product.name,
              description: product.description,
              metadata: normalizeMetadataForAgent(product.metadata),
              relevanceScore: product.relevance_score || 0,
            }));
          }

          // Certificates / logos / specifications extracted from PDFs. The endpoint has
          // always returned these; this tool dropped them on the floor, so even once
          // entity search worked the agent could never see a certificate. Not in the
          // default searchTypes — asked for explicitly, or not at all.
          if (data.entities && data.entities.length > 0) {
            results.found = true;
            results.entities = data.entities.map((entity: any) => ({
              entityType: entity.entity_type,
              name: entity.name,
              description: entity.description,
              content: wrapUntrusted('knowledge base entity', entity.content),
              pageRange: entity.page_range ?? null,
              relevanceScore: entity.relevance_score || 0,
            }));
          }


          // Rank articles and products against the query and resolve prices, concurrently.
          const rerankArticles = async () => {
            if (results.articles.length < 2) return;
            const ranked = await rerankResults(query, results.articles, (a, i) => ({
              id: String(a.docId ?? `idx-${i}`),
              name: String(a.documentTitle ?? a.heading ?? ''),
              description: String(a.content ?? ''),
              category: a.category,
              relevanceScore: typeof a.relevanceScore === 'number' ? a.relevanceScore : undefined,
            }), { supabase, task: 'kb_search_rerank' });
            results.articles = ranked.items;
          };
          const rerankProducts = async () => {
            if (results.products.length < 2) return;
            const ranked = await rerankResults(query, results.products, (pr, i) => ({
              id: String(pr.name ?? `idx-${i}`),
              name: String(pr.name ?? ''),
              description: String(pr.description ?? ''),
              relevanceScore: typeof pr.relevanceScore === 'number' ? pr.relevanceScore : undefined,
            }), { supabase, task: 'kb_search_rerank' });
            results.products = ranked.items;
          };
          // Track agent mentions for returned KB docs (fire-and-forget)
          if (results.articles.length > 0) {
            const titles = [...new Set(results.articles.map((a: any) => a.documentTitle).filter(Boolean))];
            if (titles.length > 0) {
              supabase
                .from('kb_docs')
                .select('id')
                .in('title', titles)
                .eq('workspace_id', workspaceId)
                // Fire-and-forget is right — a failed counter must never fail the search — but
                // SILENT is not (#352 A20). Both handlers discarded their error, so if the RPC
                // were renamed or its grant revoked, every KB doc's mention count would sit at
                // zero forever and the only symptom would be a plausible zero. That is the
                // silent-zero shape; logging is the whole difference between it and a bug
                // somebody can find.
                .then(({ data: matchedDocs, error: matchErr }) => {
                  if (matchErr) {
                    console.warn('[knowledge_base_search] kb_docs lookup for mention counts failed:', matchErr.message);
                    return;
                  }
                  if (matchedDocs && matchedDocs.length > 0) {
                    matchedDocs.forEach(({ id }: { id: string }) => {
                      supabase.rpc('increment_kb_doc_agent_mention', { doc_id: id }).then(
                        ({ error }: { error: { message: string } | null }) => {
                          if (error) console.warn(`[knowledge_base_search] increment_kb_doc_agent_mention(${id}) failed:`, error.message);
                        },
                        (e: unknown) => console.warn(`[knowledge_base_search] increment_kb_doc_agent_mention(${id}) threw:`, e),
                      );
                    });
                  }
                }, (e: unknown) => console.warn('[knowledge_base_search] kb_docs lookup threw:', e));
            }
          }

          // A supplier price question is answered from the structured price store, in SQL, not
          // from document text: the agent only presents the numbers. Admin only, like the pricing
          // category itself.
          const resolvePrices = async () => {
            const priceQuestion = categorySlug === 'pricing' || /(price|prices|pricing|cost|discount)|τιμ|έκπτωση|κόστος|€/i.test(query);
            if (isAdmin && priceQuestion) try {
              const [{ data: priced, error: pricedErr }, { data: lines }] = await Promise.all([
                supabase.rpc('resolve_purchase_prices', { p_workspace_id: workspaceId, p_query: query, p_limit: 10 }),
                supabase.rpc('price_supplier_hints', { p_workspace_id: workspaceId, p_query: query }),
              ]);
              if (!pricedErr && lines && lines.length > 0) {
                (results as Record<string, unknown>).supplier_product_lines = lines;
                (results as Record<string, unknown>).supplier_product_lines_note = supplierLinesNote(lines, priced ?? []);
              }
              if (pricedErr) {
                console.warn('[knowledge_base_search] resolve_purchase_prices failed:', pricedErr.message);
              } else if (priced && priced.length > 0) {
                results.found = true;
                (results as Record<string, unknown>).resolved_prices = priced.map((r: any) => ({
                  supplier: r.supplier, item: r.item_text, price_label: r.price_label, unit: r.unit, currency: r.currency,
                  list_of: r.effective_date, status: r.status, printed_net: r.printed_net, final_net: r.final_net,
                  final_gross: r.final_gross, vat_rate: r.vat_rate, options: r.conditional_options, warnings: r.warnings, doc_id: r.doc_id,
                }));
                (results as Record<string, unknown>).resolved_prices_note =
                  'resolved_prices are calculated in SQL from the structured price rows and supplier rules: quote final_net / final_gross verbatim, never compute a discount yourself. status purchase_price or discount_applied is what we pay; list_price_* means the printed figure is only a LIST price - show the options with their conditions and do not present it as the purchase price. Repeat the warnings.';
              }
            } catch (e) {
              console.warn('[knowledge_base_search] resolve_purchase_prices threw:', e);
            }
          };
          await Promise.all([rerankArticles(), rerankProducts(), resolvePrices()]);

          // Same reason as material_search: an empty KB and an unlucky query look identical,
          // and only one of them is worth rewording. 677 published docs sat behind a search the
          // agent had already given up on.
          if (!results.found) {
            Object.assign(results, await describeEmptyResult('kb_docs', workspaceId));
          }

          return JSON.stringify(results);
        } catch (fetchError) {
          clearTimeout(timeoutId);

          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            const elapsed = Date.now() - startTime;
            console.error(`⏱️ Knowledge Base API timeout after ${elapsed}ms`);
            return JSON.stringify({
              found: false,
              error: 'Knowledge Base search timeout. Proceeding with general knowledge.',
              timeout: true,
            });
          }
          throw fetchError;
        }
      } catch (error) {
        console.error('Knowledge Base search error:', error);
        return JSON.stringify({
          found: false,
          error: error instanceof Error ? error.message : 'Knowledge Base search failed',
        });
      }
    },
    {
      name: 'knowledge_base_search',
      description: 'Search the Knowledge Base for articles, guides, installation instructions, and documentation. Use this FIRST when users ask how-to questions, troubleshooting, or general information queries. If articles are found, use them to provide accurate answers. If no articles are found, proceed to answer using your general knowledge. Optional category filters scope the search (e.g. categorySlug="pricing" to search only pricing docs). Each result is ONE SECTION of a document and carries source + docId + chunkIndex + heading. PDF results (source="pdf") already arrive with the neighbouring sections merged in around the match, so a table or spec split across sections reads whole. When a section is still clearly the right place but its text is cut off mid-topic, continues into the next section, or refers to something stated just before it, call read_document_section with that docId, chunkIndex and source (and productId, if present) to read the surrounding sections IN ORDER — do not re-run this search with reworded keywords.',
      schema: z.object({
        query: z.string().describe('Search query - describe what information the user is looking for'),
        searchTypes: z.array(z.string()).default(['kb_docs', 'chunks', 'products']).describe('Types to search: kb_docs (authored Knowledge Base articles/docs), chunks (text extracted from ingested PDFs), products, entities (certificates, logos and specification sheets pulled out of PDFs — add this when the user asks about a certification, standard, or compliance document). Keep the default unless the user is clearly asking only about PDFs, products, or certificates.'),
        topK: z.number().default(5).describe('Maximum number of results to return'),
        categorySlug: z.string().optional().describe('Restrict search to a category by slug (e.g. "pricing")'),
        categoryId: z.string().optional().describe('Restrict search to a category by UUID'),
        priceDocType: z.enum(['price_list', 'discount_rule', 'contract_terms', 'promotion']).optional().describe('When searching pricing docs, filter by sub-type'),
        productId: z.string().optional().describe('Restrict to documents attached to ONE product — its datasheets, certificates and test reports. Use this when the user asks what a specific product is rated for or certified to, rather than searching the whole library and hoping the right certificate ranks first.'),
      }),
    }
  );
};

/** LangChain Tool: Read Document Section */
export const createReadDocumentSectionTool = (workspaceId: string, isAdmin = false, agentId?: string) => {
  return tool(
    async ({ docId, chunkIndex, before = 1, after = 2, query = '', maxTokens = 6000, source = 'kb', productId }) => {
      try {
        // `docId` is a UUID column on the backend, and a model can hand this tool anything —
        // a title, a slug, a word. A non-UUID reaches Postgres as `22P02 invalid input syntax
        // for type uuid` and comes back as an HTTP 500, which is the wrong class entirely: the
        // request was malformed, nothing failed on the server. The agent then read
        // "Read section API error: 500" and had no way to know it had simply passed the wrong
        // thing. Reject it here, and say what a valid id looks like and where to get one.
        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!docId || !UUID_RE.test(String(docId))) {
          return JSON.stringify({
            found: false,
            error: `"${docId}" is not a document id. This tool needs the UUID that `
              + 'knowledge_base_search returned for the hit you want to read around — run that '
              + 'first and pass its docId and chunkIndex.',
          });
        }
        if (productId && !UUID_RE.test(String(productId))) {
          return JSON.stringify({
            found: false,
            error: `"${productId}" is not a product id. Omit productId, or pass the UUID from a search result.`,
          });
        }

        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';
        const TIMEOUT_MS = 30000; // pure SQL — should answer in well under a second

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
          const from = Math.max(0, chunkIndex - Math.max(0, before));
          const to = chunkIndex + Math.max(0, after);

          const isPdf = source === 'pdf';
          const body: Record<string, any> = {
            source: isPdf ? 'pdf' : 'kb',
            workspace_id: workspaceId,
            from_chunk_index: from,
            to_chunk_index: to,
            // Passed through for parity with search: agent-level categories are
            // trigger_keyword-gated against the query, so an empty query can make a
            // keyword-gated doc unreadable even though search just returned it.
            query,
            caller: isAdmin ? 'admin' : 'agent',
            max_tokens: maxTokens,
          };
          // Disjoint id spaces — the backend reads a different corpus per key.
          if (isPdf) {
            body.document_id = docId;
            // chunk_index restarts at 0 per product inside a document, so without
            // this the span resolves in the document-level namespace instead.
            if (productId) body.product_id = productId;
          } else {
            body.kb_doc_id = docId;
          }
          if (agentId && !isAdmin) body.agent_id = agentId;

          const response = await fetch(`${MIVAA_GATEWAY_URL}/api/rag/search/read-section`, {
            method: 'POST',
            headers: mivaaAuthHeaders(),
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          clearTimeout(timeoutId);

          if (response.status === 404) {
            return JSON.stringify({
              found: false,
              error: 'That document section is not available to you, or the index is out of range.',
            });
          }

          if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ Read section API error: ${response.status} - ${errorText}`);
            throw new Error(`Read section API error: ${response.status} ${response.statusText}`);
          }

          const data = await response.json();

          return JSON.stringify({
            found: (data.chunks || []).length > 0,
            documentTitle: data.document_title,
            source: data.source ?? 'kb',
            docId: data.kb_doc_id ?? data.document_id,
            docSectionCount: data.doc_chunk_count,
            sections: (data.chunks || []).map((c: any) => ({
              chunkIndex: c.chunk_index,
              heading: c.heading,
              pageNumber: c.page_number ?? null,
              // Same corpus, same rule (#352 A6) — this returns a whole section verbatim.
              content: wrapUntrusted('document section', c.content),
            })),
            // When the span exceeded the token budget the agent gets the outline of what
            // it did NOT receive, so it can ask for a narrower, specific range instead of
            // re-reading the same window and getting the same cut.
            truncated: data.truncated,
            outline: data.outline,
          });
        } catch (fetchError) {
          clearTimeout(timeoutId);
          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            return JSON.stringify({ found: false, error: 'Read section timeout.', timeout: true });
          }
          throw fetchError;
        }
      } catch (error) {
        console.error('Read document section error:', error);
        return JSON.stringify({
          found: false,
          error: error instanceof Error ? error.message : 'Read document section failed',
        });
      }
    },
    {
      name: 'read_document_section',
      description: 'Read a run of consecutive sections from ONE document, in document order. Use this after knowledge_base_search when a result is clearly the right document but the section is incomplete — the text stops mid-topic, continues into the next heading, or depends on something explained just before it. Pass the docId, chunkIndex AND source from that search result (plus productId when the result carried one). This is the correct move instead of re-searching with different keywords, and it costs nothing. If the response says truncated, use the returned outline to request a narrower range.',
      schema: z.object({
        docId: z.string().describe('The docId from a knowledge_base_search result'),
        chunkIndex: z.number().describe('The chunkIndex of the section to read around, from the same search result'),
        source: z.enum(['kb', 'pdf']).default('kb').describe("Copy the `source` field of the search result verbatim: 'kb' for authored Knowledge Base articles, 'pdf' for text extracted from ingested PDFs. The two use separate id spaces, so a wrong source finds nothing."),
        productId: z.string().optional().describe("Only for source='pdf': copy the `productId` of the search result. Section numbering restarts per product inside a PDF, so omitting it reads a different part of the document."),
        before: z.number().default(1).describe('How many sections to include before it (default 1)'),
        after: z.number().default(2).describe('How many sections to include after it (default 2)'),
        query: z.string().default('').describe("The user's original question — pass it through so access rules match the search that found this document"),
        maxTokens: z.number().default(6000).describe('Token budget for the returned text (default 6000)'),
      }),
    }
  );
};

/**
 * LangChain Tool: Analyze Inspiration URL
 * Scrapes a design inspiration URL, extracts design tokens (colors, materials, textures, styles),
 * and searches the catalog for matching products.
 */
const INSPIRATION_HAIKU_HOLD = 2;

export const createInspirationUrlTool = (
  userId: string,
  workspaceId: string,
  onChunk?: (chunk: any) => void,
  shared = false,
) => {
  return tool(
    async ({ url, focus = 'all' }) => {
      if (!userId || !workspaceId) return JSON.stringify({ success: false, error: 'No user and workspace to bill this analysis to.' });
      const debitExternalServiceCredits = await getDebitCredits();
      const scrapeDebit = await debitExternalServiceCredits(
        supabase, userId, 'firecrawl-scrape', 'inspiration_url_analysis', 1, { url }, workspaceId,
      );
      if (!scrapeDebit.success) {
        return JSON.stringify({ success: false, error: scrapeDebit.error || 'Insufficient credits', insufficient_credits: true });
      }
      const haikuHold = await reserveCredits(supabase, userId, workspaceId, INSPIRATION_HAIKU_HOLD, 'analyze_inspiration_url_haiku');
      if (!haikuHold.ok) {
        await refundCredits(supabase, userId, workspaceId, scrapeDebit.credits_debited, 'inspiration_url_analysis', { reason: 'haiku_hold_refused' });
        return JSON.stringify({ success: false, error: haikuHold.message || 'Insufficient credits', insufficient_credits: true });
      }
      let haikuSettled = false;
      try {
        onChunk?.({ type: 'tool_progress', status: `Scraping design inspiration from ${url}...`, timestamp: Date.now() });

        const scrapeUrl = await getScrapeUrl();
        const scrapeResult = await scrapeUrl(url);
        if (!scrapeResult.success) {
          await refundCredits(supabase, userId, workspaceId, scrapeDebit.credits_debited + INSPIRATION_HAIKU_HOLD, 'inspiration_url_analysis', { reason: 'scrape_failed' });
          haikuSettled = true;
          return JSON.stringify({
            success: false,
            error: `Could not scrape URL: ${scrapeResult.error}. Ask the user to upload a screenshot instead.`,
          });
        }

        onChunk?.({ type: 'tool_progress', status: 'Analyzing design language...', timestamp: Date.now() });

        // Step 2: Extract design tokens using Claude
        const { ChatAnthropic } = await import('npm:@langchain/anthropic@1.5.6');
        const analysisModel = new ChatAnthropic({
          model: CLAUDE_HAIKU,
          maxTokens: 1500,
          ...langchainThinking(CLAUDE_HAIKU),
        });

        const focusInstruction = focus !== 'all'
          ? `Focus specifically on the ${focus} surfaces/areas.`
          : 'Analyze all visible surfaces and materials.';

        const instruction = renderPromptTemplate(
          await loadPrompt(supabase, 'tool', 'inspiration_url_extraction'),
          { focus_instruction: focusInstruction },
        );
        const page = `Page title: ${scrapeResult.metadata.title || 'Unknown'}\n`
          + `Page description: ${scrapeResult.metadata.description || 'None'}\n\n`
          + `Content:\n${scrapeResult.markdown}`;
        const analysisInput = `${instruction}\n\n${wrapUntrusted('scraped page', page, 8000)}`;

        const analysisResponse = await analysisModel.invoke([
          { role: 'user', content: analysisInput },
        ]);

        const analysisText = typeof analysisResponse.content === 'string'
          ? analysisResponse.content
          : (analysisResponse.content as any[])
              .filter((b: any) => b.type === 'text')
              .map((b: any) => b.text)
              .join('\n');

        try {
          const usage = (analysisResponse as any).usage_metadata
            ?? (analysisResponse as any).response_metadata?.usage
            ?? {};
          const inputTokens = usage.input_tokens ?? usage.inputTokens ?? 0;
          const outputTokens = usage.output_tokens ?? usage.outputTokens ?? 0;
          const price = await resolveTokenPrice(supabase, 'claude-haiku-5-5');
          if (!price) throw new Error('no ai_model_pricing row for claude-haiku-5-5');
          const { input: inputCost, output: outputCost } = tokenCostParts(price, inputTokens, outputTokens);
          const rawCost = inputCost + outputCost;
          const billedCost = rawCost * price.markup;
          const creditsToDebit = Math.round(billedCost * 100 * 100) / 100;
          await settleCredits(supabase, userId, workspaceId, INSPIRATION_HAIKU_HOLD, creditsToDebit, 'analyze_inspiration_url_haiku', { url, focus });
          haikuSettled = true;
          await supabase.from('ai_usage_logs').insert({
            user_id: userId,
            workspace_id: workspaceId,
            operation_type: 'analyze_inspiration_url_haiku',
            model_name: 'claude-haiku-5-5',
            api_provider: 'anthropic',
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            input_cost_usd: inputCost,
            output_cost_usd: outputCost,
            raw_cost_usd: rawCost,
            markup_multiplier: price.markup,
            billed_cost_usd: billedCost,
            credits_debited: creditsToDebit,
            metadata: { feature: 'inspiration_url_analysis', url, focus },
            created_at: new Date().toISOString(),
          });
        } catch (logErr) {
          haikuSettled = true;
          console.warn('[analyze_inspiration_url] Haiku cost could not be priced; the hold stands as the charge:', logErr);
        }

        let designTokens: any;
        try {
          const jsonStr = analysisText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
          designTokens = JSON.parse(jsonStr);
        } catch {
          designTokens = {
            colors: [],
            color_hex: [],
            materials: [],
            textures: [],
            styles: [],
            room_type: null,
            search_query: scrapeResult.metadata.title || url,
          };
        }

        // Step 3: Search the catalog for matching products FIRST, so the single
        // inspiration_analysis chunk below can carry them — matches returned only to the
        // LLM never reach the card.
        onChunk?.({ type: 'tool_progress', status: 'Searching catalog for matching materials...', timestamp: Date.now() });

        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';
        const searchUrl = new URL(`${MIVAA_GATEWAY_URL}/api/rag/search`);
        searchUrl.searchParams.set('strategy', 'multi_vector');

        const searchQuery = designTokens.search_query ||
          `${designTokens.materials.join(' ')} ${designTokens.styles.join(' ')} ${designTokens.textures.join(' ')} ${designTokens.colors.join(' ')}`;

        let matchedProducts: any[] = [];
        let totalResults = 0;
        let searchErrMsg: string | null = null;

        const TIMEOUT_MS = 300000;
        const searchController = new AbortController();
        const searchTimeoutId = setTimeout(() => searchController.abort(), TIMEOUT_MS);
        try {
          const searchResponse = await fetch(searchUrl.toString(), {
            method: 'POST',
            headers: mivaaAuthHeaders(),
            body: JSON.stringify({
              query: searchQuery,
              workspace_id: workspaceId,
              top_k: 10,
              use_search_prompts: false,
              include_shared_catalogue: shared,
            }),
            signal: searchController.signal,
          });
          clearTimeout(searchTimeoutId);

          if (!searchResponse.ok) {
            console.error(`MIVAA search error: ${searchResponse.status}`);
            searchErrMsg = `Catalog search failed (${searchResponse.status}). Design tokens were extracted — retry with material_search using the search_query below.`;
          } else {
            const searchData = await searchResponse.json();
            matchedProducts = searchData.results || searchData.products || [];
            totalResults = searchData.total_results || matchedProducts.length || 0;
          }
        } catch (searchError) {
          clearTimeout(searchTimeoutId);
          const isAbort = searchError instanceof Error && searchError.name === 'AbortError';
          searchErrMsg = isAbort
            ? 'Catalog search timed out after 300s. Design tokens were extracted — retry with material_search using the search_query below.'
            : `Catalog search error: ${searchError instanceof Error ? searchError.message : String(searchError)}`;
        }

        // Normalize matched products to a small, card-friendly shape (defensive —
        // MIVAA result rows vary). Only fields the card renders.
        const cardProducts = (matchedProducts || []).slice(0, 12).map((p: any) => ({
          id: p.id ?? p.product_id ?? p.material_id ?? null,
          name: p.name ?? p.title ?? p.product_name ?? p.material_name ?? 'Untitled',
          image_url: p.image_url ?? p.thumbnail_url ?? p.thumb_url ?? p.thumbnail ?? p.hero_image ?? null,
          score: typeof p.score === 'number' ? p.score : (typeof p.similarity === 'number' ? p.similarity : null),
        }));

        // Step 4: Emit the inspiration analysis to the frontend — now WITH the
        // matched catalog products so the card can render them.
        onChunk?.({
          type: 'inspiration_analysis',
          source_url: url,
          page_title: scrapeResult.metadata.title || '',
          hero_image: scrapeResult.images[0] || scrapeResult.metadata.ogImage || null,
          colors: designTokens.colors || [],
          color_hex: designTokens.color_hex || [],
          materials: designTokens.materials || [],
          textures: designTokens.textures || [],
          styles: designTokens.styles || [],
          room_type: designTokens.room_type,
          focus,
          products: cardProducts,
          search_query_used: searchQuery,
          total_results: totalResults,
        });

        if (searchErrMsg) {
          return JSON.stringify({
            success: false,
            partial_success: true,
            design_tokens: wrapUntrusted('design tokens read from a scraped page', JSON.stringify(designTokens)),
            search_query_used: searchQuery,
            products: [],
            error: searchErrMsg,
          });
        }

        return JSON.stringify({
          success: true,
          design_tokens: wrapUntrusted('design tokens read from a scraped page', JSON.stringify(designTokens)),
          search_query_used: searchQuery,
          products: cardProducts,
          total_results: totalResults,
          source_url: url,
          hero_image: scrapeResult.images[0] || null,
          // NOBODY LOOKED AT THE PICTURES. The tokens above come from a text pass over the
          // page's markdown — no image is sent to a vision model anywhere in this tool — but the
          // name, the description and `color_hex` all read as though the photo was analysed, so
          // the agent said it had looked at it. Stated here because the alternative is a
          // confident sentence about colours that were read out of alt text and prose.
          derived_from: 'the page TEXT only (title, description, markdown). No image was analysed — do not tell the user you looked at the photo.',
        });
      } catch (error) {
        console.error('Inspiration URL analysis error:', error);
        if (!haikuSettled) {
          await refundCredits(supabase, userId, workspaceId, INSPIRATION_HAIKU_HOLD, 'analyze_inspiration_url_haiku', { reason: 'analysis_failed' });
        }
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Analysis failed',
        });
      }
    },
    {
      name: 'analyze_inspiration_url',
      description: 'Analyze a design inspiration URL (Houzz, Pinterest, Dezeen, ArchDaily, manufacturer sites). Reads the page TEXT — it does NOT look at the images on it — and infers design tokens (colors, materials, textures, styles) from what the page SAYS, then searches the catalog for matching products. Use when a user pastes a URL and wants materials matching that design; do not claim to have viewed the photographs.',
      schema: z.object({
        url: z.string().url().describe('The URL to analyze for design inspiration'),
        focus: z.enum(['all', 'floor', 'wall', 'countertop', 'ceiling', 'furniture']).default('all').describe('Which surfaces to focus the analysis on'),
      }),
    }
  );
};
