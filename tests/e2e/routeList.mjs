export const ROUTE_LIST = [
  // Public (no auth)
  '/auth',
  '/tools', '/tools/price-scan', '/tools/mention-scan',
  '/tools/project-plan', '/tools/heat-pump', '/tools/heating-cost',
  '/tools/interior-design-cost',
  '/tools/tile-calculator', '/tools/tile-installation',
  '/knowledge-base', '/brands',
  // Core authed
  '/', '/profile', '/moodboard', '/agent-hub', '/compare',
  '/blueprints', '/projects', '/portal', '/market-trends',
  '/billing/subscriptions', '/billing/credits',
  '/apps', '/search-hub', '/requests', '/templates', '/shared', '/settings',
  // Previously white-screened / capability- & entitlement-gated
  '/finance', '/quotes', '/discover', '/crm', '/sales', '/pos', '/network',
  '/inbox', '/trip-expenses',
  '/supplier-portal',
  // Admin (operator-only)
  '/admin', '/admin/agents', '/admin/system-health', '/admin/search', '/admin/billing',
  '/admin/platform', '/admin/approvals', '/admin/ingestion-quality', '/admin/website-quality', '/push-notifications',
  '/admin/operations', '/admin/modules', '/admin/background-agents',
  '/admin/data-health', '/admin/knowledge-base', '/admin/materials-data',
  '/flows', '/admin/data-import', '/admin/agent-ops', '/admin/ai-configs',
  '/admin/monitoring', '/admin/supplier-claims',
];
