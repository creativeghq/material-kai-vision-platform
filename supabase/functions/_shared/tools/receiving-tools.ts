// Receiving and delivery notes from chat: supplier movements waiting at the door, count
// differences, issued delivery notes with no invoice, and the draft invoice that bills them.

// deno-lint-ignore-file no-explicit-any

// `tool` is typed non-generically on purpose, as in stock-tools.ts.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';
import { stageApproval } from './approval-gate.ts';
import { attachPartyNames, type PartyNamePair } from './record-labels.ts';

const LIST_MAX = 100;
// delivery_notes carries no foreign key to either party table, so the names cannot be embedded.
const NOTE_PARTIES: PartyNamePair[] = [
  { idField: 'customer_company_id', nameField: 'customer' },
  { idField: 'customer_contact_id', nameField: 'customer', table: 'crm_contacts' },
];

export const createManageReceivingTool = (
  userId: string,
  workspaceId: string | null,
  jwt: string | null,
  onChunk?: (chunk: any) => void,
) => {
  const fail = (error: string) => JSON.stringify({ success: false, error });

  return tool(
    async ({ action, include_closed, customer_query, delivery_note_ids, confirm }: any) => {
      const gate = await moduleGate(workspaceId, 'stock');
      if (gate) return gate;
      const ws = workspaceId!;
      const db = callerDbClient(jwt, userId, ws);

      if (action === 'waiting') {
        const { data, error } = await db.rpc('list_inbound_movements', { p_workspace: ws, p_scope: 'awaiting', p_limit: LIST_MAX });
        if (error) return fail(error.message);
        const items = ((data ?? []) as any[]).map((m) => ({
          document: [m.series, m.aa].filter(Boolean).join('-') || m.mark,
          supplier: m.issuer_name ?? m.issuer_vat,
          dispatch_date: m.dispatch_date ?? m.issue_date,
          vehicle: m.vehicle_number,
          lines: (m.lines ?? []).length,
          receipt_state: m.receipt?.state ?? null,
          collection_state: m.collection?.state ?? null,
          aade_error: m.collection?.transmission_error ?? m.receipt?.transmission_error ?? null,
        }));
        onChunk?.({ type: 'receiving_waiting', items, timestamp: Date.now() });
        return JSON.stringify({
          success: true, count: items.length, truncated: items.length === LIST_MAX, items,
          note: 'The receipt itself is counted and filed in Warehouse → Scan, with the goods in front of the person.',
        });
      }

      if (action === 'differences') {
        const { data, error } = await db.rpc('inbound_receipt_differences', { p_workspace: ws, p_open_only: !include_closed });
        if (error) return fail(error.message);
        const items = (data ?? []) as any[];
        onChunk?.({
          type: 'receiving_differences',
          items: items.map((d) => ({ document: d.document, supplier: d.supplier, deadline: d.deadline_at, payment_held: d.payment_held })),
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, count: items.length, items });
      }

      const financeGate = await moduleGate(ws, 'sales-finance');
      if (financeGate) return financeGate;

      if (action === 'uninvoiced_notes') {
        const { data, error } = await db.from('delivery_notes')
          .select('id, delivery_note_number, issued_at, move_purpose, order_id, customer_company_id, customer_contact_id')
          .eq('workspace_id', ws).eq('kind', 'dispatch').eq('status', 'issued').is('invoice_id', null)
          .is('return_of_inbound_document_id', null).is('fiscal_cancellation_mark', null)
          .or('move_purpose.is.null,move_purpose.in.(1,2)')
          .order('issued_at', { ascending: true }).limit(LIST_MAX);
        if (error) return fail(error.message);
        const orderIds = [...new Set((data ?? []).map((n: any) => n.order_id).filter(Boolean))];
        const billed = new Set<string>();
        if (orderIds.length) {
          const { data: inv, error: invErr } = await db.from('invoices').select('order_id').in('order_id', orderIds).neq('status', 'void');
          if (invErr) return fail(invErr.message);
          for (const i of inv ?? []) billed.add((i as any).order_id);
        }
        const q = String(customer_query ?? '').trim().toLowerCase();
        const named = await attachPartyNames(db, ((data ?? []) as any[]).filter((n) => !billed.has(n.order_id)), NOTE_PARTIES);
        const items = named.map((n: any) => ({
          id: n.id, number: n.delivery_note_number, issued_at: n.issued_at,
          customer: n.customer ?? null,
        })).filter((n: any) => !q || (n.customer ?? '').toLowerCase().includes(q));
        onChunk?.({
          type: 'receiving_uninvoiced_notes',
          items: items.map((n: any) => ({ number: n.number, customer: n.customer, issued_at: n.issued_at })), timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, count: items.length, truncated: (data ?? []).length === LIST_MAX, items });
      }

      if (action === 'invoice_notes') {
        const ids = [...new Set((delivery_note_ids ?? []) as string[])];
        if (!ids.length) return fail('Give delivery_note_ids from uninvoiced_notes.');
        const { data: noteRows, error } = await db.from('delivery_notes')
          .select('id, delivery_note_number, customer_company_id, customer_contact_id')
          .eq('workspace_id', ws).in('id', ids);
        if (error) return fail(error.message);
        const notes = await attachPartyNames(db, (noteRows ?? []) as any[], NOTE_PARTIES);
        if (notes.length !== ids.length) return fail('One of those delivery notes is not in this workspace.');
        const numbers = notes.map((n: any) => n.delivery_note_number ?? 'draft').join(', ');
        const customers = [...new Set(notes.map((n: any) => n.customer ?? 'no customer'))];
        if (customers.length > 1) return fail(`One invoice is for one customer; these are for ${customers.join(' and ')}.`);
        if (!confirm) {
          return stageApproval(onChunk, {
            tool: 'manage_receiving', input: { action, delivery_note_ids: ids },
            title: `Create one draft invoice for ${ids.length} delivery note${ids.length === 1 ? '' : 's'}`,
            summary: `${customers[0]}: ${numbers}. The invoice stays a draft until you issue it.`,
            danger: false, toolkit_id: 'stock',
          });
        }
        const { data: invoiceId, error: e2 } = await db.rpc('delivery_notes_to_invoice', { p_ids: ids });
        if (e2) return fail(e2.message);
        onChunk?.({
          type: 'receiving_invoice_created',
          items: [{ customer: customers[0], delivery_notes: numbers, status: 'draft', link: `/finance/invoices/${invoiceId}` }],
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, invoice_id: invoiceId, status: 'draft', link: `/finance/invoices/${invoiceId}` });
      }

      return fail(`unknown action: ${action}`);
    },
    {
      name: 'manage_receiving',
      description: [
        'Goods coming in and delivery notes going out, for the current workspace.',
        'Actions:',
        '  waiting          → supplier movements (myDATA delivery notes) whose receipt is not confirmed yet, including any',
        '                     own-vehicle collection AADE refused or has not answered.',
        '  differences      → deliveries where the count did not match the document: short, over or damaged, with the',
        '                     deadline and whether the supplier payment is held. include_closed adds the settled ones.',
        '  uninvoiced_notes → our issued delivery notes that no invoice bills yet. Optional customer_query.',
        '  invoice_notes    → ONE draft invoice for several delivery notes of the SAME customer. Give delivery_note_ids from',
        '                     uninvoiced_notes. Shows an Approve/Decline card first; never set confirm yourself.',
        'Counting goods and filing the receipt with AADE are done by a person in Warehouse → Scan, never from chat.',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['waiting', 'differences', 'uninvoiced_notes', 'invoice_notes']),
        include_closed: z.boolean().optional().describe('differences: also list the settled ones.'),
        customer_query: z.string().optional().describe('uninvoiced_notes: part of the customer name.'),
        delivery_note_ids: z.array(z.string().uuid()).max(50).optional().describe('invoice_notes: ids from uninvoiced_notes.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
