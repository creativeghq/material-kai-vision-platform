import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';

/** Marketing work that leaves the platform (a post, a refund, a dashboard figure) happens once and says what it knows. */

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'));

describe('a social post already sent through Zernio is not sent again', () => {
  const src = read('supabase/functions/zernio-api/handlers/publish.ts');

  it('refuses a published/scheduled post with a zernio_post_id before the POST /posts call', () => {
    const guard = src.indexOf('if (post.zernio_post_id &&');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf("zernioApi('POST', '/posts'"));
    expect(src.slice(guard, guard + 400)).toMatch(/409/);
  });
});

describe('a failed video is refunded at most once', () => {
  const src = read('supabase/functions/generate-interior-video-v2/index.ts');
  const fn = src.slice(src.indexOf('async function failAndRefund'), src.indexOf('async function collectReplicateJobs'));

  it('the failed status is a conditional claim, and the refund follows it', () => {
    const claim = fn.indexOf(".eq('status', 'processing')");
    const refund = fn.indexOf("rpc('refund_credits'");
    expect(claim).toBeGreaterThan(-1);
    expect(refund).toBeGreaterThan(claim);
    expect(fn.slice(claim, refund)).toMatch(/if \(!marked\?\.length\) return false;/);
  });

  it('the generation catch and the collector go through it rather than refunding first', () => {
    const handlerCatch = src.slice(src.lastIndexOf('} catch (err) {'));
    expect(handlerCatch).toMatch(/await failAndRefund\(/);
    expect(handlerCatch).not.toMatch(/refund_credits/);
    const collect = src.slice(src.indexOf('async function collectReplicateJobs'), src.indexOf('Deno.serve('));
    expect(collect).not.toMatch(/refund_credits/);
  });

  it('the collector leaves a fresh job to its inline poll and fails one the provider no longer has', () => {
    const collect = src.slice(src.indexOf('async function collectReplicateJobs'), src.indexOf('Deno.serve('));
    expect(collect).toMatch(/\.lt\('created_at', new Date\(Date\.now\(\) - COLLECT_AFTER_MS\)/);
    expect(collect).toMatch(/res\.status === 404[\s\S]{0,200}failAndRefund\(/);
  });
});

describe('dashboard insights never narrate numbers they could not read', () => {
  const src = read('supabase/functions/dashboard-insights/index.ts');

  it('every insight about real figures carries a topic, and the dashboard turns it into an action', () => {
    expect(src).toMatch(/topic: z\.enum\(INSIGHT_TOPICS\)/);
    const fallback = src.slice(src.indexOf('function buildFallbackInsights'), src.indexOf('function buildDegradedInsights'));
    expect(fallback.match(/topic: '/g)?.length).toBe(fallback.match(/title: '/g)?.length);
    expect(read('src/components/features/dashboard/BackOffice.tsx')).toMatch(/INSIGHT_ACTIONS\[ins\.topic\]/);
  });

  it('reads the snapshot with the caller JWT so RLS decides what a role sees', () => {
    expect(src).toMatch(/userDb\.rpc\('dashboard_workspace_snapshot'/);
    expect(src).not.toMatch(/admin\.rpc\('dashboard_workspace_snapshot'/);
  });

  it('a degraded snapshot returns before any debit and is not cached', () => {
    const degraded = src.indexOf('if (degraded) {');
    expect(degraded).toBeGreaterThan(-1);
    expect(degraded).toBeLessThan(src.indexOf("rpc('debit_credits'"));
    expect(src.slice(degraded, src.indexOf('}', degraded))).toMatch(/return json\(\{ insights: buildDegradedInsights\(\)/);
  });
});
