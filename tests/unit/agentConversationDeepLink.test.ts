/** Opening a conversation must select the agent that OWNS it. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { hubSource } from '../helpers/hubSource';

const ROOT = join(__dirname, '../..');
const HUB = hubSource((p) => readFileSync(join(ROOT, p), 'utf8')).replace(/\r\n/g, '\n');

/** The body of a `const <name> = useCallback(` / `useEffect(` block, by brace balance. */
const blockAfter = (marker: string): string => {
  const start = HUB.indexOf(marker);
  expect(start, `expected to find ${marker} in AgentHub.tsx`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = start; i < HUB.length; i++) {
    const c = HUB[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return HUB.slice(start, i + 1);
    }
  }
  return HUB.slice(start);
};

describe('a link to a deleted conversation', () => {
  const page = readFileSync('src/pages/AgentHub.tsx', 'utf8');

  it('never reaches the hub, which would open an empty chat on a dead id', () => {
    expect(page).toMatch(/initialConversationId=\{initialConversationId && liveConversations\.has\(initialConversationId\)/);
  });

  it('rebuilds a monitoring alert on the server, with nothing taken from the URL but its id', () => {
    expect(page).toContain("rpc('reopen_monitoring_conversation'");
    expect(page).toMatch(/p_kind: alert\[1\], p_tracked_id: alert\[2\]/);
    expect(page).toMatch(/\^\(price\|mention\|job\):/);
  });
});

describe('opening a conversation selects the agent that owns it', () => {
  const loader = blockAfter('const handleLoadConversation = useCallback(');

  it('reads the conversation ROW, not the in-memory list', () => {
    // `conversations` only ever holds the SELECTED agent's conversations, so the one
    // being opened — which may belong to another agent — is not in it.
    expect(loader).toContain('agentChatHistoryService.getConversation(conversationId)');
    expect(
      loader.includes('conversations.find('),
      'handleLoadConversation must not resolve the conversation from the in-memory list',
    ).toBe(false);
  });

  it('adopts the row\'s agent', () => {
    expect(loader).toContain('setSelectedAgent(');
    // Adopt what the row says, never a hardcoded agent.
    expect(loader).toMatch(/AGENTS\.some\(\s*\(?a\)?\s*=>\s*a\.id === convo\.agentId\s*\)/);
  });

  it('does not clear the thread the agent was adopted for', () => {
    // The conversation-list effect treats an agent change as "the user switched
    // agents" and wipes the thread — which, for an adoption, throws away the very
    // thread the click was for.
    const reset = HUB.slice(HUB.indexOf('const isAgentSwitch ='), HUB.indexOf('const isAgentSwitch =') + 3000);
    expect(reset).toContain('adoptedConversationAgentRef.current === selectedAgent');
    expect(reset).toMatch(/if \(isAgentSwitch && !adoptedForConversation\) \{/);
  });

  it('honours every ?conversation= id, not just the first', () => {
    // A boolean "already loaded" flag went true on the first deep link and stayed
    // true, so a second notification click changed the URL and nothing else.
    const effect = blockAfter('if (!initialConversationId) return;');
    expect(HUB).toContain('loadedConversationParamRef.current === initialConversationId');
    expect(effect).toContain('handleLoadConversation(initialConversationId)');
  });
});
