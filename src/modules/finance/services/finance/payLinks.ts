import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import type {
  PublicBankTransfer, PublicPayLine, PublicPayOtherTotals, PublicPaymentProof,
  PublicFiscalRecord,
} from './types/payPage';

export const payLinksMethods = {
  /**
   * Customer-self path: an authenticated user (the invoice's customer) creates a
   * Stripe Checkout session for an invoice they're allowed to read via RLS.
   * Returns the hosted Stripe URL — caller redirects to it.
   */
  async payInvoiceAsCustomer(invoiceId: string, opts: { successUrl: string; cancelUrl: string }): Promise<{
    ok: boolean;
    checkout_url?: string;
    error?: string;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: {
        invoice_id: invoiceId,
        link_only: false,
        success_url: opts.successUrl,
        cancel_url: opts.cancelUrl,
      },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },

  /**
   * Public-side: redeem a pay_token → Stripe Checkout URL. Called from the /pay/:token page.
   * No auth required.
   */
  async resolvePayToken(
    payToken: string,
    opts: {
      successUrl?: string; cancelUrl?: string;
      /** Fetch the document + payable options only — creates no checkout session. */
      infoOnly?: boolean;
      /** Requested amount (deposit / part payment). Re-validated + clamped server-side. */
      amount?: number;
      /** Which provider to charge with. Defaults server-side to 'stripe'. */
      provider?: string;
      /** 'card' (hosted redirect) or 'bank_reference' (Viva RF code). Defaults to 'card'. */
      method?: 'card' | 'bank_reference';
    } = {},
  ): Promise<{
    ok: boolean;
    info?: boolean;
    checkout_url?: string;
    /** Providers the seller can actually charge with (info_only responses). */
    providers?: Array<{ slug: string; label: string; methods: Array<'card' | 'bank_reference'> }>;
    provider?: string;
    /** 'redirect' → follow checkout_url; 'bank_reference' → show rf_code. */
    payment_kind?: 'redirect' | 'bank_reference';
    rf_code?: string;
    order_code?: string;
    code?: string;
    invoice_id?: string;
    internal_number?: string;
    amount?: number;
    amount_due?: number;
    total?: number;
    partial?: boolean;
    status?: string;
    is_pre_invoice?: boolean;
    deposit_pct?: number | null;
    deposit_amount?: number | null;
    min_amount?: number;
    max_amount?: number;
    currency?: string;
    customer_display?: string;
    already_paid?: boolean;
    closed?: boolean;
    fiscal?: PublicFiscalRecord | null;
    bank_transfer?: PublicBankTransfer | null;
    created_at?: string | null;
    subtotal_net?: number | null;
    vat_amount?: number | null;
    other_totals?: PublicPayOtherTotals;
    lines?: PublicPayLine[];
    proofs?: PublicPaymentProof[];
    error?: string;
  }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: {
        pay_token: payToken,
        success_url: opts.successUrl,
        cancel_url: opts.cancelUrl,
        ...(opts.infoOnly ? { info_only: true } : {}),
        ...(opts.amount != null ? { amount: opts.amount } : {}),
        ...(opts.provider ? { provider: opts.provider } : {}),
        ...(opts.method ? { method: opts.method } : {}),
      },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },

  async payTokenPdf(payToken: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { pay_token: payToken, pdf: true },
    });
    if (error) throw await edgeError(error);
    if (!data?.pdf_url) throw new Error(data?.error ?? 'The PDF could not be produced right now.');
    return data.pdf_url as string;
  },

  /**
   * Resolve a provider order code back to the invoice's pay link.
   *
   * Viva takes the customer's return URL from the payment SOURCE configured in the
   * merchant's dashboard (it cannot be set per call) and sends them back with
   * `?t={transactionId}&s={orderCode}`. This maps that orderCode to the pay page.
   *
   * `orderCode` is int64 and overflows JS Number — it must stay a STRING the whole way.
   */
  async resolveProviderOrder(
    orderCode: string,
    provider = 'viva',
  ): Promise<{ ok: boolean; pay_token?: string; pay_link?: string; intent_status?: string; invoice_status?: string; error?: string }> {
    const { data, error } = await supabase.functions.invoke('finance-pay-invoice', {
      body: { order_code: String(orderCode), provider },
    });
    if (error) throw await edgeError(error);
    return data as any;
  },
};
