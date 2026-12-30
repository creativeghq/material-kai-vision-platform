
/** Shared MIVAA Embedding Utilities for Supabase Functions */

/**
 * Get environment variable with fallback
 */
function getEnv(key: string, fallback: string = ''): string {
  // @ts-ignore - Deno is available in Supabase Edge Functions
  return Deno.env.get(key) || fallback;
}

/**
 * Configuration for MIVAA integration and embedding generation
 */
export const MIVAA_CONFIG = {
  gatewayUrl: getEnv('MIVAA_GATEWAY_URL', 'https://v1api.materialshub.gr'),
  apiKey: getEnv('MIVAA_API_KEY', ''),
  timeout: 30000,
  maxRetries: 3,
  retryDelay: 1000,
} as const;

/**
 * The two Voyage text models, declared ONCE for the whole edge runtime.
 *
 * Indexing and searching run different models and that is safe only because the voyage-4
 * series is ONE latent space — a `voyage-4` query ranks `voyage-4-large` rows correctly,
 * which is why this upgrade needed no reindex. Never point either at a model outside the
 * series: both are 1024D, so a wrong-space vector is stored, indexed and ranked without
 * anything raising. Mirrors MIVAA's `voyage_document_model` / `voyage_query_model`.
 */
export const VOYAGE_DOCUMENT_MODEL = 'voyage-4-large';
export const VOYAGE_QUERY_MODEL = 'voyage-4';

/** The model one call runs on. `'query'` searches; everything else indexes. */
export function voyageModelFor(inputType?: string): string {
  return inputType === 'query' ? VOYAGE_QUERY_MODEL : VOYAGE_DOCUMENT_MODEL;
}

// Unified embedding configuration for consistency across platform
// Updated to use Voyage AI as primary provider
export const EMBEDDING_CONFIG = {
  model: VOYAGE_DOCUMENT_MODEL,
  dimensions: 1024,
  maxTokens: 8000,
  inputType: 'document', // 'document' for indexing, 'query' for search
  maxRetries: 3,
  retryDelay: 1000,
  requestTimeout: 30000,
} as const;

/**
 * Validate embedding configuration
 */
function validateConfig(): void {
  const model = EMBEDDING_CONFIG.model;
  const dimensions = EMBEDDING_CONFIG.dimensions;

  if (!model) {
    throw new Error('EMBEDDING_CONFIG.model is required');
  }
  if (!dimensions || dimensions <= 0) {
    throw new Error('EMBEDDING_CONFIG.dimensions must be a positive integer');
  }

  console.log(`✅ Embedding config validated: ${model} with ${dimensions} dimensions`);
}

/**
 * Generate standard embedding using MIVAA gateway
 *
 * @param text - The text to generate embeddings for
 * @param inputType - Type of input: 'document' for indexing, 'query' for search (Voyage AI)
 * @returns Promise<number[]> - The embedding vector
 * @throws Error if embedding generation fails
 */
/**
 * There is deliberately NO embedding usage-logger here.
 *
 * There used to be: this file wrote its own `ai_usage_logs` row for every embedding. It never
 * actually fired, because `generateStandardEmbedding` 404'd on every call from the day it was
 * written — so the double-count it would have caused stayed hidden too. `/api/embeddings/clip-text`
 * on MIVAA bills the call it makes, and takes `workspace_id` to attribute it. One call, one
 * billing row, derived where the spend happens.
 */

export async function generateStandardEmbedding(
  text: string,
  inputType: 'document' | 'query' = 'document',
  logCtx?: { operationType?: string; jobId?: string; userId?: string | null; workspaceId?: string | null },
): Promise<number[]> {
  if (!MIVAA_CONFIG.apiKey) {
    throw new Error('MIVAA_API_KEY environment variable is required');
  }

  // Validate and truncate text if necessary
  const truncatedText = text.length > 8000 ? text.substring(0, 8000) : text;

  let lastError: Error | null = null;

  // Retry logic
  for (let attempt = 1; attempt <= EMBEDDING_CONFIG.maxRetries; attempt++) {
    try {
      console.log(`🔄 Generating embedding via MIVAA (attempt ${attempt}/${EMBEDDING_CONFIG.maxRetries}, inputType: ${inputType})`);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), MIVAA_CONFIG.timeout);

      // POST the MIVAA ROUTE, not the gateway envelope. This used to send
      // `{action:'generate_embedding'}` to `${gatewayUrl}/api/mivaa/gateway` — but
      // `/api/mivaa/gateway` is the shape of the SUPABASE EDGE proxy, not a path MIVAA
      // serves, and `generate_embedding` is not in that proxy's action map either.
      const response = await fetch(`${MIVAA_CONFIG.gatewayUrl}/api/embeddings/clip-text`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${MIVAA_CONFIG.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'Material-Kai-Vision-Platform-Supabase/1.0',
        },
        body: JSON.stringify({
          text: truncatedText,
          model: EMBEDDING_CONFIG.model,
          dimensions: EMBEDDING_CONFIG.dimensions,
          input_type: inputType, // Add input_type for Voyage AI
          // Attribution only, never authorization — the route says so explicitly. Passing it
          // is also what lets MIVAA own the billing row (see the note on _logEmbeddingUsage).
          workspace_id: logCtx?.workspaceId ?? null,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(`MIVAA embedding error: ${response.status} - ${errorData.detail || errorData.error || 'Unknown error'}`);
      }

      const result = await response.json();
      if (!result.success) {
        throw new Error(`MIVAA embedding error: ${result.error || 'Unknown error'}`);
      }

      const embedding = result.embedding;

      // A non-array here means the route answered in a shape we do not understand. Say so
      // rather than letting `.length` read `undefined` and fall through as a dimension
      // mismatch — the two are different bugs and only one of them is retryable.
      if (!Array.isArray(embedding)) {
        throw new Error(`MIVAA embedding error: response carried no embedding array (got ${typeof embedding})`);
      }

      // Validate embedding dimensions
      if (embedding.length !== EMBEDDING_CONFIG.dimensions) {
        throw new Error(`Invalid embedding dimensions: expected ${EMBEDDING_CONFIG.dimensions}, got ${embedding.length}`);
      }

      console.log(`✅ Embedding generated via MIVAA successfully: ${embedding.length} dimensions`);

      // NO ai_usage_logs write here. `/api/embeddings/clip-text` bills its own call — it
      // takes `workspace_id` for exactly that, and audit #12 fixed the attribution on that
      // row. Writing a second row from this side would double-count every embedding the
      // moment this call started working again, which is the "one derivation per money
      // quantity" rule in CLAUDE.md applied to spend: MIVAA makes the call, MIVAA bills it.
      return embedding;

    } catch (error) {
      lastError = error as Error;
      console.error(`❌ MIVAA embedding generation attempt ${attempt} failed:`, error);

      // Don't retry on certain errors
      if (error instanceof Error) {
        if (error.message.includes('401') || error.message.includes('403')) {
          throw error; // Authentication errors shouldn't be retried
        }
        if (error.message.includes('Invalid embedding dimensions')) {
          throw error; // Configuration errors shouldn't be retried
        }
      }

      // Wait before retrying (except on last attempt)
      if (attempt < EMBEDDING_CONFIG.maxRetries) {
        await new Promise(resolve => setTimeout(resolve, EMBEDDING_CONFIG.retryDelay * attempt));
      }
    }
  }

  throw new Error(`Failed to generate embedding via MIVAA after ${EMBEDDING_CONFIG.maxRetries} attempts. Last error: ${lastError?.message}`);
}

/** `generateSemanticAnalysis` was here and has been deleted. */

/**
 * Get current embedding configuration info
 *
 * @returns object - Current configuration details
 */
export function getEmbeddingInfo() {
  return {
    model: EMBEDDING_CONFIG.model,
    dimensions: EMBEDDING_CONFIG.dimensions,
    maxTokens: EMBEDDING_CONFIG.maxTokens,
    isMivaaEnabled: Boolean(MIVAA_CONFIG.apiKey),
    mivaaGatewayUrl: MIVAA_CONFIG.gatewayUrl,
  };
}

// Validate configuration on module load
try {
  validateConfig();
} catch (error) {
  console.error('❌ Embedding configuration validation failed:', error);
  // In Edge Functions, we want to fail fast on configuration errors
  throw error;
}

// Log configuration info
console.log('📊 Embedding Utils Initialized:', getEmbeddingInfo());
