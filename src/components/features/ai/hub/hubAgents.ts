// Agent definitions with RBAC and default models
export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  /** Tailwind text-color class driving the AgentAvatar face via currentColor. */
  color: string;
  requiredRole: 'viewer' | 'member' | 'admin' | 'owner';
  available: boolean;
  /** Not runnable from chat. Shown in the picker as a disabled "Coming soon" teaser. */
  comingSoon?: boolean;
  defaultModel: string; // Default AI model for this agent
}

export const AGENTS: AgentDefinition[] = [
  {
    id: 'orchestrator',
    name: 'JARVIS',
    description: 'Orchestrator — routes you to the right specialist automatically',
    color: 'text-blue-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'interior-designer',
    name: 'Vision',
    description: 'Interior design, image & 3D generation, staging, moodboards',
    color: 'text-violet-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'product-business',
    name: 'Pepper',
    description: 'Catalogs, B2B research, product knowledge-graph, tech radar, jobs',
    color: 'text-amber-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'marketing',
    name: 'Edith',
    description: 'SEO research & audits, content, brand-mention & LLM visibility',
    color: 'text-emerald-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'property-advisor',
    name: 'Baxter',
    description: 'Real estate — listings, valuations, viewings, offers, leads, lettings',
    color: 'text-teal-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'erp',
    name: 'Trinity',
    description: 'Finance & quotes — build quotes + branded PDFs, account overviews',
    color: 'text-rose-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'social-media',
    name: 'Hermes',
    description: 'Publish & schedule social posts, read social analytics',
    color: 'text-sky-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'demo',
    name: 'Demo',
    description: 'Platform showcase demos',
    color: 'text-cyan-500',
    requiredRole: 'admin',
    available: true,
    defaultModel: 'anthropic/claude-haiku-5-5',
  },
  // Stark and Veritas run as Agent Ops sub-agents (#570), not as chat agents — shown disabled.
  {
    id: 'developer',
    name: 'Stark',
    description: 'Autonomous code & build agent — writes, runs, and ships changes in a sandbox',
    color: 'text-orange-500',
    requiredRole: 'member',
    available: false,
    comingSoon: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'qa-reviewer',
    name: 'Veritas',
    description: 'QA & code-review agent — verifies, tests, and audits work in a sandbox',
    color: 'text-teal-500',
    requiredRole: 'member',
    available: false,
    comingSoon: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  // Hidden: the generalist that JARVIS falls back to, and the target of legacy
  // `?agent=kai` deep-links. Not shown in the picker (available:false) — users
  // pick JARVIS (orchestrator), which routes to it when no specialist fits.
  {
    id: 'kai',
    name: 'JARVIS',
    description: 'Generalist — material intelligence & everything not owned by a specialist',
    color: 'text-blue-500',
    requiredRole: 'member',
    available: false,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
];
