import { type Capability, roleHasCapability } from '../../_shared/roleCapabilities.generated.ts';
import { TOOLKIT_CLUSTERS } from '../../_shared/toolkitClusters.generated.ts';
import { AGENT_CONFIGS } from '../agents.ts';
import { ROUTABLE_SPECIALISTS } from '../lib/routing.ts';
import { getAgentSystemPrompt, supabase } from '../lib/runtime.ts';

/** Bound for every agent and part of no toolkit: asking the person something is not an opt-in. */
export const META_TOOLS = ['load_toolkit', 'request_input'];

/**
 * A curated specialist binds its WHOLE kit. One with HOME clusters binds those and loads the rest on
 * demand, because every bound tool is sent again with each model call.
 */
const CURATED_SPECIALISTS = new Set(['erp', 'product-business', 'marketing', 'social-media', 'property-advisor']);

const SPECIALIST_HOME_CLUSTERS: Record<string, string[]> = {
  'product-business': ['b2b', 'knowledge-graph', 'crm'],
  erp: ['quotes', 'expenses', 'finance', 'stock', 'crm', 'projects', 'contracts', 'admin-misc'],
  marketing: ['seo-research', 'seo-domain', 'seo-article', 'seo-pages', 'ai-visibility', 'google-ads', 'creative-studio'],
  'social-media': ['social', 'inbox', 'messaging', 'reviews'],
  'property-advisor': ['real-estate', 'real-estate-assessment', 'appointments'],
  // Not curated: home ADDS generation, since nearly every turn of its loaded it on demand.
  'interior-designer': ['generation'],
};

/** A toolkit opens only for a role holding its capability. */
export function roleMayUseCluster(role: string, id: string): boolean {
  const capability = TOOLKIT_CLUSTERS[id]?.capability;
  return !capability || roleHasCapability(role, capability as Capability[]);
}

/** Tools no toolkit open to this role carries. */
export function toolsDeniedToRole(role: string): Set<string> {
  const open = new Set(Object.keys(TOOLKIT_CLUSTERS).filter((id) => roleMayUseCluster(role, id)).flatMap((id) => TOOLKIT_CLUSTERS[id].tool_ids));
  return new Set(Object.values(TOOLKIT_CLUSTERS).flatMap((c) => c.tool_ids).filter((t) => !open.has(t)));
}

export interface ToolSelection {
  /** Everything this agent may use this turn, after the customer clamp. */
  permittedToolIds: Set<string>;
  boundToolIds: Set<string>;
  boundMetaTools: string[];
  activeToolkitIds: string[];
  /** Set when the agent loads part of its kit on demand. */
  homeClusters: string[] | undefined;
}

/** Which of an agent's tools start bound, from the toolkits the person picked and the agent's own. */
export function selectTools(agentId: string, permitted: string[], selectedToolkits: string[], forCustomer: boolean): ToolSelection {
  const boundMetaTools = forCustomer ? [] : META_TOOLS;
  const wanted = new Set<string>(boundMetaTools);
  for (const [id, def] of Object.entries(TOOLKIT_CLUSTERS)) {
    if (def.alwaysOn || selectedToolkits.includes(id)) for (const t of def.tool_ids) wanted.add(t);
  }
  // An Agent Ops turn is about the platform: catalog search cost 30–45s per review turn.
  const chosenToolkits = selectedToolkits.filter((id) => !TOOLKIT_CLUSTERS[id]?.alwaysOn);
  if (chosenToolkits.length === 1 && chosenToolkits[0] === 'ops-desk') {
    for (const t of TOOLKIT_CLUSTERS['core']?.tool_ids ?? []) if (t !== 'find_records') wanted.delete(t);
  }
  const homeClusters = SPECIALIST_HOME_CLUSTERS[agentId];
  for (const c of homeClusters ?? []) for (const t of TOOLKIT_CLUSTERS[c]?.tool_ids ?? []) wanted.add(t);

  const boundToolIds = new Set(
    CURATED_SPECIALISTS.has(agentId) && !homeClusters ? permitted : permitted.filter((t) => wanted.has(t)),
  );
  for (const m of boundMetaTools) boundToolIds.add(m);

  const permittedToolIds = new Set(permitted);
  const activeToolkitIds = Object.entries(TOOLKIT_CLUSTERS)
    .filter(([, def]) => {
      const own = def.tool_ids.filter((t) => permittedToolIds.has(t));
      return own.length > 0 && own.every((t) => boundToolIds.has(t));
    })
    .map(([id]) => id);
  return { permittedToolIds, boundToolIds, boundMetaTools, activeToolkitIds, homeClusters };
}

let audited = false;

/** Once per cold start: a tool in no toolkit, or an agent with no prompt, is a silent loss otherwise. */
export function auditAgentsOnce(): void {
  if (audited) return;
  audited = true;
  auditToolkits();
  void auditPrompts().catch((e) => console.warn('[agent-chat] agent prompt audit failed', e));
}

function auditToolkits() {
  const homed = new Set<string>(META_TOOLS);
  for (const def of Object.values(TOOLKIT_CLUSTERS)) for (const t of def.tool_ids) homed.add(t);
  const orphans = new Set<string>();
  for (const cfg of Object.values(AGENT_CONFIGS) as any[]) for (const t of (cfg?.tools ?? [])) if (!homed.has(t)) orphans.add(t);
  if (orphans.size) console.error(`[agent-chat] ORPHANED TOOLS — declared on an agent but in NO toolkit (stripped at startup, unreachable via load_toolkit): ${[...orphans].join(', ')}`);
}

async function auditPrompts() {
  // Distinct real agent ids — AGENT_CONFIGS also holds legacy aliases pointing at 'kai'.
  const agentIds = [...new Set(Object.values(AGENT_CONFIGS).map((c: any) => c?.id).filter(Boolean))];
  const missing: string[] = [];
  await Promise.all(agentIds.map(async (id: string) => {
    try { await getAgentSystemPrompt(supabase, id); } catch { missing.push(id); }
  }));
  if (missing.length) {
    console.error(
      `[agent-chat] AGENTS WITH NO LOADABLE PROMPT — every turn on these throws before the ` +
      `model is reached: ${missing.join(', ')}. Fix at /admin/ai-configs (prompt_type='agent', ` +
      `category=<id>); note the editor SHOWS prompt_text but the runtime reads system_prompt.`,
    );
  }
  // The orchestrator can only route to an agent that exists. A slug here with no
  // AGENT_CONFIGS entry means a routed turn dies on "Unknown agent".
  const unknown = ROUTABLE_SPECIALISTS.filter((s) => !AGENT_CONFIGS[s.slug]).map((s) => s.slug);
  if (unknown.length) {
    console.error(`[agent-chat] ROUTABLE SPECIALISTS WITH NO AGENT CONFIG: ${unknown.join(', ')}`);
  }
}
