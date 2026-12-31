import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldCheck, Check, X, RefreshCw, Undo2, UserCheck, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { supplierClaimsService, type SupplierClaimQueueRow } from '@/services/supplierClaimsService';
import { formatDate } from '@/utils/datetime';

/**
 * Operator review queue for supplier identity claims (#324).
 *
 * Approving is not a formality: it records that a specific HUMAN represents a specific factory
 * (the RPC creates the CRM contact link and fails the whole approval if it cannot). That link is
 * what later grants the right to publish catalog data platform-wide, so the row has to show who
 * is asking — a workspace id cannot be vouched for.
 */
export function SupplierClaimsPanel() {
  const { toast } = useToast();
  const [claims, setClaims] = useState<SupplierClaimQueueRow[]>([]);
  const [active, setActive] = useState<SupplierClaimQueueRow[]>([]);
  const [revoking, setRevoking] = useState<SupplierClaimQueueRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pending, approved] = await Promise.all([
        supplierClaimsService.claimQueue('pending'),
        supplierClaimsService.claimQueue('approved'),
      ]);
      setClaims(pending);
      setActive(approved.filter((r) => r.already_claimed_by && r.already_claimed_by === r.requesting_workspace_name));
    } catch (e: any) {
      toast({ title: 'Failed to load claims', description: e?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const decide = async (row: SupplierClaimQueueRow, approve: boolean) => {
    setBusyId(row.id);
    try {
      await supplierClaimsService.decideClaim(row.id, approve, approve ? undefined : 'Rejected by operator');
      toast({
        title: approve ? 'Claim approved' : 'Claim rejected',
        description: approve
          ? `${row.requester_name || row.requester_email || 'The requester'} is now a confirmed contact of ${row.supplier_legal_name || row.vat_number} and may publish for them.`
          : undefined,
      });
      await load();
    } catch (e: any) {
      toast({ title: 'Failed', description: e?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  };

  const revoke = async (row: SupplierClaimQueueRow) => {
    setBusyId(row.id);
    try {
      await supplierClaimsService.revokeClaim(row.platform_supplier_id);
      toast({ title: 'Claim withdrawn', description: `${row.requesting_workspace_name} can no longer publish for ${row.supplier_legal_name || row.vat_number}.` });
      await load();
    } catch (e: any) {
      toast({ title: 'Could not withdraw the claim', description: e?.message, variant: 'destructive' });
    } finally { setBusyId(null); setRevoking(null); }
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        icon={ShieldCheck}
        title="Supplier Identity Claims"
        subtitle="Approving links a person to a factory and grants them the right to publish its catalog data — operator-only."
        actions={
          <Button size="sm" variant="outline" onClick={load} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        }
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Pending ({claims.length})</CardTitle>
          <p className="text-xs text-muted-foreground">
            A claim asks us to accept that this person speaks for this company. Their data will then
            outrank our own catalog extraction, so confirm the identity before approving.
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading ? (
            <div className="flex items-center gap-2 justify-center py-12 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : claims.length === 0 ? (
            <HubEmptyState icon={ShieldCheck} title="No pending claims" description="A supplier identity claim lands here when someone asks to speak for a factory." />
          ) : claims.map((c) => (
            <div key={c.id} className="dashboard-card p-3 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-medium">
                    {c.supplier_legal_name || 'Unnamed company'}
                    <span className="text-muted-foreground font-normal"> · {c.vat_number} · {c.country_code}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {c.requester_name || 'Unnamed user'}
                    {c.requester_email ? ` · ${c.requester_email}` : ''}
                    {' · from '}{c.requesting_workspace_name || c.requesting_workspace_id}
                    {' · '}{formatDate(c.created_at)}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0 text-xs">
                  <span className={c.risk_flag === 'low' ? 'text-foreground' : 'text-[hsl(var(--accent-text))]'}>
                    {c.risk_flag === 'low' ? 'Their own registered VAT matches' : 'VAT does not match their own — verify'}
                  </span>
                  {c.supplier_vat_validated && <span className="text-muted-foreground">VAT validated</span>}
                </div>
              </div>

              {/* Say plainly what pressing Approve will do — this is the whole point of the gate. */}
              <div className="flex items-start gap-2 rounded-md bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
                <UserCheck className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary" />
                <span>
                  Approving adds <span className="text-foreground font-medium">{c.requester_name || c.requester_email || 'this user'}</span>{' '}
                  as a confirmed contact of <span className="text-foreground font-medium">{c.supplier_legal_name || c.vat_number}</span>,
                  and lets them publish that company's product data to the shared catalog.
                </span>
              </div>

              {c.already_claimed_by && (
                <div className="flex items-center gap-2 text-xs text-[hsl(var(--accent-text))]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Already claimed by {c.already_claimed_by} — approving will fail.
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <Button size="sm" variant="outline" className="h-8" disabled={busyId === c.id} onClick={() => decide(c, false)}>
                  <X className="h-3.5 w-3.5 mr-1" /> Reject
                </Button>
                <Button size="sm" className="h-8" disabled={busyId === c.id || !!c.already_claimed_by} onClick={() => decide(c, true)}>
                  {busyId === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <><Check className="h-3.5 w-3.5 mr-1" /> Approve</>}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {active.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle>Approved ({active.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {active.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <div className="font-medium">{c.supplier_legal_name || c.vat_number}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.requester_name || c.requester_email || 'Unnamed user'}{' · '}{c.requesting_workspace_name}
                  </div>
                </div>
                <Button size="sm" variant="outline" disabled={busyId === c.id} onClick={() => setRevoking(c)}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" /> Withdraw
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!revoking} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw This Claim?</AlertDialogTitle>
            <AlertDialogDescription>
              {revoking?.requesting_workspace_name} will no longer be able to publish for {revoking?.supplier_legal_name || revoking?.vat_number}.
              What they already published stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep It</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (revoking) void revoke(revoking); }}>Withdraw Claim</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
