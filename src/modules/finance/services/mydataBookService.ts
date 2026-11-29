/** The AADE myDATA aggregate book (Συνοπτικό Βιβλίο) — a READ-ONLY MIRROR. */
import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';

/**
 * Why a figure is or is not there. SQL decides this, never the client — a tile and a
 * report reading the same RPC then cannot disagree about whether a number is real.
 */
export type BookStatus = 'ok' | 'no_data' | 'collector_failed' | 'not_collected' | 'not_connected';

/** True only for the two statuses that carry real figures. Anything else must render
 *  its reason instead of its numbers — an unrecognised status fails closed to "unknown". */
export const hasFigures = (status: BookStatus | string): boolean => status === 'ok' || status === 'no_data';

export interface BookMonthRow {
  month: string;
  direction: 'income' | 'expense';
  net_value: number | null;
  vat_amount: number | null;
  withheld_amount: number | null;
  other_taxes_amount: number | null;
  stamp_duty_amount: number | null;
  fees_amount: number | null;
  deductions_amount: number | null;
  third_party_amount: number | null;
  gross_value: number | null;
  doc_count: number | null;
  status: BookStatus;
  fetched_at: string | null;
  /** Υπόλοιπο Εσ-Εξ — income net less expense net, on the income row only, and only
   *  when both directions are actually known. Derived in SQL. */
  balance: number | null;
}

export interface BookSyncState {
  last_attempt_at: string | null;
  last_success_at: string | null;
  covered_from: string | null;
  covered_to: string | null;
  last_status: 'not_collected' | 'ok' | 'collector_failed' | 'not_connected';
  source_errors: Record<string, unknown> | null;
  /** AADE's own retry-after, in seconds, when the last attempt was rate-limited. */
  retry_after_s: number | null;
  updated_at: string | null;
}

/** Filed under «Εγγραφές Οντότητας», and kept OUT of AADE's expense book. */
export interface EntityEntryRow {
  month: string;
  kind: 'payroll' | 'depreciation' | 'regularisation';
  doc_type: string;
  docs: number;
  net: number;
  vat: number;
}

export interface BookVsLedgerRow {
  month: string;
  direction: 'income' | 'expense';
  aade_net: number | null;
  aade_vat: number | null;
  aade_docs: number | null;
  aade_status: string | null;
  ledger_net: number;
  ledger_vat: number;
  ledger_docs: number;
  net_difference: number | null;
  verdict: 'matches' | 'differs' | 'outside_ledger' | 'not_classified' | BookStatus;
}

export type IssuedElsewhereState =
  | 'ready' | 'needs_customer' | 'needs_credited_invoice' | 'needs_refresh' | 'foreign_currency' | 'unsupported';

export interface IssuedElsewhereDoc {
  mark: string;
  doc_type: string;
  kind: 'invoice' | 'credit_note' | 'unsupported';
  doc_number: string | null;
  issue_date: string;
  counterpart_vat: string | null;
  counterpart_name: string | null;
  party_name: string | null;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  credited_mark: string | null;
  net: number;
  vat: number;
  gross: number;
  state: IssuedElsewhereState;
}

export interface IssuedElsewhereImportResult {
  invoices: number;
  credit_notes: number;
  skipped: { mark: string; reason: string }[];
}

export type BookDocumentFinding =
  | 'missing_from_ledger' | 'not_in_aade' | 'amount_differs' | 'dated_differently' | 'cancelled_at_aade'
  | 'month_not_classified' | 'partially_classified';

export interface BookDocumentDifference {
  finding: BookDocumentFinding;
  mark: string | null;
  doc_type: string | null;
  doc_number: string | null;
  party: string | null;
  issue_date: string | null;
  aade_net: number | null;
  ledger_net: number | null;
  effect: number | null;
  ledger_kind: 'invoice' | 'credit_note' | 'inbound_document' | null;
  ledger_id: string | null;
  note: string;
}

const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const mydataBookService = {
  async getMonthDifferences(workspaceId: string, month: string, direction: 'income' | 'expense'): Promise<BookDocumentDifference[]> {
    const { data, error } = await supabase.rpc('get_book_vs_ledger_documents' as never, {
      p_workspace_id: workspaceId, p_month: month, p_direction: direction,
    } as never);
    if (error) throw error;
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as BookDocumentDifference),
      aade_net: numOrNull(r.aade_net),
      ledger_net: numOrNull(r.ledger_net),
      effect: numOrNull(r.effect),
    }));
  },

  async getIssuedElsewhere(workspaceId: string): Promise<IssuedElsewhereDoc[]> {
    const { data, error } = await supabase.rpc('get_documents_issued_elsewhere' as never, {
      p_workspace_id: workspaceId,
    } as never);
    if (error) throw error;
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as IssuedElsewhereDoc),
      net: Number(r.net ?? 0),
      vat: Number(r.vat ?? 0),
      gross: Number(r.gross ?? 0),
    }));
  },

  async importIssuedElsewhere(workspaceId: string, marks?: string[]): Promise<IssuedElsewhereImportResult> {
    const { data, error } = await supabase.rpc('import_documents_issued_elsewhere' as never, {
      p_workspace_id: workspaceId, p_marks: marks ?? null,
    } as never);
    if (error) throw error;
    return data as unknown as IssuedElsewhereImportResult;
  },

  async getBookVsLedger(workspaceId: string, from: string, to: string): Promise<BookVsLedgerRow[]> {
    const { data, error } = await supabase.rpc('get_mydata_book_vs_ledger' as never, {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    } as never);
    if (error) throw error;
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as BookVsLedgerRow),
      aade_net: r.aade_net === null ? null : Number(r.aade_net),
      ledger_net: Number(r.ledger_net ?? 0),
      net_difference: r.net_difference === null ? null : Number(r.net_difference),
    }));
  },

  /** AADE's book for a date range, one row per month per direction. */
  async getBook(workspaceId: string, from: string, to: string): Promise<BookMonthRow[]> {
    const { data, error } = await supabase.rpc('get_mydata_book_aggregate', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as BookMonthRow[];
  },

  /** Your own entries for the same range. A SEPARATE read: the book is AADE's answer. */
  async getEntityEntries(workspaceId: string, from: string, to: string): Promise<EntityEntryRow[]> {
    const { data, error } = await supabase.rpc('get_entity_book_entries', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as EntityEntryRow[];
  },

  /**
   * When the mirror was last confirmed against AADE, and what happened last time.
   *
   * Read separately from the figures on purpose: a failed refresh leaves the last good
   * numbers in place, so the screen shows real figures AND says they are stale. Without
   * this the two are indistinguishable.
   */
  async getSyncState(workspaceId: string): Promise<BookSyncState | null> {
    const { data, error } = await supabase
      .from('mydata_book_sync_state')
      .select('last_attempt_at, last_success_at, covered_from, covered_to, last_status, source_errors, retry_after_s, updated_at')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) throw error;
    return (data as BookSyncState | null) ?? null;
  },

  /** Pull the window again from AADE. Returns the per-workspace outcome, including a
   *  `retry_after_s` when AADE rate-limited us — which it does readily. */
  async refresh(range: { dateFrom: string; dateTo: string }): Promise<{
    ok: boolean;
    skipped?: string;
    workspaces?: { workspaceId: string; error?: string; retry_after_s?: number | null; unknown_subtypes?: string[] }[];
  }> {
    const { data, error } = await supabase.functions.invoke('finance-mydata-book', {
      body: { date_from: range.dateFrom, date_to: range.dateTo },
    });
    if (error) throw await edgeError(error);
    return data;
  },
};
