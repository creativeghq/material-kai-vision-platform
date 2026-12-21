/** The ways a buyer can pay this workspace — what /pay/:token offers and what a reminder lists. */

import { resolveWorkspacePaymentProviders } from './registry.ts';

export interface BankTransferDetails {
  beneficiary: string | null;
  accounts: Array<{ bank_name: string | null; iban: string; bic: string | null }>;
  revtag: string | null;
}

/** The @revtag a buyer may pay to: only while a Revolut-linked account is itself shown on invoices. */
export async function invoiceRevtag(supabase: any, workspaceId: string): Promise<string | null> {
  const [{ data: rev }, { count }] = await Promise.all([
    supabase.from('workspace_revolut_config').select('revtag, enabled').eq('workspace_id', workspaceId).maybeSingle(),
    supabase.from('finance_bank_accounts').select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId).eq('is_active', true).eq('show_on_invoice', true)
      .not('revolut_account_id', 'is', null),
  ]);
  if (!(rev as any)?.enabled || !count) return null;
  return String((rev as any)?.revtag ?? '').trim().replace(/^@/, '') || null;
}

export interface PaymentPolicy {
  providers: string[] | null;
  bankTransfer: boolean;
}

export async function invoicePaymentPolicy(supabase: any, invoiceId: string): Promise<PaymentPolicy> {
  const { data, error } = await supabase.rpc('invoice_payment_policy', { p_invoice_id: invoiceId });
  if (error) throw new Error(`payment policy unreadable: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as { providers: string[] | null; bank_transfer: boolean } | null;
  return { providers: row?.providers ?? null, bankTransfer: row?.bank_transfer !== false };
}

export function policyAllowsProvider(policy: PaymentPolicy | undefined, slug: string): boolean {
  return !policy?.providers || policy.providers.includes(slug);
}

export async function bankTransferDetails(
  supabase: any, workspaceId: string, currency: string, policy?: PaymentPolicy,
): Promise<BankTransferDetails | null> {
  if (policy && !policy.bankTransfer) return null;
  const [{ data: accts }, { data: fs }, revtag] = await Promise.all([
    supabase.from('finance_bank_accounts')
      .select('name, iban, bic, currency, is_default, sort_order')
      .eq('workspace_id', workspaceId).eq('is_active', true).eq('show_on_invoice', true).eq('kind', 'bank')
      .order('is_default', { ascending: false }).order('sort_order', { ascending: true }),
    supabase.from('finance_settings').select('business_name').eq('workspace_id', workspaceId).maybeSingle(),
    invoiceRevtag(supabase, workspaceId),
  ]);
  const accounts = ((accts ?? []) as any[])
    .filter((a) => String(a.iban ?? '').trim() && (!a.currency || a.currency === currency))
    .map((a) => ({ bank_name: a.name ?? null, iban: String(a.iban).replace(/\s+/g, ''), bic: a.bic ?? null }));
  if (accounts.length === 0 && !revtag) return null;
  return { beneficiary: (fs as any)?.business_name ?? null, accounts, revtag };
}

/** Providers a buyer may actually be charged through. Stripe counts only when the platform key resolves. */
export async function buyerPaymentProviders(supabase: any, workspaceId: string, stripeAvailable: boolean, policy?: PaymentPolicy) {
  const available = await resolveWorkspacePaymentProviders(supabase, workspaceId, { configuredOnly: true });
  return available.filter((p) => (p.slug !== 'stripe' || stripeAvailable) && policyAllowsProvider(policy, p.slug));
}
