import { supabase } from '@/integrations/supabase/client';
import { isValidIban, normalizeIban } from '@/utils/iban';
import type { BankAccountKind, BankAccount, BankAccountBalance } from './types/payment';

export const bankAccountsMethods = {
  /** Active (and optionally inactive) bank/cash accounts for a workspace. */
  async listBankAccounts(workspaceId: string, opts: { includeInactive?: boolean } = {}): Promise<BankAccount[]> {
    let q = supabase.from('finance_bank_accounts').select('*').eq('workspace_id', workspaceId)
      .order('sort_order', { ascending: true }).order('created_at', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccount[];
  },

  /** Treasury accounts flagged "Show on invoice" — the single source of the bank details
   *  printed on invoices / statements / the on-screen preview. Ordered as configured. */
  async listInvoiceBankAccounts(workspaceId: string): Promise<Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>> {
    const { data, error } = await supabase.from('finance_bank_accounts')
      .select('name, kind, iban, account_ref')
      .eq('workspace_id', workspaceId).eq('is_active', true).eq('show_on_invoice', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>;
  },

  async invoicePaymentPolicy(invoiceId: string): Promise<{ providers: string[] | null; bank_transfer: boolean } | null> {
    const { data, error } = await supabase.rpc('invoice_payment_policy', { p_invoice_id: invoiceId });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { providers: row.providers ?? null, bank_transfer: row.bank_transfer !== false } : null;
  },

  /** Per-account running balances (opening + Σ in − Σ out). */
  async getBankAccountBalances(
    workspaceId: string,
    opts: { includeInactive?: boolean } = {},
  ): Promise<BankAccountBalance[]> {
    let q = supabase.from('vw_bank_account_balances').select('*')
      .eq('workspace_id', workspaceId).order('sort_order', { ascending: true });
    if (!opts.includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as BankAccountBalance[];
  },

  async createBankAccount(input: {
    workspaceId: string; name: string; kind?: BankAccountKind; currency?: string;
    iban?: string | null; bic?: string | null; accountRef?: string | null; openingBalance?: number;
    isDefault?: boolean; notes?: string | null; showOnInvoice?: boolean;
  }): Promise<BankAccount> {
    if (!input.name?.trim()) throw new Error('Account name is required');
    // mod-97 on the write path (#366 BU-9). A treasury account's IBAN is printed on invoices as
    // "pay here", so a typo misroutes money in the other direction from the CRM one.
    if (!isValidIban(input.iban)) throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    // First account in a workspace becomes the default automatically.
    const existing = await bankAccountsMethods.listBankAccounts(input.workspaceId, { includeInactive: true });
    const makeDefault = input.isDefault ?? existing.length === 0;
    const { data, error } = await supabase.from('finance_bank_accounts').insert({
      workspace_id: input.workspaceId,
      name: input.name.trim(),
      kind: input.kind ?? 'bank',
      currency: input.currency ?? 'EUR',
      iban: normalizeIban(input.iban) || null,
      bic: input.bic?.trim().toUpperCase() || null,
      account_ref: input.accountRef ?? null,
      opening_balance: input.openingBalance ?? 0,
      show_on_invoice: input.showOnInvoice ?? false,
      sort_order: existing.length,
      notes: input.notes?.trim() || null,
    }).select('*').single();
    if (error) throw error;
    if (makeDefault) await bankAccountsMethods.setDefaultBankAccount(data.id);
    return { ...data, is_default: makeDefault } as BankAccount;
  },

  async updateBankAccount(id: string, patch: Partial<Pick<BankAccount,
    'name' | 'kind' | 'currency' | 'iban' | 'bic' | 'account_ref' | 'opening_balance' | 'is_active' | 'show_on_invoice' | 'sort_order' | 'notes'>>): Promise<void> {
    if (patch.iban !== undefined && !isValidIban(patch.iban)) {
      throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    }
    const { error } = await supabase.from('finance_bank_accounts')
      .update({
        ...patch,
        ...(patch.iban !== undefined ? { iban: normalizeIban(patch.iban) || null } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', id);
    if (error) throw error;
  },

  /** Exactly one default account per workspace. */
  async setDefaultBankAccount(accountId: string): Promise<void> {
    const { error } = await supabase.rpc('set_default_bank_account', { p_account_id: accountId });
    if (error) throw error;
  },

  /** Delete an account. Payments keep their history (bank_account_id → NULL via FK). */
  async deleteBankAccount(id: string): Promise<void> {
    const { error } = await supabase.from('finance_bank_accounts').delete().eq('id', id);
    if (error) throw error;
  },
};
