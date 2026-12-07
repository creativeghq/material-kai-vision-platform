import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RANK_SERP_DEPTH, serpLiveAdvancedUnitsWith, serpQueuedUnits, serpQueuedUsd } from '../../supabase/functions/_shared/seo/serp-price';
import { stripComments } from '../helpers/stripComments';

const read = (path: string): string => stripComments(readFileSync(path, 'utf8'));
const queue = read('supabase/functions/seo-rank-tracker/queue.ts');
const tracker = read('supabase/functions/seo-rank-tracker/index.ts');
const gate = read('supabase/functions/_shared/tools/dataforseo-spend-gate.ts');

describe('Standard-queue SERP price (#603)', () => {
  it('matches what DataForSEO charged for a posted task', () => {
    expect(serpQueuedUsd(100, true)).toBeCloseTo(0.00525, 6);
    expect(serpQueuedUsd(100, false)).toBeCloseTo(0.00465, 6);
    expect(serpQueuedUsd(10, false)).toBeCloseTo(0.0006, 6);
  });

  it('a batch reserves for every task in it, and far less than the same checks live', () => {
    const reserved = serpQueuedUnits(100, RANK_SERP_DEPTH, true);
    expect(reserved).toBe(525);
    expect(reserved).toBeLessThan(100 * serpLiveAdvancedUnitsWith(RANK_SERP_DEPTH, true) / 3);
    expect(gate).toMatch(/kind === 'serp_google_organic_task_post'/);
    expect(gate).toMatch(/serpQueuedUnits\(tasks, Number\(inner\?\.depth \?\? 100\), inner\?\.resolve_poisoned === true\)/);
  });

  it('an unusable batch is priced as one task, never as free', () => {
    expect(gate).toMatch(/Array\.isArray\(inner\?\.tasks\) \? inner\.tasks\.length : 1/);
    expect(serpQueuedUnits(Number.NaN, 100, true)).toBe(6);
    expect(serpQueuedUnits(0, 100, true)).toBe(6);
  });
});

describe('queued rank checks', () => {
  it('claims the row BEFORE posting, so a created task is never unrecorded', () => {
    const post = queue.slice(queue.indexOf('export async function postQueued'), queue.indexOf('export async function collectQueued'));
    const claim = post.indexOf(".insert(chunk.map(");
    const send = post.indexOf("gatedGatewayPost(");
    expect(claim).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(claim);
    expect(post).toMatch(/status: 'posting'/);
  });

  it('refunds only the task it actually closed', () => {
    const close = queue.slice(queue.indexOf('export async function closeTask'), queue.indexOf('export async function markCollected'));
    const update = close.indexOf(".in('status', OPEN)");
    const guard = close.indexOf('if (!data?.length) return false');
    const refund = close.indexOf('refundCredits(');
    expect(update).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(update);
    expect(refund).toBeGreaterThan(guard);
  });

  it('waiting in the queue is not a failure until the task has aged out', () => {
    expect(queue).toMatch(/task 4060\[12\]/);
    expect(queue).toMatch(/QUEUE_EXPIRE_MS = 90 \* 60_000/);
  });

  it('the scheduled run collects before it posts and never posts a keyword that is already queued', () => {
    const cron = tracker.slice(tracker.indexOf("if (action === 'cron-run')"), tracker.indexOf("const auth = await authenticate(req"));
    const collect = cron.indexOf('collectQueued(');
    const open = cron.indexOf('openKeywordIds(');
    const post = cron.indexOf('postQueued(');
    expect(collect).toBeGreaterThan(-1);
    expect(open).toBeGreaterThan(collect);
    expect(post).toBeGreaterThan(open);
    expect(cron).toMatch(/open\.has\(k\.id\)/);
  });

  it('Check now stays live: a person is waiting', () => {
    const user = tracker.slice(tracker.indexOf("const auth = await authenticate(req"));
    expect(user).not.toMatch(/postQueued|collectQueued/);
    expect(user).toMatch(/trackKeywords\(supabase, batch, auth\.userId/);
  });

  it('a queued result is stored through the same row builder as a live one', () => {
    expect(tracker).toMatch(/let r = pre \? pre\.result : await serpWithRetry\(/);
    expect(tracker).toMatch(/rowFrom\(kw, r, items, day\)/);
  });
});
