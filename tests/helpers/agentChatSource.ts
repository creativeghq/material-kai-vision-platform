import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Access, ToolGroup } from '../../supabase/functions/agent-chat/tools/binding';
import { DESIGN_TOOLS } from '../../supabase/functions/agent-chat/tools/design';
import { FINANCE_TOOLS } from '../../supabase/functions/agent-chat/tools/finance';
import { MARKETING_TOOLS } from '../../supabase/functions/agent-chat/tools/marketing';
import { OPERATOR_TOOLS } from '../../supabase/functions/agent-chat/tools/operator';
import { PROJECTS_TOOLS } from '../../supabase/functions/agent-chat/tools/projects';
import { SALES_TOOLS } from '../../supabase/functions/agent-chat/tools/sales';
import { SEO_TOOLS } from '../../supabase/functions/agent-chat/tools/seo';
import { WORKSPACE_TOOLS } from '../../supabase/functions/agent-chat/tools/workspace';

const DIR = 'supabase/functions/agent-chat/';

/** In the order a turn runs, so a test may ask what comes before what. */
export const AGENT_CHAT_FILES = [
  ...['runtime', 'emptyReply', 'toolLog', 'foundProducts', 'graph', 'models', 'routing'].map((f) => `lib/${f}`),
  'agents', 'lib/recoverReply',
  ...['types', 'customerThread', 'toolkits', 'media', 'systemPrompt', 'demo', 'websites'].map((f) => `turn/${f}`),
  ...['binding', 'workspace', 'sales', 'seo', 'marketing', 'finance', 'projects', 'operator', 'design', 'index'].map((f) => `tools/${f}`),
  ...['toolBinder', 'directTool', 'executeTurn', 'conversation'].map((f) => `turn/${f}`),
  ...['access', 'memory', 'billing'].map((f) => `lib/${f}`),
  'index', 'turn/streamTurn',
].map((f) => `${DIR}${f}.ts`);

const fromDisk = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

export const agentChatSource = (read: (path: string) => string = fromDisk): string => AGENT_CHAT_FILES.map(read).join('\n')
  .replaceAll("'../../_shared/", "'../_shared/");

const GROUPS: ToolGroup[] = [
  ...WORKSPACE_TOOLS, ...SALES_TOOLS, ...SEO_TOOLS, ...MARKETING_TOOLS, ...FINANCE_TOOLS, ...PROJECTS_TOOLS, ...OPERATOR_TOOLS, ...DESIGN_TOOLS,
];

export const TOOL_ACCESS = new Map<string, Access>(GROUPS.flatMap((g) => g.ids.map((id) => [id, g.access] as const)));

export function toolBuild(factory: string): string {
  const src = agentChatSource();
  const at = src.indexOf(`m.${factory}(`);
  return at < 0 ? '' : src.slice(at, src.indexOf('),', at) + 1).replace(/\s+/g, ' ');
}
