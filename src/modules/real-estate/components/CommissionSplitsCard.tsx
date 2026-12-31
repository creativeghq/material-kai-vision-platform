import React, { useId, useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { Percent, Plus, Trash2, Loader2, Check, ReceiptText, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { realEstateService, type CommissionSplit, type CommissionTotals } from '../services/realEstateService';
import { formatDate } from '@/utils/datetime';
import { StateBadge } from './StateBadge';
import { AgentCommissionStatementDialog } from './AgentCommissionStatementDialog';

const money = (n: number | null | undefined, ccy: string) => formatMoney(n ?? 0, ccy || 'EUR', { decimals: 2 });

const PARTY_LABELS: Record<string, string> = {
  listing_agent: 'Listing Agent',
  buyer_agent: 'Buyer Agent',
  house: 'House',
  referral: 'Referral',
  external: 'External party',
};

/**
 * How one sale's commission is shared. Every `amount` here is READ from
 * `get_sale_commission_splits` — the row stores the rule (50%, or €500), never the figure, so a
 * corrected sale price re-derives every share instead of leaving stale numbers that no longer add up.
 *
 * Percentages are of the COMMISSION (net of VAT), not the sale price — the distinction that makes
 * "50% split" mean what an agent thinks it means. The card states it, because getting it wrong is
 * the single most expensive misunderstanding in this feature.
 */
export const CommissionSplitsCard: React.FC<{ ws: string | null; saleId: string; canManage: boolean }> = ({ ws, saleId, canManage }) => {
  const uid = useId();
  const { toast } = useToast();
  const [splits, setSplits] = useState<CommissionSplit[] | null>(null);
  const [totals, setTotals] = useState<CommissionTotals | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ party_type: string; basis: string; pct: string; fixed_amount: string; label: string } | null>(null);
  const [statementOpen, setStatementOpen] = useState(false);

  const load = useCallback(async () => {
    if (!ws) return;
    try { const r = await realEstateService.listCommissionSplits(ws, saleId); setSplits(r.splits); setTotals(r.totals); }
    catch { setSplits([]); }
  }, [ws, saleId]);
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    if (!ws || !draft) return;
    setBusy(true);
    try {
      await realEstateService.upsertCommissionSplit(ws, {
        sale_id: saleId, party_type: draft.party_type, basis: draft.basis,
        pct: draft.basis === 'pct' ? draft.pct : null,
        fixed_amount: draft.basis === 'fixed' ? draft.fixed_amount : null,
        label: draft.label || null,
      });
      setDraft(null); await load();
    } catch (e) { toast({ title: 'Could not save', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const markPaid = async (s: CommissionSplit) => {
    if (!ws) return;
    try { await realEstateService.upsertCommissionSplit(ws, { split_id: s.split_id, paid_at: s.paid_at ? null : new Date().toISOString() }); await load(); }
    catch (e) { toast({ title: 'Could not update', description: (e as Error).message, variant: 'destructive' }); }
  };

  const remove = async (s: CommissionSplit) => {
    if (!confirm('Remove this commission share?')) return;
    if (!ws) return;
    try { await realEstateService.deleteCommissionSplit(ws, s.split_id); await load(); }
    catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (splits === null) return null;
  const ccy = totals?.currency ?? 'EUR';
  // Over-allocation is an accounting error, not a rounding wobble — the brokerage has promised out
  // more than it earned. The nightly `realestate.commission_over_allocated` check reports it too;
  // this is so the person creating it sees it immediately.
  const over = (totals?.unallocated ?? 0) < -0.01;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2.5"><Percent className="h-5 w-5 text-[hsl(var(--accent-text))]" />Commission splits</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Percentages are of the commission ({money(totals?.commission_base, ccy)}, net of VAT) — not of the sale price.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setStatementOpen(true)}>
            <ReceiptText className="h-4 w-4" />Statement
          </Button>
          {canManage && !draft && (
            <Button size="sm" variant="outline" onClick={() => setDraft({ party_type: 'listing_agent', basis: 'pct', pct: '50', fixed_amount: '', label: '' })}>
              <Plus className="h-4 w-4" />Add split
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {splits.length === 0 && !draft && (
          <HubEmptyState
            icon={Percent}
            title="No splits yet"
            description="The whole fee sits with the house until somebody is given a share of it."
            action={canManage ? (
              <Button size="sm" variant="outline"
                onClick={() => setDraft({ party_type: 'listing_agent', basis: 'pct', pct: '50', fixed_amount: '', label: '' })}>
                <Plus className="h-4 w-4" />Add split
              </Button>
            ) : undefined}
          />
        )}

        {splits.map((s) => (
          <div key={s.split_id} className="flex min-h-[3.25rem] flex-wrap items-center gap-3 border-b border-hairline py-2 text-base">
            <span className="font-medium">{PARTY_LABELS[s.party_type] ?? s.party_type}</span>
            {s.label && <span className="text-sm text-muted-foreground">{s.label}</span>}
            <span className="ml-auto font-medium tabular-nums">{money(s.amount, s.currency)}</span>
            {s.paid_at
              ? <span className="text-sm text-muted-foreground">Paid {formatDate(s.paid_at)}</span>
              : <StateBadge value="unpaid" />}
            {canManage && (
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={() => markPaid(s)}>
                  <Check className="h-4 w-4" />{s.paid_at ? 'Unpay' : 'Paid'}
                </Button>
                <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" aria-label="Delete split" title="Delete split" onClick={() => remove(s)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            )}
          </div>
        ))}

        {totals && (
          <div className={`flex flex-wrap items-center gap-4 rounded-xs px-3 py-2 text-sm ${over ? 'bg-destructive/10' : 'bg-surface-sunken'}`}>
            <span>Allocated <strong className="tabular-nums">{money(totals.allocated, ccy)}</strong></span>
            <span className={over ? 'text-destructive' : ''}>
              {over ? 'Over-allocated by ' : 'Unallocated '}
              <strong className="tabular-nums">{money(Math.abs(totals.unallocated), ccy)}</strong>
            </span>
            {over && <span className="text-xs text-destructive">The splits promise out more than this sale earned.</span>}
          </div>
        )}

        {draft && (
          <div className="space-y-3 rounded-xs border border-hairline bg-surface-sunken p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <Label htmlFor={`${uid}-party-type`} className="text-xs">Party</Label>
                <select id={`${uid}-party-type`} className="h-9 w-full rounded-sm border border-hairline bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20" value={draft.party_type} onChange={(e) => setDraft({ ...draft, party_type: e.target.value })}>
                  {Object.entries(PARTY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div>
                <Label htmlFor={`${uid}-basis`} className="text-xs">Basis</Label>
                <select id={`${uid}-basis`} className="h-9 w-full rounded-sm border border-hairline bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20" value={draft.basis} onChange={(e) => setDraft({ ...draft, basis: e.target.value })}>
                  <option value="pct">% of commission</option>
                  <option value="fixed">Fixed amount</option>
                </select>
              </div>
              {draft.basis === 'pct'
                ? <div><Label htmlFor={`${uid}-pct`} className="text-xs">Percent</Label><Input id={`${uid}-pct`} type="number" value={draft.pct} onChange={(e) => setDraft({ ...draft, pct: e.target.value })} /></div>
                : <div><Label htmlFor={`${uid}-fixed-amount`} className="text-xs">Amount</Label><Input id={`${uid}-fixed-amount`} type="number" value={draft.fixed_amount} onChange={(e) => setDraft({ ...draft, fixed_amount: e.target.value })} /></div>}
              <div><Label htmlFor={`${uid}-label`} className="text-xs">Label (optional)</Label><Input id={`${uid}-label`} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="Co-broke agency" /></div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDraft(null)}><X className="h-4 w-4" />Cancel</Button>
              <Button size="sm" disabled={busy} onClick={add}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add</Button>
            </div>
          </div>
        )}
      </CardContent>
      <AgentCommissionStatementDialog
        ws={ws} open={statementOpen} onOpenChange={setStatementOpen} canRunWholeDesk={canManage}
      />
    </Card>
  );
};
