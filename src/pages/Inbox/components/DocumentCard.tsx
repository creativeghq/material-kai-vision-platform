import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, MoreHorizontal, PackagePlus, ReceiptText, ShoppingCart, Wallet } from 'lucide-react';
import { INBOX_DOCUMENT_KIND_LABELS, INBOX_DOCUMENT_KIND_LOW_CONFIDENCE, INBOX_DOCUMENT_KINDS_BOOKABLE_AS_EXPENSE } from '@/modules/messaging/inboxDocumentKinds';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { unitLabel } from '@/lib/units';
import { countryName } from '@/lib/vatCountries';
import { formatMoney } from '@/utils/decimal';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { documentSplit, isCardDocument, orderTypeFor } from '../documentPrefill';
import { DocumentActionItems, useDocumentActions, type DocumentActionsInput } from './AttachmentActions';

const LINES_SHOWN = 4;
const ORDERABLE = ['quote', 'order_confirmation', 'purchase_order', 'invoice'];

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <div className="text-[11px] text-muted-foreground">{label}</div>
    <div className="text-sm font-medium truncate">{children}</div>
  </div>
);

/** A quote, invoice or order somebody sent, laid out in the conversation with what to do about it. */
export const DocumentCard: React.FC<DocumentActionsInput & { onOpen?: () => void }> = ({ onOpen, ...input }) => {
  const d = input.document;
  const a = useDocumentActions(input);
  const { loadContext } = a;
  const [allLines, setAllLines] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const finance = !!a.scope && a.canFinance;
  useEffect(() => {
    if (!finance) return;
    let live = true;
    loadContext().then(() => { if (live) setCheckFailed(false); }, () => { if (live) setCheckFailed(true); });
    return () => { live = false; };
  }, [finance, loadContext]);
  if (!a.scope || !isCardDocument(d)) return null;

  const ctx = a.context;
  const currency = d.currency ?? 'EUR';
  const split = documentSplit(d);
  const lines = d.lines ?? [];
  const unsure = typeof d.confidence === 'number' && d.confidence < INBOX_DOCUMENT_KIND_LOW_CONFIDENCE;
  const bookable = INBOX_DOCUMENT_KINDS_BOOKABLE_AS_EXPENSE.includes(d.kind);
  const payable = d.kind === 'invoice' && !d.is_paid;
  const orderType = orderTypeFor(d.kind);
  const orderable = !ctx?.order && ORDERABLE.includes(d.kind);
  const settled = !!ctx?.bill && Number(ctx.bill.amount_due) <= 0.005;
  const status = settled || d.is_paid ? { tone: 'success' as const, text: 'Paid' }
    : !payable ? null
    : d.due_date && d.due_date < todayLocalISO() ? { tone: 'error' as const, text: 'Overdue' }
    : { tone: 'warning' as const, text: 'Not Paid' };
  const country = countryName(ctx?.company?.country_code ?? d.issuer_country);

  return (
    <Card className="max-w-2xl overflow-hidden">
      <div className="p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground">{INBOX_DOCUMENT_KIND_LABELS[d.kind]}{d.document_number ? ` ${d.document_number}` : ''}</div>
            <div className="text-base font-semibold truncate" title={d.issuer}>
              {ctx?.company
                ? <Link to={`/crm/companies/${ctx.company.id}`} className="hover:underline">{d.issuer ?? ctx.company.name}</Link>
                : d.issuer ?? input.name}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {unsure && <Badge variant="warning" title={d.reason}>Check the details</Badge>}
            {status && <Badge variant={status.tone}>{status.text}</Badge>}
          </div>
        </div>
        {typeof d.total === 'number' && <div className="text-2xl font-semibold tabular-nums">{formatMoney(d.total, currency)}</div>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2">
          {d.document_date && <Fact label="Date">{formatDate(d.document_date)}</Fact>}
          {d.due_date && <Fact label="Due">{formatDate(d.due_date)}</Fact>}
          {d.valid_until && <Fact label="Valid Until">{formatDate(d.valid_until)}</Fact>}
          {d.recipient && <Fact label="Billed To">{d.recipient}</Fact>}
          {country && <Fact label="Country">{country}</Fact>}
          {d.issuer_vat && <Fact label="VAT Number">{d.issuer_vat}</Fact>}
          {d.payment_method && <Fact label="Payment">{d.payment_method}</Fact>}
          {d.bank?.iban && <Fact label="Bank Account">{`IBAN ending ${d.bank.iban.slice(-4)}`}</Fact>}
        </div>
      </div>

      {lines.length > 0 && (
        <div className="border-t border-hairline px-4 py-2 text-sm">
          {(allLines ? lines : lines.slice(0, LINES_SHOWN)).map((l, i) => (
            <div key={i} className="flex items-baseline gap-3 py-1">
              <span className="min-w-0 flex-1 truncate" title={l.description}>{l.description}</span>
              {typeof l.quantity === 'number' && <span className="text-xs text-muted-foreground tabular-nums shrink-0">{l.quantity}{l.unit ? ` ${unitLabel(l.unit)}` : ''}</span>}
              <span className="tabular-nums shrink-0">
                {typeof l.net_amount === 'number' ? formatMoney(l.net_amount, currency) : typeof l.unit_price === 'number' ? `${formatMoney(l.unit_price, currency)} each` : '—'}
              </span>
            </div>
          ))}
          {lines.length > LINES_SHOWN && (
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAllLines((v) => !v)}>
              {allLines ? 'Show Fewer Lines' : `Show All ${lines.length} Lines`}
            </Button>
          )}
        </div>
      )}
      {split && (
        <div className="border-t border-hairline px-4 py-2 text-sm text-muted-foreground space-y-0.5">
          <div className="flex justify-between"><span>Net</span><span className="tabular-nums">{formatMoney(split.net, currency)}</span></div>
          <div className="flex justify-between"><span>VAT</span><span className="tabular-nums">{formatMoney(split.vat, currency)}</span></div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-hairline bg-surface-sunken px-4 py-2.5">
        {finance && payable && !settled && (
          <Button size="sm" onClick={() => { void a.pay(); }} disabled={a.loading}><Wallet className="w-3.5 h-3.5 mr-1.5" />Pay</Button>
        )}
        {finance && bookable && !ctx?.bill && (
          <Button size="sm" variant="secondary" onClick={() => { void a.addExpense(); }} disabled={a.loading}><ReceiptText className="w-3.5 h-3.5 mr-1.5" />Add as Expense</Button>
        )}
        {finance && orderable && (
          <Button size="sm" variant={bookable ? 'outline' : 'default'} onClick={() => { void a.createOrder(orderType); }} disabled={a.loading}>
            {orderType === 'sales' ? <ShoppingCart className="w-3.5 h-3.5 mr-1.5" /> : <PackagePlus className="w-3.5 h-3.5 mr-1.5" />}Create Order
          </Button>
        )}
        {onOpen && !a.scope && <Button size="sm" variant="outline" onClick={onOpen}>Open File</Button>}
        {a.scope && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="h-8 w-8" title="More actions" aria-label="More actions">
                {a.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoreHorizontal className="w-4 h-4" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {onOpen && <DropdownMenuItem onSelect={onOpen}>Open File</DropdownMenuItem>}
              <DocumentActionItems a={a} kind={d.kind} /></DropdownMenuContent>
          </DropdownMenu>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          {ctx?.bill && <button type="button" className="hover:text-foreground hover:underline" onClick={() => a.openBill(ctx.bill!.id)}>In Your Expenses</button>}
          {!ctx?.bill && ctx?.inbound?.status === 'new' && <span>Also received through myDATA</span>}
          {ctx?.order && <Link to={`/finance/orders/${ctx.order.id}`} className="hover:text-foreground hover:underline">Order {ctx.order.order_number ?? ''}</Link>}
          {checkFailed && <span>Could not check your books</span>}
        </div>
      </div>
      {a.dialogs}
    </Card>
  );
};
