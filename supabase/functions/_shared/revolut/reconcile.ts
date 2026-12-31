/**
 * Revolut feed reconciliation (#315 phase 2) — match incoming statement lines to open
 * invoices and settle them through the ONE money path.
 */

// deno-lint-ignore-file no-explicit-any

import { recordInvoicePayment } from '../payments/record-payment.ts';
import { emitFlowEvent } from '../flow-events.ts';
import { transliterateToLatin } from '../transliterate.ts';
import { financeNotifyRecipient } from './notify.ts';

/**
 * The only transaction type that can be a counterparty paying us (or us paying a
 * supplier). Everything else in the feed is own-money and must never reach the ladder.
 */
export const RECONCILABLE_TX_TYPE = 'transfer';

export interface ReconcileResult {
  scanned: number;
  autoMatched: number;
  suggested: number;
  unmatched: number;
  /** Internal pocket→pocket movements stamped `ignored` rather than offered for matching. */
  internal: number;
  errors: string[];
}

interface OpenInvoice {
  id: string;
  internal_number: string;
  amount_due: number;
  currency: string;
  customer_name: string;
}

/** Case/diacritic/script-insensitive normal form for name comparison. */
export function nameKey(s: string | null | undefined): string {
  if (!s) return '';
  return (transliterateToLatin(s) ?? s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

function centsEqual(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/**
 * Shortest document number that may auto-settle on a reference alone (#359 CM-16).
 *
 * `nameKey` reduces both sides to `A-Z0-9` runs, so `refText.includes(numberKey)` matched a bare
 * substring: a bill numbered `7` matched the reference "INVOICE 1007", and `21` matched every
 * transfer mentioning a date. Auto-settling is the one action here that moves money against a
 * document without a human, and it is awkward to reverse.
 */
const MIN_AUTO_MATCH_NUMBER_LEN = 4;

/**
 * Does the transfer text quote this document number?
 *
 * Token-boundary, not substring: the keys are already space-separated runs of `A-Z0-9`, so a real
 * quotation appears as a whole token. `INV1042` still matches `INV1042`; `7` no longer matches
 * `1007`. Short numbers are not refused outright — they simply cannot carry an auto-settle on
 * their own, and the amount+name ladder below still surfaces them for a human.
 */
function referenceQuotes(refText: string, numberKey: string): boolean {
  if (!numberKey || numberKey.length < MIN_AUTO_MATCH_NUMBER_LEN) return false;
  return ` ${refText} `.includes(` ${numberKey} `);
}

/** Names match when one normalized form contains the other (≥4 chars, so "AE" ≠ noise). */
function namesMatch(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  return a.includes(b) || b.includes(a);
}

async function loadOpenInvoices(service: any, workspaceId: string): Promise<OpenInvoice[]> {
  const { data, error } = await service
    .from('invoices')
    .select('id, internal_number:display_number, amount_due, currency, status, contact:crm_contacts!customer_contact_id(name), company:crm_companies!customer_company_id(name)')
    .eq('workspace_id', workspaceId)
    // A draft with a pay link is payable; recordInvoicePayment issues it when paid in full.
    .or('status.in.(issued,partially_paid,overdue),and(status.eq.draft,pay_token.not.is.null)')
    .gt('amount_due', 0);
  if (error) throw new Error(`open-invoice load failed: ${error.message}`);
  return (data ?? []).map((r: any) => ({
    id: r.id,
    internal_number: String(r.internal_number ?? ''),
    amount_due: Number(r.amount_due ?? 0),
    currency: String(r.currency ?? 'EUR').toUpperCase(),
    customer_name: nameKey(r.company?.name ?? r.contact?.name ?? ''),
  })).filter((i: OpenInvoice) => i.internal_number.length > 0);
}

async function loadProofClaims(
  service: any, workspaceId: string, openInvoiceIds: string[],
): Promise<Map<string, Array<{ amount: number; currency: string | null; payer: string }>>> {
  if (openInvoiceIds.length === 0) return new Map();
  const { data, error } = await service
    .from('invoice_payment_proofs')
    .select('invoice_id, ai_extracted')
    .eq('workspace_id', workspaceId)
    .in('invoice_id', openInvoiceIds)
    .eq('ai_status', 'checked')
    .in('ai_verdict', ['matches', 'review'])
    .eq('status', 'submitted');
  if (error) throw new Error(`payment-proof load failed: ${error.message}`);
  const out = new Map<string, Array<{ amount: number; currency: string | null; payer: string }>>();
  for (const r of (data ?? []) as any[]) {
    const x = r.ai_extracted ?? {};
    const amount = Number(x.amount);
    const payer = nameKey(x.payer_name ?? '');
    if (!(amount > 0) || payer.length < 4) continue;
    const list = out.get(r.invoice_id) ?? [];
    list.push({ amount, currency: typeof x.currency === 'string' ? x.currency.toUpperCase() : null, payer });
    out.set(r.invoice_id, list);
  }
  return out;
}

export interface LegShape {
  /** Legs of this transaction that credit one of our accounts. */
  inLegs: number;
  /** Legs that debit one of our accounts — their presence means the money never left us. */
  outLegs: number;
  /**
   * How many legs the parent transaction actually had, per the rows themselves.
   *
   * `inLegs + outLegs < legsTotal` means we are looking at part of a transaction. Its shape is
   * unknown, not external — and the difference is a pocket transfer settling a customer invoice.
   */
  legsTotal: number | null;
}

/**
 * Group the feed's per-leg rows back onto their parent transaction.
 *
 * A single Revolut transaction becomes N rows (`<txid>:<legid>`), so amount-matching a
 * row in isolation is matching a fragment. The shape of the whole transaction is what
 * says whether its `in` leg is real incoming money (external counterparty → one in leg,
 * no out leg) or an internal pocket move (in AND out legs, both ours).
 */
export async function loadLegShapes(service: any, workspaceId: string, transactionIds: string[]): Promise<Map<string, LegShape>> {
  const shapes = new Map<string, LegShape>();
  if (transactionIds.length === 0) return shapes;
  for (let i = 0; i < transactionIds.length; i += 200) {
    const { data, error } = await service
      .from('revolut_bank_transactions')
      .select('transaction_id, direction, legs_total')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'revolut')
      .in('transaction_id', transactionIds.slice(i, i + 200));
    // THROW (#359 CM-12). This read destructured `{ data }` only, so a failed page contributed
    // nothing and every transaction in it fell to the "external money" default — a whole page of
    // pocket transfers auto-matched against customer invoices, with the run reporting success.
    // An incomplete picture must stop the pass, not quietly shrink it.
    if (error) throw new Error(`leg-shape load failed: ${error.message}`);
    for (const row of (data ?? []) as Array<{ transaction_id: string; direction: string; legs_total: number | null }>) {
      const cur = shapes.get(row.transaction_id) ?? { inLegs: 0, outLegs: 0, legsTotal: null };
      if (row.direction === 'in') cur.inLegs++; else cur.outLegs++;
      // Every row of one transaction carries the same total; keep the first non-null we see.
      if (cur.legsTotal === null && typeof row.legs_total === 'number') cur.legsTotal = row.legs_total;
      shapes.set(row.transaction_id, cur);
    }
  }
  return shapes;
}

/**
 * Is this transaction's shape fully known? (#359 CM-12)
 *
 * `null` legsTotal is a row written before the column existed — unknowable, so it counts as
 * incomplete. Fewer rows than the total means the rest have not been written yet.
 */
/**
 * Does this provider split one transaction into several rows?
 *
 * Only Revolut does. A statement row imported from a bank IS the whole transaction, so demanding
 * a leg shape for it would leave every such row permanently unmatched — the fail-closed guard
 * below firing on data that was never multi-leg.
 */
export function carriesLegs(provider: string | null | undefined): boolean {
  return String(provider ?? '') === 'revolut';
}

export function legShapeIsComplete(shape: LegShape | undefined): boolean {
  if (!shape) return false;
  if (typeof shape.legsTotal !== 'number') return false;
  return shape.inLegs + shape.outLegs >= shape.legsTotal;
}

/** How far apart the operator's stated payment date and the bank's booking date may be. */
const RECORDED_PAYMENT_WINDOW_DAYS = 10;

/** Is this feed line a payment somebody already wrote down by hand? */
export async function findAlreadyRecordedPayment(
  service: any,
  workspaceId: string,
  tx: any,
): Promise<string | null> {
  // A payment WE wrote for this very line, whose allocation never landed, is retried by the
  // ladder (its heal-on-duplicate path), not bound as if somebody had settled it by hand.
  const { data: own, error: ownErr } = await service
    .from('payments')
    .select('id, payment_allocations(count), planned_payments!planned_payments_paid_payment_id_fkey(count)')
    .eq('workspace_id', workspaceId)
    .eq('provider', String(tx.provider ?? 'revolut'))
    .eq('provider_ref', String(tx.provider_ref ?? ''))
    .maybeSingle();
  if (ownErr) throw new Error(`own-payment lookup failed: ${ownErr.message}`);
  if (own) {
    const settles = Number((own as any).payment_allocations?.[0]?.count ?? 0)
      + Number((own as any).planned_payments?.[0]?.count ?? 0);
    return settles > 0 ? (own as { id: string }).id : null;
  }

  const bankAccountId = tx.bank_account_id ?? null;
  // No account on the line means we cannot tell which balance it moved, and "probably that one"
  // is not a standard to double-book money against.
  if (!bankAccountId) return null;

  const bookedAt = tx.booked_at ? new Date(tx.booked_at) : null;
  if (!bookedAt || Number.isNaN(bookedAt.getTime())) return null;
  const windowMs = RECORDED_PAYMENT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const from = new Date(bookedAt.getTime() - windowMs).toISOString();
  const to = new Date(bookedAt.getTime() + windowMs).toISOString();

  const amount = Number(tx.amount ?? 0);
  if (!(amount > 0)) return null;

  const { data, error } = await service
    .from('payments')
    .select('id, amount')
    .eq('workspace_id', workspaceId)
    .eq('direction', String(tx.direction))
    .eq('bank_account_id', bankAccountId)
    .eq('currency', String(tx.currency ?? 'EUR').toUpperCase())
    .gte('paid_at', from)
    .lte('paid_at', to)
    .limit(50);
  // An error is not "no match" — treating a failed read as an absence would quietly re-enable the
  // double-allocation this exists to stop, on exactly the days the database is unhappy.
  if (error) throw new Error(`recorded-payment lookup failed: ${error.message}`);

  const sameAmount = (data ?? []).filter((p: any) => centsEqual(Number(p.amount), amount));
  if (sameAmount.length !== 1) return null;
  const candidate = sameAmount[0] as { id: string };

  // Already spoken for by another line — binding it twice would report two transfers settled by
  // one payment. The partial unique index enforces this too; asking first keeps the error path
  // for genuine races rather than for the ordinary case.
  const { data: taken, error: takenErr } = await service
    .from('revolut_bank_transactions')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('reconciled_payment_id', candidate.id)
    .limit(1)
    .maybeSingle();
  if (takenErr) throw new Error(`recorded-payment binding check failed: ${takenErr.message}`);
  if (taken) return null;

  return candidate.id;
}

/**
 * Stamp a line as money that was already on the books. Writes NO payment and NO allocation —
 * that is the entire point.
 */
async function stampAlreadyRecorded(service: any, tx: any, paymentId: string): Promise<void> {
  const { error } = await service
    .from('revolut_bank_transactions')
    .update({
      match_status: 'matched',
      match_method: 'already_recorded',
      matched_at: new Date().toISOString(),
      reconciled_payment_id: paymentId,
      suggested_invoice_ids: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id);
  if (error) throw new Error(`already-recorded stamp failed: ${error.message}`);
}

/** Settle one line against one invoice and stamp the row. Shared by auto + manual. */
export async function settleTransaction(
  service: any,
  tx: any,
  invoiceId: string,
  method: 'reference' | 'amount_name' | 'manual',
): Promise<{ ok: boolean; error?: string }> {
  const res = await recordInvoicePayment(service, invoiceId, {
    provider: String(tx.provider ?? 'revolut'),
    providerRef: tx.provider_ref,
    providerLabel: tx.provider === 'statement' ? 'Bank transfer (imported statement)' : 'Bank transfer (Revolut)',
    amount: Number(tx.amount),
    currency: String(tx.currency ?? 'EUR'),
    method: 'bank_transfer',
    bankAccountId: tx.bank_account_id ?? null,
    paidAt: tx.booked_at ?? null,
    notes: tx.reference ? `Bank transfer: ${String(tx.reference).slice(0, 140)}` : undefined,
  });
  if (!res.ok) return { ok: false, error: res.error };
  const { error } = await service
    .from('revolut_bank_transactions')
    .update({
      match_status: 'matched',
      matched_invoice_id: invoiceId,
      match_method: method,
      matched_at: new Date().toISOString(),
      reconciled_payment_id: res.paymentId ?? null,
      suggested_invoice_ids: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id);
  if (error) return { ok: false, error: `stamp failed: ${error.message}` };
  return { ok: true };
}

/** Lines whose counterparty the workspace marked as owner / related-party capital (Finance → Settings). */
export async function loadCapitalLines(service: any, workspaceId: string, txIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < txIds.length; i += 200) {
    const { data, error } = await service.rpc('bank_lines_capital_party', {
      p_workspace_id: workspaceId, p_tx_ids: txIds.slice(i, i + 200),
    });
    if (error) throw new Error(`capital-party load failed: ${error.message}`);
    for (const r of (data ?? []) as Array<{ tx_id: string }>) out.add(String(r.tx_id));
  }
  return out;
}

/** Capital in or out: off the review queue, never matched, never alerted, still in the feed. */
async function stampCapital(service: any, tx: any): Promise<string | null> {
  const { error } = await service
    .from('revolut_bank_transactions')
    .update({
      match_status: 'ignored', match_method: 'owner_capital', suggested_invoice_ids: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tx.id);
  return error ? `${tx.provider_ref}: capital stamp failed: ${error.message}` : null;
}

/**
 * OUTGOING side (#315): match completed outgoing transfers to supplier bills, so a
 * drafted bill run (whose payment references carry the bill number) marks its bills
 * paid when it actually executes.
 */
export async function reconcileOutgoingRevolut(service: any, workspaceId: string): Promise<{ settled: number; unmatched: number; errors: string[] }> {
  const out = { settled: 0, unmatched: 0, errors: [] as string[] };
  const { data: txs, error: txErr } = await service
    .from('revolut_bank_transactions')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'revolut')
    .eq('match_status', 'unmatched')
    .eq('direction', 'out')
    .eq('state', 'completed')
    .eq('type', RECONCILABLE_TX_TYPE)
    .is('reconciled_payment_id', null)
    .order('booked_at', { ascending: true })
    .limit(200);
  if (txErr) { out.errors.push(`outgoing feed load failed: ${txErr.message}`); return out; }
  if (!txs?.length) return out;

  const shapes = await loadLegShapes(service, workspaceId, [...new Set<string>(txs.map((t: any) => String(t.transaction_id)))]);
  let capital: Set<string>;
  try { capital = await loadCapitalLines(service, workspaceId, txs.map((t: any) => String(t.id))); }
  catch (err) { out.errors.push(err instanceof Error ? err.message : String(err)); return out; }
  const recipientId = await financeNotifyRecipient(service, workspaceId);

  const { data: billRows, error: billErr } = await service
    .from('supplier_bills')
    .select('id, supplier_bill_number, supplier_name, supplier_company_id, supplier_contact_id, amount_due, currency, category_id')
    .eq('workspace_id', workspaceId)
    .gt('amount_due', 0);
  if (billErr) { out.errors.push(`open-bill load failed: ${billErr.message}`); return out; }
  const bills = (billRows ?? []).map((b: any) => ({
    ...b,
    numberKey: nameKey(String(b.supplier_bill_number ?? '')),
    nameKeyed: nameKey(String(b.supplier_name ?? '')),
    currency: String(b.currency ?? 'EUR').toUpperCase(),
  })).filter((b: any) => b.numberKey.length > 0 || b.nameKeyed.length > 0);

  for (const tx of txs as any[]) {
    if (capital.has(String(tx.id))) {
      const err = await stampCapital(service, tx);
      if (err) out.errors.push(err);
      continue;
    }
    const shape = shapes.get(String(tx.transaction_id));
    // Same fail-closed rule as the incoming side (#359 CM-12): an incomplete picture is not
    // "external", it is unknown. The default here was `{ inLegs: 0, outLegs: 1 }`, so a pocket
    // move whose credit leg had not synced looked like a supplier payment.
    if (!legShapeIsComplete(shape)) { out.unmatched++; continue; }
    // The mirror of the incoming guard: an out leg whose transaction also credits one of
    // our accounts is a pocket→pocket move, not a supplier payment.
    if (shape!.inLegs > 0) {
      const { error: ignErr } = await service
        .from('revolut_bank_transactions')
        .update({ match_status: 'ignored', updated_at: new Date().toISOString() })
        .eq('id', tx.id);
      if (ignErr) out.errors.push(`${tx.provider_ref}: internal stamp failed: ${ignErr.message}`);
      continue;
    }

    /**
     * BEFORE the ladder: is this money already on our books?
     *
     * It has to come first. The ladder below reasons about what a bill still OWES, so a payment
     * the operator recorded by hand is invisible to it — and a partly-recorded bill leaves a
     * remainder that is cent-equal to this very line, which the amount rule then allocates a
     * second time. Asking first turns both the double-allocation and the permanently unmatched
     * row into one honest verdict.
     */
    try {
      const recordedPaymentId = await findAlreadyRecordedPayment(service, workspaceId, tx);
      if (recordedPaymentId) {
        await stampAlreadyRecorded(service, tx, recordedPaymentId);
        continue;
      }
    } catch (err) {
      // Per-line, like every other failure in this loop. Letting it escape would abort the whole
      // outgoing pass and report the remaining lines as if they had been examined.
      out.errors.push(`${tx.provider_ref}: ${err instanceof Error ? err.message : String(err)}`);
      out.unmatched++;
      continue;
    }

    const refText = nameKey(String(tx.reference ?? ''));
    const cpName = nameKey(String(tx.counterparty_name ?? ''));
    const txCurrency = String(tx.currency ?? 'EUR').toUpperCase();
    const sameCcy = bills.filter((b: any) => b.currency === txCurrency && Number(b.amount_due) > 0);

    let bill: any = null;
    let method: 'reference' | 'amount_name' | null = null;

    /**
     * WE INSTRUCTED THIS PAYMENT, SO WE KNOW WHICH BILL IT PAYS (#359 CM-19).
     *
     * Re-deriving that from the reference text is guessing at something we recorded — and the
     * reference is editable in the dialog, so the guess fails exactly when somebody typed
     * something helpful. The payout row is looked up by the id Revolut gave the payment, which
     * is the same id the feed carries as `transaction_id`.
     */
    const { data: payout, error: payoutErr } = await service
      .from('payout_instructions')
      .select('supplier_bill_id, order_id')
      .eq('workspace_id', workspaceId)
      .eq('provider_id', String(tx.transaction_id ?? ''))
      .or('supplier_bill_id.not.is.null,order_id.not.is.null')
      .maybeSingle();
    if (payoutErr) {
      out.errors.push(`${tx.provider_ref}: payout lookup failed: ${payoutErr.message}`);
      out.unmatched++;
      continue;
    }
    const linkedBillId = (payout as { supplier_bill_id?: string } | null)?.supplier_bill_id ?? null;
    const linkedOrderId = (payout as { order_id?: string } | null)?.order_id ?? null;
    if (linkedBillId) {
      const linked = sameCcy.find((b: any) => b.id === linkedBillId);
      // Only when the bill still owes something in this currency. A linked bill that is already
      // settled is not an error — it means the feed caught up after a manual match.
      if (linked) { bill = linked; method = 'reference'; }
    }

    if (!bill) {
      const byNumber = sameCcy.filter((b: any) => referenceQuotes(refText, b.numberKey));
      const byAmountName = sameCcy.filter((b: any) =>
        centsEqual(Number(b.amount_due), Number(tx.amount)) && cpName && namesMatch(b.nameKeyed, cpName));

      if (byNumber.length === 1 && Number(tx.amount) <= Number(byNumber[0].amount_due) + 0.01) {
        bill = byNumber[0]; method = 'reference';
      } else if (byNumber.length === 0 && byAmountName.length === 1) {
        bill = byAmountName[0]; method = 'amount_name';
      }
    }
    if ((!bill || !method) && linkedOrderId) {
      const { error: poErr } = await service.rpc('_attach_payment_to_purchase_order_core', {
        p_order_id: linkedOrderId,
        p_feed_row_id: tx.id,
        p_amount: null,
        p_actor: null,
      });
      if (poErr) {
        out.errors.push(`${tx.provider_ref}: purchase order attach failed: ${poErr.message}`);
        out.unmatched++;
      } else {
        out.settled++;
      }
      continue;
    }

    if (!bill || !method) {
      out.unmatched++;
      // Only escalate when the tenant actually tracks payables. With no open bill to
      // match against, "outgoing money with no bill behind it" describes rent, payroll
      // and tax as much as it describes a missed supplier payment — the review queue
      // shows those; a notification each would train people to ignore the alert.
      if (recipientId && bills.length > 0 && !tx.unmatched_notified_at) {
        await notifyUnmatched(service, workspaceId, recipientId, tx, 'out');
      }
      continue;
    }

    try {
      // Idempotent payments row (provider, provider_ref unique). On a duplicate, pick
      // up the EXISTING row and continue — a crash between payment insert and
      // allocation insert must be healed on the next pass, not orphaned forever
      // (same doctrine as record-payment's heal-on-redelivery).
      let payId: string | null = null;
      const { data: pay, error: payErr } = await service.from('payments').insert({
        workspace_id: workspaceId,
        direction: 'out',
        amount: Number(tx.amount),
        currency: txCurrency,
        method: 'bank_transfer',
        paid_at: tx.booked_at ?? new Date().toISOString(),
        counterparty_company_id: bill.supplier_company_id,
        counterparty_contact_id: bill.supplier_contact_id,
        category_id: bill.category_id ?? null,
        bank_account_id: tx.bank_account_id ?? null,
        reference: `Bank transfer (Revolut) ${tx.provider_ref}`,
        notes: `Auto-matched to bill ${bill.supplier_bill_number ?? bill.id}`,
        provider: 'revolut',
        provider_ref: tx.provider_ref,
      }).select('id').single();
      if (pay) payId = pay.id;
      else if (payErr && /duplicate|unique/i.test(payErr.message ?? '')) {
        // WORKSPACE-SCOPED (#359 CM-17). The heal-on-duplicate path looked a payment up by
        // `(provider, provider_ref)` alone. Two workspaces can legitimately have the SAME Revolut
        // organisation connected — the same business, two tenants — and then the same
        // `<txid>:<legid>` exists in both. Picking the other one allocates this workspace's money
        // against somebody else's bill.
        const { data: existing, error: existErr } = await service.from('payments')
          .select('id').eq('workspace_id', workspaceId)
          .eq('provider', 'revolut').eq('provider_ref', tx.provider_ref).maybeSingle();
        if (existErr) throw new Error(`existing payment lookup failed: ${existErr.message}`);
        payId = existing?.id ?? null;
        if (payId) {
          const { count, error: countErr } = await service.from('payment_allocations')
            .select('id', { count: 'exact', head: true }).eq('payment_id', payId);
          if (countErr) throw new Error(`allocation count failed: ${countErr.message}`);
          if ((count ?? 0) > 0) {
            // Fully recorded earlier — just stamp the line and move on.
            await service.from('revolut_bank_transactions').update({
              match_status: 'matched', match_method: method,
              matched_at: new Date().toISOString(), reconciled_payment_id: payId,
              updated_at: new Date().toISOString(),
            }).eq('id', tx.id);
            out.settled++;
            continue;
          }
        }
      }
      if (!payId) {
        if (payErr) out.errors.push(`${tx.provider_ref}: ${payErr.message}`);
        continue;
      }
      const applied = Math.min(Number(tx.amount), Number(bill.amount_due));
      // The over-allocation trigger raises when sum(allocations) would exceed the bill
      // total; a race that trips it lands in errors and retries next pass.
      const { error: allocErr } = await service.from('payment_allocations').insert({
        payment_id: payId,
        supplier_bill_id: bill.id,
        amount: applied,
        amount_doc_currency: applied,
        fx_rate: 1,
      });
      if (allocErr) {
        out.errors.push(`${tx.provider_ref}: allocation failed: ${allocErr.message}`);
        continue;
      }
      const { error: stampErr } = await service.from('revolut_bank_transactions').update({
        match_status: 'matched',
        match_method: method,
        matched_at: new Date().toISOString(),
        reconciled_payment_id: payId,
        updated_at: new Date().toISOString(),
      }).eq('id', tx.id);
      if (stampErr) out.errors.push(`${tx.provider_ref}: stamp failed: ${stampErr.message}`);
      bill.amount_due = Number(bill.amount_due) - applied;
      out.settled++;
    } catch (err) {
      out.errors.push(`${tx.provider_ref}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

export async function reconcileWorkspaceRevolut(service: any, workspaceId: string): Promise<ReconcileResult> {
  const result: ReconcileResult = { scanned: 0, autoMatched: 0, suggested: 0, unmatched: 0, internal: 0, errors: [] };

  // WHICH ACCOUNT the money sits in decides whether it needs matching — not which provider
  // delivered the row. A merchant settlement account mirrors payments its own webhook already
  // settled, and re-matching one double-books the same money; a bank account holds unattributed
  // money whoever sent us the statement. Keeping this as `provider = 'revolut'` made the rule a
  // property of the integration, so a bank with no API could never be reconciled at all.
  const { data: reconcilable, error: acctErr } = await service
    .from('finance_bank_accounts')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('feed_kind', 'bank_account');
  if (acctErr) {
    result.errors.push(`bank-account load failed: ${acctErr.message}`);
    return result;
  }
  const reconcilableIds = ((reconcilable ?? []) as Array<{ id: string }>).map((a) => a.id);
  // No reconcilable account is not an error and not a reason to fall back to matching
  // everything — it means nothing here holds unattributed money.
  if (reconcilableIds.length === 0) return result;

  const { data: txs, error: txErr } = await service
    .from('revolut_bank_transactions')
    .select('*')
    .eq('workspace_id', workspaceId)
    .in('bank_account_id', reconcilableIds)
    .eq('match_status', 'unmatched')
    .eq('direction', 'in')
    .eq('state', 'completed')
    // Own-money movements (top-ups, exchanges, refunds, fees) are not invoice payments.
    .eq('type', RECONCILABLE_TX_TYPE)
    .is('reconciled_payment_id', null)
    .order('booked_at', { ascending: true })
    .limit(500);
  if (txErr) {
    result.errors.push(`feed load failed: ${txErr.message}`);
    return result;
  }
  const lines = txs ?? [];
  result.scanned = lines.length;
  if (lines.length === 0) return result;

  const shapes = await loadLegShapes(service, workspaceId, [...new Set<string>(lines.map((l: any) => String(l.transaction_id)))]);
  const { data: biz, error: bizErr } = await service
    .from('finance_settings')
    .select('business_name, business_name_en, responsible_name')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (bizErr) result.errors.push(`business identity load failed: ${bizErr.message}`);
  const ownNames = [biz?.business_name, biz?.business_name_en].map((n) => nameKey(n)).filter((n) => n.length >= 4);
  const ownerName = nameKey(biz?.responsible_name);
  let invoices: OpenInvoice[];
  try { invoices = await loadOpenInvoices(service, workspaceId); }
  catch (err) {
    result.errors.push(err instanceof Error ? err.message : String(err));
    return result;
  }
  let proofs = new Map<string, Array<{ amount: number; currency: string | null; payer: string }>>();
  try { proofs = await loadProofClaims(service, workspaceId, invoices.map((i) => i.id)); }
  catch (err) { result.errors.push(err instanceof Error ? err.message : String(err)); }
  let capital: Set<string>;
  try { capital = await loadCapitalLines(service, workspaceId, lines.map((l: any) => String(l.id))); }
  catch (err) {
    result.errors.push(err instanceof Error ? err.message : String(err));
    return result;
  }
  const recipientId = await financeNotifyRecipient(service, workspaceId);
  if (!recipientId) {
    console.warn(`[revolut/reconcile] ${workspaceId}: no active member — unmatched-payment alerts cannot be delivered`);
  }

  for (const tx of lines) {
    if (capital.has(String(tx.id))) {
      const err = await stampCapital(service, tx);
      if (err) result.errors.push(err); else result.internal++;
      continue;
    }
    // A single-row provider is one transaction, one leg, by construction — NOT the `{inLegs: 1,
    // outLegs: 0}` default that #359 CM-12 removed. That default was a GUESS about a Revolut
    // transaction whose sibling leg had not arrived; this is a fact about a format that has no
    // siblings. The guard below still fires, unchanged, for anything that does carry legs.
    const shape = carriesLegs(tx.provider)
      ? shapes.get(String(tx.transaction_id))
      : { inLegs: 1, outLegs: 0, legsTotal: 1 };

    // FAIL CLOSED on an incomplete picture (#359 CM-12). The default here used to be
    // `{ inLegs: 1, outLegs: 0 }` — "external money" — so a transaction whose sibling out leg had
    // not been written yet was auto-matched against a customer invoice. That is the exact hazard
    // CLAUDE.md records about this feed: match a row in isolation and an internal pocket move
    // settles a customer invoice.
    if (!legShapeIsComplete(shape)) {
      result.unmatched++;
      continue;
    }

    // Both sides of the transaction are ours → pocket→pocket move, not a payment. Stamp
    // it so it stops coming back on every pass instead of silently re-suggesting.
    // Safe because Revolut carries transfer fees as leg ATTRIBUTES, not as extra legs, so
    // a genuine incoming transfer has exactly one leg — and because `ignored` is not a
    // dead end: the row stays visible in the feed and is still matchable by hand.
    if (shape!.outLegs > 0) {
      const { error } = await service
        .from('revolut_bank_transactions')
        .update({ match_status: 'ignored', updated_at: new Date().toISOString() })
        .eq('id', tx.id);
      if (error) result.errors.push(`${tx.provider_ref}: internal stamp failed: ${error.message}`);
      else result.internal++;
      continue;
    }

    /**
     * Already on the books? Then bind, do not settle again.
     *
     * The mirror of the outgoing case: a customer transfer entered by hand — because somebody saw
     * it in the bank before the sync ran — leaves an invoice partly or fully paid. Fully paid, it
     * drops out of `loadOpenInvoices` and this line would sit unmatched forever; partly paid, the
     * remainder can be cent-equal to this line and rule 2 would settle it a second time.
     */
    try {
      const recordedPaymentId = await findAlreadyRecordedPayment(service, workspaceId, tx);
      if (recordedPaymentId) {
        await stampAlreadyRecorded(service, tx, recordedPaymentId);
        result.autoMatched++;
        continue;
      }
    } catch (err) {
      // Reported, not swallowed: the fallback is the ladder below, which is exactly the path that
      // can double-book, so a silent failure here would be the defect wearing the fix's clothes.
      result.errors.push(`${tx.provider_ref}: ${err instanceof Error ? err.message : String(err)}`);
      result.unmatched++;
      continue;
    }

    const refText = nameKey(String(tx.reference ?? ''));
    const cpName = nameKey(String(tx.counterparty_name ?? ''));

    // Sent by the business itself from another bank: an own-account move, not a customer paying.
    if (cpName && ownNames.includes(cpName)) {
      const { error } = await service
        .from('revolut_bank_transactions')
        .update({ match_status: 'ignored', updated_at: new Date().toISOString() })
        .eq('id', tx.id);
      if (error) result.errors.push(`${tx.provider_ref}: internal stamp failed: ${error.message}`);
      else result.internal++;
      continue;
    }
    // From the owner it may be capital or a loan rather than a sale; a human decides.
    const fromOwner = ownerName.length >= 4 && cpName === ownerName;

    const txCurrency = String(tx.currency ?? 'EUR').toUpperCase();
    const sameCurrency = invoices.filter((i) => i.currency === txCurrency);

    // 1. Invoice number quoted in the transfer text.
    const byNumber = sameCurrency.filter((i) => referenceQuotes(refText, nameKey(i.internal_number)));
    // 2/3. Amount and name signals.
    const byAmount = sameCurrency.filter((i) => centsEqual(i.amount_due, Number(tx.amount)));
    const byName = cpName ? sameCurrency.filter((i) => namesMatch(i.customer_name, cpName)) : [];
    // A customer receipt for this amount from this payer. Customer-supplied, so it only RANKS a suggestion.
    const byProof = cpName
      ? sameCurrency.filter((i) => (proofs.get(i.id) ?? []).some((p) =>
        centsEqual(p.amount, Number(tx.amount)) && (!p.currency || p.currency === txCurrency) && namesMatch(p.payer, cpName)))
      : [];

    // A transaction split across several incoming legs cannot be auto-settled: this row
    // is a fragment of the payment, so its amount matches nothing and its reference
    // matches everything. Candidates still surface for a human.
    const singleLeg = shape!.inLegs === 1 && !fromOwner;

    let settled = false;
    if (singleLeg && byNumber.length === 1) {
      const s = await settleTransaction(service, tx, byNumber[0].id, 'reference');
      if (s.ok) { result.autoMatched++; settled = true; } else result.errors.push(`${tx.provider_ref}: ${s.error}`);
    } else if (singleLeg && byAmount.length === 1 && byName.some((i) => i.id === byAmount[0].id)) {
      const s = await settleTransaction(service, tx, byAmount[0].id, 'amount_name');
      if (s.ok) { result.autoMatched++; settled = true; } else result.errors.push(`${tx.provider_ref}: ${s.error}`);
    }
    if (settled) {
      // A settled invoice's amount_due changed — reload so the next line can't re-hit it.
      try { invoices = await loadOpenInvoices(service, workspaceId); }
      catch (err) {
        result.errors.push(err instanceof Error ? err.message : String(err));
        return result;
      }
      continue;
    }

    // Weak signals → review queue with candidates (number hits first, then name, then amount).
    const candidates = [...new Set([...byNumber, ...byProof, ...byName, ...byAmount].map((i) => i.id))].slice(0, 5);
    if (candidates.length > 0) {
      const { error } = await service
        .from('revolut_bank_transactions')
        .update({
          match_status: 'suggested',
          suggested_invoice_ids: candidates,
          updated_at: new Date().toISOString(),
        })
        .eq('id', tx.id);
      if (error) result.errors.push(`${tx.provider_ref}: suggest stamp failed: ${error.message}`);
      else result.suggested++;
      continue;
    }

    result.unmatched++;
    // One notification per line, ever.
    if (recipientId && !tx.unmatched_notified_at) {
      await notifyUnmatched(service, workspaceId, recipientId, tx, 'in');
    }
  }

  return result;
}

/**
 * One `bank_payment_unmatched` event per feed line, ever (stamped via
 * `unmatched_notified_at`). Both directions use the same trigger — the payload's
 * `direction` lets a flow branch — so adding the money-out side needed no new trigger
 * type and no second seeded flow.
 */
async function notifyUnmatched(
  service: any,
  workspaceId: string,
  recipientId: string,
  tx: any,
  direction: 'in' | 'out',
): Promise<void> {
  const currency = String(tx.currency ?? 'EUR').toUpperCase();
  const amount = Number(tx.amount);
  const party = tx.counterparty_name ?? (direction === 'in' ? 'unknown sender' : 'unknown recipient');
  await emitFlowEvent('bank_payment_unmatched', {
    user_id: recipientId,
    type: 'bank_payment_unmatched',
    title: direction === 'in' ? 'Unmatched bank payment' : 'Unmatched outgoing payment',
    body: direction === 'in'
      ? `${currency} ${amount.toFixed(2)} from ${party} — no invoice matched. Review the bank feed.`
      : `${currency} ${amount.toFixed(2)} paid to ${party} — no supplier bill matched. Review the bank feed.`,
    action_url: `/finance?tab=bank_feed&tx=${tx.id}`,
    workspace_id: workspaceId,
    direction,
    amount,
    currency,
    counterparty: tx.counterparty_name ?? null,
    reference: tx.reference ?? null,
  }).catch((err: any) => console.warn('[revolut/reconcile] flow emit failed:', err?.message ?? err));
  const { error } = await service
    .from('revolut_bank_transactions')
    .update({ unmatched_notified_at: new Date().toISOString() })
    .eq('id', tx.id);
  if (error) console.warn('[revolut/reconcile] notified stamp failed:', error.message);
}
