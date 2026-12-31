import React, { useEffect, useState } from 'react';
import { Store, Check, X, Loader2, ShieldCheck, ShieldAlert, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  resellerApplicationsService,
  type ResellerApplication,
  type ResellerApplicationStatus,
} from '@/services/resellerApplicationsService';
import { getErrorMessage } from '@/utils/errorText';

const statusVariant = (s: ResellerApplicationStatus): 'warning' | 'info' | 'error' | 'success' => {
  switch (s) {
    case 'pending': return 'warning';
    case 'aade_verified': return 'info';
    case 'approved': return 'success';
    default: return 'error';
  }
};

const statusLabel = (s: ResellerApplicationStatus) => ({
  pending: 'Pending ΑΑΔΕ check',
  aade_verified: 'ΑΑΔΕ verified',
  aade_failed: 'ΑΑΔΕ failed',
  approved: 'Approved',
  rejected: 'Rejected',
}[s]);

export const ResellerApplicationsTab: React.FC = () => {
  const { toast } = useToast();
  const [apps, setApps] = useState<ResellerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [discountPct, setDiscountPct] = useState<Record<string, string>>({});

  useEffect(() => { load(); }, []);

  const load = async () => {
    setLoading(true);
    try {
      setApps(await resellerApplicationsService.list());
    } catch (error) {
      toast({ title: 'Could not load reseller applications', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const verify = async (app: ResellerApplication) => {
    setBusyId(app.id);
    try {
      const res = await resellerApplicationsService.verifyAade(app.id);
      setApps((prev) => prev.map((a) => a.id === app.id
        ? { ...a, status: res.status, aade_valid: res.valid_afm, aade_checked_at: new Date().toISOString(),
            aade_snapshot: res.basic_rec ? { basic_rec: res.basic_rec, activities: res.activities } : { error: res.aade_error } }
        : a));
      toast({
        title: res.valid_afm ? 'ΑΑΔΕ verified' : 'ΑΑΔΕ check failed',
        description: res.valid_afm
          ? 'Active business confirmed — you can approve this reseller.'
          : (res.aade_error || 'The VAT number is not an active Greek business.'),
        variant: res.valid_afm ? undefined : 'destructive',
      });
    } catch (e) {
      toast({ title: 'ΑΑΔΕ error', description: e instanceof Error ? e.message : 'Verification failed.', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const approve = async (app: ResellerApplication) => {
    setBusyId(app.id);
    try {
      const raw = parseInt(discountPct[app.id] ?? '', 10);
      const pct = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
      await resellerApplicationsService.approve(app.id, pct);
      setApps((prev) => prev.map((a) => a.id === app.id ? { ...a, status: 'approved' } : a));
      toast({ title: 'Reseller approved', description: 'Their workspace is now a reseller of the operator catalog.' });
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Could not approve.', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (app: ResellerApplication) => {
    setBusyId(app.id);
    try {
      await resellerApplicationsService.reject(app.id, rejectReason.trim() || undefined);
      setApps((prev) => prev.map((a) => a.id === app.id ? { ...a, status: 'rejected', review_notes: rejectReason.trim() || null } : a));
      setRejectingId(null);
      setRejectReason('');
      toast({ title: 'Rejected', description: 'The reseller application was rejected.' });
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Could not reject.', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const businessName = (app: ResellerApplication): string | null => {
    const rec = (app.aade_snapshot as any)?.basic_rec;
    return rec?.commercial_title || rec?.legal_name || rec?.onomasia || null;
  };

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const pendingCount = apps.filter((a) => a.status === 'pending' || a.status === 'aade_verified').length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Store className="h-5 w-5 text-[hsl(var(--accent-text))]" aria-hidden="true" />
          <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Reseller Applications</h2>
          {pendingCount > 0 && <Badge variant="warning">{pendingCount} to review</Badge>}
        </div>
        <Button size="sm" variant="outline" onClick={load}><RefreshCw className="h-4 w-4" />Refresh</Button>
      </div>

      <p className="text-xs text-muted-foreground">
        Applicants sign up with a business VAT number. Verify it with ΑΑΔΕ (runs under the operator's
        Special Access Codes), then approve to upgrade their workspace to a reseller.
      </p>

      {apps.length === 0 ? (
        <HubEmptyState icon={Store} title="No reseller applications" description="Applications to become a reseller appear here once a workspace submits one." />
      ) : (
        <div>
          {apps.map((app) => {
            const decided = app.status === 'approved' || app.status === 'rejected';
            return (
              <div key={app.id} className="border-b border-hairline py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-sm">ΑΦΜ {app.vat_number}</p>
                      <Badge variant="outline" className="text-xs">{app.country_code}</Badge>
                      <Badge variant={statusVariant(app.status)}>{statusLabel(app.status)}</Badge>
                      {app.aade_valid === true && <ShieldCheck className="h-4 w-4 text-[hsl(var(--success))]" aria-label="ΑΑΔΕ valid" />}
                      {app.aade_valid === false && <ShieldAlert className="h-4 w-4 text-[hsl(var(--warning))]" aria-label="ΑΑΔΕ invalid" />}
                    </div>
                    {businessName(app) && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Business: <span className="font-medium text-foreground">{businessName(app)}</span>
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Applied {formatDate(app.created_at)}
                      {app.aade_checked_at && ` · ΑΑΔΕ checked ${formatDate(app.aade_checked_at)}`}
                    </p>
                    {app.status === 'aade_failed' && (app.aade_snapshot as any)?.error && (
                      <p className="text-xs text-[hsl(var(--accent-text))] mt-1">{(app.aade_snapshot as any).error}</p>
                    )}
                    {app.status === 'rejected' && app.review_notes && (
                      <p className="text-xs text-muted-foreground mt-1 italic">Reason: {app.review_notes}</p>
                    )}
                  </div>

                  {!decided && (
                    <div className="flex items-center gap-2 shrink-0">
                      {(app.status === 'pending' || app.status === 'aade_failed') && (
                        <Button size="sm" variant="outline" className="h-8" onClick={() => verify(app)} disabled={busyId === app.id}>
                          {busyId === app.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          <span className="ml-1.5">Verify ΑΑΔΕ</span>
                        </Button>
                      )}
                      {app.status === 'aade_verified' && (
                        <div className="flex items-center gap-1.5">
                          <Label htmlFor={`discount-${app.id}`} className="text-xs text-muted-foreground whitespace-nowrap">
                            Reseller Discount %
                          </Label>
                          <Input
                            id={`discount-${app.id}`}
                            type="number"
                            min={0}
                            max={100}
                            value={discountPct[app.id] ?? ''}
                            onChange={(e) => setDiscountPct((s) => ({ ...s, [app.id]: e.target.value }))}
                            placeholder="0"
                            title="% off your catalog retail that this reseller pays you — that's their cost, and their resale margin room."
                            className="h-8 w-16"
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8"
                            onClick={() => approve(app)}
                            disabled={busyId === app.id}
                          >
                            {busyId === app.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            <span className="ml-1.5">Approve</span>
                          </Button>
                        </div>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-destructive hover:text-destructive hover:border-destructive/50"
                        onClick={() => setRejectingId(app.id)}
                        disabled={busyId === app.id}
                      >
                        <X className="h-3.5 w-3.5" />
                        <span className="ml-1.5">Reject</span>
                      </Button>
                    </div>
                  )}
                </div>

                {rejectingId === app.id && (
                  <div className="mt-3 space-y-2">
                    <Textarea
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Rejection reason (optional)"
                      rows={2}
                      className="resize-none text-sm"
                    />
                    <div className="flex gap-2 justify-end">
                      <Button size="sm" variant="ghost" onClick={() => { setRejectingId(null); setRejectReason(''); }}>Cancel</Button>
                      <Button size="sm" variant="destructive" onClick={() => reject(app)} disabled={busyId === app.id}>
                        {busyId === app.id ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
                        Confirm Reject
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
