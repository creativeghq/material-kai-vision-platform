import { callClaudeMessages, ClaudeHttpError, type ClaudeMessagesResponse } from './ai-client.ts';

/**
 * `callClaudeMessages`, retrying only 429/529/5xx, and only while another attempt of the length
 * already spent could still finish inside `budgetMs` (agent-chat kills a tool at 90s).
 */
export async function callClaudeMessagesWithRetry(
  body: Parameters<typeof callClaudeMessages>[0],
  config: Parameters<typeof callClaudeMessages>[1],
  budgetMs: number,
  label: string,
): Promise<ClaudeMessagesResponse> {
  const BACKOFF_MS = [2000, 6000];
  const startedAt = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await callClaudeMessages(body, { timeoutMs: budgetMs, ...config });
    } catch (e) {
      const status = e instanceof ClaudeHttpError ? e.status : 0;
      const transient = status === 429 || status === 529 || status >= 500;
      if (!transient || attempt === BACKOFF_MS.length) throw e;
      const spent = Date.now() - startedAt;
      if (spent + BACKOFF_MS[attempt] + spent / (attempt + 1) > budgetMs) {
        console.warn(`[${label}] Anthropic ${status} — no time left to retry (${spent}ms spent)`);
        throw e;
      }
      console.warn(`[${label}] Anthropic ${status} — retrying in ${BACKOFF_MS[attempt]}ms`);
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }
}
