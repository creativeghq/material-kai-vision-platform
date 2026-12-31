import React from 'react';
import { Link } from 'react-router-dom';
import { Receipt, ChevronDown, ArrowDownLeft, ArrowUpRight, Unlink } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { TabsContent } from '@/components/core/ui/tabs';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatMoney, type PaymentWithAllocation } from '@/modules/finance/services/financeService';
import { PaymentReceiptActions } from '@/modules/finance/components/PaymentReceiptActions';
import { PaymentRowActions } from '@/modules/finance/components/PaymentRowActions';
import { formatDate } from '@/utils/datetime';
import { ordersService, type Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderPaymentsTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    onChanged, toast, financeBase, fin, saving, setSaving, bankAccounts, setPaymentsExpenseId,
    setPayInOpen, payAudit, payAuditFailed, showPayAudit, setShowPayAudit, load, setActiveTab,
    outstanding,
  } = d;
  return (
    <TabsContent value="payments" className="mt-3 space-y-3">
    {/* Attached payments. "No cash has moved" is a real and important answer about an
        order — it is the difference between unpaid and unknown — so the tab states it
        instead of disappearing. */}
    {(!fin || (fin.payments.length === 0 && fin.billPayments.length === 0 && fin.creditApplied.length === 0 && fin.creditBlocks.length === 0)) && (
      <div className="rounded-md border border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
          <span>Payments &amp; expenses</span>
          {/* The order's own settlement, seeded with what is still outstanding — a sale is
              settled by the customer paying us, a purchase by us paying the supplier, and
              the same dialog records both. */}
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setPayInOpen({ amount: outstanding > 0.005 ? outstanding : undefined })}>
            {order.order_type === 'purchase'
              ? <ArrowUpRight className="h-3 w-3 mr-1 text-[hsl(var(--text-failed))]" />
              : <ArrowDownLeft className="h-3 w-3 mr-1 text-foreground" />}
            Record Payment
          </Button>
        </div>
        <p className="px-3 py-2 text-xs text-muted-foreground">
          <NoneYet>No cash has moved on this order yet — nothing received, nothing paid out.</NoneYet>
        </p>
      </div>
    )}
    {fin && (fin.payments.length > 0 || fin.billPayments.length > 0 || fin.creditApplied.length > 0 || fin.creditBlocks.length > 0) && (
      <div className="rounded-md border border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-hairline px-3 py-1 text-xs font-medium text-muted-foreground">
          <span>Payments &amp; expenses</span>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setPayInOpen({ amount: outstanding > 0.005 ? outstanding : undefined })}>
            {order.order_type === 'purchase'
              ? <ArrowUpRight className="h-3 w-3 mr-1 text-[hsl(var(--text-failed))]" />
              : <ArrowDownLeft className="h-3 w-3 mr-1 text-foreground" />}
            Record Payment
          </Button>
        </div>
        {/* Credit re-homed onto this order from an on-account payment — no fresh cash, so
            there is no payment here to edit or delete: the cash row lives on the party, and
            this is one SLICE of it. What the row does offer is the un-apply, which sends
            that slice back to their account. The subtitle names the payment it came off,
            because "Applied from account credit · €328.00" on its own gives the reader no
            way to find the €1,173.00 that is actually sitting in the bank. */}
        {fin.creditApplied.map((c) => (
          <div key={c.allocation_id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            <span className="min-w-0">
              <span className="block truncate">
                Applied from account credit
                {c.counterparty_name && <span className="text-muted-foreground">{c.direction === 'in' ? ' · from ' : ' · to '}<span className="text-foreground/80">{c.counterparty_name}</span></span>}
              </span>
              <span className="text-xs text-muted-foreground">
                {formatDate(c.paid_at)} · {c.direction === 'in' ? 'Payment' : 'Expense'} · account credit
                {c.payment_amount > c.amount + 0.005 && <> · part of {formatMoney(c.payment_amount, c.currency)}</>}
              </span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className={`tabular-nums ${c.direction === 'in' ? 'text-foreground' : 'text-[hsl(var(--text-failed))]'}`}>{formatMoney(c.amount, c.currency)}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                title="Un-apply — the money goes back to their account credit and stays there"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await ordersService.unapplyCreditFromOrder(c.allocation_id);
                    toast({
                      title: 'Credit un-applied',
                      description: `${formatMoney(c.amount, c.currency)} is back on their account and will not be re-applied to this order. Undo it from the note below.`,
                    });
                    await load(order.id);
                    onChanged();
                  } catch (err: unknown) {
                    toast({ title: 'Could not un-apply', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
                  } finally { setSaving(false); }
                }}
              >
                <Unlink className="h-3 w-3" />
              </Button>
            </span>
          </div>
        ))}
        {/* The un-apply is only durable because a block row exists — so the block is shown,
            with its way out. A held-back credit that nothing mentions is money the operator
            cannot explain the absence of. */}
        {fin.creditBlocks.map((b) => (
          <div key={b.id} className="flex items-start justify-between gap-2 border-t border-hairline bg-muted/20 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="min-w-0">
              Held back from this order — the {formatMoney(b.amount, b.currency)} payment of {formatDate(b.paid_at)}
              {b.counterparty_name && <> from <span className="text-foreground/80">{b.counterparty_name}</span></>} stays on account.
            </span>
            <button
              type="button"
              className="shrink-0 underline hover:text-foreground disabled:opacity-40"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await ordersService.allowCreditOnOrder(b.id);
                  toast({ title: 'Re-allowed', description: 'The next recorded payment can place this credit here again.' });
                  await load(order.id);
                  onChanged();
                } catch (err: unknown) {
                  toast({ title: 'Could not re-allow', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
                } finally { setSaving(false); }
              }}
            >
              Re-Allow
            </button>
          </div>
        ))}
        {fin.billPayments.map((p) => (
          <div key={p.allocation_id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block truncate">Paid to {p.payee ?? 'supplier'}</span>
              <span className="text-xs text-muted-foreground">{formatDate(p.paid_at)} · Expense{p.settled_outside ? ' · outside our accounts' : ''}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="tabular-nums text-[hsl(var(--text-failed))]">{formatMoney(p.amount, p.currency)}</span>
              <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                title="Open this expense" aria-label="Open this expense" onClick={() => setPaymentsExpenseId(p.supplier_bill_id)}>
                <Receipt className="h-3 w-3" />
              </Button>
            </span>
          </div>
        ))}
        {fin.payments.map((p) => {
          const acctName = p.bank_account_id ? bankAccounts.find((a) => a.id === p.bank_account_id)?.name : null;
          // Who the cash moved between: money-in came FROM the customer, money-out went TO the supplier.
          const who = p.counterparty_name;
          return (
          <div key={p.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5 text-sm first:border-t-0">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block truncate">
                {p.reference || <span className="text-muted-foreground italic">No reason</span>}
                {who
                  ? <span className="text-muted-foreground">{p.direction === 'in' ? ' · from ' : ' · to '}<span className="text-foreground/80">{who}</span></span>
                  : (p.direction === 'out' && <span className="text-muted-foreground italic"> · to (no supplier set)</span>)}
              </span>
              {/* Account only — the method is derived from it, so printing both said
                  "Postbank BG · Bank Payment" and taught the reader nothing twice. */}
              <span className="text-xs text-muted-foreground">{formatDate(p.paid_at)} · {p.direction === 'in' ? 'Payment' : 'Expense'}{acctName ? ` · ${acctName}` : p.settled_outside ? ' · outside our accounts' : ''}</span>
              {/*
                * What the cash actually settled. An expense opens its settlement ledger —
                * the Expenses tab beside this one lists the same bill, and the two used to
                * be unconnectable: cash that named no cost, next to a cost that named no
                * cash.
                */}
              <span className="block text-xs text-muted-foreground">
                {p.settles.length === 0
                  ? (p.settled_on_order > 0.005
                    ? <span className="italic">against this order · no expense document</span>
                    : <span className="italic">not allocated to anything</span>)
                  : (
                    <>
                      settles{' '}
                      {p.settles.map((s, i) => (
                        <React.Fragment key={s.allocation_id}>
                          {i > 0 && ', '}
                          {s.kind === 'expense' ? (
                            <button type="button" className="underline hover:text-foreground" onClick={() => setPaymentsExpenseId(s.target_id)}>
                              {s.label}
                            </button>
                          ) : s.kind === 'invoice' ? (
                            <button type="button" className="underline hover:text-foreground" onClick={() => setActiveTab('invoices')}>
                              {s.label}
                            </button>
                          ) : (
                            <Link className="underline hover:text-foreground" to={`${financeBase}/orders/${s.target_id}`}>{s.label}</Link>
                          )}
                          {Math.abs(s.amount - Number(p.amount)) > 0.005 && <> ({formatMoney(s.amount, p.currency)})</>}
                        </React.Fragment>
                      ))}
                    </>
                  )}
              </span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className={`tabular-nums ${p.direction === 'in' ? 'text-foreground' : 'text-[hsl(var(--text-failed))]'}`}>{formatMoney(Number(p.amount), p.currency)}</span>
              {/* Payment receipt (απόδειξη είσπραξης) — proof of money received, NOT a tax doc,
                  never sent to myDATA. Email it / copy a link / download the PDF. */}
              <PaymentReceiptActions paymentId={p.id} direction={p.direction} className="border-r border-hairline pr-1.5 mr-0.5" />
              {/* Edit (modal) + Greek-law-correct delete/return — the SAME component used on the
                  party payments list, so editing a payment looks identical everywhere. */}
              <PaymentRowActions
                payment={{ ...p, workspace_id: order.workspace_id, allocations: [] } as unknown as PaymentWithAllocation}
                workspaceId={order.workspace_id}
                onChanged={() => { void load(order.id); onChanged(); }}
              />
            </span>
          </div>
          );
        })}
      </div>
    )}

    {/* Audit trail of payment edits/deletes (finance-manager-readable). Collapsed by default. */}
    {payAuditFailed && (
      <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary">
        Payment history unavailable — the audit log could not be read. This is <strong>not</strong> a statement that nothing was edited.
      </div>
    )}
    {payAudit.length > 0 && (
      <div className="rounded-md border border-hairline">
        <button type="button" className="flex w-full items-center justify-between px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setShowPayAudit((v) => !v)}>
          <span>Payment history ({payAudit.length})</span>
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showPayAudit ? 'rotate-180' : ''}`} />
        </button>
        {showPayAudit && payAudit.map((a) => {
          const oldAmt = Number(a.old_row?.amount); const newAmt = a.new_row ? Number(a.new_row.amount) : null;
          const dir = (a.new_row?.direction ?? a.old_row?.direction) === 'in' ? 'In' : 'Out';
          return (
            <div key={a.id} className="border-t border-hairline px-3 py-1.5 text-xs text-muted-foreground">
              <span className={a.action === 'delete' ? 'text-[hsl(var(--text-failed))] font-medium' : 'text-primary font-medium'}>{a.action === 'delete' ? 'Deleted' : 'Edited'}</span>
              {' '}{dir} ·{' '}
              {a.action === 'update' && newAmt != null && oldAmt !== newAmt
                ? <>{formatMoney(oldAmt, order.currency)} → {formatMoney(newAmt, order.currency)}</>
                : formatMoney(oldAmt, order.currency)}
              {' '}· {formatDate(a.changed_at, { withTime: true })}
            </div>
          );
        })}
      </div>
    )}

    <p className="text-xs text-muted-foreground">
      Payments / Expenses above are real cash on this order (money received from the customer / paid out). Marking a line
      delivered records picking progress and auto-advances the status — it does <strong>not</strong> move warehouse stock.
      Stock moves when the goods get their fiscal document: issue the invoice, or a Δελτίο Αποστολής from the Dispatch board.
    </p>

      </TabsContent>
  );
};
