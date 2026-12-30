import React, { createContext, lazy, Suspense, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, FileInput, FileText, Loader2, MoreHorizontal, PackagePlus, ReceiptText, ShoppingCart, Wallet } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { inboundService } from '@/modules/finance/services/inboundService';
import { financeService } from '@/modules/finance/services/financeService';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { VAT_CATEGORIES } from '@/modules/finance/vatVocabulary';
import { describeIngest } from '@/modules/finance/components/useSupplierInvoiceUpload';
import { INBOX_DOCUMENT_KIND_LABELS } from '@/modules/messaging/inboxDocumentKinds';
import { mailRulesApi, type MailDocumentContext } from '@/services/mailRulesApi';
import type { InboxAttachmentDocument } from '@/services/inboxApi';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { Button } from '@/components/core/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { NewOrderDialog, type CustomerOption } from '@/modules/quotes/components/NewOrderDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { documentOrderLines, documentSplit } from '../documentPrefill';

const NewOrderModal = lazy(() => import('@/modules/finance/components/orders/NewOrderModal').then((m) => ({ default: m.NewOrderModal })));
const RecordPaymentDialog = lazy(() => import('@/modules/finance/components/RecordPaymentDialog').then((m) => ({ default: m.RecordPaymentDialog })));
const ExpensePaymentsDialog = lazy(() => import('@/modules/finance/components/ExpensePaymentsDialog').then((m) => ({ default: m.ExpensePaymentsDialog })));

export interface AttachmentActionScope {
  workspaceId: string; customer: CustomerOption | null; subject: string | null;
  /** The Inbox conversation, so an order remembers where it came from. Absent for Gmail. */
  threadId?: string | null;
  senderEmail?: string | null;
}

const Scope = createContext<AttachmentActionScope | null>(null);
export const AttachmentActionsProvider = Scope.Provider;

async function fetchAsFile(href: string, name: string, type: string): Promise<File> {
  const res = await fetch(href);
  if (!res.ok) throw new Error(`The file could not be read (${res.status})`);
  return new File([await res.blob()], name, { type: type || res.headers.get('content-type') || 'application/octet-stream' });
}

const vatCodeFor = (pct: number | null) => VAT_CATEGORIES.find((v) => v.pct === pct)?.code;

export interface DocumentActionsInput {
  href?: string | null;
  name: string;
  contentType?: string | null;
  loadFile?: () => Promise<File>;
  inboxMessageId?: string;
  document?: InboxAttachmentDocument | null;
}

/** What can be done with a document someone sent. One implementation behind the file menu and the document card. */
export function useDocumentActions({ href, name, contentType, loadFile, inboxMessageId, document: doc }: DocumentActionsInput) {
  const scope = useContext(Scope);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { canOperateFinance } = usePermissions();
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [order, setOrder] = useState<{ type: 'sales' | 'purchase'; categories: FinanceCategory[] } | null>(null);
  const [expenseFile, setExpenseFile] = useState<File | null>(null);
  const [expense, setExpense] = useState<{ thenPay: boolean } | null>(null);
  const [payBill, setPayBill] = useState<string | null>(null);
  const [ledgerBill, setLedgerBill] = useState<string | null>(null);
  const [context, setContext] = useState<MailDocumentContext | null>(null);
  const [loading, setLoading] = useState(false);
  const ready = useRef<{ key: string; ctx: Promise<MailDocumentContext> } | null>(null);

  const workspaceId = scope?.workspaceId ?? null;
  const read = doc?.status === 'ok' ? doc : null;
  const key = `${workspaceId}|${read?.issuer_vat ?? ''}|${read?.issuer ?? ''}|${read?.document_number ?? ''}|${scope?.senderEmail ?? ''}|${scope?.threadId ?? ''}`;

  /** What the books already hold about this document. A failed lookup throws: booking blind is how a cost lands twice. */
  const loadContext = useCallback(async (fresh = false): Promise<MailDocumentContext | null> => {
    if (!workspaceId) return null;
    if (fresh || ready.current?.key !== key) {
      ready.current = { key, ctx: mailRulesApi.documentContext(workspaceId, read, scope?.senderEmail ?? null, scope?.threadId ?? null) };
    }
    const mine = ready.current!;
    try {
      const ctx = await mine.ctx;
      setContext(ctx);
      return ctx;
    } catch (e) {
      if (ready.current === mine) ready.current = null;
      throw e;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const refresh = () => { void loadContext(true).catch(() => undefined); };

  const getFile = async () => (loadFile ? loadFile() : href ? fetchAsFile(href, name, contentType ?? '') : null);
  const baseName = name.replace(/\.[^.]+$/, '');
  const label = read?.kind ? INBOX_DOCUMENT_KIND_LABELS[read.kind] : null;
  const money = typeof read?.total === 'number' ? formatMoney(read.total, read.currency ?? 'EUR') : null;

  const run = async (title: string, fn: () => Promise<void>) => {
    setLoading(true);
    try { await fn(); } catch (e) {
      toast({ title, description: (e as Error).message, variant: 'destructive' });
    } finally { setLoading(false); }
  };

  /** The bill for this document, when the books have one or can make it from the myDATA copy. */
  const existingBill = async (ctx: MailDocumentContext | null): Promise<string | null> => {
    if (ctx?.bill) return ctx.bill.id;
    if (ctx?.inbound?.created_supplier_bill_id) return ctx.inbound.created_supplier_bill_id;
    if (ctx?.inbound?.status !== 'new') return null;
    const id = await inboundService.toSupplierBill(ctx.inbound.id);
    toast({ title: 'Booked from its myDATA document', description: 'The same document had already arrived through myDATA, so that one was used instead of a second copy.' });
    return id;
  };

  const book = (thenPay: boolean) => run('Could not open the document', async () => {
    const billId = await existingBill(await loadContext());
    if (billId) {
      const bill = thenPay ? await financeService.getPayableExpense(billId) : null;
      if (bill && Number(bill.amount_due) > 0.005) setPayBill(billId);
      else setLedgerBill(billId);
      refresh();
      return;
    }
    setExpenseFile(await getFile());
    setExpense({ thenPay });
  });

  const createOrder = (type: 'sales' | 'purchase') => run('Could not start the order', async () => {
    await loadContext();
    setOrder({ type, categories: await financeCategoriesService.list(workspaceId!) });
  });

  const fileAsSupplierDocument = () => run('Could not file the document', async () => {
    if (!scope) return;
    if (inboxMessageId) {
      toast(describeIngest(await inboundService.ingestSupplierDocument({ workspaceId: scope.workspaceId, inboxMessageId, attachmentName: name })));
      return;
    }
    const file = await getFile();
    if (!file) throw new Error('The file could not be read');
    toast(describeIngest(await inboundService.ingestSupplierDocument({ workspaceId: scope.workspaceId, file })));
  });

  const download = () => run('Could not download', async () => {
    const file = await getFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = window.document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });

  const orderLines = useMemo(() => (read ? documentOrderLines(read) : []).map(({ vat_percent, ...l }) => {
    const code = vatCodeFor(vat_percent);
    return { ...l, ...(code ? { vat_code: code } : {}) };
  }), [read]);

  const onOrderCreated = async (orderId: string) => {
    const wasPurchase = order?.type === 'purchase';
    setOrder(null);
    toast({ title: 'Order created' });
    const problems: string[] = [];
    if (scope?.threadId) {
      const { error } = await supabase.from('orders').update({ source_thread_id: scope.threadId }).eq('id', orderId).is('source_thread_id', null);
      if (error) problems.push(error.message);
    }
    if (wasPurchase && context?.bill) {
      await financeService.setSupplierBillOrder(context.bill.id, orderId).catch((e: Error) => { problems.push(e.message); });
    }
    if (problems.length) toast({ title: 'The order is saved, its links are not', description: problems.join(' '), variant: 'destructive' });
    refresh();
  };

  const split = read ? documentSplit(read) : null;
  const description = read && label
    ? `${label}${read.document_number ? ` ${read.document_number}` : ''}${read.issuer ? ` from ${read.issuer}` : ''}`
      + (split || !money ? '' : ` — total on document ${money} (gross, VAT not split)`)
    : baseName;
  const supplier = context?.company
    ? { companyId: context.company.id, name: context.company.name }
    : read?.issuer ? { name: read.issuer } : undefined;
  const orderNotes = [
    label && `From ${label.toLowerCase()}${read?.document_number ? ` ${read.document_number}` : ''}`,
    scope?.subject && `Email: ${scope.subject}`,
  ].filter(Boolean).join(' · ') || baseName;

  const dialogs = scope && (
    <>
      {quoteOpen && (
        <NewOrderDialog
          open
          onOpenChange={setQuoteOpen}
          workspaceId={scope.workspaceId}
          initialCustomer={scope.customer}
          initialName={scope.subject ? `${scope.subject} — ${baseName}` : baseName}
          onCreated={(quoteId) => { setQuoteOpen(false); navigate(`/quotes/${quoteId}`); }}
        />
      )}
      {expense && (
        <NewExpenseDialog
          workspaceId={scope.workspaceId}
          open
          onOpenChange={(v) => { if (!v) setExpense(null); }}
          prefill={{
            description,
            receiptFile: expenseFile,
            receiptRead: !!split,
            supplier,
            amount: split?.net,
            vatAmount: split?.vat,
            reference: read?.document_number,
            currency: read?.currency,
            issuedAt: read?.document_date,
            dueAt: read?.due_date,
            paidNow: expense.thenPay ? false : read ? read.is_paid === true : undefined,
            bankDetails: read?.bank ? {
              bank: read.bank,
              source: 'inbox_attachment',
              sourceRef: { message_id: inboxMessageId ?? null, thread_id: scope.threadId ?? null, attachment_name: name },
              documentLabel: `${description} · from an Inbox attachment`,
              issuerName: read.issuer,
              confidence: read.confidence,
            } : undefined,
          }}
          onCreated={(result) => {
            const pay = expense.thenPay;
            setExpense(null);
            if (pay && result?.billId && !result.paymentId) setPayBill(result.billId);
            refresh();
          }}
        />
      )}
      <Suspense fallback={null}>
        {order && (
          <NewOrderModal
            workspaceId={scope.workspaceId}
            lockedCompanyId={context?.company?.id}
            lockedContactId={order.type === 'sales' && !context?.company && scope.customer?.type === 'contact' ? scope.customer.id : undefined}
            preset={{ orderType: order.type, draft: false }}
            prefill={{ currency: read?.currency, lines: orderLines, notes: orderNotes }}
            categories={order.categories}
            open
            onOpenChange={(v) => { if (!v) setOrder(null); }}
            onCreated={(id) => { void onOrderCreated(id); }}
          />
        )}
        {payBill && (
          <RecordPaymentDialog
            workspaceId={scope.workspaceId}
            presetExpenseId={payBill}
            initialIntent="send"
            open
            onOpenChange={(v) => { if (!v) setPayBill(null); }}
            onSaved={() => { setPayBill(null); refresh(); }}
          />
        )}
        {ledgerBill && (
          <ExpensePaymentsDialog
            workspaceId={scope.workspaceId}
            expenseId={ledgerBill}
            open
            onOpenChange={(v) => { if (!v) setLedgerBill(null); }}
            onChanged={refresh}
          />
        )}
      </Suspense>
    </>
  );

  return {
    scope, context, loadContext, loading, canFinance: canOperateFinance, dialogs,
    createOrder, createQuote: () => setQuoteOpen(true), addExpense: () => book(false), pay: () => book(true),
    openBill: setLedgerBill, fileAsSupplierDocument, download,
  };
}

export const DocumentActionItems: React.FC<{ a: ReturnType<typeof useDocumentActions>; kind?: InboxAttachmentDocument['kind'] }> = ({ a, kind }) => {
  const buy = <DropdownMenuItem key="buy" onSelect={() => { void a.createOrder('purchase'); }}><PackagePlus className="w-3.5 h-3.5 mr-2" />Create a purchase order</DropdownMenuItem>;
  const sell = <DropdownMenuItem key="sell" onSelect={() => { void a.createOrder('sales'); }}><ShoppingCart className="w-3.5 h-3.5 mr-2" />Create a sales order</DropdownMenuItem>;
  return (
    <>
      {a.canFinance && (kind === 'purchase_order' ? [sell, buy] : [buy, sell])}
      <DropdownMenuItem onSelect={a.createQuote}><FileText className="w-3.5 h-3.5 mr-2" />Create a quote</DropdownMenuItem>
      {a.canFinance && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => { void a.addExpense(); }}><ReceiptText className="w-3.5 h-3.5 mr-2" />Add as expense</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { void a.pay(); }}><Wallet className="w-3.5 h-3.5 mr-2" />Pay this invoice</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { void a.fileAsSupplierDocument(); }}><FileInput className="w-3.5 h-3.5 mr-2" />File in supplier documents</DropdownMenuItem>
        </>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { void a.download(); }}><Download className="w-3.5 h-3.5 mr-2" />Download</DropdownMenuItem>
    </>
  );
};

/** The menu on every file in a conversation. */
export const AttachmentActionsMenu: React.FC<DocumentActionsInput & { className?: string }> = ({ className, ...input }) => {
  const a = useDocumentActions(input);
  const { scope } = a;
  if (!scope) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={className ?? 'h-6 w-6'} title="Actions for this file" aria-label={`Actions for ${input.name}`}>
            {a.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MoreHorizontal className="w-3.5 h-3.5" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DocumentActionItems a={a} kind={input.document?.kind} />
        </DropdownMenuContent>
      </DropdownMenu>
      {a.dialogs}
    </>
  );
};
