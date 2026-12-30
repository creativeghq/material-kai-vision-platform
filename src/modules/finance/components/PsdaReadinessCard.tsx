/**
 * ΨΔΑ Phase Β Readiness: where the events go, and what the lines must carry (#407).
 *
 * The four Β1 operations are recorded here already. Nothing files them yet, and that gap is
 * invisible from the lifecycle ledger — a leg looks the same whether or not AADE ever heard about
 * it. So the route is stated, with the reason it is still open.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { countOf } from '@/modules/finance/components/FinanceSheet';
import { Link } from 'react-router-dom';
import { Loader2, AlertTriangle, CheckCircle2, Truck } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  psdaPhaseBService, ROUTE_STATUS_LABEL, ROUTE_LABEL, CN_STATUS_LABEL,
  routeNeedsDecision, eventsAreStranded, cnNeedsWork,
  PHASE_B1_FROM, PHASE_B2_FROM, PENALTY_IS_PER_AUDIT, DATE_MOVES_LATE,
  COPYABLE_IS_HISTORIC, SUPPRESSION_BASIS,
  type PsdaRoutePosition, type CnCoverage,
} from '@/modules/finance/services/psdaPhaseBService';
import { getErrorMessage } from '@/utils/errorText';

export const PsdaReadinessCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [route, setRoute] = useState<PsdaRoutePosition | null>(null);
  const [coverage, setCoverage] = useState<CnCoverage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [r, c] = await Promise.all([
        psdaPhaseBService.route(workspaceId),
        psdaPhaseBService.cnCoverage(workspaceId),
      ]);
      setRoute(r); setCoverage(c); setFailed(false);
    } catch {
      setRoute(null); setCoverage(null); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const switchToDirect = async () => {
    setBusy(true);
    try {
      await psdaPhaseBService.setRoute(workspaceId, 'direct_mydata');
      await load();
      toast({ title: 'Legs now go directly to myDATA' });
    } catch (err: unknown) {
      toast({
        title: 'Could not record the route',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-primary" /> ΨΔΑ Phase Β Readiness
        </CardTitle>
        <CardDescription>
          Β1 (φόρτωση, μεταφόρτωση, παραλαβή, ποσοτικός και ποιοτικός έλεγχος) from {PHASE_B1_FROM};
          Β2 (a CN code on every movement line) from {PHASE_B2_FROM}. {PENALTY_IS_PER_AUDIT}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {loading && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading readiness…
          </p>
        )}

        {!loading && failed && (
          <p className="flex items-start gap-2 text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Readiness could not be read just now. That is not a statement that the events are
            reaching AADE.
          </p>
        )}

        {!loading && !failed && route && (
          <div
            className={`space-y-1 rounded-md border p-2 ${
              routeNeedsDecision(route)
                ? 'border-primary/40 bg-[hsl(var(--accent-soft))] text-primary'
                : 'border-hairline bg-surface-sunken text-muted-foreground'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 font-medium">
              {routeNeedsDecision(route)
                ? <AlertTriangle className="h-3.5 w-3.5" />
                : <CheckCircle2 className="h-3.5 w-3.5" />}
              <Badge variant={routeNeedsDecision(route) ? 'warning' : 'success'}>
                {ROUTE_STATUS_LABEL[route.status]}
              </Badge>
              {route.route && <span>{ROUTE_LABEL[route.route]}</span>}
              <span className="tabular-nums">
                {countOf(route.untransmitted_events ?? 0, 'event')} untransmitted ·{' '}
                {route.offline_events_pending} recorded offline
              </span>
            </div>
            <p>{route.reason}</p>
            <p>{route.note}</p>
            {eventsAreStranded(route) && (
              <p>
                Those legs are recorded and unfiled. Recording never refuses for want of a
                connection, which is what keeps the movement lawful — but it is not the filing.
              </p>
            )}

            {route.status === 'provider_cannot_carry' && (
              <Button size="sm" variant="outline" onClick={switchToDirect} disabled={busy}>
                Send legs directly to myDATA
              </Button>
            )}
            {route.status === 'credentials_missing' && (
              <Button size="sm" variant="outline" asChild>
                <Link to="/profile?tab=keys">Add the myDATA keys</Link>
              </Button>
            )}
          </div>
        )}

        {!loading && !failed && coverage && (
          <div
            className={`space-y-1 rounded-md border p-2 ${
              cnNeedsWork(coverage)
                ? 'border-primary/40 bg-[hsl(var(--accent-soft))] text-primary'
                : 'border-hairline bg-surface-sunken text-muted-foreground'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 font-medium">
              <Badge variant={cnNeedsWork(coverage) ? 'warning' : 'neutral'}>
                {CN_STATUS_LABEL[coverage.status]}
              </Badge>
              <span className="tabular-nums">
                {coverage.with_cn_code} of {coverage.lines} lines coded ·{' '}
                {coverage.classifiable_from_product} copyable · {coverage.suppressed} suppressed ·{' '}
                {coverage.unclassified} unclassified
              </span>
            </div>
            <p>{coverage.reason}</p>
            <p>{coverage.legal_basis}</p>
            <p>{COPYABLE_IS_HISTORIC}</p>
            <p>Suppression is legitimate in exactly one place: {SUPPRESSION_BASIS}.</p>
          </div>
        )}

        {!loading && !failed && <p className="text-xs text-muted-foreground">{DATE_MOVES_LATE}</p>}
      </CardContent>
    </Card>
  );
};
