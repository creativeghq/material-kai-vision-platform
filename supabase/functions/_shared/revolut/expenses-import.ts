/**
 * Card→person expense attribution (#315): import Revolut card expenses into the HR
 * expense-report system, attributed to the right employee, receipt included.
 */

// deno-lint-ignore-file no-explicit-any

import {
  getExpenseReceipt,
  listCards,
  listExpenses,
  listTeamMembers,
  issuerDomainFrom,
  normalizeExpense,
  type RevolutConfigRow,
} from './client.ts';

export interface ExpenseImportResult {
  ok: boolean;
  scanned: number;
  imported: number;
  unmatchedPerson: number;
  /** Card spend already booked from the bank feed as a company cost — never a trip claim. */
  companySpend: number;
  receipts: number;
  errors: string[];
}

function monthBounds(iso: string): { start: string; end: string; label: string } {
  const d = new Date(iso);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  const label = start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), label };
}

/** Find-or-create the person's monthly Revolut-card report (draft, one per currency). */
async function ensureMonthlyReport(
  service: any,
  workspaceId: string,
  userId: string,
  currency: string,
  spentAt: string,
): Promise<string> {
  const { start, end, label } = monthBounds(spentAt);
  const title = `Revolut card — ${label}`;
  const { data: existing, error: findErr } = await service
    .from('trip_expense_reports')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .eq('card_type', 'monthly')
    .eq('currency', currency)
    .eq('trip_start', start)
    .eq('title', title)
    .order('created_at')
    .limit(1)
    .maybeSingle();
  if (findErr) throw findErr;
  if (existing) return existing.id as string;
  const { data: created, error } = await service
    .from('trip_expense_reports')
    .insert({
      workspace_id: workspaceId,
      user_id: userId,
      title,
      purpose: 'Auto-imported Revolut card expenses',
      card_type: 'monthly',
      currency,
      status: 'draft',
      trip_start: start,
      trip_end: end,
    })
    .select('id')
    .single();
  if (error || !created) throw new Error(`report create failed: ${error?.message}`);
  return created.id as string;
}

/**
 * Card lifecycle guard (#315): an offboarded employee must not keep a live company
 * card. Freezes (never unfreezes — that stays a deliberate human action) every active
 * card whose holder's email maps to an employee with a past end_date or terminated
 * status. Runs with the cron sweep, so the window is at most ~6h.
 */
export async function enforceCardLifecycle(service: any, cfg: RevolutConfigRow): Promise<number> {
  const issuer = issuerDomainFrom(cfg.oauth_redirect_uri ?? '');
  const [members, cards] = await Promise.all([
    listTeamMembers(service, cfg, issuer),
    listCards(service, cfg, issuer),
  ]);
  const { data: gone } = await service
    .from('hr_employees')
    .select('id, status, end_date, contact:crm_contacts!crm_contact_id(email)')
    .eq('workspace_id', cfg.workspace_id)
    .or(`end_date.lte.${new Date().toISOString().slice(0, 10)},status.eq.terminated`);
  const goneEmails = new Set(
    ((gone ?? []) as any[])
      .map((r) => String(r.contact?.email ?? '').toLowerCase())
      .filter(Boolean),
  );
  if (goneEmails.size === 0) return 0;

  const memberIdsGone = new Set(
    members.filter((m) => goneEmails.has((m.email ?? '').toLowerCase())).map((m) => m.id),
  );
  let frozen = 0;
  for (const card of cards) {
    if (!card.holder_id || !memberIdsGone.has(card.holder_id)) continue;
    if (card.state === 'frozen' || card.state === 'terminated') continue;
    const { setCardFrozen } = await import('./client.ts');
    const res = await setCardFrozen(service, cfg, issuer, card.id, true);
    if (res.ok) {
      frozen++;
      console.warn(`[revolut/cards] froze card ${card.id} — holder is offboarded`);
    }
  }
  return frozen;
}

function personKey(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/** The expense names its transaction; the synced transaction names the card. */
async function cardIdsForTransactions(
  service: any, workspaceId: string, txIds: string[],
): Promise<{ cardByTx: Map<string, string>; booked: Set<string> }> {
  const out = new Map<string, string>();
  const booked = new Set<string>();
  const ids = [...new Set(txIds)];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await service
      .from('revolut_bank_transactions')
      .select('transaction_id, raw, reconciled_payment_id')
      .eq('workspace_id', workspaceId)
      .eq('provider', 'revolut')
      .in('transaction_id', ids.slice(i, i + 200));
    if (error) throw new Error(`card lookup failed: ${error.message}`);
    for (const r of (data ?? []) as Array<{ transaction_id: string; raw: any; reconciled_payment_id: string | null }>) {
      if (r.reconciled_payment_id) booked.add(r.transaction_id);
      const card = r.raw?.card?.id;
      if (typeof card === 'string' && card) out.set(r.transaction_id, card);
    }
  }
  return { cardByTx: out, booked };
}

export async function importRevolutExpenses(service: any, cfg: RevolutConfigRow): Promise<ExpenseImportResult> {
  const result: ExpenseImportResult = { ok: true, scanned: 0, imported: 0, unmatchedPerson: 0, companySpend: 0, receipts: 0, errors: [] };
  const workspaceId = cfg.workspace_id;
  try {
    const issuer = issuerDomainFrom(cfg.oauth_redirect_uri ?? '');
    const [members, cards, expenses] = await Promise.all([
      listTeamMembers(service, cfg, issuer),
      listCards(service, cfg, issuer),
      listExpenses(service, cfg, issuer, { from: new Date(Date.now() - 90 * 24 * 3600_000).toISOString() }),
    ]);
    const emailByMember = new Map(members.map((m) => [m.id, (m.email ?? '').toLowerCase()]));
    const holderByCard = new Map(cards.map((c) => [c.id, c.holder_id ?? '']));
    const memberByName = new Map<string, string>();
    for (const m of members) {
      const key = personKey(`${m.first_name ?? ''} ${m.last_name ?? ''}`);
      if (!key) continue;
      memberByName.set(key, memberByName.has(key) ? '' : m.id);
    }

    // Roster: employee email (via CRM contact) → { employeeId, userId }.
    const { data: roster, error: rosterErr } = await service
      .from('hr_employees')
      .select('id, user_id, contact:crm_contacts!crm_contact_id(email)')
      .eq('workspace_id', workspaceId)
      .not('user_id', 'is', null);
    if (rosterErr) throw new Error(`employee roster read failed: ${rosterErr.message}`);
    const personByEmail = new Map<string, { employeeId: string; userId: string }>();
    for (const r of (roster ?? []) as any[]) {
      const email = String(r.contact?.email ?? '').toLowerCase();
      if (email) personByEmail.set(email, { employeeId: r.id, userId: r.user_id });
    }

    const normalized = (expenses ?? []).filter((e: any) => e?.id).map(normalizeExpense);
    const { cardByTx, booked } = await cardIdsForTransactions(
      service, workspaceId, normalized.map((e) => e.transactionId).filter((t): t is string => !!t));

    /**
     * A pre-read set is a HINT, not a claim (#359 CM-14).
     *
     * It saves work on the common case — an expense already imported never reaches the API calls
     * below. It cannot prevent a repeat, because it is read once at the start of the run and the
     * decisive moment is minutes later. The claim is the insert.
     */
    const { data: seenRows, error: seenErr } = await service
      .from('revolut_expenses')
      .select('revolut_expense_id, import_status, item_id')
      .eq('workspace_id', workspaceId);
    if (seenErr) throw new Error(`expense ledger read failed: ${seenErr.message}`);
    const statusById = new Map((seenRows ?? []).map((r: any) => [r.revolut_expense_id as string, r.import_status as string]));

    /**
     * Heal rows a previous run claimed and never finished.
     *
     * `importing` with an `item_id` means the expense line WAS created and only the settle failed
     * — so it is imported, and saying otherwise would create a second reimbursable line. With no
     * item id, nothing was created: release the claim so this run can redo it.
     */
    for (const r of (seenRows ?? []) as any[]) {
      if (r.import_status !== 'importing') continue;
      if (r.item_id) {
        await service.from('revolut_expenses')
          .update({ import_status: 'imported' })
          .eq('workspace_id', workspaceId).eq('revolut_expense_id', r.revolut_expense_id);
        statusById.set(r.revolut_expense_id, 'imported');
      } else {
        await service.from('revolut_expenses')
          .delete()
          .eq('workspace_id', workspaceId).eq('revolut_expense_id', r.revolut_expense_id)
          .is('item_id', null);
        statusById.delete(r.revolut_expense_id);
      }
    }

    for (const exp of normalized) {
      const prior = statusById.get(exp.id);
      // An unattributed expense is retried every run: the employee may have been added since.
      if (prior && prior !== 'unmatched_person') continue;
      result.scanned++;
      const cardId = (exp.transactionId && cardByTx.get(exp.transactionId)) || '';
      const holderId = holderByCard.get(cardId) || (exp.payer ? memberByName.get(personKey(exp.payer)) : '') || '';
      const email = emailByMember.get(holderId) ?? '';
      const person = email ? personByEmail.get(email) : undefined;
      const amount = exp.amount;
      const currency = exp.currency;
      const spentAt = exp.spentAt ?? new Date().toISOString();

      const ledger: Record<string, unknown> = {
        workspace_id: workspaceId,
        revolut_expense_id: exp.id,
        card_id: cardId || null,
        holder_member_id: holderId || null,
        holder_email: email || null,
        merchant: exp.merchant,
        amount, currency,
        spent_at: exp.spentAt,
        state: exp.state,
        raw: expenses.find((e: any) => e?.id === exp.id) ?? null,
      };

      if (exp.transactionId && booked.has(exp.transactionId)) {
        result.companySpend++;
        const write = prior
          ? service.from('revolut_expenses').update({ ...ledger, import_status: 'company_spend' })
            .eq('workspace_id', workspaceId).eq('revolut_expense_id', exp.id).eq('import_status', 'unmatched_person')
          : service.from('revolut_expenses').insert({ ...ledger, import_status: 'company_spend' });
        const { error: spendErr } = await write;
        if (spendErr && !/duplicate|unique/i.test(spendErr.message ?? '')) {
          result.errors.push(`${exp.id}: ledger write failed: ${spendErr.message}`);
        }
        continue;
      }

      if (!person) {
        result.unmatchedPerson++;
        const write = prior
          ? service.from('revolut_expenses').update(ledger)
            .eq('workspace_id', workspaceId).eq('revolut_expense_id', exp.id).eq('import_status', 'unmatched_person')
          : service.from('revolut_expenses').insert({ ...ledger, import_status: 'unmatched_person' });
        const { error: ledgerErr } = await write;
        if (ledgerErr && !/duplicate|unique/i.test(ledgerErr.message ?? '')) {
          result.errors.push(`${exp.id}: ledger write failed: ${ledgerErr.message}`);
        }
        continue;
      }

      /** CLAIM IT FIRST (#359 CM-14). */
      const claimRow = { ...ledger, matched_user_id: person.userId, hr_employee_id: person.employeeId, import_status: 'importing' };
      let claimErr: { message?: string } | null = null;
      if (prior) {
        const { data: claimed, error } = await service.from('revolut_expenses').update(claimRow)
          .eq('workspace_id', workspaceId).eq('revolut_expense_id', exp.id).eq('import_status', 'unmatched_person')
          .select('id');
        claimErr = error ?? ((claimed ?? []).length === 0 ? { message: 'duplicate: claimed by another run' } : null);
      } else {
        ({ error: claimErr } = await service.from('revolut_expenses').insert(claimRow));
      }
      if (claimErr) {
        // Not an error worth reporting: another run has it, or it is already imported.
        if (!/duplicate|unique/i.test(claimErr.message ?? '')) {
          result.errors.push(`${exp.id}: claim failed: ${claimErr.message}`);
        }
        continue;
      }

      try {
        const reportId = await ensureMonthlyReport(service, workspaceId, person.userId, currency, spentAt);
        const { data: item, error: itemErr } = await service
          .from('trip_expense_items')
          .insert({
            report_id: reportId,
            workspace_id: workspaceId,
            expense_date: String(spentAt).slice(0, 10),
            category: 'other',
            description: `${exp.merchant ?? 'Card expense'} (Revolut ${exp.id.slice(0, 8)})`,
            vendor: exp.merchant,
            amount, currency,
            payment_method: 'company_card',
          })
          .select('id')
          .single();
        if (itemErr || !item) throw new Error(`item insert failed: ${itemErr?.message}`);

        // Receipt: same bucket + path scheme as the manual upload path, so signing,
        // PDF rendering and storage-GC treat it identically.
        let receiptImported = false;
        const receiptId = exp.receiptIds[0];
        if (receiptId) {
          try {
            const { bytes, contentType } = await getExpenseReceipt(service, cfg, issuer, exp.id, receiptId);
            const ext = contentType.includes('pdf') ? 'pdf' : contentType.includes('png') ? 'png' : 'jpg';
            const path = `trip-expenses/${reportId}/${item.id}-${Date.parse(spentAt)}.${ext}`;
            const { error: upErr } = await service.storage.from('pdf-documents')
              .upload(path, bytes, { contentType, upsert: true });
            if (!upErr) {
              await service.from('trip_expense_items').update({
                receipt_bucket: 'pdf-documents',
                receipt_path: path,
                receipt_name: `receipt-${exp.id.slice(0, 8)}.${ext}`,
                receipt_mime: contentType,
              }).eq('id', item.id);
              receiptImported = true;
              result.receipts++;
            }
          } catch (err) {
            console.warn('[revolut/expenses] receipt import skipped:', err instanceof Error ? err.message : err);
          }
        }

        // Settle the claim. The item id lands here BEFORE the status, so a crash between the two
        // leaves a row the heal above can read correctly.
        await service.from('revolut_expenses').update({
          report_id: reportId,
          item_id: item.id,
          receipt_imported: receiptImported,
          import_status: 'imported',
        }).eq('workspace_id', workspaceId).eq('revolut_expense_id', exp.id);
        result.imported++;
      } catch (err) {
        // The claim outlived the work. Release it so the next run retries, rather than leaving an
        // expense that can never be imported because a marker says it already was.
        await service.from('revolut_expenses')
          .delete()
          .eq('workspace_id', workspaceId).eq('revolut_expense_id', exp.id)
          .is('item_id', null);
        result.errors.push(`${exp.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } catch (err) {
    result.ok = false;
    result.errors.push(err instanceof Error ? err.message : String(err));
  }
  return result;
}
