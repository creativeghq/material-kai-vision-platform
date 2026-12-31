import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { signIngestBody, verifyIngestSignature } from '../../supabase/functions/_shared/ai-crawler';
import { parseWebsiteReport, ReportError } from '../../supabase/functions/_shared/website-quality';
import { splitOpen } from '../../src/components/Admin/WebsiteQuality/qualityFormat';
import type { QualityCase } from '../../src/services/websiteQualityService';
import { blankComments } from '../helpers/stripComments';

const ID = '11111111-2222-4333-8444-555555555555';
const factory = { slug: 'acme', name: 'Acme', series_count: 2, scores: [{ kind: 'facts', score: 80, grade: 'B', measures: [] }], findings: [], series: [], sources: [] };
const report = (over: Record<string, unknown> = {}) => ({
  id: ID, status: 'completed', product_type: 'tiles', scored_at: '2026-12-31T05:00:00Z', cases: [], factories: [factory], ...over,
});
const completed = (body: unknown) => {
  const r = parseWebsiteReport(body);
  if (r.status !== 'completed') throw new Error('expected a completed report');
  return r;
};

describe('website quality report · signature', () => {
  const now = 1_798_700_000;
  it('accepts its own signature and refuses a wrong, changed, old or unsigned one', async () => {
    const sig = await signIngestBody('secret', String(now), '{"a":1}');
    expect(await verifyIngestSignature('secret', String(now), sig, '{"a":1}', now)).toBe(true);
    expect(await verifyIngestSignature('other', String(now), sig, '{"a":1}', now)).toBe(false);
    expect(await verifyIngestSignature('secret', String(now), sig, '{"a":2}', now)).toBe(false);
    expect(await verifyIngestSignature('secret', String(now), sig, '{"a":1}', now + 3600)).toBe(false);
    expect(await verifyIngestSignature('secret', String(now), null, '{"a":1}', now)).toBe(false);
  });

  it('checks the secret and the signature before it parses the body', () => {
    const src = blankComments(readFileSync('supabase/functions/website-quality-report/index.ts', 'utf8'));
    const unset = src.indexOf('if (!secret)');
    const verified = src.indexOf('await verifyIngestSignature(');
    const parsed = src.indexOf('JSON.parse(raw)');
    expect(unset).toBeGreaterThan(0);
    expect(verified).toBeGreaterThan(unset);
    expect(parsed).toBeGreaterThan(verified);
  });
});

describe('website quality report · what is stored', () => {
  it('drops every field nobody named', () => {
    const r = completed(report({ workspace_id: 'x', factories: [{ ...factory, crm_company_id: 'x', paused: true }] }));
    expect(r).not.toHaveProperty('workspace_id');
    expect(r.factories[0]).not.toHaveProperty('crm_company_id');
    expect(r.factories[0]).not.toHaveProperty('paused');
  });

  it('keeps a missing or impossible score as not measured, never 0', () => {
    const scores = [{ kind: 'facts' }, { kind: 'prices', score: 140 }, { kind: 'content', score: 0 }];
    expect(completed(report({ factories: [{ ...factory, scores }] })).factories[0].scores.map((s) => s.score)).toEqual([null, null, 0]);
    const measures = [{ label: 'Blocked Sources', value: null }];
    expect(completed(report({ factories: [{ ...factory, scores: [{ kind: 'facts', score: 1, measures }] }] })).factories[0].scores[0].measures)
      .toEqual([{ label: 'Blocked Sources', value: null, of: null }]);
  });

  it('refuses a report that would empty the list, and one it cannot read', () => {
    expect(() => parseWebsiteReport(report({ factories: [] }))).toThrow(ReportError);
    expect(() => parseWebsiteReport(report({ id: 'x' }))).toThrow(ReportError);
    expect(() => parseWebsiteReport(report({ status: 'ok' }))).toThrow(ReportError);
    expect(() => parseWebsiteReport(null)).toThrow(ReportError);
  });

  it('takes a review only with the day it was made', () => {
    const finding = (over: Record<string, unknown>) => completed(report({ factories: [{ ...factory, findings: [{ case: 'x', detail: 'd', ...over }] }] })).factories[0].findings[0];
    expect(finding({ reviewed_on: '2026-12-31', review_note: 'Seen' })).toMatchObject({ reviewed_on: '2026-12-31', review_note: 'Seen' });
    expect(finding({ reviewed_on: 'yes', review_note: 'Seen' })).toMatchObject({ reviewed_on: null, review_note: null });
  });

  it('keeps web links only', () => {
    const r = completed(report({ factories: [{ ...factory, site: 'javascript:alert(1)', sources: ['https://a.example/x', 'file:///etc', 4] }] }));
    expect(r.factories[0].site).toBeNull();
    expect(r.factories[0].sources).toEqual(['https://a.example/x']);
  });
});

describe('website quality page', () => {
  it('counts gaps and questions to the maker apart from problems', () => {
    const cases = new Map([['wrong', { is_gap: false }], ['empty', { is_gap: true }], ['ask', { is_question: true }]] as Array<[string, QualityCase]>);
    expect(splitOpen({ wrong: 3, empty: 5, ask: 9 }, cases)).toEqual({ problem: 3, question: 9, gap: 5 });
  });
});
