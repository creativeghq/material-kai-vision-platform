/**
 * Dedicated Finance documents list with a document-type left nav, mirroring the
 * operator's accounting tool. Invoices / Receipts (11.x) come from `invoices`; Credit
 * notes from `credit_notes`. Each row carries status + an mD (myDATA transmitted) flag +
 * the shared 3-dots action menu. Delivery/goods-receipt notes (`delivery_notes`) and the
 * Expenses inbox (`inbound_documents`) are fully wired surfaces alongside invoices.
 */
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import { useSupplierInvoiceUpload } from '@/modules/finance/components/useSupplierInvoiceUpload';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Ban, Loader2, Plus, FileText, Receipt, Wallet, Tags, Repeat, Pause, Play, Trash2, Truck, ChevronDown, ChevronRight, Send, Building2, CreditCard, Code2, Eye, FilePlus2, FileUp, Landmark, Network } from 'lucide-react';
import { CardTerminalPaymentDialog } from '@/modules/finance/components/CardTerminalPaymentDialog';
import { Card, CardContent } from '@/components/core/ui/card';
import { FinanceSheet } from '@/modules/finance/components/FinanceSheet';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { financeService, formatMoney, type Invoice, type CreditNote, type SupplierCreditNote, type PaymentWithAllocation, type RecurringExpense } from '@/modules/finance/services/financeService';
import { PaymentReceiptActions } from '@/modules/finance/components/PaymentReceiptActions';
import { FINANCE_BASE, FINANCE_TAB, creditNoteDraftUrl, creditNoteUrl, deliveryNoteUrl, financeTabUrl } from '@/modules/finance/routes';
import { creditNoteDraftsService, invoiceLabel, type CreditNoteDraft } from '@/modules/finance/services/creditNoteDraftsService';
import { inboundService, type InboundDocAttachments, type InboundDocument } from '@/modules/finance/services/inboundService';
import { Layers } from 'lucide-react';
import { RecordExpenseDocumentDialog } from '@/modules/finance/components/RecordExpenseDocumentDialog';
import { deliveryNotesService, deliveryNoteRelation, type DeliveryNote } from '@/modules/finance/services/deliveryNotesService';
import { movePurposeLabel } from '@/services/fiscal/fiscalVocabulary';
import { DocumentRowMenu } from '@/modules/finance/components/DocumentRowMenu';
import { customerLinkMenuActions } from '@/modules/finance/components/customerLinkActions';
import { issuedToast, transmitAfterIssue } from '@/modules/finance/services/fiscalAutoSend';
import { chequesService, type Cheque } from '@/modules/finance/services/chequesService';
import { ChequePortfolioCard } from '@/modules/finance/components/ChequePortfolioCard';
import { chequeJob, deliveryNoteJob, type DocumentJob } from '@/modules/finance/utils/documentJob';
import { categoryScopeFor, financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { CategoryCell } from '@/modules/finance/components/CategoryCell';
import { InvoiceActionsMenu } from '@/modules/finance/components/InvoiceActionsMenu';
import { useInboundDocActions } from '@/modules/finance/components/useInboundDocActions';
import { NewInvoiceDialog } from '@/modules/finance/components/NewInvoiceDialog';
import { NewDeliveryNoteDialog } from '@/modules/finance/components/NewDeliveryNoteDialog';
import { MovementLifecycleDialog } from '@/modules/finance/components/MovementLifecycleDialog';
import { NewChequeDialog } from '@/modules/finance/components/NewChequeDialog';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { ExpensePaymentsDialog } from '@/modules/finance/components/ExpensePaymentsDialog';
import { NewCreditNoteDialog } from '@/modules/finance/components/NewCreditNoteDialog';
import { QuickCategoryDialog } from '@/modules/finance/components/QuickCategoryDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { MydataSyncDialog } from '@/modules/finance/components/MydataSyncDialog';
import { MydataTypeLabel } from '@/modules/finance/components/MydataTypeLabel';
import { useMydataTypeLabels } from '@/modules/finance/components/mydataTypes';
import { inboundOutcomes } from '@/modules/finance/components/inboundStatus';
import {
  INBOUND_SOURCE_CHIP, inboundDocumentNumber, invoicedTotal, isReverseCharged,
  selfAccountedVat,
} from '@/modules/finance/utils/inboundProvenance';
import { FILING_STATE_LABEL, daysAgo } from '@/modules/finance/expenseFiling';
import type { ExpenseFilingQueueRow, InboundSource, InboundLinkSummary } from '@/modules/finance/services/inboundService';
import { InboundDetailCell } from '@/modules/finance/components/InboundDetailCell';
import { InboundAttachCell } from '@/modules/finance/components/InboundAttachCell';
import { InboundLinkedDetailPanel } from '@/modules/finance/components/InboundLinkedDetailPanel';
import { hasLinkedDelivery, isInteractiveClick, nestDeliveryNotes } from '@/modules/finance/utils/inboundNesting';
import { GroupQrDialog, type GroupQr } from '@/modules/finance/components/GroupQrDialog';
import { DispatchBoard } from '@/modules/finance/components/DispatchBoard';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { humanizeLabel } from '@/utils/humanize';
import { statusTone } from '@/utils/statusTone';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { FilterBar, scopedFilterValue, useFilters, type DateRangeValue } from '@/components/core/filters';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { buildDocumentFilters, type DocFilterType } from '@/modules/finance/components/documentFilters';
import { formatDate } from '@/utils/datetime';
import { edgeErrorMessage } from '@/utils/edgeError';
import { saveTextFile } from '@/utils/saveTextFile';
import { DeliveryTrailCell } from '@/components/features/finance/DeliveryTrailCell';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { fetchDeliveryTrails, type DeliveryTrail } from '@/services/documentDeliveryService';
import { getErrorMessage } from '@/utils/errorText';
import { peppolService } from '@/modules/finance/services/peppolService';

type DocType = 'invoices' | 'receipts' | 'credit_notes' | 'payments' | 'dispatch' | 'delivery_notes' | 'cheques' | 'expenses';

// This page is ALWAYS rendered embedded — FinancePage's `DOC_TABS` sidebar is the single
// source of truth for the document-type nav (labels, icons, order). Add new document types
// THERE, not here. This map only resolves the heading + empty-state copy for the active type.
const DOC_LABEL: Record<DocType, string> = {
  invoices: 'Invoices',
  receipts: 'Receipts',
  credit_notes: 'Credit Notes',
  payments: 'Payments',
  expenses: 'Expenses (Inbox)',
  dispatch: 'Dispatch board',
  delivery_notes: 'Delivery Notes',
  cheques: 'Cheques',
};

type DocSource = 'invoices' | 'credit_notes' | 'expenses' | 'payments' | 'delivery_notes' | 'cheques' | 'categories';
/** What each tab renders — the loader reads these and nothing else. */
const DOC_SOURCES: Record<DocType, DocSource[]> = {
  invoices: ['invoices', 'categories'],
  receipts: ['invoices', 'categories'],
  credit_notes: ['credit_notes'],
  expenses: ['expenses', 'categories'],
  payments: ['payments', 'categories'],
  delivery_notes: ['delivery_notes'],
  cheques: ['cheques'],
  dispatch: [],
};

const isReceipt = (docType: any) => String(docType ?? '').startsWith('11');
const transmitted = (s: any) => s === 'accepted' || s === 'offline';
/** myDATA states that mean the tax authority REFUSED or errored — not merely 'not sent yet'. */
const fiscalRejected = (s: any) => s === 'rejected' || s === 'error' || s === 'failed';

/**
 * Three states, not two.
 *
 * This was `transmitted(s) ? '✓' : '—'`, so `rejected`, `error`, `pending` and `null` all rendered
 * the same grey dash — an invoice AADE REJECTED looked identical to one never submitted. That is a
 * compliance failure sitting in the list disguised as backlog.
 */
const FiscalCell: React.FC<{ status: any; error?: string | null }> = ({ status, error }) => {
  if (transmitted(status)) return <span className="text-foreground" title="Transmitted to myDATA">✓</span>;
  if (fiscalRejected(status)) {
    return (
      <span className="text-destructive font-semibold" title={error || `myDATA ${String(status)} — not accepted. Retransmit from this row.`}>
        ✗
      </span>
    );
  }
  return <span className="text-muted-foreground" title="Not sent to myDATA">—</span>;
};

const DocumentsPage: React.FC<{ embeddedType: DocType }> = ({ embeddedType }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const financeBase = FINANCE_BASE;
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { isAccountant, canOperateFinance, isWorkspaceManager } = usePermissions();

  const type = embeddedType;
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);
  const [inbound, setInbound] = useState<InboundDocument[]>([]);
  /** Everything the workspace HAS, not just what was fetched — see the cap notice below. */
  const [inboundTotal, setInboundTotal] = useState(0);
  /** Best correlation per inbound document — keyed by doc id, empty when there is none. */
  const [inboundLinks, setInboundLinks] = useState<Record<string, InboundLinkSummary>>({});
  /** Purchases from abroad that are ours to file with ΑΑΔΕ and are not filed. */
  const [filingQueue, setFilingQueue] = useState<ExpenseFilingQueueRow[]>([]);
  const [recurring, setRecurring] = useState<RecurringExpense[]>([]);
  const [newExpenseOpen, setNewExpenseOpen] = useState(false);
  const [payments, setPayments] = useState<PaymentWithAllocation[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState<DeliveryNote[]>([]);
  const [cheques, setCheques] = useState<Cheque[]>([]);
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  // Only one document table renders at a time (the type discriminates), so a single page
  // cursor serves them all — it's reset on every type/filter change below.
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  /**
   * Which document sources failed to load this round, keyed by the tab they feed.
   *
   * Without this an errored fetch and an empty result render identically — "No payments
   * recorded." for a query that never returned — and the operator reads a transport failure as a
   * statement about their books.
   */
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});

  /**
   * Which side of the Credit Notes tab is showing.
   *
   * CreditNoteTable was fed only from listCreditNotes (the customer side). listSupplierCreditNotes
   * existed with NO caller anywhere in src/, so a supplier credit note recorded from Payables could
   * never be listed, opened, PDF'd or corrected — write-only data.
   */
  const [creditSide, setCreditSide] = useState<'customer' | 'supplier'>('customer');
  const [chequeView, setChequeView] = useState<'list' | 'portfolio'>('list');
  const showChequePortfolio = type === 'cheques' && chequeView === 'portfolio';
  const [supplierCreditNotes, setSupplierCreditNotes] = useState<SupplierCreditNote[]>([]);
  const categoryName = (id: any) => (id && categoryMap[id]) || '—';
  const [newInvoiceOpen, setNewInvoiceOpen] = useState(false);
  const [newDeliveryOpen, setNewDeliveryOpen] = useState(false);
  const [dispatchRefresh, setDispatchRefresh] = useState(0);
  const [newChequeOpen, setNewChequeOpen] = useState(false);
  const [recordPaymentOpen, setRecordPaymentOpen] = useState(false);
  // The expense whose payments are open — set from either side of the link (an Inbox row or an
  // open bill), both of which resolve to the same supplier_bill id.
  const [paymentsExpenseId, setPaymentsExpenseId] = useState<string | null>(null);
  const [newCreditNoteOpen, setNewCreditNoteOpen] = useState(false);
  const [scnWaiting, setScnWaiting] = useState(0);
  const [fetchingScn, setFetchingScn] = useState(false);
  const [categoryKind, setCategoryKind] = useState<'income' | 'expense' | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [namePollUntil, setNamePollUntil] = useState<number | null>(null);
  // The pull is always date-bounded from the UI — the dialog asks for the window first so a
  // sync never drags in years of AADE history.
  const syncInbound = async (range: { dateFrom: string; dateTo: string }) => {
    setSyncing(true);
    try {
      const res = await inboundService.syncNow(range);
      const results: any[] = res?.results ?? [];
      const added = results.reduce((n: number, r: any) => n + (r?.inserted ?? 0), 0);
      // `found` counts every block BOTH endpoints returned, and RequestTransmittedDocs returns
      // our own sales, which are deliberately never ingested. Counting those as "in the window"
      // would tell the operator AADE holds eight expense documents we already have when it holds
      // none at all — so the skipped families come back off, from the number the sync itself
      // reports rather than a second guess at which they were.
      const ownSales = (r: any): number =>
        Object.values(r?.transmitted?.skipped_own_sales ?? {}).reduce<number>((a, b) => a + (Number(b) || 0), 0);
      const seen = results.reduce((n: number, r: any) => n + (r?.found ?? 0) - ownSales(r), 0);
      // Both numbers, always. "N new documents" alone cannot tell apart the two reasons a window
      // adds nothing — AADE holds nothing there, or we already hold all of it — and those call
      // for opposite next steps (chase the supplier vs. nothing to do). A workspace that never
      // reached AADE is neither: an entitlement skip, a credit skip or a failed endpoint all
      // produce a result carrying no counts at all, which would otherwise render as a calm
      // "0 new documents (0 in the window at AADE)" — the exact silent zero this is here to stop.
      const blocked = results.filter((r: any) => r?.skipped || r?.error || r?.transmitted?.error);
      toast({
        title: 'myDATA sync ran',
        description: res?.skipped
          ? 'No inbound credentials configured yet (Profile → Keys → Finance & Tax).'
          : `${range.dateFrom} → ${range.dateTo}: ${added} new document${added === 1 ? '' : 's'}` +
            ` (${seen} in the window at AADE${seen > 0 && added === 0 ? ', all already filed here' : ''}).` +
            (blocked.length > 0
              ? ` ${blocked.length} workspace${blocked.length === 1 ? '' : 's'} could not be synced` +
                ` (${[...new Set(blocked.map((r: any) => r.skipped || r.error || r.transmitted?.error))].join('; ')})` +
                ' — this count is partial.'
              : ''),
        variant: blocked.length > 0 ? 'destructive' : undefined,
      });
      setSyncDialogOpen(false);
      await load();
      if (results.some((r: any) => r?.follow_up)) setNamePollUntil(Date.now() + 3 * 60_000);
    } catch (err: any) {
      toast({ title: 'Sync failed', description: err?.message, variant: 'destructive' });
    } finally { setSyncing(false); }
  };

  const [peppolReady, setPeppolReady] = useState(false);
  const [receivingPeppol, setReceivingPeppol] = useState(false);
  useEffect(() => {
    if (!activeWorkspaceId || type !== 'expenses') return;
    void peppolService.connection(activeWorkspaceId).then((c) => setPeppolReady(!!c?.enabled)).catch(() => setPeppolReady(false));
  }, [activeWorkspaceId, type]);
  const receivePeppol = async () => {
    if (!activeWorkspaceId) return;
    setReceivingPeppol(true);
    try {
      const r = await peppolService.receive(activeWorkspaceId);
      const got = r.received + r.matched === 0 ? 'Nothing new on Peppol'
        : `${r.received} new, ${r.matched} already here${r.remaining ? '. More are waiting: check again.' : ''}`;
      toast({ title: r.error ? 'Peppol stopped early' : 'Peppol checked', description: r.error ? `${got}. ${r.error}` : got, variant: r.error ? 'destructive' : undefined });
      if (r.received + r.matched > 0) await load();
    } catch (err) {
      toast({ title: 'Peppol check failed', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setReceivingPeppol(false); }
  };

  // Read apart from the list, so 3 re-keyed notes cannot look complete with 45 behind them.
  useEffect(() => {
    if (!activeWorkspaceId || type !== 'credit_notes') return;
    void inboundService.countUnfetchedCreditNotes(activeWorkspaceId)
      .then((r) => setScnWaiting(Number(r.waiting ?? 0)))
      .catch(() => { /* the count is a hint; the list below is the record */ });
  }, [activeWorkspaceId, type, creditSide]);

  const fetchSupplierCreditNotes = async () => {
    if (!activeWorkspaceId) return;
    setFetchingScn(true);
    try {
      const res = await inboundService.fetchReceivedCreditNotes(activeWorkspaceId);
      const parts = [`${res.created} recorded`];
      if (res.total) parts.push(formatMoney(res.total, 'EUR'));
      if (res.failed) parts.push(`${res.failed} failed`);
      if (res.remaining) parts.push(`${res.remaining} still waiting`);
      toast({
        title: res.created > 0
          ? `Recorded ${res.created} supplier credit note${res.created === 1 ? '' : 's'}`
          : 'Nothing was recorded',
        description: [parts.join(' · '), res.first_error].filter(Boolean).join(' — '),
        variant: res.created === 0 ? 'destructive' : undefined,
      });
      setScnWaiting(Number(res.remaining ?? 0));
      await load();
    } catch (e) {
      toast({
        title: 'Could not fetch the credit notes',
        description: getErrorMessage(e),
        variant: 'destructive',
      });
    } finally {
      setFetchingScn(false);
    }
  };

  // The Expenses issue-date window, pushed into the fetch so the row cap applies INSIDE it.
  const inboundRangeRef = useRef<{ issuedFrom?: string; issuedTo?: string }>({});
  const inboundFetchSeq = useRef(0);
  const inboundFetchedKey = useRef('');

  const load = async () => {
    if (!activeWorkspaceId) return;
    const ws = activeWorkspaceId;
    setLoading(true);
    const needs = (src: DocSource) => DOC_SOURCES[type].includes(src);
    const inboundSeq = needs('expenses') ? ++inboundFetchSeq.current : inboundFetchSeq.current;
    if (needs('expenses')) inboundFetchedKey.current = JSON.stringify(inboundRangeRef.current);
    try {
      // Each source degrades independently and records WHICH failed, so a failed query never
      // renders as an empty ledger. Only the open tab's sources are read.
      const failed: Record<string, string> = {};
      const guard = <T,>(key: string, pr: Promise<T>, empty: T): Promise<T> =>
        pr.catch((e: any) => { failed[key] = e?.message ?? 'could not be loaded'; return empty; });
      const skip = <T,>(v: T) => Promise.resolve(v);
      const [inv, cn, scn, inb, pmts, dns, chq, cats, links, filing, rec] = await Promise.all([
        needs('invoices') ? financeService.listInvoices({ workspaceId: ws }) : skip(null),
        needs('credit_notes') ? financeService.listCreditNotes({ workspaceId: ws }) : skip(null),
        needs('credit_notes') ? financeService.listSupplierCreditNotes({ workspaceId: ws }).catch(() => [] as SupplierCreditNote[]) : skip(null),
        needs('expenses') ? guard('expenses', inboundService.list(ws, inboundRangeRef.current), { rows: [] as InboundDocument[], total: 0 }) : skip(null),
        needs('payments') ? guard('payments', financeService.listPayments({ workspaceId: ws }), [] as any[]) : skip(null),
        needs('delivery_notes') ? guard('delivery_notes', deliveryNotesService.list(ws), [] as any[]) : skip(null),
        needs('cheques') ? guard('cheques', chequesService.list(ws), [] as any[]) : skip(null),
        needs('categories') ? guard('categories', financeCategoriesService.list(ws), [] as FinanceCategory[]) : skip(null),
        // A correlation we could not load leaves the row saying "Needs detail", which is true.
        needs('expenses') ? guard('document_links', inboundService.linkSummary(ws), {} as Record<string, InboundLinkSummary>) : skip(null),
        needs('expenses') ? guard('filing', inboundService.expenseFilingQueue(ws), [] as ExpenseFilingQueueRow[]) : skip(null),
        // Bill templates only: a plan template would claim to generate a categorised bill.
        needs('expenses') ? financeService.listRecurringExpenses(ws).catch(() => [] as RecurringExpense[]) : skip(null),
      ]);
      setLoadErrors(failed);
      if (rec) setRecurring(rec.filter((r) => r.creates !== 'plan'));
      if (cats) {
        setCategories(cats);
        setCategoryMap(Object.fromEntries(cats.map((c) => [c.id, c.name])));
      }
      if (inv) setInvoices(inv);
      if (cn) setCreditNotes(cn);
      if (scn) setSupplierCreditNotes(scn);
      if (inb && inboundSeq === inboundFetchSeq.current) {
        setInbound(inb.rows);
        setInboundTotal(inb.total);
      }
      if (links) setInboundLinks(links);
      if (filing) setFilingQueue(filing);
      if (pmts) setPayments(pmts);
      if (dns) setDeliveryNotes(dns);
      if (chq) setCheques(chq);
    } catch (err: any) {
      toast({ title: 'Failed to load documents', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [activeWorkspaceId]);

  // A manual sync resolves registry names in the background (ΓΕΜΗ allows 8 lookups a minute),
  // so re-read while any synced row is still name-less instead of waiting for a manual refresh.
  useEffect(() => {
    if (namePollUntil == null) return;
    const unnamed = inbound.some((d) => d.issuer_vat && !d.issuer_name);
    if (!unnamed || Date.now() > namePollUntil) { setNamePollUntil(null); return; }
    const t = setTimeout(() => {
      if (!activeWorkspaceId) return;
      const seq = ++inboundFetchSeq.current;
      void inboundService.list(activeWorkspaceId, inboundRangeRef.current)
        .then((r) => { if (seq === inboundFetchSeq.current) { setInbound(r.rows); setInboundTotal(r.total); } })
        .catch(() => setNamePollUntil(null));
    }, 12_000);
    return () => clearTimeout(t);
  }, [namePollUntil, inbound]);

  /** Supplier scope for the Expenses Inbox, set when arriving from a company's CRM record. */
  const issuerVatParam = searchParams.get('issuer_vat');

  // Which finance-category side applies to the active surface (drives filter + inline picker).
  const sideKind: 'income' | 'expense' | null =
    type === 'expenses' ? 'expense' : (type === 'invoices' || type === 'receipts') ? 'income' : null;
  const sideCategories = useMemo(
    () => categories.filter((c) => !sideKind || c.kind === sideKind || c.kind === 'both'),
    [categories, sideKind],
  );

  // The unfiltered rows for the active document type — one table renders at a time, so a
  // single base array feeds the shared filter engine and the pagination footer.
  const baseRows = useMemo<any[]>(() => {
    switch (type) {
      case 'invoices': return invoices.filter((i) => !isReceipt((i as any).document_type));
      case 'receipts': return invoices.filter((i) => isReceipt((i as any).document_type));
      case 'credit_notes': return creditSide === 'supplier' ? supplierCreditNotes : creditNotes;
      // `?issuer_vat=` scopes the Inbox to one supplier — how their CRM record links here.
      // VAT is the join key (it is the only thing tying a received document to a company), and
      // it is compared on digits so EL800370260 and 800370260 are the same supplier.
      case 'expenses': {
        const want = (issuerVatParam ?? '').replace(/\D/g, '');
        const filingOf = new Map(filingQueue.map((q) => [q.doc_id, q] as const));
        const all = filingQueue.length === 0 ? inbound : inbound.map((d) => {
          const q = filingOf.get(d.id);
          return q ? { ...d, filing_state: q.state, filing: q } : d;
        });
        if (!want) return all;
        return all.filter((d) => String(d.issuer_vat ?? '').replace(/\D/g, '') === want);
      }
      case 'payments': return payments;
      case 'delivery_notes': return deliveryNotes;
      case 'cheques': return cheques;
      default: return [];
    }
  }, [type, invoices, creditNotes, supplierCreditNotes, creditSide, inbound, filingQueue, payments, deliveryNotes, cheques, issuerVatParam]);

  // myDATA code → name, so the document-type filter offers "Sales Invoice", not a bare "1.1".
  const mydataTypes = useMydataTypeLabels();
  const invoiceCfGroup = useCustomFieldFilters('invoice', type === 'invoices' || type === 'receipts' ? baseRows : []).group;
  const filterGroups = useMemo(
    () => [
      ...buildDocumentFilters(type as DocFilterType, { rows: baseRows, categories: sideCategories, categoryName, mydataTypes }),
      ...((type === 'invoices' || type === 'receipts') && invoiceCfGroup ? [invoiceCfGroup] : []),
    ],
    [type, baseRows, sideCategories, categoryMap, mydataTypes, invoiceCfGroup],
  );
  const { values: filterValues, setValues: setFilterValues, filtered: activeRows, previewCount, activeCount, reset: resetFilters } =
    useFilters<any>(baseRows, filterGroups);
  const scopedCategoryId = scopedFilterValue(filterValues, 'category');
  const expenseCategoryPrefill = useMemo(() => {
    const categoryId = categoryScopeFor(categories, scopedCategoryId, 'expense');
    return categoryId ? { categoryId } : undefined;
  }, [categories, scopedCategoryId]);

  /*
    Every table below renders a PAGE of `activeRows`, which is the FILTERED list. So an empty
    table is two different facts wearing one sentence: "you have never recorded a cheque" and
    "you have 40 cheques and this filter matches none of them". They need opposite offers —
    create vs. clear the filter — so the distinction is passed down rather than re-derived per
    table from a row count that cannot see it.
  */
  const emptyState = {
    isFiltered: activeCount > 0,
    totalUnfiltered: baseRows.length,
    onClearFilters: resetFilters,
  };

  // Switching document type carries no meaningful filter state across — start clean.
  useEffect(() => { setFilterValues({}); setPage(1); }, [type]);

  // Arriving from a CRM company's "N invoices … not yet booked" callout: land on the inbox
  // already narrowed to that counterparty. The VAT (not the name) is the key — myDATA issuer
  // names rarely match the CRM record verbatim, and the free-text field already searches VAT.
  // Declared AFTER the reset effect above so it wins on the same commit; the param is consumed
  // so a later manual filter change isn't silently re-overwritten.
  useEffect(() => {
    const vat = searchParams.get('issuer_vat');
    if (!vat || type !== 'expenses') return;
    setFilterValues({ q: vat });
    setPage(1);
    const p = new URLSearchParams(searchParams);
    p.delete('issuer_vat');
    setSearchParams(p, { replace: true });
  }, [searchParams, setSearchParams, type, setFilterValues]);
  // A narrowed result set is a different list — restart at the first page.
  useEffect(() => { setPage(1); }, [filterValues]);

  const issueWindow = type === 'expenses' ? (filterValues.issue_date as DateRangeValue | undefined) : undefined;
  const issuedFrom = issueWindow?.from || undefined;
  const issuedTo = issueWindow?.to || undefined;
  useEffect(() => {
    inboundRangeRef.current = { issuedFrom, issuedTo };
    const key = JSON.stringify(inboundRangeRef.current);
    if (!activeWorkspaceId || type !== 'expenses' || key === inboundFetchedKey.current) return;
    inboundFetchedKey.current = key;
    const seq = ++inboundFetchSeq.current;
    inboundService.list(activeWorkspaceId, inboundRangeRef.current)
      .then((res) => {
        if (seq !== inboundFetchSeq.current) return;
        setInbound(res.rows);
        setInboundTotal(res.total);
        setLoadErrors((prev) => { const next = { ...prev }; delete next.expenses; return next; });
      })
      .catch((e: any) => {
        if (seq !== inboundFetchSeq.current) return;
        setLoadErrors((prev) => ({ ...prev, expenses: e?.message ?? 'could not be loaded' }));
      });
  }, [activeWorkspaceId, issuedFrom, issuedTo, type]);

  const rows = activeRows as Invoice[];
  const isInvoiceList = type === 'invoices' || type === 'receipts';
  const invoiceCf = useCustomFieldColumns('invoice', isInvoiceList ? rows : []);
  const invoiceCols = isInvoiceList ? invoiceCf.columns : [];
  const filteredInbound = activeRows as InboundDocument[];
  const filteredPayments = activeRows as PaymentWithAllocation[];

  // Delivery trail for the VISIBLE page only — one round trip per page, not per
  // row, and never for the whole (unbounded) result set.
  const visibleInvoiceIds = useMemo(
    () => (type === 'invoices' ? paginate(rows, page).map((i) => i.id) : []),
    [type, rows, page],
  );
  const [trails, setTrails] = useState<Record<string, DeliveryTrail>>({});
  useEffect(() => {
    if (visibleInvoiceIds.length === 0) { setTrails({}); return; }
    let cancelled = false;
    void fetchDeliveryTrails('invoice', visibleInvoiceIds)
      .then((t) => { if (!cancelled) setTrails(t); });
    return () => { cancelled = true; };
    // Keyed on the ids themselves: paging or filtering changes the set, a
    // re-render that yields the same ids must not re-fetch.
  }, [visibleInvoiceIds.join(',')]);

  // Who each visible invoice was issued to — names for the page only, one query per party kind.
  const [partyNames, setPartyNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (type !== 'invoices') return;
    const page_ = paginate(rows, page);
    const companyIds = [...new Set(page_.map((i) => (i as any).customer_company_id).filter(Boolean))] as string[];
    const contactIds = [...new Set(page_.map((i) => (i as any).customer_contact_id).filter(Boolean))] as string[];
    if (!companyIds.length && !contactIds.length) return;
    let cancelled = false;
    void Promise.all([
      companyIds.length ? supabase.from('crm_companies').select('id, name').in('id', companyIds) : Promise.resolve({ data: [] as any[] }),
      contactIds.length ? supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
    ]).then(([co, ct]) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const c of co.data ?? []) next[c.id] = c.name;
      for (const c of ct.data ?? []) next[c.id] = c.name || [c.first_name, c.last_name].filter(Boolean).join(' ');
      setPartyNames((prev) => ({ ...prev, ...next }));
    });
    return () => { cancelled = true; };
  }, [type, visibleInvoiceIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // Issuing/dismissing a document shrinks the list — clamp so the last page never goes blank.
  useEffect(() => { setPage((p) => clampPage(p, activeRows.length)); }, [activeRows.length]);

  // Inline category assignment — optimistic local update so the cell reflects the change at once.
  const setInvoiceCategory = async (invoiceId: string, categoryId: string | null) => {
    setInvoices((prev) => prev.map((i) => i.id === invoiceId ? { ...i, category_id: categoryId } as Invoice : i));
    try { await financeService.updateInvoice(invoiceId, { category_id: categoryId } as any); }
    catch (err: any) { toast({ title: 'Failed to set category', description: err?.message, variant: 'destructive' }); void load(); }
  };

  const [recordDocumentOpen, setRecordDocumentOpen] = useState(false);
  const supplierUpload = useSupplierInvoiceUpload(activeWorkspaceId, () => void load());

  // Type-conditional header actions — shared by the dispatch (board) and table layouts so the
  // title/actions look identical whether the content is a Card table or the kanban board.
  const docFilters = (
    <>
      {/* Credit notes exist on BOTH sides of the trade. Only the customer side had a surface, so
          supplier credit notes were unreachable once recorded.

          It belongs at the HEAD of the actions row rather than opposite them across the header:
          it scopes what the search searches and what the Filters filter, so a card's width of
          gap between it and them said the three were unrelated. */}
      {type === 'credit_notes' && (
        <HubSegmented
          aria-label="Credit note side"
          value={creditSide}
          onChange={(side) => { setCreditSide(side); setPage(1); }}
          options={[
            { value: 'customer', label: 'Issued to Customers' },
            { value: 'supplier', label: 'Received from Suppliers' },
          ]}
        />
      )}
      {type === 'cheques' && (
        <HubSegmented
          aria-label="Cheque view"
          value={chequeView}
          onChange={setChequeView}
          options={[
            { value: 'list', label: 'List' },
            { value: 'portfolio', label: 'Portfolio' },
          ]}
        />
      )}
      {type !== 'dispatch' && !showChequePortfolio && filterGroups.length > 0 && (
        <FilterBar
          groups={filterGroups}
          values={filterValues}
          onChange={setFilterValues}
          previewCount={previewCount}
          title={`Filter ${DOC_LABEL[type].toLowerCase()}`}
        >{isInvoiceList ? invoiceCf.picker : null}</FilterBar>
      )}
    </>
  );
  const docActions = (
    <>
      {type === 'receipts' && !isAccountant && (
        <Button asChild size="sm" variant="outline"><Link to="/pos"><Receipt className="h-3.5 w-3.5 mr-1" /> Open POS</Link></Button>
      )}
      {(type === 'invoices' || type === 'expenses') && canOperateFinance && (
        <>
        {type === 'expenses' && peppolReady && (
          <Button size="sm" variant="outline" disabled={receivingPeppol} onClick={() => void receivePeppol()}>
            {receivingPeppol ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Network className="h-3.5 w-3.5 mr-1" />} Check Peppol
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={syncing} onClick={() => setSyncDialogOpen(true)}>
          {syncing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wallet className="h-3.5 w-3.5 mr-1" />} Sync from myDATA
        </Button>
        </>
      )}
      {(type === 'invoices' || type === 'receipts') && canOperateFinance && (
        <Button size="sm" variant="outline" onClick={() => setCategoryKind('income')} title="Add an internal income category">
          <Tags className="h-3.5 w-3.5 mr-1" /> Income Category
        </Button>
      )}
      {type === 'expenses' && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              <Layers className="h-3.5 w-3.5 mr-1" /> Organise <ChevronDown className="h-3.5 w-3.5 ml-1" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to={financeTabUrl(FINANCE_TAB.expenseSuppliers)}><Building2 className="h-4 w-4 mr-2" /> By Supplier</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to={financeTabUrl(FINANCE_TAB.expenseKinds)}><Layers className="h-4 w-4 mr-2" /> Every Expense, by Kind</Link>
            </DropdownMenuItem>
            {canOperateFinance && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setCategoryKind('expense')}>
                  <Tags className="h-4 w-4 mr-2" /> Expense Category
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {type === 'expenses' && activeWorkspaceId && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" disabled={supplierUpload.busy}>
              {supplierUpload.busy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
              {supplierUpload.busy ? 'Reading…' : 'Add Expense'} <ChevronDown className="h-3.5 w-3.5 ml-1" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canOperateFinance && (
              <>
                <DropdownMenuItem onClick={() => setNewExpenseOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" /> Add Expense
                </DropdownMenuItem>
                <DropdownMenuItem onClick={supplierUpload.pick}>
                  <FileUp className="h-4 w-4 mr-2" /> Upload Supplier Invoice
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem onClick={() => setRecordDocumentOpen(true)}>
              <FilePlus2 className="h-4 w-4 mr-2" /> Record an Expense Document
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {(type === 'invoices' || type === 'receipts') && !isAccountant && (
        <Button size="sm" onClick={() => setNewInvoiceOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> New</Button>
      )}
      {type === 'delivery_notes' && !isAccountant && (
        <Button size="sm" onClick={() => setNewDeliveryOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> New</Button>
      )}
      {type === 'dispatch' && !isAccountant && (
        <Button size="sm" onClick={() => setNewDeliveryOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> Add Manual Note</Button>
      )}
      {type === 'cheques' && !isAccountant && (
        <Button size="sm" onClick={() => setNewChequeOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> New</Button>
      )}
      {type === 'payments' && canOperateFinance && (
        // Two directions of money, one action each: money in is a payment, money out is an
        // expense. "Add expense" opens the SAME dialog as the Expenses tab — it books the
        // cost and (Paid now, on by default) the cash going out in one step.
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* The chevron is the only thing telling you this opens a choice rather than the
                payment form directly — same affordance as OrdersPanel's "New order". */}
            <Button size="sm">
              <Plus className="h-3.5 w-3.5 mr-1" /> Record Payment
              <ChevronDown className="h-3.5 w-3.5 ml-1" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setRecordPaymentOpen(true)}>
              <Wallet className="h-4 w-4 mr-2" /> Record Payment
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setNewExpenseOpen(true)}>
              <Receipt className="h-4 w-4 mr-2" /> Add Expense
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* Blind to the side, this opened the CUSTOMER dialog on "Received from suppliers". */}
      {type === 'credit_notes' && creditSide === 'customer' && !isAccountant && (
        <Button size="sm" onClick={() => setNewCreditNoteOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> New</Button>
      )}
      {type === 'credit_notes' && creditSide === 'supplier' && isWorkspaceManager && (
        <Button size="sm" disabled={fetchingScn} onClick={() => void fetchSupplierCreditNotes()}>
          {fetchingScn
            ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
            : <Wallet className="h-3.5 w-3.5 mr-1" />}
          {scnWaiting > 0 ? `Fetch ${scnWaiting} from myDATA` : 'Fetch from myDATA'}
        </Button>
      )}
    </>
  );

  return (
    <div>
      <div>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          {/* Content — the document-type nav lives in FinancePage's DOC_TABS sidebar. */}
          <div className="min-w-0 flex-1 space-y-3">
            {type === 'expenses' && activeWorkspaceId && (
              <>
                {supplierUpload.input}
                <RecordExpenseDocumentDialog
                  workspaceId={activeWorkspaceId}
                  open={recordDocumentOpen}
                  onOpenChange={setRecordDocumentOpen}
                  onRecorded={() => void load()}
                />
              </>
            )}
            {type === 'dispatch' ? (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="flex items-center gap-2 text-sm font-semibold capitalize"><Truck className="h-4 w-4" /> {DOC_LABEL[type]}</h2>
                  <div className="flex flex-wrap items-center gap-2">{docFilters}{docActions}</div>
                </div>
                {activeWorkspaceId ? <DispatchBoard key={dispatchRefresh} workspaceId={activeWorkspaceId} readOnly={isAccountant} /> : null}
              </>
            ) : (
            <FinanceSheet filters={docFilters} actions={docActions}>
                {/* A source that FAILED must not render as a source that is empty. */}
                {loadErrors[type] && (
                  <div className="flex items-center justify-between gap-3 mb-3 rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-4 py-2 text-xs text-primary">
                    <span>
                      Could not load {DOC_LABEL[type]} — <span className="opacity-80">{loadErrors[type]}</span>.
                      This list is <strong>not</strong> a statement that there are none.
                    </span>
                    <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
                  </div>
                )}
                {/* Correlations degrade independently of the list: the documents load fine and
                    every one of them says "Needs detail", which is TRUE but hides that we could
                    not check whether a delivery note answers it. Keyed by its own name, so it is
                    not swallowed by the tab-keyed banner above. */}
                {type === 'expenses' && loadErrors.document_links && (
                  <div className="flex items-center justify-between gap-3 mb-3 rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-4 py-2 text-xs text-primary">
                    <span>
                      Could not load document correlations — <span className="opacity-80">{loadErrors.document_links}</span>.
                      Delivery notes are <strong>not</strong> being matched to the invoices that bill them.
                    </span>
                    <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
                  </div>
                )}
                {type === 'expenses' && loadErrors.filing && (
                  <p className="mb-3 text-xs text-destructive">
                    Could not check which purchases from abroad are still to be filed with ΑΑΔΕ: {loadErrors.filing}
                  </p>
                )}
                {type === 'expenses' && !loading && filingQueue.length > 0 && !filterValues.filing_state && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {filingQueue.length === 1 ? 'One purchase from abroad is' : `${filingQueue.length} purchases from abroad are`} not filed with ΑΑΔΕ.
                      {' '}The oldest arrived {daysAgo(filingQueue[0].days_since_received)}.
                    </span>
                    <Button size="sm" variant="outline" onClick={() => setFilterValues((v) => ({ ...v, filing_state: [...new Set(filingQueue.map((q) => q.state))] }))}>
                      <Landmark className="mr-1 h-3.5 w-3.5" /> Show Them
                    </Button>
                  </div>
                )}
                {loading || wsLoading ? (
                  <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                ) : type === 'credit_notes' ? (
                  creditSide === 'supplier'
                    ? <SupplierCreditNoteTable rows={paginate(activeRows as SupplierCreditNote[], page)} {...emptyState} waiting={scnWaiting} />
                    : <CreditNoteTable rows={paginate(activeRows as CreditNote[], page)} financeBase={financeBase} onChanged={() => void load()} />
                ) : type === 'expenses' ? (
                  <>
                    {/* A truncated list looks exactly like a short one. Say it out loud rather
                        than showing a prefix and letting the operator conclude the older
                        documents were never fetched. */}
                    {inboundTotal > inbound.length && (
                      <p className="mb-3 text-xs text-muted-foreground">
                        Showing the {inbound.length.toLocaleString()} most recent of {inboundTotal.toLocaleString()} documents.
                        Older ones are not loaded — narrow the issue-date filter to reach them.
                      </p>
                    )}
                    <InboundTable rows={paginate(filteredInbound, page)} financeBase={financeBase} workspaceId={activeWorkspaceId} readOnly={!canOperateFinance} onChanged={load} categories={sideCategories} categoryName={categoryName} onOpenExpense={setPaymentsExpenseId} links={inboundLinks} />
                  </>
                ) : type === 'payments' ? (
                  <PaymentsTable rows={paginate(filteredPayments, page)} categoryName={categoryName} financeBase={financeBase} {...emptyState} />
                ) : type === 'delivery_notes' ? (
                  <DeliveryNotesTable rows={paginate(activeRows as DeliveryNote[], page)} readOnly={isAccountant} onChanged={load} {...emptyState} onNew={() => setNewDeliveryOpen(true)} />
                ) : showChequePortfolio ? (
                  activeWorkspaceId && (
                    <ChequePortfolioCard workspaceId={activeWorkspaceId} />
                  )
                ) : type === 'cheques' ? (
                  <ChequesTable rows={paginate(activeRows as Cheque[], page)} readOnly={isAccountant} onChanged={load} {...emptyState} onNew={() => setNewChequeOpen(true)} />
                ) : (
                  <div className="table-scroll">
                  <table className="w-full text-sm">
                    <thead className="border-b border-hairline text-xs text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 text-left">Number</th>
                        <th className="px-4 py-3 text-left">Customer</th>
                        <th className="px-4 py-3 text-left">Date</th>
                        <th className="px-4 py-3 text-left">Category</th>
                        <th className="px-4 py-3 text-right">Total</th>
                        <th className="px-4 py-3 text-right">Due</th>
                        <th className="px-4 py-3 text-center">Status</th>
                        <th className="px-4 py-3 text-center">mD</th>
                        <th className="px-4 py-3 text-center">Sent</th>
                        {invoiceCols.map((d) => <th key={d.id} className={`px-4 py-2 ${invoiceCf.isNumeric(d) ? 'text-right' : 'text-left'}`}>{d.label}</th>)}
                        <th className="px-4 py-3 w-10"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 && (
                        <tr><td colSpan={10 + invoiceCols.length} className="px-4 py-10 text-center text-muted-foreground"><NoneYet>No {DOC_LABEL[type].toLowerCase()} yet.</NoneYet></td></tr>
                      )}
                      {paginate(rows, page).map((i) => (
                        <tr
                          key={i.id}
                          className="border-b border-hairline hover:bg-muted/30 cursor-pointer"
                          // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                          // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                          // row is invalid ARIA and yields a focus stop with no name.
                          onClick={() => navigate(`${financeBase}/invoices/${i.id}`)}
                        >
                          <td className="px-4 py-3 font-mono text-xs">
                            <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`${financeBase}/invoices/${i.id}`); }} className="text-left hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{invoiceDisplayNumber(i)}</button>
                          </td>
                          <td className="px-4 py-3 max-w-[260px] truncate" title={partyNames[(i as any).customer_company_id ?? (i as any).customer_contact_id] ?? undefined}>
                            {partyNames[(i as any).customer_company_id ?? (i as any).customer_contact_id] ?? <span className="text-muted-foreground">—</span>}
                          </td>
                          <td className="px-4 py-3">{i.issued_at ? formatDate(i.issued_at) : <span className="text-muted-foreground">Draft</span>}</td>
                          <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                            {isAccountant ? (
                              <span className="text-xs text-muted-foreground">{categoryName((i as any).category_id)}</span>
                            ) : (
                              <CategoryCell value={(i as any).category_id ?? null} options={sideCategories} onChange={(v) => setInvoiceCategory(i.id, v)} />
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">{formatMoney(i.total, i.currency)}</td>
                          <td className="px-4 py-3 text-right font-medium">{formatMoney(i.amount_due, i.currency)}</td>
                          <td className="px-4 py-3 text-center"><span className={`text-xs ${statusTone(i.status)}`}>{humanizeLabel(i.status)}</span>{(i as any).exclude_from_pnl && <span className="mt-0.5 block text-xs text-muted-foreground" title="Left out of P&L and profit totals">Not in P&amp;L</span>}</td>
                          <td className="px-4 py-3 text-center"><FiscalCell status={(i as any).fiscal_status} error={(i as any).fiscal_error} /></td>
                          <td className="px-4 py-3 text-center"><DeliveryTrailCell trail={trails[i.id]} /></td>
                          {invoiceCols.map((d) => <td key={d.id} className={`px-4 py-2 ${invoiceCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}`}>{invoiceCf.cell(i, d)}</td>)}
                          <td className="px-4 py-3 text-right">
                            <InvoiceActionsMenu invoiceId={i.id} financeBase={financeBase} status={i.status} fiscalStatus={(i as any).fiscal_status ?? null} fiscalMark={(i as any).fiscal_mark ?? null} onChanged={load} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
                {/* One footer for whichever document table is active — they all render inside
                    this CardContent, so the border lines up with the last row. */}
                {!loading && !wsLoading && !showChequePortfolio && (
                  <TablePagination page={page} total={activeRows.length} onPageChange={setPage} label={DOC_LABEL[type].toLowerCase()} />
                )}
            </FinanceSheet>
            )}

            {type === 'expenses' && !loading && recurring.length > 0 && (
              <RecurringExpensesCard rows={recurring} categoryName={categoryName} readOnly={!canOperateFinance} onChanged={load} />
            )}
          </div>
        </div>
      </div>

      {activeWorkspaceId && (
        <NewInvoiceDialog
          workspaceId={activeWorkspaceId}
          open={newInvoiceOpen}
          onOpenChange={setNewInvoiceOpen}
          initialCategoryId={categoryScopeFor(categories, scopedCategoryId, 'income')}
          initialDocType={type === 'receipts' ? '11.1' : undefined}
          onCreated={(invoiceId) => { setNewInvoiceOpen(false); navigate(`${financeBase}/invoices/${invoiceId}`); }}
        />
      )}
      {activeWorkspaceId && (
        <NewDeliveryNoteDialog
          workspaceId={activeWorkspaceId}
          open={newDeliveryOpen}
          onOpenChange={setNewDeliveryOpen}
          initialKind={type === 'delivery_notes' ? scopedFilterValue(filterValues, 'kind') : undefined}
          onCreated={(id) => { setNewDeliveryOpen(false); setDispatchRefresh((n) => n + 1); navigate(deliveryNoteUrl(id)); }}
        />
      )}
      {activeWorkspaceId && (
        <NewChequeDialog
          workspaceId={activeWorkspaceId}
          open={newChequeOpen}
          onOpenChange={setNewChequeOpen}
          initialDirection={scopedFilterValue(filterValues, 'direction')}
          onCreated={() => { setNewChequeOpen(false); load(); }}
        />
      )}
      {activeWorkspaceId && (
        <RecordPaymentDialog
          workspaceId={activeWorkspaceId}
          open={recordPaymentOpen}
          onOpenChange={setRecordPaymentOpen}
          initialCategoryId={categoryScopeFor(categories, scopedCategoryId)}
          onSaved={() => { setRecordPaymentOpen(false); load(); }}
        />
      )}
      {activeWorkspaceId && (
        <ExpensePaymentsDialog
          workspaceId={activeWorkspaceId}
          expenseId={paymentsExpenseId}
          open={!!paymentsExpenseId}
          onOpenChange={(v) => { if (!v) setPaymentsExpenseId(null); }}
          onChanged={load}
        />
      )}
      {activeWorkspaceId && (
        <NewCreditNoteDialog
          workspaceId={activeWorkspaceId}
          open={newCreditNoteOpen}
          onOpenChange={setNewCreditNoteOpen}
          onCreated={(r) => {
            setNewCreditNoteOpen(false);
            if (r?.draftId) navigate(creditNoteDraftUrl(r.draftId));
            else if (r?.creditNoteId) navigate(creditNoteUrl(r.creditNoteId));
            else load();
          }}
        />
      )}
      {activeWorkspaceId && categoryKind && (
        <QuickCategoryDialog
          workspaceId={activeWorkspaceId}
          kind={categoryKind}
          open={!!categoryKind}
          onOpenChange={(v) => { if (!v) setCategoryKind(null); }}
          onChanged={load}
        />
      )}
      {activeWorkspaceId && (
        <NewExpenseDialog
          workspaceId={activeWorkspaceId}
          open={newExpenseOpen}
          onOpenChange={setNewExpenseOpen}
          prefill={expenseCategoryPrefill}
          onCreated={() => { setNewExpenseOpen(false); load(); }}
        />
      )}
      <MydataSyncDialog
        open={syncDialogOpen}
        onOpenChange={(v) => { if (!syncing) setSyncDialogOpen(v); }}
        syncing={syncing}
        onConfirm={syncInbound}
      />
    </div>
  );
};

const CADENCE_LABEL: Record<RecurringExpense['cadence'], string> = {
  weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly',
};

/** Recurring-expense templates — each auto-generates a categorized bill every period via the
 *  finance-recurring-expenses-daily cron. Pause/resume/delete inline. */
const RecurringExpensesCard: React.FC<{ rows: RecurringExpense[]; categoryName: (id: any) => string; readOnly: boolean; onChanged: () => void }> = ({ rows, categoryName, readOnly, onChanged }) => {
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // Deleting a template shrinks the list — don't strand the operator on a page that's gone.
  useEffect(() => { setPage((p) => clampPage(p, rows.length)); }, [rows.length]);
  const toggle = async (r: RecurringExpense) => {
    setBusyId(r.id);
    try { await financeService.setRecurringExpenseActive(r.id, !r.is_active); onChanged(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };
  const remove = async (r: RecurringExpense) => {
    if (!window.confirm('Delete this recurring expense? Bills already generated are kept.')) return;
    setBusyId(r.id);
    try { await financeService.deleteRecurringExpense(r.id); onChanged(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusyId(null); }
  };
  return (
    <Card>
      <div className="border-b border-hairline px-4 py-2.5 flex items-center gap-2">
        <Repeat className="h-4 w-4 text-muted-foreground" />
        <div className="text-sm font-semibold">Recurring expenses</div>
      </div>
      <CardContent className="p-0">
        <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="border-b border-hairline text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-3 text-left">Description</th>
              <th className="px-4 py-3 text-left">Category</th>
              <th className="px-4 py-3 text-left">Every</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3 text-left">Next</th>
              <th className="px-4 py-3 text-center">Auto-pay</th>
              <th className="px-4 py-3 text-center">Status</th>
              {!readOnly && <th className="px-4 py-3 w-20"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {paginate(rows, page).map((r) => (
              <tr key={r.id} className="border-b border-hairline hover:bg-muted/30">
                <td className="px-4 py-3">{r.description || <span className="text-muted-foreground">—</span>}</td>
                <td className="px-4 py-3 text-xs text-muted-foreground">{categoryName(r.category_id)}</td>
                <td className="px-4 py-3 text-xs">{r.interval_count > 1 ? `${r.interval_count}× ` : ''}{CADENCE_LABEL[r.cadence]}</td>
                <td className="px-4 py-3 text-right">{formatMoney(Number(r.subtotal_net) + Number(r.vat_amount), r.currency)}</td>
                <td className="px-4 py-3">{r.is_active ? formatDate(r.next_run_at) : '—'}</td>
                <td className="px-4 py-3 text-center">{r.auto_pay ? <span className="text-foreground">✓</span> : <span className="text-muted-foreground">—</span>}</td>
                <td className="px-4 py-3 text-center"><span className={`text-xs ${statusTone(r.is_active ? 'active' : 'paused')}`}>{r.is_active ? 'Active' : 'Paused'}</span></td>
                {!readOnly && (
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0" disabled={busyId === r.id} onClick={() => toggle(r)} title={r.is_active ? 'Pause' : 'Resume'}>
                        {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : r.is_active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" disabled={busyId === r.id} onClick={() => remove(r)} title="Delete">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <TablePagination page={page} total={rows.length} onPageChange={setPage} label="recurring expenses" />
      </CardContent>
    </Card>
  );
};

const CHEQUE_STATUSES: Cheque['status'][] = ['pending', 'cleared', 'bounced', 'cancelled'];

/**
 * The empty row of a document table. Takes the filtered/unfiltered distinction from the page
 * because the table only ever sees one page of the FILTERED list — from in here, "no rows" and
 * "no rows matching" are indistinguishable, and they need opposite offers.
 */
type DocEmptyProps = {
  isFiltered?: boolean;
  totalUnfiltered?: number;
  onClearFilters?: () => void;
  onNew?: () => void;
};
const DocTableEmpty: React.FC<DocEmptyProps & { colSpan: number; noun: string; description: string; newLabel?: string }> = ({
  isFiltered, totalUnfiltered = 0, onClearFilters, onNew, colSpan, noun, description, newLabel,
}) => (
  <tr><td colSpan={colSpan} className="p-0">
    {isFiltered ? (
      <HubEmptyState
        variant="filtered"
        title={`No ${noun} match the filters`}
        description={`${totalUnfiltered} ${totalUnfiltered === 1 ? 'record exists' : 'records exist'} — the current filters exclude ${totalUnfiltered === 1 ? 'it' : 'them all'}.`}
        action={onClearFilters ? <Button size="sm" variant="outline" onClick={onClearFilters}>Clear Filters</Button> : undefined}
      />
    ) : (
      <HubEmptyState
        title={`No ${noun} yet`}
        description={description}
        action={onNew ? <Button size="sm" onClick={onNew}><Plus className="h-3.5 w-3.5 mr-1" /> {newLabel ?? 'New'}</Button> : undefined}
      />
    )}
  </td></tr>
);

/**
 * The job a document belongs to, DERIVED from its parent (#378 L5).
 *
 * Rendered as a link, because "which job" is only useful if you can go there. An em dash when the
 * parent has no job — the platform's own rule for an absent value, and honest: it means nobody
 * filed the parent against a job, not that this document is unfiled.
 */
const JobCell: React.FC<{ job: DocumentJob | null }> = ({ job }) => {
  const navigate = useNavigate();
  if (!job) return <span className="text-muted-foreground">—</span>;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); navigate(`/projects/${job.projectId}`); }}
      className="text-left text-xs hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {job.projectName ?? 'Project'}
    </button>
  );
};

const ChequesTable: React.FC<{ rows: Cheque[]; readOnly: boolean; onChanged: () => void } & DocEmptyProps> = ({ rows, readOnly, onChanged, ...empty }) => {
  const { toast } = useToast();
  const setStatus = async (id: string, status: Cheque['status']) => {
    try { await chequesService.setStatus(id, status); onChanged(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };
  const overdue = (c: Cheque) => c.status === 'pending' && c.due_date && new Date(c.due_date) < new Date();
  return (
    <div className="table-scroll">
    <table className="w-full text-sm">
      <thead className="border-b border-hairline text-xs text-muted-foreground">
        <tr>
          <th className="px-4 py-3 text-left">Direction</th>
          <th className="px-4 py-3 text-left">Cheque no.</th>
          <th className="px-4 py-3 text-left">Bank</th>
          <th className="px-4 py-3 text-left">Due</th>
          <th className="px-4 py-3 text-right">Amount</th>
          <th className="px-4 py-3 text-left">Job</th>
          <th className="px-4 py-3 text-left">Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <DocTableEmpty
            {...empty}
            colSpan={7}
            noun="cheques"
            description="Post-dated cheques you have issued or received, with the bank and due date, so they surface before they land."
            newLabel="New cheque"
          />
        )}
        {rows.map((c) => (
          <tr key={c.id} className="border-b border-hairline">
            <td className="px-4 py-3"><span className={c.direction === 'in' ? 'text-foreground' : 'text-[hsl(var(--text-failed))]'}>{c.direction === 'in' ? 'Received' : 'Issued'}</span></td>
            <td className="px-4 py-3 font-mono text-xs">{c.cheque_number ?? '—'}</td>
            <td className="px-4 py-3">{c.bank ?? '—'}</td>
            <td className={`px-4 py-2 ${overdue(c) ? 'text-destructive font-medium' : ''}`}>{formatDate(c.due_date)}</td>
            <td className="px-4 py-3 text-right font-medium">{formatMoney(c.amount, c.currency)}</td>
            <td className="px-4 py-3"><JobCell job={chequeJob(c)} /></td>
            <td className="px-4 py-3">
              {readOnly ? (
                <span className={`text-xs ${statusTone(c.status)}`}>{humanizeLabel(c.status)}</span>
              ) : (
                <Select value={c.status} onValueChange={(v: any) => setStatus(c.id, v)}>
                  <SelectTrigger className="h-7 w-28 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{CHEQUE_STATUSES.map((s) => <SelectItem key={s} value={s}>{humanizeLabel(s)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
};

const DeliveryNotesTable: React.FC<{ rows: DeliveryNote[]; readOnly: boolean; onChanged: () => void } & DocEmptyProps> = ({ rows, readOnly, onChanged, ...empty }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [cancelling, setCancelling] = React.useState<DeliveryNote | null>(null);
  // #407: the movement whose lifecycle is open. Its legs are separate filings, so this is a
  // ledger rather than a field on the row.
  const [lifecycleFor, setLifecycleFor] = React.useState<{ id: string; number: string | null } | null>(null);
  const financeBase = FINANCE_BASE;
  const issue = async (id: string) => {
    setBusy(id);
    try {
      await deliveryNotesService.issue(id);
      const row = rows.find((r) => r.id === id);
      toast(issuedToast('Delivery note', row ? await transmitAfterIssue('delivery_note', id, row.workspace_id) : { status: 'off' }));
      onChanged();
    }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const toInvoice = async (id: string) => {
    setBusy(id);
    try { const invId = await deliveryNotesService.toInvoice(id); toast({ title: 'Invoice created' }); navigate(`${financeBase}/invoices/${invId}`); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  // Several notes of ONE customer become one invoice; several transmitted notes share one AADE group QR.
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [groupQr, setGroupQr] = React.useState<GroupQr | null>(null);
  const invoiceable = (d: DeliveryNote) => !readOnly && d.kind === 'dispatch' && d.status === 'issued'
    && !d.return_of_inbound_document_id && !d.fiscal_cancellation_mark && !d.invoice_id;
  const groupable = (d: DeliveryNote) => !readOnly && !!d.fiscal_aade_qr_url && !d.fiscal_cancellation_mark
    && !['void', 'draft'].includes(d.status);
  const partyOf = (d: DeliveryNote) => d.customer_company_id ?? d.customer_contact_id ?? null;
  const selectedRows = rows.filter((r) => selected.has(r.id));
  const selectedParty = selectedRows.length ? partyOf(selectedRows[0]) : null;
  const canInvoiceSelection = selectedRows.length > 0
    && selectedRows.every((r) => invoiceable(r) && partyOf(r) === selectedParty);
  const canGroupSelection = selectedRows.length >= 2 && selectedRows.every(groupable);
  const groupSelected = async () => {
    setBusy('group');
    try {
      const g = await deliveryNotesService.groupQr(selectedRows.map((r) => r.id));
      setGroupQr({ url: g.group_qr_url, count: g.count, expiresAt: g.expires_at, notes: selectedRows.map((r) => r.delivery_note_number ?? '') });
    } catch (err: any) { toast({ title: 'Group QR not created', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const toggle = (id: string, on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const invoiceSelected = async () => {
    setBusy('selection');
    try {
      const invId = await deliveryNotesService.invoiceFromNotes(selectedRows.map((r) => r.id));
      toast({ title: 'Invoice created', description: `From ${selectedRows.length} delivery note${selectedRows.length === 1 ? '' : 's'}` });
      setSelected(new Set());
      navigate(`${financeBase}/invoices/${invId}`);
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const sendFiscal = async (id: string) => {
    setBusy(id);
    try { const r = await deliveryNotesService.submitFiscal(id); toast({ title: r?.fiscal?.mark ? `Sent to myDATA · MARK ${r.fiscal.mark}` : 'Sent to myDATA' }); onChanged(); }
    catch (err: any) { toast({ title: 'myDATA transmission failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const genPdf = async (id: string) => {
    setBusy(id);
    try { const url = await deliveryNotesService.generatePdf(id, true); if (url) window.open(url, '_blank'); }
    catch (err: any) { toast({ title: 'PDF failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  // Withdrawing a movement at myDATA files a cancellation document with AADE and spends provider
  // credits, so it is confirmed rather than done on a click. There is no undo — the cancellation
  // is itself a registered document.
  const cancelFiscal = async () => {
    if (!cancelling) return;
    setBusy(cancelling.id);
    try {
      const r = await deliveryNotesService.cancelFiscal(cancelling.id);
      toast({
        title: r?.skipped ? 'Already cancelled at myDATA' : 'Cancelled at myDATA',
        description: r?.cancellation_mark ? `Cancellation MARK ${r.cancellation_mark}` : undefined,
      });
      setCancelling(null);
      onChanged();
    } catch (err: any) {
      toast({ title: 'myDATA cancellation failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };
  return (
    <>
    {selectedRows.length > 0 && (
      <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface-sunken px-4 py-2 text-xs">
        <span className="font-medium">{selectedRows.length} selected</span>
        {!canInvoiceSelection && <span className="text-muted-foreground">· one invoice takes issued notes of one customer</span>}
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button size="sm" variant="outline" disabled={!canGroupSelection || busy === 'group'} onClick={() => void groupSelected()}
            title={canGroupSelection ? 'One AADE QR the driver and the customer scan for all of them' : 'Select two or more notes transmitted to myDATA'}>
            {busy === 'group' ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Group QR'}
          </Button>
          <Button size="sm" disabled={!canInvoiceSelection || busy === 'selection'} onClick={() => void invoiceSelected()}>
            {busy === 'selection' ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Create Invoice'}
          </Button>
        </div>
      </div>
    )}
    <GroupQrDialog qr={groupQr} onClose={() => { setGroupQr(null); setSelected(new Set()); }} />
    <div className="table-scroll">
    <table className="w-full text-sm">
      <thead className="border-b border-hairline text-xs text-muted-foreground">
        <tr>
          <th className="w-8 px-2 py-2"><span className="sr-only">Select</span></th>
          <th className="px-4 py-3 text-left">Number</th>
          <th className="px-4 py-3 text-left">Type</th>
          <th className="px-4 py-3 text-left">Party</th>
          <th className="px-4 py-3 text-left">For</th>
          <th className="px-4 py-3 text-left">Date</th>
          <th className="px-4 py-3 text-left">Job</th>
          <th className="px-4 py-3 text-center">Status</th>
          <th className="px-4 py-3 text-right"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <DocTableEmpty
            {...empty}
            colSpan={9}
            noun="delivery notes"
            description="Goods moving in or out — a dispatch to a customer, a receipt from a supplier. A note can be turned into an invoice once it is issued."
            newLabel="New delivery note"
          />
        )}
        {rows.map((d) => (
          <tr
            key={d.id}
            className="cursor-pointer border-b border-hairline hover:bg-muted/30"
            onClick={(e) => { if (!isInteractiveClick(e)) navigate(deliveryNoteUrl(d.id)); }}
          >
            <td className="w-8 px-2 py-2" onClick={(e) => e.stopPropagation()}>
              {(invoiceable(d) || groupable(d)) && (
                <Checkbox
                  aria-label={`Select ${d.delivery_note_number ?? 'delivery note'}`}
                  checked={selected.has(d.id)}
                  onCheckedChange={(v) => toggle(d.id, v === true)}
                />
              )}
            </td>
            <td className="px-4 py-3 font-mono text-xs">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); navigate(deliveryNoteUrl(d.id)); }}
                className="rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {d.delivery_note_number ?? <span className="text-muted-foreground">draft</span>}
              </button>
            </td>
            <td className="px-4 py-3">
              <div className="text-xs">{d.return_of_inbound_document_id ? 'Return to supplier' : d.kind === 'receipt' ? 'Goods receipt' : 'Dispatch to customer'}</div>
              {d.kind === 'dispatch' && d.move_purpose && (
                <div className="text-xs text-muted-foreground">{d.move_purpose} — {movePurposeLabel(d.move_purpose)}</div>
              )}
            </td>
            <td className="px-4 py-3 max-w-[220px] truncate" title={d.party_name ?? undefined}>
              {d.customer_company_id
                ? <Link to={`/crm/companies/${d.customer_company_id}`} className="text-primary hover:underline">{d.party_name ?? 'Company'}</Link>
                : <span className="text-muted-foreground">—</span>}
            </td>
            <td className="px-4 py-3 max-w-[220px] truncate text-xs">
              {(() => {
                const rel = deliveryNoteRelation(d);
                if (!rel) return <span className="text-muted-foreground">—</span>;
                return rel.to
                  ? <Link to={rel.to} className="text-primary hover:underline">{rel.label}</Link>
                  : <span title={rel.label}>{rel.label}</span>;
              })()}
            </td>
            <td className="px-4 py-3">{d.issued_at ? formatDate(d.issued_at) : formatDate(d.created_at)}</td>
            <td className="px-4 py-3"><JobCell job={deliveryNoteJob(d)} /></td>
            <td className="px-4 py-3 text-center">
              <div className="flex items-center justify-center gap-2">
                <span className={`text-xs ${statusTone(d.status)}`}>{humanizeLabel(d.status)}</span>
                {d.fiscal_mark && !d.fiscal_cancellation_mark && (
                  <span className="text-xs text-foreground" title={`MARK ${d.fiscal_mark}`}>myDATA ✓</span>
                )}
                {d.fiscal_cancellation_mark && (
                  <span
                    className="text-xs text-primary"
                    title={`MARK ${d.fiscal_mark} · cancellation MARK ${d.fiscal_cancellation_mark}`}
                  >
                    myDATA cancelled
                  </span>
                )}
              </div>
            </td>
            <td className="px-4 py-3 text-right">
              <div className="flex items-center justify-end gap-1">
                {!readOnly && d.status === 'draft' && (
                  <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => issue(d.id)}>
                    {busy === d.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Issue & Send'}
                  </Button>
                )}
                {!readOnly && d.status === 'issued' && d.kind === 'dispatch' && d.fiscal_status !== 'accepted' && (
                  <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => sendFiscal(d.id)}>
                    {busy === d.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Send to myDATA'}
                  </Button>
                )}
                {/* A return is refunded by the SUPPLIER's credit note; invoicing it would bill them for their own goods. */}
                {!readOnly && d.status === 'issued' && d.kind === 'dispatch' && !d.return_of_inbound_document_id && (
                  <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => toInvoice(d.id)}>
                    {busy === d.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Create Invoice'}
                  </Button>
                )}
                <DocumentRowMenu
                  fiscal={d}
                  actions={[
                    { label: 'Open', icon: Eye, onSelect: () => navigate(deliveryNoteUrl(d.id)) },
                    ...(d.status !== 'draft' ? [
                      { label: 'Download PDF', icon: FileText, disabled: busy === d.id, onSelect: () => void genPdf(d.id) },
                      ...(d.kind === 'dispatch' ? [{
                        label: 'Movement Lifecycle', icon: Truck,
                        onSelect: () => setLifecycleFor({ id: d.id, number: d.delivery_note_number ?? null }),
                      }] : []),
                      ...customerLinkMenuActions('delivery_note', d.id, `Delivery note ${d.delivery_note_number ?? ''}`.trim(), toast,
                        d.return_of_inbound_document_id ? 'supplier' : 'customer'),
                    ] : []),
                    // Only a movement document can be withdrawn at myDATA; an invoice takes a credit note.
                    ...(!readOnly && d.fiscal_mark && !d.fiscal_cancellation_mark
                      ? [{ label: 'Cancel at myDATA', icon: Ban, disabled: busy === d.id, onSelect: () => setCancelling(d) }] : []),
                  ]}
                />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    <AlertDialog open={!!cancelling} onOpenChange={(v) => { if (!v) setCancelling(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this delivery note at myDATA?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                Delivery note {cancelling?.delivery_note_number ?? ''} was transmitted with MARK{' '}
                <span className="font-mono">{cancelling?.fiscal_mark}</span>. Cancelling files a
                withdrawal with AADE and spends provider credits.
              </p>
              <p>
                There is no undo. The cancellation is its own registered document — the note keeps
                its original MARK and gains a cancellation MARK beside it.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={!!busy}>Keep It</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); void cancelFiscal(); }} disabled={!!busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Cancel at myDATA
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {lifecycleFor && (
      <MovementLifecycleDialog
        deliveryNoteId={lifecycleFor.id}
        deliveryNoteNumber={lifecycleFor.number}
        onClose={() => setLifecycleFor(null)}
      />
    )}
    </div>
    </>
  );
};

const CreditNoteTable: React.FC<{ rows: CreditNote[]; financeBase: string; onChanged?: () => void }> = ({ rows, financeBase, onChanged }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { activeWorkspaceId } = useWorkspace();
  // Drafts are not credit notes yet (temporary number, no money effect), so they live in their own table.
  const [drafts, setDrafts] = React.useState<CreditNoteDraft[]>([]);
  const [draftsFailed, setDraftsFailed] = React.useState(false);
  const [invoiceRefs, setInvoiceRefs] = React.useState<Record<string, { label: string; party: string | null }>>({});
  React.useEffect(() => {
    if (!activeWorkspaceId) return;
    let live = true;
    creditNoteDraftsService.list(activeWorkspaceId)
      .then((d) => { if (live) { setDrafts(d); setDraftsFailed(false); } })
      .catch(() => { if (live) setDraftsFailed(true); });
    return () => { live = false; };
  }, [activeWorkspaceId, rows]);
  React.useEffect(() => {
    const ids = [...new Set(rows.map((r: any) => r.invoice_id).filter(Boolean))] as string[];
    if (!ids.length) { setInvoiceRefs({}); return; }
    let live = true;
    (async () => {
      const { data: invs } = await supabase.from('invoices').select('id, internal_number, display_number, customer_company_id').in('id', ids);
      const companyIds = [...new Set((invs ?? []).map((i: any) => i.customer_company_id).filter(Boolean))] as string[];
      const { data: cos } = companyIds.length
        ? await supabase.from('crm_companies').select('id, name').in('id', companyIds)
        : { data: [] as { id: string; name: string | null }[] };
      const names = new Map(((cos ?? []) as { id: string; name: string | null }[]).map((c) => [c.id, c.name]));
      const refs: Record<string, { label: string; party: string | null }> = {};
      for (const i of (invs ?? []) as any[]) refs[i.id] = { label: invoiceLabel(i), party: names.get(i.customer_company_id) ?? null };
      if (live) setInvoiceRefs(refs);
    })();
    return () => { live = false; };
  }, [rows]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [refund, setRefund] = React.useState<CreditNote | null>(null);
  const genPdf = async (id: string) => {
    setBusy(id);
    try { const { pdf_url } = await financeService.generateCreditNotePdf(id, true); if (pdf_url) window.open(pdf_url, '_blank'); }
    catch (err: any) { toast({ title: 'PDF failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const genEn16931 = async (id: string) => {
    setBusy(id);
    try {
      const { file_name, xml } = await financeService.fetchInvoiceEn16931(id, 'credit_note');
      saveTextFile(file_name, xml);
    } catch (err: any) {
      toast({ title: 'EN 16931 file not available', description: await edgeErrorMessage(err), variant: 'destructive' });
    } finally { setBusy(null); }
  };
  /**
   * Retransmit to myDATA.
   *
   * RecordPaymentDialog tells the operator to "Retransmit it from the credit notes list" when a
   * 5.1 is rejected — but this table's action cell held ONLY a PDF button, so no submit control
   * existed on the surface the error names. A rejected credit note therefore stayed permanently
   * untransmitted: the invoice is netted locally while AADE has no 5.1 against it.
   */
  const submitFiscal = async (id: string) => {
    setBusy(id);
    try {
      await financeService.submitCreditNoteFiscal(id);
      toast({ title: 'Submitted to myDATA', description: 'The credit note was transmitted.' });
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'myDATA submission failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };
  return (
  <div className="table-scroll">
  <table className="w-full text-sm">
    <thead className="border-b border-hairline text-xs text-muted-foreground">
      <tr>
        <th className="px-4 py-3 text-left">Number</th>
        <th className="px-4 py-3 text-left">Date</th>
        <th className="px-4 py-3 text-left">Type</th>
        <th className="px-4 py-3 text-left">Reason</th>
        <th className="px-4 py-3 text-right">Amount</th>
        <th className="px-4 py-3 text-center">mD</th>
        <th className="px-4 py-3 text-left">Invoice</th>
        <th className="px-4 py-3 text-right"><span className="sr-only">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {draftsFailed && (
        <tr><td colSpan={8} className="px-4 py-2 text-xs text-destructive">Drafts could not be loaded — this list may be missing credit notes you started.</td></tr>
      )}
      {rows.length === 0 && drafts.length === 0 && (
        <tr><td colSpan={8} className="px-4 py-10 text-center text-muted-foreground"><NoneYet>No credit notes yet. Credit one from an invoice, or press New.</NoneYet></td></tr>
      )}
      {drafts.map((d) => {
        const total = d.lines.reduce((t, l) => t + Number(l.net_value ?? 0) + Number(l.vat_amount ?? 0), 0);
        return (
          <tr key={`draft-${d.id}`} className="cursor-pointer border-b border-hairline hover:bg-muted/30" onClick={(e) => { if (!isInteractiveClick(e)) navigate(creditNoteDraftUrl(d.id)); }}>
            <td className="px-4 py-3 font-mono text-xs">
              <button type="button" onClick={(e) => { e.stopPropagation(); navigate(creditNoteDraftUrl(d.id)); }} className="rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{d.draft_number ?? 'Draft'}</button>
            </td>
            <td className="px-4 py-3 text-muted-foreground">—</td>
            <td className="px-4 py-3"><span className="text-xs text-muted-foreground">Draft</span></td>
            <td className="px-4 py-3 text-muted-foreground truncate max-w-[220px]">{d.reason}</td>
            <td className="px-4 py-3 text-right font-medium">{formatMoney(total, d.invoice?.currency ?? 'EUR')}</td>
            <td className="px-4 py-3 text-center text-muted-foreground">—</td>
            <td className="px-4 py-3 text-xs">
              <Link to={`${financeBase}/invoices/${d.invoice_id}`} className="text-primary hover:underline">{invoiceLabel(d.invoice)}</Link>
              {d.party_name && <div className="text-xs text-muted-foreground truncate max-w-[180px]">{d.party_name}</div>}
            </td>
            <td className="px-4 py-3 text-right">
              <Button size="sm" variant="outline" onClick={() => navigate(creditNoteDraftUrl(d.id))}>Open</Button>
            </td>
          </tr>
        );
      })}
      {rows.map((cn: any) => (
        <tr key={cn.id} className="cursor-pointer border-b border-hairline hover:bg-muted/30" onClick={(e) => { if (!isInteractiveClick(e)) navigate(creditNoteUrl(cn.id)); }}>
          <td className="px-4 py-3 font-mono text-xs">
            <button type="button" onClick={(e) => { e.stopPropagation(); navigate(creditNoteUrl(cn.id)); }} className="rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{cn.credit_note_number}</button>
          </td>
          <td className="px-4 py-3">{cn.issued_at ? formatDate(cn.issued_at) : '—'}</td>
          <td className="px-4 py-3"><span className="text-xs text-muted-foreground">{cn.document_type ?? '—'}</span></td>
          <td className="px-4 py-3 text-muted-foreground truncate max-w-[220px]">{cn.reason ?? '—'}</td>
          <td className="px-4 py-3 text-right font-medium">{formatMoney(cn.total ?? cn.amount, cn.currency)}</td>
          <td className="px-4 py-3 text-center"><FiscalCell status={cn.fiscal_status} error={(cn as any).fiscal_error} /></td>
          <td className="px-4 py-3 text-xs">
            {cn.invoice_id
              ? <>
                  <Link to={`${financeBase}/invoices/${cn.invoice_id}`} className="text-primary hover:underline">{invoiceRefs[cn.invoice_id]?.label ?? 'Invoice'}</Link>
                  {invoiceRefs[cn.invoice_id]?.party && <div className="text-xs text-muted-foreground truncate max-w-[180px]">{invoiceRefs[cn.invoice_id]?.party}</div>}
                </>
              : '—'}
          </td>
          <td className="px-4 py-3 text-right">
            {!transmitted(cn.fiscal_status) && (
              <Button size="sm" variant="ghost" disabled={busy === cn.id} onClick={() => submitFiscal(cn.id)}
                title={fiscalRejected(cn.fiscal_status) ? 'Rejected by myDATA — retransmit' : 'Submit to myDATA'}>
                <Send className={`h-3.5 w-3.5 ${fiscalRejected(cn.fiscal_status) ? 'text-destructive' : ''}`} />
              </Button>
            )}
            {!transmitted(cn.fiscal_status) && activeWorkspaceId && (
              <Button size="sm" variant="ghost" disabled={busy === cn.id} onClick={() => setRefund(cn)} title="Refund to the card on a terminal">
                <CreditCard className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy === cn.id} onClick={() => genPdf(cn.id)} title="Download PDF">
              {busy === cn.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy === cn.id} onClick={() => genEn16931(cn.id)} title="Download EN 16931 XML">
              <Code2 className="h-3.5 w-3.5" />
            </Button>
            <DocumentRowMenu
              fiscal={cn}
              actions={[
                { label: 'Open', icon: Eye, onSelect: () => navigate(creditNoteUrl(cn.id)) },
                { label: 'Download PDF', icon: FileText, onSelect: () => void genPdf(cn.id) },
                ...customerLinkMenuActions('credit_note', cn.id, `Credit note ${cn.credit_note_number ?? ''}`.trim(), toast),
              ]}
            />
          </td>
        </tr>
      ))}
    </tbody>
  </table>
  {refund && activeWorkspaceId && (
    <CardTerminalPaymentDialog
      open={!!refund}
      onOpenChange={(o) => { if (!o) setRefund(null); }}
      workspaceId={activeWorkspaceId}
      target={{ kind: 'refund', creditNoteId: refund.id }}
      amount={Number((refund as any).total ?? (refund as any).amount ?? 0)}
      currency={(refund as any).currency ?? 'EUR'}
      label={String((refund as any).credit_note_number ?? 'Credit Note')}
      onDone={onChanged}
    />
  )}
  </div>
  );
};

/**
 * Supplier credit notes — money coming BACK from a supplier against a bill we received.
 *
 * listSupplierCreditNotes had no caller anywhere in src/, so these rows were write-only: recorded
 * from Payables and then invisible. Read-only here on purpose — correcting one is a Payables
 * action against the bill it credits, not a document-list action.
 */
const SupplierCreditNoteTable: React.FC<{ rows: SupplierCreditNote[]; waiting?: number } & DocEmptyProps> = ({ rows, waiting, ...empty }) => (
  <>
  {(waiting ?? 0) > 0 && (
    <p className="border-b border-hairline bg-surface-sunken px-4 py-2 text-xs text-primary">
      {waiting!.toLocaleString()} credit note{waiting === 1 ? '' : 's'} received through myDATA
      {waiting === 1 ? ' is' : ' are'} not in the books yet — this list is incomplete until you fetch them.
    </p>
  )}
  <div className="table-scroll">
  <table className="w-full text-sm">
    <thead className="border-b border-hairline text-xs text-muted-foreground">
      <tr>
        <th className="px-4 py-3 text-left">Number</th>
        <th className="px-4 py-3 text-left">Date</th>
        <th className="px-4 py-3 text-left">Supplier</th>
        <th className="px-4 py-3 text-left">Against Bill</th>
        <th className="px-4 py-3 text-left">Reason</th>
        <th className="px-4 py-3 text-left">Status</th>
        <th className="px-4 py-3 text-right">Net</th>
        <th className="px-4 py-3 text-right">VAT</th>
        <th className="px-4 py-3 text-right">Total</th>
      </tr>
    </thead>
    <tbody>
      {rows.length === 0 && (
        <DocTableEmpty
          {...empty}
          colSpan={9}
          noun="supplier credit notes"
          description="A credit a supplier issued YOU — a return, a price correction, a rebate. It offsets what you owe them. These arrive through myDATA; use Fetch above to bring them in."
        />
      )}
      {rows.map((cn) => (
        <tr key={cn.id} className="border-b border-hairline">
          <td className="px-4 py-3 font-mono text-xs">{cn.supplier_credit_note_number}</td>
          <td className="px-4 py-3">{cn.issued_at ? formatDate(cn.issued_at) : '—'}</td>
          <td className="px-4 py-3">
            {cn.supplier_name && (cn.supplier_company_id || cn.supplier_contact_id) ? (
              <Link className="text-primary hover:underline" to={cn.supplier_company_id ? `/crm/companies/${cn.supplier_company_id}` : `/crm/contacts/${cn.supplier_contact_id}`}>{cn.supplier_name}</Link>
            ) : '—'}
          </td>
          <td className="px-4 py-3">{cn.supplier_bill_number ?? '—'}</td>
          <td className="px-4 py-3 text-muted-foreground truncate max-w-[220px]">{cn.reason ?? '—'}</td>
          <td className={`px-4 py-3 ${cn.status === 'void' ? 'text-muted-foreground' : 'text-foreground'}`}>{humanizeLabel(cn.status)}</td>
          <td className="px-4 py-3 text-right">{formatMoney(cn.subtotal_net, cn.currency)}</td>
          <td className="px-4 py-3 text-right">{formatMoney(cn.vat_amount, cn.currency)}</td>
          <td className="px-4 py-3 text-right font-medium">{formatMoney(cn.total, cn.currency)}</td>
        </tr>
      ))}
    </tbody>
  </table>
  </div>
  </>
);
const PaymentsTable: React.FC<{ rows: PaymentWithAllocation[]; categoryName: (id: any) => string; financeBase: string } & DocEmptyProps> = ({ rows, categoryName, financeBase, ...empty }) => {
  // Deep-link the party name to its CRM record; CRM is workspace work and lives only at /crm.
  const crmBase = '/crm';
  return (
  <div className="table-scroll">
  <table className="w-full text-sm">
    <thead className="border-b border-hairline text-xs text-muted-foreground">
      <tr>
        <th className="px-4 py-3 text-left">Date</th>
        <th className="px-4 py-3 text-left">Direction</th>
        <th className="px-4 py-3 text-left">Party</th>
        <th className="px-4 py-3 text-left">Order</th>
        <th className="px-4 py-3 text-left">Account</th>
        <th className="px-4 py-3 text-left">Reference</th>
        <th className="px-4 py-3 text-right">Amount</th>
        <th className="px-4 py-3 text-right">Allocated</th>
        <th className="px-4 py-3 text-right w-24">Receipt / Voucher</th>
      </tr>
    </thead>
    <tbody>
      {rows.length === 0 && (
        /*
          No `onNew` on purpose: a payment is recorded against the thing it settles, from
          Expenses / Payables / the Inbox, so "Record payment" here would be a payment with
          nothing on the other side of it.
        */
        <DocTableEmpty
          {...empty}
          colSpan={9}
          noun="payments"
          description="Money that has actually moved. Payments are recorded against the invoice or expense they settle, so they arrive here from Expenses, Payables or the Inbox."
        />
      )}
      {rows.map((p: any) => {
        // Both figures are DERIVED by `get_payment_remainders` and carried on the row by
        // listPayments — this page only formats them. It used to re-sum `p.allocations` itself,
        // which is where the "which column is the remainder in" question got a third answer.
        const onAccount = p.direction === 'in' ? (Number(p.unallocated) || 0) : 0;
        const allocated = Math.round((Number(p.amount ?? 0) - (Number(p.unallocated) || 0)) * 100) / 100;
        return (
          <tr key={p.id} className="border-b border-hairline">
            <td className="px-4 py-3">{p.paid_at ? formatDate(p.paid_at) : '—'}</td>
            <td className="px-4 py-3">
              <span className={p.direction === 'in' ? 'text-foreground' : 'text-[hsl(var(--text-failed))]'}>
                {/* A refund is money OUT that settles a credit note. `credit_number` is a
                    money-IN field — recordPayment never sets it on an outbound payment (it
                    writes `reference: 'Refund - CN ...'`), so this branch was unreachable and
                    every customer refund read as "Paid", indistinguishable from money spent on
                    stock. Derived from what the payment actually settled instead. */}
                {p.direction === 'in'
                  ? 'Received'
                  : ((p.settled ?? []).some((x: any) => x?.source === 'credit_note' || x?.source === 'supplier_credit_note')
                      || /credit note|CN/i.test(String(p.reference ?? ''))
                    ? 'Refund'
                    : 'Paid')}
              </span>
            </td>
            <td className="px-4 py-3 truncate max-w-[180px]" title={p.party_name ?? undefined}>
              {p.party_name
                ? ((p.counterparty_company_id || p.counterparty_contact_id)
                    ? <Link to={`${crmBase}/${p.counterparty_company_id ? 'companies' : 'contacts'}/${p.counterparty_company_id ?? p.counterparty_contact_id}`} className="text-primary hover:underline">{p.party_name}</Link>
                    : p.party_name)
                : '—'}
            </td>
            <td className="px-4 py-3">
              {p.order_id
                ? <Link to={`${financeBase}/orders/${p.order_id}`} className="text-primary hover:underline text-xs">{p.order_number ?? 'open'}</Link>
                : <span className="text-muted-foreground">—</span>}
            </td>
            {/* The ACCOUNT, not the method — the account is what was picked and the method is
                derived from it, so printing the method restated the same fact one step removed. */}
            <td className="px-4 py-3">{p.bank_account_name ?? '—'}</td>
            <td className="px-4 py-3 text-muted-foreground truncate max-w-[200px]" title={p.reference ?? undefined}>
              {p.reference ?? (p.category_id ? categoryName(p.category_id) : '—')}
            </td>
            <td className="px-4 py-3 text-right font-medium">
              {formatMoney(p.amount, p.currency)}
              {p.credit_number && onAccount > 0.005 && (
                <span className="block text-xs font-normal text-muted-foreground">{p.credit_number} · {formatMoney(onAccount, p.currency)} on account</span>
              )}
            </td>
            <td className="px-4 py-3 text-right text-muted-foreground">
              {formatMoney(allocated, p.currency)}
              {/* Name what the money actually settled — an amount alone doesn't say whether
                  this paid an expense, an invoice or sat against an order. */}
              {(p.settled ?? []).length > 0 && (
                <span className="block text-xs font-normal text-muted-foreground/80">
                  {(p.settled ?? []).map((s: any) => s.label).join(' · ')}
                </span>
              )}
            </td>
            <td className="px-4 py-3 text-right"><PaymentReceiptActions paymentId={p.id} direction={p.direction} /></td>
          </tr>
        );
      })}
    </tbody>
  </table>
  </div>
  );
};

/**
 * The issuer of a received document. When we already know them — a CRM company carrying the
 * same ΑΦΜ — the name becomes a link to that record; otherwise it stays plain text and the
 * row's ⋮ menu offers "Add issuer to CRM". The VAT always shows, because for ~2/3 of AADE's
 * documents it is the ONLY identity the feed carries until ΓΕΜΗ resolution fills the name in.
 */
const IssuerCell: React.FC<{ doc: InboundDocument; crmCompanyId?: string }> = ({ doc, crmCompanyId }) => {
  const label = doc.issuer_name ?? '—';
  return (
    <>
      {crmCompanyId ? (
        <Link
          to={`/crm/companies/${crmCompanyId}`}
          className="font-medium text-primary hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {label}
        </Link>
      ) : (
        <div className="font-medium">{label}</div>
      )}
      <div className="text-xs text-muted-foreground font-mono">{doc.issuer_vat ?? ''}</div>
    </>
  );
};

const InboundTable: React.FC<{ rows: InboundDocument[]; financeBase: string; workspaceId: string | null; readOnly: boolean; onChanged: () => void; categories: FinanceCategory[]; categoryName: (id: any) => string; onOpenExpense: (billId: string) => void; links: Record<string, InboundLinkSummary> }> = ({ rows, financeBase, workspaceId, readOnly, onChanged, categories, categoryName, onOpenExpense, links }) => {
  const { toast } = useToast();
  const [localCat, setLocalCat] = React.useState<Record<string, string | null>>({});
  // VAT → CRM company id, so a known issuer's name links straight to their record instead of
  // making the operator go and search for them.
  const [crmByVat, setCrmByVat] = React.useState<Record<string, string>>({});
  const [attachments, setAttachments] = React.useState<Record<string, InboundDocAttachments> | null>({});
  const [attachTick, setAttachTick] = React.useState(0);
  const attachmentsChanged = () => { setAttachTick((t) => t + 1); onChanged(); };

  React.useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    inboundService.attachments(workspaceId)
      .then((a) => { if (live) setAttachments(a); })
      .catch(() => { if (live) setAttachments(null); });
    return () => { live = false; };
  }, [workspaceId, attachTick]);

  React.useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    (async () => {
      const { data } = await supabase
        .from('crm_companies').select('id, vat_number')
        .eq('workspace_id', workspaceId).not('vat_number', 'is', null);
      if (!live) return;
      const map: Record<string, string> = {};
      for (const c of (data ?? []) as { id: string; vat_number: string }[]) {
        const key = String(c.vat_number).replace(/\D/g, '');
        if (key) map[key] = c.id;
      }
      setCrmByVat(map);
    })();
    return () => { live = false; };
  }, [workspaceId, rows.length]);

  /**
   * Every action a received document has, wired ONCE — see [[useInboundDocActions]]. This table
   * and the supplier document table used to spell the props out separately, and the menu gates
   * entries on the handler existing, so the copies drifted and one lost "Add line detail".
   */
  const actions = useInboundDocActions({
    workspaceId,
    rows,
    onChanged,
    crmCompanyIdFor: (d) => (d.issuer_vat ? crmByVat[d.issuer_vat.replace(/\D/g, '')] : undefined),
    // Finance already mounts the payments ledger at page level; delegate rather than open a second.
    onOpenExpense,
    categories,
  });
  const setCategory = async (id: string, categoryId: string | null) => {
    setLocalCat((m) => ({ ...m, [id]: categoryId }));
    try { await inboundService.setCategory(id, categoryId); }
    catch (err: any) { toast({ title: 'Failed to set category', description: err?.message, variant: 'destructive' }); onChanged(); }
  };

  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const { top, nested } = nestDeliveryNotes(rows, links);
  const byId = new Map(rows.map((r) => [r.id, r] as const));

  const renderRow = (d: InboundDocument, isChild: boolean): React.ReactNode => {
          const expandable = !isChild && (hasLinkedDelivery(links[d.id]) || (nested[d.id]?.length ?? 0) > 0);
          const open = expandable && expanded.has(d.id);
          const cat = d.id in localCat ? localCat[d.id] : (d.category_id ?? null);
          const outcomes = inboundOutcomes(d, { ordered: actions.ordered.has(d.id) });
          // Reverse charge: the VAT on a 13.x/14.x is self-accounted and reclaimed in the same
          // return, so it is not owed to this supplier and gross is not what we pay. SQL decides
          // the payable (`_inbound_doc_to_supplier_bill_core`); this only stops the table
          // asserting otherwise.
          const reverseCharged = isReverseCharged(d.doc_type);
          const docNumber = inboundDocumentNumber(d);
          return (
          <React.Fragment key={d.id}>
          <tr
            className={`border-b border-hairline ${d.status === 'dismissed' ? 'opacity-60' : ''} ${isChild ? 'bg-surface-sunken' : ''} ${expandable ? 'cursor-pointer' : ''}`}
            onClick={expandable ? (e) => { if (!isInteractiveClick(e)) toggle(d.id); } : undefined}
          >
            <td className={`py-2 pr-4 ${isChild ? 'pl-10' : 'pl-4'}`}>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                {expandable && (
                  <button
                    type="button"
                    onClick={() => toggle(d.id)}
                    aria-expanded={open}
                    aria-label={open ? 'Collapse linked documents' : 'Expand linked documents'}
                    className="-ml-1 rounded-sm p-0.5 text-muted-foreground hover:bg-surface-sunken hover:text-foreground"
                  >
                    <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
                  </button>
                )}
                {d.issue_date ? formatDate(d.issue_date) : '—'}
              </span>
            </td>
            <td className="px-4 py-3">
              {/* A self-transmitted document has no supplier invoice number: `series` is OUR ΑΦΜ
                  and `aa` a counter we assigned. Printing them gives the operator a number to
                  chase that matches nothing on the supplier's statement. */}
              <div className="text-xs font-medium">{docNumber ?? '—'}</div>
              {d.mark
                ? <div className="text-xs text-muted-foreground font-mono" title={`MARK ${d.mark}`}>{d.mark}</div>
                : null}
              {INBOUND_SOURCE_CHIP[(d.source ?? 'mydata') as InboundSource] && (
                <div className="mt-0.5 text-xs text-muted-foreground"
                     title="The totals and the supplier come from AADE and are not editable; the lines are ours.">
                  {INBOUND_SOURCE_CHIP[(d.source ?? 'mydata') as InboundSource]}
                </div>
              )}
              {d.filing && (
                <div className="mt-0.5 text-xs text-[hsl(var(--accent-text))]" title={d.filing.last_error ?? undefined}>
                  {FILING_STATE_LABEL[d.filing.state]} · {d.filing.received_on_known ? 'received' : 'added'} {daysAgo(d.filing.days_since_received)}
                </div>
              )}
            </td>
            <td className="px-4 py-3">
              <IssuerCell doc={d} crmCompanyId={d.issuer_vat ? crmByVat[d.issuer_vat.replace(/\D/g, '')] : undefined} />
            </td>
            <td className="px-4 py-3"><MydataTypeLabel code={d.doc_type} /></td>
            <td className="px-4 py-3">
              {readOnly
                ? <span className="text-xs text-muted-foreground">{categoryName(cat)}</span>
                : <CategoryCell value={cat} options={categories} onChange={(v) => setCategory(d.id, v)} />}
            </td>
            {/* On a reverse-charged document the NET is what is owed, so it carries the weight
                the Gross column normally has and Gross is the one that steps back. */}
            <td className={`px-4 py-2 text-right ${reverseCharged ? 'font-medium' : 'text-muted-foreground'}`}>
              {formatMoney(d.total_net ?? 0, d.currency)}
            </td>
            {/* No VAT was charged on this purchase, so no VAT is shown. The self-assessed figure
                is named in the tooltip rather than printed as a column value — it belongs to the
                VAT return, where it is declared and reclaimed in the same breath, and printing it
                next to a total is how it gets read as part of the cost. */}
            <td className="px-4 py-3 text-right text-muted-foreground">
              {reverseCharged ? (
                <span
                  className="cursor-help border-b border-dotted border-muted-foreground/40"
                  title={`Reverse charge — the supplier charged no VAT. ${formatMoney(selfAccountedVat(d) ?? 0, d.currency)} of Greek VAT is self-assessed and reclaimed in the same return, so it nets to zero and never moves.`}
                >
                  —
                </span>
              ) : formatMoney(d.total_vat ?? 0, d.currency)}
            </td>
            <td className={`px-4 py-2 text-right ${reverseCharged ? 'text-muted-foreground' : 'font-medium'}`}>
              {formatMoney(invoicedTotal(d), d.currency)}
            </td>
            <td className="px-4 py-3">
              <InboundDetailCell doc={d} link={links[d.id]} readOnly={readOnly} onChanged={onChanged} />
              <InboundAttachCell
                doc={d}
                attachments={attachments === null ? undefined : attachments[d.id] ?? null}
                financeBase={financeBase}
                readOnly={readOnly}
                onChanged={attachmentsChanged}
              />
            </td>
            <td className="px-4 py-3 text-center">
              {outcomes.length > 0
                ? <span className="text-xs">
                    {outcomes.map((o, i) => (
                      <React.Fragment key={o.label}>
                        {i > 0 && <span className="text-muted-foreground/50"> · </span>}
                        <span className={o.tone}>{o.label}</span>
                      </React.Fragment>
                    ))}
                  </span>
                : <span className="text-xs text-muted-foreground/50">—</span>}
            </td>
            <td className="px-4 py-3 text-right">
              {!readOnly && workspaceId && (
                <div className="flex justify-end">{actions.renderActions(d)}</div>
              )}
            </td>
          </tr>
          {open && (nested[d.id] ?? []).map((c) => renderRow(c, true))}
          {open && (
            <tr className="border-b border-hairline bg-surface-sunken">
              <td colSpan={11} className="p-0">
                <InboundLinkedDetailPanel
                  docId={d.id}
                  readOnly={readOnly}
                  onChanged={onChanged}
                  onOpenDocument={(id) => { const r = byId.get(id); if (r) actions.openPreview(r); }}
                />
              </td>
            </tr>
          )}
          </React.Fragment>
          );
  };

  if (rows.length === 0) {
    return (
      <div className="space-y-2 p-8 text-center text-sm text-muted-foreground">
        <p>
          <NoneYet>No documents yet. Two kinds land here once the inbound poller has your AADE credentials:
          what other businesses issue to you on myDATA, and what <strong>you</strong> entered in myAADE
          yourself — foreign supplier invoices, rent, payroll. Then you can turn each into a supplier
          bill or a warehouse intake.</NoneYet>
        </p>
        {/* This tab lists inbound_documents ONLY, but its "Add expense" button creates a
            supplier_bills row — so an expense recorded here does not appear here. A workspace with
            no myDATA feed read "No received documents yet" forever and concluded the expense had
            not saved. Say where it went. */}
        <p className="text-xs">
          Expenses you add yourself are <strong>supplier bills</strong>, not received documents —
          they appear under <Link to={`${financeBase}?tab=ap`} className="text-primary hover:underline">Payables</Link>.
        </p>
      </div>
    );
  }
  return (
    <div className="table-scroll">
    <table className="w-full text-sm">
      <thead className="border-b border-hairline text-xs text-muted-foreground">
        <tr>
          <th className="px-4 py-3 text-left">Date</th>
          <th className="px-4 py-3 text-left">Number</th>
          <th className="px-4 py-3 text-left">Issuer</th>
          <th className="px-4 py-3 text-left">Type</th>
          <th className="px-4 py-3 text-left">Category</th>
          <th className="px-4 py-3 text-right">Net</th>
          <th className="px-4 py-3 text-right">VAT</th>
          {/* "Gross", not "Payable". This renders what the SUPPLIER invoiced (`invoicedTotal`),
              which on a reverse-charged purchase is the net — AADE's totalGrossValue there adds
              VAT we self-assess and is a total nobody will ever pay. It is not reduced by
              anything paid on the supplier_bills row the document became, so a settled document
              showed its whole amount under "Payable" forever. What is still owed lives on the
              bill (its derived amount_due), reachable from the expense this row opens. */}
          <th className="px-4 py-3 text-right">Gross</th>
          <th className="px-4 py-3 text-left">Detail</th>
          <th className="px-4 py-3 text-center">Handled</th>
          <th className="px-4 py-3 text-right"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {top.map((d) => renderRow(d, false))}
      </tbody>
      {/* Every dialog those actions open, mounted once by the hook. */}
      {actions.dialogs}
    </table>
    </div>
  );
};

export default DocumentsPage;
