import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

import { reloadWithFreshAssets } from '@/utils/staleAssets';

/** Drop-in replacement for React.lazy that survives stale-deploy chunk failures. */
const RELOAD_GUARD_KEY = 'lazyWithRetry:reloaded';

export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await factory();
      // A stale chunk can RESOLVE to `undefined`, and React then white-screens reading `.default`.
      if (!mod || typeof mod.default === 'undefined') {
        throw new Error('lazyWithRetry: module resolved without a default export');
      }
      try { window.sessionStorage.removeItem(RELOAD_GUARD_KEY); } catch { /* ignore */ }
      return mod;
    } catch (err) {
      let alreadyReloaded = false;
      try { alreadyReloaded = window.sessionStorage.getItem(RELOAD_GUARD_KEY) === '1'; } catch { /* ignore */ }

      if (!alreadyReloaded) {
        try { window.sessionStorage.setItem(RELOAD_GUARD_KEY, '1'); } catch { /* ignore */ }
        void reloadWithFreshAssets();
        // Keep the Suspense fallback up while the reload happens.
        return new Promise<{ default: T }>(() => { /* never resolves */ });
      }
      throw err;
    }
  });
}

export default lazyWithRetry;
