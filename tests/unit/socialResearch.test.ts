import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const zernioApi = vi.hoisted(() => vi.fn());
vi.mock('../../supabase/functions/_shared/zernio.ts', () => {
  class ZernioApiError extends Error {
    constructor(readonly status: number, readonly method: string, readonly path: string, readonly bodyText: string) { super(bodyText); }
  }
  return { zernioApi, ZernioApiError };
});

import { stripComments } from '../helpers/stripComments';
import { cleanTag, creatorRead, hashtagPosts, videoUrlOf } from '../../supabase/functions/_shared/social-research/instagram.ts';
import { ZernioApiError } from '../../supabase/functions/_shared/zernio.ts';

const edge = stripComments(readFileSync('supabase/functions/social-research/index.ts', 'utf8'));
const provider = stripComments(readFileSync('supabase/functions/_shared/social-research/instagram.ts', 'utf8'));
const tools = stripComments(readFileSync('supabase/functions/_shared/tools/social-research-tools.ts', 'utf8'));

const fnBody = (name: string) => {
  const at = edge.indexOf(`async function ${name}(`);
  expect(at, `${name} is gone`).toBeGreaterThan(-1);
  const next = edge.indexOf('\nasync function ', at + 1);
  const serve = edge.indexOf('\nDeno.serve(', at + 1);
  const ends = [next, serve].filter((i) => i > -1);
  return edge.slice(at, ends.length ? Math.min(...ends) : edge.length);
};

describe('social research (#555)', () => {
  it('no paid scraper is left, and reads run on the workspace\'s own accounts', () => {
    for (const src of [edge, provider, tools]) expect(src).not.toMatch(/scrape ?creators/i);
    expect(fnBody('instagramAccounts')).toContain(".eq('workspace_id', workspaceId)");
  });

  it('tenancy and both module gates are checked before any action runs', () => {
    const capability = edge.indexOf('userHasWorkspaceCapability(db, auth.userId, workspaceId, WRITE_CAPABILITY)');
    const entitled = edge.indexOf('assertEntitled(db, workspaceId, slug)');
    const dispatch = edge.indexOf('switch (body.action)');
    expect(capability).toBeGreaterThan(-1);
    expect(entitled).toBeGreaterThan(capability);
    expect(dispatch).toBeGreaterThan(entitled);
    expect(edge).toMatch(/const MODULES = \['social-media', 'social-research'\]/);
  });

  it.each(['handleDecode'])('%s debits before the model call and refunds on every failure path', (name) => {
    const body = fnBody(name);
    const debit = body.indexOf('await debitOrRefuse(');
    const model = body.indexOf('await generateStructuredWithClaude(');
    expect(debit).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(debit);
    expect(body.slice(model)).toMatch(/refund\(db, c, |failed\(/);
  });

  it('a provider failure is reported as a failure, never as an empty list', () => {
    expect(edge.slice(edge.indexOf('function readFailed('), edge.indexOf('async function refund('))).toContain("status: 'collector_failed'");
    expect(provider).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*return \[\]/);
  });

  it('every agent tool asks the module gate', () => {
    const factories = [...tools.matchAll(/export const create\w+Tool = /g)];
    expect(factories.length).toBe(4);
    expect([...tools.matchAll(/await ready\(c\)/g)].length).toBe(4);
    expect(tools).toMatch(/moduleGate\(c\.workspaceId, MODULE_SLUG\)/);
  });
});

describe('Instagram reads through Zernio (#555)', () => {
  const refused = (status: number, code: string) => new ZernioApiError(status, 'GET', '/x', JSON.stringify({ error: 'said', code }));
  const post = (over: object) => ({ id: '1', permalink: 'https://www.instagram.com/p/a/', caption: 'c', mediaType: 'IMAGE', mediaUrl: 'https://cdn/x', timestamp: '2026-12-01T10:00:00+0000', likeCount: null, commentsCount: 3, ...over });
  beforeEach(() => { zernioApi.mockReset(); });

  it('keeps an unknown figure unknown and lists a post once', async () => {
    zernioApi.mockResolvedValue({ topMedia: [post({})], recentMedia: [post({}), post({ id: '2', mediaType: 'VIDEO' })], recentlySearchedCount: 4, weeklySearchLimit: 30 });
    const r = await hashtagPosts(['a'], 'tiles');
    expect(r.posts.map((p) => p.external_id)).toEqual(['1', '2']);
    expect(r.posts[0]).toMatchObject({ likes: null, views: null, comments: 3, author_handle: null, thumbnail_url: 'https://cdn/x' });
    expect(r.posts[1].thumbnail_url).toBeNull();
    expect([r.tags_used, r.tags_limit]).toEqual([4, 30]);
  });

  it('tries the next account only when this one cannot do the read', async () => {
    zernioApi.mockRejectedValueOnce(refused(400, 'instagram_hashtag_search_requires_facebook_login')).mockResolvedValueOnce({ topMedia: [], recentMedia: [] });
    await expect(hashtagPosts(['a', 'b'], 'tiles')).resolves.toMatchObject({ posts: [] });
    zernioApi.mockRejectedValueOnce(refused(400, 'instagram_business_discovery_requires_facebook_login'));
    await expect(creatorRead(['a'], 'x', 25)).rejects.toMatchObject({ kind: 'facebook_login_needed' });
    zernioApi.mockReset().mockRejectedValue(refused(502, 'platform_api_error'));
    await expect(hashtagPosts(['a', 'b'], 'tiles')).rejects.toMatchObject({ kind: 'upstream' });
    expect(zernioApi).toHaveBeenCalledTimes(1);
    zernioApi.mockReset().mockRejectedValue(refused(429, 'instagram_hashtag_search_limit_reached'));
    await expect(hashtagPosts(['a'], 'tiles')).rejects.toMatchObject({ kind: 'hashtag_limit' });
  });

  it('finds the video of a creator post, and nothing for a picture or licensed music', async () => {
    const stored = { external_id: '1', author_handle: 'x', search_query: null };
    const answer = (over: object) => zernioApi.mockResolvedValueOnce({ profile: { username: 'x' }, media: [post(over)] });
    answer({ mediaType: 'VIDEO' });
    expect(await videoUrlOf(['a'], stored)).toBe('https://cdn/x');
    answer({ mediaType: 'VIDEO', mediaUrl: null });
    expect(await videoUrlOf(['a'], stored)).toBeNull();
    answer({});
    expect(await videoUrlOf(['a'], stored)).toBeNull();
  });

  it('joins words into one Greek or Latin hashtag and refuses the rest', () => {
    expect(cleanTag('#Bathroom Tiles')).toBe('bathroomtiles');
    expect(cleanTag('Πλακάκια Μπάνιου')).toBe('πλακάκιαμπάνιου');
    expect(cleanTag('https://x.com/a')).toBeNull();
  });
});
