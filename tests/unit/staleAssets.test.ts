// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { refetchFailedAssets } from '../../src/utils/staleAssets';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a page file the browser remembers as missing', () => {
  it('is fetched again past the browser cache, and files that loaded are left alone', async () => {
    const at = (path: string, responseStatus?: number) => ({ name: `${window.location.origin}${path}`, responseStatus });
    performance.getEntriesByType = vi.fn(() => [
      at('/assets/ok.js', 200), at('/assets/gone.js', 404), at('/assets/unknown.js'), at('/api/x', 404),
    ]) as never;
    const fetcher = vi.fn(async () => new Response(''));
    vi.stubGlobal('fetch', fetcher);
    await refetchFailedAssets();
    expect(fetcher.mock.calls).toEqual([
      [`${window.location.origin}/assets/gone.js`, { cache: 'reload' }],
      [`${window.location.origin}/assets/unknown.js`, { cache: 'reload' }],
    ]);
  });
});
