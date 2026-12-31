import { captureException } from '../../_shared/sentry.ts';
import type { Access, ToolContext, ToolGroup } from './binding.ts';
import { DESIGN_TOOLS } from './design.ts';
import { FINANCE_TOOLS } from './finance.ts';
import { MARKETING_TOOLS } from './marketing.ts';
import { OPERATOR_TOOLS } from './operator.ts';
import { PROJECTS_TOOLS } from './projects.ts';
import { SALES_TOOLS } from './sales.ts';
import { SEO_TOOLS } from './seo.ts';
import { WORKSPACE_TOOLS } from './workspace.ts';

/** One file makes them all together: the Inbox for members, plus Gmail for the platform's own staff. */
const MAIL_TOOLS: ToolGroup = {
  access: 'everyone',
  ids: [
    'mail_search', 'mail_read', 'mail_attachment', 'mail_book_bill', 'mail_reply', 'mail_update', 'mail_sender_to_crm', 'mail_rules', 'mail_templates',
  ],
  build: async (wanted, c) => {
    const { createMailTools } = await import('../../_shared/tools/mail-tools.ts');
    const isOperator = await c.isOperatorSession();
    return createMailTools({ userId: c.userId, workspaceId: c.workspaceId, jwt: c.userJwt, isOperator, onChunk: c.onChunk }, wanted);
  },
};

export const TOOL_GROUPS: ToolGroup[] = [
  ...WORKSPACE_TOOLS, ...SALES_TOOLS, ...SEO_TOOLS, ...MARKETING_TOOLS,
  ...FINANCE_TOOLS, ...PROJECTS_TOOLS, ...OPERATOR_TOOLS, ...DESIGN_TOOLS, MAIL_TOOLS,
];

/** Builds the wanted tools this person may have. A tool file that fails to load costs its own tools, never the turn. */
export async function buildTools(
  wanted: ReadonlySet<string>, context: ToolContext, may: (access: Access) => Promise<boolean>,
): Promise<any[]> {
  const built = await Promise.all(TOOL_GROUPS.map(async (g) => {
    const ids = g.ids.filter((id) => wanted.has(id));
    if (ids.length === 0 || !(await may(g.access))) return [];
    try {
      return await g.build(ids, context);
    } catch (e) {
      console.error(`[agent-chat] tools failed to load: ${ids.join(', ')}`, e);
      void captureException(e instanceof Error ? e : new Error(String(e)), {
        tags: { function_name: 'agent-chat', area: 'agent-tools' }, extra: { tools: ids },
      }).catch(() => {});
      return [];
    }
  }));
  return built.flat();
}
