import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import { VOCABULARIES } from '../../scripts/gen-vocabularies.mjs';
import { inBatches, readVerdicts } from '../../supabase/functions/seo-api/handlers/query-intent-rules';
import { QUERY_INTENTS, QUERY_INTENT_EXPLAIN, QUERY_INTENT_LABELS } from '@/services/seo/queryIntent';
import { MIN_ARTICLE_SCORE, belowPublishScore } from '@/services/seo/articleQuality';

const HANDLER = 'supabase/functions/seo-api/handlers/query-intents.ts';
const PUBLISH = 'supabase/functions/seo-publish/index.ts';
const CARD = 'src/components/core/Profile/seo/KeywordDiscoveryCard.tsx';

describe('sorting search queries by buyer', () => {
  const batch = [{ norm: 'πλακακια δαπεδου τιμεσ' }, { norm: 'thessaloniki hub' }, { norm: 'τι ειναι το etics' }];

  it('keeps a verdict only for a query the model was given, once, with a known intent', () => {
    expect(readVerdicts([
      { n: 1, intent: 'buyer', confidence: 96.4 },
      { n: 1, intent: 'other', confidence: 10 },
      { n: 2, intent: 'maybe', confidence: 50 },
      { n: 3, intent: 'research', confidence: 400 },
      { n: 0, intent: 'buyer', confidence: 90 },
      { n: 9, intent: 'buyer', confidence: 90 },
    ], batch)).toEqual([
      { norm: 'πλακακια δαπεδου τιμεσ', intent: 'buyer', confidence: 96 },
      { norm: 'τι ειναι το etics', intent: 'research', confidence: 100 },
    ]);
  });

  it('a malformed reply sorts nothing rather than guessing', () => {
    expect(readVerdicts(undefined, batch)).toEqual([]);
    expect(readVerdicts({ n: 1 }, batch)).toEqual([]);
    expect(readVerdicts([null, 'x'], batch)).toEqual([]);
  });

  it('batches cover every query exactly once', () => {
    const items = Array.from({ length: 250 }, (_, i) => i);
    expect(inBatches(items, 100).map((b) => b.length)).toEqual([100, 100, 50]);
    expect(inBatches(items, 100).flat()).toEqual(items);
    expect(inBatches([], 100)).toEqual([]);
  });

  it('reserves before the model call, reads its prompt from the database and fences the queries', () => {
    const src = strippedSource(HANDLER);
    const reserve = src.indexOf('await reserveStage(');
    const judge = src.indexOf('judgeBatch(supabase, b');
    expect(reserve).toBeGreaterThan(-1);
    expect(judge).toBeGreaterThan(reserve);
    expect(src.indexOf('body.estimate === true')).toBeLessThan(reserve);
    expect(src).toContain("getToolPrompt(supabase, 'seo_query_intent')");
    expect(src).toContain('<search_queries>');
    expect(src).toContain("userHasWorkspaceCapability(supabase, userId, site.workspace_id, 'marketing.seo')");
  });

  it('every intent has a label and an explanation, and an unsorted query is shown as unsorted', () => {
    for (const i of QUERY_INTENTS) {
      expect(QUERY_INTENT_LABELS[i]).toBeTruthy();
      expect(QUERY_INTENT_EXPLAIN[i]).toBeTruthy();
    }
    expect(strippedSource(CARD)).toContain("c.intent ?? 'unsorted'");
    const sources = (VOCABULARIES as [string, string][]).map(([s]) => s);
    expect(sources).toContain('src/services/seo/queryIntent.ts');
    expect(sources).toContain('src/services/seo/articleQuality.ts');
  });
});

describe('a low-scoring article is confirmed before it goes live', () => {
  it('holds a score under the bar, and lets an unscored article through as unknown', () => {
    expect(belowPublishScore(MIN_ARTICLE_SCORE - 1)).toBe(true);
    expect(belowPublishScore('59.5')).toBe(true);
    expect(belowPublishScore(0)).toBe(true);
    expect(belowPublishScore(MIN_ARTICLE_SCORE)).toBe(false);
    for (const unknown of [null, undefined, '', 'n/a']) expect(belowPublishScore(unknown)).toBe(false);
  });

  it('the server holds only a first live publish, before anything reaches WordPress', () => {
    const src = strippedSource(PUBLISH);
    const gate = src.indexOf("status === 'publish' && !row.published_at && belowPublishScore(row.seo_score) && body.accept_low_score !== true");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(src.indexOf("publish_started_at: new Date()"));
    expect(gate).toBeLessThan(src.indexOf("rpc('wordpress_credentials'"));
  });
});
