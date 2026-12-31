/** provider-neutral payment ingestion. */

import { emitFlowEvent, emitFlowEventToWorkspaceRoles } from '../flow-events.ts';
import { runInBackground as sharedRunInBackground } from '../background.ts';
import { roleHasCapability, WORKSPACE_ROLE_CAPABILITIES } from '../roleCapabilities.generated.ts';
import { invoiceDisplayNumber } from '../finance/documentNumber.generated.ts';
import { MYDATA_PAYMENT_CODE } from '../paymentVocabulary.generated.ts';

const financeRoles = (): string[] =>
  Object.keys(WORKSPACE_ROLE_CAPABILITIES).filter((r) => roleHasCapability(r, 'finance.operate'));

export type PaymentMethod = 'card' | 'bank_transfer' | 'cash' | 'check' | 'other';

/** Postgres unique_violation — our (provider, provider_ref) index caught a duplicate. */
const PG_UNIQUE_VIOLATION = '23505';

export interface PaymentSource {
  /** Provider slug — must match the module slug suffix: 'stripe' | 'viva' | 'revolut'. */
  provider: string;
  /** Provider-side immutable id (Stripe payment_intent id, Viva TransactionId). */
  providerRef: string;
  /** Human label for the payment `reference` line, e.g. 'Stripe' / 'Viva'. */
  providerLabel: string;
  /** Gross amount in MAJOR units (euros, not cents). Callers convert. */
  amount: number;
  currency: string;
  method: PaymentMethod;
  /** Optional provider extra persisted on the row (Stripe checkout session). */
  checkoutSessionId?: string | null;
  /** Overrides the default `notes` line when the provider wants a specific one. */
  notes?: string;
  /**
   * The workspace treasury account the money landed in (`finance_bank_accounts.id`),
   * when the provider knows it — bank-feed reconciliation does (#315); card acquirers
   * settle later and leave it null. Drives the per-account running balance.
   */
  bankAccountId?: string | null;
  /** When the money moved, if the source knows (a confirmed transfer receipt). Defaults to now. */
  paidAt?: string | null;
  /** The workspace the charge was minted for; a mismatch with the invoice's is refused, never booked. */
  expectedWorkspaceId?: string | null;
}

export interface RecordResult {
  ok: boolean;
  /** True when this providerRef was already ingested — a safe no-op, not an error. */
  duplicate?: boolean;
  paymentId?: string;
  /** Amount actually applied to invoices; the remainder sits as on-account credit. */
  allocated?: number;
  unallocated?: number;
  error?: string;
  /**
   * Set when the invoice was a DRAFT and this payment settled it in full: the document it was
   * issued as (`issue_invoice_on_online_payment`). Absent for an already-issued invoice or a
   * part payment, which legitimately leaves a pre-invoice draft.
   */
  issued?: { document_type: string | null; display_number: string | null; internal_number: string | null } | null;
  /** The issue step failed; the money was still booked. Named so the operator can act. */
  issue_error?: string;
}

/** Did this insert fail purely because the provider ref is already recorded? */
function isDuplicate(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === PG_UNIQUE_VIOLATION || /payments_provider_ref_uniq/.test(err.message ?? '');
}

/**
 * Default treasury attribution: providers auto-provision a settlement account row
 * (`finance_bank_accounts.provider_slug` = 'stripe' | 'viva' | 'revolut'), so a payment
 * whose caller didn't name an account still lands on the provider's own — the running
 * balances then reflect where the money actually sits without any manual step (#315).
 */
async function providerBankAccountId(
  supabase: any,
  workspaceId: string,
  provider: string,
): Promise<string | null> {
  // Checkout settlements from provider 'revolut' belong to the 'revolut_merchant'
  // settlement account, NOT the banking module's pocket rows (provider_slug 'revolut')
  // — the bank feed imports the real settlement onto those later, and attributing both
  // would double-count the running balance.
  const slug = provider === 'revolut' ? 'revolut_merchant' : provider;

  // The 'Stripe' account is the tenant's CONNECTED balance; a platform-collect charge sits with the
  // operator, so it is attributed only while Connect is live.
  if (slug === 'stripe') {
    const { data: pc } = await supabase
      .from('workspace_payment_config')
      .select('stripe_connect_account_id, charges_enabled')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (!pc?.stripe_connect_account_id || !pc?.charges_enabled) return null;
  }
  const { data } = await supabase
    .from('finance_bank_accounts')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('provider_slug', slug)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return data?.id ?? null;
}

/** Does this payment already have its allocation rows? */
async function hasAllocations(supabase: any, paymentId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('payment_allocations')
    .select('id', { count: 'exact', head: true })
    .eq('payment_id', paymentId);
  // On a read failure, claim allocations EXIST. Healing is an insert; guessing "missing" when we
  // cannot see would double-allocate a payment that was already fine. The over-allocation trigger
  // would reject it, but "do nothing on a blind read" is the safer default for a write path.
  if (error) {
    console.error('[payments] could not count allocations for', paymentId, error.message);
    return true;
  }
  return (count ?? 0) > 0;
}

/**
 * Has this provider payment already been ingested? Checked BEFORE the insert so the
 * common retry path is a cheap read; the unique index is the actual race-proof guarantee.
 */
async function findExisting(
  supabase: any,
  provider: string,
  providerRef: string,
): Promise<string | null> {
  const { data } = await supabase
    .from('payments')
    .select('id')
    .eq('provider', provider)
    .eq('provider_ref', providerRef)
    .maybeSingle();
  return data?.id ?? null;
}

/**
 * Record a payment against ONE invoice.
 *
 * Allocation is capped at the invoice's CURRENT `amount_due`, re-read inside this call:
 * a webhook/redirect race, a double-click, or paying an invoice that
 * was settled manually in the meantime must not over-allocate. Any excess is left as
 * unallocated on-account credit rather than being silently dropped or refused — the money
 * genuinely arrived.
 */
export async function recordInvoicePayment(
  supabase: any,
  invoiceId: string,
  src: PaymentSource,
): Promise<RecordResult> {
  // A redelivery is only a no-op if the FIRST delivery actually finished. If the payment row
  // landed but its allocation did not, this is the retry that repairs it — fall through with the
  // existing payment id instead of inserting a second one. (#287 T1-1)
  const existingId = await findExisting(supabase, src.provider, src.providerRef);
  if (existingId && await hasAllocations(supabase, existingId)) {
    console.log(`[payments] ${src.provider} ${src.providerRef} already recorded as ${existingId}`);
    return { ok: true, duplicate: true, paymentId: existingId };
  }
  if (existingId) {
    console.warn(`[payments] ${src.provider} ${src.providerRef} recorded as ${existingId} but has NO allocations — healing on redelivery`);
  }

  const { data: inv, error: invErr } = await supabase
    .from('invoices')
    .select('*, contact:crm_contacts!customer_contact_id(id, email, name), company:crm_companies!customer_company_id(id, email, name)')
    .eq('id', invoiceId)
    .single();
  if (invErr || !inv) {
    console.error('[payments] invoice not found', invoiceId, invErr?.message);
    return { ok: false, error: `invoice ${invoiceId} not found` };
  }

  if (src.expectedWorkspaceId && src.expectedWorkspaceId !== inv.workspace_id) {
    console.error(`[payments] ${src.provider} ${src.providerRef} was minted for workspace ${src.expectedWorkspaceId}, invoice ${invoiceId} is not in it`);
    return { ok: false, error: 'invoice does not belong to the charging workspace' };
  }

  const currency = (src.currency || inv.currency || 'eur').toUpperCase();

  // Healing an earlier delivery: the payment already exists, only its allocation is missing.
  const { data: paymentRow, error: payErr } = existingId
    ? { data: { id: existingId }, error: null }
    : await supabase
    .from('payments')
    .insert({
      workspace_id: inv.workspace_id,
      direction: 'in',
      amount: src.amount,
      currency,
      method: src.method,
      paid_at: src.paidAt ?? new Date().toISOString(),
      counterparty_contact_id: inv.customer_contact_id,
      counterparty_company_id: inv.customer_company_id,
      bank_account_id: src.bankAccountId ?? await providerBankAccountId(supabase, inv.workspace_id, src.provider),
      reference: `${src.providerLabel} ${src.providerRef}`,
      notes: src.notes ?? `Inv ${inv.internal_number} via ${src.providerLabel}`,
      provider: src.provider,
      provider_ref: src.providerRef,
      stripe_payment_intent_id: src.provider === 'stripe' ? src.providerRef : null,
      // Legacy Stripe-only column: keep populating it for existing reporting. Falls back to
      // the session the invoice recorded when the checkout link was minted.
      stripe_checkout_session_id:
        src.checkoutSessionId ?? (src.provider === 'stripe' ? inv.stripe_checkout_session_id ?? null : null),
    })
    .select('id')
    .single();

  if (payErr || !paymentRow) {
    // Lost the race to a concurrent delivery of the same event — the other one won,
    // and it did (or is doing) the identical work. Not a failure.
    if (isDuplicate(payErr)) {
      const winner = await findExisting(supabase, src.provider, src.providerRef);
      console.log(`[payments] concurrent duplicate for ${src.provider} ${src.providerRef}`);
      return { ok: true, duplicate: true, paymentId: winner ?? undefined };
    }
    console.error('[payments] insert failed', payErr?.message);
    return { ok: false, error: payErr?.message ?? 'payments insert failed' };
  }

  // Cap the allocation at what is still owed RIGHT NOW.
  // Money in one currency never settles a document in another; it waits on account for a human.
  const sameCurrency = currency === String(inv.currency || 'EUR').toUpperCase();
  const due = sameCurrency ? Number(inv.amount_due ?? 0) : 0;
  const applied = Math.max(0, Math.min(due, src.amount));
  const unallocated = Number((src.amount - applied).toFixed(2));
  const invNo = invoiceDisplayNumber(inv);

  // A redelivery of a payment that never allocated anything has nothing to heal; replaying the
  // customer notifications for it would send a second "payment received" for the same money.
  if (existingId && applied <= 0) {
    console.log(`[payments] ${src.provider} ${src.providerRef} already recorded as ${existingId} (on-account, nothing to allocate)`);
    return { ok: true, duplicate: true, paymentId: existingId, allocated: 0, unallocated };
  }

  // A DRAFT settled in full becomes the document the buyer is entitled to — BEFORE the
  // allocation, so issuing and settling are one delivery and the allocation trigger moves an
  // ISSUED document to `paid`, not a draft. Until this step existed every storefront receipt and
  // every quote pre-invoice paid by card ended as a draft whose row said `paid`: no legal number,
  // no issue date, nothing filed with AADE — while the customer had a payment confirmation.
  // A part payment (a deposit) legitimately leaves the pre-invoice a draft.
  let issued: RecordResult['issued'] = null;
  let issueError: string | undefined;
  if (inv.status === 'draft' && due > 0 && applied >= due - 0.005) {
    const r = await issueDraftOnFullPayment(supabase, inv.id, src);
    issued = r.issued;
    issueError = r.error;
  }

  if (applied > 0) {
    const { error: allocErr } = await supabase
      .from('payment_allocations')
      .insert({ payment_id: paymentRow.id, invoice_id: inv.id, amount: applied });
    if (allocErr) {
      // The payment row stands (money did arrive) but the books won't show the invoice
      // settled — loud, because it needs a human.
      console.error('[payments] allocation insert failed', allocErr.message);
      return { ok: false, paymentId: paymentRow.id, error: allocErr.message };
    }
  }
  if (issued && !inv.order_id) await openOrderForPaidGoods(supabase, inv.id);
  if (unallocated > 0) {
    console.warn(
      `[payments] ${src.provider} ${src.providerRef}: ${unallocated} ${currency} exceeds invoice ${invNo} due (${due}) — left as on-account credit`,
    );
  }

  console.log(
    `[payments] recorded ${src.provider} payment ${paymentRow.id} for invoice ${invNo} (${src.amount} ${currency}, allocated ${applied})`,
  );

  // Finance-facing bell, one per member who runs finance, routed through Flows.
  if (applied > 0) {
    await emitFlowEventToWorkspaceRoles(inv.workspace_id, [...financeRoles()], 'invoice_paid', (uid) => ({
      user_id: uid,
      type: 'invoice_paid',
      title: `Invoice ${invNo} paid`,
      body: `${currency} ${src.amount.toFixed(2)} received via ${src.method === 'card' ? 'card' : src.providerLabel}.`,
      action_url: `/finance/invoices/${inv.id}`,
      invoice_id: inv.id,
      amount: src.amount,
      currency,
      provider: src.provider,
      payment_intent_id: src.providerRef,
      workspace_id: inv.workspace_id,
    })).catch(() => {});
  }

  // Customer-facing: seller-branded receipt + notification, same document a manual
  // payment produces. Backgrounded — the provider must not wait on PDF rendering.
  const cust = (inv.company ?? inv.contact) as { email?: string; name?: string } | null;
  runInBackground((async () => {
    const receiptUrl = await generatePaymentReceipt(paymentRow.id);
    await emitFlowEvent('payment_received', {
      type: 'payment_received',
      customer_email: cust?.email ?? undefined,
      customer_name: cust?.name ?? undefined,
      invoice_id: inv.id,
      payment_id: paymentRow.id,
      amount: `${src.amount.toFixed(2)} ${currency}`,
      currency,
      workspace_id: inv.workspace_id,
      receipt_url: receiptUrl ?? undefined,
      receipt_line: receiptLineFor(receiptUrl),
      title: `Payment received — ${src.amount.toFixed(2)} ${currency}`,
      body: `We received your payment of ${src.amount.toFixed(2)} ${currency} for invoice ${invNo}.`,
      action_url: `/finance/invoices/${inv.id}`,
    }).catch(() => {});
  })());

  return {
    ok: true, paymentId: paymentRow.id, allocated: applied, unallocated,
    ...(issued ? { issued } : {}),
    ...(issueError ? { issue_error: issueError } : {}),
  };
}

/**
 * Record a payment against a customer's WHOLE outstanding balance (no single invoice) —
 * the statement "pay balance" flow. Allocates oldest-first across open invoices; any
 * remainder stays as unallocated on-account credit.
 */
export async function recordStatementPayment(
  supabase: any,
  party: { workspaceId: string; partyType: 'company' | 'contact'; partyId: string },
  src: PaymentSource,
): Promise<RecordResult> {
  // Same heal as recordInvoicePayment: a redelivery repairs a payment whose allocations never
  // landed, rather than reporting success over a half-finished ingestion. (#287 T1-1)
  const existingId = await findExisting(supabase, src.provider, src.providerRef);
  if (existingId && await hasAllocations(supabase, existingId)) {
    console.log(`[payments] statement ${src.provider} ${src.providerRef} already recorded as ${existingId}`);
    return { ok: true, duplicate: true, paymentId: existingId };
  }
  if (existingId) {
    console.warn(`[payments] statement ${src.provider} ${src.providerRef} recorded as ${existingId} but has NO allocations — healing on redelivery`);
  }

  const currency = (src.currency || 'eur').toUpperCase();
  const isCompany = party.partyType === 'company';

  const { data: paymentRow, error: payErr } = existingId
    ? { data: { id: existingId }, error: null }
    : await supabase
    .from('payments')
    .insert({
      workspace_id: party.workspaceId,
      direction: 'in',
      amount: src.amount,
      currency,
      method: src.method,
      paid_at: new Date().toISOString(),
      counterparty_contact_id: isCompany ? null : party.partyId,
      counterparty_company_id: isCompany ? party.partyId : null,
      bank_account_id: src.bankAccountId ?? await providerBankAccountId(supabase, party.workspaceId, src.provider),
      reference: `${src.providerLabel} ${src.providerRef}`,
      notes: src.notes ?? `Account balance via ${src.providerLabel}`,
      provider: src.provider,
      provider_ref: src.providerRef,
      stripe_payment_intent_id: src.provider === 'stripe' ? src.providerRef : null,
    })
    .select('id')
    .single();

  if (payErr || !paymentRow) {
    if (isDuplicate(payErr)) {
      const winner = await findExisting(supabase, src.provider, src.providerRef);
      return { ok: true, duplicate: true, paymentId: winner ?? undefined };
    }
    console.error('[payments] statement insert failed', payErr?.message);
    return { ok: false, error: payErr?.message ?? 'payments insert failed' };
  }

  // Oldest-first across this party's open invoices.
  const { data: openInvoices } = await supabase
    .from('invoices')
    .select('id, amount_due, issued_at, status')
    .eq('workspace_id', party.workspaceId)
    .eq('currency', currency)
    .eq(isCompany ? 'customer_company_id' : 'customer_contact_id', party.partyId)
    .order('issued_at', { ascending: true });

  let remaining = src.amount;
  const allocations: Array<{ payment_id: string; invoice_id: string; amount: number }> = [];
  for (const inv of (openInvoices ?? [])) {
    if (remaining <= 0) break;
    if (inv.status === 'void' || inv.status === 'credit_noted' || inv.status === 'draft') continue;
    const due = Number(inv.amount_due || 0);
    if (due <= 0) continue;
    const applied = Math.min(due, remaining);
    allocations.push({ payment_id: paymentRow.id, invoice_id: inv.id, amount: applied });
    remaining -= applied;
  }
  if (existingId && allocations.length === 0) {
    return { ok: true, duplicate: true, paymentId: existingId, allocated: 0, unallocated: src.amount };
  }
  if (allocations.length > 0) {
    const { error: allocErr } = await supabase.from('payment_allocations').insert(allocations);
    if (allocErr) {
      // Was logged and ignored, then the function returned ok:true with a NON-ZERO
      // `allocated` computed from the intended allocation array rather than from what the
      // database accepted. So a customer could pay their whole account balance through
      // Stripe/Viva, the `payments` row would land, NO payment_allocations rows would land,
      // and the webhook reported success — leaving every invoice open and AR aging wrong,
      // with the only trace an edge-function log line nobody reads.
      console.error('[payments] statement allocations insert failed', allocErr.message);
      return {
        ok: false,
        paymentId: paymentRow.id,
        error: `Payment ${paymentRow.id} was recorded but could not be allocated to invoices: ${allocErr.message}`,
      };
    }
  }

  const { data: partyRow } = await supabase
    .from(isCompany ? 'crm_companies' : 'crm_contacts')
    .select('email, name')
    .eq('id', party.partyId)
    .maybeSingle();

  runInBackground((async () => {
    const receiptUrl = await generatePaymentReceipt(paymentRow.id);
    await emitFlowEvent('payment_received', {
      type: 'payment_received',
      customer_email: (partyRow as any)?.email ?? undefined,
      customer_name: (partyRow as any)?.name ?? undefined,
      payment_id: paymentRow.id,
      amount: `${src.amount.toFixed(2)} ${currency}`,
      currency,
      workspace_id: party.workspaceId,
      receipt_url: receiptUrl ?? undefined,
      receipt_line: receiptLineFor(receiptUrl),
      title: `Payment received — ${src.amount.toFixed(2)} ${currency}`,
      body: `We received your account payment of ${src.amount.toFixed(2)} ${currency}. Thank you.`,
      action_url: '/finance',
    }).catch(() => {});
  })());

  console.log(
    `[payments] recorded ${src.provider} statement payment ${paymentRow.id} (${src.amount} ${currency}); ${allocations.length} invoice(s), ${remaining.toFixed(2)} on account`,
  );

  return {
    ok: true,
    paymentId: paymentRow.id,
    allocated: Number((src.amount - remaining).toFixed(2)),
    unallocated: Number(remaining.toFixed(2)),
  };
}

/** A store sale is born an invoice with no order, and dispatch only sees orders. Idempotent in SQL. */
async function openOrderForPaidGoods(supabase: any, invoiceId: string): Promise<void> {
  const { data: goods, error: readErr } = await supabase
    .from('invoice_items').select('id').eq('invoice_id', invoiceId).not('product_id', 'is', null).limit(1);
  const { error } = readErr ? { error: readErr } : goods?.length
    ? await supabase.rpc('generate_order_from_invoice', { p_invoice_id: invoiceId, p_mark_delivered: false })
    : { error: null };
  if (error) console.error(`[payments] no order opened for paid invoice ${invoiceId}: ${error.message}`);
}

/** Issue a draft that an online payment has just settled in full. */
async function issueDraftOnFullPayment(
  supabase: any,
  invoiceId: string,
  src: PaymentSource,
): Promise<{ issued: RecordResult['issued']; error?: string }> {
  // AADE 8.12 by NAME (CLAUDE.md 1c): a card charge is POS / e-POS, a bank reference settles
  // into the merchant's domestic account. Never an integer literal here.
  const methodCode = src.method === 'card'
    ? MYDATA_PAYMENT_CODE.pos
    : src.method === 'bank_transfer'
      ? MYDATA_PAYMENT_CODE.domestic_account
      : MYDATA_PAYMENT_CODE.web_banking;
  const { data, error } = await supabase.rpc('issue_invoice_on_online_payment', {
    p_invoice_id: invoiceId,
    p_payment_method_code: methodCode,
  });
  if (error) {
    console.error(`[payments] issue on payment FAILED for invoice ${invoiceId}: ${error.message}`);
    return { issued: null, error: error.message };
  }
  const out = (data ?? {}) as { issued?: boolean; reason?: string; document_type?: string; display_number?: string; internal_number?: string };
  if (!out.issued) {
    // Not a failure: a concurrent delivery already issued it, or it was issued by hand meanwhile.
    console.log(`[payments] invoice ${invoiceId} not issued on payment: ${out.reason ?? 'unknown'}`);
    return { issued: null };
  }
  console.log(`[payments] issued ${out.document_type} ${out.display_number ?? out.internal_number} for invoice ${invoiceId} on ${src.provider} payment`);
  // finance-issue-invoice tells the flows once the document is filed (or at once where myDATA is off).
  runInBackground(transmitIssuedInvoice(invoiceId));
  return {
    issued: {
      document_type: out.document_type ?? null,
      display_number: out.display_number ?? null,
      internal_number: out.internal_number ?? null,
    },
  };
}

/**
 * Hand the freshly issued document to myDATA through the ONE transmission path.
 *
 * `finance-issue-invoice` owns the connector resolution, the credit reservation, the duplicate
 * guard on `fiscal_submissions` and the stamp on the invoice; calling it (as the service role,
 * which it recognises as a trusted server caller) means this path cannot drift from the manual
 * one. Best-effort: the provider must never see a 5xx because AADE was slow.
 */
async function transmitIssuedInvoice(invoiceId: string): Promise<void> {
  try {
    const base = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!base || !key) return;
    const res = await fetch(`${base}/functions/v1/finance-issue-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, apikey: key },
      body: JSON.stringify({ invoice_id: invoiceId, submit_fiscal: true, just_issued: true }),
    });
    const out = await res.json().catch(() => null) as { fiscal?: { ok?: boolean; code?: string; error?: string } } | null;
    if (!res.ok) {
      console.error(`[payments] myDATA transmission request failed (${res.status}) for ${invoiceId}`, out);
      return;
    }
    if (out?.fiscal && out.fiscal.ok === false) {
      console.error(`[payments] myDATA transmission NOT accepted for ${invoiceId}: ${out.fiscal.code ?? ''} ${out.fiscal.error ?? ''}`);
    }
  } catch (err) {
    console.error('[payments] myDATA transmission threw', invoiceId, err);
  }
}

/**
 * Generate the seller's own payment receipt (απόδειξη είσπραξης) and return a link.
 * `finance-invoice-pdf` accepts a service call (x-cron-secret) for payment receipts
 * specifically, since a webhook has no user.
 *
 * Best-effort by design: a receipt failure must never fail the webhook (the provider
 * would retry the whole delivery). We fall back to a receipt-less notification.
 */
export async function generatePaymentReceipt(paymentId: string): Promise<string | null> {
  try {
    const base = Deno.env.get('SUPABASE_URL');
    const secret = Deno.env.get('CRON_SECRET');
    if (!base || !secret) return null;
    const res = await fetch(`${base}/functions/v1/finance-invoice-pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      body: JSON.stringify({ payment_id: paymentId }),
    });
    if (!res.ok) {
      console.error(`[payments] receipt generation failed (${res.status}) for ${paymentId}`);
      return null;
    }
    const out = await res.json();
    return (out?.pdf_url as string) ?? null;
  } catch (err) {
    console.error('[payments] receipt generation threw', err);
    return null;
  }
}

/** Customer-facing "download your receipt" line for the payment_received email. */
export function receiptLineFor(url: string | null): string {
  return url ? `<p><a href="${url}">Download your receipt</a></p>` : '';
}

/**
 * Run follow-up work AFTER the webhook has already answered the provider.
 *
 * Providers give a delivery ~10s before timing out and retrying. Rendering a receipt PDF
 * (font fetch + layout) eats into that, and the provider does not need to know about it —
 * the payment row is committed by the time we get here. `EdgeRuntime.waitUntil` keeps the
 * worker alive past the response. Falls back to awaiting inline where unsupported.
 */
export function runInBackground(work: Promise<unknown>): Promise<void> {
  return sharedRunInBackground(work, 'payments');
}
