import type { HubId } from '@/config/nav-items';
import type { Capability } from '@/auth/roleCapabilities';
import type { ToolkitDefinition } from './types';
import { AGENTS } from './agents';
import { TOOLKITS } from './toolkits';

/**
 * Toolkit → Hub mapping — lets the toolkit picker group clusters by the
 * SAME Hubs as the app launcher, so "toolkits under each Hub" lines up with the menu. Toolkits with
 * no entry (core, tech-radar, sub-agents, admin-misc) fall into an "Other" group. Kept as a map
 * (not a per-entry field) so it's one readable place and doesn't touch every TOOLKITS row.
 */
export const TOOLKIT_HUB: Record<string, HubId> = {
  // Marketing
  'google-ads': 'marketing',
  'creative-studio': 'marketing',
  mentions: 'marketing', 'job-research': 'marketing', 'flows-toolkit': 'marketing', social: 'marketing', 'social-research': 'marketing',
  'email-marketing': 'marketing', messaging: 'service', inbox: 'service', mail: 'service', reviews: 'service',
  'price-monitoring': 'sales',
  'signals-hiring': 'marketing', 'signals-technographics': 'marketing', 'signals-intent': 'marketing', 'signals-described': 'marketing',
  'seo-research': 'marketing', 'seo-domain': 'marketing', 'seo-backlinks': 'marketing',
  'seo-content': 'marketing', 'seo-multi-engine': 'marketing', 'seo-composite': 'marketing', 'seo-pages': 'marketing', 'seo-article': 'marketing',
  // The newest SEO cluster and the only one that was missing from both maps: unmapped toolkits
  // fall into the picker's "Other" group beside core and admin-misc, so AI Search Visibility sat
  // apart from the seven siblings it belongs with — findable only by someone already scrolling.
  'ai-visibility': 'marketing',
  // Nine clusters were in neither map, not just this one, so they all landed in the same catch-all
  // group. Placed from the hub the matching NAV item already uses rather than a fresh opinion —
  // Real Estate is hub 'sales' in SIDEBAR_NAV_ITEMS, so its toolkit is too.
  'website-embed': 'marketing',
  // Sales
  quotes: 'sales', 'knowledge-graph': 'sales', b2b: 'sales', crm: 'sales', appointments: 'sales',
  'custom-fields': 'sales',
  'real-estate': 'sales', sourcing: 'sales', calculators: 'sales',
  // Web Research sits beside B2B rather than under Marketing: the questions it answers here are
  // sourcing and competitor ones — who makes this, who already represents it in our market — and
  // b2b_company_search is the tool people reach for it alongside.
  'web-research': 'sales',
  // Finance
  stock: 'finance', finance: 'finance', contracts: 'finance',
  'trip-expenses': 'finance', travel: 'finance', expenses: 'finance', 'company-assets': 'finance',
  // Studio
  catalogs: 'studio', 'catalog-ingestion': 'studio', 'field-registry': 'studio', 'ops-desk': 'operator', 'presentation-sheets': 'studio', projects: 'studio', construction: 'studio', generation: 'studio',
  'project-assessment': 'studio',
  'showroom-scenes': 'studio',
  'finance-assessment': 'finance',
  'real-estate-assessment': 'sales',
  // People
  hr: 'people', 'my-hr': 'people',
};

export function getToolkitHub(id: string): HubId | undefined {
  return TOOLKIT_HUB[id];
}

const APPROX_TOKENS_PER_TOOL = 250;

/** Approximate token cost of a toolkit (rough — useful for the picker UI). */
export function toolkitTokenEstimate(toolkit: ToolkitDefinition): number {
  return toolkit.tool_ids.length * APPROX_TOKENS_PER_TOOL;
}

/** Get all toolkits the user can see, filtered by role + module enablement. */
export function getAccessibleToolkits(
  role: 'viewer' | 'member' | 'admin' | 'owner',
  enabledModules: string[] = [],
  can?: (capability: Capability) => boolean,
): ToolkitDefinition[] {
  const isAdmin = role === 'admin' || role === 'owner';
  return TOOLKITS.filter((t) => {
    if (t.adminOnly && !isAdmin) return false;
    if (t.moduleSlug && !enabledModules.includes(t.moduleSlug)) return false;
    if (t.capability && can && !(typeof t.capability === 'string' ? [t.capability] : t.capability).some(can)) return false;
    return true;
  });
}

/** Resolve a list of toolkit IDs to a deduped list of tool IDs. */
export function resolveToolkitsToTools(toolkitIds: string[]): string[] {
  const out = new Set<string>();
  for (const tk of TOOLKITS) {
    if (toolkitIds.includes(tk.id) || tk.alwaysOn) {
      for (const id of tk.tool_ids) out.add(id);
    }
  }
  return [...out];
}

/**
 * Toolkit → owning AGENT ids (backend AGENT_CONFIGS agent ids, incl. the Agent-Fabric specialists
 * Hermes/Edith/Trinity/Pepper/Vision). This is the source of truth the toolkit PICKER uses to scope
 * clusters to the selected agent — the frontend `AGENTS` catalog only lists kai/interior-designer/
 * demo, so a computed heuristic could never attribute e.g. the Social toolkit to Hermes. Mirrors
 * the specialist tool lists in supabase/functions/agent-chat/agents.ts (AGENT_CONFIGS). `kai` owns
 * everything (generalist), so it's implicit — omit it here and add it in getToolkitOwnerAgents.
 */
export const TOOLKIT_AGENTS: Record<string, string[]> = {
  // Marketing → Edith
  'seo-research': ['marketing'], 'seo-domain': ['marketing'], 'seo-backlinks': ['marketing'],
  'seo-content': ['marketing'], 'seo-multi-engine': ['marketing'], 'seo-composite': ['marketing'], 'seo-pages': ['marketing'],
  'seo-article': ['marketing'], mentions: ['marketing'], 'email-marketing': ['marketing'],
  // Same omission, worse consequence: with no owning agent the picker cannot scope this cluster
  // to Edith, so selecting her hid the one toolkit that answers "do LLMs mention us at all".
  'ai-visibility': ['marketing'],
  'google-ads': ['marketing'],
  // Social + WhatsApp + Inbox + Reviews → Hermes (the comms agent)
  social: ['social-media'], 'social-research': ['social-media'], messaging: ['social-media'], inbox: ['social-media'], reviews: ['social-media'],
  // Finance / quotes → Trinity
  quotes: ['erp'], finance: ['erp'], 'knowledge-graph': ['erp', 'product-business'],
  // Product & business → Pepper
  catalogs: ['product-business'], b2b: ['product-business'], 'tech-radar': ['product-business'],
  'field-registry': ['product-business'],
  'job-research': ['product-business'], 'price-monitoring': ['product-business'], crm: ['product-business'],
  'signals-hiring': ['product-business'], 'signals-technographics': ['product-business'], 'signals-intent': ['product-business'],
  'signals-described': ['product-business'],
  // Studio / interior → Vision
  generation: ['interior-designer'], 'presentation-sheets': ['interior-designer'],
  projects: ['interior-designer', 'erp'],
  // Same two owners as the projects cluster: Vision runs the engagement, Trinity reads its money.
  'project-assessment': ['interior-designer', 'erp'],
  // Trinity owns the books; Baxter owns the listings.
  'finance-assessment': ['erp'],
  'real-estate-assessment': ['property-advisor'],
  // Contracts → Trinity (finance/legal) — also on kai via the generalist
  contracts: ['erp'],
  // Real estate + the viewings calendar → Baxter. Baxter is the ONLY specialist that binds
  // `manage_real_estate` and `manage_appointments`, and it owned no cluster at all until now:
  // the picker scopes to the selected agent, so picking Baxter hid the one toolkit it exists
  // for and left it with nothing but the three always-on clusters — the ai-visibility shape
  // one row up, on a whole agent instead of one cluster.
  'real-estate': ['property-advisor'], appointments: ['property-advisor'],
  // Operating expenses + the storefront widget → Trinity. Both are bound by `erp` in full and
  // by no other specialist; `expenses` in particular was invisible from every browse surface
  // while Trinity is the agent that books them.
  expenses: ['erp'], 'website-embed': ['erp'],
  // Admin/analysis helpers
  'sub-agents': ['marketing', 'product-business'],
  // `admin-misc` is deliberately NOT owned by a specialist. It holds the platform-ops trio
  // (checkServerHealth / querySentry / queryDatabase — a service-role reader with no tenancy of
  // its own) beside two utilities, and declaring Edith and Pepper its owners offered them a
  // cluster whose tools they mostly do not bind. The honest resolution is the other direction
  // from the clusters above: an ops grab-bag belongs to the operator, so it stays on the
  // generalist.
};

/**
 * The hidden generalist. It owns every toolkit, which is why it is listed FIRST by
 * `getToolkitOwnerAgents` — and why `owners[0]` must never be read as "the agent to
 * run this". Use `resolveToolkitAgent` for that.
 */
export const GENERALIST_AGENT_ID = 'kai';

export function getToolkitOwnerAgents(toolkit: ToolkitDefinition): string[] {
  // kai (the generalist) owns every toolkit; specialists own the clusters in TOOLKIT_AGENTS.
  if (TOOLKIT_AGENTS[toolkit.id]) return ['kai', ...TOOLKIT_AGENTS[toolkit.id]];
  // Fallback for unmapped clusters: compute from the (partial) frontend catalog.
  const owners = new Set<string>();
  for (const a of AGENTS) {
    const agentToolIds = new Set(a.tools.map((t) => t.id));
    if (toolkit.tool_ids.some((tid) => agentToolIds.has(tid))) owners.add(a.id);
  }
  owners.add('kai');
  return [...owners];
}

/**
 * The clusters an agent is PICKED FOR — its own, excluding the generalist's implicit
 * ownership of everything and excluding the always-on Core/Web/Calculators every agent
 * carries. This is what the canvas empty state offers, so choosing Vision from the agent
 * dropdown answers with staging/sheets/projects instead of the same three always-on
 * clusters every other agent shows.
 */
export function getAgentSignatureToolkits(
  agentId: string,
  role: 'viewer' | 'member' | 'admin' | 'owner' = 'member',
  enabledModules: string[] = [],
  can?: (capability: Capability) => boolean,
): ToolkitDefinition[] {
  const order = Object.keys(TOOLKIT_AGENTS);
  return getAccessibleToolkits(role, enabledModules, can)
    .filter((t) => !t.alwaysOn && (TOOLKIT_AGENTS[t.id] ?? []).includes(agentId))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** Which agent should run a toolkit's quick-start, given who is selected right now. */
export function resolveToolkitAgent(toolkit: ToolkitDefinition, currentAgentId: string): string {
  const owners = getToolkitOwnerAgents(toolkit);
  if (owners.includes(currentAgentId)) return currentAgentId;
  return owners.find((a) => a !== GENERALIST_AGENT_ID) ?? owners[0] ?? currentAgentId;
}
