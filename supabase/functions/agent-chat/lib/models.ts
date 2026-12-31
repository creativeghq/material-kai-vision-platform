import type { ChatAnthropic as ChatAnthropicModel } from '@langchain/anthropic';
import { langchainThinking } from '../../_shared/claude-models.ts';
import { ANTHROPIC_API_KEY, ChatAnthropic, MAIN_MODEL, modelHaiku, modelOpus } from './runtime.ts';

/** Only the sandbox agent runs on the cheap model; everything a real user asks runs on the main one. */
const runsOnHaiku = (agentId: string) => agentId === 'demo';

/** Models an INTERNAL caller may pin for a turn, for measurement. */
export const MODEL_OVERRIDE_ALLOWED = new Set([
  'claude-haiku-5-5',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
]);

const _modelByName = new Map<string, ChatAnthropicModel>();
function getModelByName(name: string): ChatAnthropicModel {
  let m = _modelByName.get(name);
  if (!m) {
    m = new ChatAnthropic({
      // No sampling parameter: newer models refuse one, and a pinned turn must compare like with like.
      model: name,
      // Same ceiling as modelOpus, for the same reason — and a pinned turn must not be
      // measured against a budget the router's own model does not have.
      maxTokens: 8192,
      apiKey: ANTHROPIC_API_KEY,
      ...langchainThinking(name),
    });
    _modelByName.set(name, m);
  }
  return m;
}

export function getModelForAgent(agentId: string, modelOverride?: string | null): ChatAnthropicModel {
  if (modelOverride) return getModelByName(modelOverride);
  return runsOnHaiku(agentId) ? modelHaiku : modelOpus;
}

// Get model name for logging/tracking — must stay in sync with router above
export function getModelNameForAgent(agentId: string, modelOverride?: string | null): string {
  // Must stay in sync with getModelForAgent, INCLUDING the override — a pinned turn that
  // logs the router's model would price the run against the wrong rate and make the
  // comparison the pin exists to enable meaningless.
  if (modelOverride) return modelOverride;
  return runsOnHaiku(agentId) ? 'claude-haiku-5-5' : MAIN_MODEL;
}
