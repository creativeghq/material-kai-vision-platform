import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error plain ESM .js with no type declarations
import worker from '../../cloudflare/app-worker/src/index.js';

const SHELL = '<html><head><!--SEO--><title>App</title><!--/SEO--></head><body></body></html>';
const env = {
  SUPABASE_URL: 'https://db.test',
  SUPABASE_ANON_KEY: 'anon',
  ASSETS: { fetch: async () => new Response(SHELL, { status: 200, headers: { etag: 'x' } }) },
};
const get = (path: string): Promise<Response> => worker.fetch(new Request(`https://app.test${path}`), env);
const upstream = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
const doc = (over: Record<string, unknown>) => ({
  id: '1', slug: 's', title: 'T', summary: 'S', metadata: {}, created_at: '2026-01-01', updated_at: '2026-01-01', ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('app Worker: a failed read is not an absent page', () => {
  it('answers 503 without noindex when the article read fails', async () => {
    upstream(500, { message: 'down' });
    const res = await get('/knowledge-base/live-article');
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBeTruthy();
    expect(await res.text()).not.toContain('noindex');
  });

  it('still answers 404 + noindex for an article that does not exist', async () => {
    upstream(200, []);
    const res = await get('/knowledge-base/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('noindex');
  });

  it('does not publish a truncated sitemap when the entries RPC fails', async () => {
    upstream(500, { message: 'down' });
    const res = await get('/sitemap.xml');
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves a malformed percent-escape as not found instead of throwing', async () => {
    upstream(200, []);
    expect((await get('/knowledge-base/%E0%A4%A')).status).toBe(404);
  });
});

describe('app Worker: a missing page file is not remembered', () => {
  const missing = { ...env, ASSETS: { fetch: async () => new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } }) } };
  it('sends the 404 with no-store', async () => {
    const res = await worker.fetch(new Request('https://app.test/assets/gone-abc.js'), missing);
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('app Worker: article text reaches the head intact', () => {
  it('does not expand replacement patterns found in a title', async () => {
    upstream(200, [doc({ title: "Under 50$' & $` tiles" })]);
    const body = await (await get('/knowledge-base/s')).text();
    expect(body.match(/<!--SEO-->/g)).toHaveLength(1);
    expect(body).toContain('<title>Under 50$&#39; &amp; $` tiles');
  });

  it('keeps link targets out of the fallback description', async () => {
    upstream(200, [doc({ summary: null, content_markdown: '![a](https://x.test/i.png) See [our tiles](https://x.test/t) now' })]);
    const body = await (await get('/knowledge-base/s')).text();
    expect(body).toContain('content="See our tiles now"');
  });
});
