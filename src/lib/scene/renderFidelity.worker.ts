import { checkRenderFidelity, type FidelityTarget, type Rgba } from './renderFidelity';

interface Job { capture: Rgba; render: Rgba; idPass: Rgba; targets: FidelityTarget[] }

self.onmessage = (e: MessageEvent<Job>) => {
  const { capture, render, idPass, targets } = e.data;
  try {
    postMessage({ ok: true, verdict: checkRenderFidelity(capture, render, idPass, targets) });
  } catch (err) {
    postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
