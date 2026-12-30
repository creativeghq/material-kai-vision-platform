/**
 * Callbacks and warranty claims for one customer (#437).
 *
 * Three money outcomes were booked identically as "a job". The cause decides which one this is,
 * and an undecided cause is UNKNOWN rather than ours — defaulting it to internal rework writes off
 * every supplier recovery in the pile.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, LifeBuoy, Plus, X } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { WorkPanelError, WorkPanelForm, WorkPanelHeader, WorkPanelLoading } from './WorkPanelHeader';
import { formatDate } from '@/utils/datetime';
import { parseDecimal } from '@/utils/decimal';
import {
  warrantyClaimService, CAUSE_LABEL, OUTCOME_LABEL, WINDOW_LABEL, URGENCY_LABEL,
  CLAIM_STATUS_LABEL, causeIsDecided, outcomeIsUnknown, claimNeedsWork, isInsideWindow,
  RETROSPECTIVE_ATTACH,
  type ClaimCustomer, type WarrantyClaim, type ClaimPosition, type ClaimCause, type Urgency, type ClaimStatus,
} from '@/modules/crm/services/warrantyClaimService';
import { ClaimBatch, ClaimPhotos } from './ClaimEvidence';
import { assetsService, type EmployeeOption } from '@/services/assetsService';
import { ordersService } from '@/modules/finance/services/ordersService';
import { getErrorMessage } from '@/utils/errorText';

const CAUSES: ClaimCause[] = ['workmanship', 'product_failure', 'customer_change', 'undetermined'];
const URGENCIES: Urgency[] = ['low', 'normal', 'high', 'emergency'];
/** `assigned` is not offered: it is what assigning someone MEANS, and a status you can set without
 *  naming a fitter is a claim that looks handled and has nobody on it. */
const SETTABLE_STATUSES: ClaimStatus[] = ['reported', 'scheduled', 'resolved', 'rejected'];

const ClaimFigure: React.FC<{
  label: string; value: number | null; disabled: boolean; onSave: (n: number | null) => void;
}> = ({ label, value, disabled, onSave }) => {
  const [text, setText] = useState(value == null ? '' : String(value));
  const commit = () => {
    const n = parseDecimal(text);
    if (text.trim() !== '' && (n === null || n < 0)) { setText(value == null ? '' : String(value)); return; }
    if (n !== (value == null ? null : Number(value))) onSave(n);
  };
  return (
    <label className="flex items-center gap-2">
      <span>{label}</span>
      <Input inputMode="decimal" className="h-8 w-28 text-right text-xs tabular-nums" value={text} disabled={disabled}
        onChange={(e) => setText(e.target.value)} onBlur={commit} />
    </label>
  );
};

export const WarrantyClaimsCard: React.FC<{ workspaceId: string; companyId?: string; contactId?: string }> = ({
  workspaceId, companyId, contactId,
}) => {
  const customer = useMemo<ClaimCustomer | null>(
    () => (companyId ? { companyId } : contactId ? { contactId } : null), [companyId, contactId]);
  const { toast } = useToast();
  const [claims, setClaims] = useState<WarrantyClaim[]>([]);
  const [positions, setPositions] = useState<Record<string, ClaimPosition>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState({ description: '', urgency: 'normal' as Urgency, installedOn: '', lineId: '' });
  const [saleLines, setSaleLines] = useState<Awaited<ReturnType<typeof ordersService.listCustomerSaleLines>>>([]);
  const [installers, setInstallers] = useState<EmployeeOption[]>([]);
  const needsLines = formOpen || claims.some((c) => c.cause === 'product_failure' && !c.order_item_id);

  const load = useCallback(async (quiet = false) => {
    if (!workspaceId || !customer) return;
    if (!quiet) setLoading(true);
    try {
      const rows = await warrantyClaimService.listForCustomer(workspaceId, customer);
      setClaims(rows); setFailed(false);
      const entries = await Promise.all(rows.map(async (c) => [
        c.id, await warrantyClaimService.position(c.id).catch(() => null),
      ] as const));
      setPositions(Object.fromEntries(entries.filter((e) => e[1]) as [string, ClaimPosition][]));
    } catch {
      setClaims([]); setPositions({}); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId, customer]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let live = true;
    if (!workspaceId) return;
    assetsService.listEmployees(workspaceId)
      .then((rows) => { if (live) setInstallers(rows); })
      .catch(() => { if (live) setInstallers([]); });
    return () => { live = false; };
  }, [workspaceId]);

  useEffect(() => {
    let live = true;
    if (!needsLines || !workspaceId || !customer) return;
    ordersService.listCustomerSaleLines({ workspaceId, ...customer })
      .then((rows) => { if (live) setSaleLines(rows); })
      .catch((err) => {
        if (live) toast({ title: 'Could not read the orders of this customer', description: (err as Error)?.message, variant: 'destructive' });
      });
    return () => { live = false; };
  }, [needsLines, workspaceId, customer, toast]);

  const guard = async (fn: () => Promise<unknown>, title: string) => {
    setBusy(true);
    try { await fn(); await load(true); } catch (err: unknown) {
      toast({
        title, description: getErrorMessage(err), variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const create = () => guard(async () => {
    if (!draft.description.trim() || !customer) return;
    const order = saleLines.find((o) => o.items.some((i) => i.id === draft.lineId));
    await warrantyClaimService.create({
      orderId: order?.id ?? null,
      orderItemId: order ? draft.lineId : null,
      productId: order?.items.find((i) => i.id === draft.lineId)?.product_id ?? null,
      workspaceId,
      customer,
      description: draft.description.trim(),
      urgency: draft.urgency,
      installedOn: draft.installedOn || null,
    });
    setDraft({ description: '', urgency: 'normal', installedOn: '', lineId: '' });
    setFormOpen(false);
  }, 'Could not raise the claim');

  const openForm = () => setFormOpen(true);

  return (
    <Card>
      <WorkPanelHeader
        icon={LifeBuoy}
        title="Callbacks and warranty claims"
        description={<>Our workmanship, a failed product, or a change of mind — three different money outcomes. {RETROSPECTIVE_ATTACH}</>}
        action={!formOpen && !loading && !failed && claims.length > 0 && (
          <Button size="sm" variant="outline" onClick={openForm}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Raise a claim
          </Button>
        )}
      />

      <CardContent className="p-0">
        {loading && <WorkPanelLoading />}

        {!loading && failed && (
          <WorkPanelError>
            The claims could not be read just now. That is not a statement that none are open.
          </WorkPanelError>
        )}

        {!loading && !failed && formOpen && (
          <WorkPanelForm>
            <div>
              <Label htmlFor="wc-desc">What happened</Label>
              <Input id="wc-desc" className="mt-1 h-8 w-64 text-xs" value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="wc-urg">Urgency</Label>
              <Select value={draft.urgency} onValueChange={(v) => setDraft((d) => ({ ...d, urgency: v as Urgency }))}>
                <SelectTrigger id="wc-urg" className="mt-1 h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {URGENCIES.map((u) => <SelectItem key={u} value={u}>{URGENCY_LABEL[u]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="wc-installed">Installed On</Label>
              <Input id="wc-installed" type="date" className="mt-1 h-8 w-40 text-xs" value={draft.installedOn}
                onChange={(e) => setDraft((d) => ({ ...d, installedOn: e.target.value }))} />
            </div>
            {saleLines.length > 0 && (
              <div>
                <Label htmlFor="wc-line">What We Sold</Label>
                <Select value={draft.lineId || 'none'} onValueChange={(v) => setDraft((d) => ({ ...d, lineId: v === 'none' ? '' : v }))}>
                  <SelectTrigger id="wc-line" className="mt-1 h-8 w-64 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not Linked to an Order</SelectItem>
                    {saleLines.flatMap((o) => o.items.map((i) => (
                      <SelectItem key={i.id} value={i.id}>{o.order_number || 'Order'} · {i.description}</SelectItem>
                    )))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button size="sm" onClick={create} disabled={busy || !draft.description.trim()}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Raise a claim
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFormOpen(false)} disabled={busy}><X />Cancel</Button>
          </WorkPanelForm>
        )}

        {!loading && !failed && claims.length === 0 && !formOpen && (
          <HubEmptyState
            icon={LifeBuoy}
            title="No callbacks on record"
            description="A post-install defect is one of three things, and today it lives in WhatsApp. Raising it here is what tells them apart later."
            action={(
              <Button size="sm" onClick={openForm}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Raise a claim
              </Button>
            )}
          />
        )}

        {!loading && !failed && claims.length > 0 && (
        <div className="space-y-2 p-4 text-xs">
        {claims.map((c) => {
          const p = positions[c.id] ?? null;
          return (
            <div
              key={c.id}
              className={`space-y-1 rounded-md border p-2 ${
                claimNeedsWork(p)
                  ? 'border-primary/40 bg-primary/5 text-primary'
                  : 'border-hairline bg-surface-sunken text-muted-foreground'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                {claimNeedsWork(p)
                  ? <AlertTriangle className="h-3.5 w-3.5" />
                  : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span className="font-medium">{c.description}</span>
                {c.asset && <span>{c.asset.name}{c.asset.serial_number ? ` (S/N ${c.asset.serial_number})` : ''}</span>}
                {c.source === 'customer' && <Badge variant="info">Reported by the Customer</Badge>}
                <Badge variant="neutral">{CLAIM_STATUS_LABEL[c.status]}</Badge>
                <Badge variant={c.urgency === 'emergency' ? 'error' : 'neutral'}>
                  {URGENCY_LABEL[c.urgency]}
                </Badge>
                <span className="tabular-nums">reported {formatDate(c.reported_on)}</span>
                {p && (
                  <Badge variant={isInsideWindow(p.callback_window) ? 'info' : 'neutral'}>
                    {WINDOW_LABEL[p.callback_window]}
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={c.cause ?? 'none'}
                  disabled={busy}
                  onValueChange={(v) => v !== 'none' && guard(
                    () => warrantyClaimService.setCause(c.id, v as ClaimCause),
                    'Could not record the cause',
                  )}
                >
                  <SelectTrigger className="h-8 w-56 text-xs" aria-label={`Cause of ${c.description}`}>
                    <SelectValue placeholder="Cause Not Decided" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" disabled>Cause Not Decided</SelectItem>
                    {CAUSES.map((k) => <SelectItem key={k} value={k}>{CAUSE_LABEL[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
                {p && (
                  <Badge variant={outcomeIsUnknown(p) ? 'warning' : 'success'}>
                    {OUTCOME_LABEL[p.money_outcome]}
                  </Badge>
                )}
                {!causeIsDecided(c.cause) && (
                  <span>Not ours by default — that is what writes off the supplier recoveries.</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={c.installer_employee_id ?? 'none'}
                  disabled={busy || installers.length === 0}
                  onValueChange={(v) => v !== 'none' && guard(
                    () => warrantyClaimService.assign(c.id, { installerEmployeeId: v }, c.status),
                    'Could not assign the callback',
                  )}
                >
                  <SelectTrigger className="h-8 w-56 text-xs" aria-label={`Fitter for ${c.description}`}>
                    <SelectValue placeholder={installers.length === 0 ? 'No one to assign yet' : 'Not assigned'} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" disabled>Not assigned</SelectItem>
                    {installers.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                  </SelectContent>
                </Select>

                <Select
                  value={c.status}
                  disabled={busy}
                  onValueChange={(v) => guard(
                    () => warrantyClaimService.setStatus(c.id, v as ClaimStatus),
                    'Could not change the status',
                  )}
                >
                  <SelectTrigger className="h-8 w-40 text-xs" aria-label={`Status of ${c.description}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {c.status === 'assigned' && (
                      <SelectItem value="assigned" disabled>{CLAIM_STATUS_LABEL.assigned}</SelectItem>
                    )}
                    {SETTABLE_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{CLAIM_STATUS_LABEL[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {(c.cause === 'workmanship' || c.cause === 'customer_change') && (
                <ClaimFigure
                  key={`${c.id}-${c.cause}`}
                  label={c.cause === 'workmanship' ? 'Rework Hours' : 'Charged to Customer'}
                  value={c.cause === 'workmanship' ? c.rework_hours : c.chargeable_amount}
                  disabled={busy}
                  onSave={(n) => guard(
                    () => warrantyClaimService.setFigures(
                      c.id, c.cause === 'workmanship' ? { rework_hours: n } : { chargeable_amount: n },
                    ),
                    'Could not save the figure',
                  )}
                />
              )}

              {c.cause === 'product_failure' && !c.order_item_id && saleLines.length > 0 && (
                <Select
                  value="none"
                  disabled={busy}
                  onValueChange={(v) => {
                    const order = saleLines.find((o) => o.items.some((i) => i.id === v));
                    if (order) void guard(() => warrantyClaimService.setSource(c.id, {
                      order_id: order.id, order_item_id: v, product_id: order.items.find((i) => i.id === v)?.product_id ?? null,
                    }), 'Could not link the order line');
                  }}
                >
                  <SelectTrigger className="h-8 w-64 text-xs" aria-label={`Order line of ${c.description}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" disabled>Which Line Was It Sold On</SelectItem>
                    {saleLines.flatMap((o) => o.items.map((i) => (
                      <SelectItem key={i.id} value={i.id}>{o.order_number || 'Order'} · {i.description}</SelectItem>
                    )))}
                  </SelectContent>
                </Select>
              )}
              {c.cause === 'product_failure' && (
                <ClaimBatch key={`${c.id}-${c.batch_code ?? ''}`} workspaceId={workspaceId} claim={c} disabled={busy}
                  onSave={(source) => void guard(() => warrantyClaimService.setSource(c.id, source), 'Could not save the batch')} />
              )}
              <ClaimPhotos claimId={c.id} label={c.description} onChanged={() => void load(true)} />

              {!p && <p>The money outcome of this claim could not be read just now.</p>}
              {p && <p>{p.reason}</p>}
              {p && p.missing.length > 0 && (
                <p>Still needs: {p.missing.join(', ')}.</p>
              )}
            </div>
          );
        })}
        </div>
        )}
      </CardContent>
    </Card>
  );
};
