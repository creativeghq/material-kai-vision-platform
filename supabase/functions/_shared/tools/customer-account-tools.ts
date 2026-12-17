/** The four tools a CUSTOMER's own conversation may use to read their OWN account. */

// `tool` is typed non-generically ON PURPOSE — see the same note in inbox-tools.ts. Inferring
// @langchain/core's generic graph into every tool module is what pushes agent-chat past the edge
// typecheck's memory ceiling.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { invoiceDisplayNumber } from '../finance/documentNumber.generated.ts';
import type { DbClient } from '../supabase-client.ts';
import { listCustomerSalesOrders } from '../customer-orders.ts';

/** Names of the tools this module builds. The clamp allowlist and the guard test both read it. */
export const CUSTOMER_ACCOUNT_TOOL_NAMES = [
  'get_account_statement',
  'list_open_invoices',
  'list_quotes_and_projects',
  'list_orders',
] as const;

export interface CustomerAccountScope {
  workspaceId: string;
  /** The CRM contact resolved from the THREAD's customer participant. Never from a message. */
  contactId: string;
  /** The company the platform links that contact to (`threadCustomerParty`), or null. */
  companyId: string | null;
  /** Public app origin, for building a payment link out of a token a tool returned. */
  publicAppUrl: string;
}

const unreadable = (what: string) => JSON.stringify({
  success: false,
  error: `Could not read ${what} just now.`,
  note: 'This is a failure, not an empty account. Tell the customer you cannot see it right now and a colleague will follow up; never say they owe nothing.',
});

export function createCustomerAccountTools(db: DbClient, scope: CustomerAccountScope): unknown[] {
  return [
    tool(
      async () => {
        const { data, error } = await db
          .from('vw_customer_aging_buckets')
          .select('currency, total_outstanding, not_due, due_0_30, due_31_90, due_90_plus, max_days_overdue, open_doc_count')
          .eq('workspace_id', scope.workspaceId)
          .eq('customer_contact_id', scope.contactId);
        if (error) return unreadable('the account balance');
        const rows = (data || []) as Array<Record<string, unknown>>;
        if (!rows.length) {
          return JSON.stringify({ has_balance: false, message: 'No outstanding balance on record.' });
        }
        const byCurrency = new Map<string, Array<Record<string, unknown>>>();
        for (const r of rows) {
          const cur = String(r.currency || 'EUR');
          byCurrency.set(cur, [...(byCurrency.get(cur) ?? []), r]);
        }
        const balances = [...byCurrency.entries()].map(([currency, group]) => {
          const sum = (k: string) => group.reduce((a, r) => a + Number(r[k] || 0), 0);
          return {
            currency,
            total_outstanding: sum('total_outstanding'),
            not_due: sum('not_due'),
            due_0_30: sum('due_0_30'),
            due_31_90: sum('due_31_90'),
            due_90_plus: sum('due_90_plus'),
            open_document_count: sum('open_doc_count'),
            max_days_overdue: Math.max(0, ...group.map((r) => Number(r.max_days_overdue || 0))),
          };
        });
        return JSON.stringify({
          has_balance: true,
          balances,
          ...(balances.length > 1 ? { note: 'The balance is in more than one currency. State each one separately; never add them together.' } : {}),
        });
      },
      {
        name: 'get_account_statement',
        description:
          "The balance of the customer you are TALKING TO, per currency, split into aging buckets (not yet due, "
          + '0-30, 31-90, and 90+ days overdue), the total owed, how many documents are open, and '
          + 'the most overdue day count. Use for any question about how much they owe or their '
          + 'statement. Takes no arguments — it can only ever read this conversation\'s customer.',
        schema: z.object({}),
      },
    ),

    tool(
      async () => {
        const { data, error } = await db.from('invoices')
          .select('internal_number, display_number, amount_due, currency, due_at, status, pay_token, pay_token_expires_at')
          .eq('workspace_id', scope.workspaceId).eq('customer_contact_id', scope.contactId)
          .gt('amount_due', 0).order('due_at', { ascending: true }).limit(10);
        if (error) return unreadable('the open invoices');
        const now = Date.now();
        const rows = ((data || []) as Array<Record<string, unknown>>).map((r) => {
          // An expired token is not a link. Emitting one anyway sends the customer to a dead page
          // and makes the assistant look like it invented the URL.
          const tokenOk = r.pay_token
            && (!r.pay_token_expires_at || new Date(String(r.pay_token_expires_at)).getTime() > now);
          return {
            number: invoiceDisplayNumber(r),
            amount_due: Number(r.amount_due || 0),
            currency: r.currency || 'EUR',
            due_at: r.due_at,
            status: r.status,
            pay_url: tokenOk ? `${scope.publicAppUrl}/pay/${r.pay_token}` : null,
          };
        });
        return JSON.stringify(rows);
      },
      {
        name: 'list_open_invoices',
        description:
          'The unpaid or partially-paid invoices of the customer you are TALKING TO: document '
          + 'number, amount still due, currency, due date, status, and a secure payment link when '
          + 'one is available. Use to itemise what is open or to give them a way to pay. Only ever '
          + 'share a payment link this tool returned — never construct one. Takes no arguments.',
        schema: z.object({}),
      },
    ),

    tool(
      async () => {
        const [{ data: quotes, error: qErr }, { data: projects, error: pErr }] = await Promise.all([
          db.from('quotes').select('quote_number, name, status, grand_total, currency, created_at')
            .eq('customer_contact_id', scope.contactId)
            .order('created_at', { ascending: false }).limit(8),
          db.from('projects').select('name, status, created_at')
            .eq('client_contact_id', scope.contactId)
            .order('created_at', { ascending: false }).limit(8),
        ]);
        if (qErr || pErr) return unreadable('the quotes and projects');
        return JSON.stringify({ quotes: quotes || [], projects: projects || [] });
      },
      {
        name: 'list_quotes_and_projects',
        description:
          'The recent quotes (with status and total) and projects of the customer you are TALKING '
          + 'TO. Use for questions about their quotes, proposals, or project status. For orders '
          + 'use list_orders. Takes no arguments.',
        schema: z.object({}),
      },
    ),

    tool(
      async () => {
        // The same read the member's context rail makes (`listCustomerSalesOrders`): sales
        // orders of this contact OR their company, settlement from `get_order_settlements`. One
        // derivation, so the assistant cannot deny an order the rail beside it shows.
        try {
          const orders = await listCustomerSalesOrders(db, {
            workspaceId: scope.workspaceId,
            party: { contactId: scope.contactId, companyId: scope.companyId },
          });
          return JSON.stringify(orders.map((o) => ({
            number: o.order_number,
            status: o.status,
            payment_status: o.payment_status,
            outstanding: o.outstanding,
            total: o.total,
            currency: o.currency,
            placed_at: o.created_at,
          })));
        } catch (e) {
          // A failed read is not "no orders" — say so, so the reply hands off instead of denying.
          return JSON.stringify({ error: `orders could not be read: ${(e as Error).message}` });
        }
      },
      {
        name: 'list_orders',
        description:
          'The recent orders of the customer you are TALKING TO: order number, fulfilment status, '
          + 'payment status, amount still owed, total and the date it was placed. Use for "where is '
          + 'my order", "has it shipped", "is it paid". Takes no arguments.',
        schema: z.object({}),
      },
    ),
  ];
}
