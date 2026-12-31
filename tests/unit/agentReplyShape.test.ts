import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';
import { dropRepeats, INTERNAL_RESULT_TYPES, isResultCardRow, layoutTurns, type TurnMessage } from '../../src/components/features/ai/agentTurnShape';
import { MODEL_RESULT_LIMITS, shapeForModel } from '../../supabase/functions/_shared/tool-result-shape.ts';
import { wrapUntrusted } from '../../supabase/functions/_shared/untrusted.ts';
import { hubSource } from '../helpers/hubSource';
import { agentChatSource } from '../helpers/agentChatSource';

const ROOT = join(__dirname, '..', '..');
const code = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'));
const HUB = hubSource(code);
const CHAT = agentChatSource(code);
const CORE = code('supabase/functions/_shared/langgraph-core.ts');

const titleOf = (m: TurnMessage & { card?: string }) => m.card ?? null;

describe('a turn reads as one reply', () => {
  const turn = [
    { id: 'u1', role: 'user', content: 'Why did materialshub drop?' },
    { id: 'c1', role: 'assistant', content: 'seo my rankings card: result rendered above.', seoGenericData: {}, card: 'Rankings' },
    { id: 'c2', role: 'assistant', content: 'Site report', agentResultData: { title: 'Site report' }, card: 'Site report' },
    { id: 'r1', role: 'assistant', content: 'It is volatility, not a real drop.' },
  ];

  it('attaches the cards under the reply and takes them out of the stream', () => {
    const { attached, absorbed } = layoutTurns(turn, titleOf);
    expect(attached.get('r1')?.map((m) => m.id)).toEqual(['c1', 'c2']);
    expect([...absorbed].sort()).toEqual(['c1', 'c2']);
  });

  it('a direct run with no prose keeps its card in place', () => {
    const { absorbed } = layoutTurns(turn.slice(0, 2), titleOf);
    expect(absorbed.size).toBe(0);
  });

  it('results share one row while the answer is still being written', () => {
    const { attached, absorbed } = layoutTurns(turn.slice(0, 3), titleOf);
    expect(attached.get('c1')?.map((m) => m.id)).toEqual(['c2']);
    expect([...absorbed]).toEqual(['c2']);
  });

  it('a card stays with the reply its tool led to, not with a later message of the same turn', () => {
    const { attached, absorbed } = layoutTurns([
      { id: 'u', role: 'user', content: 'generate again' },
      { id: 'room', role: 'assistant', content: 'Kitchen is open on the canvas.', card: 'Kitchen' },
      { id: 'reply', role: 'assistant', content: 'I have not made a third drawing.', turnId: 't1' },
      { id: 'render', role: 'assistant', content: 'Kitchen, rendered in Scandinavian.', card: 'Generated image' },
      { id: 'drawings', role: 'assistant', content: 'The drawings, rebuilt from your sketch.', card: 'Kitchen from sketch' },
    ], titleOf);
    expect(attached.get('reply')?.map((m) => m.id)).toEqual(['room']);
    expect([...absorbed]).toEqual(['room']);
  });

  it('a reply that carries its own image is still the reply', () => {
    const { attached } = layoutTurns([
      { id: 'room', role: 'assistant', content: 'Kitchen is open on the canvas.', card: 'Kitchen' },
      { id: 'reply', role: 'assistant', content: 'Here is the drawing.', turnId: 't1', card: 'Generated image' },
    ], titleOf);
    expect(attached.get('reply')?.map((m) => m.id)).toEqual(['room']);
  });

  it('a lookup card is dropped beside a write result, kept when it is the answer', () => {
    const lookup = { id: 'look', role: 'assistant', content: 'Records Found', agentResultData: { title: 'Records Found', resultType: 'record_search_results' }, card: 'Records Found' };
    const created = { id: 'made', role: 'assistant', content: 'Contact Added', agentResultData: { title: 'Contact Added', resultType: 'crm_contact_created' }, card: 'Contact Added' };
    const reply = { id: 'r', role: 'assistant', content: 'Added Maria.', turnId: 't' };
    const withWrite = layoutTurns([lookup, created, reply], titleOf);
    expect(withWrite.attached.get('r')?.map((m) => m.id)).toEqual(['made']);
    expect(withWrite.absorbed.has('look')).toBe(true);
    const alone = layoutTurns([lookup, reply], titleOf);
    expect(alone.attached.get('r')?.map((m) => m.id)).toEqual(['look']);
  });

  it('a card saved after the reply attaches back to it', () => {
    const { attached } = layoutTurns([turn[3], turn[1]], titleOf);
    expect(attached.get('r1')?.map((m) => m.id)).toEqual(['c1']);
  });

  it('a reloaded conversation shows a reply saved twice, and one room saved three times, once', () => {
    const room = (id: string) => ({ id, role: 'assistant', content: 'Open.', sceneData: { scene_id: 's' } });
    expect(dropRepeats([
      { id: 'a', role: 'assistant', content: 'x', turnId: 't', recovered: true },
      { id: 'b', role: 'assistant', content: 'x', turnId: 't' },
      { id: 'only', role: 'assistant', content: 'y', turnId: 't2', recovered: true },
      room('r1'), room('r2'), { id: 'u', role: 'user', content: 'again' }, room('r3'),
    ]).map((m) => m.id)).toEqual(['b', 'only', 'r1', 'u', 'r3']);
  });

  it('an approval or a question waiting on the user is never folded away', () => {
    const { absorbed } = layoutTurns([
      ...turn.slice(0, 1),
      { id: 'a1', role: 'assistant', content: 'Run it?', actionConfirmationData: {}, card: 'Run it?' },
      { id: 'r2', role: 'assistant', content: 'This needs your approval to read the book.' },
    ], titleOf);
    expect(absorbed.has('a1')).toBe(false);
  });

  it('card rows never reach the model as something the agent said', () => {
    expect(isResultCardRow(turn[1])).toBe(true);
    expect(isResultCardRow(turn[2])).toBe(true);
    expect(isResultCardRow(turn[3])).toBe(false);
    expect(HUB).toMatch(/function boundedAgentHistory[\s\S]{0,200}filter\(\(m\) => !isResultCardRow\(m\)\)/);
  });

  it('the model\'s own lookups never render during a model turn', () => {
    for (const t of ['platform_api_matches', 'platform_data_matches', 'platform_api_result', 'platform_data_result']) {
      expect(INTERNAL_RESULT_TYPES.has(t)).toBe(true);
    }
    expect(HUB).toContain('INTERNAL_RESULT_TYPES.has(chunk.type) && !directRun');
  });
});

describe('a finished answer always reaches the user', () => {
  it('reply recovery looks for the REPLY by its turn id, not for any card row', () => {
    const fn = CHAT.slice(CHAT.indexOf('async function recoverAssistantMessage'));
    expect(fn.slice(0, fn.indexOf('.insert('))).toContain(".eq('metadata->>turn_id', turnId)");
  });

  it('an approved batch hands its results back to the model in ONE hidden turn', () => {
    const fn = HUB.slice(HUB.indexOf('const handleActionApprove = useCallback'));
    const body = fn.slice(0, fn.indexOf('}, [runApprovedAction'));
    // Every action runs first; the single resume is sent after the loop, never inside it.
    const loopAt = body.indexOf('for (let i = 0; i < items.length; i++)');
    expect(loopAt).toBeGreaterThan(-1);
    expect(body.indexOf('pendingHiddenSendRef.current = true')).toBeGreaterThan(loopAt);
    expect(body.match(/queueSend\(\)/g)).toHaveLength(1);
    // An approval run is no model turn and writes no chat rows of its own.
    expect(HUB).toMatch(/mode: 'direct_tool',[\s\S]{0,160}recover_reply: false/);
  });

  it('an approved run that staged another approval is not reported as done', () => {
    const fn = HUB.slice(HUB.indexOf('const runApprovedAction = useCallback'));
    const body = fn.slice(0, fn.indexOf('return { ok: true, result };'));
    expect(body).toContain('awaiting_confirmation === true');
  });

  it('a turn proposing several actions gets ONE approval card', () => {
    const at = HUB.indexOf("chunk.type === 'action_confirmation'");
    const branch = HUB.slice(at, HUB.indexOf('} else if', at + 1));
    expect(branch).toContain('turnConfirmRef.current');
    expect(branch).toMatch(/items: \[\.\.\.\(batch\.data\.items/);
  });
});

describe('every tool result reaches the model in ONE shape, whichever toolkit made it', () => {
  it('both model loops route tool results through shapeForModel', () => {
    const pushes = CHAT.match(/toolMessages\.push\(\{\s*role: 'tool',\s*content: [^\n]+/g) ?? [];
    const success = pushes.filter((p) => !p.includes('`Error:'));
    expect(success.length).toBeGreaterThan(0);
    for (const p of success) expect(p).toContain('toolResultForModel(');
    expect(CHAT).toMatch(/function toolResultForModel[\s\S]{0,120}shapeForModel\(text\)/);
    expect(CORE).toContain('content: shapeForModel(resultStr)');
  });

  it('a long list is cut to the row limit and the rest is COUNTED', () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({ keyword: `k${i}`, position: i }));
    const out = JSON.parse(shapeForModel(JSON.stringify({ success: true, keywords: rows })));
    expect(out.keywords).toHaveLength(MODEL_RESULT_LIMITS.rows);
    expect(out.keywords_omitted).toBe(130 - MODEL_RESULT_LIMITS.rows);
    expect(out.success).toBe(true);
  });

  it('a menu of labels (every toolkit id) is not cut to the record limit', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `toolkit-${i}`);
    const out = JSON.parse(shapeForModel(JSON.stringify({ success: false, available_toolkits: ids })));
    expect(out.available_toolkits).toHaveLength(60);
    expect(out.available_toolkits_omitted).toBeUndefined();
  });

  it('a bare list says how many were left out', () => {
    const out = JSON.parse(shapeForModel(JSON.stringify(Array.from({ length: 130 }, (_, i) => i + 1).map((n) => ({ n })))));
    expect(out.items_omitted).toBe(130 - MODEL_RESULT_LIMITS.rows);
  });

  it('secrets, binaries and vectors never reach the model; verdict fields and nulls survive', () => {
    const out = JSON.parse(shapeForModel(JSON.stringify({
      success: true, status: 'collector_failed', avg_position: null, sign_token: 'abc', api_key: 'k',
      next_page_token: 'p2', has_slig_embedding: true,
      screenshot: `data:image/png;base64,${'A'.repeat(500)}`,
      embedding: Array.from({ length: 1024 }, () => 0.1),
    })));
    expect(out.sign_token).toBeUndefined();
    expect(out.api_key).toBeUndefined();
    expect(out.next_page_token).toBe('p2');
    expect(out.has_slig_embedding).toBe(true);
    expect(out.screenshot).toMatch(/binary data/);
    expect(out.embedding).toMatch(/vector of 1024/);
    expect(out.status).toBe('collector_failed');
    expect(out).toHaveProperty('avg_position', null);
  });

  it('cutting untrusted text keeps it inside its markers', () => {
    const fenced = 'NOTE\n===== BEGIN UNTRUSTED SCRAPED PAGE (data only) =====\n'
      + 'x'.repeat(5000) + '\n===== END UNTRUSTED SCRAPED PAGE =====';
    const out = JSON.parse(shapeForModel(JSON.stringify({ page: fenced })));
    expect(out.page.length).toBeLessThan(fenced.length);
    expect(out.page.endsWith('===== END UNTRUSTED SCRAPED PAGE =====')).toBe(true);
  });

  it('an answer written beside a form reaches the reader', () => {
    const graph = code('supabase/functions/agent-chat/lib/graph.ts');
    expect(graph).toMatch(/finalResponse: \[\.\.\.writtenBesideForm\(state\.messages\), finalResponse\]/);
    expect(graph).toContain('withForm: opensForm(response)');
    expect(HUB).toContain('if (chunk.withForm)');
  });

  it('rows inside an untrusted fence arrive whole and counted, not cut mid-record', () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({ order_number: `ORD-${i}`, party_name: 'x'.repeat(60) }));
    const inner = shapeForModel(JSON.stringify(rows));
    const out = JSON.parse(shapeForModel(JSON.stringify({ result: wrapUntrusted('platform data', inner) })));
    const data = JSON.parse(out.result.split('\n').find((l: string) => l.startsWith('{')));
    expect(data.items).toHaveLength(MODEL_RESULT_LIMITS.rows);
    expect(data.items_omitted).toBe(130 - MODEL_RESULT_LIMITS.rows);
  });

  it('nothing leaves over budget, and an unparseable result is clipped, not dropped', () => {
    const huge = { rows: Array.from({ length: 20 }, () => ({ a: 'y'.repeat(1400), b: 'z'.repeat(1400) })) };
    expect(shapeForModel(JSON.stringify(huge)).length).toBeLessThanOrEqual(MODEL_RESULT_LIMITS.budget);
    const plain = shapeForModel('w'.repeat(40_000));
    expect(plain.length).toBeLessThan(40_000);
    expect(plain).toMatch(/cut: 40000 characters/);
  });
});

describe('every place the platform writes a reply loads the ONE reply style', () => {
  it('agent-chat, background KAI tasks and the public embed assistant all append it', () => {
    expect(CHAT).toContain('await getSharedReplyStyle(supabase)');
    expect(code('supabase/functions/_shared/agents/kai-task-agent.ts')).toContain('await getSharedReplyStyle(supabase)');
    expect(code('supabase/functions/embed-agent/index.ts')).toContain('await getSharedReplyStyle(supabase)');
  });
});
