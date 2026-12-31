/**
 * Guard: "did this tool call produce anything" is answered by COUNTING EVERY RESULT ARRAY,
 * not by the first key that happens to be an array.
 */
import { describe, it, expect } from 'vitest';
import {
  shapeToolResult,
  turnProducedWork,
  META_TOOL_NAMES,
} from '../../supabase/functions/_shared/tool-result-shape.ts';

/** The real payload `knowledge_base_search` returns — note `products` is ALWAYS an array. */
function kbSearchPayload(articles: number, products = 0, entities = 0) {
  return JSON.stringify({
    found: articles + products + entities > 0,
    totalResults: articles + products + entities,
    articles: Array.from({ length: articles }, (_, i) => ({ docId: `d${i}`, content: `section ${i}` })),
    products: Array.from({ length: products }, (_, i) => ({ name: `p${i}` })),
    entities: Array.from({ length: entities }, (_, i) => ({ name: `e${i}` })),
  });
}

describe('shapeToolResult: knowledge-base hits are counted', () => {
  it('counts articles even though an empty products array precedes them', () => {
    const shape = shapeToolResult(kbSearchPayload(5));
    expect(shape.resultCount).toBe(5);
    expect(shape.zeroResult).toBe(false);
    expect(shape.summary.has_results).toBe(true);
  });

  it('sums every corpus the KB search returns, including entities', () => {
    // articles + products + entities. Entities were not in the old ladder at all, so a
    // certificate or spec-sheet hit from a PDF was never countable.
    expect(shapeToolResult(kbSearchPayload(3, 2, 4)).resultCount).toBe(9);
  });

  it('an error with no rows is a failure even when the tool forgot to say success:false', () => {
    expect(shapeToolResult(JSON.stringify({ error: 'Invalid image data format' })).ok).toBe(false);
    expect(shapeToolResult(JSON.stringify({ error: 'one source was down', results: [{ id: 1 }] })).ok).toBe(true);
    expect(shapeToolResult(JSON.stringify({ success: true, error: 'payment not recorded' })).ok).toBe(true);
  });

  it('still reports a genuinely empty KB search as zero', () => {
    const shape = shapeToolResult(kbSearchPayload(0));
    expect(shape.resultCount).toBe(0);
    expect(shape.zeroResult).toBe(true);
  });

  it('lets a KB-grounded turn count as work, so memory promotion can run', () => {
    // The regression that cost the most: this returned false for every successful KB turn.
    expect(turnProducedWork([{ tool: 'knowledge_base_search', result: kbSearchPayload(5) }])).toBe(true);
    expect(turnProducedWork([{ tool: 'knowledge_base_search', result: kbSearchPayload(0) }])).toBe(false);
  });
});

describe('shapeToolResult: the other tool shapes are unchanged', () => {
  it('counts single-array payloads exactly as before', () => {
    expect(shapeToolResult(JSON.stringify({ results: [1, 2, 3] })).resultCount).toBe(3);
    expect(shapeToolResult(JSON.stringify({ data: [1, 2] })).resultCount).toBe(2);
    expect(shapeToolResult(JSON.stringify({ products: [1] })).resultCount).toBe(1);
    expect(shapeToolResult(JSON.stringify({ matches: [] })).resultCount).toBe(0);
  });

  it('treats an uncountable payload as unknown, never as empty', () => {
    // "Unknown is not empty" — a created record or a generated image is real work.
    const prose = shapeToolResult('the quote PDF is ready');
    expect(prose.resultCount).toBeNull();
    expect(prose.zeroResult).toBe(false);
    const createdPayload = JSON.stringify({ success: true, quote_id: 'q1' });
    const created = shapeToolResult(createdPayload);
    expect(created.resultCount).toBeNull();
    expect(created.zeroResult).toBe(false);
    expect(turnProducedWork([{ tool: 'create_quote', result: createdPayload }])).toBe(true);
  });

  it('honours a payload that reports its own failure', () => {
    const failedPayload = JSON.stringify({ success: false, error: 'Apollo API error: 403' });
    const failed = shapeToolResult(failedPayload);
    expect(failed.ok).toBe(false);
    expect(failed.errorMessage).toBe('Apollo API error: 403');
    expect(turnProducedWork([{ tool: 'company_enrichment', result: failedPayload }])).toBe(false);
  });

  it('never lets a meta-tool alone count as work', () => {
    for (const tool of META_TOOL_NAMES) {
      expect(turnProducedWork([{ tool, result: JSON.stringify({ results: [1, 2] }) }])).toBe(false);
    }
  });
});

describe('shapeToolResult: a declared count is honoured when nothing else is countable', () => {
  // The SEO tool shape — `{count, top}` — was "not countable", so a tool that returned two rows
  // logged `has_results:false, result_count:null` (conversation 9225f61f, 2026-09-05).
  it('reads count off the {count, top} shape every SEO tool returns', () => {
    const shape = shapeToolResult(JSON.stringify({ success: true, domain: 'x.gr', count: 2, top: [{}, {}] }));
    expect(shape.resultCount).toBe(2);
    expect(shape.zeroResult).toBe(false);
    expect(shape.summary.has_results).toBe(true);
  });

  it('treats a declared zero as a real empty, not as unknown', () => {
    const shape = shapeToolResult(JSON.stringify({ success: true, domain: 'x.gr', count: 0, top: [] }));
    expect(shape.resultCount).toBe(0);
    expect(shape.zeroResult).toBe(true);
    expect(turnProducedWork([{ tool: 'seo_ranked_keywords', result: JSON.stringify({ success: true, count: 0 }) }])).toBe(false);
  });

  it('lets a result array win over a declared count', () => {
    expect(shapeToolResult(JSON.stringify({ results: [1, 2, 3], count: 99 })).resultCount).toBe(3);
  });

  it('ignores a count that is not a non-negative number', () => {
    expect(shapeToolResult(JSON.stringify({ count: 'many' })).resultCount).toBeNull();
    expect(shapeToolResult(JSON.stringify({ count: -1 })).resultCount).toBeNull();
    expect(shapeToolResult(JSON.stringify({ count: Number.NaN })).resultCount).toBeNull();
  });
});

describe('shapeToolResult: the ladder cannot come back', () => {
  it('no key shadows another — a later key still contributes when an earlier one is empty', () => {
    // This is the exact defect, stated as an invariant: an empty array earlier in the key
    // list must not stop a populated array later in it from being counted.
    const KEYS = ['results', 'data', 'products', 'matches', 'articles', 'entities'];
    for (let i = 0; i < KEYS.length; i++) {
      const payload: Record<string, unknown[]> = {};
      for (const k of KEYS) payload[k] = [];
      payload[KEYS[i]] = [1, 2];
      expect(
        shapeToolResult(JSON.stringify(payload)).resultCount,
        `${KEYS[i]} was shadowed by an empty array before it`,
      ).toBe(2);
    }
  });
});
