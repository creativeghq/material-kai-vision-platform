import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../supabase/functions/_shared/flow-events.ts', () => ({ emitFlowEventToWorkspaceRoles: vi.fn() }));

import { parseUpdate, UpdateError } from '../../supabase/functions/_shared/website-updates';
import { appManifest, takeGithubCode } from '../../src/components/Admin/WebsiteQuality/githubConnect';
import { blankComments } from '../helpers/stripComments';

const ID = '11111111-2222-4333-8444-555555555555';
const pr = { number: 7, url: 'https://github.com/acme/site/pull/7', branch: 'quality/prices', head_sha: 'a'.repeat(40) };
const update = (over: Record<string, unknown> = {}) => ({ id: ID, agent: 'prices', title: 'Prices', pr, summary: {}, needs: [], ...over });
const source = (f: string) => blankComments(readFileSync(f, 'utf8'));

describe('website update · what is stored', () => {
  it('keeps named fields only and drops a link that is not one', () => {
    const u = parseUpdate(update({ state: 'live', summary: { up: 3, secret: 'x', examples: ['https://a.gr/1', 'javascript:alert(1)'] } }));
    expect(u).not.toHaveProperty('state');
    expect(u.summary).not.toHaveProperty('secret');
    expect(u.summary.examples).toEqual(['https://a.gr/1']);
    expect(u.summary.down).toBeNull();
  });

  it('refuses a pull request that is not on GitHub, and an unknown agent', () => {
    expect(() => parseUpdate(update({ pr: { ...pr, url: 'https://evil.example/pull/7' } }))).toThrow(UpdateError);
    expect(() => parseUpdate(update({ pr: { ...pr, head_sha: 'main' } }))).toThrow(UpdateError);
    expect(() => parseUpdate(update({ agent: 'website-prices' }))).toThrow(UpdateError);
    expect(parseUpdate(update({ pr: null })).pr).toBeNull();
    const news = parseUpdate(update({ agent: 'arrivals', pr: null, summary: { arrivals: [{ what: 'series', maker: 'Acme', name: 'Luna', url: 'javascript:alert(1)', x: 1 }] } }));
    expect(news.summary.arrivals).toEqual([{ what: 'series', maker: 'Acme', name: 'Luna', detail: null, url: null }]);
  });
});

describe('website update · approval', () => {
  const src = source('supabase/functions/website-quality-admin/index.ts');
  it('is claimed from a checked state before the merge, and merges only the checked commit', () => {
    const claim = src.indexOf(".eq('state', 'ready')");
    const merge = src.indexOf('/merge`');
    expect(claim).toBeGreaterThan(0);
    expect(merge).toBeGreaterThan(claim);
    expect(src).toContain('sha: u.head_sha');
  });
  it('is for the platform operator, checked before the body is read', () => {
    const gate = src.indexOf('await authenticatePlatformOperator(req)');
    expect(gate).toBeGreaterThan(0);
    expect(src.indexOf('await req.json()')).toBeGreaterThan(gate);
  });
  it('checks the weekly limit before the model is called', () => {
    const facts = source('supabase/functions/_shared/website-facts.ts');
    expect(facts.indexOf("'website_quality_ai_budget'")).toBeGreaterThan(0);
    expect(facts.indexOf('await callClaudeMessages(')).toBeGreaterThan(facts.indexOf("'website_quality_ai_budget'"));
  });
});

describe('GitHub connection', () => {
  beforeEach(() => {
    const kept = new Map<string, string>([['website-github-state', 's1']]);
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  });
  it('takes a code once, and only for the request this browser made', () => {
    expect(takeGithubCode(new URLSearchParams('code=abc&state=other'))).toBeNull();
    expect(takeGithubCode(new URLSearchParams('code=abc&state=s1'))).toBe('abc');
    expect(takeGithubCode(new URLSearchParams('code=abc&state=s1'))).toBeNull();
  });
  it('asks for no right beyond the website repository work', () => {
    const m = appManifest('https://app.example');
    expect(m.public).toBe(false);
    expect(Object.keys(m.default_permissions).sort()).toEqual(['actions', 'contents', 'metadata', 'pull_requests']);
  });
});
