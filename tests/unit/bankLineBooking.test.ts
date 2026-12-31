/** Outgoing bank lines booked against received documents, once (#671 task 4). */
import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import { financeServiceSource } from '../helpers/financeServiceSource';

const FEED = strippedSource('src/modules/finance/tabs/BankFeedTab.tsx');
const FINANCE = financeServiceSource(strippedSource);
const DIALOG = strippedSource('src/modules/finance/components/NewExpenseDialog.tsx');
const RECONCILE = strippedSource('supabase/functions/_shared/revolut/reconcile.ts');
const EXPENSES_IMPORT = strippedSource('supabase/functions/_shared/revolut/expenses-import.ts');

function slice(src: string, from: string, len = 1200): string {
  const at = src.indexOf(from);
  expect(at, `${from} not found — was it renamed?`).toBeGreaterThan(-1);
  return src.slice(at, at + len);
}

describe('Book: one path, keyed on the line provider_ref', () => {
  it('the review candidates come from the SQL list RPC, scoped to the page', () => {
    expect(FEED).toMatch(/rpc\('bank_outgoing_review',\s*\{\s*p_workspace_id: workspaceId, p_tx_ids: openOut/);
  });

  it('Book goes through attach_payment_to_inbound_doc with the FEED LINE, never a client-built payment', () => {
    const pay = slice(FEED, 'const payDocument =', 900);
    expect(pay).toMatch(/inboundService\.attachPayment\(doc\.doc_id, \{ kind: 'feed_line', id: row\.id \}\)/);
    expect(FEED).not.toMatch(/from\('payments'\)\.insert\(/);
    expect(FEED).not.toMatch(/from\('payment_allocations'\)\.insert\(/);
  });

  it('a candidate offered for Book is only ever an exact-amount document', () => {
    expect(FEED).toMatch(/exact_amount: true/);
  });
});

describe('Record as expense: the payment is the bank line, so a later document finds it paid', () => {
  it('createExpense pays a bank line through attach_payment_to_supplier_bill, not recordPayment', () => {
    const fn = slice(FINANCE, 'async createExpense(', 6000);
    const branch = fn.slice(fn.indexOf('input.paidFromBankLineId)'));
    expect(branch).toMatch(/rpc\('attach_payment_to_supplier_bill',\s*\{\s*p_bill_id: bill\.id, p_feed_row_id: input\.paidFromBankLineId/);
    expect(fn.indexOf('input.paidFromBankLineId)')).toBeLessThan(fn.indexOf('.recordPayment('));
  });

  it('the dialog cannot be switched to a second, provider-less payment while paying a bank line', () => {
    expect(DIALOG).toMatch(/paidFromBankLineId: paidNow \? \(prefill\?\.bankLine\?\.id \?\? null\) : null/);
    expect(DIALOG).toMatch(/disabled=\{!!prefill\?\.bankLine\}/);
    expect(DIALOG).toMatch(/paidNow && !prefill\?\.bankLine && \(/);
  });
});

describe('no double booking', () => {
  it('the outgoing auto-matcher still asks findAlreadyRecordedPayment before its ladder', () => {
    const start = RECONCILE.indexOf('export async function reconcileOutgoingRevolut');
    const body = RECONCILE.slice(start, RECONCILE.indexOf('export async function reconcileWorkspaceRevolut'));
    expect(body.indexOf('findAlreadyRecordedPayment(')).toBeGreaterThan(-1);
    expect(body.indexOf('findAlreadyRecordedPayment(')).toBeLessThan(body.indexOf("from('payments').insert("));
  });

  it('a payment for a line is looked up by (provider, provider_ref) before one is written', () => {
    const fn = slice(RECONCILE, 'export async function findAlreadyRecordedPayment', 1200);
    expect(fn).toMatch(/\.eq\('provider_ref', String\(tx\.provider_ref/);
  });
});

describe('Revolut expense mirror of a booked line is company spend, never a trip claim', () => {
  it('a booked transaction is stamped company_spend BEFORE any trip_expense_items insert', () => {
    const loop = EXPENSES_IMPORT.slice(EXPENSES_IMPORT.indexOf('for (const exp of normalized)'));
    const spend = loop.indexOf("import_status: 'company_spend'");
    expect(spend).toBeGreaterThan(-1);
    expect(spend).toBeLessThan(loop.indexOf("from('trip_expense_items')"));
    expect(loop.slice(loop.indexOf('booked.has(exp.transactionId)'), spend + 900)).toMatch(/continue;/);
  });

  it('booked means the feed line carries a reconciled payment', () => {
    expect(EXPENSES_IMPORT).toMatch(/if \(r\.reconciled_payment_id\) booked\.add\(r\.transaction_id\)/);
  });
});
