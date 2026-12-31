import { describe, expect, it, vi } from 'vitest';

import { strippedSource } from '../helpers/sourceIndex';

const AGENT = 'supabase/functions/agent-chat/';
const invoke = vi.fn(async (_messages: unknown[]) => ({ content: 'They want grey floors.' }));

vi.mock('../../supabase/functions/agent-chat/lib/runtime', () => {
  class Message { constructor(public content: unknown) {} }
  return {
    AIMessage: class extends Message { role = 'assistant'; },
    HumanMessage: class extends Message { role = 'user'; },
    extractTextContent: String,
    loadPrompt: async () => 'Summarise.',
    modelHaiku: { invoke: (m: unknown[]) => invoke(m) },
    supabase: {},
  };
});
vi.mock('../../supabase/functions/agent-chat/lib/billing', () => ({ billSideCall: vi.fn() }));
vi.mock('../../supabase/functions/_shared/model-images', () => ({ inlineImagesForModel: async (x: string[]) => x }));

const { prepareConversation } = await import('../../supabase/functions/agent-chat/turn/conversation');

const chat = (n: number, first: 'user' | 'assistant' = 'user') => Array.from({ length: n }, (_, i) => ({
  role: (i % 2 === 0) === (first === 'user') ? 'user' : 'assistant', content: `message ${i}`,
}));
const turn = (messages: unknown[]) => ({ messages, images: [], documents: [], userId: 'u', workspaceId: 'w', conversationId: 'c' }) as never;

describe('a long conversation is shortened', () => {
  it.each([13, 14, 15, 20])('and still opens with the person (%i messages)', async (n) => {
    const { block, messages } = await prepareConversation(turn(chat(n)), 'kai');
    expect(block).toContain('They want grey floors.');
    expect(messages.length).toBeLessThan(n);
    expect(messages[0].role, 'the provider refuses a conversation that starts on a reply').toBe('user');
    expect(messages.at(-1).content).toBe(`message ${n - 1}`);
  });

  it('keeps everything when the summary fails', async () => {
    invoke.mockRejectedValueOnce(new Error('overloaded'));
    const { block, messages } = await prepareConversation(turn(chat(15)), 'kai');
    expect(block).toBe('');
    expect(messages).toHaveLength(15);
  });
});

describe('the end of a turn', () => {
  const graph = strippedSource(`${AGENT}lib/graph.ts`);

  it('answers every pending tool call before asking for the write-up', () => {
    const finalize = graph.slice(graph.indexOf('async function finalizeNode('), graph.indexOf('function shouldContinue('));
    expect(finalize).toMatch(/\.map\(withoutThinkingBlocks\),\s*\.\.\.answerPendingCalls\(state\.messages\),\s*wrapUp,/);
    expect(finalize).toContain("tool_choice: 'none'");
  });

  it('gives a step longer than its slowest tool, or the whole turn dies with the tool', () => {
    const ms = (text: string) => [...text.matchAll(/(\d+)_000\b/g)].map((m) => Number(m[1]));
    const tools = ms(graph.slice(graph.indexOf('const DEFAULT_TOOL_TIMEOUT_MS'), graph.indexOf('const timeoutFor =')));
    const [step] = ms(graph.match(/const TOOLS_NODE_TIMEOUT_MS = [^;]+/)?.[0] ?? '');
    expect(tools.length).toBeGreaterThan(2);
    expect(step).toBeGreaterThan(Math.max(...tools));
  });

  it('may visit two nodes for every step it is allowed, which the library default does not cover', () => {
    expect(graph).toMatch(/graph\.compile\(\)\.withConfig\(\{ recursionLimit: maxIterations \* 2 \+ \d+ \}\)/);
  });

  it('opens no form over work the person has not been told about, and asks for the report only once', () => {
    expect(graph).toMatch(/formHidesResult = !askedToReport && opensForm\(lastMessage\)\s*&& !extractTextContent\(lastMessage\.content\)\.trim\(\) && turnProducedWork\(state\.toolResults\);\s*if \(formHidesResult\) askedToReport = true;/);
    const run = graph.slice(graph.indexOf('toolCalls.map(async'));
    expect(run.indexOf('formHidesResult) return')).toBeLessThan(run.indexOf('matchedTool.invoke('));
  });

  it('records a direct run through the same log as a chat turn, turn id included', () => {
    expect(strippedSource(`${AGENT}turn/directTool.ts`)).toMatch(/logToolRuns\(who, \[/);
    expect(graph).toMatch(/logToolRuns\(who, /);
    expect(strippedSource(`${AGENT}lib/toolLog.ts`)).toContain('turn_id: who.turnId');
  });

  it('books the suggestions to the agent that answered', () => {
    expect(strippedSource(`${AGENT}turn/streamTurn.ts`)).toContain('`${ranAsAgentId}:next_steps`');
  });
});
