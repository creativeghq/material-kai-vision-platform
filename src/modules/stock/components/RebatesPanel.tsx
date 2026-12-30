/**
 * Supplier rebates: what is accruing, and what crossing the next band is worth (#425).
 *
 * An accrual is not money. It is stated as an accrual everywhere here, because folding it into cost
 * as though it were banked is the opposite error to ignoring it — and both produce a confident
 * wrong margin that nothing downstream can catch.
 */
import { Link } from 'react-router-dom';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgePercent, Building2, Check } from 'lucide-react';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import {
  rebateService, CLAIM_LABEL, crossingIsWorth, rebateNeedsAttention, rebateIsBanked,
  type RebateAgreement, type RebatePosition, type RebateClaim, type RebateBand,
} from '@/modules/stock/services/rebateService';
import { getErrorMessage } from '@/utils/errorText';

/** One agreement for one period. A claim from an earlier period is its own row. */
interface RebateRow {
  key: string;
  agreement: RebateAgreement | null;
  period_start: string;
  period_end: string;
  claim: RebateClaim | null;
  current: boolean;
}

const FIELDS: HubTableField<RebateRow>[] = [
  { id: 'agreement', sortValue: (r) => r.agreement?.name, searchText: (r) => `${r.agreement?.name ?? ''} ${r.agreement?.supplier?.name ?? ''}` },
  { id: 'supplier', sortValue: (r) => r.agreement?.supplier?.name, filterValue: (r) => r.agreement?.supplier?.name, filterLabel: 'Supplier' },
  { id: 'period', sortValue: (r) => r.period_start, filterValue: (r) => (r.current ? 'current' : 'past'), filterLabel: 'Period',
    filterOptionLabel: (v) => (v === 'current' ? 'Agreement Period' : 'Earlier Claims') },
  { id: 'claim', filterValue: (r) => r.claim?.status, filterLabel: 'Claim', filterOptionLabel: (v) => CLAIM_LABEL[v as keyof typeof CLAIM_LABEL] ?? v },
  { id: 'settled', sortValue: (r) => r.claim?.settled_amount },
];

export const RebatesPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [agreements, setAgreements] = useState<RebateAgreement[]>([]);
  const [positions, setPositions] = useState<Record<string, RebatePosition>>({});
  const [bands, setBands] = useState<Record<string, RebateBand[]>>({});
  const [claims, setClaims] = useState<RebateClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Per-agreement position failures, and whether the claims read failed — never shown as "nothing". */
  const [positionErrors, setPositionErrors] = useState<Record<string, string>>({});
  const [claimsFailed, setClaimsFailed] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [as, cs] = await Promise.all([
        rebateService.listAgreements(workspaceId),
        rebateService.listClaims(workspaceId).then(
          (c) => ({ ok: true as const, c }), () => ({ ok: false as const, c: [] as RebateClaim[] })),
      ]);
      setAgreements(as); setClaims(cs.c); setClaimsFailed(!cs.ok); setFailed(false);
      const [entries, allBands] = await Promise.all([
        Promise.all(as.map(async (a) => {
          try { return [a.id, await rebateService.position(a.id), null] as const; }
          catch (err) { return [a.id, null, (err as Error)?.message ?? 'unknown error'] as const; }
        })),
        rebateService.bandsForAgreements(as.map((a) => a.id)),
      ]);
      const pos: Record<string, RebatePosition> = {};
      const errs: Record<string, string> = {};
      for (const [id, p, e] of entries) { if (p) pos[id] = p; if (e) errs[id] = e; }
      setPositions(pos); setPositionErrors(errs);
      setBands(allBands);
    } catch {
      setAgreements([]); setPositions({}); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const raiseClaim = async (a: RebateAgreement) => {
    const p = positions[a.id];
    setBusy(true);
    try {
      await rebateService.saveClaim({
        workspace_id: workspaceId, agreement_id: a.id,
        period_start: a.period_start, period_end: a.period_end,
        status: 'claimed', expected_amount: p?.accrual ?? null, claimed_on: todayLocalISO(),
      });
      await load();
      toast({ title: 'Claim raised' });
    } catch (err: unknown) {
      toast({
        title: 'Could not raise the claim',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  // The claim for THIS period: an older period's claim must not stand in for the current one.
  const rows = useMemo<RebateRow[]>(() => {
    const used = new Set<string>();
    const current = agreements.map((a) => {
      const claim = claims.find((c) => c.agreement_id === a.id && c.period_start === a.period_start && c.period_end === a.period_end) ?? null;
      if (claim) used.add(claim.id);
      return { key: a.id, agreement: a, period_start: a.period_start, period_end: a.period_end, claim, current: true };
    });
    const past = claims.filter((c) => !used.has(c.id)).map((c) => ({
      key: c.id, agreement: agreements.find((a) => a.id === c.agreement_id) ?? null,
      period_start: c.period_start, period_end: c.period_end, claim: c, current: false,
    }));
    return [...current, ...past];
  }, [agreements, claims]);

  const columns: HubColumn<RebateRow>[] = [
    { id: 'agreement', header: 'Agreement', cell: (r) => {
      const p = r.current && r.agreement ? positions[r.agreement.id] : undefined;
      const err = r.current && r.agreement ? positionErrors[r.agreement.id] : undefined;
      const next = r.agreement ? (bands[r.agreement.id] ?? []).find((b) => b.threshold_from === p?.next_threshold) : undefined;
      const worth = crossingIsWorth(p ?? null, next?.percent ?? null);
      return (
        <div className="min-w-[14rem]">
          <span className="font-medium">{r.agreement?.name ?? '—'}</span>
          {r.current && r.agreement?.is_retrospective && <Badge variant="info" className="ml-2">Retrospective</Badge>}
          {err && <p className="text-xs text-destructive">The accrual could not be read ({err}). That is not a statement that nothing has accrued.</p>}
          {p && <p className={rebateNeedsAttention(p) ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{p.reason}</p>}
          {worth != null && worth > 0 && <p className="text-xs text-muted-foreground">Crossing the next band is worth {worth} on the whole period so far.</p>}
        </div>
      );
    } },
    { id: 'supplier', header: 'Supplier', cell: (r) => r.agreement?.supplier?.name ?? <HubCellEmpty /> },
    { id: 'period', header: 'Period', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.period_start)} to {formatDate(r.period_end)}</span> },
    { id: 'claim', header: 'Claim', cell: (r) => (r.claim
      ? <Badge variant={rebateIsBanked(r.claim.status) ? 'success' : 'warning'}>{CLAIM_LABEL[r.claim.status]}</Badge>
      : <span className="text-muted-foreground">{claimsFailed ? 'Not known' : 'No claim yet'}</span>) },
    { id: 'expected', header: 'Expected', align: 'right', cell: (r) => r.claim?.expected_amount ?? (r.current && r.agreement ? positions[r.agreement.id]?.accrual : null) ?? <HubCellEmpty /> },
    { id: 'settled', header: 'Settled', align: 'right', cell: (r) => r.claim?.settled_amount ?? <HubCellEmpty /> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
      r.current && r.agreement && positions[r.agreement.id]?.status === 'accruing' && !r.claim ? (
        <Button size="sm" variant="outline" onClick={() => r.agreement && raiseClaim(r.agreement)} disabled={busy}><Check className="h-4 w-4" />Raise the claim</Button>
      ) : null) },
  ];

  const known = !loading && !failed;
  const claimCount = (s: RebateClaim['status']) => figure(claims.filter((c) => c.status === s).length, known && !claimsFailed);

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Rebate Agreements', icon: BadgePercent, value: figure(agreements.length, known),
          note: 'What accrues is not money yet. The true margin is known when the claim is settled.',
        }}
        figures={[
          { label: 'Accruing Now', value: figure(Object.values(positions).filter((p) => p.status === 'accruing').length, known && Object.keys(positionErrors).length === 0) },
          { label: 'Waiting On The Supplier', value: claimCount('claimed') },
          { label: 'Settled Claims', value: claimCount('settled') },
        ]}
      />
      <StockList
        rows={rows} rowId={(r) => r.key} columns={columns} fields={FIELDS} noun="agreements" loading={loading}
        failed={failed ? 'The rebate agreements could not be read just now. That is not a statement that there are none.' : null}
        onRetry={() => void load()}
        searchPlaceholder="Agreement or supplier"
        empty={{
          icon: BadgePercent, title: 'No rebate agreements',
          description: 'Until one exists, every purchased line reports its margin at list cost.',
          action: <Button size="sm" variant="outline" asChild><Link to="/crm?tab=companies"><Building2 className="h-4 w-4" />Open suppliers</Link></Button>,
        }}
      />
    </div>
  );
};
