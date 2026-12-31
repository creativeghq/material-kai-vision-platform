import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getOptimizedImageUrl, IMAGE_PRESETS } from '@/utils/imageUrl';
// @ts-expect-error plain ESM .js with no type declarations
import worker from '../../cloudflare/app-worker/src/index.js';
// @ts-expect-error plain ESM .js with no type declarations
import { IMG_QUALITY } from '../../cloudflare/app-worker/src/img.js';

const STORE = 'https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/';
const env = { SUPABASE_URL: 'https://bgbavxtjlbvgplozizxu.supabase.co', ASSETS: { fetch: async () => new Response('shell') } };
const get = (path: string, init?: RequestInit): Promise<Response> => worker.fetch(new Request(`https://app.test${path}`, init), env);
const picture = (status = 200, type = 'image/webp') => {
  const f = vi.fn(async (..._a: unknown[]) => new Response('x', { status, headers: { 'Content-Type': type } }));
  vi.stubGlobal('fetch', f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe('resized pictures', () => {
  it('asks only for a size the Worker serves', () => {
    expect(Object.values(IMAGE_PRESETS).map(String).sort()).toEqual(Object.keys(IMG_QUALITY).sort());
    expect(getOptimizedImageUrl(`${STORE}pdf-tiles/a/b.jpg`, 'preview')).toBe('https://app.materialshub.gr/img/600/pdf-tiles/a/b.jpg');
    expect(getOptimizedImageUrl('https://example.com/x.jpg', 'preview')).toBe('https://example.com/x.jpg');
  });

  it('resizes our own picture and drops the query, which would spend the allowance again', async () => {
    const f = picture();
    const res = await get('/img/600/pdf-tiles/a/b%20c.jpg?v=2', { headers: { Accept: 'image/webp' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('max-age');
    expect(f.mock.calls[0]).toEqual([`${STORE}pdf-tiles/a/b%20c.jpg`, { cf: { image: { width: 600, quality: 80, fit: 'scale-down', format: 'webp' } } }]);
  });

  it.each([[500, 'image/webp'], [200, 'text/html']])('sends the visitor to the original when resizing fails (%s %s)', async (status, type) => {
    picture(status, type);
    const res = await get('/img/256/pdf-tiles/a.jpg');
    expect([res.status, res.headers.get('Location'), res.headers.get('Cache-Control')]).toEqual([302, `${STORE}pdf-tiles/a.jpg`, 'no-store']);
  });

  it.each(['/img/601/pdf-tiles/a.jpg', '/img/600/', '/img/600/..%2f..%2fauth', '/img/600/%2e%2e%2fx', '/img/x'])('refuses %s without fetching', async (path) => {
    const f = picture();
    expect((await get(path)).status).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });

  it('nothing asks Supabase to resize, where the allowance is 100 pictures a month', () => {
    const hits = execFileSync('git', ['grep', '-lE', 'render/image|transform: \\{ *(width|height|quality)', '--', 'src', 'supabase/functions', 'cloudflare'], { encoding: 'utf8' }).trim().split('\n');
    expect(hits, 'use getOptimizedImageUrl').toEqual(['supabase/functions/messaging-api/actions/avatars.ts']);
  });
});

describe('a photo the assistant reads', () => {
  const png = (w: number, h: number) => {
    const b = new Uint8Array(64);
    b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return b;
  };
  const asked = async (w: number, h: number) => {
    vi.resetModules();
    const seen: string[] = [];
    vi.doMock('../../supabase/functions/_shared/fetch-image', () => ({
      fetchImageGuarded: async (u: string) => { seen.push(u); return { bytes: png(w, h), mimeType: 'image/png' }; },
    }));
    const { inlineImageForModel } = await import('../../supabase/functions/_shared/model-images');
    expect(await inlineImageForModel(`${STORE}generation-images/p.png`)).toMatch(/^data:image\/png;base64,/);
    return seen;
  };

  it('is the original when that is small enough, else the 1200px copy', async () => {
    expect(await asked(1200, 1568)).toEqual([`${STORE}generation-images/p.png`]);
    expect(await asked(3000, 1000)).toEqual([`${STORE}generation-images/p.png`, 'https://app.materialshub.gr/img/1200/generation-images/p.png']);
  });
});
