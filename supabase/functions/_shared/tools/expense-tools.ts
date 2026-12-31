/** Expense Tools — agent-chat surface for business operating expenses (rent, utilities, fees…). */

import { computeExpenseSplit } from '../finance/expense-math.ts';
import { moduleGate } from './module-gate.ts';
import { attachPartyNames } from './record-labels.ts';
import { mentionsMyDataFeed } from '../finance/mydata-intent.ts';
import { findOrCreateParty } from '../crm-party.ts';
import { localISODateIn } from '../calendar.ts';
import { postgrestSafeIlikeTerm } from '../order-intake/match.ts';
import { stageApproval } from './approval-gate.ts';
import { CREDIT_FILING_TYPE, FILING_STATE_LABEL, MYDATA_VAT_RATE, expenseFilingType, purchaseKindOf, vatReturnField, type FilingState } from '../finance/expenseFiling.generated.ts';
import { PAYMENT_METHODS } from '../paymentVocabulary.generated.ts';

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
function svc() { return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY); }
import { callerDbClient } from '../caller-client.ts';
/**
 * User-scoped client, for the RPCs that ask WHO IS CALLING rather than which workspace.
 *
 * `assert_workspace_member` exempts `service_role`, so most reads here can use the service client
 * with an explicit `workspace_id`. `is_workspace_finance_manager` does NOT: it is `auth.uid()` in
 * `workspace_members` and nothing else, so a service-role caller is not a finance manager and
 * `workspace_inbound_status` returns NO ROW — an unconfigured-looking answer for a workspace that
 * is configured, which is the silent zero this tool exists to close, not to ship.
 */
function userClient(jwt: string | undefined, userId: string, workspaceId: string) {
  return callerDbClient(jwt, userId, workspaceId);
}

const BUSINESS_TZ = 'Europe/Athens';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Base-currency units per one `currency` unit on `onDate`, from the ECB reference table; null = no rate on file. */
async function fxRateToBase(sb: any, workspaceId: string, currency: string, onDate: string): Promise<number | null> {
  const fs = await sb.from('finance_settings').select('base_currency').eq('workspace_id', workspaceId).maybeSingle();
  if (fs.error) throw fs.error;
  const base = String(fs.data?.base_currency || 'EUR').toUpperCase();
  const cur = currency.toUpperCase();
  if (cur === base) return 1;
  const [a, b] = await Promise.all([
    sb.rpc('fx_rate_to_eur', { p_currency: cur, p_date: onDate }),
    sb.rpc('fx_rate_to_eur', { p_currency: base, p_date: onDate }),
  ]);
  if (a.error) throw a.error;
  if (b.error) throw b.error;
  if (a.data == null || b.data == null || !(Number(b.data) > 0)) return null;
  return Number(a.data) / Number(b.data);
}

/** Cash never leaves a bank account: it names the cash drawer when there is one, else no account. */
async function paidFromAccount(sb: any, workspaceId: string, method?: string): Promise<string | null> {
  let q = sb.from('finance_bank_accounts').select('id').eq('workspace_id', workspaceId).eq('is_active', true);
  q = method === 'cash' ? q.eq('kind', 'cash') : q.neq('kind', 'cash');
  const { data, error } = await q.order('is_default', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

const noRate = (cur: string, day: string) => JSON.stringify({
  success: false,
  error: `There is no reference exchange rate for ${cur} on ${day}, so the payment's value in your base currency is unknown. Record this payment from Finance → Payables, where the rate can be entered.`,
});

/** Find (or create) an expense-side finance category by name. */
async function resolveCategory(workspaceId: string, name: string): Promise<{ id: string; name: string }> {
  const sb = svc();
  const found = await sb.from('finance_categories')
    .select('id, name').eq('workspace_id', workspaceId).in('kind', ['expense', 'both'])
    .ilike('name', name.trim()).limit(1).maybeSingle();
  if (found.data?.id) return { id: found.data.id, name: found.data.name };
  const ins = await sb.from('finance_categories')
    .insert({ workspace_id: workspaceId, name: name.trim(), kind: 'expense' }).select('id, name').single();
  if (ins.error) throw ins.error;
  return { id: ins.data.id, name: ins.data.name };
}

/** Find (or create) a supplier/payee company by name. supplier_bills requires a counterparty. */
async function resolvePayee(workspaceId: string, name: string): Promise<{ id: string; name: string }> {
  const sb = svc();
  const party = await findOrCreateParty(sb, 'crm_companies', workspaceId, { name },
    { name: name.trim(), is_supplier: true, is_customer: false });
  if (party.status === 'unavailable' || party.status === 'failed') throw new Error(party.message);
  if (party.status === 'found') {
    const { error } = await sb.from('crm_companies').update({ is_supplier: true }).eq('id', party.id).eq('workspace_id', workspaceId);
    if (error) throw error;
  }
  return { id: party.id, name: party.name };
}

/** Resolve a FILING target by name — an expense card or a building. */
async function resolveFilingTarget(
  workspaceId: string,
  table: 'trip_expense_reports' | 'properties',
  nameColumn: 'title',
  value: string,
): Promise<{ ok: true; id: string; name: string } | { ok: false; error: string }> {
  const what = table === 'properties' ? 'property' : 'expense card';
  const q = value.trim();
  const sb = svc();
  const res = await sb.from(table)
    .select(`id, ${nameColumn}`).eq('workspace_id', workspaceId)
    .ilike(nameColumn, `%${q}%`).limit(5);
  if (res.error) return { ok: false, error: res.error.message };
  const rows = (res.data ?? []) as Array<Record<string, string>>;
  if (rows.length === 0) {
    return { ok: false, error: `No ${what} matching "${q}". It has to exist first — I will not create one to file an expense against.` };
  }
  if (rows.length > 1) {
    const names = rows.map((r) => r[nameColumn]).filter(Boolean).join(', ');
    return { ok: false, error: `More than one ${what} matches "${q}": ${names}. Which one?` };
  }
  return { ok: true, id: rows[0].id, name: rows[0][nameColumn] };
}

// ───────────────────────────── record_expense ─────────────────────────────
export interface RecordExpenseArgs {
  amount: number; category: string; payee: string; description?: string;
  vat_amount?: number; currency?: string; expense_date?: string; paid?: boolean;
  trip?: string; property?: string; bill_number?: string; payment_method?: string;
}

/** The one agent-side bill writer: record_expense and the mail toolkit's mail_book_bill both call it. */
export async function recordExpense(
  userId: string, workspaceId: string, args: RecordExpenseArgs, onChunk?: (c: any) => void,
): Promise<string> {
  const { amount, category, payee, description, vat_amount, currency, expense_date, paid, trip, property, bill_number, payment_method } = args;
  {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      // Validation + net/VAT/total split — pure, shared with tests/unit/expenseMath.test.ts.
      const split = computeExpenseSplit({ amount, vat_amount, category, payee, currency });
      if (!split.ok) return JSON.stringify({ success: false, error: split.error });
      const { total, vat, net, currency: cur } = split;
      const issued = expense_date || localISODateIn(BUSINESS_TZ);
      let rateToBase = 1;
      if (paid && total > 0) {
        const r = await fxRateToBase(svc(), workspaceId, cur, issued);
        if (r == null) return noRate(cur, issued);
        rateToBase = r;
      }

      const cat = await resolveCategory(workspaceId, category);
      const pay = await resolvePayee(workspaceId, payee);

      // Filing links, resolved BEFORE the insert so an unresolvable one costs nothing. Booking the
      // bill first and failing to file it afterwards would leave a real payable whose whole point
      // was to sit on a trip card, and the agent reporting a partial success it cannot undo.
      let tripRef: { id: string; name: string } | null = null;
      let propRef: { id: string; name: string } | null = null;
      if (trip?.trim()) {
        const r = await resolveFilingTarget(workspaceId, 'trip_expense_reports', 'title', trip);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error });
        tripRef = { id: r.id, name: r.name };
      }
      if (property?.trim()) {
        const r = await resolveFilingTarget(workspaceId, 'properties', 'title', property);
        if (!r.ok) return JSON.stringify({ success: false, error: r.error });
        propRef = { id: r.id, name: r.name };
      }

      const sb = svc();
      const billIns = await sb.from('supplier_bills').insert({
        workspace_id: workspaceId,
        supplier_company_id: pay.id,
        supplier_bill_number: bill_number?.trim()?.slice(0, 60) || description?.trim()?.slice(0, 60) || null,
        currency: cur,
        subtotal_net: net,
        vat_amount: vat,
        total,
        issued_at: issued,
        notes: description ?? null,
        category_id: cat.id,
        created_by: userId,
        trip_report_id: tripRef?.id ?? null,
        property_id: propRef?.id ?? null,
      }).select('id').single();
      if (billIns.error) throw billIns.error;
      const billId = billIns.data.id;

      /** The bill above is COMMITTED (#395, the #351 C3 shape on the agent surface). */
      let paymentId: string | null = null;
      let paymentError: string | null = null;
      if (paid && total > 0) {
        try {
          const accountId = await paidFromAccount(sb, workspaceId, payment_method);
          const rp = await sb.rpc('record_payment_fx', {
            p_workspace_id: workspaceId, p_direction: 'out', p_amount: total, p_currency: cur,
            p_fx_rate_to_base: rateToBase, p_method: payment_method ?? 'bank_transfer',
            p_paid_at: expense_date ? new Date(expense_date).toISOString() : new Date().toISOString(),
            p_counterparty_contact_id: null, p_counterparty_company_id: pay.id,
            p_reference: description ?? null, p_notes: description ?? null,
            p_allocations: [{ target_id: billId, target_type: 'supplier_bill', amount_doc: total, fx_rate: 1 }],
            p_category_id: cat.id, p_bank_account_id: accountId,
          });
          if (rp.error) throw rp.error;
          paymentId = rp.data as string;
        } catch (payErr: any) {
          paymentError = payErr?.message || 'the payment could not be recorded';
          console.error('[expense-tools] bill created, payment not recorded', payErr);
        }
      }
      const reallyPaid = Boolean(paid) && !paymentError;

      // The filing is part of what happened, so it travels in the chunk the card renders as well
      // as in the sentence. A tool that files an expense somewhere and does not say where has told
      // the operator less than the form would have.
      onChunk?.({ type: 'expense_recorded', data: { bill_id: billId, category: cat.name, payee: pay.name, total, currency: cur, paid: reallyPaid, trip: tripRef?.name ?? null, property: propRef?.name ?? null } });
      return JSON.stringify({
        success: true, bill_id: billId, payment_id: paymentId,
        category: cat.name, payee: pay.name, total, vat, net, currency: cur,
        trip: tripRef?.name ?? null, property: propRef?.name ?? null,
        status: reallyPaid ? 'paid' : 'payable',
        payment_recorded: paid ? reallyPaid : undefined,
        payment_error: paymentError ?? undefined,
        message: (reallyPaid
          ? `Recorded ${total} ${cur} expense to ${pay.name} (${cat.name}) and marked it paid.`
          : paymentError
            ? `Recorded the ${total} ${cur} expense to ${pay.name} (${cat.name}) as an open payable — the PAYMENT was not recorded (${paymentError}). It can be settled from Payables. The expense itself is saved, so it does not need recording again.`
            : `Recorded ${total} ${cur} expense to ${pay.name} (${cat.name}) as an open payable in AP.`)
          + (tripRef ? ` Filed against ${tripRef.name}.` : '')
          + (propRef ? ` For ${propRef.name}.` : ''),
        next_step: paymentError && !reallyPaid ? 'Do NOT record the expense again — no second record_expense call. To settle it, call pay_expense for this bill.' : undefined,
      });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not record expense' });
    }
  }
}

export const createRecordExpenseTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ confirm, ...args }: RecordExpenseArgs & { confirm?: boolean }) => {
    if (args.payment_method && !(PAYMENT_METHODS as readonly string[]).includes(args.payment_method)) {
      return JSON.stringify({ success: false, error: `payment_method is one of ${PAYMENT_METHODS.join(', ')}.` });
    }
    if (args.paid && confirm !== true) {
      return stageApproval(onChunk, {
        tool: 'record_expense', input: { ...args }, toolkit_id: 'expenses',
        title: `Record and pay ${args.amount} ${args.currency ?? 'EUR'} to ${args.payee}?`,
        summary: `Books a ${args.category} expense to ${args.payee} and records the full amount as paid by ${(args.payment_method ?? 'bank_transfer').replace('_', ' ')}${args.expense_date ? ` on ${args.expense_date}` : ' today'}${args.payment_method === 'cash' ? '' : ', out of your default bank account'}.`,
      });
    }
    return recordExpense(userId, workspaceId, args, onChunk);
  }, {
    name: 'record_expense',
    description: 'Record a business operating expense (rent, utilities, fees…) as a categorized supplier bill. Creates the category and payee by name if they do not exist. Leave it as an open payable (default) or mark it paid. Optionally file it against an existing trip/monthly expense card or a building — those are looked up, never created. Use when the user says e.g. "record 500 euro rent to Acme for June", "log the electricity bill, paid", or "put the Athens hotel on my June expense card".',
    schema: z.object({
      amount: z.number().describe('Total amount including VAT'),
      category: z.string().describe('Expense category, e.g. Rent, Utilities, Insurance (created if new)'),
      payee: z.string().describe('Supplier / payee name, e.g. landlord or utility company (created if new)'),
      description: z.string().optional().describe('Short description, e.g. "Office rent — June 2026"'),
      vat_amount: z.number().optional().describe('VAT portion of the total (default 0)'),
      currency: z.string().optional().describe('ISO currency (default EUR)'),
      expense_date: z.string().optional().describe('YYYY-MM-DD (defaults to today)'),
      paid: z.boolean().optional().describe('true = also record the payment now (settled); false/omitted = leave as an open payable'),
      payment_method: z.string().optional().describe('How it was paid, when paid: bank_transfer | cash | card | iris | check | other (default bank_transfer)'),
      trip: z.string().optional().describe('File it against an existing trip / monthly expense card, by name. Must already exist — never created.'),
      property: z.string().optional().describe('The building this cost is for, by name or address. Must already exist — never created.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });

// ───────────────────────────── pay_expense ─────────────────────────────

/** An expense the agent can name back to the user when a search matched more than one. */
interface ExpenseCandidate {
  id: string; supplier_bill_number: string | null; supplier_name: string | null;
  supplier_company_id: string | null; total: number; amount_due: number;
  currency: string; issued_at: string | null;
}

/**
 * Resolve the expense the user meant. Searches OPEN expenses by bill number / payee, and — when
 * nothing matches — the myDATA Inbox for a received document not yet turned into an expense, so
 * "pay the Vodafone bill that came in" works before anyone has pressed "Create bill".
 * Returns a single match, or the candidates so the agent can ask which one.
 */
async function resolveExpense(workspaceId: string, ref: string): Promise<
  { kind: 'expense'; row: ExpenseCandidate } |
  { kind: 'inbox'; docId: string; label: string; total: number; currency: string } |
  { kind: 'ambiguous'; candidates: ExpenseCandidate[] } |
  { kind: 'none' }
> {
  const sb = svc();
  const needle = ref.trim();
  const cols = 'id, supplier_bill_number, supplier_name, supplier_company_id, total, amount_due, currency, issued_at';

  if (UUID_RE.test(needle)) {
    const bill = await sb.from('supplier_bills').select(cols)
      .eq('workspace_id', workspaceId).eq('id', needle).not('status', 'in', '("void","paid")').gt('amount_due', 0).maybeSingle();
    if (bill.error) throw bill.error;
    if (bill.data) return { kind: 'expense', row: bill.data as ExpenseCandidate };
    const doc = await sb.from('inbound_documents').select('id, issuer_name, series, aa, total_gross, currency')
      .eq('workspace_id', workspaceId).eq('id', needle).eq('status', 'new').is('created_supplier_bill_id', null).maybeSingle();
    if (doc.error) throw doc.error;
    if (!doc.data) return { kind: 'none' };
    const d = doc.data as any;
    return {
      kind: 'inbox', docId: d.id, total: Number(d.total_gross ?? 0), currency: d.currency ?? 'EUR',
      label: `${d.issuer_name ?? 'received document'}${d.series ? ` · ${d.series} ${d.aa ?? ''}`.trimEnd() : ''}`,
    };
  }

  const open = await sb.from('supplier_bills').select(cols)
    .eq('workspace_id', workspaceId)
    .not('status', 'in', '("void","paid")')
    .gt('amount_due', 0)
    .order('issued_at', { ascending: false, nullsFirst: false })
    .limit(200);
  if (open.error) throw open.error;
  const rows = (open.data ?? []) as ExpenseCandidate[];

  // Payee names live on the bill (one-off) or on the linked CRM company — resolve both.
  const companyIds = [...new Set(rows.map((r) => r.supplier_company_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (companyIds.length) {
    const cs = await sb.from('crm_companies').select('id, name').eq('workspace_id', workspaceId).in('id', companyIds);
    if (cs.error) throw cs.error;
    for (const c of (cs.data ?? []) as any[]) names.set(c.id, c.name ?? '');
  }
  const lower = needle.toLowerCase();
  const matches = rows.filter((r) =>
    (r.supplier_bill_number ?? '').toLowerCase().includes(lower) ||
    (r.supplier_name ?? '').toLowerCase().includes(lower) ||
    (r.supplier_company_id ? (names.get(r.supplier_company_id) ?? '') : '').toLowerCase().includes(lower));

  if (matches.length === 1) return { kind: 'expense', row: matches[0] };
  if (matches.length > 1) {
    return {
      kind: 'ambiguous',
      candidates: matches.slice(0, 8).map((r) => ({
        ...r,
        supplier_name: r.supplier_name ?? (r.supplier_company_id ? names.get(r.supplier_company_id) ?? null : null),
      })),
    };
  }

  // Nothing open matched — try the Inbox (MARK, issuer name, or the issuer's own series/number).
  const inbox = await sb.from('inbound_documents')
    .select('id, mark, issuer_name, series, aa, total_gross, currency')
    .eq('workspace_id', workspaceId).eq('status', 'new')
    .is('created_supplier_bill_id', null).gt('total_gross', 0)
    .order('issue_date', { ascending: false, nullsFirst: false }).limit(200);
  if (inbox.error) throw inbox.error;
  const docs = ((inbox.data ?? []) as any[]).filter((d) =>
    String(d.mark ?? '').includes(needle) ||
    String(d.issuer_name ?? '').toLowerCase().includes(lower) ||
    `${d.series ?? ''} ${d.aa ?? ''}`.trim().toLowerCase().includes(lower));
  if (docs.length === 1) {
    const d = docs[0];
    return {
      kind: 'inbox', docId: d.id, total: Number(d.total_gross ?? 0), currency: d.currency ?? 'EUR',
      label: `${d.issuer_name ?? 'received document'}${d.series ? ` · ${d.series} ${d.aa ?? ''}`.trimEnd() : ''}`,
    };
  }
  return { kind: 'none' };
}

export const createPayExpenseTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ expense, amount, paid_on, method, reference, confirm }: {
    expense: string; amount?: number; paid_on?: string; method?: string; reference?: string; confirm?: boolean;
  }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      const found = await resolveExpense(workspaceId, expense);
      if (found.kind === 'none') {
        return JSON.stringify({ success: false, error: `No unpaid expense or Inbox document matches "${expense}".` });
      }
      if (found.kind === 'ambiguous') {
        return JSON.stringify({
          success: false, needs_disambiguation: true,
          message: `More than one unpaid expense matches "${expense}". Ask which one.`,
          candidates: found.candidates.map((c) => ({
            reference: c.supplier_bill_number, payee: c.supplier_name,
            due: c.amount_due, currency: c.currency, issued_at: c.issued_at,
          })),
        });
      }

      if (confirm !== true) {
        const target = found.kind === 'inbox' ? found.docId : found.row.id;
        const what = found.kind === 'inbox' ? `${found.label} (still in the Expenses Inbox — it becomes an expense first)` : (found.row.supplier_bill_number ?? found.row.supplier_name ?? 'this expense');
        const due0 = found.kind === 'inbox' ? found.total : Number(found.row.amount_due);
        const cur0 = found.kind === 'inbox' ? found.currency : found.row.currency;
        if (amount != null && !(Number(amount) > 0)) return JSON.stringify({ success: false, error: 'Payment amount must be positive.' });
        return stageApproval(onChunk, {
          tool: 'pay_expense', input: { expense: target, amount, paid_on, method, reference }, toolkit_id: 'expenses',
          title: `Record a payment of ${amount ?? due0} ${cur0}?`,
          summary: `Records ${amount ?? due0} ${cur0} paid out against ${what}${paid_on ? ` on ${paid_on}` : ''}.`,
        });
      }

      const sb = svc();
      // An Inbox document becomes an expense first. The RPC is idempotent, so this can never
      // create a second payable for the same received document.
      let billId: string; let due: number; let currency: string; let label: string;
      if (found.kind === 'inbox') {
        const conv = await sb.rpc('inbound_doc_to_supplier_bill', { p_doc_id: found.docId });
        if (conv.error) throw conv.error;
        billId = conv.data as string;
        const b = await sb.from('supplier_bills').select('amount_due, currency').eq('id', billId).eq('workspace_id', workspaceId).single();
        if (b.error) throw b.error;
        due = Number(b.data?.amount_due ?? found.total);
        currency = b.data?.currency ?? found.currency;
        label = found.label;
      } else {
        billId = found.row.id; due = Number(found.row.amount_due); currency = found.row.currency;
        label = found.row.supplier_bill_number ?? found.row.supplier_name ?? 'expense';
      }

      const pay = amount == null ? due : Number(amount);
      if (!(pay > 0)) return JSON.stringify({ success: false, error: 'Payment amount must be positive.' });
      if (pay > due + 0.01) {
        return JSON.stringify({ success: false, error: `That expense only has ${due} ${currency} outstanding.` });
      }

      const bill = await sb.from('supplier_bills')
        .select('supplier_company_id, supplier_contact_id, category_id').eq('id', billId).eq('workspace_id', workspaceId).single();
      if (bill.error) throw bill.error;
      const accountId = await paidFromAccount(sb, workspaceId, method);
      const payDay = paid_on || localISODateIn(BUSINESS_TZ);
      const rateToBase = await fxRateToBase(sb, workspaceId, currency, payDay);
      if (rateToBase == null) return noRate(currency, payDay);

      const rp = await sb.rpc('record_payment_fx', {
        p_workspace_id: workspaceId, p_direction: 'out', p_amount: pay, p_currency: currency,
        p_fx_rate_to_base: rateToBase, p_method: method ?? 'bank_transfer',
        p_paid_at: paid_on ? new Date(paid_on).toISOString() : new Date().toISOString(),
        p_counterparty_contact_id: bill.data?.supplier_contact_id ?? null,
        p_counterparty_company_id: bill.data?.supplier_company_id ?? null,
        p_reference: reference ?? null, p_notes: null,
        p_allocations: [{ target_id: billId, target_type: 'supplier_bill', amount_doc: pay, fx_rate: 1 }],
        p_category_id: bill.data?.category_id ?? null, p_bank_account_id: accountId,
      });
      if (rp.error) throw rp.error;

      const after = await sb.from('supplier_bills').select('amount_due, status').eq('id', billId).single();
      const settled = Number(after.data?.amount_due ?? 0) <= 0.005;
      onChunk?.({ type: 'expense_paid', data: { bill_id: billId, label, amount: pay, currency, settled, remaining: Number(after.data?.amount_due ?? 0) } });
      return JSON.stringify({
        success: true, bill_id: billId, payment_id: rp.data, amount: pay, currency,
        from_inbox: found.kind === 'inbox', status: after.data?.status,
        remaining_due: Number(after.data?.amount_due ?? 0),
        message: settled
          ? `Paid ${pay} ${currency} to settle ${label}. It is now fully paid and out of Payables.`
          : `Paid ${pay} ${currency} against ${label}. ${after.data?.amount_due} ${currency} still due.`,
      });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not pay the expense' });
    }
  }, {
    name: 'pay_expense',
    description: 'Record a payment against an EXISTING expense / supplier bill so it settles and drops out of Payables. Also works for a myDATA received document still sitting in the Expenses Inbox — it is turned into an expense first. Pays the full outstanding amount unless an amount is given. Use for "pay the Vodafone bill", "I paid 200 off the rent invoice". Do NOT use to create a new cost — that is record_expense.',
    schema: z.object({
      expense: z.string().describe('Which expense: a bill reference/number, the payee name, or a myDATA MARK / issuer name for something still in the Inbox'),
      amount: z.number().optional().describe('How much to pay (defaults to the full outstanding amount)'),
      paid_on: z.string().optional().describe('YYYY-MM-DD (defaults to today)'),
      method: z.string().optional().describe('bank_transfer | cash | card | check | other (default bank_transfer)'),
      reference: z.string().optional().describe('Bank reference / cheque number'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });

// ───────────────────────────── attach_expense_document ─────────────────────────────

async function findInboundDocument(db: any, workspaceId: string, needle: string) {
  const cols = 'id, mark, series, aa, doc_type, issuer_name, issue_date, total_gross, currency';
  const base = () => db.from('inbound_documents').select(cols).eq('workspace_id', workspaceId);
  const text = needle.trim();
  if (UUID_RE.test(text)) {
    const { data, error } = await base().eq('id', text).limit(1);
    if (error) throw error;
    return (data ?? []) as any[];
  }
  const parts = text.replace(/[%,()*"\\]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const { data, error } = await base()
    .or(parts.flatMap((p) => [`aa.eq.${p}`, `mark.eq.${p}`, `issuer_name.ilike.%${p}%`]).join(','))
    .order('issue_date', { ascending: false, nullsFirst: false }).limit(200);
  if (error) throw error;
  const rows = (data ?? []) as any[];
  const exact = rows.filter((d) => `${d.series ?? ''} ${d.aa ?? ''}`.trim().toLowerCase() === text.toLowerCase() || d.mark === text);
  if (exact.length) return exact;
  return rows.filter((d) => parts.every((p) =>
    `${d.series ?? ''} ${d.aa ?? ''} ${d.mark ?? ''} ${d.issuer_name ?? ''}`.toLowerCase().includes(p.toLowerCase())));
}

export const createAttachExpenseDocumentTool = (userId: string, workspaceId: string, userJwt: string | undefined, onChunk?: (c: any) => void) =>
  tool(async ({ action, document, target_id, target_kind, amount, net_amount, confirm }: {
    action: 'show' | 'attach_order' | 'attach_payment' | 'attach_document' | 'detach_order' | 'detach_payment';
    document: string; target_id?: string; target_kind?: 'feed_line' | 'payment'; amount?: number; net_amount?: number; confirm?: boolean;
  }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      const db = callerDbClient(userJwt, userId, workspaceId);
      const found = await findInboundDocument(db, workspaceId, document);
      if (found.length === 0) return JSON.stringify({ success: false, error: `No received document matches "${document}".` });
      if (found.length > 1) {
        return JSON.stringify({
          success: false, needs_disambiguation: true,
          message: `More than one received document matches "${document}". Ask which one, and pass its id.`,
          candidates: found.slice(0, 8).map((d) => ({
            id: d.id, number: `${d.series ?? ''} ${d.aa ?? ''}`.trim(), mark: d.mark, issuer: d.issuer_name, date: d.issue_date, gross: d.total_gross,
          })),
        });
      }
      const doc = found[0];
      const label = `${doc.series ?? ''} ${doc.aa ?? ''}`.trim() || doc.mark;

      if (action === 'show') {
        const [att, orders, payments] = await Promise.all([
          db.rpc('get_inbound_doc_attachments', { p_workspace_id: workspaceId }),
          db.rpc('suggest_orders_for_inbound_doc', { p_doc_id: doc.id }),
          db.rpc('suggest_payments_for_inbound_doc', { p_doc_id: doc.id, p_query: null }),
        ]);
        for (const r of [att, orders, payments]) if (r.error) throw r.error;
        const attached = ((att.data ?? []) as any[]).find((a) => a.doc_id === doc.id) ?? null;
        const data = {
          document: { id: doc.id, number: label, issuer: doc.issuer_name, gross: doc.total_gross, currency: doc.currency },
          in_expenses: !!attached, due: attached?.bill_due ?? null,
          attached_orders: attached?.orders ?? [], attached_payments: attached?.payments ?? [],
          order_candidates: (orders.data ?? []).slice(0, 8), payment_candidates: (payments.data ?? []).slice(0, 8),
        };
        onChunk?.({ type: 'expense_document_attachments', data });
        return JSON.stringify({ success: true, ...data });
      }

      if (!target_id) return JSON.stringify({ success: false, error: `${action} needs target_id. Call action "show" to see the candidates.` });
      if (action === 'attach_payment' && !target_kind) {
        return JSON.stringify({ success: false, error: 'attach_payment needs target_kind, as listed by "show".' });
      }
      if (confirm !== true) {
        const summary = {
          attach_order: `Attach an order to ${label}. Any payment on the order moves onto the invoice, and the document is added to your expenses if it is not there yet.`,
          attach_payment: `Attach ${amount == null ? 'a payment' : `${amount} ${doc.currency ?? 'EUR'} of a payment`} to ${label}. This records the payment against the invoice, and adds the document to your expenses if it is not there yet.`,
          attach_document: `Link another document to ${label}.`,
          detach_order: `Remove an order from ${label}. Any payment that came from it goes back to the order.`,
          detach_payment: `Remove a payment from ${label}. The invoice goes back to owing that amount.`,
        }[action];
        onChunk?.({
          type: 'action_confirmation',
          tool: 'attach_expense_document',
          input: { action, document: doc.id, target_id, target_kind, amount, net_amount },
          title: `${action.startsWith('detach') ? 'Remove from' : 'Attach to'} ${label}?`,
          summary,
          danger: true,
          toolkit_id: 'expenses',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
      }

      const call = action === 'attach_order'
        ? db.rpc('attach_order_to_inbound_doc', { p_doc_id: doc.id, p_order_id: target_id, p_net_amount: net_amount ?? null })
        : action === 'attach_payment'
          ? db.rpc('attach_payment_to_inbound_doc', {
            p_doc_id: doc.id,
            p_payment_id: target_kind === 'payment' ? target_id : null,
            p_feed_row_id: target_kind === 'feed_line' ? target_id : null,
            p_amount: amount ?? null,
          })
          : action === 'attach_document'
            ? db.rpc('link_inbound_documents', String(doc.doc_type ?? '').startsWith('9.')
              ? { p_from_doc_id: target_id, p_to_doc_id: doc.id }
              : { p_from_doc_id: doc.id, p_to_doc_id: target_id })
            : action === 'detach_order'
              ? db.rpc('detach_order_from_inbound_doc', { p_doc_id: doc.id, p_order_id: target_id })
              : db.rpc('detach_payment_from_inbound_doc', { p_allocation_id: target_id });
      const { data, error } = await call;
      if (error) throw error;
      return JSON.stringify({ success: true, action, document: label, result: data });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not change what this document is attached to' });
    }
  }, {
    name: 'attach_expense_document',
    description: 'See or change what a received supplier document (myDATA / Expenses inbox) is attached to: purchase orders, payments and other documents. One document can have several of each, one bank transfer can be split across several invoices, and one invoice can cover several orders. A payment already on an order moves onto the invoice when they are attached. Call action "show" first: it returns what is attached and the ranked candidates, with the ids the other actions need. Every change asks the user to Approve first. To record a NEW payment use pay_expense instead.',
    schema: z.object({
      action: z.enum(['show', 'attach_order', 'attach_payment', 'attach_document', 'detach_order', 'detach_payment']).describe('What to do. Start with show.'),
      document: z.string().describe('The received document: its id, MARK, number such as "ΤΙΜ 3588", or issuer name'),
      target_id: z.string().uuid().optional().describe('The order id, the payment or bank line id, the other document id, or for detach_payment the allocation_id. All come from show.'),
      target_kind: z.enum(['feed_line', 'payment']).optional().describe('For attach_payment: the kind of that candidate, as listed by show.'),
      amount: z.number().positive().optional().describe('For attach_payment: how much of the payment goes on this document. Defaults to as much as both sides allow.'),
      net_amount: z.number().positive().optional().describe('For attach_order when the document already has an order: how much of its net belongs to this one.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });

// ───────────────────────────── file_foreign_purchase ─────────────────────────────

export const createFileForeignPurchaseTool = (userId: string, workspaceId: string, userJwt: string | undefined, onChunk?: (c: any) => void) =>
  tool(async ({ action, document, credit_note, corrects, purchase, category, e3_type, vat_category, exemption_article, received_on, confirm }: {
    action: 'list' | 'file'; document?: string; credit_note?: boolean; corrects?: string; purchase?: 'goods' | 'services'; category?: string; e3_type?: string;
    vat_category?: number; exemption_article?: number; received_on?: string; confirm?: boolean;
  }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      const db = callerDbClient(userJwt, userId, workspaceId);
      const fail = (error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ success: false, error, ...extra });
      if (action === 'list') {
        const { data, error } = await db.rpc('get_expense_filing_queue', { p_workspace_id: workspaceId });
        if (error) throw error;
        const documents = ((data ?? []) as any[]).map((d) => ({
          id: d.doc_id, supplier: d.supplier, number: d.document_number, issued: d.issue_date, net: d.total_net, currency: d.currency,
          received: d.received_on, days_since_received: d.days_since_received, state: FILING_STATE_LABEL[d.state as FilingState] ?? d.state, last_error: d.last_error,
        }));
        const payload = { count: documents.length, documents: documents.slice(0, 50) };
        onChunk?.({ type: 'foreign_purchases_to_file', data: payload });
        return JSON.stringify({ success: true, ...payload });
      }

      if (!document) return fail('Which document? Call action "list" to see what is not filed.');
      const found = await findInboundDocument(db, workspaceId, document);
      if (found.length === 0) return fail(`No received document matches "${document}".`);
      if (found.length > 1) {
        return fail(`More than one received document matches "${document}". Ask which one, and pass its id.`, {
          candidates: found.slice(0, 8).map((d) => ({ id: d.id, number: `${d.series ?? ''} ${d.aa ?? ''}`.trim(), issuer: d.issuer_name, date: d.issue_date, gross: d.total_gross })),
        });
      }
      const [docRes, preRes, comboRes] = await Promise.all([
        db.from('inbound_documents').select('id, mark, mydata_mark, issuer_name, issuer_vat, issuer_country, issuer_address, supplier_invoice_number, series, aa, currency, total_net').eq('id', found[0].id).single(),
        db.rpc('get_expense_filing_prefill', { p_doc_id: found[0].id }),
        db.from('mydata_expense_combinations').select('doc_type, category, e3_type'),
      ]);
      for (const r of [docRes, preRes, comboRes]) if (r.error) throw r.error;
      const doc = docRes.data as any;
      if (doc.mark || doc.mydata_mark) return fail(`ΑΑΔΕ already holds this document (MARK ${doc.mark ?? doc.mydata_mark}).`);
      const pre = preRes.data as any;
      const credit = pre?.is_credit === true || (credit_note ?? pre?.filing?.doc_type === CREDIT_FILING_TYPE);
      const wanted = corrects?.trim().toLowerCase();
      const original = credit && wanted
        ? ((pre?.filed ?? []) as any[]).find((p) => p.mark === wanted || String(p.number ?? '').toLowerCase() === wanted) : null;
      if (credit && wanted && !original) {
        return fail(`No purchase filed for this supplier has the number or MARK "${corrects}".`, {
          filed: ((pre?.filed ?? []) as any[]).slice(0, 10).map((p) => ({ number: p.number, mark: p.mark, date: p.issue_date, net: p.total_net })),
        });
      }
      const correctsMark = original?.mark ?? (credit ? pre?.filing?.correlated_mark : null) ?? null;
      const from = original ?? pre?.filing ?? pre?.last_filed ?? null;
      const inEu = pre?.supplier_is_eu === true;
      const kind = purchase ?? (from ? purchaseKindOf(from) : null);
      if (!kind) return fail('Ask whether this was goods or services.', { needs: 'purchase' });
      const docType = credit ? CREDIT_FILING_TYPE : expenseFilingType(kind, inEu);
      // Whatever ΑΑΔΕ accepts on a purchase it also accepts on the credit note for it.
      const classes = (credit || from?.doc_type === docType ? from?.expenses_classification ?? [] : []) as any[];
      const lastE3 = classes.find((c) => !String(c.classification_type ?? '').startsWith('VAT_'));
      const cat = category ?? lastE3?.classification_category ?? classes[0]?.classification_category;
      const combos = ((comboRes.data ?? []) as any[]).filter((c) => c.doc_type === docType);
      const describe = async (list: string, codes: string[]) => {
        const { data, error } = await db.from('mydata_reference').select('code, description').eq('category', list).in('code', codes);
        if (error) throw error;
        return codes.map((code) => ({ code, label: ((data ?? []) as any[]).find((r) => r.code === code)?.description ?? code }));
      };
      if (!cat || !combos.some((c) => c.category === cat)) {
        return fail('Ask which expense category this is. Offer the names, not the codes.', {
          needs: 'category', options: await describe('expense_classification_category', [...new Set(combos.map((c) => c.category as string))]),
        });
      }
      const e3Options = combos.filter((c) => c.category === cat && c.e3_type).map((c) => c.e3_type as string);
      const e3 = e3_type ?? (category && category !== lastE3?.classification_category ? undefined : lastE3?.classification_type) ?? (e3Options.length === 1 ? e3Options[0] : undefined);
      if (e3Options.length > 0 && !(e3 && e3Options.includes(e3))) {
        return fail('Ask which E3 line this belongs to. Offer the names, not the codes.', { needs: 'e3_type', options: await describe('expense_classification_type', e3Options) });
      }
      const vatCat = vat_category ?? from?.vat_category ?? 1;
      const article = exemption_article ?? from?.vat_exemption_category ?? undefined;
      if (vatCat === 7 && !article) return fail('A purchase without VAT needs its exemption article (myDATA code).', { needs: 'exemption_article' });
      const address = pre?.filing?.issuer_address ?? doc.issuer_address ?? pre?.last_filed?.issuer_address ?? {};
      const number = pre?.filing?.aa ?? doc.aa ?? doc.supplier_invoice_number;
      const missing = [!doc.issuer_vat && 'the supplier\'s VAT number', !doc.issuer_country && 'the supplier\'s country', !number && 'the invoice number'].filter(Boolean);
      if (missing.length) return fail(`The document is missing ${missing.join(', ')}. Open it in Finance → Expenses and use "File with ΑΑΔΕ" to fill it in.`);
      if (pre?.net_eur == null) return fail('There is no exchange rate for this document\'s date.');

      const rate = MYDATA_VAT_RATE[vatCat] ?? 0;
      const vat = Math.round(Number(pre.net_eur) * rate) / 100;
      if (confirm !== true) {
        const [catLabel] = await describe('expense_classification_category', [cat]);
        return stageApproval(onChunk, {
          tool: 'file_foreign_purchase',
          input: { action: 'file', document: doc.id, purchase: kind, category: cat, e3_type: e3, vat_category: vatCat, exemption_article: article, received_on, ...(credit ? { credit_note: true, corrects: correctsMark ?? undefined } : {}) },
          title: `File ${number} from ${doc.issuer_name ?? doc.issuer_vat} with ΑΑΔΕ?`,
          summary: credit
            ? `This files a credit note for ${kind} from ${inEu ? 'the EU' : 'outside the EU'}: €${Number(pre.net_eur).toFixed(2)} net, taking back €${vat.toFixed(2)} of the VAT you declared (${rate}%), under "${catLabel.label}"${correctsMark ? `, against MARK ${correctsMark}` : ''}. It creates a tax record. Only a cancellation at ΑΑΔΕ undoes it.`
            : `This files a purchase of ${kind} from ${inEu ? 'the EU' : 'outside the EU'} for €${Number(pre.net_eur).toFixed(2)} net, with €${vat.toFixed(2)} VAT you declare yourself (${rate}%), under "${catLabel.label}". It creates a tax record. Only a cancellation at ΑΑΔΕ undoes it.`,
          danger: true,
          toolkit_id: 'expenses',
        });
      }
      if (!userJwt) return fail('Filing needs a signed-in user.');
      const resp = await fetch(`${SUPABASE_URL}/functions/v1/finance-mydata-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userJwt}` },
        body: JSON.stringify({
          action: 'send', workspace_id: workspaceId, document_id: doc.id,
          filing: {
            doc_type: docType, issuer_vat: doc.issuer_vat, issuer_name: doc.issuer_name ?? '', issuer_country: doc.issuer_country,
            street: address?.street ?? '', street_number: address?.number ?? '', postal_code: address?.postal_code ?? '', city: address?.city ?? '',
            series: pre?.filing?.series ?? doc.series ?? '', aa: number, received_on: received_on ?? null,
            vat_category: vatCat, vat_exemption_category: vatCat === 7 ? article : null, correlated_mark: correctsMark,
            classification_category: cat, classification_type: e3 ?? null, vat_classification: vatReturnField(kind, inEu, cat),
          },
        }),
      });
      const out = await resp.json().catch(() => ({})) as Record<string, any>;
      if (!resp.ok || out.ok === false) return fail(out.errors?.join(' · ') || out.error || `The filing did not go through (${resp.status}).`);
      return JSON.stringify({ success: true, filed: true, mark: out.mark });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not file this purchase' });
    }
  }, {
    name: 'file_foreign_purchase',
    description: 'Purchases and credit notes from suppliers abroad that are not yet filed with ΑΑΔΕ (myDATA 14.x), with how many days ago each arrived, and filing one. A foreign supplier does not file for us, so we do. Use "list" for "what have we not filed?". Use "file" to file one: it reuses the category of the last filing for that supplier, or says what to ask. For a credit note, ask which purchase it corrects unless the user said. Filing always asks the user to Approve first. Greek suppliers file their own invoices, so never use it for them.',
    schema: z.object({
      action: z.enum(['list', 'file']).describe('Show what is not filed, or file one document.'),
      document: z.string().optional().describe('For file: the document id, number or supplier name'),
      credit_note: z.boolean().optional().describe('For file: true when the supplier\'s document is a credit note, not an invoice'),
      corrects: z.string().optional().describe('For file, with a credit note: the number or MARK of the filed purchase it corrects, when known'),
      purchase: z.enum(['goods', 'services']).optional().describe('For file: what was bought. Leave out to reuse the last filing for this supplier.'),
      category: z.string().optional().describe('For file: the expense category code, from the options this tool returned'),
      e3_type: z.string().optional().describe('For file: the E3 line code, from the options this tool returned'),
      vat_category: z.number().int().min(1).max(8).optional().describe('For file: myDATA VAT category, 1 = 24% (default), 2 = 13%, 3 = 6%, 7 = without VAT'),
      exemption_article: z.number().int().optional().describe('For file with VAT category 7: the myDATA exemption code'),
      received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('For file: the day the document arrived, YYYY-MM-DD, when the user says it'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });

// ───────────────────────────── get_expense_payments ─────────────────────────────
export const createGetExpensePaymentsTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ expense }: { expense: string }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      const found = await resolveExpense(workspaceId, expense);
      // A fully-paid expense is exactly what someone asks about here, and resolveExpense only
      // searches OPEN ones — fall back to a wider search including settled bills.
      let billId: string | null = null;
      if (found.kind === 'expense') billId = found.row.id;
      else if (found.kind === 'ambiguous') {
        return JSON.stringify({
          success: false, needs_disambiguation: true,
          candidates: found.candidates.map((c) => ({ reference: c.supplier_bill_number, payee: c.supplier_name, due: c.amount_due })),
        });
      } else {
        const term = postgrestSafeIlikeTerm(expense);
        if (term) {
          const any = await svc().from('supplier_bills')
            .select('id, supplier_bill_number, supplier_name')
            .eq('workspace_id', workspaceId)
            .or(`supplier_bill_number.ilike.%${term}%,supplier_name.ilike.%${term}%`)
            .order('issued_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
          if (any.error) throw any.error;
          billId = (any.data as any)?.id ?? null;
        }
      }
      if (!billId) return JSON.stringify({ success: false, error: `No expense matches "${expense}".` });

      const sb = svc();
      const bill = await sb.from('supplier_bills')
        .select('supplier_bill_number, supplier_name, total, amount_paid, amount_due, currency, status')
        .eq('id', billId).eq('workspace_id', workspaceId).single();
      if (bill.error) throw bill.error;
      const allocs = await sb.from('payment_allocations')
        .select(`id, amount,
          payment:payments(id, paid_at, method, reference, currency),
          supplier_credit_note:supplier_credit_notes(supplier_credit_note_number, issued_at, currency, reason)`)
        .eq('supplier_bill_id', billId);
      if (allocs.error) throw allocs.error;

      // Both sources relieve the bill — listing only the cash would disagree with amount_paid.
      const settlements = ((allocs.data ?? []) as any[]).map((a) => a.payment
        ? { how: 'payment', amount: Number(a.amount), date: a.payment.paid_at, method: a.payment.method, reference: a.payment.reference }
        : a.supplier_credit_note
          ? { how: 'supplier_credit_note', amount: Number(a.amount), date: a.supplier_credit_note.issued_at, reference: a.supplier_credit_note.supplier_credit_note_number, reason: a.supplier_credit_note.reason }
          : null).filter(Boolean);

      const b: any = bill.data ?? {};
      onChunk?.({ type: 'expense_payments', data: { bill_id: billId, label: b.supplier_bill_number ?? b.supplier_name, settlements, amount_due: Number(b.amount_due ?? 0), currency: b.currency } });
      return JSON.stringify({
        success: true, bill_id: billId,
        expense: b.supplier_bill_number ?? b.supplier_name, status: b.status,
        total: Number(b.total ?? 0), settled: Number(b.amount_paid ?? 0),
        still_due: Number(b.amount_due ?? 0), currency: b.currency,
        settlements,
      });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not read the expense payments' });
    }
  }, {
    name: 'get_expense_payments',
    description: 'Show everything that has settled a given expense / supplier bill — each payment AND any supplier credit notes — plus how much is still due. Use for "what have I paid on the Vodafone bill?" or "is that expense settled?".',
    schema: z.object({
      expense: z.string().describe('Bill reference/number or payee name'),
    }),
  });

// ───────────────────────────── list_recent_expenses ─────────────────────────────

/** Where each recorded expense CAME FROM, as a fact rather than a guess. */
async function stampExpenseSource(sb: any, workspaceId: string, rows: any[]): Promise<any[]> {
  if (rows.length === 0) return rows;
  const fromMydata = new Set<string>();
  try {
    const { data } = await sb.from('inbound_documents')
      .select('created_supplier_bill_id')
      .eq('workspace_id', workspaceId)
      .in('created_supplier_bill_id', rows.map((r) => r.id));
    for (const d of (data ?? []) as Array<{ created_supplier_bill_id: string | null }>) {
      if (d.created_supplier_bill_id) fromMydata.add(d.created_supplier_bill_id);
    }
  } catch {
    // Unknown is not "manual". Leaving `source` off the row entirely is the honest failure: the
    // card shows no origin column rather than a column that quietly says everything was typed in.
    return rows;
  }
  return rows.map((r) => ({
    ...r,
    source: fromMydata.has(r.id) ? 'mydata' : (r.order_id ? 'order' : 'manual'),
  }));
}

export const createListExpensesTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ limit, source }: { limit?: number; source?: 'all' | 'mydata' | 'order' | 'manual' }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    try {
      const sb = svc();
      // WHO the expense is with is the first thing anyone asks of this list, and it was the one
      // thing the select left out: the supplier survived only inside `notes` ("From myDATA
      // received document 4000… · ΑΠΟΣΤΟΛΙΔΗΣ ΑΕΒΕ"), so the card had no Supplier column and
      // nothing to link to CRM. `supplier_company_id` + `order_id` are what make the row openable.
      const want = source && source !== 'all' ? source : null;
      const cols = 'id, supplier_bill_number, supplier_company_id, supplier_name, total, amount_due, currency, status, issued_at, order_id, project_id, category_id, notes';
      let q = sb.from('supplier_bills')
        .select(want === 'mydata' ? `${cols}, inbound_documents!inner(id)` : want ? `${cols}, inbound_documents(id)` : cols)
        .eq('workspace_id', workspaceId);
      if (want === 'order') q = q.not('order_id', 'is', null).is('inbound_documents', null);
      if (want === 'manual') q = q.is('order_id', null).is('inbound_documents', null);
      const { data, error } = await q
        .order('issued_at', { ascending: false, nullsFirst: false })
        .limit(Math.min(Math.max(limit ?? 15, 1), 50));
      if (error) throw error;
      const bills = ((data ?? []) as any[]).map(({ inbound_documents: _link, ...b }) => b);
      const named = await attachPartyNames(sb, bills, [
        { idField: 'supplier_company_id', nameField: 'supplier_name' },
      ]);
      const expenses = await stampExpenseSource(sb, workspaceId, named);
      // Ship the rows in the chunk (not just a count) so the card renders line items, like the
      // finance-tools list chunks — a count-only chunk rendered an empty-looking card.
      onChunk?.({ type: 'expenses_list', data: { count: expenses.length, source: source ?? 'all', expenses } });
      return JSON.stringify({
        success: true,
        source: source ?? 'all',
        expenses,
        // Said out loud, because this list is BOOKED expenses only. A workspace can have two of
        // these and 1,800 documents sitting in the myDATA inbox unconverted, and answering
        // "expenses from myDATA" with the booked two reads as the whole picture.
        note: want === 'mydata'
          ? 'These are myDATA documents already booked as expenses. Documents ΑΑΔΕ has sent that nobody has booked yet are NOT here — use list_mydata_expenses for those.'
          : undefined,
      });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not list expenses' });
    }
  }, {
    name: 'list_recent_expenses',
    description:
      "THE tool for expenses. Any question about our expenses, spending, supplier bills or payables "
      + 'answers from here — "recent expenses", "expenses by supplier", "unpaid expenses", "what did '
      + 'we spend" — because expenses means the ones RECORDED IN OUR OWN BOOKS. Returns each bill '
      + 'with its supplier, status, amount due and origin. '
      + 'ONE exception, and it is absolute: if the request names myDATA / ΑΑΔΕ / myAADE at all, do '
      + 'NOT use this tool — use list_mydata_expenses, even when the person also says "expenses".',
    schema: z.object({
      limit: z.number().optional().describe('How many to return (default 15, max 50)'),
      source: z.enum(['all', 'mydata', 'order', 'manual']).optional()
        // Documented on the PARAMETER, not in the tool description. Spelling out "so myDATA
        // expenses are answered here" up there was measured pulling two explicit feed requests
        // onto this tool — the description is what selection reads, and the rule has to be one
        // sentence with no competing clause.
        .describe('Filter the booked expenses by origin: mydata | order | manual. Default all.'),
    }),
  });

// ───────────────────────────── list_mydata_expenses ─────────────────────────────
/** The myDATA / ΑΑΔΕ expenses feed — what suppliers have filed against US. */
export const createMydataExpensesTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  /**
   * The text of THIS turn, from the user's side. The feed opens only when the request names it —
   * see `mydata-intent.ts` for why this is a gate and not a line in the description.
   */
  turnText: string,
  /** A quick-start click IS the explicit request; it names the feed on the button. */
  explicitlyRequested: boolean,
  onChunk?: (c: any) => void,
) =>
  tool(async ({ action, booked, issuer, from, to, limit }: {
    action?: 'documents' | 'suppliers' | 'status';
    booked?: 'all' | 'only_unbooked' | 'only_booked';
    issuer?: string; from?: string; to?: string; limit?: number;
  }) => {
    const denied = await moduleGate(workspaceId, 'sales-finance');
    if (denied) return denied;
    const sb = svc();
    const act = action ?? 'documents';

    // FAIL CLOSED on the wrong table. `status` is exempt — it returns no expense data, only
    // whether the integration is connected, and the model uses it as a preamble.
    if (act !== 'status' && !explicitlyRequested && !mentionsMyDataFeed(turnText)) {
      return JSON.stringify({
        success: false,
        error: 'This request did not ask for the myDATA / ΑΑΔΕ feed, so this tool does not apply. '
          + 'Expenses means the ones recorded in our own books — use list_recent_expenses '
          + '(its `source` parameter filters to the ones that originally came from myDATA). '
          + 'Only reach for the feed when the person names myDATA / ΑΑΔΕ / myAADE or the expenses inbox.',
      });
    }

    try {
      if (act === 'status') {
        // As the USER, not the service role — see `userClient`. Read through the service client
        // this answers "not configured" for every workspace, forever, and reads like data.
        const { data, error } = await userClient(jwt, userId, workspaceId).rpc('workspace_inbound_status', { p_workspace_id: workspaceId });
        if (error) throw error;
        if (!data) {
          // The RPC yields no row to a caller who is not a finance manager. That is a permission
          // answer, and saying "not connected" instead would be a lie about the integration.
          return JSON.stringify({
            success: false,
            error: 'Only a workspace owner or admin can see the myDATA connection status.',
          });
        }
        onChunk?.({ type: 'mydata_inbound_status', data });
        return JSON.stringify({ success: true, status: data });
      }

      if (act === 'suppliers') {
        const { data, error } = await sb.rpc('inbound_issuers_summary', { p_workspace_id: workspaceId });
        if (error) throw error;
        let rows = (data ?? []) as any[];
        if (issuer) {
          const q = issuer.trim().toLowerCase();
          rows = rows.filter((r) =>
            String(r.issuer_name ?? '').toLowerCase().includes(q)
            || String(r.crm_company_name ?? '').toLowerCase().includes(q)
            || String(r.issuer_vat ?? '').includes(q));
        }
        // Reshaped so the columns the card picks are the ones worth reading — it takes the first
        // seven scalar keys, and the RPC's own order leads with the ΑΦΜ and buries the totals.
        const suppliers = rows.slice(0, Math.min(Math.max(limit ?? 25, 1), 200)).map((r) => ({
          crm_company_id: r.crm_company_id ?? null,
          issuer_name: r.issuer_name ?? r.crm_company_name ?? null,
          issuer_vat: r.issuer_vat,
          crm_company_name: r.crm_company_name ?? null,
          documents: r.docs,
          unfiled: r.unfiled,
          in_books: r.in_books,
          total_gross: r.total_gross,
          currency: r.currency,
          first_issue_date: r.first_issue_date,
          last_issue_date: r.last_issue_date,
        }));
        onChunk?.({ type: 'mydata_expense_suppliers', data: { count: rows.length, suppliers } });
        return JSON.stringify({ success: true, count: rows.length, suppliers });
      }

      // ── documents ──
      let q = sb.from('inbound_documents')
        .select('id, issue_date, issuer_vat, issuer_name, series, aa, doc_type, currency, total_net, total_vat, total_gross, mark, status, created_supplier_bill_id')
        .eq('workspace_id', workspaceId)
        .order('issue_date', { ascending: false, nullsFirst: false })
        .limit(Math.min(Math.max(limit ?? 25, 1), 200));
      // "Not yet in our books" is the operator's real question far more often than "everything
      // ΑΑΔΕ ever sent" — but it is asked for, never assumed.
      if (booked === 'only_unbooked') q = q.is('created_supplier_bill_id', null);
      if (booked === 'only_booked') q = q.not('created_supplier_bill_id', 'is', null);
      if (from) q = q.gte('issue_date', from);
      if (to) q = q.lte('issue_date', to);
      if (issuer) {
        const t = issuer.trim();
        // An ΑΦΜ is digits; anything else is a name. Matching a name against the VAT column would
        // silently return nothing rather than saying it could not find them.
        q = /^[0-9]{6,}$/.test(t) ? q.eq('issuer_vat', t) : q.ilike('issuer_name', `%${t}%`);
      }
      const { data, error } = await q;
      if (error) throw error;

      // Which CRM company each ΑΦΜ is. Read from `inbound_issuers_summary` rather than matched
      // here: that RPC already owns the rule (`crm_vat_norm(issuer_vat) = crm_companies.vat_norm`,
      // oldest first) and the supplier list, the document peek and this table must not each hold
      // their own idea of who an ΑΦΜ belongs to. One call for the whole workspace, not one per row.
      const crmByVat = new Map<string, { id: string; name: string | null }>();
      try {
        const { data: issuers } = await sb.rpc('inbound_issuers_summary', { p_workspace_id: workspaceId });
        for (const i of (issuers ?? []) as any[]) {
          if (i.issuer_vat && i.crm_company_id) {
            crmByVat.set(String(i.issuer_vat), { id: i.crm_company_id, name: i.crm_company_name ?? null });
          }
        }
      } catch { /* No CRM link is a missing link, not a missing document. */ }

      const documents = (data ?? []).map((d: any) => {
        const crm = d.issuer_vat ? crmByVat.get(String(d.issuer_vat)) : undefined;
        return {
          id: d.id,
          issuer_company_id: crm?.id ?? null,
          // ΑΑΔΕ identifies the issuer by ΑΦΜ only and never sends a name (measured: of 1,146
          // unnamed documents, zero carried a <name> tag), so the CRM name is the fallback.
          document: [d.series, d.aa].filter(Boolean).join(' ') || d.mark || '—',
          issuer_name: d.issuer_name ?? crm?.name ?? null,
          issuer_vat: d.issuer_vat,
          issued_at: d.issue_date,
          total_gross: d.total_gross,
          currency: d.currency,
          // The reader's question is "is this in our books yet"; `created_supplier_bill_id` answers
          // it and is hidden from the table as a join key, so the answer is stated as a value too.
          booked: d.created_supplier_bill_id ? 'booked' : 'not booked',
          doc_type: d.doc_type,
          mark: d.mark,
          total_net: d.total_net,
          total_vat: d.total_vat,
          created_supplier_bill_id: d.created_supplier_bill_id,
        };
      });

      // A count over the whole feed, not over the page — "25 documents" under a 25-row limit is a
      // number that means nothing, and this feed is thousands of rows deep.
      let total: number | null = null;
      try {
        let c = sb.from('inbound_documents').select('id', { count: 'exact', head: true })
          .eq('workspace_id', workspaceId);
        if (booked === 'only_unbooked') c = c.is('created_supplier_bill_id', null);
        if (booked === 'only_booked') c = c.not('created_supplier_bill_id', 'is', null);
        if (from) c = c.gte('issue_date', from);
        if (to) c = c.lte('issue_date', to);
        if (issuer) {
          const t = issuer.trim();
          c = /^[0-9]{6,}$/.test(t) ? c.eq('issuer_vat', t) : c.ilike('issuer_name', `%${t}%`);
        }
        const { count } = await c;
        total = count ?? null;
      } catch { total = null; }

      onChunk?.({
        type: 'mydata_expense_documents',
        data: { count: documents.length, total_matching: total, booked: booked ?? 'all', documents },
      });
      return JSON.stringify({ success: true, count: documents.length, total_matching: total, documents });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Could not read the myDATA expenses feed' });
    }
  }, {
    name: 'list_mydata_expenses',
    description:
      'ONLY when the request explicitly names myDATA / ΑΑΔΕ / myAADE (or "the expenses inbox", '
      + '"what suppliers have filed against us"). For every other question about expenses — '
      + '"our expenses", "recent expenses", "expenses by supplier", "unpaid expenses", "what did we '
      + 'spend" — use list_recent_expenses instead; this tool will REFUSE those. '
      + 'What it returns: the ΑΑΔΕ feed itself — documents suppliers filed against us, most of which '
      + 'have never been booked into our books, so it is a DIFFERENT and far larger set than our own '
      + 'expenses. action: "documents" (the documents; filter by booked/issuer/date), "suppliers" '
      + '(who has filed against us, totals, how much is still unfiled), "status" (is myDATA connected '
      + '— so "nothing here" and "never connected" are different answers). 0 credits.',
    schema: z.object({
      action: z.enum(['documents', 'suppliers', 'status']).optional()
        .describe('What to return. Default "documents".'),
      booked: z.enum(['all', 'only_unbooked', 'only_booked']).optional()
        .describe('Whether the document has been turned into an expense in our books yet. Default all.'),
      issuer: z.string().optional().describe('Supplier name (partial) or their ΑΦΜ / VAT number.'),
      from: z.string().optional().describe('Earliest issue date, YYYY-MM-DD.'),
      to: z.string().optional().describe('Latest issue date, YYYY-MM-DD.'),
      limit: z.number().optional().describe('How many to return (default 25, max 200)'),
    }),
  });

// ───────────────────────────── pay_bill_via_revolut ─────────────────────────────

/** Same bill + amount + attempt ⇒ same key: a second approval replays; a payout that failed or was cancelled starts a new attempt. */
async function payoutRequestId(billId: string, amount: number, attempt: number): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`agent-payout:${billId}:${amount.toFixed(2)}:${attempt}`)));
  const h = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function callRevolut(action: string, workspaceId: string, extra: Record<string, unknown>, jwt: string | undefined) {
  const resp = await fetch(`${SUPABASE_URL}/functions/v1/revolut-api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt ?? ''}` },
    body: JSON.stringify({ action, workspace_id: workspaceId, ...extra }),
  });
  const data = await resp.json().catch(() => ({})) as Record<string, any>;
  return { ok: resp.ok, status: resp.status, data, error: resp.ok ? null : String(data?.error ?? `revolut-api ${resp.status}`) };
}

export const createPayBillViaRevolutTool = (userId: string, workspaceId: string, jwt: string | undefined, onChunk?: (c: any) => void) =>
  tool(async ({ bill_id, amount, confirm }: { bill_id: string; amount?: number; confirm?: boolean }) => {
    const denied = await moduleGate(workspaceId, 'banking-revolut');
    if (denied) return denied;
    if (!jwt) return JSON.stringify({ success: false, error: 'Paying through Revolut needs a signed-in user.' });
    const sb = svc();
    const { data: bill } = await sb.from('supplier_bills')
      .select('id, workspace_id, supplier_bill_number, supplier_name, supplier_company_id, supplier_contact_id, amount_due, currency')
      .eq('id', bill_id).maybeSingle();
    if (!bill || bill.workspace_id !== workspaceId) return JSON.stringify({ success: false, error: 'No such bill in this workspace.' });
    const due = Number(bill.amount_due ?? 0);
    if (!(due > 0)) return JSON.stringify({ success: false, error: 'That bill has nothing left to pay.' });
    const pay = amount != null ? Number(amount) : due;
    if (!(pay > 0) || pay > due + 0.005) return JSON.stringify({ success: false, error: `Amount must be between 0 and the ${due.toFixed(2)} still due.` });
    const currency = String(bill.currency ?? 'EUR').toUpperCase();

    let bq = sb.from('crm_bank_accounts')
      .select('id, bank_name, account_holder, iban, revolut_counterparty_id')
      .eq('workspace_id', workspaceId).not('iban', 'is', null).order('is_primary', { ascending: false }).limit(1);
    bq = bill.supplier_company_id ? bq.eq('company_id', bill.supplier_company_id) : bq.eq('contact_id', bill.supplier_contact_id ?? '00000000-0000-0000-0000-000000000000');
    const { data: banks } = await bq;
    const bank = (banks ?? [])[0];
    if (!bank) return JSON.stringify({ success: false, error: `There is no IBAN on file for ${bill.supplier_name ?? 'this supplier'}. Add one on their CRM page first.` });

    const acc = await callRevolut('accounts', workspaceId, {}, jwt);
    if (!acc.ok) return JSON.stringify({ success: false, error: acc.error });
    const pockets = (acc.data.accounts ?? []) as Array<{ id: string; currency: string; balance?: number; name?: string }>;
    const pocket = pockets.find((p) => String(p.currency).toUpperCase() === currency);
    if (!pocket) return JSON.stringify({ success: false, error: `No Revolut ${currency} account to pay from.` });

    const iban = String(bank.iban ?? '');
    const masked = iban.length > 8 ? `${iban.slice(0, 4)}…${iban.slice(-4)}` : iban;
    if (confirm !== true) {
      onChunk?.({
        type: 'action_confirmation',
        tool: 'pay_bill_via_revolut',
        input: { bill_id, amount: pay },
        title: `Prepare a ${pay.toFixed(2)} ${currency} Revolut payment?`,
        summary: `To ${bank.account_holder || bill.supplier_name || 'the supplier'} (${masked}) for bill ${bill.supplier_bill_number ?? bill_id}. This creates a DRAFT in Revolut; the money moves only when you approve it in the Revolut app.`,
        danger: true,
        toolkit_id: 'expenses',
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to prepare this payment. Do not retry.' });
    }

    const { data: prior } = await sb.from('payout_instructions').select('state, amount')
      .eq('workspace_id', workspaceId).eq('supplier_bill_id', bill.id);
    const sameAmount = ((prior ?? []) as Array<{ state: string; amount: number }>).filter((p) => Math.abs(Number(p.amount) - pay) < 0.005);
    const live = sameAmount.find((p) => !['failed', 'rejected', 'cancelled', 'declined', 'reverted'].includes(String(p.state)));
    if (live) {
      return JSON.stringify({ success: true, mode: 'draft', duplicate: true, state: live.state, message: `A ${pay.toFixed(2)} ${currency} payment for this bill already exists (${live.state}). Approve or cancel it in Revolut; it was not created twice.` });
    }
    const attempt = sameAmount.length;

    if (!bank.revolut_counterparty_id) {
      const cp = await callRevolut('create-counterparty', workspaceId, { crm_bank_account_id: bank.id }, jwt);
      if (!cp.ok) return JSON.stringify({ success: false, error: `Revolut refused the supplier account: ${cp.error}` });
    }
    const out = await callRevolut('send-payment', workspaceId, {
      crm_bank_account_id: bank.id,
      source_revolut_account_id: pocket.id,
      amount: pay,
      currency,
      reference: String(bill.supplier_bill_number ?? '').slice(0, 140),
      supplier_bill_id: bill.id,
      request_id: await payoutRequestId(bill.id, pay, attempt),
      mode: 'draft',
    }, jwt);
    if (!out.ok) return JSON.stringify({ success: false, error: out.error });
    return JSON.stringify({
      success: true, mode: 'draft', draft_id: out.data.draft_id ?? null, duplicate: out.data.duplicate ?? false,
      message: out.data.duplicate
        ? 'This payment was already submitted (not created twice). Check Revolut for the draft.'
        : `Draft payment of ${pay.toFixed(2)} ${currency} created in Revolut. Approve it in the Revolut app; when it executes, the bill settles itself from the bank feed.`,
    });
  }, {
    name: 'pay_bill_via_revolut',
    description: 'Prepare a REAL bank payment for an existing supplier bill through the workspace\'s Revolut Business account. Creates a Revolut DRAFT only (the operator approves it in the Revolut app), to the supplier\'s IBAN on file, from the Revolut account in the bill\'s currency, and asks the user to Approve first. Use after the bill exists (record_expense or mail_book_bill return its bill_id). To merely MARK a bill paid that was settled some other way, use pay_expense instead.',
    schema: z.object({
      bill_id: z.string().uuid().describe('The supplier bill to pay.'),
      amount: z.number().positive().optional().describe('Pay part of it. Defaults to the full amount still due.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });
