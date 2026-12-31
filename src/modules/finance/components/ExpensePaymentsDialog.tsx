/**
 * The expense side of the payment ↔ expense link: everything paid against ONE expense, plus the
 * two ways to add to it —
 *   • Attach a payment that was already recorded (money went out earlier, unallocated).
 *   • Record a new payment for it — the SAME RecordPaymentDialog used everywhere else, opened with
 *     this expense preset. There is deliberately no bespoke "pay this bill" form here.
 */
import React, { useId, useCallback, useEffect, useState } from 'react';
import { HubCellEmpty } from '@/components/core/hub';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Loader2, Link2, Unlink, Inbox as InboxIcon } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  financeService, formatMoney,
  type PayableExpense, type ExpenseSettlement, type AttachablePayment,
} from '@/modules/finance/services/financeService';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { parseDecimal } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';

export const ExpensePaymentsDialog: React.FC<{
  workspaceId: string;
  /** The expense to show. Pass the row you already have — it is re-read on every change. */
  expenseId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Fired whenever something settled, so the calling list can refresh. */
  onChanged?: () => void;
}> = ({ workspaceId, expenseId, open, onOpenChange, onChanged }) => {
  const uid = useId();
  const { toast } = useToast();
  const [expense, setExpense] = useState<PayableExpense | null>(null);
  const [settlements, setSettlements] = useState<ExpenseSettlement[]>([]);
  /** Detach is destructive to the books — hold the row until it's confirmed. */
  const [detaching, setDetaching] = useState<ExpenseSettlement | null>(null);
  const [attachable, setAttachable] = useState<AttachablePayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [pickedPaymentId, setPickedPaymentId] = useState('');
  const [attachAmount, setAttachAmount] = useState('');

  const load = useCallback(async () => {
    if (!expenseId) return;
    setLoading(true);
    try {
      // `getPayableExpense` returns the enriched shape (payee + Inbox origin) whether or not the
      // expense is still open, so paying it in full doesn't blank the dialog.
      const [row, paid] = await Promise.all([
        financeService.getPayableExpense(expenseId),
        financeService.listExpenseSettlements(expenseId),
      ]);
      setExpense(row);
      setSettlements(paid);
      setPickedPaymentId('');
      setAttachAmount('');
    } catch (err: any) {
      toast({ title: 'Could not load payments', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [expenseId, workspaceId, toast]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  // Candidates to attach: money-out payments with room left, in the expense's currency.
  useEffect(() => {
    if (!open || !expense) { setAttachable([]); return; }
    let live = true;
    (async () => {
      const rows = await financeService.listAttachablePayments(workspaceId, {
        currency: expense.currency,
        companyId: expense.supplier_company_id,
        contactId: expense.supplier_contact_id,
      }).catch(() => [] as AttachablePayment[]);
      if (live) setAttachable(rows);
    })();
    return () => { live = false; };
  }, [open, workspaceId, expense]);

  const picked = attachable.find((p) => p.id === pickedPaymentId) ?? null;

  const pickPayment = (id: string) => {
    setPickedPaymentId(id);
    const p = attachable.find((x) => x.id === id);
    if (p && expense) setAttachAmount(String(Math.min(p.unallocated, expense.amount_due)));
  };

  const attach = async () => {
    if (!expense || !picked) return;
    const amt = parseDecimal(attachAmount);
    if (amt == null || amt <= 0) { toast({ title: 'Enter an amount to attach', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      await financeService.attachPaymentToExpense({ paymentId: picked.id, supplierBillId: expense.id, amount: amt });
      toast({ title: 'Payment attached', description: `${formatMoney(amt, expense.currency)} now settles this expense.` });
      await load(); onChanged?.();
    } catch (err: any) {
      toast({ title: 'Could not attach', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const detach = async () => {
    if (!detaching) return;
    setBusy(true);
    try {
      await financeService.detachPaymentFromExpense(detaching.allocation_id);
      toast({ title: 'Payment detached', description: 'The payment is unallocated again — the expense is owed once more.' });
      setDetaching(null);
      await load(); onChanged?.();
    } catch (err: any) {
      toast({ title: 'Could not detach', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Payments on This Expense</DialogTitle>
            <DialogDescription>
              {expense
                ? <>{expense.supplier_bill_number ?? 'Expense'}{expense.party_name ? ` · ${expense.party_name}` : ''} — {formatMoney(expense.total, expense.currency)} total, {formatMoney(expense.amount_due, expense.currency)} still due.</>
                : 'Everything paid against this expense.'}
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : !expense ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Expense not found.</p>
          ) : (
            <div className="space-y-4">
              {/* Where this expense came from — the myDATA document in the Inbox. */}
              {expense.inbox && (
                <div className="flex items-start gap-2 rounded-md border border-hairline bg-muted/30 px-3 py-2 text-xs">
                  <InboxIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div>
                    <div className="font-medium">From the Inbox — {expense.inbox.issuer_name ?? expense.inbox.issuer_vat ?? 'received document'}</div>
                    <div className="text-muted-foreground">
                      {expense.inbox.series ?? ''}{expense.inbox.aa ? ` ${expense.inbox.aa}` : ''}
                      {expense.inbox.issue_date ? ` · ${formatDate(expense.inbox.issue_date)}` : ''}
                      <span className="ml-1 font-mono">MARK {expense.inbox.mark}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Attached payments */}
              <div className="rounded-md border border-hairline">
                <div className="border-b border-hairline px-3 py-2 text-xs font-semibold">
                  Paid so far — {formatMoney(expense.amount_paid, expense.currency)} of {formatMoney(expense.total, expense.currency)}
                </div>
                {settlements.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    Nothing paid against this expense yet.
                  </p>
                ) : (
                  <div className="table-scroll">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-surface-sunken text-xs font-semibold text-muted-foreground">
                      <tr className="border-b border-hairline">
                        <th className="px-3 py-1.5 text-left">Date</th>
                        <th className="px-3 py-1.5 text-left">How</th>
                        <th className="hidden px-3 py-1.5 text-left sm:table-cell">Reference</th>
                        <th className="px-3 py-1.5 text-right">Amount</th>
                        <th className="px-3 py-1.5"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {settlements.map((s) => (
                        <tr key={s.allocation_id} className="border-b border-hairline last:border-0">
                          <td className="px-3 py-1.5 whitespace-nowrap">{s.occurred_at ? formatDate(s.occurred_at) : <HubCellEmpty />}</td>
                          <td className="px-3 py-1.5 text-xs text-muted-foreground">
                            {/* The account the money left from — not the method, which is only
                                a restatement of the account's kind. */}
                            {s.source === 'payment'
                              ? (s.bank_account_name ?? <HubCellEmpty />)
                              : <span className="text-primary">Credit note</span>}
                          </td>
                          <td className="hidden px-3 py-1.5 text-xs text-muted-foreground sm:table-cell">
                            {s.document_number ?? s.reference ?? <HubCellEmpty />}
                          </td>
                          <td className="px-3 py-1.5 text-right font-medium tabular-nums whitespace-nowrap">{formatMoney(s.amount, s.currency)}</td>
                          <td className="px-3 py-1.5 text-right">
                            {/* Credit-note rows aren't detachable here — the credit note owns that
                                allocation, so unpicking it means voiding the note, not the link. */}
                            {s.source === 'payment' ? (
                              <Button
                                size="sm" variant="ghost" disabled={busy}
                                className="h-7 px-2 text-muted-foreground hover:text-destructive"
                                title="Detach — the payment stays recorded but stops settling this expense"
                                onClick={() => setDetaching(s)}
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </div>

              {/* Attach an already-recorded payment */}
              {expense.amount_due > 0 && (
                <div className="space-y-2 rounded-md border border-hairline p-3">
                  <div className="text-xs font-semibold">Attach a payment you already recorded</div>
                  {attachable.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <NoneYet>No unallocated money-out payments in {expense.currency}. Use “Record a payment” below to book a new one.</NoneYet>
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_9rem]">
                        <div className="space-y-1">
                          <Label htmlFor={`${uid}-picked-payment-id`} className="text-xs">Payment</Label>
                          <Select value={pickedPaymentId} onValueChange={pickPayment}>
                            <SelectTrigger id={`${uid}-picked-payment-id`}><SelectValue placeholder="Pick a recorded payment…" /></SelectTrigger>
                            <SelectContent>
                              {attachable.map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                  {formatDate(p.paid_at)}
                                  {p.party_name ? ` · ${p.party_name}` : ''}
                                  {p.reference ? ` · ${p.reference}` : ''}
                                  {` — ${formatMoney(p.unallocated, p.currency)} free`}
                                  {p.allocated > 0 ? ` of ${formatMoney(p.amount, p.currency)}` : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`${uid}-attach-amount`} className="text-xs">Amount</Label>
                          <Input id={`${uid}-attach-amount`} type="text" inputMode="decimal" value={attachAmount} onChange={(e) => setAttachAmount(e.target.value)} />
                        </div>
                      </div>
                      {picked && (
                        <p className="text-xs text-muted-foreground">
                          Settles up to {formatMoney(Math.min(picked.unallocated, expense.amount_due), expense.currency)} —
                          the payment has {formatMoney(picked.unallocated, picked.currency)} unallocated and this expense has {formatMoney(expense.amount_due, expense.currency)} due.
                        </p>
                      )}
                      <Button size="sm" onClick={attach} disabled={busy || !picked}>
                        {busy ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Link2 className="mr-2 h-3.5 w-3.5" />}
                        Attach
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Close</Button>
            {expense && expense.amount_due > 0 && (
              <Button onClick={() => setPayOpen(true)} disabled={busy}>Record a Payment</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New money-out payment for this expense — the platform's one Record Payment form, with
          this expense preset, so there is a single settlement path and a single form to learn. */}
      {expense && (
        <RecordPaymentDialog
          workspaceId={workspaceId}
          presetExpenseId={expense.id}
          open={payOpen}
          onOpenChange={setPayOpen}
          onSaved={() => { void load(); onChanged?.(); }}
        />
      )}

      {/* Detaching moves money on the books — it reopens a payable and can flip an expense out
          of "paid". Spell out both consequences rather than doing it on a single click. */}
      <AlertDialog open={!!detaching} onOpenChange={(v) => { if (!v) setDetaching(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Detach Payment</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {detaching && expense
                    ? <>{formatMoney(detaching.amount, detaching.currency)} will stop settling{' '}
                        {expense.supplier_bill_number ?? 'this expense'}.</>
                    : null}
                </p>
                <p>
                  The payment itself is <strong>not</strong> deleted — it stays in the money ledger and
                  goes back to being unallocated, so you can attach it to the right expense. This one
                  becomes owed again{detaching && expense && detaching.amount >= expense.amount_paid ? ' and returns to Payables' : ''}.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void detach(); }} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Detach
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
