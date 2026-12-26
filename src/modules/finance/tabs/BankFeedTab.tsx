/**
 * Finance → Bank feed (#315): the unified transactions workspace across Revolut,
 * Stripe and Viva. Lives next to Payables — this is operational money data, not settings.
 */
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Copy, Landmark, Loader2, MoreHorizontal, RefreshCw, Search } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/core/ui/sheet';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { callRevolutApi } from '@/modules/banking-revolut/services/revolutConfigService';
import { ImportStatementDialog } from '@/modules/finance/components/ImportStatementDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { todayLocalISO, toLocalISODate } from '@/utils/datetime';
import { TablePagination, TABLE_PAGE_SIZE, clampPage } from '@/components/core/ui/table-pagination';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { inboundService, type BankLineDocCandidate } from '@/modules/finance/services/inboundService';
import { ordersService, type PurchaseOrderPaymentCandidate } from '@/modules/finance/services/ordersService';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import { HubCellLink } from '@/components/core/hub';
import { PAYMENT_PROVIDER_SLUGS, type PaymentProviderSlug } from '../paymentVocabulary';

interface FeedRow {
  id: string;
  provider: string;
  bank_account_id: string | null;
  revolut_account_id: string | null;
  transaction_id: string | null;
  leg_id: string | null;
  legs_total: number | null;
  match_method: string | null;
  matched_at: string | null;
  raw: Record<string, unknown> | null;
  booked_at: string | null;
  counterparty_name: string | null;
  reference: string | null;
  amount: number;
  currency: string;
  direction: string | null;
  type: string | null;
  state: string;
  match_status: string;
  matched_invoice_id: string | null;
  suggested_invoice_ids: string[] | null;
  ignored_reason: string | null;
}

interface InvoiceLite { id: string; internal_number: string; amount_due: number; currency: string; customer?: { name: string } | null }
interface BillLite { id: string; supplier_bill_number: string | null; supplier_name: string | null; amount_due: number; currency: string }
interface OrderLite { id: string; order_number: string | null }
interface PartyLite { id: string; name: string; vat_number: string | null; kind?: 'company' | 'contact' }

/** One ranked document a line may settle, derived by `bank_line_insights`. */
interface LineSuggestion {
  kind: 'invoice' | 'bill' | 'expense' | 'party';
  target_id: string;
  party_kind?: 'company' | 'contact';
  label: string;
  detail: string | null;
  amount: number;
  currency: string;
  score: number;
  reasons: string[];
}
interface LineInsight {
  tx_id: string;
  nature: string;
  nature_label: string;
  party_kind: 'company' | 'contact' | null;
  party_id: string | null;
  party_name: string | null;
  party_reason: 'iban' | 'revolut_counterparty' | 'name' | null;
  suggestions: LineSuggestion[];
}

const PARTY_REASON_LABEL: Record<string, string> = {
  iban: 'Matched by the IBAN on file', revolut_counterparty: 'Matched by their Revolut account', name: 'Matched by name',
};
const partyHref = (i: Pick<LineInsight, 'party_kind' | 'party_id'>) =>
  (i.party_id ? `/crm/${i.party_kind === 'contact' ? 'contacts' : 'companies'}/${i.party_id}` : undefined);
interface PlanCandidate {
  plan_id: string; title: string; amount: number; currency: string;
  scheduled_for: string; day_gap?: number; party_matches?: boolean; score: number;
}
interface PlanHint extends PlanCandidate { tx_id: string; candidates: number }

// One source (#391) — `Record<PaymentProviderSlug, …>`, so a fourth provider is a
// typecheck failure here rather than a filter option nobody added.
const PROVIDER_LABEL: Record<PaymentProviderSlug, string> = { revolut: 'Revolut', stripe: 'Stripe', viva: 'Viva' };

/** Revolut's transaction `type` values, as a reader names them. */
const TYPE_LABEL: Record<string, string> = {
  transfer: 'Transfer', card_payment: 'Card Payment', card_refund: 'Card Refund', card_chargeback: 'Card Chargeback',
  card_credit: 'Card Credit', exchange: 'Exchange', topup: 'Top-Up', topup_return: 'Top-Up Return', fee: 'Fee',
  refund: 'Refund', atm: 'ATM Withdrawal', loan: 'Loan', tax: 'Tax', tax_refund: 'Tax Refund',
  charge: 'Charge', charge_refund: 'Charge Refund',
};
const typeLabel = (t: string | null) => (t ? TYPE_LABEL[t] ?? t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');

const STATE_LABEL: Record<string, string> = {
  created: 'Created', pending: 'Pending', completed: 'Completed', declined: 'Declined', failed: 'Failed', reverted: 'Reverted',
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** What the stored payload says about a line. Lines synced before the payload was kept read as nulls. */
function lineFacts(r: FeedRow) {
  const raw = obj(r.raw);
  const leg = obj(raw?.leg);
  const cp = obj(raw?.counterparty);
  const detail = obj(cp?.detail);
  const acc = obj(detail?.account);
  const merchant = obj(raw?.merchant);
  const card = obj(raw?.card);
  const bill = num(leg?.bill_amount);
  const cardBrand = str(raw?.card_brand);
  const last4 = str(raw?.card_last4);
  return {
    description: str(leg?.description),
    fee: num(leg?.fee) ?? num(raw?.fee),
    net: num(raw?.net),
    payerEmail: str(raw?.email) ?? str(raw?.payer_email),
    orderCode: str(raw?.order_code),
    customerNote: str(raw?.customer_trns),
    merchantRef: str(raw?.merchant_trns),
    issuingBank: str(raw?.card_issuing_bank),
    sourceId: str(raw?.source_id),
    availableOn: str(raw?.available_on),
    statementLine: str(raw?.line),
    balanceAfter: num(leg?.balance),
    billAmount: bill === null ? null : Math.abs(bill),
    billCurrency: str(leg?.bill_currency),
    createdAt: str(raw?.created_at) ?? str(raw?.ins_date) ?? str(raw?.imported_at),
    completedAt: str(raw?.completed_at),
    requestId: str(raw?.request_id),
    relatedTx: str(raw?.related_transaction_id),
    cpKind: str(cp?.account_type),
    cpAccountId: str(cp?.account_id),
    cpName: str(detail?.name),
    cpProfile: str(detail?.profile_type),
    cpCountry: str(detail?.country) ?? str(acc?.bank_country),
    cpRevtag: str(detail?.revtag),
    iban: str(acc?.iban),
    bic: str(acc?.bic),
    accountNo: str(acc?.account_no),
    merchantName: str(merchant?.name),
    merchantCity: str(merchant?.city),
    merchantCountry: str(merchant?.country),
    merchantMcc: str(merchant?.category_code),
    cardNumber: str(card?.card_number) ?? str(raw?.card_number) ?? (last4 ? `${cardBrand ? `${cardBrand.toUpperCase()} ` : ''}•••• ${last4}` : null),
    cardCountry: str(raw?.card_country),
    cardHolder: [str(card?.first_name), str(card?.last_name)].filter(Boolean).join(' ') || null,
  };
}

const CP_KIND_LABEL: Record<string, string> = { external: 'External Bank Account', revolut: 'Revolut Account', self: 'Own Account' };
const PROFILE_LABEL: Record<string, string> = { business: 'Business', personal: 'Individual' };
const compactIban = (iban: string) => iban.replace(/\s/g, '');
const ibanTail = (iban: string) => `${compactIban(iban).slice(0, 4)} … ${compactIban(iban).slice(-4)}`;
const shortId = (id: string | null) => (id ? id.slice(0, 8) : '—');

const MatchBadge: React.FC<{ row: FeedRow }> = ({ row }) => {
  if (row.provider !== 'revolut') {
    return row.match_status === 'matched'
      ? <Badge variant="success">Settled</Badge>
      : <Badge variant="neutral">Info</Badge>;
  }
  if (row.state !== 'completed') {
    return <Badge variant={row.state === 'pending' || row.state === 'created' ? 'info' : 'error'}>{STATE_LABEL[row.state] ?? row.state}</Badge>;
  }
  switch (row.match_status) {
    case 'matched': return <Badge variant="success">Matched</Badge>;
    case 'partial': return <Badge variant="warning" title="Part of this transfer is attached to expenses. The rest can still be matched.">Part Matched</Badge>;
    case 'suggested': return <Badge variant="warning">Needs Review</Badge>;
    case 'ignored': return row.match_method === 'owner_capital'
      ? <Badge variant="info" title="Owner or related-party capital — set in Finance → Settings → Bank Accounts">Capital</Badge>
      : <Badge variant="neutral">Ignored</Badge>;
    default: return <Badge variant={row.direction === 'in' ? 'error' : 'neutral'}>Unmatched</Badge>;
  }
};

const DetailRow: React.FC<{ label: string; value: React.ReactNode; mono?: boolean; copy?: string | null }> = ({ label, value, mono, copy }) => {
  const { toast } = useToast();
  return (
    <div className="grid grid-cols-[9rem_1fr] items-start gap-3 py-1.5 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`flex min-w-0 items-start gap-1.5 ${mono ? 'font-mono text-xs' : ''}`}>
        <span className="min-w-0 break-all">{value ?? '—'}</span>
        {copy && (
          <button type="button" aria-label={`Copy ${label}`} className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => { void navigator.clipboard.writeText(copy); toast({ title: `${label} copied` }); }}>
            <Copy className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
    </div>
  );
};

const DetailSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="border-t border-hairline pt-3">
    <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{title}</h3>
    {children}
  </section>
);

export const BankFeedTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  // Accounts we reconcile that no integration feeds — the ones a statement has to be imported
  // for. `feed_kind` says which: a merchant settlement balance mirrors payments already settled
  // and must never receive one.
  const [importAccounts, setImportAccounts] = React.useState<Array<{ id: string; name: string }>>([]);
  const [importFor, setImportFor] = React.useState<{ id: string; name: string } | null>(null);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; name: string; revolut_account_id: string | null }>>([]);
  React.useEffect(() => {
    if (!workspaceId) return;
    void supabase
      .from('finance_bank_accounts')
      .select('id, name, revolut_account_id')
      .eq('workspace_id', workspaceId)
      .order('sort_order')
      .then(({ data }) => setAccounts((data ?? []) as Array<{ id: string; name: string; revolut_account_id: string | null }>));
  }, [workspaceId]);
  const accountOf = React.useCallback((bankAccountId: string | null, revolutAccountId: string | null) =>
    accounts.find((x) => x.id === bankAccountId)
      ?? accounts.find((x) => !!revolutAccountId && x.revolut_account_id === revolutAccountId)
      ?? null, [accounts]);
  const [detail, setDetail] = React.useState<FeedRow | null>(null);
  React.useEffect(() => {
    if (!workspaceId) return;
    void supabase
      .from('finance_bank_accounts')
      .select('id, name')
      .eq('workspace_id', workspaceId)
      .eq('feed_kind', 'bank_account')
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => setImportAccounts((data ?? []) as Array<{ id: string; name: string }>));
  }, [workspaceId]);
  const { toast } = useToast();
  const [rows, setRows] = React.useState<FeedRow[]>([]);
  const [invoices, setInvoices] = React.useState<Map<string, InvoiceLite>>(new Map());
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  // Filters
  const [provider, setProvider] = React.useState('');
  const [accountF, setAccountF] = React.useState('');
  const [direction, setDirection] = React.useState('');
  const [statusF, setStatusF] = React.useState('');
  const [q, setQ] = React.useState('');
  const [qInput, setQInput] = React.useState('');
  React.useEffect(() => {
    // Debounce + sanitize: raw commas/parens break PostgREST .or() filter syntax, and
    // querying per keystroke flashes the table on every letter.
    const t = setTimeout(() => setQ(qInput.replace(/[,()%]/g, ' ').trim()), 350);
    return () => clearTimeout(t);
  }, [qInput]);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');

  // Pickers
  const [picking, setPicking] = React.useState<{ row: FeedRow; kind: 'invoice' | 'bill' | 'order' | 'plan' | 'party' | 'expense' | 'purchase' } | null>(null);
  const [pickDocs, setPickDocs] = React.useState<BankLineDocCandidate[] | null>(null);
  // A notification links one line (`?tx=`); the feed then shows that line until the user widens it.
  const [searchParams, setSearchParams] = useSearchParams();
  const focusTx = searchParams.get('tx');
  const clearFocus = () => {
    const p = new URLSearchParams(searchParams);
    p.delete('tx');
    setSearchParams(p, { replace: true });
  };
  const [pickQuery, setPickQuery] = React.useState('');
  const [pickInvoices, setPickInvoices] = React.useState<InvoiceLite[]>([]);
  const [pickParties, setPickParties] = React.useState<PartyLite[]>([]);
  const [pickBills, setPickBills] = React.useState<BillLite[]>([]);
  const [pickPurchases, setPickPurchases] = React.useState<PurchaseOrderPaymentCandidate[] | null>(null);
  const [pickPlans, setPickPlans] = React.useState<PlanCandidate[] | null>(null);
  const [planHints, setPlanHints] = React.useState<Map<string, PlanHint>>(new Map());
  const [hintsFailed, setHintsFailed] = React.useState(false);
  const [insights, setInsights] = React.useState<Map<string, LineInsight>>(new Map());
  const [insightsFailed, setInsightsFailed] = React.useState(false);
  const [docCandidates, setDocCandidates] = React.useState<Map<string, BankLineDocCandidate[]>>(new Map());
  const [docCandidatesFailed, setDocCandidatesFailed] = React.useState(false);
  const [expenseFor, setExpenseFor] = React.useState<FeedRow | null>(null);

  // Page is keyed to the filters, so changing any filter lands on page 1 without a second fetch.
  const filterKey = JSON.stringify([provider, accountF, direction, statusF, q, from, to, focusTx]);
  const [pageState, setPageState] = React.useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (p: number) => setPageState({ key: filterKey, page: p });
  const [total, setTotal] = React.useState(0);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const start = (page - 1) * TABLE_PAGE_SIZE;
      let query = supabase
        .from('revolut_bank_transactions')
        .select('id, provider, bank_account_id, revolut_account_id, transaction_id, leg_id, legs_total, match_method, matched_at, raw, booked_at, counterparty_name, reference, amount, currency, direction, type, state, match_status, matched_invoice_id, suggested_invoice_ids, ignored_reason', { count: 'exact' })
        .eq('workspace_id', workspaceId)
        .order('booked_at', { ascending: false })
        .order('id', { ascending: false })
        .range(start, start + TABLE_PAGE_SIZE - 1);
      if (focusTx) query = query.eq('id', focusTx);
      if (provider) query = query.eq('provider', provider);
      if (accountF) {
        // Lines synced before an account was mapped carry only its Revolut id.
        const acc = accounts.find((a) => a.id === accountF);
        query = acc?.revolut_account_id
          ? query.or(`bank_account_id.eq.${acc.id},revolut_account_id.eq.${acc.revolut_account_id}`)
          : query.eq('bank_account_id', accountF);
      }
      if (direction) query = query.eq('direction', direction);
      // Review = reconcilable lines with no home, both directions, plus card spend waiting for its
      // receipt. Own-money lines (top-ups, exchanges, fees) never turn up asking to be matched.
      if (statusF === 'review') {
        query = query
          .in('match_status', ['suggested', 'unmatched', 'partial'])
          .eq('provider', 'revolut')
          .or('type.eq.transfer,and(direction.eq.out,type.eq.card_payment)');
      }
      else if (statusF) query = query.eq('match_status', statusF);
      if (from) query = query.gte('booked_at', `${from}T00:00:00Z`);
      if (to) query = query.lte('booked_at', `${to}T23:59:59Z`);
      if (q.trim()) query = query.or(`counterparty_name.ilike.%${q.trim()}%,reference.ilike.%${q.trim()}%,transaction_id.ilike.%${q.trim()}%`);
      const { data, error, count } = await query;
      if (error) throw new Error(error.message);
      const n = count ?? 0;
      setTotal(n);
      if (n > 0 && (data ?? []).length === 0 && page > 1) {
        setPageState({ key: filterKey, page: clampPage(page, n) });
        return;
      }
      const feed = (data ?? []).map((r) => ({
        ...r,
        raw: r.raw && typeof r.raw === 'object' && !Array.isArray(r.raw) ? r.raw as Record<string, unknown> : null,
        suggested_invoice_ids: Array.isArray(r.suggested_invoice_ids) ? r.suggested_invoice_ids as string[] : null,
      })) as FeedRow[];
      setRows(feed);
      const ids = [...new Set(feed.flatMap((r) => [r.matched_invoice_id, ...(r.suggested_invoice_ids ?? [])]).filter(Boolean))] as string[];
      if (ids.length) {
        const { data: invs } = await supabase.from('invoices').select('id, internal_number, amount_due, currency').in('id', ids);
        setInvoices(new Map((invs ?? []).map((i) => [i.id, i as InvoiceLite])));
      } else setInvoices(new Map());

      const openOut = feed
        .filter((r) => r.provider === 'revolut' && r.direction === 'out' && r.match_status !== 'matched' && r.match_status !== 'ignored')
        .map((r) => r.id);
      if (openOut.length) {
        const { data: hints, error: hintErr } = await supabase.rpc('bank_tx_plan_candidates_bulk', { p_tx_ids: openOut });
        setHintsFailed(!!hintErr);
        setPlanHints(hintErr ? new Map() : new Map(((hints ?? []) as PlanHint[]).map((h) => [h.tx_id, h])));
      } else { setPlanHints(new Map()); setHintsFailed(false); }

      if (openOut.length) {
        const { data: review, error: reviewErr } = await supabase.rpc('bank_outgoing_review', {
          p_workspace_id: workspaceId, p_tx_ids: openOut, p_limit: openOut.length,
        });
        setDocCandidatesFailed(!!reviewErr);
        setDocCandidates(reviewErr ? new Map() : new Map(((review ?? []) as Array<{ tx_id: string; candidates: unknown }>).map((x) => [
          x.tx_id,
          (Array.isArray(x.candidates) ? x.candidates : []).map((c: Omit<BankLineDocCandidate, 'exact_amount' | 'currency'>) => ({
            ...c, exact_amount: true, currency: '',
          })),
        ])));
      } else { setDocCandidates(new Map()); setDocCandidatesFailed(false); }

      if (feed.length) {
        const { data: ins, error: insErr } = await supabase.rpc('bank_line_insights', { p_tx_ids: feed.map((r) => r.id) });
        setInsightsFailed(!!insErr);
        setInsights(insErr ? new Map() : new Map(((ins ?? []) as LineInsight[]).map((x) => [x.tx_id, {
          ...x, suggestions: Array.isArray(x.suggestions) ? x.suggestions : [],
        }])));
      } else { setInsights(new Map()); setInsightsFailed(false); }
    } catch (e) {
      toast({ title: 'Failed to load the bank feed', description: (e as Error).message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [workspaceId, provider, accountF, accounts, direction, statusF, q, from, to, toast, focusTx, page, filterKey]);

  React.useEffect(() => { void load(); }, [load]);

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await load(); }
    catch (e) { toast({ title: `${label} failed`, description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const syncNow = () => act('Sync', async () => {
    const out = await callRevolutApi<{ fetched: number }>('sync-now', workspaceId);
    toast({ title: 'Synced', description: `${out.fetched} Revolut transactions pulled.` });
  });
  const matchNow = () => act('Match', async () => {
    const out = await callRevolutApi<{ autoMatched: number; suggested: number; billsSettled?: number }>('reconcile', workspaceId);
    toast({ title: 'Matching complete', description: `${out.autoMatched} matched, ${out.suggested} for review, ${out.billsSettled ?? 0} bills settled.` });
  });

  const settleInvoice = (row: FeedRow, invoiceId: string, label?: string) => act('Settle', async () => {
    const inv = invoices.get(invoiceId) ?? pickInvoices.find((i) => i.id === invoiceId);
    if (!window.confirm(`Record ${Number(row.amount).toFixed(2)} ${row.currency} against ${inv?.internal_number ?? label ?? 'this invoice'}? This books a payment.`)) return;
    await callRevolutApi('confirm-match', workspaceId, { transaction_row_id: row.id, invoice_id: invoiceId });
    setPicking(null);
    toast({ title: 'Invoice settled', description: 'Recorded through the normal payment path; any linked order updates via its invoice.' });
  });
  const settleBill = (row: FeedRow, billId: string) => act('Settle bill', async () => {
    if (!window.confirm(`Record what is left of this ${Number(row.amount).toFixed(2)} ${row.currency} transfer against this supplier bill? This books an outgoing payment.`)) return;
    const out = await callRevolutApi<{ payment_unallocated?: number }>('confirm-bill-match', workspaceId, { transaction_row_id: row.id, bill_id: billId });
    setPicking(null);
    const left = Number(out?.payment_unallocated ?? 0);
    toast({
      title: left > 0.005 ? 'Part of the transfer matched' : 'Bill settled',
      description: left > 0.005 ? `${left.toFixed(2)} ${row.currency} of this transfer is still unassigned. Match it to another bill.` : undefined,
    });
  });
  const payPurchaseOrder = (row: FeedRow, po: PurchaseOrderPaymentCandidate) => act('Pay purchase order', async () => {
    const label = [po.order_number, po.supplier_reference ? `proforma ${po.supplier_reference}` : null].filter(Boolean).join(', ');
    if (!window.confirm(`Record this ${Number(row.amount).toFixed(2)} ${row.currency} transfer as paying ${label}? The supplier's invoice attaches to it when it arrives.`)) return;
    const out = await callRevolutApi<{ payment_unallocated?: number; already_attached?: boolean }>('confirm-order-payment', workspaceId, { transaction_row_id: row.id, order_id: po.order_id });
    setPicking(null);
    const left = Number(out?.payment_unallocated ?? 0);
    toast({
      title: out?.already_attached ? 'Already recorded' : left > 0.005 ? 'Part of the transfer matched' : 'Purchase order paid',
      description: left > 0.005 ? `${left.toFixed(2)} ${row.currency} of this transfer is still unassigned.` : undefined,
    });
  });
  const settlePlan = (row: FeedRow, plan: PlanCandidate) => act('Close plan', async () => {
    if (!window.confirm(
      `Record ${Number(row.amount).toFixed(2)} ${row.currency} as the payment for "${plan.title}"? `
      + 'This books an outgoing payment and closes the plan.',
    )) return;
    const out = await callRevolutApi<{ outcome?: string }>('confirm-plan-match', workspaceId, {
      transaction_row_id: row.id, plan_id: plan.plan_id,
    });
    setPicking(null);
    toast({
      title: out?.outcome === 'already_paid' ? 'That plan was already settled' : 'Plan closed',
      description: out?.outcome === 'already_paid'
        ? 'Someone marked it paid before this ran — nothing was booked twice.'
        : `"${plan.title}" is paid, and the transfer is reconciled against it.`,
    });
  });
  const bookToParty = (row: FeedRow, party: PartyLite) => act('Book payment', async () => {
    const what = row.direction === 'in' ? `received from ${party.name}` : `paid to ${party.name}`;
    if (!window.confirm(`Record ${Number(row.amount).toFixed(2)} ${row.currency} as ${what}, on account? It lowers their balance and clears their oldest open items first.`)) return;
    await callRevolutApi('confirm-party-payment', workspaceId, party.kind === 'contact'
      ? { transaction_row_id: row.id, contact_id: party.id }
      : { transaction_row_id: row.id, company_id: party.id });
    setPicking(null);
    toast({ title: 'Payment booked on account', description: `Shown on ${party.name}'s statement in Finance → Parties.` });
  });
  const payDocument = (row: FeedRow, doc: BankLineDocCandidate) => act('Attach', async () => {
    const who = doc.issuer_name ?? 'this supplier';
    if (!window.confirm(`Record this ${Number(row.amount).toFixed(2)} ${row.currency} payment against ${who}${doc.doc_number ? ` ${doc.doc_number}` : ''}? `
      + (doc.has_bill ? 'This books an outgoing payment.' : 'This books the document as an expense and records the payment.'))) return;
    const out = await inboundService.attachPayment(doc.doc_id, { kind: 'feed_line', id: row.id });
    setPicking(null);
    const left = Number(out?.payment_unallocated ?? 0);
    toast({
      title: left > 0.005 ? 'Part of the payment attached' : 'Expense paid',
      description: left > 0.005 ? `${left.toFixed(2)} ${row.currency} of this line is still unassigned. Attach it to another document.` : `${who} is settled by this line.`,
    });
  });
  const ignore = (row: FeedRow, ig: boolean) => act('Update', async () => {
    await callRevolutApi('ignore-transaction', workspaceId, { transaction_row_id: row.id, ignore: ig });
  });
  const notAnExpense = (row: FeedRow) => {
    const reason = window.prompt('Why is this not an expense? (e.g. owner drawing, refund sent, transfer to own bank)');
    if (reason === null) return;
    void act('Update', async () => {
      await callRevolutApi('ignore-transaction', workspaceId, { transaction_row_id: row.id, ignore: true, reason });
    });
  };

  /** Which suggestions this line can act on — the same rules the edge enforces per action. */
  const canApply = (row: FeedRow, sg: LineSuggestion) =>
    sg.kind === 'party' ? (row.provider === 'revolut' || row.provider === 'statement') : row.provider === 'revolut';
  const applySuggestion = (row: FeedRow, sg: LineSuggestion) => {
    switch (sg.kind) {
      case 'invoice': return settleInvoice(row, sg.target_id, sg.label);
      case 'bill': return settleBill(row, sg.target_id);
      case 'expense': return payDocument(row, {
        doc_id: sg.target_id, issuer_name: sg.detail, issuer_vat: null, issue_date: null,
        doc_number: sg.label.replace(/^Expense Document\s*/, '') || null, doc_type: '', due: sg.amount, currency: sg.currency,
        exact_amount: false, same_party: false, day_gap: null, has_bill: false,
      });
      case 'party': return bookToParty(row, {
        id: sg.target_id, name: sg.label.replace(/^On Account:\s*/, ''), vat_number: null, kind: sg.party_kind ?? 'company',
      });
    }
  };

  // Pickers: invoices (open), bills (open), orders → their open invoices.
  React.useEffect(() => {
    if (!picking) return;
    if (picking.kind === 'plan') setPickPlans(null);
    if (picking.kind === 'expense') setPickDocs(null);
    if (picking.kind === 'purchase') setPickPurchases(null);
    const run = async () => {
      const term = pickQuery.trim();
      if (picking.kind === 'purchase') {
        try { setPickPurchases(await ordersService.suggestPurchaseOrdersForPayment({ feedRowId: picking.row.id, query: term })); }
        catch (e) { setPickPurchases([]); toast({ title: 'Could not load purchase orders', description: (e as Error).message, variant: 'destructive' }); }
        return;
      }
      if (picking.kind === 'expense') {
        try { setPickDocs(await inboundService.suggestDocsForBankLine(picking.row.id, term)); }
        catch (e) { setPickDocs([]); toast({ title: 'Could not load documents', description: (e as Error).message, variant: 'destructive' }); }
        return;
      }
      if (picking.kind === 'plan') {
        const { data } = await supabase.rpc('bank_tx_plan_candidates', { p_tx_id: picking.row.id, p_limit: 5 });
        setPickPlans((data ?? []) as PlanCandidate[]);
        return;
      }
      if (picking.kind === 'party') {
        let pq = supabase.from('crm_companies').select('id, name, vat_number')
          .eq('workspace_id', workspaceId).order('name').limit(10);
        if (term) pq = pq.ilike(CRM_SEARCH_COLUMN, foldedLike(term));
        const { data } = await pq;
        setPickParties((data ?? []) as PartyLite[]);
        return;
      }
      if (picking.kind === 'bill') {
        let bq = supabase.from('supplier_bills')
          .select('id, supplier_bill_number, supplier_name, amount_due, currency')
          .eq('workspace_id', workspaceId).gt('amount_due', 0)
          .order('due_at', { ascending: true }).limit(10);
        if (term) bq = bq.or(`supplier_bill_number.ilike.%${term}%,supplier_name.ilike.%${term}%`);
        const { data } = await bq;
        setPickBills((data ?? []) as BillLite[]);
        return;
      }
      if (picking.kind === 'order') {
        // "Attach to order" = settle the order's open invoice; the allocation trigger
        // links the payment back to the order automatically.
        let oq = supabase.from('orders').select('id, order_number').eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false }).limit(10);
        if (term) oq = oq.ilike('order_number', `%${term}%`);
        const { data: orders } = await oq;
        const orderIds = ((orders ?? []) as OrderLite[]).map((o) => o.id);
        if (orderIds.length === 0) { setPickInvoices([]); return; }
        const { data: invs } = await supabase.from('invoices')
          .select('id, internal_number, amount_due, currency, order_id, customer:crm_companies!invoices_customer_company_id_fkey(name)')
          .eq('workspace_id', workspaceId).in('order_id', orderIds).gt('amount_due', 0).limit(10);
        const numById = new Map(((orders ?? []) as OrderLite[]).map((o) => [o.id, o.order_number]));
        setPickInvoices(((invs ?? []) as Array<InvoiceLite & { order_id: string }>).map((i) => ({
          ...i, internal_number: `${i.internal_number} (order ${numById.get(i.order_id) ?? '?'})`,
        })));
        return;
      }
      let iq = supabase.from('invoices').select('id, internal_number, amount_due, currency, customer:crm_companies!invoices_customer_company_id_fkey(name)')
        .eq('workspace_id', workspaceId).in('status', ['issued', 'partially_paid', 'overdue'])
        .gt('amount_due', 0).order('created_at', { ascending: false }).limit(10);
      if (term) iq = iq.ilike('internal_number', `%${term}%`);
      const { data } = await iq;
      setPickInvoices((data ?? []) as InvoiceLite[]);
    };
    void run();
  }, [picking, pickQuery, workspaceId, toast]);


  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base"><Landmark className="h-4 w-4" /> Bank Feed</CardTitle>
            <CardDescription className="text-xs">
              Money movement across your accounts. Lines on a BANK account are matched against open
              invoices — whether they arrived from Revolut or from an imported statement. Stripe and Viva
              lines mirror payments their own webhooks already settled and are never re-matched.
            </CardDescription>
          </div>
          <div className="flex gap-2">
            {importAccounts.length > 0 && (
              <Select value="" onValueChange={(id) => {
                const a = importAccounts.find((x) => x.id === id);
                if (a) setImportFor(a);
              }}>
                <SelectTrigger aria-label="Import a statement" className="h-8 w-[170px] text-xs">
                  <SelectValue placeholder="Import statement…" />
                </SelectTrigger>
                <SelectContent>
                  {importAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" onClick={matchNow} disabled={busy}>Match now</Button>
            <Button size="sm" variant="outline" onClick={syncNow} disabled={busy}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" />Sync
            </Button>
          </div>
        </div>
        {/* Filters */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Select value={provider || 'all'} onValueChange={(v) => setProvider(v === 'all' ? '' : v)}>
            <SelectTrigger aria-label="Provider filter" className="h-9 w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Providers</SelectItem>
              {PAYMENT_PROVIDER_SLUGS.map((p) => (
                <SelectItem key={p} value={p}>{PROVIDER_LABEL[p]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {accounts.length > 1 && (
            <Select value={accountF || 'all'} onValueChange={(v) => setAccountF(v === 'all' ? '' : v)}>
              <SelectTrigger aria-label="Account filter" className="h-9 w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Accounts</SelectItem>
                {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select value={direction || 'all'} onValueChange={(v) => setDirection(v === 'all' ? '' : v)}>
            <SelectTrigger aria-label="Direction filter" className="h-9 w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">In & Out</SelectItem>
              <SelectItem value="in">Money In</SelectItem>
              <SelectItem value="out">Money Out</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusF || 'all'} onValueChange={(v) => setStatusF(v === 'all' ? '' : v)}>
            <SelectTrigger aria-label="Match status filter" className="h-9 w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any Status</SelectItem>
              <SelectItem value="review">Needs Review</SelectItem>
              <SelectItem value="matched">Matched</SelectItem>
              <SelectItem value="partial">Part Matched</SelectItem>
              <SelectItem value="unmatched">Unmatched</SelectItem>
              <SelectItem value="ignored">Ignored</SelectItem>
            </SelectContent>
          </Select>
          <label htmlFor="feed-from" className="flex items-center gap-1 text-xs text-muted-foreground">From
            <Input id="feed-from" type="date" className="h-9 w-36" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label htmlFor="feed-to" className="flex items-center gap-1 text-xs text-muted-foreground">To
            <Input id="feed-to" type="date" className="h-9 w-36" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <div className="relative min-w-44 flex-1">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 pl-8" placeholder="Counterparty, reference or transaction ID…" value={qInput} onChange={(e) => setQInput(e.target.value)} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {focusTx && (
          <div className="flex items-center justify-between gap-2 border-b border-hairline bg-surface-sunken px-5 py-2 text-xs text-muted-foreground">
            <span>Showing the transaction from your notification.</span>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={clearFocus}>Show all transactions</Button>
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-8 text-sm text-muted-foreground">No transactions match these filters.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Date</TableHead>
                <TableHead>Counterparty</TableHead>
                <TableHead className="w-36">What It Is</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="w-44">Account</TableHead>
                <TableHead className="w-24">Transaction ID</TableHead>
                <TableHead className="w-36">Status</TableHead>
                <TableHead className="w-32 text-right">Amount</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
            {rows.map((r) => {
              const matched = r.matched_invoice_id ? invoices.get(r.matched_invoice_id) : null;
              const suggestions = (r.suggested_invoice_ids ?? []).map((id) => invoices.get(id)).filter(Boolean) as InvoiceLite[];
              const revolut = r.provider === 'revolut';
              const bankLine = revolut || r.provider === 'statement';
              const f = lineFacts(r);
              const own = f.cpKind === 'self' ? accountOf(null, f.cpAccountId) : null;
              const party = f.cpKind === 'self'
                ? (own?.name ?? 'Own account')
                : r.counterparty_name || f.cpName || f.merchantName || f.description || '—';
              const partySub = f.cpKind === 'self'
                ? 'Between own accounts'
                : [
                    f.iban ? ibanTail(f.iban) : f.accountNo,
                    f.merchantCity,
                    f.payerEmail,
                    f.cpKind && !f.iban ? CP_KIND_LABEL[f.cpKind] : null,
                    (r.counterparty_name || f.cpName || f.merchantName) && f.description ? f.description : null,
                  ].filter(Boolean).join(' · ');
              return (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => setDetail(r)}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {r.booked_at ? formatDate(r.booked_at) : '—'}
                    <div className="text-xs">{PROVIDER_LABEL[r.provider as PaymentProviderSlug] ?? (r.provider === 'statement' ? 'Statement' : r.provider)}</div>
                  </TableCell>
                  <TableCell className="max-w-64">
                    <div className="flex items-center gap-1.5">
                      {r.direction === 'in'
                        ? <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-foreground" />
                        : <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      <span className="truncate font-medium">{party}</span>
                    </div>
                    {partySub && <div className="truncate pl-5 text-xs text-muted-foreground">{partySub}</div>}
                    {(() => {
                      const ins = insights.get(r.id);
                      if (!ins?.party_id) return null;
                      return (
                        <div className="truncate pl-5 text-xs" title={PARTY_REASON_LABEL[ins.party_reason ?? ''] ?? undefined}>
                          <span className="text-muted-foreground">CRM: </span>
                          <HubCellLink to={partyHref(ins)}>{ins.party_name ?? 'Open record'}</HubCellLink>
                        </div>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    <div className="font-medium">{insights.get(r.id)?.nature_label ?? typeLabel(r.type)}</div>
                    {insights.get(r.id) && <div className="text-xs text-muted-foreground">{typeLabel(r.type)}</div>}
                  </TableCell>
                  <TableCell className="max-w-56">
                    <div className="truncate text-xs" title={r.reference ?? undefined}>{r.reference ?? '—'}</div>
                    {matched && <div className="truncate text-xs text-muted-foreground">→ {matched.internal_number}</div>}
                  </TableCell>
                  <TableCell className="max-w-44 truncate text-xs text-muted-foreground" title={accountOf(r.bank_account_id, r.revolut_account_id)?.name}>
                    {accountOf(r.bank_account_id, r.revolut_account_id)?.name ?? '—'}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground" title={r.transaction_id ?? undefined}>
                    {shortId(r.transaction_id)}
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-col items-start gap-1">
                      <MatchBadge row={r} />
                      {planHints.get(r.id) && (() => {
                        const h = planHints.get(r.id)!;
                        return h.candidates > 1 ? (
                          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy}
                            onClick={() => { setPicking({ row: r, kind: 'plan' }); setPickQuery(''); }}>
                            {h.candidates} plans match
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy}
                            onClick={() => settlePlan(r, h)}>
                            Close “{h.title}”
                          </Button>
                        );
                      })()}
                      {(() => {
                        const doc = docCandidates.get(r.id)?.[0];
                        if (!doc) return null;
                        return (
                          <Button size="sm" variant="outline" className="h-7 max-w-44 truncate text-xs" disabled={busy}
                            title={[doc.issuer_name, doc.doc_number, doc.issue_date].filter(Boolean).join(' · ')}
                            onClick={() => payDocument(r, { ...doc, currency: r.currency })}>
                            Book {doc.issuer_name ?? doc.doc_number ?? 'document'}
                          </Button>
                        );
                      })()}
                      {!docCandidates.get(r.id)?.length && (() => {
                        const top = (insights.get(r.id)?.suggestions ?? []).find((sg) => sg.kind !== 'party' && canApply(r, sg));
                        if (top) {
                          return (
                            <Button size="sm" variant="outline" className="h-7 max-w-44 truncate text-xs" disabled={busy}
                              title={[top.detail, ...top.reasons].filter(Boolean).join(' · ')}
                              onClick={() => applySuggestion(r, top)}>
                              Match {top.label}
                            </Button>
                          );
                        }
                        return suggestions.slice(0, 1).map((inv) => (
                          <Button key={inv.id} size="sm" variant="outline" className="h-7 text-xs" disabled={busy}
                            onClick={() => settleInvoice(r, inv.id)}>
                            Settle {inv.internal_number}
                          </Button>
                        ));
                      })()}
                    </div>
                  </TableCell>
                  <TableCell className={`whitespace-nowrap text-right font-medium tabular-nums ${r.direction === 'in' ? 'text-foreground' : ''}`}>
                    {r.direction === 'in' ? '+' : '−'}{Number(r.amount).toFixed(2)} {r.currency}
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="Transaction actions"><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel className="text-xs">{Number(r.amount).toFixed(2)} {r.currency} · {PROVIDER_LABEL[r.provider as PaymentProviderSlug] ?? (r.provider === 'statement' ? 'Statement' : r.provider)}</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => setDetail(r)}>View Details</DropdownMenuItem>
                      {/* `ignored` is how the auto-matcher stamps both legs of an internal pocket transfer (#351 D1); the server refuses matching those. */}
                      {revolut && r.direction === 'in' && r.match_status !== 'matched' && r.match_status !== 'ignored' && (
                        <>
                          <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'invoice' }); setPickQuery(''); }}>Match to Invoice…</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'order' }); setPickQuery(''); }}>Attach to Order…</DropdownMenuItem>
                        </>
                      )}
                      {revolut && r.direction === 'out' && r.match_status !== 'matched' && r.match_status !== 'ignored' && (
                        <>
                          <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'expense' }); setPickQuery(''); }}>Match to Expense Document…</DropdownMenuItem>
                          {r.match_status !== 'partial' && (
                            <>
                              <DropdownMenuItem onClick={() => setExpenseFor(r)}>Record as Expense…</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => notAnExpense(r)}>Not an Expense…</DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'bill' }); setPickQuery(''); }}>Match to Supplier Bill…</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'purchase' }); setPickQuery(''); }}>Pay a Purchase Order (Proforma)…</DropdownMenuItem>
                          {r.match_status !== 'partial' && (
                            <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'plan' }); setPickQuery(''); }}>Match to a Planned Payment…</DropdownMenuItem>
                          )}
                        </>
                      )}
                      {bankLine && (r.direction === 'in' || r.direction === 'out') && r.match_status !== 'matched' && r.match_status !== 'ignored' && r.match_status !== 'partial' && (
                        <DropdownMenuItem onClick={() => { setPicking({ row: r, kind: 'party' }); setPickQuery((r.counterparty_name ?? '').split(/\s+/)[0] ?? ''); }}>
                          {r.direction === 'in' ? 'Received from a Customer, on Account…' : 'Paid to a Supplier, on Account…'}
                        </DropdownMenuItem>
                      )}
                      {revolut && r.match_status !== 'matched' && r.match_status !== 'partial' && (
                        r.match_status === 'ignored'
                          ? <DropdownMenuItem onClick={() => ignore(r, false)}>Unignore</DropdownMenuItem>
                          : <DropdownMenuItem onClick={() => ignore(r, true)}>Ignore</DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => { void navigator.clipboard.writeText(r.reference ?? r.id); toast({ title: 'Reference copied' }); }}>
                        Copy Reference
                      </DropdownMenuItem>
                      {r.transaction_id && (
                        <DropdownMenuItem onClick={() => { void navigator.clipboard.writeText(r.transaction_id ?? ''); toast({ title: 'Transaction ID copied' }); }}>
                          Copy Transaction ID
                        </DropdownMenuItem>
                      )}
                      {!bankLine && (
                        <DropdownMenuItem disabled>
                          Settled by {PROVIDER_LABEL[r.provider as PaymentProviderSlug]} — Informational
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
            </TableBody>
          </Table>
        )}
        {!loading && insightsFailed && (
          <p className="border-t border-hairline px-5 py-2 text-xs text-primary">
            Suggested matches could not be worked out, so no line below is offering one. That is not a statement that nothing matches.
          </p>
        )}
        {!loading && docCandidatesFailed && (
          <p className="border-t border-hairline px-5 py-2 text-xs text-primary">
            Received documents could not be matched to the outgoing lines, so no line below is offering to book one.
            That is not a statement that none of them match.
          </p>
        )}
        {!loading && hintsFailed && (
          <p className="border-t border-hairline px-5 py-2 text-xs text-primary">
            The open planned payments could not be read, so no line below is offering to close one.
            That is not a statement that none of them match.
          </p>
        )}
        {!loading && (
          <TablePagination page={page} total={total} onPageChange={setPage} label="transactions" />
        )}
      </CardContent>

      <Dialog open={!!picking} onOpenChange={(o) => !o && setPicking(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {picking?.kind === 'expense' ? 'Match to an Expense Document'
                : picking?.kind === 'bill' ? 'Match to a Supplier Bill'
                : picking?.kind === 'party' ? (picking.row.direction === 'in' ? 'Received From — On Account' : 'Paid To — On Account')
                : picking?.kind === 'plan' ? 'Close a Planned Payment'
                : picking?.kind === 'purchase' ? 'Pay a Purchase Order (Proforma)'
                : picking?.kind === 'order' ? 'Attach to an Order (Settles Its Open Invoice)'
                : 'Match to an Invoice'}
              {picking ? ` — ${Number(picking.row.amount).toFixed(2)} ${picking.row.currency}` : ''}
            </DialogTitle>
          </DialogHeader>
          {picking?.kind !== 'plan' && (
            <Input autoFocus value={pickQuery} onChange={(e) => setPickQuery(e.target.value)}
              placeholder={picking?.kind === 'purchase' ? 'Order number, proforma number or supplier…' : picking?.kind === 'expense' ? 'Supplier, VAT number or document number…' : picking?.kind === 'bill' ? 'Bill number or supplier…' : picking?.kind === 'party' ? 'Company name or VAT…' : picking?.kind === 'order' ? 'Order number…' : 'Invoice number…'} />
          )}
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {picking?.kind === 'purchase' ? (
              pickPurchases === null
                ? <p className="px-3 py-2 text-xs text-muted-foreground">Looking for open purchase orders…</p>
                : pickPurchases.length === 0
                ? <p className="px-3 py-2 text-xs text-muted-foreground">
                    No purchase order is still owed money. Record the supplier&apos;s proforma on the sales order first (Expenses → Add supplier proforma), then match this transfer to it.
                  </p>
                : pickPurchases.map((po) => (
                  <button key={po.order_id} type="button" disabled={busy}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => picking && payPurchaseOrder(picking.row, po)}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{po.supplier_name ?? 'No supplier'}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[po.order_number, po.supplier_reference ? `proforma ${po.supplier_reference}` : null, po.sales_order_number ? `for ${po.sales_order_number}` : null, po.exact_amount ? 'same amount' : null, po.same_supplier ? 'same supplier' : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">owed {Number(po.outstanding).toFixed(2)} {po.currency}</span>
                  </button>
                ))
            ) : picking?.kind === 'expense' ? (
              pickDocs === null
                ? <p className="px-3 py-2 text-xs text-muted-foreground">Looking for received documents…</p>
                : pickDocs.length === 0
                ? <p className="px-3 py-2 text-xs text-muted-foreground">
                    No open received document within 60 days of this line. If the receipt has not reached myDATA yet, it will appear here once it syncs. Search by supplier to look further back.
                  </p>
                : pickDocs.map((d) => (
                  <button key={d.doc_id} type="button" disabled={busy}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => picking && payDocument(picking.row, d)}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{d.issuer_name ?? d.issuer_vat ?? 'Unknown supplier'}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[d.doc_number, d.issue_date ? formatDate(d.issue_date) : null, d.exact_amount ? 'same amount' : null, d.same_party ? 'same merchant' : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{Number(d.due).toFixed(2)} {d.currency}</span>
                  </button>
                ))
            ) : picking?.kind === 'party' ? (
              pickParties.length === 0
                ? <p className="px-3 py-2 text-xs text-muted-foreground">No CRM company matches. Search by another part of the name, or by VAT number.</p>
                : pickParties.map((p) => (
                  <button key={p.id} type="button" disabled={busy}
                    className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => picking && bookToParty(picking.row, p)}>
                    <span className="min-w-0 truncate font-medium">{p.name}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.vat_number ?? ''}</span>
                  </button>
                ))
            ) : picking?.kind === 'plan'
              ? (pickPlans ?? []).map((p) => (
                <button key={p.plan_id} type="button" disabled={busy}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => picking && settlePlan(picking.row, p)}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      due {formatDate(p.scheduled_for)}
                      {p.party_matches ? ' · same counterparty' : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{Number(p.amount).toFixed(2)} {p.currency}</span>
                </button>
              ))
              : picking?.kind === 'bill'
              ? pickBills.map((b) => (
                <button key={b.id} type="button" disabled={busy}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => picking && settleBill(picking.row, b.id)}>
                  <span className="font-medium">{[b.supplier_name, b.supplier_bill_number].filter(Boolean).join(' · ') || 'No number'}</span>
                  <span className="text-xs text-muted-foreground">due {Number(b.amount_due).toFixed(2)} {b.currency}</span>
                </button>
              ))
              : pickInvoices.map((inv) => (
                <button key={inv.id} type="button" disabled={busy}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => picking && settleInvoice(picking.row, inv.id)}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{inv.internal_number}</span>
                    {inv.customer?.name && <span className="block truncate text-xs text-muted-foreground">{inv.customer.name}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">due {Number(inv.amount_due).toFixed(2)} {inv.currency}</span>
                </button>
              ))}
            {picking?.kind === 'party' || picking?.kind === 'expense' || picking?.kind === 'purchase' ? null : picking?.kind === 'plan' ? (
              pickPlans === null
                ? <p className="px-3 py-2 text-xs text-muted-foreground">Looking for open plans of this amount…</p>
                : pickPlans.length === 0 && (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    No open planned payment is for {Number(picking.row.amount).toFixed(2)} {picking.row.currency} within
                    45 days of this transfer. A plan is offered only when the amount matches — otherwise this is a
                    different payment, and closing a plan with it would report the wrong thing.
                  </p>
                )
            ) : ((picking?.kind === 'bill' && pickBills.length === 0) || (picking?.kind !== 'bill' && pickInvoices.length === 0)) && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {picking?.kind === 'order' ? 'No orders with an open invoice found.' : 'Nothing open found.'}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Sheet open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {detail && (() => {
            const f = lineFacts(detail);
            const acct = accountOf(detail.bank_account_id, detail.revolut_account_id);
            const own = f.cpKind === 'self' ? accountOf(null, f.cpAccountId) : null;
            const matched = detail.matched_invoice_id ? invoices.get(detail.matched_invoice_id) : null;
            const synced = !!f.createdAt;
            return (
              <div className="space-y-3">
                <SheetHeader>
                  <SheetTitle className="font-sans">
                    {detail.direction === 'in' ? '+' : '−'}{formatMoney(Number(detail.amount), detail.currency)}
                  </SheetTitle>
                  <SheetDescription className="flex flex-wrap items-center gap-2">
                    <span>{typeLabel(detail.type)} · {detail.direction === 'in' ? 'Money In' : 'Money Out'}</span>
                    <MatchBadge row={detail} />
                  </SheetDescription>
                </SheetHeader>

                {!synced && detail.provider !== 'statement' && (
                  <p className="rounded-sm border border-hairline bg-surface-sunken px-3 py-2 text-xs text-muted-foreground">
                    This line was recorded before full details were kept, so who it was with and its balance are not available here.
                  </p>
                )}

                {(() => {
                  const ins = insights.get(detail.id);
                  if (!ins) return null;
                  return (
                    <>
                      <DetailSection title="Business">
                        <DetailRow label="What It Is" value={ins.nature_label} />
                        <DetailRow label="CRM Party" value={ins.party_id
                          ? <HubCellLink to={partyHref(ins)}>{ins.party_name ?? 'Open record'}</HubCellLink>
                          : 'Not in the CRM'} />
                        {ins.party_reason && <DetailRow label="How" value={PARTY_REASON_LABEL[ins.party_reason]} />}
                      </DetailSection>
                      {ins.suggestions.length > 0 && (
                        <DetailSection title="Suggested Matches">
                          <ul className="space-y-2">
                            {ins.suggestions.map((sg) => (
                              <li key={`${sg.kind}:${sg.target_id}`} className="flex items-start justify-between gap-3 rounded-sm border border-hairline px-3 py-2">
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-medium">{sg.label}</div>
                                  {sg.detail && <div className="truncate text-xs text-muted-foreground">{sg.detail}</div>}
                                  {sg.reasons.length > 0 && <div className="text-xs text-muted-foreground">{sg.reasons.join(' · ')}</div>}
                                </div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                  <span className="text-xs tabular-nums">{formatMoney(Number(sg.amount), sg.currency)}</span>
                                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy || !canApply(detail, sg)}
                                    title={canApply(detail, sg) ? undefined : 'Only a Revolut line can settle a document from here'}
                                    onClick={() => { applySuggestion(detail, sg); setDetail(null); }}>
                                    {sg.kind === 'party' ? 'Book on Account' : 'Match'}
                                  </Button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </DetailSection>
                      )}
                    </>
                  );
                })()}

                <DetailSection title="Counterparty">
                  <DetailRow label="Name" value={f.cpKind === 'self' ? (own?.name ?? 'Own account') : (detail.counterparty_name || f.cpName || f.merchantName)} />
                  <DetailRow label="Account Type" value={f.cpKind ? CP_KIND_LABEL[f.cpKind] ?? f.cpKind : null} />
                  {f.cpProfile && <DetailRow label="Profile" value={PROFILE_LABEL[f.cpProfile] ?? f.cpProfile} />}
                  {f.iban && <DetailRow label="IBAN" value={compactIban(f.iban)} mono copy={compactIban(f.iban)} />}
                  {f.bic && <DetailRow label="BIC" value={f.bic} mono copy={f.bic} />}
                  {f.accountNo && <DetailRow label="Account Number" value={f.accountNo} mono copy={f.accountNo} />}
                  {f.cpRevtag && <DetailRow label="Revtag" value={`@${f.cpRevtag}`} />}
                  {f.cpCountry && <DetailRow label="Country" value={f.cpCountry} />}
                  {f.merchantName && (
                    <DetailRow label="Merchant" value={[f.merchantName, f.merchantCity, f.merchantCountry].filter(Boolean).join(', ')} />
                  )}
                  {f.merchantMcc && <DetailRow label="Merchant Category" value={f.merchantMcc} mono />}
                  {f.payerEmail && <DetailRow label="Email" value={f.payerEmail} copy={f.payerEmail} />}
                  {f.cardNumber && <DetailRow label="Card" value={[f.cardNumber, f.cardHolder].filter(Boolean).join(' · ')} />}
                  {f.issuingBank && <DetailRow label="Issuing Bank" value={f.issuingBank} />}
                  {f.cardCountry && <DetailRow label="Card Country" value={f.cardCountry} />}
                  {f.customerNote && <DetailRow label="Customer Note" value={f.customerNote} />}
                  {f.statementLine && <DetailRow label="Statement Line" value={f.statementLine} mono />}
                  <DetailRow label="Description" value={f.description} />
                </DetailSection>

                <DetailSection title="Transaction">
                  <DetailRow label="Transaction ID" value={detail.transaction_id} mono copy={detail.transaction_id} />
                  {detail.leg_id && <DetailRow label="Leg ID" value={detail.leg_id} mono copy={detail.leg_id} />}
                  <DetailRow label="Reference" value={detail.reference} copy={detail.reference} />
                  <DetailRow label="State" value={STATE_LABEL[detail.state] ?? detail.state} />
                  <DetailRow label="Created" value={f.createdAt ? formatDate(f.createdAt, { withTime: true }) : null} />
                  <DetailRow label="Completed" value={f.completedAt ? formatDate(f.completedAt, { withTime: true }) : null} />
                  {detail.legs_total !== null && <DetailRow label="Legs" value={String(detail.legs_total)} />}
                  {f.requestId && <DetailRow label="Request ID" value={f.requestId} mono copy={f.requestId} />}
                  {f.relatedTx && <DetailRow label="Related Transaction" value={f.relatedTx} mono copy={f.relatedTx} />}
                  {f.orderCode && <DetailRow label="Order Code" value={f.orderCode} mono copy={f.orderCode} />}
                  {f.merchantRef && <DetailRow label="Merchant Reference" value={f.merchantRef} />}
                  {f.sourceId && <DetailRow label="Charge ID" value={f.sourceId} mono copy={f.sourceId} />}
                </DetailSection>

                <DetailSection title="Money">
                  <DetailRow label="Account" value={acct?.name} />
                  <DetailRow label="Amount" value={formatMoney(Number(detail.amount), detail.currency)} />
                  {f.billAmount !== null && f.billCurrency && f.billCurrency !== detail.currency && (
                    <DetailRow label="Original Amount" value={formatMoney(f.billAmount, f.billCurrency)} />
                  )}
                  <DetailRow label="Fee" value={f.fee !== null ? formatMoney(f.fee, detail.currency) : null} />
                  {f.net !== null && <DetailRow label="Net" value={formatMoney(f.net, detail.currency)} />}
                  {f.availableOn && <DetailRow label="Available On" value={formatDate(f.availableOn)} />}
                  {detail.provider === 'revolut' && <DetailRow label="Balance After" value={f.balanceAfter !== null ? formatMoney(f.balanceAfter, detail.currency) : null} />}
                </DetailSection>

                <DetailSection title="Reconciliation">
                  <DetailRow label="Status" value={<MatchBadge row={detail} />} />
                  {matched && <DetailRow label="Invoice" value={matched.internal_number} />}
                  {detail.match_method && <DetailRow label="Matched By" value={typeLabel(detail.match_method)} />}
                  {detail.matched_at && <DetailRow label="Matched On" value={formatDate(detail.matched_at, { withTime: true })} />}
                  {detail.ignored_reason && <DetailRow label="Not an Expense" value={detail.ignored_reason} />}
                </DetailSection>
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {expenseFor && (
        <NewExpenseDialog
          workspaceId={workspaceId}
          open={!!expenseFor}
          onOpenChange={(v) => { if (!v) setExpenseFor(null); }}
          onCreated={() => { setExpenseFor(null); void load(); }}
          prefill={{
            amount: Math.abs(Number(expenseFor.amount)),
            vatAmount: 0,
            description: expenseFor.reference ?? undefined,
            supplier: { name: expenseFor.counterparty_name || lineFacts(expenseFor).merchantName || null },
            bankLine: {
              id: expenseFor.id,
              bookedOn: expenseFor.booked_at ? toLocalISODate(new Date(expenseFor.booked_at)) : todayLocalISO(),
              currency: expenseFor.currency,
            },
          }}
        />
      )}

      {importFor && (
        <ImportStatementDialog
          bankAccountId={importFor.id}
          bankAccountName={importFor.name}
          open={!!importFor}
          onOpenChange={(v) => { if (!v) setImportFor(null); }}
          onImported={() => { setImportFor(null); void load(); }}
        />
      )}
    </Card>
  );
};
