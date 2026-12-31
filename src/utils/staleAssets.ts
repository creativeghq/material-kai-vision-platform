const GUARD = 'mk-chunk-reload-at';

/** A stored "not found" survives a plain reload; `cache: 'reload'` replaces the stored copy. */
export async function refetchFailedAssets(): Promise<void> {
  const base = `${window.location.origin}/assets/`;
  const entries = performance.getEntriesByType('resource') as (PerformanceEntry & { responseStatus?: number })[];
  const failed = [...new Set(entries.filter((e) => e.name.startsWith(base) && !(e.responseStatus && e.responseStatus < 400)).map((e) => e.name))];
  const all = Promise.allSettled(failed.map((url) => fetch(url, { cache: 'reload' })));
  await Promise.race([all, new Promise((done) => setTimeout(done, 5000))]);
}

export async function reloadWithFreshAssets(): Promise<void> {
  try { await refetchFailedAssets(); } catch { /* the reload is still worth trying */ }
  window.location.reload();
}

/** Once per 5 minutes across all callers, so two of them cannot loop each other. */
export function reloadOnceForNewDeploy(): boolean {
  try {
    const last = Number(sessionStorage.getItem(GUARD) || 0);
    if (Date.now() - last < 300000) return false;
    sessionStorage.setItem(GUARD, String(Date.now()));
  } catch {
    return false;
  }
  void reloadWithFreshAssets();
  return true;
}
