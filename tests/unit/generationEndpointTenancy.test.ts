/**
 * Guard: the paid generation endpoints bind the tenant, validate the URL, and never
 * report a failure as a success. (Audit #364 — EX-1, EX-7, EX-12, EX-13, EX-14.)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments as sharedStripComments, blankComments as sharedBlankComments } from '../helpers/stripComments';

const ROOT = join(__dirname, '..', '..');
const FUNCS = join(ROOT, 'supabase', 'functions');

/** Source with comments stripped, so prose describing the old bug is not read as code. */
function codeOnly(src: string): string {
  return sharedStripComments(src);
}
const read = (rel: string) => codeOnly(readFileSync(join(FUNCS, rel), 'utf8'));
/** The social generators check both ids in one shared helper; its body stands in for the call. */
const withTenantCheck = (rel: string) => {
  const src = read(rel);
  return /await resolveSocialTarget\(/.test(src) ? `${src}\n${read('_shared/social-generation.ts')}` : src;
};

/**
 * Every edge function that accepts a `workspace_id` in its body AND spends credits.
 *
 * Adding a generator means adding it here. The list is the point: EX-1 was reported against
 * `generate-interior-gemini` in an earlier sweep and closed nowhere, while four siblings had the
 * identical shape and three others had already been fixed.
 */
const PAID_GENERATORS = [
  'generate-interior-gemini/index.ts',
  'generate-interior-video-v2/index.ts',
  'generate-region-edit/index.ts',
  'generate-virtual-staging/index.ts',
  'generate-social-video/index.ts',
  'generate-social-image/index.ts',
  'generate-social-content/index.ts',
  'generate-email-copy/index.ts',
];

describe('EX-1 — a body-supplied workspace_id is verified before it is trusted', () => {
  it.each(PAID_GENERATORS)('%s checks membership', (rel) => {
    const src = withTenantCheck(rel);
    expect(src, `${rel} debits and writes against body.workspace_id without proving membership`)
      .toContain('userHasWorkspaceCapability');
  });

  it.each(PAID_GENERATORS)('%s answers 404, not 403, on a mismatch', (rel) => {
    const src = withTenantCheck(rel);
    // A distinguishable "not yours" turns the endpoint into a workspace-id oracle: 403 confirms
    // the id exists, 404 says nothing. Invariant 1 is explicit about this.
    const guard = src.slice(src.indexOf('userHasWorkspaceCapability'));
    expect(guard, `${rel} distinguishes "exists but not yours" from "not found"`)
      .toMatch(/\b404\b/);
  });

  it('every paid generator that reads body.workspace_id is in the list above', () => {
    // The list is hand-kept, so this is the part that catches a NEW generator: any function
    // whose source both debits credits and reads a workspace id off the body must appear here.
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs');
    const missed: string[] = [];
    for (const entry of readdirSync(FUNCS)) {
      if (!entry.startsWith('generate-')) continue;
      const idx = join(FUNCS, entry, 'index.ts');
      if (!existsSync(idx) || !statSync(idx).isFile()) continue;
      const rel = `${entry}/index.ts`;
      if (PAID_GENERATORS.includes(rel)) continue;
      const src = codeOnly(readFileSync(idx, 'utf8'));
      const debits = /debit_credits|debitExternalServiceCredits/.test(src);
      const bodyWorkspace = /workspace_id\s*\??\s*:\s*string|body\.workspace_id|workspace_id,/.test(src);
      if (debits && bodyWorkspace) missed.push(rel);
    }
    expect(
      missed,
      'a new paid generator takes a body workspace_id and is not covered by this guard — ' +
        'add it to PAID_GENERATORS (and give it a userHasWorkspaceCapability check):\n  ' + missed.join('\n  '),
    ).toEqual([]);
  });
});

describe('EX-7 — an image URL is validated before a provider is asked to fetch it', () => {
  // These three pass a body-supplied URL to Replicate / Veo / Kling. The provider's fetch is
  // ours by proxy: validating only where WE download something leaves the provider hop open.
  const HANDS_URL_TO_A_PROVIDER = [
    'generate-interior-gemini/index.ts',   // reference_image_url -> callFluxDepthPro
    'generate-interior-video-v2/index.ts', // source_image_url -> Replicate / Veo / Kling
    'generate-virtual-staging/index.ts',   // source_image_url -> fetched here, then Gemini
    'generate-social-video/index.ts',      // source_image_url -> the video generator
  ];

  it.each(HANDS_URL_TO_A_PROVIDER)('%s runs the URL through the shared SSRF guard', (rel) => {
    const src = read(rel);
    expect(src, `${rel} sends a user-supplied URL to a provider without assertSafeUrl`)
      .toContain('assertSafeUrl');
  });

  // The provider's OUTPUT is a URL too, and every one of these downloaded it raw.
  const DOWNLOADS_PROVIDER_OUTPUT: Array<[string, string]> = [
    ['generate-interior-video-v2/index.ts', 'fetchBinaryGuarded'],
  ];

  it.each(DOWNLOADS_PROVIDER_OUTPUT)('%s downloads the output through %s', (rel, fn) => {
    const src = read(rel);
    expect(src, `${rel} hand-rolls the provider-output download again`).toContain(fn);
    expect(src, `${rel} reads an unbounded body straight off a raw fetch`)
      .not.toMatch(/await\s+(?:\w+)?res(?:ponse)?\.arrayBuffer\(\)/);
  });
});

describe('EX-12/EX-13 — a failed write is never reported as a finished job', () => {
  it('generate-interior-video-v2 refunds a collected job that produced no video', () => {
    const src = read('generate-interior-video-v2/index.ts');
    const collector = src.slice(src.indexOf('async function collectReplicateJobs'));
    const noVideo = collector.indexOf('if (!videoUrl) {');
    expect(noVideo, 'the collector no longer handles a finished job with no stored video').toBeGreaterThan(-1);
    expect(collector.slice(noVideo, noVideo + 600)).toContain('failAndRefund(');
    const refunder = src.slice(src.indexOf('async function failAndRefund'), src.indexOf('async function collectReplicateJobs'));
    expect(refunder).toContain("rpc('refund_credits'");
    expect(noVideo, 'the empty-output check moved after the completion write').toBeLessThan(collector.indexOf("status: 'completed'"));
  });
});

describe('EX-14 — an ai_usage_logs failure is reported, never swallowed', () => {
  const BILLED = [
    'generate-interior-gemini/index.ts',
    'generate-interior-video-v2/index.ts',
    'generate-region-edit/index.ts',
    'generate-virtual-staging/index.ts',
  ];

  it.each(BILLED)('%s reports a failed usage write', (rel) => {
    const src = read(rel);
    const insert = src.indexOf("from('ai_usage_logs')");
    expect(insert, `${rel} no longer writes an ai_usage_logs row at all`).toBeGreaterThan(-1);

    // Asserted POSITIVELY — the insert's own result must be bound and inspected. Testing for the
    // absence of `.then(() => {}, () => {})` instead reads whatever swallow happens to sit
    // further down the file (every one of these has a legitimately fire-and-forget
    // `refund_credits`), which is a guard that fails on the wrong call.
    // The window opens BEFORE the insert: the error is bound by destructuring on the left of
    // `await supabase.from('ai_usage_logs')`, not after it.
    const stmt = src.slice(Math.max(0, insert - 300), insert + 2500);
    expect(stmt, `${rel} discards the usage-log write result — spend charged, reported against nobody`)
      .toMatch(/\berror:\s*usageErr\b/);
    expect(stmt, `${rel} binds the error and then does nothing with it`)
      .toMatch(/if\s*\(\s*usageErr\s*\)\s*throw\s+usageErr/);
    expect(src, `${rel} does not surface a failed billing write anywhere`)
      .toContain('captureException');
  });
});
