import type { AgentDescriptor, AgentToolEntry } from './types';
import { ASSISTANT_TOOLS } from './tools/assistant';
import { BUSINESS_TOOLS } from './tools/business';
import { JOBS_AND_SIGNALS_TOOLS } from './tools/jobsAndSignals';
import { PROJECTS_TOOLS } from './tools/projects';
import { SEO_TOOLS } from './tools/seo';
import { RESEARCH_TOOLS } from './tools/research';
import { OPERATIONS_TOOLS } from './tools/operations';

const KAI_TOOLS: AgentToolEntry[] = [
  ...ASSISTANT_TOOLS,
  ...BUSINESS_TOOLS,
  ...JOBS_AND_SIGNALS_TOOLS,
  ...PROJECTS_TOOLS,
  ...SEO_TOOLS,
  ...RESEARCH_TOOLS,
  ...OPERATIONS_TOOLS,
];

const INTERIOR_DESIGNER_TOOLS: AgentToolEntry[] = [
  {
    id: 'material_search', name: 'Material Search', category: 'Search',
    desc: 'Find materials matching the design request.',
    examples: [
      'Find me 5 rugs for a Mediterranean living room',
    ],
  },
  {
    id: 'analyze_inspiration_url', name: 'Inspiration URL', category: 'Search',
    credits: 1,
    desc: 'Pull design tokens from any webpage and match against the catalog.',
    examples: [
      'Analyze https://www.pinterest.com/pin/12345',
    ],
  },
  {
    id: 'generate_3d', name: '3D Generation', category: 'Generation',
    desc: 'Generate a 3D render via Replicate or Gemini. Async — returns a job ID.',
    examples: [
      'Render a modern Athens loft kitchen with a light stone floor',
    ],
  },
  {
    id: 'apply_lighting_preset', name: 'Lighting Preset', category: 'Generation',
    imageRequired: true,
    desc: 'Re-render an existing room image under a different lighting preset (Natural Daylight / Golden Hour / Showroom Spots / etc.).',
    examples: [
      'Re-render this room under "Golden Hour" lighting',
    ],
  },
  {
    id: 'generate_video', name: 'Interior Video', category: 'Generation',
    imageRequired: true, credits: 20,
    desc: 'Animate a room image into a video — walkthrough, product spotlight, before/after, floorplan flythrough or a 9:16 social reel. 12–40 credits depending on model.',
    examples: [
      'Make a walkthrough video from this render',
      'Turn this into a 9:16 social reel',
    ],
  },
  {
    id: 'generate_gemini', name: 'Design / Edit Image', category: 'Generation',
    desc: 'Generate or edit an interior image — redesign, targeted edit, copy a style, render a floor plan, product shot, or a seamless material texture.',
    examples: [
      'Change the floor to warm wood and make the walls warmer',
      'Redesign this room in a japandi style',
    ],
  },
  {
    id: 'virtual_staging', name: 'Virtual Staging', category: 'Generation',
    imageRequired: true,
    desc: 'Furnish an empty room photo with AI-generated furniture in a chosen style.',
    examples: [
      'Stage this empty living room in a Scandinavian style',
    ],
  },
  {
    id: 'manage_client_view', name: 'Client Package', category: 'Generation',
    desc: 'Put a project\'s drawings, sheets, quote and walkthrough on one client view, by id.',
    examples: [
      'Add the kitchen drawings and the accepted quote to the client view of the Papadopoulos project',
    ],
  },
  {
    id: 'save_to_moodboard', name: 'Save to Moodboard', category: 'Generation',
    desc: 'Create a moodboard, or save a render, a video or your own photo to one.',
    examples: [
      'Save the last render to my "Kifisia Loft" moodboard',
      'Create a moodboard called "Beach House" and put this photo in it',
    ],
  },
  {
    id: 'generate_presentation_sheet', name: 'Presentation Sheet', category: 'Generation',
    desc: 'Build A3 moodboard sheets (material board / color palette / concept board / lighting plan / annotated render / etc.).',
    examples: [
      'Generate a concept board for moodboard "Modern Athens Loft"',
    ],
  },
];

export const AGENTS: AgentDescriptor[] = [
  {
    id: 'kai',
    name: 'KAI Agent',
    description: 'Material intelligence — search, sub-agents, B2B, SEO, mentions, presentation sheets, pricing. The default agent for most queries.',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: KAI_TOOLS,
  },
  {
    id: 'interior-designer',
    name: 'Interior Designer',
    description: 'AI-powered interior design with spatial analysis and material matching. 3D + lighting + VR generation.',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: INTERIOR_DESIGNER_TOOLS,
  },
  {
    id: 'demo',
    name: 'Demo Agent',
    description: 'Platform showcase — admin only.',
    allowedRoles: ['admin', 'owner'],
    tools: [],
  },
];

/** Get the agent the user can invoke given their role. Filters tool list by RBAC. */
export function getAccessibleAgents(role: 'viewer' | 'member' | 'admin' | 'owner'): AgentDescriptor[] {
  const isAdmin = role === 'admin' || role === 'owner';
  return AGENTS
    .filter((a) => a.allowedRoles.includes(role))
    .map((a) => ({
      ...a,
      tools: a.tools.filter((t) => isAdmin || !t.adminOnly),
    }));
}

/** Find a tool by id across all agents. */
export function findTool(toolId: string): AgentToolEntry | undefined {
  for (const a of AGENTS) {
    const t = a.tools.find((x) => x.id === toolId);
    if (t) return t;
  }
  return undefined;
}
