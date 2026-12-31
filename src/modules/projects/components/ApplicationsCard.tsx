/** Applications for payment. */
import React, { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Receipt, Trash2, Check, FileText, Pencil, Percent, X } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Badge } from '@/components/core/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { humanizeLabel } from '@/utils/humanize';
import { formatMoney } from '@/utils/decimal';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import {
  applicationsService, isApplicationSettled,
  type ApplicationRow, type ApplicationStatus, type RetentionTerms, type RetentionPosition,
} from '../services/applicationsService';
import { RetentionTermsDialog } from './RetentionTermsDialog';
import { isApprovalRefusal, raiseProjectApproval } from '../services/projectApprovals';

interface Props {
  projectId: string;
  workspaceId: string | null;
  currency?: string;
  isOwner: boolean;
}

const n = (v: number | string | null | undefined) => Number(v ?? 0);

const statusVariant = (s: ApplicationStatus) =>
  s === 'paid' ? 'success'
    : s === 'disputed' ? 'error'
      : s === 'certified' ? 'info' : 'neutral';

export const ApplicationsCard: React.FC<Props> = ({ projectId, workspaceId, currency = 'EUR', isOwner }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<ApplicationRow[] | null>(null);
  const [terms, setTerms] = useState<RetentionTerms | null>(null);
  const [retention, setRetention] = useState<RetentionPosition | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [certifying, setCertifying] = useState<ApplicationRow | null>(null);
  // #411: a mistyped gross valuation had to be deleted and re-raised, which burns the
  // `reference` the payer is quoting back and leaves a gap in a numbered sequence.
  const [amending, setAmending] = useState<ApplicationRow | null>(null);
  // #408: the whole retention subsystem read terms that nothing could write, so every
  // valuation deducted zero and the tranche button threw on every project.
  const [editingTerms, setEditingTerms] = useState(false);

  const load = useCallback(async () => {
    try {
      const [derived, t, ret] = await Promise.all([
        applicationsService.derived(projectId),
        applicationsService.getRetentionTerms(projectId).catch(() => null),
        applicationsService.retention(projectId).catch(() => null),
      ]);
      setRows(derived);
      setTerms(t);
      setRetention(ret);
    } catch (e) {
      toast({ title: 'Failed to load applications', description: (e as Error).message, variant: 'destructive' });
      setRows([]);
    }
  }, [projectId, toast]);

  useEffect(() => { void load(); }, [load]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await load(); }
    catch (e) { toast({ title: label, description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const money = (v: number | string | null | undefined) => formatMoney(n(v), currency);

  /**
   * What is still owed. Certified counts as OUTSTANDING, not settled — a certified application has
   * been agreed and not paid, and that is precisely what a contractor is waiting on.
   */
  const summary = useMemo(() => {
    const list = rows ?? [];
    const latest = list[list.length - 1];
    return {
      certifiedToDate: list.reduce((s, r) => s + n(r.certified_amount), 0),
      // From the retention position when it loaded — `get_project_retention` reads the same
      // cumulative figure and also knows what has been released, so preferring it keeps one answer.
      retentionHeld: retention ? n(retention.held) : (latest ? n(latest.retention_cumulative) : 0),
      outstanding: list
        .filter((r) => !isApplicationSettled(r.status))
        .reduce((s, r) => s + (r.certified_amount === null ? n(r.net_due) : n(r.certified_amount)), 0),
    };
  }, [rows, retention]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 border-b border-border/60 px-5 py-3">
        <div>
          <CardTitle>Applications for Payment</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Cumulative valuations: each states the work done to date, and what is due is the
            difference from what was certified before it.
            {terms && terms.retention_percent > 0 && (
              <> Retention {n(terms.retention_percent)}%, capped at {n(terms.retention_cap_percent)}% of the contract.</>
            )}
          </p>
        </div>
        {isOwner && workspaceId && (
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditingTerms(true)} disabled={busy}>
              <Percent className="h-3.5 w-3.5" /> Retention Terms
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setCreating(true)} disabled={busy}>
              <Plus className="h-3.5 w-3.5" /> Application
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="px-0 py-0">
        {rows === null ? (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={Receipt}
            title="No applications yet"
            description="Raise a valuation for the work done to date. Retention is deducted automatically and the amount due is worked out from what has already been certified."
            action={isOwner && workspaceId
              ? <Button size="sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> Raise One</Button>
              : undefined}
          />
        ) : (
          <div className="table-scroll">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-hairline bg-surface-sunken text-xs font-semibold text-muted-foreground">
                  <th className="px-5 py-2 text-left">Ref</th>
                  <th className="hidden px-3 py-2 text-left sm:table-cell">To</th>
                  <th className="hidden px-3 py-2 text-right md:table-cell">Gross to Date</th>
                  <th className="hidden px-3 py-2 text-right lg:table-cell">Retention</th>
                  <th className="hidden px-3 py-2 text-right lg:table-cell">Prev. Certified</th>
                  <th className="px-3 py-2 text-right">Claimed</th>
                  <th className="px-3 py-2 text-right">Certified</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-5 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-hairline">
                    <td className="whitespace-nowrap px-5 py-2 font-mono text-xs tabular-nums text-muted-foreground">{r.reference}</td>
                    <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-muted-foreground sm:table-cell">{formatDate(r.period_to)}</td>
                    <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{money(r.gross_valuation)}</td>
                    <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">
                      {money(r.retention_cumulative)}
                    </td>
                    <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">
                      {money(r.previously_certified)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{money(r.net_due)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.certified_amount === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <>
                          {money(r.certified_amount)}
                          {/* The gap between claimed and certified. Shown only once there is an
                              answer to compare against — before that nobody has disagreed. */}
                          {n(r.variance) !== 0 && (
                            <span className={`ml-1 text-xs ${n(r.variance) < 0 ? 'text-destructive' : 'text-foreground'}`}>
                              {n(r.variance) > 0 ? '+' : ''}{money(r.variance)}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={statusVariant(r.status)}>{humanizeLabel(r.status)}</Badge>
                      {/* The fiscal boundary, said out loud. A claim is not a filed document. */}
                      {r.invoice_id && (
                        <span className="ml-1 text-xs text-muted-foreground">invoiced</span>
                      )}
                    </td>
                    <td className="px-5 py-2">
                      {isOwner && (
                        <div className="flex justify-end gap-1">
                          {/* Amend, while the payer has not answered. Once they have, the
                              number they answered is the record — see the dialog. */}
                          {r.certified_amount === null && r.status !== 'disputed' && (
                            <Button size="sm" variant="ghost" title="Correct the claimed valuation"
                              disabled={busy} onClick={() => setAmending(r)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {r.certified_amount === null && (
                            <Button size="sm" variant="ghost" title="Record what was certified"
                              disabled={busy} onClick={() => setCertifying(r)}>
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {/* Issuing is a separate, explicit act — no status transition mints a
                              fiscal document. Offered only on a certified valuation that has not
                              already been invoiced; the RPC replays rather than numbering twice,
                              so the button does not have to be disarmed to be safe. */}
                          {r.status === 'certified' && !r.invoice_id && (
                            <Button size="sm" variant="ghost" title="Issue an invoice for this valuation"
                              disabled={busy}
                              onClick={() => void act('Could not issue the invoice', async () => {
                                await applicationsService.issueInvoice(r.id);
                              })}>
                              <FileText className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {r.status === 'certified' && (
                            <Button size="sm" variant="ghost" title="Mark paid" disabled={busy}
                              onClick={() => void act('Could not update', () => applicationsService.setStatus(r.id, 'paid'))}>
                              <Receipt className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" title="Delete" disabled={busy}
                            onClick={() => { if (confirm('Delete this application for payment?')) void act('Could not delete', () => applicationsService.remove(r.id)); }}>
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rows && rows.length > 0 && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border/60 px-5 py-3 text-xs">
            <span className="text-muted-foreground">
              Certified to date <span className="font-medium tabular-nums text-foreground">{money(summary.certifiedToDate)}</span>
            </span>
            <span className="text-muted-foreground">
              Retention held <span className="font-medium tabular-nums text-foreground">{money(summary.retentionHeld)}</span>
            </span>
            <span className="text-muted-foreground">
              Outstanding <span className="font-medium tabular-nums text-foreground">{money(summary.outstanding)}</span>
            </span>
            {retention && n(retention.released) > 0 && (
              <span className="text-muted-foreground">
                Retention released <span className="font-medium tabular-nums text-foreground">{money(retention.released)}</span>
              </span>
            )}
          </div>
        )}
      </CardContent>

      {retention && (
        <div className="border-t border-border/60 px-5 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Retention release</p>
            <span className="text-xs text-muted-foreground">
              {money(retention.outstanding)} still held
            </span>
            {isOwner && workspaceId && retention.tranches.length === 0 && (
              <Button
                size="sm" variant="outline" className="ml-auto" disabled={busy}
                onClick={() => void act('Could not set up the releases',
                  () => applicationsService.createStandardTranches(projectId, workspaceId))}
              >
                <Plus className="h-3.5 w-3.5" /> Set up the Two Standard Releases
              </Button>
            )}
          </div>

          {retention.tranches.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {terms?.practical_completion_on
                ? 'Half at practical completion, half when the defects period ends — the usual split.'
                : 'Set a practical completion date on the project and the release dates follow from it.'}
            </p>
          ) : (
            <div className="divide-y divide-border/60 rounded-sm border border-hairline">
              {retention.tranches.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    {humanizeLabel(t.tranche)}
                    {t.due_on && (
                      <span className="ml-2 text-xs text-muted-foreground">due {formatDate(t.due_on)}</span>
                    )}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {t.status === 'released'
                      ? money(t.amount)
                      /* What it is worth at today's held figure — derived, because the held
                         amount grows with every valuation and a stored expectation goes stale. */
                      : `${money(t.expected_amount)} expected`}
                  </span>
                  <Badge variant={t.status === 'released' ? 'success' : t.status === 'disputed' ? 'error' : 'neutral'}>
                    {humanizeLabel(t.status)}
                  </Badge>
                  {isOwner && t.status !== 'released' && (
                    <Button
                      size="sm" variant="ghost" disabled={busy}
                      onClick={() => void act('Could not record the release',
                        () => applicationsService.releaseTranche(t.id, n(t.expected_amount)))}
                    >
                      <Check className="h-3.5 w-3.5" /> Release
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {creating && workspaceId && (
        <NewApplicationDialog
          projectId={projectId} workspaceId={workspaceId} currency={currency}
          lastGross={rows && rows.length ? n(rows[rows.length - 1].gross_valuation) : 0}
          onClose={() => setCreating(false)}
          onSaved={() => { setCreating(false); void load(); }}
        />
      )}

      {certifying && (
        <CertifyDialog
          row={certifying} currency={currency} workspaceId={workspaceId}
          onClose={() => setCertifying(null)}
          onSaved={() => { setCertifying(null); void load(); }}
        />
      )}

      {editingTerms && (
        <RetentionTermsDialog
          projectId={projectId}
          onClose={() => setEditingTerms(false)}
          onSaved={() => { setEditingTerms(false); void load(); }}
        />
      )}

      {amending && (
        <AmendValuationDialog
          row={amending} currency={currency}
          onClose={() => setAmending(null)}
          onSaved={() => { setAmending(null); void load(); }}
        />
      )}
    </Card>
  );
};

const NewApplicationDialog: React.FC<{
  projectId: string; workspaceId: string; currency: string; lastGross: number;
  onClose: () => void; onSaved: () => void;
}> = ({ projectId, workspaceId, currency, lastGross, onClose, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  const [periodTo, setPeriodTo] = useState(todayLocalISO());
  const [gross, setGross] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const amount = Number(gross);
    if (!Number.isFinite(amount) || amount < 0) {
      toast({ title: 'Give the cumulative value', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await applicationsService.create({
        workspace_id: workspaceId,
        project_id: projectId,
        period_to: periodTo,
        gross_valuation: amount,
        currency,
        due_on: dueOn || null,
      });
      onSaved();
    } catch (e) {
      toast({ title: 'Could not raise the application', description: (e as Error).message, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New application</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-period-to`} className="text-xs">Valued To</Label>
            <Input id={`${uid}-period-to`} type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Cumulative value of work done ({currency})</Label>
            <Input inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} placeholder="0.00" />
            <p className="text-xs text-muted-foreground">
              Everything done to date, not just this period — retention and what has already been
              certified are taken off automatically.
              {lastGross > 0 && <> The last application was valued at {formatMoney(lastGross, currency)}.</>}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-due-on`} className="text-xs">Payment Due By</Label>
            <Input id={`${uid}-due-on`} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Raise'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const CertifyDialog: React.FC<{
  row: ApplicationRow; currency: string; workspaceId: string | null; onClose: () => void; onSaved: () => void;
}> = ({ row, currency, workspaceId, onClose, onSaved }) => {
  const { toast } = useToast();
  const [amount, setAmount] = useState(String(n(row.net_due)));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 0) {
      toast({ title: 'Give the certified amount', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      // Amount and status move together: the DB refuses a certified application with no amount.
      await applicationsService.certify(row.id, value);
      onSaved();
    } catch (e) {
      if (workspaceId && isApprovalRefusal(e)) {
        try {
          const r = await raiseProjectApproval({
            workspaceId, subject: 'project_application', table: 'project_applications',
            id: row.id, amount: n(row.gross_valuation),
            reason: `Application ${row.reference ?? ''} — to certify ${formatMoney(value, currency)} against a claim of ${formatMoney(n(row.gross_valuation), currency)}`.trim(),
          });
          toast({
            title: r === 'raised' ? 'Approval requested' : 'Already waiting for approval',
            description: 'An approver signs it under Finance → Approvals; then record the certified amount again.',
          });
          onClose();
          return;
        } catch (err) {
          toast({ title: 'Could not request approval', description: (err as Error).message, variant: 'destructive' });
          setSaving(false);
          return;
        }
      }
      toast({ title: 'Could not record it', description: (e as Error).message, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Certified amount — {row.reference}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Certified ({currency})</Label>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              We claimed {formatMoney(n(row.net_due), currency)}. Enter what the payer actually
              certified — the difference is recorded, not hidden.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Record'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/**
 * Correct the claimed valuation on an application the payer has not answered yet.
 *
 * The alternative was delete-and-re-raise, which burns the `reference` the assign-reference
 * trigger issued and leaves a gap in a sequence the payer reads. The reference does NOT change:
 * it is what they quote back.
 */
const AmendValuationDialog: React.FC<{
  row: ApplicationRow; currency: string; onClose: () => void; onSaved: () => void;
}> = ({ row, currency, onClose, onSaved }) => {
  const { toast } = useToast();
  const [gross, setGross] = useState(String(n(row.gross_valuation)));
  const [saving, setSaving] = useState(false);

  // Belt and braces with the row action's own gate: an answered application is a record of what
  // the payer said, and amending the claim underneath it would rewrite the disagreement.
  const answered = row.certified_amount !== null || row.status === 'certified'
    || row.status === 'paid' || row.status === 'disputed';

  const save = async () => {
    const value = Number(gross);
    if (!Number.isFinite(value) || value < 0) {
      toast({ title: 'Give the cumulative gross value', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await applicationsService.setValuation(row.id, value);
      onSaved();
    } catch (e) {
      toast({ title: 'Could not amend it', description: (e as Error).message, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Amend valuation — {row.reference}</DialogTitle></DialogHeader>
        {answered ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              The payer has already answered this application, so the claim behind their answer
              cannot be changed. Raise the correction on the next valuation — it is cumulative,
              so the next claim carries it.
            </p>
            <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={onClose}><X />Close</Button></div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Gross valuation to date ({currency})</Label>
              <Input inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Retention, previously-certified and the net due are re-derived from this. The
                reference {row.reference} does not change — it is what the payer quotes back.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
