import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, AlertTriangle, Receipt, ShieldQuestion, RotateCcw, Check, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { formatDate } from '@/utils/datetime';
import {
  tradePortalService, ROLE_LABEL, APPROVAL_LABEL, canManageColleagues, mayBuy, isUncapped,
  STATEMENT_IS_ONE_DERIVATION, DRAFT_UNTIL_WE_CONFIRM, statementBalance,
  type Statement, type HistoryLine, type ApprovalRow, type TradeIdentity,
} from '@/modules/crm/services/tradePortalService';
import { TradeColleaguesCard } from './TradeColleaguesCard';

export const TradeAccountView: React.FC<{ identity: TradeIdentity; embedded?: boolean }> = ({ identity, embedded = false }) => {
  const token = 'token' in identity ? identity.token : null;
  const accountId = 'accountId' in identity ? identity.accountId : null;
  const { toast } = useToast();
  const [statement, setStatement] = useState<Statement | null>(null);
  const [history, setHistory] = useState<HistoryLine[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const id: TradeIdentity = token !== null ? { token } : { accountId: accountId ?? '' };
    setLoading(true);
    try {
      const s = await tradePortalService.statement(id);
      setStatement(s);
      if (s.ok) {
        const [h, a] = await Promise.all([
          tradePortalService.history(id).catch(() => ({ ok: false, rows: [] })),
          tradePortalService.approvals(id).catch(() => ({ ok: false, rows: [] })),
        ]);
        setHistory(h.rows ?? []);
        setApprovals(a.rows ?? []);
      }
      setFailed(false);
    } catch {
      setStatement(null); setFailed(true);
    } finally { setLoading(false); }
  }, [token, accountId]);

  useEffect(() => { void load(); }, [load]);

  if (loading) {
    return (
      <div className={embedded ? 'flex justify-center py-10' : 'flex min-h-screen items-center justify-center bg-background'}>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (failed || !statement?.ok) {
    if (embedded) {
      return (
        <HubEmptyState
          title="Trade account unavailable"
          description="We could not open your trade account just now. Your documents above are unaffected; try again shortly."
        />
      );
    }
    return (
      <div className="mx-auto flex min-h-screen max-w-md items-center px-4">
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldQuestion className="h-4 w-4" /> This link is not valid
            </CardTitle>
            <CardDescription>
              {statement?.reason ?? 'We could not open your account just now.'} Ask us for a new one
              — links are personal and they expire. You can also sign in to your account with your
              email at <a className="text-primary underline" href="/account">/account</a>.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const reorder = async (l: HistoryLine) => {
    setBusy(true);
    try {
      const res = await tradePortalService.placeOrder(identity, [{
        product_id: l.product_id,
        description: l.description ?? 'Reorder',
        quantity: l.quantity,
        unit_price: l.unit_price,
      }]);
      toast({
        title: res.needs_approval ? 'Sent for approval' : 'Order placed',
        description: res.reason,
      });
      await load();
    } catch (err: unknown) {
      toast({
        title: 'Could not place the order',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const decide = async (a: ApprovalRow, decision: 'approved' | 'declined') => {
    setBusy(true);
    try {
      await tradePortalService.decide(identity, a.id, decision);
      await load();
    } catch (err: unknown) {
      toast({
        title: 'Could not record the decision',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const pending = approvals.filter((a) => a.status === 'pending');
  const items = statement.open_items ?? [];
  const { amount: netBalance, currency: balanceCurrency } = statementBalance(statement.balance);

  return (
    <div className={embedded ? 'space-y-4' : 'mx-auto min-h-screen max-w-4xl space-y-4 px-4 py-6'}>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <Receipt className="h-4 w-4 text-primary" />
            {statement.company_name ?? 'Your account'}
            {statement.role && <Badge variant="neutral">{ROLE_LABEL[statement.role]}</Badge>}
          </CardTitle>
          <CardDescription>
            {statement.display_name || statement.email}
            {mayBuy(statement)
              ? isUncapped(
                { spend_limit_per_order: statement.spend_limit_per_order ?? null },
              )
                ? ' — no per-order cap'
                : ` — up to ${statement.spend_limit_per_order} per order`
              : ' — you can see the account but not place orders'}
            {canManageColleagues(statement)
              && '. You can also add and cap your own colleagues.'}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-3 text-xs">
          {items.length === 0 && (
            <HubEmptyState
              title="Nothing outstanding"
              description="Every invoice on your account is settled. Anything issued later will appear here."
            />
          )}

          {items.length > 0 && (
            <>
              <p className="tabular-nums font-medium">
                {items.length} open {items.length === 1 ? 'item' : 'items'}
                {netBalance !== null && <> · {netBalance.toFixed(2)} {balanceCurrency} outstanding</>}
              </p>
              {netBalance === null && (
                <p className="text-[11px] text-muted-foreground">
                  The balance could not be read, so the lines below are shown without a total —
                  adding them up here would be a second figure that can disagree with your account.
                </p>
              )}
              <div className="table-scroll">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Issued</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Outstanding</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((i) => (
                      <TableRow key={i.invoice_id}>
                        <TableCell>{i.number ?? '—'}</TableCell>
                        <TableCell className="tabular-nums">
                          {i.issued_at ? formatDate(i.issued_at) : '—'}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {i.due_at ? formatDate(i.due_at) : '—'}
                          {i.days_past_due != null && i.days_past_due > 0 && (
                            <Badge variant="warning" className="ml-2">
                              {i.days_past_due}d overdue
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{i.total}</TableCell>
                        <TableCell className="text-right tabular-nums">{i.outstanding}</TableCell>
                        <TableCell className="text-right">
                          {i.pay_token && (
                            <a
                              className="text-primary underline"
                              href={`/pay/${i.pay_token}`}
                              rel="noreferrer"
                            >
                              Pay
                            </a>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}

          <p className="text-[11px] text-muted-foreground">{STATEMENT_IS_ONE_DERIVATION}</p>
          <p className="text-[11px] text-muted-foreground">{DRAFT_UNTIL_WE_CONFIRM}</p>
        </CardContent>
      </Card>

      {mayBuy(statement) && history.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <RotateCcw className="h-4 w-4 text-primary" /> Order it again
            </CardTitle>
            <CardDescription>
              What you have had before, at your prices. Over your per-order cap it becomes a request
              for your own administrator rather than a refusal from us.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            {history.slice(0, 12).map((l, i) => (
              <div key={`${l.product_id ?? 'x'}-${i}`} className="flex flex-wrap items-center gap-2 border-b border-hairline pb-1">
                <span className="font-medium">{l.description ?? 'Line'}</span>
                <span className="tabular-nums text-muted-foreground">
                  {l.quantity} x {l.unit_price}
                </span>
                {l.ordered_at && (
                  <span className="tabular-nums text-muted-foreground">
                    {formatDate(l.ordered_at)}
                  </span>
                )}
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]"
                  disabled={busy} onClick={() => reorder(l)}>
                  <RotateCcw className="mr-1 h-3 w-3" /> Reorder
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {canManageColleagues(statement) && pending.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Waiting on you</CardTitle>
            <CardDescription>
              Your colleagues' orders above their cap. You set the caps and you decide these — we do
              not.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            {pending.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 border-b border-hairline pb-1">
                <Badge variant="warning">{APPROVAL_LABEL[a.status]}</Badge>
                <span className="tabular-nums">
                  {a.amount}{a.limit_at_request != null ? ` against a cap of ${a.limit_at_request}` : ''}
                </span>
                <span className="tabular-nums text-muted-foreground">{formatDate(a.created_at)}</span>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]"
                  disabled={busy} onClick={() => decide(a, 'approved')}>
                  <Check className="mr-1 h-3 w-3" /> Approve
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]"
                  disabled={busy} onClick={() => decide(a, 'declined')}>
                  <X className="mr-1 h-3 w-3" /> Decline
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {canManageColleagues(statement) && <TradeColleaguesCard identity={identity} />}

      {!embedded && (
        <p className="flex items-start gap-2 text-[11px] text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          This link is personal to you and it expires. If somebody else needs access, your account
          administrator can add them.
        </p>
      )}
    </div>
  );
};
