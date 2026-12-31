import { renderSurface, type Raster } from '@/lib/surfaceRenderer';

/** `renderSurface` off the main thread. Aborting stops the work, not just the wait for it. */
export function renderSurfaceAsync(args: Parameters<typeof renderSurface>, signal?: AbortSignal): Promise<Raster> {
  if (signal?.aborted) return Promise.reject(new DOMException('Render superseded', 'AbortError'));
  if (typeof Worker === 'undefined') return Promise.resolve().then(() => renderSurface(...args));
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../../../lib/surfaceRenderer/render.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => { w.terminate(); reject(new DOMException('Render superseded', 'AbortError')); };
    const done = () => { w.terminate(); signal?.removeEventListener('abort', stop); };
    signal?.addEventListener('abort', stop, { once: true });
    w.onmessage = (e: MessageEvent<{ ok: true; out: Raster } | { ok: false; error: string }>) => {
      done();
      if (e.data.ok === true) resolve(e.data.out); else reject(new Error(e.data.error));
    };
    w.onerror = (e) => { done(); reject(new Error(e.message || 'Render failed')); };
    w.postMessage(args);
  });
}
