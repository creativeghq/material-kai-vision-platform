import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; op: string; row?: any };
const h = vi.hoisted(() => ({
  calls: [] as Call[], rpcs: [] as Array<{ name: string; args: any }>, tables: {} as Record<string, any[]>,
  fail: {} as Record<string, string>, maxRows: 1000,
}));

vi.mock('@/integrations/supabase/client', () => {
  const query = (table: string) => {
    let op = 'select'; let row: any; let single = false; let span: [number, number] = [0, Infinity];
    const filters: Array<(r: any) => boolean> = [];
    const q: any = new Proxy({}, {
      get: (_t, key: string) => {
        if (key === 'then') {
          return (ok: any, bad: any) => {
            h.calls.push({ table, op, row });
            const error = h.fail[`${op}:${table}`] ? { message: h.fail[`${op}:${table}`] } : null;
            const all = op === 'insert' ? (Array.isArray(row) ? row : [{ id: 'new', ...row }]) : (h.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
            const data = all.slice(span[0], Math.min(span[1] + 1, span[0] + h.maxRows));
            return Promise.resolve({ data: error ? null : single ? (data[0] ?? null) : data, error }).then(ok, bad);
          };
        }
        return (...a: any[]) => {
          if (key === 'insert' || key === 'update' || key === 'delete') { op = key; row = a[0]; }
          if (key === 'single' || key === 'maybeSingle') single = true;
          if (key === 'range') span = [a[0], a[1]];
          if (key === 'in') filters.push((r) => a[1].includes(r[a[0]]));
          return q;
        };
      },
    });
    return q;
  };
  return { supabase: {
    from: query, auth: { getUser: async () => ({ data: { user: null } }) }, functions: { invoke: vi.fn() },
    rpc: async (name: string, args: any) => {
      h.rpcs.push({ name, args });
      if (h.fail[name]) return { data: null, error: { message: h.fail[name] } };
      if (name === 'next_invoice_number') return { data: 'DRAFT-2', error: null };
      if (name === 'record_payment_fx') return { data: 'pay1', error: null };
      if (name === 'get_invoice_item_costs') return { data: [{ invoice_item_id: 'l1', unit_cost_snapshot: 4, line_cost: 8, line_margin: 12 }], error: null };
      return { data: [], error: null };
    },
  } };
});

import { financeService } from '@/modules/finance/services/financeService';

beforeEach(() => { h.calls.length = 0; h.rpcs.length = 0; h.tables = {}; h.fail = {}; });
const inserted = (table: string) => h.calls.find((c) => c.table === table && c.op === 'insert')?.row;
const invoice = { id: 'i1', workspace_id: 'w', currency: 'EUR', payment_terms_days: 14, payment_method_code: 5, prices_include_vat: false, total: 24 };
const line = { id: 'l1', invoice_id: 'i1', added_at: 'x', source_quote_item_id: 'q', unit: 'm2', quantity: 2, taric_code: '6907', rec_type: 3, configured_options: [{ a: 1 }] };

describe('copying an invoice', () => {
  it('keeps the unit, customs code, terms and document taxes', async () => {
    h.tables = { invoices: [invoice], invoice_items: [line], invoice_taxes: [{ tax_type: 2, tax_amount: 3 }] };
    expect(await financeService.duplicateInvoice('i1')).toBe('new');
    expect(inserted('invoices')).toMatchObject({ status: 'draft', payment_terms_days: 14, payment_method_code: 5 });
    const [copy] = inserted('invoice_items');
    expect(copy).toMatchObject({ invoice_id: 'new', unit: 'm2', taric_code: '6907', rec_type: 3, unit_cost_snapshot: 4 });
    for (const key of ['id', 'added_at', 'source_quote_item_id', 'line_cost', 'line_margin']) expect(copy).not.toHaveProperty(key);
    expect(h.rpcs.find((r) => r.name === 'set_invoice_document_taxes')?.args).toEqual({ p_invoice_id: 'new', p_rows: [{ tax_type: 2, tax_amount: 3 }] });
  });
  it('removes the empty draft when the lines could not be copied', async () => {
    h.tables = { invoices: [invoice], invoice_items: [line] };
    h.fail = { 'insert:invoice_items': 'refused' };
    await expect(financeService.duplicateInvoice('i1')).rejects.toMatchObject({ message: 'refused' });
    expect(h.rpcs.map((r) => r.name)).toContain('delete_draft_invoice');
  });
});

describe('the payments list', () => {
  it('reads past the first thousand and names a one-off payee', async () => {
    h.tables = { payments: Array.from({ length: 2076 }, (_, i) => ({ id: `p${i}`, counterparty_name: i === 2075 ? 'One-off Payee' : null })) };
    const rows = await financeService.listPayments({ workspaceId: 'w' });
    expect(rows).toHaveLength(2076);
    expect(rows[2075].party_name).toBe('One-off Payee');
  });
});

describe('bank accounts', () => {
  it('a wrong IBAN changes nothing', async () => {
    h.tables = { finance_bank_accounts: [{ id: 'a', is_default: true }] };
    await expect(financeService.createBankAccount({ workspaceId: 'w', name: 'New', iban: 'GR00', isDefault: true })).rejects.toThrow(/IBAN/);
    expect(h.calls.filter((c) => c.op !== 'select')).toEqual([]);
  });
  it('a new default is saved with its notes, then made default in one step', async () => {
    h.tables = { finance_bank_accounts: [{ id: 'a', is_default: true }] };
    await financeService.createBankAccount({ workspaceId: 'w', name: 'New', isDefault: true, notes: 'Payroll' });
    expect(inserted('finance_bank_accounts')).toMatchObject({ notes: 'Payroll' });
    expect(inserted('finance_bank_accounts')).not.toHaveProperty('is_default');
    expect(h.rpcs).toContainEqual({ name: 'set_default_bank_account', args: { p_account_id: 'new' } });
  });
});

describe('a failed read is an error, never an answer', () => {
  it.each([
    ['the buyer\'s VAT number', 'select:crm_companies', () => financeService.getBuyerIdentity({ companyId: 'c' })],
    ['whether the order is already invoiced', 'select:invoices', () => financeService.resolveOrderIssueOffer('o')],
    ['the company a person belongs to', 'select:crm_company_contacts', () => financeService.resolveBillingParty({ contactId: 'p' })],
  ])('%s', async (_what, key, read) => {
    h.tables = { orders: [{ id: 'o', order_type: 'sales' }] };
    h.fail = { [key]: 'down' };
    await expect(read()).rejects.toMatchObject({ message: 'down' });
  });
});

it('paying a one-off supplier keeps the name on the payment', async () => {
  h.tables = { supplier_bills: [{ supplier_name: 'Local Plumber', currency: 'EUR' }] };
  await financeService.paySupplierBill({ workspaceId: 'w', supplierBillId: 'b', amount: 10 });
  expect(h.calls.find((c) => c.table === 'payments' && c.op === 'update')?.row).toEqual({ counterparty_name: 'Local Plumber' });
});

it.each([
  ['2026-01-31', 'monthly', '2026-02-28'], ['2026-11-30', 'quarterly', '2027-02-28'],
  ['2028-02-29', 'yearly', '2029-02-28'], ['2026-03-15', 'monthly', '2026-04-15'], ['2026-12-29', 'weekly', '2027-01-05'],
] as const)('%s repeated %s runs on %s', (from, cadence, next) => {
  expect(financeService.nextRecurrenceDate(from, cadence)).toBe(next);
});
