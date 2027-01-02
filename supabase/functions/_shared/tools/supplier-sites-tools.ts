import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';
import { stageApproval } from './approval-gate.ts';
import { resolveCompanyInWorkspace } from './crm-tools.ts';

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const refuse = (error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ success: false, error, ...extra });

/** Passwords never pass through here: the reader returns only whether one is saved. */
export const createManageSupplierSitesTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void, jwt?: string) =>
  tool(async (args: {
    action: 'find' | 'add'; query?: string; company?: string; url?: string; username?: string;
    customer_number?: string; sells?: string; confirm?: boolean;
  }) => {
    const denied = await moduleGate(workspaceId, 'crm');
    if (denied) return denied;
    if (!jwt) return refuse('Supplier sites are read and changed as you, and this session carries no sign-in.');
    const db = callerDbClient(jwt, userId, workspaceId);

    if (args.action === 'find') {
      const { data, error } = await db.rpc('get_supplier_sites', { p_workspace_id: workspaceId, p_company_id: null, p_query: args.query ?? null });
      if (error) return refuse(error.message);
      const sites = ((data ?? []) as any[]).map((s) => ({
        company_id: s.company_id, name: s.company, website: s.url, sells: s.sells,
        categories: s.categories.map((c: { name: string }) => c.name).join(', ') || null, login_saved: s.has_password,
      }));
      onChunk?.({ type: 'supplier_sites_list', data: { count: sites.length, companies: sites.slice(0, 50) } });
      return JSON.stringify({
        success: true, query: args.query ?? null, count: sites.length, sites: sites.slice(0, 50),
        note: sites.length
          ? 'The sign-in details are on the company page in the CRM, under B2B Login. You cannot read a password.'
          : 'No saved supplier site matches. That says nothing about whether such a supplier exists.',
      });
    }

    if (!args.company || !args.url) return refuse('State the company and its website.');
    const r = await resolveCompanyInWorkspace(workspaceId, undefined, args.company);
    if (!r.company) return refuse(r.error ?? 'Not found.', { candidates: r.candidates });
    if (args.confirm !== true) {
      const { confirm: _confirm, ...input } = args;
      return stageApproval(onChunk, {
        tool: 'manage_supplier_sites', toolkit_id: 'crm', input,
        title: `Save ${args.url} for ${r.company.name}?`,
        summary: `Sells: ${args.sells ?? 'not given'}. Username: ${args.username ?? 'not given'}. Add the password yourself on the company page, under B2B Login.`,
      });
    }
    const { error } = await db.rpc('save_supplier_site', {
      p_company_id: r.company.id, p_url: args.url, p_id: null, p_label: null, p_username: args.username ?? null,
      p_customer_number: args.customer_number ?? null, p_sells: args.sells ?? null, p_notes: null, p_password: null,
    });
    if (error) return refuse(error.message);
    return JSON.stringify({ success: true, company: r.company.name, next: 'The password is added by the user on the company page, under B2B Login.' });
  }, {
    name: 'manage_supplier_sites',
    description: 'Supplier websites where we buy with a business (B2B) login. "find" returns the sites for a category, product or brand, for example "electrical" or "cables"; use it when the catalogue has no match for something we want to buy, or when asked where we can buy it. "add" saves a site for a company already in the CRM. Never ask for a password or repeat one: the user types it on the company page, under B2B Login.',
    schema: z.object({
      action: z.enum(['find', 'add']).describe('What to do'),
      query: z.string().max(200).optional().describe('find: category, product, brand or site name, in English as categories are. Omit for all'),
      company: z.string().optional().describe('add: the supplier, as named in the CRM'),
      url: z.string().max(500).optional().describe('add: the website or its login page'),
      username: z.string().max(200).optional().describe('add: the username or email we sign in with'),
      customer_number: z.string().max(120).optional().describe('add: our customer number with them'),
      sells: z.string().max(2000).optional().describe('add: products and brands they sell, as the user said'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });
