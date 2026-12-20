import { callerDbClient } from '../caller-client.ts';
import { localISODateIn } from '../calendar.ts';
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

export const createManageMerchandiseTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void, jwt?: string) =>
  tool(async (args: {
    action: 'list' | 'add' | 'close'; company?: string; factory?: string; holder?: string; item_name?: string; merch_type?: string;
    quantity?: number; total_cost?: number; currency?: string; sent_on?: string; item_id?: string; outcome?: 'returned' | 'gone';
    ended_on?: string; notes?: string; confirm?: boolean;
  }) => {
    const denied = await moduleGate(workspaceId, 'crm');
    if (denied) return denied;
    if (!jwt) return refuse('Merchandise is read and changed as you, and this session carries no sign-in.');
    const db = callerDbClient(jwt, userId, workspaceId);
    const find = async (name?: string): Promise<{ id: string | null; name: string | null; error?: string; candidates?: unknown }> => {
      if (!name) return { id: null, name: null };
      const r = await resolveCompanyInWorkspace(workspaceId, undefined, name);
      return r.company ? { id: r.company.id, name: r.company.name } : { id: null, name: null, error: r.error ?? 'Not found.', candidates: r.candidates };
    };

    if (args.action === 'list') {
      const company = await find(args.company);
      if (company.error) return refuse(company.error, { candidates: company.candidates });
      const { data, error } = await db.rpc('get_merchandise_register', { p_workspace_id: workspaceId, p_company_id: company.id, p_contact_id: null });
      if (error) return refuse(error.message);
      const items = (data.items as any[]).map((i) => ({
        item: i.item_name, type: i.type_label, quantity: i.quantity, total_cost: i.total_cost, currency: i.currency,
        factory: i.factory, who_has_it: i.holder ?? 'With us', sent_on: i.sent_on, status: i.status, item_id: i.id,
      }));
      onChunk?.({ type: 'merchandise_list', data: { count: items.length, items: items.map(({ item_id: _id, ...i }) => i) } });
      return JSON.stringify({
        success: true, company: company.name, count: items.length, items: items.slice(0, 100), summary: data.summary, by_holder: data.by_holder,
        note: 'A null cost is not known, never zero.',
      });
    }

    if (args.action === 'close') {
      if (!args.item_id || !args.outcome) return refuse('Pass the item_id from "list" and the outcome: returned or gone.');
      const { data: row, error } = await db.from('crm_merchandise').select('item_name, status')
        .eq('id', args.item_id).eq('workspace_id', workspaceId).maybeSingle();
      if (error) return refuse(error.message);
      if (!row || row.status !== 'in_place') return refuse('No such item is in place now.');
      const endedOn = args.ended_on ?? localISODateIn('Europe/Athens');
      if (args.confirm !== true) {
        const { confirm: _confirm, ...input } = args;
        return stageApproval(onChunk, {
          tool: 'manage_merchandise', toolkit_id: 'crm', input: { ...input, ended_on: endedOn },
          title: `Mark "${row.item_name}" as ${args.outcome}?`, summary: `From ${endedOn} it no longer counts as in place.`,
        });
      }
      const { data: done, error: closeErr } = await db.from('crm_merchandise').update({ status: args.outcome, ended_on: endedOn })
        .eq('id', args.item_id).eq('workspace_id', workspaceId).eq('status', 'in_place').select('id');
      if (closeErr) return refuse(closeErr.message);
      return done?.length ? JSON.stringify({ success: true }) : refuse('The item was already closed.');
    }

    if (!args.item_name || !args.merch_type) return refuse('State what was sent and its type.');
    const { data: types, error: typesErr } = await db.from('reference_vocabularies').select('value, label')
      .eq('vocabulary_key', 'merchandise_types').eq('active', true).order('sort_order');
    if (typesErr) return refuse(typesErr.message);
    const asked = args.merch_type.trim().toLowerCase();
    const type = types?.find((t: any) => t.value === asked || t.label.toLowerCase() === asked);
    if (!type) return refuse('Unknown type. Use one of these.', { types: types?.map((t: any) => t.label) });
    const factory = await find(args.factory);
    if (factory.error) return refuse(`Factory: ${factory.error}`, { candidates: factory.candidates });
    const holder = await find(args.holder);
    if (holder.error) return refuse(`Who has it: ${holder.error}`, { candidates: holder.candidates });
    const sentOn = args.sent_on ?? localISODateIn('Europe/Athens');
    const quantity = args.quantity ?? 1;
    const currency = args.currency ?? 'EUR';
    if (args.confirm !== true) {
      const { confirm: _confirm, ...input } = args;
      return stageApproval(onChunk, {
        tool: 'manage_merchandise', toolkit_id: 'crm', input: { ...input, sent_on: sentOn },
        title: `Add "${args.item_name}" to the merchandise?`,
        summary: `${quantity} x ${type.label}. From ${factory.name ?? 'no factory'}. With ${holder.name ?? 'us'}. Sent ${sentOn}. Total cost ${args.total_cost == null ? 'not given' : `${args.total_cost} ${currency}`}.`,
      });
    }
    const { error } = await db.from('crm_merchandise').insert({
      workspace_id: workspaceId, created_by: userId, factory_company_id: factory.id, holder_company_id: holder.id,
      item_name: args.item_name.trim(), merch_type: type.value, quantity, total_cost: args.total_cost ?? null,
      currency, sent_on: sentOn, notes: args.notes ?? null,
    });
    if (error) return refuse(error.message);
    return JSON.stringify({ success: true, item: args.item_name, with: holder.name ?? 'us' });
  }, {
    name: 'manage_merchandise',
    description: 'Merchandise register: promotional material factories send out (display stands, sample boards, catalogues, signs), who has each piece, how many, and the total cost. "list" shows all of it or one company\'s, whether that company sent it or has it; "add" records something sent; "close" marks an item returned or gone. Never invent a cost or a quantity. Samples lent to a customer with a return date are not merchandise.',
    schema: z.object({
      action: z.enum(['list', 'add', 'close']).describe('What to do'),
      company: z.string().optional().describe('list: a factory or a company that has merchandise. Omit for everything'),
      item_name: z.string().max(200).optional().describe('add: what was sent'),
      merch_type: z.string().optional().describe('add: the type, for example Display Stand, Sample Board, Catalogue'),
      quantity: z.number().positive().optional().describe('add: how many pieces, 1 if omitted'),
      total_cost: z.number().nonnegative().optional().describe('add: cost of all pieces together. Omit when not known'),
      currency: z.string().length(3).optional().describe('add: ISO currency, EUR if omitted'),
      factory: z.string().optional().describe('add: the factory that sent it'),
      holder: z.string().optional().describe('add: the company that has it. Omit when we keep it'),
      sent_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('add: date sent, YYYY-MM-DD, today if omitted'),
      notes: z.string().max(2000).optional().describe('add: anything else to remember'),
      item_id: z.string().uuid().optional().describe('close: the item, from list'),
      outcome: z.enum(['returned', 'gone']).optional().describe('close: returned = it came back, gone = lost, broken or thrown away'),
      ended_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('close: the date, YYYY-MM-DD, today if omitted'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });
