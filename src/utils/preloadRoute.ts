/** Starts a signed-in visitor's page code while the session and workspace checks still run. */
const PAGES: Record<string, () => Promise<unknown>> = {
  '': () => import('@/pages/Index'),
  finance: () => import('@/pages/Admin/FinancePage'),
  crm: () => import('@/modules/crm/pages/CRMPage'),
  'agent-hub': () => import('@/pages/AgentHub'),
  inbox: () => import('@/pages/Inbox/InboxPage'),
  discover: () => import('@/pages/DiscoverPage'),
  profile: () => import('@/pages/UserProfilePage'),
  network: () => import('@/pages/MarketplaceNetworkPage'),
};

export function preloadCurrentRoute(): void {
  try {
    const segments = window.location.pathname.split('/').filter(Boolean);
    if (segments.length > 1) return;
    const load = PAGES[segments[0] ?? ''];
    if (load && Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k))) load().catch(() => undefined);
  } catch { /* storage blocked: the route loads its own code as before */ }
}
