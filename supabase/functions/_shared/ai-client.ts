/** Unified AI Client for Supabase Edge Functions */

// ── Environment setup (MUST run before npm imports) ──
// We seed globalThis.process.env at module-load with whatever Deno.env currently has so npm
// packages that read process.env at import time see the expected keys. The providers themselves
// are constructed LAZILY below so that any platform_secrets values bootstrapped into Deno.env
// inside the request handler (via _shared/auth.ts → bootstrapSecretsFromDb) get picked up
// on first use — even though they weren't set when this module first loaded.
const _AI_ENV_KEYS = [
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'ANTHROPIC_API_KEY',
  'XAI_API_KEY',
  // BytePlus ModelArk (Seedance 2.5). The ByteDance provider reads `ARK_API_KEY` from
  // process.env when no explicit apiKey is passed; we pass one, but the sync keeps the
  // two paths from disagreeing about which key is in force.
  'ARK_API_KEY',
  // fal (H3 Max video). Raw REST rather than a provider — see the note on
  // generateVideoWithH3Max — but kept in sync for the same reason LUMA_API_KEY is.
  'FAL_KEY',
  // Luma (Ray3.2 video). Raw REST rather than a provider — see the note on generateVideoWithRay.
  'LUMA_API_KEY',
] as const;

function _syncEnvIntoPolyfill() {
  const env: Record<string, string> = ((globalThis as any).process?.env) || {};
  for (const k of _AI_ENV_KEYS) {
    const v = Deno.env.get(k);
    if (v && env[k] !== v) env[k] = v;
  }
  (globalThis as any).process = { ...(globalThis as any).process, env };
}

// Initial sync — module-load values only (DB bootstrap hasn't run yet).
_syncEnvIntoPolyfill();

// ── Imports ──
import { generateText, generateImage, experimental_generateVideo as generateVideo, Output, stepCountIs } from 'npm:ai@6';
import type { LanguageModelUsage, SystemModelMessage } from 'npm:ai@6';
import { createGoogleGenerativeAI } from 'npm:@ai-sdk/google@3';
import { createAnthropic } from 'npm:@ai-sdk/anthropic@3';
// Seedance 2.5 (ByteDance) over BytePlus ModelArk. Major 1 for exactly the reason above:
// `@ai-sdk/bytedance@2` is spec v4. 1.0.38 is spec v3 and speaks the same Ark
// `/contents/generations/tasks` API.
import { createByteDance } from 'npm:@ai-sdk/bytedance@1';
// Wan3.0 video over DashScope. Major 1 = spec v3; @ai-sdk/alibaba@2 is spec v4. The
// provider is named for the VENDOR, not the platform — which is why a search for
// "@ai-sdk/dashscope" found nothing and this code was hand-written for a year.
import { createAlibaba } from 'npm:@ai-sdk/alibaba@1';
import { z, type ZodType } from 'npm:zod@3';
import { createClient } from '@supabase/supabase-js';
import { MARKUP_MULTIPLIER as _MARKUP } from './pricing-constants.ts';
import { resolveTokenPrice, resolveUnitPrice, tokenCostParts } from './ai-logger.ts';
import { CLAUDE_OPUS, aiSdkClaudeOptions, markStablePrefix, shapeClaudeRequest } from './claude-models.ts';
import { GEMINI_TEXT, geminiThinkingConfig } from './gemini-models.ts';
import { fetchImageGuarded, readCapped } from './fetch-image.ts';
import { resolveSecret } from './secrets.ts';
import { captureException } from './sentry.ts';
import { assertTransferAllowed, isEeaEndpoint } from './residency-gate.ts';

// ── Background AI-call logger ────────────────────────────────────────────────
// Every call through generateWithGemini / generateWithClaude is automatically
// recorded in ai_call_logs and ai_usage_logs (cost + tokens). Fire-and-forget
// so a logging failure never breaks the actual AI call. Pricing tables match
// AI_PRICING in _shared/ai-logger.ts. Markup is applied as 1.5×.
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
// Lazy getter (NOT a module-load capture) so values bootstrapped into Deno.env
// inside the request handler are picked up. Used by the raw-fetch Gemini multi-image
// path (the AI SDK `google` proxy covers the single-image path separately).
const GOOGLE_API_KEY = () => Deno.env.get('GOOGLE_GENERATIVE_AI_API_KEY') || '';
/**
 * The client that writes the BILLING rows — built lazily, on first use.
 *
 * Every provider key above is already a lazy getter because a module-load `Deno.env.get` reads
 * whatever env held before the handler ran (CLAUDE.md, Secrets). This one was a module-load
 * const, and it is the worst possible place for that: a null client makes `_logTrackedCall` and
 * `_logUnitCall` return at their first line, so the call still happens, still costs money, and
 * records nothing anywhere. Unlogged spend has no symptom by construction.
 */
function _makeLogClient() {
  const url = Deno.env.get('SUPABASE_URL') || SUPABASE_URL;
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key) : null;
}
// `undefined` is "not built yet" and `null` is "built, and there were no credentials" — a single
// null would retry the lookup on every call, which is cheap but hides which of the two it is.
let _logSupabaseClient: ReturnType<typeof _makeLogClient> | undefined;
function _logClient(): ReturnType<typeof _makeLogClient> {
  if (_logSupabaseClient === undefined) _logSupabaseClient = _makeLogClient();
  return _logSupabaseClient;
}

// Prices are NOT defined here. They live in `ai_model_pricing` and are resolved through
// `resolveTokenPrice` (see _shared/ai-logger.ts) — one derivation, admin-editable, with
// the hardcoded literal in ai-logger as the only fallback.

/**
 * A provider key, resolved the way the rest of the platform resolves one: env, then
 * `platform_secrets`. Falls back to bare env when there is no service-role client to query the
 * table with, which is the only reason the ten call sites this replaces were each a ternary.
 */
async function _secret(key: string): Promise<string | null | undefined> {
  const sb = _logClient();
  if (!sb) return Deno.env.get(key);
  return (await resolveSecret(sb, key)).value;
}

async function _reportLostUsageRow(task: string, model: string, message: string): Promise<void> {
  console.error(`[ai-client] ai_usage_logs insert FAILED for ${task} (${model}): ${message}`);
  await captureException(new Error(`ai_usage_logs insert failed: ${message}`), {
    tags: { area: 'billing', operation: task },
    extra: { model },
    fingerprint: ['ai-usage-log-write-failed', task],
  });
}

/** The user can be deleted between the call and its log row; the spend is still recorded, unattributed. */
async function _insertUsageRow<E extends { code?: string; message: string }>(
  userId: string | undefined,
  insert: (userId: string | null) => PromiseLike<{ error: E | null }>,
): Promise<E | null> {
  const { error } = await insert(userId ?? null);
  if (userId && error?.code === '23503' && error.message.includes('ai_usage_logs_user_id_fkey')) {
    return (await insert(null)).error;
  }
  return error;
}

type TrackedCallOpts = {
  task: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  latencyMs: number;
  errorMessage?: string;
  userId?: string;
  workspaceId?: string;
  agentRunId?: string;
  unbilledReason?: string;
  /** Server-side web_search calls, priced per request from the `anthropic-web-search` row. */
  webSearchRequests?: number;
  moduleSlug?: string;
  metadata?: Record<string, unknown>;
};

interface TrackedPrice {
  parts: { input: number; output: number } | null;
  /** null = unpriced (a gap in ai_model_pricing), never 0. */
  rawCost: number | null;
  billedCost: number | null;
  markup: number;
  searches: number;
}

/** The ONE pricing of a token call: the usage row and a caller reading `cost` both get this. */
async function _priceTrackedCall(opts: TrackedCallOpts): Promise<TrackedPrice | null> {
  const _log = _logClient();
  if (!_log) return null;
  const cache = { read: opts.cacheReadTokens ?? 0, write: opts.cacheWriteTokens ?? 0 };
  const price = await resolveTokenPrice(_log, opts.model);
  if (!price) console.warn(`[ai-client] no price row for model "${opts.model}" — cost logged as null`);
  const parts = price ? tokenCostParts(price, opts.inputTokens, opts.outputTokens, cache) : null;
  const searches = opts.webSearchRequests ?? 0;
  const searchPrice = searches > 0 ? await resolveUnitPrice(_log, 'anthropic-web-search') : null;
  if (searches > 0 && !searchPrice) console.warn('[ai-client] no price row for "anthropic-web-search" — cost logged as null');
  const searchCost = searches > 0 ? (searchPrice ? searches * searchPrice.perUnit : null) : 0;
  const rawCost = parts && searchCost !== null ? parts.input + parts.output + searchCost : null;
  const markup = price?.markup ?? _MARKUP;
  return { parts, rawCost, billedCost: rawCost === null ? null : rawCost * markup, markup, searches };
}

async function _logTrackedCall(opts: TrackedCallOpts, pre?: TrackedPrice | null): Promise<void> {
  const _log = _logClient();
  if (!_log) return;
  try {
    const cache = { read: opts.cacheReadTokens ?? 0, write: opts.cacheWriteTokens ?? 0 };
    const priced = pre ?? await _priceTrackedCall(opts);
    if (!priced) return;
    const { parts, rawCost, billedCost, markup, searches } = priced;

    // ai_call_logs (developer-facing detail)
    await _log.from('ai_call_logs').insert({
      task: opts.task,
      model: opts.model,
      input_tokens: opts.inputTokens,
      output_tokens: opts.outputTokens,
      cost: billedCost,
      latency_ms: opts.latencyMs,
      action: opts.errorMessage ? 'fallback_to_rules' : 'use_ai_result',
      error_message: opts.errorMessage ?? null,
    });

    // ai_usage_logs (dashboard-facing)
    //
    // `ai_call_logs` above deliberately gets neither id: it has no such columns and is the
    // developer-facing latency/fallback trace, not the billing record. This is the billing record.
    const usageErr = await _insertUsageRow(opts.userId, (userId) => _log.from('ai_usage_logs').insert({
      user_id: userId,
      workspace_id: opts.workspaceId ?? null,
      agent_run_id: opts.agentRunId ?? null,
      operation_type: opts.task,
      model_name: opts.model,
      input_tokens: opts.inputTokens,
      output_tokens: opts.outputTokens,
      raw_cost_usd: rawCost,
      billed_cost_usd: billedCost,
      markup_multiplier: markup,
      // NOT NULL columns: an unpriced call says so in raw_cost_usd.
      input_cost_usd: parts ? parts.input * markup : 0,
      output_cost_usd: parts ? parts.output * markup : 0,
      unbilled_reason: opts.unbilledReason ?? null,
      module_slug: opts.moduleSlug ?? null,
      // DECLARE THE OUTCOME. `ops.silent_zero_provider` judges a provider only on rows
      // carrying `success`, and skips any row without it — correctly, since a row that
      // never claimed to succeed is not evidence that it failed. This chokepoint set it
      // nowhere, so every model call it logged was invisible to the one probe that exists
      // to notice a provider refusing all of them.
      metadata: {
        ...opts.metadata,
        ...(searches > 0 ? { web_search_requests: searches } : {}),
        success: !opts.errorMessage,
        error: opts.errorMessage ?? null,
        latency_ms: opts.latencyMs,
        cache_read_input_tokens: cache.read,
        cache_creation_input_tokens: cache.write,
      },
    }));
    if (usageErr) await _reportLostUsageRow(opts.task, opts.model, usageErr.message);
  } catch (e) {
    console.warn('[ai-client] _logTrackedCall failed (non-fatal):', e);
  }
}

/**
 * The billing record for a call that is priced PER UNIT rather than per token — every image
 * and every video this client produces (#363 `EE-2`).
 *
 * AWAITED at every call site, not fired and forgotten: the isolate is torn down once the handler
 * returns, so a pending insert is simply discarded. One insert against a call that already took
 * seconds is not a latency question, and the failure it prevents is invisible by construction.
 */
async function _logUnitCall(opts: {
  task: string;
  /** `ai_model_pricing.model_key` — must match exactly, not the display name. */
  modelKey: string;
  /** Images generated, or seconds of video. */
  units: number;
  latencyMs: number;
  errorMessage?: string;
  userId?: string;
  workspaceId?: string;
  chargedSeparately?: boolean;
}): Promise<void> {
  const _log = _logClient();
  if (!_log) return;
  try {
    const price = await resolveUnitPrice(_log, opts.modelKey);
    if (!price) {
      console.warn(`[ai-client] no per-unit price row for "${opts.modelKey}" — cost logged as null`);
    }
    // A failed call produced no units, so it costs nothing — but it still gets a row, so a
    // provider outage is visible as attempts-with-no-output rather than as silence.
    const billableUnits = opts.errorMessage ? 0 : opts.units;
    const rawCost = price ? price.perUnit * billableUnits : null;
    const markup = price?.markup ?? _MARKUP;
    const billedCost = opts.chargedSeparately ? 0 : rawCost === null ? null : rawCost * markup;

    const usageErr = await _insertUsageRow(opts.userId, (userId) => _log.from('ai_usage_logs').insert({
      user_id: userId,
      workspace_id: opts.workspaceId ?? null,
      operation_type: opts.task,
      model_name: opts.modelKey,
      input_tokens: 0,
      output_tokens: 0,
      raw_cost_usd: rawCost,
      billed_cost_usd: billedCost,
      markup_multiplier: markup,
      unbilled_reason: opts.chargedSeparately ? 'charged_separately' : null,
      input_cost_usd: 0,
      output_cost_usd: 0,
      metadata: {
        billing_type: 'per_unit',
        units: billableUnits,
        unit_label: price?.unitLabel ?? null,
        // Same key, same reason as the token path above. `error_message` was already
        // here conditionally; `success` is what the probe reads and must be present
        // either way — a key that only appears on failure is a key that never appears
        // when the provider is healthy, which is indistinguishable from silence.
        success: !opts.errorMessage,
        ...(opts.errorMessage ? { error: opts.errorMessage.slice(0, 240) } : {}),
      },
    }));
    if (usageErr) await _reportLostUsageRow(opts.task, opts.modelKey, usageErr.message);
  } catch (e) {
    console.warn('[ai-client] _logUnitCall failed (non-fatal):', e);
  }
}

// ── Provider instances ──
// Lazy: constructed on FIRST USE (not at module load) so that platform_secrets values
// bootstrapped into Deno.env inside the request handler are reflected in apiKey.
// Existing call sites (`google(modelId)`, `google.image(modelId)`, `anthropic(modelId)`,
// ...) are unchanged — the Proxy makes lazy construction invisible.

let _google: ReturnType<typeof createGoogleGenerativeAI> | null = null;
let _anthropic: ReturnType<typeof createAnthropic> | null = null;

function _ensureGoogle() {
  if (!_google) {
    _syncEnvIntoPolyfill();
    _google = createGoogleGenerativeAI({ apiKey: Deno.env.get('GOOGLE_GENERATIVE_AI_API_KEY') || '' });
  }
  return _google;
}
function _ensureAnthropic() {
  if (!_anthropic) {
    _syncEnvIntoPolyfill();
    _anthropic = createAnthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') || '' });
  }
  return _anthropic;
}

// Proxies preserve the exact existing surface: callable as `google(modelId)` AND attribute-access
// like `google.image(modelId)` / `google.video(modelId)`.
const google = new Proxy(function () {}, {
  apply: (_t, _thisArg, args) => (_ensureGoogle() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_t, prop) => (_ensureGoogle() as unknown as Record<string | symbol, unknown>)[prop],
}) as unknown as ReturnType<typeof createGoogleGenerativeAI>;

const anthropic = new Proxy(function () {}, {
  apply: (_t, _thisArg, args) => (_ensureAnthropic() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_t, prop) => (_ensureAnthropic() as unknown as Record<string | symbol, unknown>)[prop],
}) as unknown as ReturnType<typeof createAnthropic>;

// ── Default models ──
const DEFAULT_GEMINI_MODEL = GEMINI_TEXT;
const DEFAULT_CLAUDE_MODEL = CLAUDE_OPUS;

// ── Billing identity for the per-unit models ───────────────────────────────
// `generation_models.id` values, NOT the provider strings this file passes to the SDKs. They
// differ, and that is the whole reason these constants exist rather than reusing `modelId`:
// xAI's endpoint wants the slug 'grok-imagine-image-quality' — none of which is a key the
// pricing table knows.
const MAX_VIDEO_DOWNLOAD_BYTES = 48 * 1024 * 1024;

const GROK_PRICING_MODEL_ID = 'xai-aurora';

// ── Types ──
export interface AIGenerateConfig {
  /** Override default model */
  model?: string;
  /** Temperature (0-2). Default: 0.7 for text, 0.3 for structured */
  temperature?: number;
  /** Max output tokens */
  maxTokens?: number;
  /** Gemini thinking level for reasoning tasks */
  thinkingLevel?: 'none' | 'low' | 'medium' | 'high';
  /**
   * Task label written to ai_call_logs / ai_usage_logs. Used by the cost
   * dashboard to attribute spend to the originating feature (e.g.
   * 'seo_write', 'suggest_fields', 'ai_rerank'). Defaults to a generic
   * label if omitted, but callers should always pass one.
   */
  task?: string;
  /**
   * WHO the spend belongs to. Both optional, both should be passed whenever the call is made on
   * behalf of somebody.
   */
  userId?: string;
  workspaceId?: string;
  agentRunId?: string;
  unbilledReason?: string;
}

export interface AIGenerateResult<T = string> {
  /** Generated text or parsed object */
  output: T;
  /** Raw text response */
  text: string;
  /** Token usage */
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    uncachedInputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  /** Model used */
  model: string;
  /**
   * Why the model stopped. `'length'` means the output hit `maxTokens` and the text is
   * TRUNCATED — usually mid-sentence, and a truncated string is still a valid string, so a
   * caller that ignores this ships half an answer with nothing raised. Callers producing a
   * document (rather than a sentence) must check it.
   */
  finishReason?: string;
}

// ── Gemini: audio → text ──
// The recording travels as a FILE PART in the user message; Gemini is the one text model behind
// this client that accepts audio inline. The transcript is plain text, on purpose: a voice note is
// the customer's words, and the reader (a person in the inbox, or the assistant) wants them as
// said, not as a schema. Cost lands in ai_usage_logs like every other call here.
export async function transcribeAudioWithGemini(
  audio: Uint8Array,
  mediaType: string,
  config: AIGenerateConfig & {
    systemPrompt: string;
    /** The user-turn text beside the recording. Default: a bare instruction to transcribe. */
    instruction?: string;
    /** Upstream ceiling. A voice note is seconds long; a minute of silence here is a stuck call. */
    timeoutMs?: number;
  },
): Promise<AIGenerateResult<string>> {
  const modelId = config.model || DEFAULT_GEMINI_MODEL;
  const _start = Date.now();
  const task = config.task ?? 'gemini_audio_transcription';

  try {
    const result = await generateText({
      model: google(modelId),
      system: config.systemPrompt,
      messages: [{
        role: 'user',
        content: [
          { type: 'file', data: audio, mediaType },
          { type: 'text', text: config.instruction ?? 'Transcribe this recording.' },
        ],
      }],
      temperature: config.temperature ?? 0,
      maxOutputTokens: config.maxTokens ?? 2048,
      providerOptions: geminiProviderOptions(modelId, config.thinkingLevel),
      abortSignal: AbortSignal.timeout(config.timeoutMs ?? 60_000),
    });

    const usage = await result.usage;
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;

    void _logTrackedCall({
      task,
      userId: config.userId,
      workspaceId: config.workspaceId,
      model: modelId,
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.text,
      text: result.text,
      usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
      model: modelId,
    };
  } catch (err) {
    void _logTrackedCall({
      task,
      userId: config.userId,
      workspaceId: config.workspaceId,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

function geminiProviderOptions(modelId: string, level?: AIGenerateConfig['thinkingLevel']) {
  const thinkingConfig = geminiThinkingConfig(modelId, level);
  return thinkingConfig ? { google: { thinkingConfig } } : undefined;
}

// ── Gemini: Text generation ──
export async function generateWithGemini(
  prompt: string,
  config?: AIGenerateConfig & {
    systemPrompt?: string;
    images?: { data: Uint8Array; mediaType: string }[];
    timeoutMs?: number;
  },
): Promise<AIGenerateResult<string>> {
  const modelId = config?.model || DEFAULT_GEMINI_MODEL;
  const _start = Date.now();
  const images = config?.images ?? [];

  try {
    const result = await generateText({
      model: google(modelId),
      system: config?.systemPrompt,
      ...(images.length
        ? {
            messages: [{
              role: 'user' as const,
              content: [
                ...images.map((i) => ({ type: 'image' as const, image: i.data, mediaType: i.mediaType })),
                { type: 'text' as const, text: prompt },
              ],
            }],
          }
        : { prompt }),
      abortSignal: config?.timeoutMs ? AbortSignal.timeout(config.timeoutMs) : undefined,
      temperature: config?.temperature ?? 0.7,
      maxOutputTokens: config?.maxTokens ?? 4096,
      providerOptions: geminiProviderOptions(modelId, config?.thinkingLevel),
    });

    const usage = await result.usage;
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;

    // Auto-track every Gemini call (fire-and-forget)
    void _logTrackedCall({
      task: config?.task ?? 'gemini_text_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.text,
      text: result.text,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
      model: modelId,
      finishReason: await result.finishReason,
    };
  } catch (err) {
    void _logTrackedCall({
      task: config?.task ?? 'gemini_text_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ── Gemini: Structured JSON output ──
export async function generateStructuredWithGemini<T>(
  prompt: string,
  schema: ZodType<T>,
  config?: AIGenerateConfig & { systemPrompt?: string },
): Promise<AIGenerateResult<T>> {
  const modelId = config?.model || DEFAULT_GEMINI_MODEL;
  const _start = Date.now();

  try {
    const result = await generateText({
      model: google(modelId),
      system: config?.systemPrompt,
      prompt,
      temperature: config?.temperature ?? 0.3,
      maxOutputTokens: config?.maxTokens ?? 4096,
      output: Output.object({ schema }),
      providerOptions: geminiProviderOptions(modelId, config?.thinkingLevel),
    });

    const usage = await result.usage;
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;

    void _logTrackedCall({
      task: config?.task ?? 'gemini_structured_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.output as T,
      text: result.text,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
      model: modelId,
    };
  } catch (err) {
    const failure = _describeStructuredFailure(err);
    void _logTrackedCall({
      task: config?.task ?? 'gemini_structured_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      // A truncated call still burned every token it was allowed. Reporting 0/0 hid the
      // whole reason it failed — see _describeStructuredFailure.
      inputTokens: failure.inputTokens,
      outputTokens: failure.outputTokens,
      latencyMs: Date.now() - _start,
      errorMessage: failure.message,
    });
    throw failure.error;
  }
}

/** Name a structured-output failure for what it is. */
function _describeStructuredFailure(err: unknown): {
  error: unknown;
  message: string;
  inputTokens: number;
  outputTokens: number;
} {
  const e = err as {
    name?: string;
    message?: string;
    finishReason?: string;
    usage?: { inputTokens?: number; outputTokens?: number; reasoningTokens?: number };
  };

  const inputTokens = e?.usage?.inputTokens ?? 0;
  const outputTokens = e?.usage?.outputTokens ?? 0;
  const message = err instanceof Error ? err.message : String(err);

  if (e?.name === 'AI_NoObjectGeneratedError' && e?.finishReason === 'length') {
    const reasoning = e.usage?.reasoningTokens ?? 0;
    const detail =
      `Structured output hit the token cap before the object closed — raise maxTokens or lower ` +
      `thinkingLevel (reasoning ${reasoning} + text ${Math.max(outputTokens - reasoning, 0)} ` +
      `= ${outputTokens} output tokens).`;
    return { error: new Error(detail), message: detail, inputTokens, outputTokens };
  }

  return { error: err, message, inputTokens, outputTokens };
}

/** AI SDK usage → the logger's fields. The SDK's `inputTokens` INCLUDES cache reads/writes. */
function claudeUsage(usage: LanguageModelUsage | undefined) {
  const read = usage?.inputTokenDetails?.cacheReadTokens ?? 0;
  const write = usage?.inputTokenDetails?.cacheWriteTokens ?? 0;
  const total = usage?.inputTokens ?? 0;
  return {
    inputTokens: usage?.inputTokenDetails?.noCacheTokens ?? Math.max(0, total - read - write),
    outputTokens: usage?.outputTokens ?? 0,
    cacheReadTokens: read,
    cacheWriteTokens: write,
    promptTokens: total,
  };
}

function cachedSystem(system: string | undefined): SystemModelMessage | undefined {
  if (!system) return undefined;
  return { role: 'system', content: system, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } };
}

// ── Claude: Text generation ──
export async function generateWithClaude(
  prompt: string,
  config?: AIGenerateConfig & { systemPrompt?: string },
): Promise<AIGenerateResult<string>> {
  const modelId = config?.model || DEFAULT_CLAUDE_MODEL;
  const _start = Date.now();

  try {
    const result = await generateText({
      model: anthropic(modelId),
      providerOptions: aiSdkClaudeOptions(modelId),
      system: cachedSystem(config?.systemPrompt),
      prompt,
      temperature: config?.temperature ?? 0.7,
      maxOutputTokens: config?.maxTokens ?? 4096,
    });

    const u = claudeUsage(await result.usage);
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = u;

    void _logTrackedCall({
      task: config?.task ?? 'claude_text_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.text,
      text: result.text,
      usage: {
        inputTokens: u.promptTokens,
        outputTokens,
        totalTokens: u.promptTokens + outputTokens,
        uncachedInputTokens: inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
      },
      model: modelId,
      finishReason: await result.finishReason,
    };
  } catch (err) {
    void _logTrackedCall({
      task: config?.task ?? 'claude_text_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ── Claude: multi-step tool-using generation (agentic loop) ──
// Runs an agentic tool-call loop: Claude may call the provided `tools` (AI SDK `tool(...)`
// definitions), the SDK executes each and feeds the result back, repeating up to `maxSteps`
// before producing the final text. Tool execution + scoping is the caller's responsibility —
// pass tools whose filters are derived from trusted server-side identity, never from model input.
export async function generateWithClaudeTools(
  prompt: string,
  config: AIGenerateConfig & {
    systemPrompt?: string;
    // deno-lint-ignore no-explicit-any
    tools: Record<string, any>;
    maxSteps?: number;
  },
): Promise<AIGenerateResult<string>> {
  const modelId = config.model || DEFAULT_CLAUDE_MODEL;
  const _start = Date.now();

  try {
    const result = await generateText({
      model: anthropic(modelId),
      providerOptions: aiSdkClaudeOptions(modelId),
      system: cachedSystem(config.systemPrompt),
      prompt,
      temperature: config.temperature ?? 0.4,
      maxOutputTokens: config.maxTokens ?? 1024,
      tools: config.tools,
      stopWhen: stepCountIs(config.maxSteps ?? 6),
    });

    const u = claudeUsage(await result.usage);
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = u;

    void _logTrackedCall({
      task: config.task ?? 'claude_tool_generation',
      userId: config.userId,
      workspaceId: config.workspaceId,
      model: modelId,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.text,
      text: result.text,
      usage: {
        inputTokens: u.promptTokens, outputTokens, totalTokens: u.promptTokens + outputTokens,
        uncachedInputTokens: inputTokens, cacheReadTokens, cacheWriteTokens,
      },
      model: modelId,
    };
  } catch (err) {
    void _logTrackedCall({
      task: config.task ?? 'claude_tool_generation',
      userId: config.userId,
      workspaceId: config.workspaceId,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ── Claude: Structured JSON output ──
export async function generateStructuredWithClaude<T>(
  prompt: string,
  schema: ZodType<T>,
  config?: AIGenerateConfig & { systemPrompt?: string },
): Promise<AIGenerateResult<T>> {
  const modelId = config?.model || DEFAULT_CLAUDE_MODEL;
  const _start = Date.now();

  try {
    const result = await generateText({
      model: anthropic(modelId),
      providerOptions: aiSdkClaudeOptions(modelId),
      system: cachedSystem(config?.systemPrompt),
      prompt,
      temperature: config?.temperature ?? 0.3,
      maxOutputTokens: config?.maxTokens ?? 4096,
      output: Output.object({ schema }),
    });

    const u = claudeUsage(await result.usage);
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = u;

    void _logTrackedCall({
      task: config?.task ?? 'claude_structured_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      agentRunId: config?.agentRunId,
      unbilledReason: config?.unbilledReason,
      model: modelId,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      latencyMs: Date.now() - _start,
    });

    return {
      output: result.output as T,
      text: result.text,
      usage: {
        inputTokens: u.promptTokens,
        outputTokens,
        totalTokens: u.promptTokens + outputTokens,
        uncachedInputTokens: inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
      },
      model: modelId,
    };
  } catch (err) {
    void _logTrackedCall({
      task: config?.task ?? 'claude_structured_generation',
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      agentRunId: config?.agentRunId,
      unbilledReason: config?.unbilledReason,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

// ── Voyage: reranking (a trained cross-encoder, not a model reading a prompt) ─
//
// Through this file because it is the chokepoint: a raw fetch here is a provider call
// with no `ai_usage_logs` row, which is the silent-zero shape. There is no AI SDK
// provider for Voyage rerank, so the HTTP call lives here and nowhere else.

/** Default. `-lite` is the cheap tier; both are priced in `ai_model_pricing`. */
export const VOYAGE_RERANK_MODEL = 'rerank-3-lite';

export interface VoyageRerankHit {
  /** Position in the `documents` array that was sent. */
  index: number;
  /** 0-1. Comparable within one call only. */
  score: number;
}

/**
 * Score `documents` against `query`. Returns hits in the provider's order (best first).
 *
 * Verified live 2026-09-12: `rerank-3-lite`, `rerank-3`, `rerank-2.5` and `rerank-2.5-lite`
 * all answer. The published API reference still lists only the 2.5 pair — the 3 series is
 * priced and serving but undocumented there, so the model name is a parameter, not a
 * constant, and an unknown one must fail loudly rather than fall back to another model.
 */
export async function rerankWithVoyage(
  query: string,
  documents: string[],
  opts: {
    model?: string;
    topK?: number;
    task?: string;
    userId?: string;
    workspaceId?: string;
    timeoutMs?: number;
  } = {},
): Promise<VoyageRerankHit[]> {
  const model = opts.model || VOYAGE_RERANK_MODEL;
  const started = Date.now();

  const apiKey = await _secret('VOYAGE_API_KEY');
  if (!apiKey) throw new Error('VOYAGE_API_KEY is not configured — cannot rerank');

  let res: Response;
  try {
    res = await fetch('https://api.voyageai.com/v1/rerank', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        documents,
        model,
        ...(opts.topK ? { top_k: opts.topK } : {}),
        // Voyage truncates to the context limit rather than refusing. A refusal would be
        // better here, but a silently shortened document still ranks — the alternative is
        // the whole call failing on one long description.
        truncation: true,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    });
  } catch (err) {
    void _logTrackedCall({
      task: opts.task ?? 'search_rerank', model, inputTokens: 0, outputTokens: 0,
      latencyMs: Date.now() - started,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: opts.userId, workspaceId: opts.workspaceId,
    });
    throw err;
  }

  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 300);
    void _logTrackedCall({
      task: opts.task ?? 'search_rerank', model, inputTokens: 0, outputTokens: 0,
      latencyMs: Date.now() - started,
      errorMessage: `voyage rerank ${res.status}: ${body}`,
      userId: opts.userId, workspaceId: opts.workspaceId,
    });
    throw new Error(`voyage rerank ${res.status}: ${body}`);
  }

  const data = await res.json();
  // `data`, not `results` — reading the wrong key yields an empty ranking with no error,
  // which a reranker reports as "the source order was already right".
  const rows: unknown[] = Array.isArray(data?.data) ? data.data : [];

  // Billed on total_tokens, which covers the query AND every document. There is no output
  // side, so the whole cost sits on the input half.
  void _logTrackedCall({
    task: opts.task ?? 'search_rerank',
    model,
    inputTokens: Number(data?.usage?.total_tokens ?? 0) || 0,
    outputTokens: 0,
    latencyMs: Date.now() - started,
    userId: opts.userId,
    workspaceId: opts.workspaceId,
  });

  // Sorted on the score we parsed, not left in arrival order. Voyage documents the array
  // as descending and it is — but a reranker that silently rebuilt the SOURCE order would
  // still report `reranked: true`, which is the whole failure this feature exists to
  // avoid. Sorting what we actually read makes the order ours.
  return rows
    .map((row) => {
      const r = row as { index?: unknown; relevance_score?: unknown };
      return { index: Number(r?.index), score: Number(r?.relevance_score) };
    })
    .filter((h) => Number.isInteger(h.index) && Number.isFinite(h.score))
    .sort((a, b) => b.score - a.score);
}

// ── Claude: the raw Messages API, through the chokepoint ─────────────────────
/** The Messages API verbatim, with the two things a hand-rolled `fetch` keeps forgetting. */
export interface ClaudeMessagesResponse {
  id?: string;
  stop_reason?: string;
  // `input` is the provider's tool_use payload — shape is the caller's own tool schema, so
  // it is keyed-unknown rather than `unknown` (which blocks every property read) or `any`
  // (which would silently accept a typo at every call site).
  content?: Array<{ type: string; text?: string; name?: string; input?: Record<string, unknown> }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    server_tool_use?: { web_search_requests?: number };
  };
  /** Added by this client, not the API: the usage row's own pricing. Absent when `costLoggedByCaller`. */
  cost?: { rawUsd: number | null; billedUsd: number | null };
}

export const SCHEMA_ENFORCEMENT_FAILED = 'schema_enforcement_failed';

/** A non-2xx from the Messages API; `body` is the provider's full error text. */
export class ClaudeHttpError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(message: string, status: number, body: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

type ClaudeMessagesConfig = Parameters<typeof callClaudeMessagesOnce>[1];

/** Models after 5.5 can stop with `schema_enforcement_failed`: never parse it; retry once, then fail. */
export async function callClaudeMessages(
  body: Parameters<typeof callClaudeMessagesOnce>[0],
  config: ClaudeMessagesConfig,
): Promise<ClaudeMessagesResponse> {
  const first = await callClaudeMessagesOnce(body, config);
  if (first.stop_reason !== SCHEMA_ENFORCEMENT_FAILED) return first;
  const second = await callClaudeMessagesOnce(body, config);
  if (second.stop_reason !== SCHEMA_ENFORCEMENT_FAILED) return second;
  throw new Error(`anthropic ${SCHEMA_ENFORCEMENT_FAILED} twice for task ${config.task}: the reply does not match its schema`);
}

async function callClaudeMessagesOnce(
  body: Record<string, unknown> & { model?: string; max_tokens: number },
  config: {
    task: string;
    userId?: string;
    workspaceId?: string | null;
    /** Default 60s. The old sites ranged 20–120s; pass the one that site used. */
    timeoutMs?: number;
    /**
     * Set ONLY when this call's tokens are already booked in another ledger, and name it in a
     * comment at the call site. `agent-chat` books its turns — including the next-steps garnish —
     * into `agent_usage_logs` via `log_agent_usage`, which ALSO debits credits. AIPerformanceTab
     * reads both tables, so a second row here would count the same tokens twice, which is the
     * two-derivations-of-one-money-quantity shape in a new costume.
     */
    costLoggedByCaller?: boolean;
    unbilledReason?: string;
    moduleSlug?: string;
    /** The background-agent run this call belongs to: its cost shows on that run. */
    agentRunId?: string;
    /** Subject ids for the usage row (`catalog_id`, `property_id`, ...); never a cost or a token count. */
    metadata?: Record<string, unknown>;
    /**
     * Extra request headers, for the beta opt-ins the Messages API gates behind one —
     * `{'anthropic-beta': 'web-search-2025-03-05'}` for the server-side web_search tool, which is
     * why flow-engine had its own fetch. Never put the API key here; it is resolved above.
     */
    headers?: Record<string, string>;
  },
): Promise<ClaudeMessagesResponse> {
  const modelId = String(body.model || DEFAULT_CLAUDE_MODEL);
  const _start = Date.now();
  const fail = (message: string, http?: { status: number; body: string }): never => {
    const error = http ? new ClaudeHttpError(message, http.status, http.body) : new Error(message);
    if (config.costLoggedByCaller) throw error;
    void _logTrackedCall({
      task: config.task,
      userId: config.userId,
      workspaceId: config.workspaceId ?? undefined,
      unbilledReason: config.unbilledReason,
      model: modelId,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: message,
    });
    throw error;
  };

  // env first, platform_secrets second — the shared resolver, never a bare Deno.env.get.
  const apiKey = await _secret('ANTHROPIC_API_KEY');
  if (!apiKey) fail('ANTHROPIC_API_KEY unresolved (env and platform_secrets)');

  let res: Response;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.headers ?? {}),
        // After the spread, so a caller cannot accidentally override either.
        'x-api-key': apiKey!,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(markStablePrefix(shapeClaudeRequest({ ...body, model: modelId }))),
      signal: AbortSignal.timeout(config.timeoutMs ?? 60_000),
    });
  } catch (e) {
    return fail(`anthropic request failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return fail(`anthropic ${res.status}: ${detail.slice(0, 300)}`, { status: res.status, body: detail });
  }

  const response = await res.json() as ClaudeMessagesResponse;
  if (config.costLoggedByCaller) return response;
  const tracked: TrackedCallOpts = {
    task: config.task,
    userId: config.userId,
    workspaceId: config.workspaceId ?? undefined,
    unbilledReason: config.unbilledReason,
    model: modelId,
    inputTokens: Number(response.usage?.input_tokens ?? 0),
    outputTokens: Number(response.usage?.output_tokens ?? 0),
    cacheReadTokens: Number(response.usage?.cache_read_input_tokens ?? 0),
    cacheWriteTokens: Number(response.usage?.cache_creation_input_tokens ?? 0),
    latencyMs: Date.now() - _start,
    errorMessage: response.stop_reason === SCHEMA_ENFORCEMENT_FAILED ? SCHEMA_ENFORCEMENT_FAILED : undefined,
    webSearchRequests: Number(response.usage?.server_tool_use?.web_search_requests ?? 0),
    moduleSlug: config.moduleSlug,
    agentRunId: config.agentRunId,
    metadata: config.metadata,
  };
  const priced = await _priceTrackedCall(tracked).catch(() => null);
  void _logTrackedCall(tracked, priced);
  response.cost = { rawUsd: priced?.rawCost ?? null, billedUsd: priced?.billedCost ?? null };
  return response;
}

// ── Gemini: Image generation + editing ──
// GA image model (Nano Banana 3). The `-preview` aliases were deprecated
// and shut down; the GA ids use the identical generateContent API.
export type GeminiImageModel = 'gemini-nano-banana-3';
/**
 * The output shapes the image models accept. Declared ONCE as values: `nearestAspectRatio`
 * (_shared/image-dimensions.ts) is handed this list to match a source photo against, rather than
 * restating the set and drifting from it.
 */
export const IMAGE_ASPECT_RATIOS = [
  '1:1', '16:9', '3:2', '4:3', '9:16', '3:4', '4:5', '5:4', '21:9', '2:3',
] as const;
export type ImageAspectRatio = typeof IMAGE_ASPECT_RATIOS[number];

export interface GeminiImageResult {
  base64: string;
  mimeType: string;
  model: GeminiImageModel;
}

/** Attribution + task label for the per-unit (image/video) billing rows. Same contract as
 *  `AIGenerateConfig` — null means "no owner", never "we had one and did not pass it". */
export interface UnitBillingConfig {
  task?: string;
  userId?: string;
  workspaceId?: string;
  /** false when the caller writes its own success row; a failure is always logged here. */
  logUsage?: boolean;
  /** The user's price is on another row: record what we paid and bill nothing here. */
  chargedSeparately?: boolean;
}

export async function generateImageWithGemini(
  prompt: string | { text: string; images: (Uint8Array | string)[] },
  config?: UnitBillingConfig & {
    model?: GeminiImageModel;
    aspectRatio?: ImageAspectRatio;
    /** What each image is, in order. Default: style reference, then room. */
    imageLabels?: string[];
  },
): Promise<GeminiImageResult> {
  const modelId: GeminiImageModel = config?.model ?? 'gemini-nano-banana-3';
  const _start = Date.now();

  // Any prompt with images must go through the raw Gemini generateContent API.
  // The Vercel AI SDK generateImage() is text-to-image only — it does not support
  // passing source images for editing and will silently ignore them, regenerating
  // the room from scratch (causing positions to change). Route ALL image-containing
  // prompts through generateMultiImageWithGemini which uses responseModalities correctly.
  if (typeof prompt === 'object' && prompt.images.length >= 1) {
    // `...config` FIRST: spreading it after `model` lets a caller who passes an explicit
    // `model: undefined` overwrite the resolved id with undefined.
    return generateMultiImageWithGemini(prompt, { ...config, model: modelId });
  }

  try {
    const { image } = await generateImage({
      model: google.image(modelId),
      prompt: prompt as any,
      aspectRatio: config?.aspectRatio ?? '16:9',
    });

    if (config?.logUsage !== false) await _logUnitCall({
      task: config?.task ?? 'gemini_image_generation',
      modelKey: modelId,
      units: 1,
      latencyMs: Date.now() - _start,
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });

    return {
      base64: image.base64,
      mimeType: image.mediaType ?? 'image/png',
      model: modelId,
    };
  } catch (err) {
    await _logUnitCall({
      task: config?.task ?? 'gemini_image_generation',
      modelKey: modelId,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });
    throw err;
  }
}

/**
 * Multi-image generation via Gemini's generateContent API with IMAGE response modality.
 * Used when two or more reference images are needed (e.g. dual-reference Copy Style).
 *
 * Sends all images as ordered content parts — the text prompt can reference them by
 * position ("IMAGE 1", "IMAGE 2"). Gemini processes them in the order provided.
 */
async function generateMultiImageWithGemini(
  prompt: { text: string; images: (Uint8Array | string)[] },
  config: UnitBillingConfig & { model: GeminiImageModel; aspectRatio?: ImageAspectRatio; imageLabels?: string[] },
): Promise<GeminiImageResult> {
  if (!GOOGLE_API_KEY()) throw new Error('GOOGLE_GENERATIVE_AI_API_KEY not set');
  const _start = Date.now();

  /** Safe base64 encoder that doesn't blow the call stack on large Uint8Arrays */
  const toBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  /** Convert any image input to an inlineData part */
  const toInlinePart = async (img: Uint8Array | string): Promise<any> => {
    if (img instanceof Uint8Array) {
      return { inlineData: { mimeType: 'image/jpeg', data: toBase64(img) } };
    }
    if (img.startsWith('data:')) {
      const commaIdx = img.indexOf(',');
      const mimeType = img.slice(5, img.indexOf(';'));
      const base64 = img.slice(commaIdx + 1);
      return { inlineData: { mimeType, data: base64 } };
    }
    // URL — fetch and inline, through the shared SSRF guard (invariant 7, #363 `EE-4`).
    // These URLs arrive from tool calls and stored product/moodboard rows, so this runtime
    // resolves and fetches a URL on somebody else's say-so. The bare `fetch(img)` this
    // replaces followed redirects, so a public URL could 302 to 169.254.169.254, and read
    // the whole body with `arrayBuffer()` before anything looked at its size.
    const { bytes, mimeType } = await fetchImageGuarded(img);
    return { inlineData: { mimeType, data: toBase64(bytes) } };
  };

  // Build content parts with explicit labels before each image so Gemini knows
  // exactly which is the layout donor and which is the design donor.
  // Structure: label → image → [label → image] → instruction text
  const isSingleImage = prompt.images.length === 1;
  const IMAGE_LABELS = config.imageLabels ?? (isSingleImage
    ? [
        'ROOM TO EDIT (this is the room photo you are editing — all fixture positions, walls, doors, windows stay exactly where they are):',
      ]
    : [
        'STYLE REFERENCE IMAGE (first image — mood board only, extract colors/materials/finishes, ignore its spatial layout entirely):',
        'ROOM TO EDIT (second image — this is the room you are editing, all positions and fixtures stay exactly where they are):',
      ]);

  const parts: any[] = [];
  for (let i = 0; i < prompt.images.length; i++) {
    parts.push({ text: IMAGE_LABELS[i] ?? `IMAGE ${i + 1}:` });
    parts.push(await toInlinePart(prompt.images[i]));
  }
  // Instruction comes last so Gemini processes both images before reading the task
  parts.push({ text: prompt.text });

  // The requested aspect ratio has to actually be SENT. This function accepted `config` from
  // every caller, was typed for it, and never forwarded the ratio to Google — so the shape of an
  // EDIT was whatever the model felt like, and a 4:5 room photo came back 16:9, re-cropped. The
  // text-to-image path above has always passed it; the image path (i.e. every edit) had not.
  const post = (withImageConfig: boolean) => fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent?key=${GOOGLE_API_KEY()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
          ...(withImageConfig && config.aspectRatio ? { imageConfig: { aspectRatio: config.aspectRatio } } : {}),
        },
      }),
    },
  );

  let response = await post(true);
  if (response.status === 400 && config.aspectRatio) {
    // `generationConfig.imageConfig` is model-dependent and Google rejects an unknown field with
    // 400 INVALID_ARGUMENT, so a model that does not take it would fail EVERY generation. Retry
    // once without it: a free-shaped image is a defect, a dead image pipeline is an outage.
    //
    // ONLY on a 400, and only when we sent the field. A 429 or a 503 is the upstream having a
    // bad minute — retrying those without the pin would quietly re-create the wrong-crop bug
    // this argument exists to fix, and double the upload doing it.
    const firstErr = await response.text().catch(() => '');
    console.warn('[ai-client] gemini multi-image rejected imageConfig, retrying without it:', firstErr.slice(0, 300));
    response = await post(false);
  }

  if (!response.ok) {
    const err = await response.text();
    await _logUnitCall({
      task: config.task ?? 'gemini_image_generation',
      modelKey: config.model,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: `HTTP ${response.status}`,
      userId: config.userId,
      workspaceId: config.workspaceId,
      chargedSeparately: config.chargedSeparately,
    });
    console.error('[ai-client] gemini multi-image failed:', response.status, err.slice(0, 500));
    throw new Error(response.status === 402
      ? 'The image service has run out of credit.'
      : response.status === 429 || response.status >= 500
        ? 'The image service is busy right now. Try again in a minute.'
        : `The image service refused this picture (error ${response.status}).`);
  }

  const result = await response.json();
  const imagePart = result.candidates?.[0]?.content?.parts?.find(
    (p: any) => p.inlineData?.mimeType?.startsWith('image/'),
  );

  if (!imagePart?.inlineData) {
    // Say WHY. A 200 with no image part is almost never "the model had nothing to
    // say" — it is a refusal, and the reason is in finishReason. IMAGE_RECITATION
    // (output too close to memorised training data) is the common one and it is
    // deterministic per prompt: measured 0 images in 13 attempts for a flat,
    // repeating fabric macro, on both flash and pro, with and without a source
    // image. Retrying does not help; the prompt has to change.
    const cand = result.candidates?.[0];
    const reason = cand?.finishReason ?? 'unknown';
    const blocked = result.promptFeedback?.blockReason;
    await _logUnitCall({
      task: config.task ?? 'gemini_image_generation',
      modelKey: config.model,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: `no image (${reason})`,
      userId: config.userId,
      workspaceId: config.workspaceId,
      chargedSeparately: config.chargedSeparately,
    });
    throw new Error(
      `Gemini multi-image: no image in response (finishReason=${reason}` +
      `${blocked ? `, blockReason=${blocked}` : ''})` +
      (reason === 'IMAGE_RECITATION'
        ? ' — the model refused as too close to training data. Generic, flat, repeating subjects (plain material swatches) trigger this reliably; make the prompt more specific or use a different provider.'
        : ''),
    );
  }

  if (config.logUsage !== false) await _logUnitCall({
    task: config.task ?? 'gemini_image_generation',
    modelKey: config.model,
    units: 1,
    latencyMs: Date.now() - _start,
    userId: config.userId,
    workspaceId: config.workspaceId,
    chargedSeparately: config.chargedSeparately,
  });

  return {
    base64: imagePart.inlineData.data,
    mimeType: imagePart.inlineData.mimeType,
    model: config.model,
  };
}

// ── Wan3.0 (Alibaba) ───────────────────────────────────────────────────────
const WAN_MODEL_ID = 'wan3.0-video';

export type WanResolution = '480P' | '720P' | '1080P';

/** `ai_model_pricing.model_key` per tier — the rate differs 4x across them. */
const WAN_PRICING_MODEL_ID: Record<WanResolution, string> = {
  '480P': 'wan-3.0-480p',
  '720P': 'wan-3.0-720p',
  '1080P': 'wan-3.0-1080p',
};

/**
 * The AI SDK takes `resolution` as `{width}x{height}` and the provider maps it back onto
 * DashScope's tier string. These three are in its table; an unmapped size is forwarded
 * verbatim and rejected. Orientation rides on `ratio`, so one landscape size per tier.
 */
const WAN_RESOLUTION_SIZE: Record<WanResolution, string> = {
  '480P': '832x480',
  '720P': '1280x720',
  '1080P': '1920x1080',
};

export interface WanVideoResult {
  /** Raw bytes — the SDK downloads the finished clip. 30s of 1080p is large; do not base64 it. */
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  durationSeconds: number;
  resolution: WanResolution;
  hasAudio: boolean;
  /** References supplied alongside a frame image, which wan3 will not accept together. */
  referencesDropped: number;
}

export interface WanReference {
  /** One of image | video | audio. wan3 takes at most 5 reference items in total. */
  kind: 'image' | 'video' | 'audio';
  url: string;
}

export async function generateVideoWithWan(
  prompt: string,
  config?: UnitBillingConfig & {
    /** First frame. Wan can run text-only, but every caller here is image-to-video. */
    imageUrl?: string;
    /** Optional last-frame guidance. Requires a first frame. */
    lastFrameUrl?: string;
    /** References — used ONLY when no frame image is given. Max 5 items. */
    references?: WanReference[];
    /** 2-30. Clamped by the caller, which is where the credit price is decided. */
    durationSeconds?: number;
    resolution?: WanResolution;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    /** Wan scores the clip in the same pass. Default true — a silent reel is the bug. */
    generateAudio?: boolean;
    pollTimeoutMs?: number;
  },
): Promise<WanVideoResult> {
  const _start = Date.now();
  const resolution = config?.resolution ?? '720P';
  const seconds = Math.max(2, Math.min(30, Math.round(config?.durationSeconds ?? 5)));
  const modelKey = WAN_PRICING_MODEL_ID[resolution];
  const withAudio = config?.generateAudio ?? true;

  // Lazy, and via resolveSecret: `Deno.env.set` is a no-op on Supabase edge, so a
  // module-load capture reads undefined and an admin-configured key is never seen.
  // The provider would read ALIBABA_API_KEY from process.env on its own; the key is
  // passed explicitly so the platform keeps ONE secret name for this vendor.
  const apiKey = await _secret('DASHSCOPE_API_KEY');
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured — cannot generate with Wan3.0');
  }

  // Same endpoint question as the research path: Singapore unless pointed at the
  // Frankfurt EU scope. The SDK reads `baseURL`/`videoBaseURL`; both default to
  // dashscope-intl, which was verified rather than assumed — a default of
  // dashscope.aliyuncs.com (Beijing) would have made residency worse as a silent
  // side-effect of adopting the provider.
  const videoBase = await _secret('DASHSCOPE_BASE_URL');

  // A video prompt is far less exposed than a research query — it describes a room,
  // not a customer — but it is still free text a user typed, so it gets the same
  // floor. The image itself is not inspected: that is what invariant 9b's
  // `assertEditableSource` is for, on the paths that edit user-supplied images.
  const verdict = assertTransferAllowed([prompt], {
    destinationIsEea: isEeaEndpoint(videoBase),
    providerLabel: 'Wan3.0 (Alibaba)',
  });
  if (!verdict.allowed) {
    throw new Error(verdict.message ?? 'Blocked: personal data may not leave the EEA.');
  }

  const alibaba = createAlibaba({
    apiKey,
    ...(videoBase ? { baseURL: videoBase, videoBaseURL: videoBase } : {}),
  });

  const refs = (config?.references ?? []).slice(0, 5);
  const usesFrame = Boolean(config?.imageUrl);
  const referencesDropped = usesFrame ? refs.length : 0;
  if (referencesDropped > 0) {
    console.warn(
      `[ai-client] Wan3.0: ${referencesDropped} reference(s) ignored — wan3 will not accept ` +
      'reference media together with a first/last frame. Drop the source image to use them.',
    );
  }

  // Built explicitly rather than left to the provider's automatic mapping, because the
  // roles are the whole point: DashScope treats a `reference_image` and a `first_frame`
  // as different instructions, and the automatic path cannot know which one we meant.
  const media: Array<{ type: string; url: string }> = usesFrame
    ? [
        { type: 'first_frame', url: config!.imageUrl! },
        ...(config?.lastFrameUrl ? [{ type: 'last_frame', url: config.lastFrameUrl }] : []),
      ]
    : refs.map((r) => ({
        type: r.kind === 'video'
          ? 'reference_video'
          : r.kind === 'audio' ? 'reference_audio' : 'reference_image',
        url: r.url,
      }));

  try {
    const { video } = await generateVideo({
      model: alibaba.video(WAN_MODEL_ID),
      prompt,
      duration: seconds,
      resolution: WAN_RESOLUTION_SIZE[resolution],
      generateAudio: withAudio,
      providerOptions: {
        alibaba: {
          ratio: config?.aspectRatio ?? '16:9',
          // Sold output, not a demo.
          watermark: false,
          ...(media.length ? { media } : {}),
        },
      },
      pollTimeoutMs: config?.pollTimeoutMs ?? 600_000,
    } as any);

    const bytes: Uint8Array = (video as any).uint8Array;
    if (!bytes?.length) throw new Error('Wan3.0 returned an empty video');

    // Billed on the seconds we ASKED for. DashScope charges for the produced clip, and a
    // partial result we then reject is still a clip they rendered.
    if (config?.logUsage !== false) await _logUnitCall({
      task: config?.task ?? 'wan_video_generation',
      modelKey,
      units: seconds,
      latencyMs: Date.now() - _start,
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });

    return {
      bytes,
      mimeType: (video as any).mediaType ?? 'video/mp4',
      model: WAN_MODEL_ID,
      durationSeconds: seconds,
      resolution,
      hasAudio: withAudio,
      referencesDropped,
    };
  } catch (err) {
    // Always logged, even when the caller owns the success row — see the Seedance note.
    await _logUnitCall({
      task: config?.task ?? 'wan_video_generation',
      modelKey,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });
    throw err;
  }
}

// ── Gemini Omni 1.2 Flash (Google) ─────────────────────────────────────────
// Google's only video model on the Gemini API (every Veo id is shut down). Raw REST because
// it lives on the Interactions API, not the predictLongRunning shape the AI SDK's video() speaks.
const GEMINI_OMNI_MODEL_ID = 'gemini-omni-1.2-flash';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const GEMINI_OMNI_RESOLUTION = '1080p';
const GEMINI_OMNI_PRICING_KEY = 'gemini-omni-1.2-flash-1080p';

export interface GeminiOmniVideoResult {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  durationSeconds: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export async function generateVideoWithGeminiOmni(
  prompt: string,
  config?: UnitBillingConfig & {
    /** First frame, for image-to-video. Omit for text-to-video. */
    imageUrl?: string;
    durationSeconds?: number;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    timeoutMs?: number;
  },
): Promise<GeminiOmniVideoResult> {
  const _start = Date.now();
  const seconds = Math.max(3, Math.min(15, Math.round(config?.durationSeconds ?? 10)));
  const timeoutMs = config?.timeoutMs ?? 300_000;

  const apiKey = await _secret('GOOGLE_GENERATIVE_AI_API_KEY');
  if (!apiKey) {
    throw new Error('GOOGLE_GENERATIVE_AI_API_KEY is not configured — cannot generate with Gemini Omni');
  }

  const verdict = assertTransferAllowed([prompt], {
    destinationIsEea: false,
    providerLabel: 'Gemini Omni 1.2 Flash (Google)',
  });
  if (!verdict.allowed) {
    throw new Error(verdict.message ?? 'Blocked: personal data may not leave the EEA.');
  }

  const logOmni = (units: number, errorMessage?: string) => _logUnitCall({
    task: config?.task ?? 'gemini_omni_video_generation',
    modelKey: GEMINI_OMNI_PRICING_KEY,
    units,
    latencyMs: Date.now() - _start,
    ...(errorMessage ? { errorMessage } : {}),
    userId: config?.userId,
    workspaceId: config?.workspaceId,
    chargedSeparately: config?.chargedSeparately,
  });

  try {
    const input: Array<Record<string, unknown>> = [];
    if (config?.imageUrl) {
      const { bytes, mimeType } = await fetchImageGuarded(config.imageUrl);
      input.push({ type: 'image', data: bytesToBase64(bytes), mime_type: mimeType });
    }
    input.push({ type: 'text', text: prompt });

    const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };
    const res = await fetch(`${GEMINI_API_BASE}/interactions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: GEMINI_OMNI_MODEL_ID,
        input,
        response_format: {
          type: 'video',
          // Omni has no 1:1; a square request is rendered landscape rather than refused.
          aspect_ratio: config?.aspectRatio === '9:16' ? '9:16' : '16:9',
          resolution: GEMINI_OMNI_RESOLUTION,
          duration: `${seconds}s`,
          delivery: 'uri',
        },
        background: false,
        // Google refuses delivery:'uri' without it, and inline delivery stops at 4MB.
        store: true,
        stream: false,
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini Omni failed (${res.status}): ${(await res.text()).slice(0, 500)}`);
    }
    const body = await res.json();
    if (body?.status && body.status !== 'completed') {
      throw new Error(`Gemini Omni interaction ended '${body.status}'`);
    }
    const video = (body?.steps ?? [])
      .filter((st: { type?: string }) => st?.type === 'model_output')
      .flatMap((st: { content?: unknown[] }) => st.content ?? [])
      .find((c: { type?: string }) => c?.type === 'video') as
        { data?: string; uri?: string; mime_type?: string } | undefined;
    if (!video?.data && !video?.uri) throw new Error('Gemini Omni returned no video');

    let bytes: Uint8Array;
    if (video.data) {
      bytes = Uint8Array.from(atob(video.data), (c) => c.charCodeAt(0));
    } else {
      // URI delivery: the file is ACTIVE only once processing ends, then downloaded by id.
      const fileId = /files\/([^/:?]+)/.exec(video.uri!)?.[1];
      if (!fileId) throw new Error('Gemini Omni returned an unrecognised video uri');
      const deadline = _start + timeoutMs;
      for (;;) {
        const f = await fetch(`${GEMINI_API_BASE}/files/${fileId}`, { headers });
        if (!f.ok) throw new Error(`Gemini Omni file lookup failed (${f.status})`);
        const state = (await f.json())?.state;
        if (state === 'ACTIVE') break;
        if (state === 'FAILED') throw new Error('Gemini Omni video file FAILED');
        if (Date.now() > deadline) throw new Error('Gemini Omni video file did not become ACTIVE in time');
        await new Promise((r) => setTimeout(r, 2000));
      }
      const dl = await fetch(`${GEMINI_API_BASE}/files/${fileId}:download?alt=media`, { headers });
      if (!dl.ok) throw new Error(`Gemini Omni download failed (${dl.status})`);
      bytes = await readCapped(dl, MAX_VIDEO_DOWNLOAD_BYTES);
    }
    if (!bytes.length) throw new Error('Gemini Omni returned an empty video');

    if (config?.logUsage !== false) await logOmni(seconds);

    return {
      bytes,
      mimeType: video.mime_type ?? 'video/mp4',
      model: GEMINI_OMNI_MODEL_ID,
      durationSeconds: seconds,
    };
  } catch (err) {
    await logOmni(0, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

// ── Seedance 2.5 (ByteDance, via BytePlus ModelArk) ────────────────────────
const SEEDANCE_BASE_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3';
const SEEDANCE_MODEL_ID = 'dreamina-seedance-2-5-260628';

export type SeedanceResolution = '480P' | '720P';

/**
 * `ai_model_pricing.model_key` per tier. Ark bills Seedance by TOKEN, not by second:
 * tokens = width x height x fps x seconds / 1024, at $10.70/M with no video input. At 24fps
 * that is $0.104/s for 480p and $0.231/s for 720p — which is what the per-second rows hold,
 * because every other video model in this platform is priced per second and one odd unit
 * would break `logVideoUsage`'s `units = duration` contract at every call site.
 */
const SEEDANCE_PRICING_MODEL_ID: Record<SeedanceResolution, string> = {
  '480P': 'seedance-2.5-480p',
  '720P': 'seedance-2.5-720p',
};

/**
 * The AI SDK takes `resolution` as `{width}x{height}` and the ByteDance provider maps it
 * back onto Ark's tier string through its own table. These two sizes are IN that table;
 * an unmapped size is forwarded verbatim and Ark rejects it. Orientation is carried by
 * `ratio`, so one landscape size per tier is enough.
 */
const SEEDANCE_RESOLUTION_SIZE: Record<SeedanceResolution, string> = {
  '480P': '864x480',
  '720P': '1280x720',
};

export interface SeedanceVideoResult {
  /** Raw bytes. 30s of 720p is ~20 MB — base64 would carry a third more for no reason. */
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  durationSeconds: number;
  resolution: SeedanceResolution;
  hasAudio: boolean;
}

export async function generateVideoWithSeedance(
  prompt: string,
  config?: UnitBillingConfig & {
    /** First frame. */
    imageUrl?: string;
    /** Optional last-frame guidance — Ark tags it `role: 'last_frame'`. */
    lastFrameUrl?: string;
    /** Extra images held consistent across the clip (`role: 'reference_image'`). */
    referenceUrls?: string[];
    /** 4-30. Clamped here AND by the caller, which is where the credit price is decided. */
    durationSeconds?: number;
    resolution?: SeedanceResolution;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    /** Seedance scores the clip in the same pass. Default true — a silent reel is the bug. */
    generateAudio?: boolean;
    pollTimeoutMs?: number;
  },
): Promise<SeedanceVideoResult> {
  const _start = Date.now();
  const resolution = config?.resolution ?? '720P';
  const seconds = Math.max(4, Math.min(30, Math.round(config?.durationSeconds ?? 5)));
  const modelKey = SEEDANCE_PRICING_MODEL_ID[resolution];
  const withAudio = config?.generateAudio ?? true;

  // Lazy, and via resolveSecret for the same reason Wan is: `Deno.env.set` is a no-op on
  // Supabase edge, so a module-load capture reads undefined and an admin-configured key is
  // never seen. Fails BEFORE the provider call, so an unset key costs nothing.
  const apiKey = await _secret('ARK_API_KEY');
  if (!apiKey) {
    throw new Error('ARK_API_KEY is not configured — cannot generate with Seedance 2.5');
  }

  // The same floor Wan applies to the same kind of input. A video prompt is free text a user
  // typed, and SEEDANCE_BASE_URL is BytePlus Singapore — hardcoded, so unlike Wan there is no
  // configuration under which this destination is inside the EEA. Wan blocked a prompt carrying
  // an email/IBAN/phone and this path sent it; identical data, two different answers.
  const seedanceVerdict = assertTransferAllowed([prompt], {
    destinationIsEea: false,
    providerLabel: 'Seedance 2.5 (BytePlus, Singapore)',
  });
  if (!seedanceVerdict.allowed) {
    throw new Error(seedanceVerdict.message ?? 'Blocked: personal data may not leave the EEA.');
  }

  const bytedance = createByteDance({ apiKey, baseURL: SEEDANCE_BASE_URL });

  // Ark accepts a public URL verbatim (the SDK only data-URI-encodes bytes), so the source
  // image is passed as a URL and never pulled into this function's memory.
  const visionPrompt: any = config?.imageUrl
    ? { image: config.imageUrl, text: prompt }
    : prompt;

  try {
    const { video } = await generateVideo({
      model: bytedance.video(SEEDANCE_MODEL_ID),
      prompt: visionPrompt,
      duration: seconds,
      resolution: SEEDANCE_RESOLUTION_SIZE[resolution],
      aspectRatio: config?.aspectRatio ?? '16:9',
      generateAudio: withAudio,
      providerOptions: {
        bytedance: {
          // Ark takes these as plain URLs with a role attached, which is the whole
          // reason they are provider options rather than `inputReferences`: the generic
          // path would data-URI every one of them into the request body.
          ...(config?.lastFrameUrl ? { lastFrameImage: config.lastFrameUrl } : {}),
          ...(config?.referenceUrls?.length
            ? { referenceImages: config.referenceUrls.slice(0, 10) }
            : {}),
          // A watermarked clip is not a deliverable — this is sold output, not a demo.
          watermark: false,
        },
      },
      pollTimeoutMs: config?.pollTimeoutMs ?? 600_000,
    } as any);

    const bytes: Uint8Array = (video as any).uint8Array;
    if (!bytes?.length) throw new Error('Seedance returned an empty video');

    // Billed on the seconds we ASKED for: Ark charges for the clip it rendered, and a
    // partial result we then reject is still a clip they rendered.
    if (config?.logUsage !== false) await _logUnitCall({
      task: config?.task ?? 'seedance_video_generation',
      modelKey,
      units: seconds,
      latencyMs: Date.now() - _start,
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });

    return {
      bytes,
      mimeType: (video as any).mediaType ?? 'video/mp4',
      model: SEEDANCE_MODEL_ID,
      durationSeconds: seconds,
      resolution,
      hasAudio: withAudio,
    };
  } catch (err) {
    // A FAILURE is always logged, even when the caller owns the success row: the caller
    // refunds and returns, so a provider outage would otherwise leave no trace at all.
    await _logUnitCall({
      task: config?.task ?? 'seedance_video_generation',
      modelKey,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });
    throw err;
  }
}

// ── Luma Ray3.2 (video) ────────────────────────────────────────────────────
const LUMA_BASE_URL = 'https://agents.lumalabs.ai/v1';
const LUMA_MODEL_ID = 'ray-3.2';

export type RayResolution = '720p' | '1080p';

/** `ai_model_pricing.model_key` per tier — the rate differs 4x across them. */
const RAY_PRICING_MODEL_ID: Record<RayResolution, string> = {
  '720p': 'ray-3.2-720p',
  '1080p': 'ray-3.2-1080p',
};

export interface RayVideoResult {
  /** Presigned Luma URL, valid ~1 hour. Callers re-host it through the SSRF guard. */
  url: string;
  mimeType: string;
  model: string;
  durationSeconds: number;
  resolution: RayResolution;
}

export async function generateVideoWithRay(
  prompt: string,
  config?: UnitBillingConfig & {
    /** First frame (`video.start_frame`). Omit for text-to-video. */
    imageUrl?: string;
    /** Last frame (`video.end_frame`) — Ray interpolates between the two. */
    lastFrameUrl?: string;
    /** 5 or 10. Clamped here; 10 is the longest duration Luma publishes a price for. */
    durationSeconds?: number;
    resolution?: RayResolution;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    pollTimeoutMs?: number;
  },
): Promise<RayVideoResult> {
  const _start = Date.now();
  const resolution = config?.resolution ?? '720p';
  // 5 or 10 and nothing between: those are the two durations on the rate card, and a
  // duration we cannot price is a duration we cannot sell.
  const seconds = (config?.durationSeconds ?? 5) > 7 ? 10 : 5;
  const modelKey = RAY_PRICING_MODEL_ID[resolution];

  const apiKey = await _secret('LUMA_API_KEY');
  if (!apiKey) {
    throw new Error('LUMA_API_KEY is not configured — cannot generate with Ray3.2');
  }

  // `ImageRef` is `{ url }` OR `{ data, media_type }`, never both — the shape the
  // official `luma-agents` SDK declares. URLs are passed through, so the source frame
  // never lands in this isolate's memory.
  const video: Record<string, unknown> = {
    resolution,
    duration: `${seconds}s`,
  };
  if (config?.imageUrl) video.start_frame = { url: config.imageUrl };
  if (config?.lastFrameUrl) video.end_frame = { url: config.lastFrameUrl };

  try {
    const submit = await fetch(`${LUMA_BASE_URL}/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: LUMA_MODEL_ID,
        type: 'video',
        prompt,
        aspect_ratio: config?.aspectRatio ?? '16:9',
        video,
      }),
    });
    if (!submit.ok) {
      throw new Error(`Luma submit ${submit.status}: ${(await submit.text()).slice(0, 300)}`);
    }
    const generationId = (await submit.json())?.id;
    if (!generationId) throw new Error('Luma returned no generation id');

    const deadline = Date.now() + (config?.pollTimeoutMs ?? 600_000);
    for (;;) {
      if (Date.now() > deadline) throw new Error(`Luma generation ${generationId} timed out`);
      await new Promise((r) => setTimeout(r, 3_000));
      const poll = await fetch(`${LUMA_BASE_URL}/generations/${generationId}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!poll.ok) {
        throw new Error(`Luma poll ${poll.status}: ${(await poll.text()).slice(0, 300)}`);
      }
      const body = await poll.json();
      const state = body?.state;
      if (state === 'completed') {
        const url = body?.output?.[0]?.url;
        if (!url) throw new Error('Luma completed but returned no output URL');
        if (config?.logUsage !== false) await _logUnitCall({
          task: config?.task ?? 'ray_video_generation',
          modelKey,
          units: seconds,
          latencyMs: Date.now() - _start,
          userId: config?.userId,
          workspaceId: config?.workspaceId,
          chargedSeparately: config?.chargedSeparately,
        });
        return {
          url,
          mimeType: 'video/mp4',
          model: LUMA_MODEL_ID,
          durationSeconds: seconds,
          resolution,
        };
      }
      if (state === 'failed') {
        // `failure_code` is a machine-readable enum (content_moderated, budget_exhausted,
        // rate_limited, ...). Carried into the message because "generation failed" alone
        // cannot tell an operator whether to retry, re-prompt or top up.
        throw new Error(
          `Luma generation ${generationId} failed [${body?.failure_code ?? 'unknown'}]: ` +
          `${body?.failure_reason ?? 'no detail'}`,
        );
      }
    }
  } catch (err) {
    await _logUnitCall({
      task: config?.task ?? 'ray_video_generation',
      modelKey,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });
    throw err;
  }
}

// ── H3 Max (video) — fal Research's post-train of MiniMax H3 ───────────────
const FAL_QUEUE_BASE = 'https://queue.fal.run';
/** The fal endpoint id. NO `fal-ai/` prefix — H3 Max sits under the `minimax` owner. */
export const H3MAX_ENDPOINT = 'minimax/h3-max/image-to-video';
export type H3MaxResolution = '480P' | '768P';
/** `ai_model_pricing.model_key`, one per tier because the rate differs. */
const H3MAX_PRICING_MODEL_ID: Record<H3MaxResolution, string> = {
  '480P': 'h3-max-480p',
  '768P': 'h3-max-768p',
};

export type FalVideoState =
  | { status: 'processing' | 'missing' }
  | { status: 'failed'; error: string }
  | { status: 'succeeded'; url: string };

/**
 * Where a queued fal clip stands. Only fal's own verdict is `failed`: an unreadable answer is
 * `processing`, because fal still finishes (and bills) a job we could not reach.
 */
export async function readFalVideo(endpoint: string, requestId: string): Promise<FalVideoState> {
  const apiKey = await _secret('FAL_KEY');
  if (!apiKey) return { status: 'processing' };
  const headers = { Authorization: `Key ${apiKey}` };
  // fal addresses a request by owner/app, without the rest of the endpoint path.
  const base = `${FAL_QUEUE_BASE}/${endpoint.split('/').slice(0, 2).join('/')}/requests/${encodeURIComponent(requestId)}`;
  try {
    const poll = await fetch(`${base}/status`, { headers, signal: AbortSignal.timeout(15_000) });
    if (!poll.ok) {
      await poll.body?.cancel();
      return { status: poll.status === 404 ? 'missing' : 'processing' };
    }
    const state = await poll.json();
    if (state?.status !== 'COMPLETED') return { status: 'processing' };
    if (state.error) return { status: 'failed', error: `fal: ${String(state.error).slice(0, 300)}` };
    const result = await fetch(base, { headers, signal: AbortSignal.timeout(15_000) });
    if (!result.ok) {
      const text = (await result.text()).slice(0, 300);
      const ours = result.status >= 500 || [401, 403, 408, 429].includes(result.status);
      return ours ? { status: 'processing' } : { status: 'failed', error: `fal result ${result.status}: ${text}` };
    }
    const url: string | undefined = (await result.json())?.video?.url;
    return url ? { status: 'succeeded', url } : { status: 'failed', error: 'fal reported COMPLETED but returned no video URL' };
  } catch {
    return { status: 'processing' };
  }
}

export interface H3MaxVideoResult {
  /** fal CDN URL, re-hosted by callers through the SSRF guard. Null when still rendering at the poll limit. */
  url: string | null;
  mimeType: string;
  model: string;
  durationSeconds: number;
  resolution: H3MaxResolution;
  hasAudio: boolean;
  /**
   * References were supplied and this model has nowhere to put them. Callers surface
   * this; a silently ignored reference is how "why does the clip not show the product"
   * becomes unanswerable.
   */
  referencesDropped: number;
}

export async function generateVideoWithH3Max(
  prompt: string,
  config?: UnitBillingConfig & {
    /** First frame. Omit it and the endpoint generates from the prompt alone. */
    imageUrl?: string;
    /** Last frame — H3 Max interpolates first -> last, as Ray does. */
    lastFrameUrl?: string;
    /** 5-15. Clamped here to the schema's own bounds. */
    durationSeconds?: number;
    resolution?: H3MaxResolution;
    /** Passed by callers that also feed reference-taking models. Always dropped. */
    referenceUrls?: string[];
    pollTimeoutMs?: number;
    /** Runs once fal has accepted the job, before the wait, so a slow clip can be collected later. */
    onQueued?: (requestId: string) => Promise<void>;
  },
): Promise<H3MaxVideoResult> {
  const _start = Date.now();
  const resolution: H3MaxResolution = config?.resolution ?? '768P';
  const modelKey = H3MAX_PRICING_MODEL_ID[resolution];
  // The schema's own bounds, clamped UP as well as down: 3 is not a shorter clip, it is a
  // 422 from fal arriving after the credits have already been debited.
  const seconds = Math.min(15, Math.max(5, Math.round(config?.durationSeconds ?? 10)));
  const referencesDropped = config?.referenceUrls?.length ?? 0;
  if (referencesDropped > 0) {
    console.warn(
      `[ai-client] H3 Max: ${referencesDropped} reference image(s) ignored — this endpoint ` +
      'has no reference input at all. Standard H3 was the model that took them.',
    );
  }

  const apiKey = await _secret('FAL_KEY');
  if (!apiKey) {
    throw new Error('FAL_KEY is not configured — cannot generate with H3 Max');
  }
  const authHeaders = { Authorization: `Key ${apiKey}` };

  const body: Record<string, unknown> = {
    prompt,
    prompt_expansion_mode: 'balanced',
    duration: seconds,
    resolution,
  };
  if (config?.imageUrl) body.image_url = config.imageUrl;
  if (config?.lastFrameUrl) body.end_image_url = config.lastFrameUrl;

  try {
    const submit = await fetch(`${FAL_QUEUE_BASE}/${H3MAX_ENDPOINT}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!submit.ok) {
      throw new Error(`fal submit ${submit.status}: ${(await submit.text()).slice(0, 300)}`);
    }
    const queued = await submit.json();
    const requestId: string | undefined = queued?.request_id;
    if (!requestId) throw new Error('fal accepted the job but returned no request id');
    await config?.onQueued?.(requestId);

    const deadline = Date.now() + (config?.pollTimeoutMs ?? 300_000);
    for (;;) {
      await new Promise((r) => setTimeout(r, 1_500));
      const state = await readFalVideo(H3MAX_ENDPOINT, requestId);
      if (state.status === 'failed') throw new Error(state.error);
      if (state.status !== 'succeeded' && Date.now() <= deadline) continue;
      const url = state.status === 'succeeded' ? state.url : null;
      if (!url && !config?.onQueued) throw new Error(`fal request ${requestId} timed out`);

      if (url && config?.logUsage !== false) await _logUnitCall({
        task: config?.task ?? 'h3max_video_generation',
        modelKey,
        units: seconds,
        latencyMs: Date.now() - _start,
        userId: config?.userId,
        workspaceId: config?.workspaceId,
        chargedSeparately: config?.chargedSeparately,
      });

      return {
        url,
        mimeType: 'video/mp4',
        model: H3MAX_ENDPOINT,
        durationSeconds: seconds,
        resolution,
        hasAudio: true,
        referencesDropped,
      };
    }
  } catch (err) {
    // Always logged, even when the caller owns the success row — see the Seedance note.
    await _logUnitCall({
      task: config?.task ?? 'h3max_video_generation',
      modelKey,
      units: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: config?.userId,
      workspaceId: config?.workspaceId,
      chargedSeparately: config?.chargedSeparately,
    });
    throw err;
  }
}

// ── QwenCloud: research with the provider's own web search ─────────────────

// Singapore by default — an EEA transfer. Alibaba runs an EU deployment scope in
// Frankfurt whose hosts look like `{workspaceId}.eu-central-1.maas.aliyuncs.com`, and
// pointing DASHSCOPE_BASE_URL there is the real fix for residency rather than the
// gate below, which is only the floor. The workspace id is part of the HOST in that
// region, so this has to be a full base URL and cannot be a region code.
const QWEN_DEFAULT_BASE = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

async function qwenBaseUrl(): Promise<string> {
  const configured = await _secret('DASHSCOPE_BASE_URL');
  return (configured || QWEN_DEFAULT_BASE).replace(/\/+$/, '');
}

export interface QwenResearchResult<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Sources the provider's own search surfaced, when it reports them. */
  searchResults: unknown[];
}

/** Run a forced-function research call on QwenCloud and return the parsed arguments. */
export async function researchWithQwen<T = unknown>(
  opts: UnitBillingConfig & {
    model?: string;
    system: string;
    prompt: string;
    /** JSON Schema function the model is forced to call. */
    fn: { name: string; description?: string; parameters: Record<string, unknown> };
    maxTokens?: number;
    /** 'agent' (default) or 'agent_max' — multi-search + extractor, for research. */
    searchStrategy?: 'agent' | 'agent_max';
    timeoutMs?: number;
  },
): Promise<QwenResearchResult<T>> {
  const model = opts.model ?? 'qwen3.8-max';
  const _start = Date.now();

  const apiKey = await _secret('DASHSCOPE_API_KEY');
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured — the research challenger cannot run');
  }

  const baseUrl = await qwenBaseUrl();

  // Second line, not the first. The first is the endpoint above: point it at Frankfurt
  // and this is a no-op. Until then, refuse to hand identifiable customer data to a
  // provider outside the EEA. Fails closed.
  const verdict = assertTransferAllowed([opts.system, opts.prompt], {
    destinationIsEea: isEeaEndpoint(baseUrl),
    providerLabel: 'QwenCloud',
  });
  if (!verdict.allowed) {
    throw new Error(verdict.message ?? 'Blocked: personal data may not leave the EEA.');
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 90_000);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: ctl.signal,
      body: JSON.stringify({
        model,
        max_tokens: opts.maxTokens ?? 8000,
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.prompt },
        ],
        tools: [{ type: 'function', function: opts.fn }],
        tool_choice: { type: 'function', function: { name: opts.fn.name } },
        // Their own web search, the challenger's other half.
        enable_search: true,
        search_options: {
          // 'agent_max' searches repeatedly and may use the web extractor — the
          // research-heavy setting, which is what this lane is for.
          search_strategy: opts.searchStrategy ?? 'agent_max',
          enable_source: true,
        },
      }),
    });

    if (!res.ok) {
      throw new Error(`QwenCloud ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const body = await res.json();
    const choice = body?.choices?.[0];
    const call = choice?.message?.tool_calls?.[0];
    const raw = call?.function?.arguments;
    if (typeof raw !== 'string') {
      throw new Error(
        `QwenCloud returned no tool call for ${opts.fn.name} (finish_reason=${choice?.finish_reason})`,
      );
    }

    let data: T;
    try {
      data = JSON.parse(raw) as T;
    } catch (e) {
      // Deliberately terminal. See the docstring: repairing this produces rows
      // indistinguishable from verified ones.
      throw new Error(
        `QwenCloud returned unparseable arguments for ${opts.fn.name} — treating as a `
        + `failed run rather than repairing it: ${e instanceof Error ? e.message : e}`,
      );
    }

    const usage = body?.usage ?? {};
    const inputTokens = Number(usage.prompt_tokens ?? 0);
    const outputTokens = Number(usage.completion_tokens ?? 0);

    void _logTrackedCall({
      task: opts.task ?? 'qwen_research',
      model,
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - _start,
      userId: opts.userId,
      workspaceId: opts.workspaceId,
    });

    return {
      data,
      model,
      inputTokens,
      outputTokens,
      searchResults: body?.search_info?.search_results ?? [],
    };
  } catch (err) {
    void _logTrackedCall({
      task: opts.task ?? 'qwen_research',
      model,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - _start,
      errorMessage: err instanceof Error ? err.message : String(err),
      userId: opts.userId,
      workspaceId: opts.workspaceId,
    });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ── Grok (xAI Aurora): Image generation + editing ──────────────────────────

// Current xAI image model (the older grok-2-image-1212 is legacy). Note: this
// model is prompt-driven and does NOT do mask-based inpainting — generate-region-edit
// still sends a mask, which this model ignores (edit applies from the prompt). The
// mask param is harmless/optional on /v1/images/edits.
export const GROK_IMAGE_MODEL = 'grok-imagine-image-quality';

export interface GrokImageResult {
  base64: string;
  mimeType: string;
  model: string;
}

/**
 * Generate an image from a text prompt using xAI's Aurora model.
 * Uses the OpenAI-compatible /v1/images/generations endpoint.
 */
export async function generateImageWithGrok(
  prompt: string,
  config?: UnitBillingConfig & { model?: string },
): Promise<GrokImageResult> {
  const apiKey = await _secret('XAI_API_KEY');
  if (!apiKey) throw new Error('XAI_API_KEY is not configured');

  const modelId = config?.model ?? GROK_IMAGE_MODEL;
  const _start = Date.now();
  const logGrok = (units: number, errorMessage?: string) => _logUnitCall({
    task: config?.task ?? 'grok_image_generation',
    modelKey: GROK_PRICING_MODEL_ID,
    units,
    latencyMs: Date.now() - _start,
    ...(errorMessage ? { errorMessage } : {}),
    userId: config?.userId,
    workspaceId: config?.workspaceId,
    chargedSeparately: config?.chargedSeparately,
  });

  const response = await fetch('https://api.x.ai/v1/images/generations', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      prompt,
      n: 1,
      response_format: 'b64_json',
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    await logGrok(0, `HTTP ${response.status}`);
    throw new Error(`Grok image generation failed (${response.status}): ${err}`);
  }

  const data = await response.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) {
    await logGrok(0, 'no image in generation response');
    throw new Error('Grok: no image in generation response');
  }

  if (config?.logUsage !== false) await logGrok(1);
  return { base64: b64, mimeType: 'image/png', model: modelId };
}

/**
 * Edit an existing image using xAI's Aurora model.
 * Supports optional binary mask for region-specific inpainting:
 *   - maskBytes: PNG where white pixels (255) = regenerate, black (0) = keep
 * Without a mask, Aurora edits the full image guided by the prompt.
 * Uses multipart/form-data as required by /v1/images/edits.
 */
export async function editImageWithGrok(
  prompt: string,
  imageBytes: Uint8Array,
  config?: UnitBillingConfig & {
    model?: string;
    /** Binary PNG mask: white = change, black = keep unchanged */
    maskBytes?: Uint8Array;
    imageMimeType?: string;
  },
): Promise<GrokImageResult> {
  const apiKey = await _secret('XAI_API_KEY');
  if (!apiKey) throw new Error('XAI_API_KEY is not configured');

  const modelId = config?.model ?? GROK_IMAGE_MODEL;
  const mimeType = config?.imageMimeType ?? 'image/jpeg';
  const _start = Date.now();
  const logGrok = (units: number, errorMessage?: string) => _logUnitCall({
    task: config?.task ?? 'grok_image_edit',
    modelKey: GROK_PRICING_MODEL_ID,
    units,
    latencyMs: Date.now() - _start,
    ...(errorMessage ? { errorMessage } : {}),
    userId: config?.userId,
    workspaceId: config?.workspaceId,
    chargedSeparately: config?.chargedSeparately,
  });

  const form = new FormData();
  form.append('model', modelId);
  form.append('prompt', prompt);
  form.append('n', '1');
  form.append('response_format', 'b64_json');
  form.append('image', new Blob([imageBytes as unknown as BlobPart], { type: mimeType }), 'image.jpg');

  if (config?.maskBytes) {
    form.append('mask', new Blob([config.maskBytes as unknown as BlobPart], { type: 'image/png' }), 'mask.png');
  }

  const response = await fetch('https://api.x.ai/v1/images/edits', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}` },
    body: form,
  });

  if (!response.ok) {
    const err = await response.text();
    await logGrok(0, `HTTP ${response.status}`);
    throw new Error(`Grok image edit failed (${response.status}): ${err}`);
  }

  const data = await response.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) {
    await logGrok(0, 'no image in edit response');
    throw new Error('Grok: no image in edit response');
  }

  if (config?.logUsage !== false) await logGrok(1);
  return { base64: b64, mimeType: 'image/png', model: modelId };
}

// ── OpenAI gpt-image-2.6-sunburst (interior grid: text-to-image + image edit) ──────

export const OPENAI_IMAGE_MODEL = 'gpt-image-2.6-sunburst';
const OPENAI_IMAGE_PRICING_MODEL_ID = 'gpt-image-2.6';
const OPENAI_IMAGE_TOKEN_PRICING_MODEL_ID = 'gpt-image-2.6-tokens';

export interface OpenAIImageResult {
  base64: string;
  mimeType: string;
  model: string;
  /** Priced from the usage OpenAI returned; null when it returned none or the rate row is missing. */
  cost: { rawUsd: number; markup: number } | null;
}

async function openAiImageCost(usage: unknown): Promise<OpenAIImageResult['cost']> {
  const u = usage as { input_tokens?: unknown; output_tokens?: unknown } | null | undefined;
  if (!u || typeof u.output_tokens !== 'number') return null;
  const db = _logClient();
  if (!db) return null;
  const price = await resolveTokenPrice(db, OPENAI_IMAGE_TOKEN_PRICING_MODEL_ID);
  if (!price) return null;
  const parts = tokenCostParts(price, typeof u.input_tokens === 'number' ? u.input_tokens : 0, u.output_tokens);
  return { rawUsd: parts.input + parts.output, markup: price.markup };
}

export async function generateImageWithOpenAI(
  prompt: string,
  config?: UnitBillingConfig & { model?: string; size?: '1024x1024' | '1536x1024' | '1024x1536' | 'auto'; quality?: 'low' | 'medium' | 'high' },
): Promise<OpenAIImageResult> {
  const apiKey = await _secret('OPENAI_API_KEY');
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured');

  const modelId = config?.model ?? OPENAI_IMAGE_MODEL;
  const _start = Date.now();
  const logOpenAI = (units: number, errorMessage?: string) => _logUnitCall({
    task: config?.task ?? 'openai_image_generation',
    modelKey: OPENAI_IMAGE_PRICING_MODEL_ID,
    units,
    latencyMs: Date.now() - _start,
    ...(errorMessage ? { errorMessage } : {}),
    userId: config?.userId,
    workspaceId: config?.workspaceId,
    chargedSeparately: config?.chargedSeparately,
  });

  const response = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      prompt,
      n: 1,
      size: config?.size ?? '1536x1024',
      // The pricing row is the medium tier; a different quality here is a different price.
      quality: config?.quality ?? 'medium',
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    await logOpenAI(0, `HTTP ${response.status}`);
    throw new Error(`OpenAI image generation failed (${response.status}): ${err}`);
  }

  const data = await response.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) {
    await logOpenAI(0, 'no image in generation response');
    throw new Error('OpenAI: no image in generation response');
  }

  if (config?.logUsage !== false) await logOpenAI(1);
  return { base64: b64, mimeType: 'image/png', model: modelId, cost: await openAiImageCost(data.usage) };
}

/**
 * Edit an existing image (/v1/images/edits, multipart). Without a mask
 * the whole image is re-rendered under the prompt; with a mask, transparent pixels are
 * the region to change (OpenAI's convention — the inverse of Grok's white=change).
 */
export async function editImageWithOpenAI(
  prompt: string,
  imageBytes: Uint8Array,
  config?: UnitBillingConfig & {
    model?: string;
    maskBytes?: Uint8Array;
    imageMimeType?: string;
    size?: '1024x1024' | '1536x1024' | '1024x1536' | 'auto';
    quality?: 'low' | 'medium' | 'high';
  },
): Promise<OpenAIImageResult> {
  const apiKey = await _secret('OPENAI_API_KEY');
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured');

  const modelId = config?.model ?? OPENAI_IMAGE_MODEL;
  const mimeType = config?.imageMimeType ?? 'image/jpeg';
  const _start = Date.now();
  const logOpenAI = (units: number, errorMessage?: string) => _logUnitCall({
    task: config?.task ?? 'openai_image_edit',
    modelKey: OPENAI_IMAGE_PRICING_MODEL_ID,
    units,
    latencyMs: Date.now() - _start,
    ...(errorMessage ? { errorMessage } : {}),
    userId: config?.userId,
    workspaceId: config?.workspaceId,
    chargedSeparately: config?.chargedSeparately,
  });

  const form = new FormData();
  form.append('model', modelId);
  form.append('prompt', prompt);
  form.append('n', '1');
  form.append('size', config?.size ?? 'auto');
  form.append('quality', config?.quality ?? 'medium');
  form.append('image', new Blob([imageBytes as unknown as BlobPart], { type: mimeType }), mimeType === 'image/png' ? 'image.png' : 'image.jpg');
  if (config?.maskBytes) {
    form.append('mask', new Blob([config.maskBytes as unknown as BlobPart], { type: 'image/png' }), 'mask.png');
  }

  const response = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}` },
    body: form,
  });

  if (!response.ok) {
    const err = await response.text();
    await logOpenAI(0, `HTTP ${response.status}`);
    throw new Error(`OpenAI image edit failed (${response.status}): ${err}`);
  }

  const data = await response.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) {
    await logOpenAI(0, 'no image in edit response');
    throw new Error('OpenAI: no image in edit response');
  }

  if (config?.logUsage !== false) await logOpenAI(1);
  return { base64: b64, mimeType: 'image/png', model: modelId, cost: await openAiImageCost(data.usage) };
}

// ── Re-exports for convenience ──
export { z } from 'npm:zod@3';
export { google, anthropic };
export { DEFAULT_GEMINI_MODEL, DEFAULT_CLAUDE_MODEL };

interface TimedWord { text: string; start: number; end: number }

async function _falJob(endpoint: string, body: Record<string, unknown>, timeoutMs: number): Promise<any> {
  const apiKey = await _secret('FAL_KEY');
  if (!apiKey) throw new Error('FAL_KEY is not configured');
  const headers = { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' };
  const read = async (res: Response, step: string) => {
    if (!res.ok) throw new Error(`fal ${step} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return await res.json();
  };
  const queued = await read(await fetch(`${FAL_QUEUE_BASE}/${endpoint}`, { method: 'POST', headers, body: JSON.stringify(body) }), 'submit');
  // The next calls carry the key, so they go to the queue's own host whatever the reply names.
  for (const u of [queued?.status_url, queued?.response_url]) if (!u || new URL(u).origin !== FAL_QUEUE_BASE) throw new Error('fal returned no usable status address');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (Date.now() > deadline) throw new Error('fal took too long');
    await new Promise((r) => setTimeout(r, 1_000));
    if ((await read(await fetch(queued.status_url, { headers }), 'status'))?.status === 'COMPLETED') return await read(await fetch(queued.response_url, { headers }), 'result');
  }
}

async function _falUnitCall<T>(modelKey: string, units: number, config: UnitBillingConfig | undefined, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const log = (errorMessage?: string) => _logUnitCall({
    task: config?.task ?? modelKey, modelKey, units, latencyMs: Date.now() - started, errorMessage,
    userId: config?.userId, workspaceId: config?.workspaceId, chargedSeparately: config?.chargedSeparately,
  });
  try {
    const out = await run();
    await log();
    return out;
  } catch (e) {
    await log((e as Error).message);
    throw e;
  }
}

export function speakWithTimings(text: string, voice: string, language: string | null, modelKey: string, config?: UnitBillingConfig): Promise<{ audio: Uint8Array<ArrayBuffer>; words: TimedWord[] }> {
  return _falUnitCall(modelKey, text.length / 1000, config, async () => {
    const data = await _falJob('elevenlabs/tts/eleven-v4', { text, voice, timestamps: true, stability: 0.5, ...(language ? { language_code: language } : {}) }, 90_000);
    const words: TimedWord[] = [];
    let open = false;
    for (const part of data?.timestamps ?? []) {
      (part.characters as string[]).forEach((c, i) => {
        if (!c.trim()) { open = false; return; }
        const [start, end] = [part.character_start_times_seconds[i], part.character_end_times_seconds[i]];
        const last = words[words.length - 1];
        if (open && last) { last.text += c; last.end = end; } else words.push({ text: c, start, end });
        open = true;
      });
    }
    const url = new URL(String(data?.audio?.url));
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.fal.media')) throw new Error('the voice was not returned as a file');
    if (!words.length) throw new Error('the voice came back without its timings');
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`the voice could not be fetched (${res.status})`);
    return { audio: new Uint8Array(await res.arrayBuffer()), words };
  });
}

export function listenWithTimings(url: string, seconds: number, modelKey: string, config?: UnitBillingConfig): Promise<TimedWord[]> {
  return _falUnitCall(modelKey, seconds / 60, config, async () => {
    const data = await _falJob('fal-ai/elevenlabs/speech-to-text/scribe-v2', { audio_url: url, diarize: false, tag_audio_events: false }, 90_000);
    if (!Array.isArray(data?.words)) throw new Error('the clip could not be listened to');
    return data.words.filter((w: any) => w.type === 'word' && String(w.text).trim()).map((w: any) => ({ text: String(w.text).trim(), start: Number(w.start), end: Number(w.end) }));
  });
}
