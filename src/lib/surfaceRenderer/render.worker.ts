import { renderSurface } from './render';

self.onmessage = (e: MessageEvent<Parameters<typeof renderSurface>>) => {
  try {
    const out = renderSurface(...e.data);
    postMessage({ ok: true, out }, { transfer: [out.data.buffer] });
  } catch (err) {
    postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
