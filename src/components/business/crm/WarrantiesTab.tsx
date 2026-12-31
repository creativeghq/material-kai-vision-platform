import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { ordersService } from '@/modules/finance/services/ordersService';
import { WarrantyCertificateDialog } from '@/components/business/crm/WarrantyCertificateDialog';
import {
  AlarmClock, CheckCircle2, Download, FileCheck2, FilePlus2, History, Loader2, Paperclip, Plus, ShieldCheck,
  Trash2, Wrench, SkipForward, RefreshCw, X,
} from 'lucide-react';
import { VisitChargeCell, VisitChargeDialog } from '@/components/business/crm/ServiceVisitCharge';
import { Card, CardContent } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { usePermissions } from '@/hooks/usePermissions';
import { serviceVisitBillingService } from '@/services/serviceVisitBillingService';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/core/ui/table';
import { statusTone } from '@/utils/statusTone';
import { useToast } from '@/hooks/use-toast';
import {
  activeCover, customerAssetsService, describeInterval, warrantyEndDate, warrantyState,
  type AssetDetail, type AssetWarranty, type CustomerAsset, type ServiceDueRow,
  type ServiceHistoryRow, type WarrantyKind,
} from '@/services/customerAssetsService';
import { warrantyProgramsService } from '@/services/warrantyProgramsService';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { formatMoney, parseDecimal } from '@/utils/decimal';
import { HubEmptyState, HubQueueButton } from '@/components/core/hub';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { WorkPanelError, WorkPanelHeader, WorkPanelLoading } from '@/modules/crm/components/WorkPanelHeader';
import { getErrorMessage } from '@/utils/errorText';

interface WarrantiesTabProps {
  /** Exactly one of these identifies whose units these are. */
  companyId?: string;
  contactId?: string;
  /** Optional: scope the list to one project (used from the project workbench). */
  projectId?: string;
}

const WARRANTY_KINDS: Array<{ value: WarrantyKind; label: string }> = [
  { value: 'manufacturer', label: 'Manufacturer' },
  { value: 'extended', label: 'Extended' },
  { value: 'installer', label: 'Installer / Labour' },
  { value: 'insurance', label: 'Insurance' },
];

const today = () => todayLocalISO();

/** "in 12 days" / "3 days overdue" — the only place a due date becomes a phrase. */
function dueLabel(row: { due_on: string; days_until_due: number; is_overdue: boolean }): string {
  if (row.is_overdue) {
    const late = Math.abs(row.days_until_due);
    return late === 0 ? 'due today' : `${late} day${late === 1 ? '' : 's'} overdue`;
  }
  if (row.days_until_due === 0) return 'due today';
  return `in ${row.days_until_due} day${row.days_until_due === 1 ? '' : 's'}`;
}

/**
 * Warranties — the customer's installed base (#343): what they own, its cover, its service.
 *
 * Shows what they own, whether it is still under warranty, and what maintenance is coming up.
 * "Next due" is never computed here: it is the open occurrence the server returns, because a
 * second derivation of it on the client is exactly the drift CLAUDE.md forbids.
 */
export const WarrantiesTab: React.FC<WarrantiesTabProps> = ({
  companyId, contactId, projectId,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [logging, setLogging] = useState<ServiceDueRow | null>(null);
  const [assets, setAssets] = useState<CustomerAsset[]>([]);
  const [due, setDue] = useState<ServiceDueRow[]>([]);
  const [history, setHistory] = useState<ServiceHistoryRow[]>([]);
  const [openAsset, setOpenAsset] = useState<AssetDetail | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { canOperateFinance } = usePermissions();
  const [charging, setCharging] = useState<ServiceHistoryRow | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const scope = useMemo(() => ({
    ...(companyId ? { customer_company_id: companyId } : {}),
    ...(contactId ? { customer_contact_id: contactId } : {}),
    ...(projectId ? { project_id: projectId } : {}),
  }), [companyId, contactId, projectId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, d, h] = await Promise.all([
        customerAssetsService.list(scope),
        customerAssetsService.serviceDue(scope),
        customerAssetsService.serviceHistory(scope),
      ]);
      setAssets(a);
      setDue(d);
      setHistory(h);
      setPicked(new Set());
      setFailed(false);
    } catch (err) {
      setFailed(true);
      toast({
        title: 'Could not load warranties',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [scope, toast]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Order lines that already produced a unit. `uq_customer_assets_order_item` is unique on
   * `source_order_item_id` and `register_customer_asset` has no conflict handling, so a second
   * registration for the same line raises 23505 — the picker has to know which lines are spoken
   * for rather than offering them and failing on save.
   */
  const takenLineIds = useMemo(
    () => new Set(assets.map((a) => a.source_order_item_id).filter(Boolean) as string[]),
    [assets],
  );

  const dueByAsset = useMemo(() => {
    const m = new Map<string, ServiceDueRow[]>();
    for (const row of due) {
      const list = m.get(row.asset_id) ?? [];
      list.push(row);
      m.set(row.asset_id, list);
    }
    return m;
  }, [due]);

  const openDetail = async (assetId: string) => {
    try {
      setOpenAsset(await customerAssetsService.get(assetId));
    } catch (err) {
      toast({
        title: 'Could not open the unit',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    }
  };

  const completeService = async (eventId: string, visit: Parameters<typeof customerAssetsService.completeService>[1] | null) => {
    setBusy(true);
    const skip = visit === null;
    try {
      if (skip) await customerAssetsService.skipService(eventId);
      else await customerAssetsService.completeService(eventId, visit);
      setLogging(null);
      toast({ title: skip ? 'Service skipped' : 'Service logged', description: 'The next one has been scheduled.' });
      await load();
      if (openAsset) await openDetail(openAsset.asset.id);
    } catch (err) {
      toast({
        title: 'Could not update the service',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const invoiceVisits = async (visits: ServiceHistoryRow[]) => {
    setBusy(true);
    try {
      const id = await serviceVisitBillingService.invoiceVisits(visits[0].workspace_id, visits.map((v) => v.event_id));
      toast({ title: 'Draft invoice created', description: 'Check it, then issue it when you are ready.' });
      navigate(`/finance/invoices/${id}`);
    } catch (err) {
      toast({ title: 'Could not invoice', description: getErrorMessage(err), variant: 'destructive' });
      await load();
      setBusy(false);
    }
  };
  const pickedVisits = history.filter((h) => picked.has(h.event_id));

  const overdueCount = due.filter((d) => d.is_overdue).length;
  const soonCount = due.filter((d) => !d.is_overdue && d.is_within_lead_time).length;

  return (
    <div className="space-y-4">
      {/* ── The register ──────────────────────────────────────────────────── */}
      <Card>
        <WorkPanelHeader
          icon={ShieldCheck}
          title="Equipment & warranties"
          description={projectId && !companyId && !contactId ? 'Units installed on this project, with their serial, warranty and service history.' : projectId ? 'Units installed on this project for this client, with their serial, warranty and service history.' : 'Units this customer owns, with their serial, warranty and service history.'}
          action={(
            <>
              {due.length > 0 && (
                <HubQueueButton
                  icon={Wrench}
                  title="Service Coming Up"
                  label="Service Coming Up"
                  count={due.length}
                  note={<>
                    {overdueCount > 0 && <span className="text-destructive">{overdueCount} overdue</span>}
                    {overdueCount > 0 && soonCount > 0 && ' · '}
                    {soonCount > 0 && <span>{soonCount} inside the reminder window</span>}
                    {overdueCount === 0 && soonCount === 0 && 'Nothing needs attention yet.'}
                  </>}
                >
                  <div className="overflow-hidden rounded-[var(--radius-panel)] border border-hairline bg-card">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Unit</TableHead>
                          <TableHead>Service</TableHead>
                          <TableHead>Due</TableHead>
                          <TableHead>Where</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {due.map((row) => (
                          <TableRow key={row.event_id}>
                            <TableCell className="font-medium">
                              <button type="button" className="hover:underline text-left" onClick={() => void openDetail(row.asset_id)}>
                                {row.asset_name}
                              </button>
                              {row.serial_number && (
                                <div className="text-xs text-muted-foreground font-mono">{row.serial_number}</div>
                              )}
                            </TableCell>
                            <TableCell>{row.plan_title}</TableCell>
                            <TableCell>
                              <span className={statusTone(row.is_overdue ? 'overdue' : 'due')}>
                                {formatDate(row.due_on)} · {dueLabel(row)}
                              </span>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {[row.project_name, row.location_note].filter(Boolean).join(' · ') || '—'}
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setLogging(row)}>
                                <CheckCircle2 className="h-4 w-4 mr-1" />Done
                              </Button>
                              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Skip ${row.plan_title}`} onClick={() => void completeService(row.event_id, null)}>
                                <SkipForward className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </HubQueueButton>
              )}
              {!loading && assets.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add unit
                </Button>
              )}
            </>
          )}
        />
        <CardContent className="p-0">
          {loading ? (
            <WorkPanelLoading />
          ) : failed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pr-4">
              <WorkPanelError>The units of this customer could not be read just now. That does not mean there are none.</WorkPanelError>
              <Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try again</Button>
            </div>
          ) : assets.length === 0 ? (
            <HubEmptyState
              icon={ShieldCheck}
              title="No units registered yet"
              description={projectId ? "Register what you install here — each unit keeps its serial, its warranty and its service history, and the client's record shows it too. Anything sold on a delivered order registers itself once the product is marked serviceable." : 'A unit is a specific thing this customer owns — with its serial, its warranty and its service history. Anything sold on a delivered order registers itself once the product is marked serviceable.'}
              action={<Button size="sm" onClick={() => setAddOpen(true)}><Plus className="mr-1 h-3.5 w-3.5" /> Add unit</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Cover</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Serial</TableHead>
                  <TableHead>Installed</TableHead>
                  <TableHead>Next Service</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assets.map((a) => {
                  const next = (dueByAsset.get(a.id) ?? [])[0];
                  const cover = activeCover(a.warranties);
                  return (
                    <TableRow key={a.id} className="cursor-pointer" onClick={() => void openDetail(a.id)}>
                      <TableCell className="font-medium">
                        {a.name}
                        {(a.brand || a.model) && (
                          <div className="text-xs text-muted-foreground">
                            {[a.brand, a.model].filter(Boolean).join(' ')}
                          </div>
                        )}
                      </TableCell>
                      {/* The column the tab is named after. `expiring` is its own tone because a
                          warranty two months from lapsing is the one worth a phone call. */}
                      <TableCell className="text-xs">
                        {cover
                          ? <span className={statusTone(warrantyState(cover))}>to {formatDate(cover.ends_on)}</span>
                          : (a.warranties?.length ?? 0) > 0
                            ? <span className={statusTone('expired')}>expired</span>
                            : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      {/* Where this unit came from. The link has been stored on every
                          automatically-registered unit since day one and shown nowhere, so a unit
                          we sold looked exactly like one the customer already owned.
                          An order lives at `/finance/orders/:orderId` and nowhere else — there is
                          no `/admin/finance` route, which is the prefix deepLinkTargets.test.ts
                          was written about after five notification links were found under it. */}
                      <TableCell className="text-xs" onClick={(e) => e.stopPropagation()}>
                        {a.source_order
                          ? (
                            <Link to={`/finance/orders/${a.source_order.id}`} className="text-primary hover:underline">
                              {a.source_order.order_number || 'Order'}
                            </Link>
                          )
                          : <span className="text-muted-foreground">manual</span>}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{a.serial_number || '—'}</TableCell>
                      <TableCell className="text-xs">{a.installed_on || a.purchased_on || '—'}</TableCell>
                      <TableCell className="text-xs">
                        {next
                          ? <span className={statusTone(next.is_overdue ? 'overdue' : 'due')}>{next.plan_title} · {formatDate(next.due_on)}</span>
                          : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className={statusTone(a.status)}>{a.status}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* ── What has already been done, across every unit this customer owns ─────── */}
      {history.length > 0 && (
        <Card>
          <WorkPanelHeader
            icon={History}
            title="Service history"
            description={projectId ? 'Every visit logged against units installed on this project, kept even after the schedule that produced them is removed.' : "Every visit logged against this customer's units, kept even after the schedule that produced them is removed."}
            action={canOperateFinance && pickedVisits.length > 0 && (
              <Button size="sm" disabled={busy} onClick={() => void invoiceVisits(pickedVisits)}>
                {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="mr-1 h-3.5 w-3.5" />}
                Invoice {pickedVisits.length} visit{pickedVisits.length === 1 ? '' : 's'}
              </Button>
            )}
          />
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead className="text-right">Our Cost</TableHead>
                  <TableHead className="text-right">Customer Charge</TableHead>
                  {canOperateFinance && <TableHead className="text-right"></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.event_id}>
                    <TableCell className="text-xs whitespace-nowrap">
                      {formatDate(h.happened_on)}
                      {h.was_late && <span className="ml-1 text-[hsl(var(--accent-text))]">late</span>}
                    </TableCell>
                    <TableCell className="font-medium">
                      <button type="button" className="hover:underline text-left" onClick={() => void openDetail(h.asset_id)}>
                        {h.asset_name}
                      </button>
                    </TableCell>
                    <TableCell>
                      {h.plan_title}
                      {h.plan_removed && (
                        <span className="ml-1 text-xs text-muted-foreground">(schedule removed)</span>
                      )}
                    </TableCell>
                    <TableCell className={statusTone(h.status)}>{h.status}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{h.performed_by_name || '—'}</TableCell>
                    <TableCell className="text-right text-xs">
                      {h.cost != null ? formatMoney(Number(h.cost)) : '—'}
                    </TableCell>
                    <TableCell className="text-right text-xs"><VisitChargeCell visit={h} onEdit={() => setCharging(h)} /></TableCell>
                    {canOperateFinance && (
                      <TableCell className="whitespace-nowrap text-right">
                        {h.billing_status === 'unbilled' && (
                          <span className="inline-flex items-center gap-2">
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => void invoiceVisits([h])}>Invoice visit</Button>
                            <Checkbox aria-label={`Select ${h.plan_title} on ${h.asset_name}`} disabled={busy} checked={picked.has(h.event_id)}
                              onCheckedChange={() => setPicked((prev) => { const next = new Set(prev); if (!next.delete(h.event_id)) next.add(h.event_id); return next; })} />
                          </span>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <AddUnitDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        companyId={companyId}
        contactId={contactId}
        projectId={projectId}
        takenLineIds={takenLineIds}
        onSaved={() => { setAddOpen(false); void load(); }}
      />

      {charging && (
        <VisitChargeDialog key={charging.event_id} visit={charging} onClose={() => setCharging(null)}
          onSaved={() => { setCharging(null); void load(); }} />
      )}

      {logging && (
        <LogServiceDialog
          key={logging.event_id}
          visit={logging}
          busy={busy}
          onClose={() => setLogging(null)}
          onSave={(v) => void completeService(logging.event_id, v)}
        />
      )}

      <AssetDetailDialog
        detail={openAsset}
        onOpenChange={(o) => { if (!o) setOpenAsset(null); }}
        onChanged={async () => { await load(); if (openAsset) await openDetail(openAsset.asset.id); }}
      />
    </div>
  );
};

const LogServiceDialog: React.FC<{
  visit: ServiceDueRow;
  busy: boolean;
  onClose: () => void;
  onSave: (v: { completed_on: string; performed_by_name?: string; cost?: number; notes?: string }) => void;
}> = ({ visit, busy, onClose, onSave }) => {
  const [form, setForm] = useState({ completed_on: today(), performed_by_name: '', cost: '', notes: '' });
  const cost = parseDecimal(form.cost);
  const costInvalid = form.cost.trim() !== '' && (cost === null || cost < 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Log service</DialogTitle>
          <DialogDescription>{visit.plan_title} on {visit.asset_name}, due {formatDate(visit.due_on)}. Saving it schedules the next one.</DialogDescription>
        </DialogHeader>
        <FormGrid>
          <FormField label="Done On" htmlFor="ls-on">
            <Input id="ls-on" type="date" max={today()} value={form.completed_on} onChange={(e) => setForm({ ...form, completed_on: e.target.value })} />
          </FormField>
          <FormField label="Done By" htmlFor="ls-by" optional>
            <Input id="ls-by" value={form.performed_by_name} onChange={(e) => setForm({ ...form, performed_by_name: e.target.value })} />
          </FormField>
          <FormField label="Our Cost" htmlFor="ls-cost" optional hint="What the customer pays is set on the visit afterwards.">
            <Input id="ls-cost" inputMode="decimal" className="text-right tabular-nums" value={form.cost} aria-invalid={costInvalid}
              onChange={(e) => setForm({ ...form, cost: e.target.value })} />
          </FormField>
          <FormField label="Notes" htmlFor="ls-notes" optional className="sm:col-span-2">
            <Textarea id="ls-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
        </FormGrid>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X />Cancel</Button>
          <Button disabled={busy || !form.completed_on || form.completed_on > today() || costInvalid}
            onClick={() => onSave({
              completed_on: form.completed_on,
              performed_by_name: form.performed_by_name.trim() || undefined,
              cost: cost ?? undefined,
              notes: form.notes.trim() || undefined,
            })}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Log service
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ── Add unit ──────────────────────────────────────────────────────────
const AddUnitDialog: React.FC<{
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId?: string;
  contactId?: string;
  projectId?: string;
  takenLineIds: Set<string>;
  onSaved: () => void;
}> = ({ open, onOpenChange, companyId, contactId, projectId, takenLineIds, onSaved }) => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '', brand: '', model: '', serial_number: '',
    installed_on: today(), location_note: '', notes: '',
  });
  // Which sale this unit came off, when it came off one. Optional by design: the dialog exists
  // precisely for units we did NOT sell, so demanding an order would shut out its main case.
  const [saleLines, setSaleLines] = useState<Awaited<ReturnType<typeof ordersService.listCustomerSaleLines>>>([]);
  const [linkedLineId, setLinkedLineId] = useState<string>('');

  useEffect(() => {
    if (!open || !activeWorkspaceId) return;
    let cancelled = false;
    ordersService.listCustomerSaleLines({ workspaceId: activeWorkspaceId, companyId, contactId })
      .then((rows) => { if (!cancelled) setSaleLines(rows); })
      .catch((err) => {
        if (cancelled) return;
        setSaleLines([]);
        toast({ title: 'Could not read the orders of this customer', description: (err as Error)?.message, variant: 'destructive' });
      });
    return () => { cancelled = true; };
  }, [open, activeWorkspaceId, companyId, contactId, toast]);

  /** The picked line, and the order it belongs to — both ids get written onto the unit. */
  const picked = useMemo(() => {
    for (const o of saleLines) {
      const it = o.items.find((i) => i.id === linkedLineId);
      if (it) return { order: o, item: it };
    }
    return null;
  }, [saleLines, linkedLineId]);

  // Naming the unit after the line it came off is what the delivery trigger does, so a manual
  // registration off the same line lands on the same name instead of an empty box.
  useEffect(() => {
    if (picked && !form.name.trim()) setForm((f) => ({ ...f, name: picked.item.description }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await customerAssetsService.register({
        name: form.name.trim(),
        customer_company_id: companyId ?? null,
        customer_contact_id: contactId ?? null,
        project_id: projectId ?? null,
        brand: form.brand.trim() || null,
        model: form.model.trim() || null,
        serial_number: form.serial_number.trim() || null,
        installed_on: form.installed_on || null,
        location_note: form.location_note.trim() || null,
        notes: form.notes.trim() || null,
        // Both ids or neither. `source_order_id` alone would say the unit came off an order
        // without saying which line, which is exactly the half-link the register already had.
        source_order_id: picked?.order.id ?? null,
        source_order_item_id: picked?.item.id ?? null,
        product_id: picked?.item.product_id ?? null,
        supplier_company_id: picked?.item.supplier_company_id ?? null,
      });
      toast({ title: 'Unit registered' });
      setForm({ name: '', brand: '', model: '', serial_number: '', installed_on: today(), location_note: '', notes: '' });
      setLinkedLineId('');
      onSaved();
    } catch (err) {
      toast({
        title: 'Could not register the unit',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add unit</DialogTitle>
          <DialogDescription>
            A unit this customer owns that we did not sell them, or one delivered before
            the register existed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <FormSection title="Unit">
            <FormGrid>
              {saleLines.length > 0 && (
                <FormField
                  label="From an Order"
                  htmlFor="eq-order"
                  hint="Links the unit to the sale it came off, so the order can show its cover and this row can point back at the order."
                  className="sm:col-span-2"
                >
                  <Select value={linkedLineId || 'none'} onValueChange={(v) => setLinkedLineId(v === 'none' ? '' : v)}>
                    <SelectTrigger id="eq-order"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not from an order</SelectItem>
                      {saleLines.map((o) => o.items.map((it) => (
                        <SelectItem key={it.id} value={it.id} disabled={takenLineIds.has(it.id)}>
                          {(o.order_number || 'Order')} · {it.description}
                          {takenLineIds.has(it.id) ? ' — already registered' : ''}
                        </SelectItem>
                      )))}
                    </SelectContent>
                  </Select>
                </FormField>
              )}
              <FormField label="Name" htmlFor="eq-name" className="sm:col-span-2">
                <Input id="eq-name" value={form.name} placeholder="Split air conditioner, living room"
                  onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </FormField>
              <FormField label="Brand" htmlFor="eq-brand">
                <Input id="eq-brand" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
              </FormField>
              <FormField label="Model" htmlFor="eq-model">
                <Input id="eq-model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
              </FormField>
              <FormField label="Serial Number" htmlFor="eq-serial">
                <Input id="eq-serial" value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
              </FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Installation">
            <FormGrid>
              <FormField label="Installed On" htmlFor="eq-installed">
                <Input id="eq-installed" type="date" value={form.installed_on}
                  onChange={(e) => setForm({ ...form, installed_on: e.target.value })} />
              </FormField>
              <FormField label="Location" htmlFor="eq-location">
                <Input id="eq-location" value={form.location_note} placeholder="Second floor, north wall"
                  onChange={(e) => setForm({ ...form, location_note: e.target.value })} />
              </FormField>
              <FormField label="Notes" htmlFor="eq-notes" className="sm:col-span-2">
                <Textarea id="eq-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </FormField>
            </FormGrid>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}><X />Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !form.name.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Register
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ── Detail: warranties + plans ─────────────────────────────────────────────
const AssetDetailDialog: React.FC<{
  detail: AssetDetail | null;
  onOpenChange: (o: boolean) => void;
  onChanged: () => Promise<void>;
}> = ({ detail, onOpenChange, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [certifying, setCertifying] = useState(false);
  const [warranty, setWarranty] = useState({
    kind: 'manufacturer' as WarrantyKind, starts_on: today(), ends_on: '', policy_number: '',
  });
  const [plan, setPlan] = useState({
    title: '', interval_months: '12', lead_days: '14', price_net: '', notify_customer: false, instructions: '',
  });

  const unit = detail?.asset;
  useEffect(() => {
    if (!unit) return;
    let live = true;
    const startsOn = unit.purchased_on ?? unit.delivered_on ?? unit.installed_on ?? today();
    void warrantyProgramsService.coverMonthsFor(unit.workspace_id, [unit.name, unit.brand, unit.model].filter(Boolean).join(' '), unit.product_id)
      .then((m) => (m ? warrantyEndDate(startsOn, m) : null))
      .then((end) => { if (live && end) setWarranty((w) => (w.ends_on ? w : { ...w, starts_on: startsOn, ends_on: end })); })
      .catch(() => { /* the end date stays empty and is asked for */ });
    return () => { live = false; };
  }, [unit]);

  if (!detail) return null;
  const { asset, warranties, plans, events } = detail;

  const run = async (fn: () => Promise<unknown>, okTitle: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ title: okTitle });
      await onChanged();
    } catch (err) {
      toast({
        title: 'That did not save',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const addWarranty = () => {
    if (!warranty.ends_on) return;
    return run(() => customerAssetsService.saveWarranty({
      asset_id: asset.id,
      kind: warranty.kind,
      starts_on: warranty.starts_on,
      ends_on: warranty.ends_on,
      policy_number: warranty.policy_number.trim() || null,
    }), 'Warranty added');
  };

  const addPlan = () => {
    const months = Number(plan.interval_months);
    const leadDays = plan.lead_days.trim() === '' ? 14 : Number(plan.lead_days);
    const price = parseDecimal(plan.price_net);
    if (!plan.title.trim()) return;
    if (plan.price_net.trim() !== '' && (price === null || price < 0)) {
      toast({ title: 'The price must be a number, zero or more.', variant: 'destructive' });
      return;
    }
    if (!Number.isInteger(months) || months <= 0 || !Number.isInteger(leadDays) || leadDays < 0 || leadDays > 365) {
      toast({ title: 'Use whole months, and 0 to 365 days of notice.', variant: 'destructive' });
      return;
    }
    return run(() => customerAssetsService.savePlan({
      asset_id: asset.id,
      title: plan.title.trim(),
      instructions: plan.instructions.trim() || null,
      interval_months: months,
      interval_days: null,
      lead_days: leadDays,
      notify_customer: plan.notify_customer,
      price_net: price,
      anchor_date: asset.installed_on ?? asset.delivered_on ?? asset.purchased_on ?? today(),
    }), 'Schedule added');
  };

  const history = events.filter((e) => e.status !== 'due').slice(0, 8);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{asset.name}</DialogTitle>
          <DialogDescription>
            {[asset.brand, asset.model, asset.serial_number].filter(Boolean).join(' · ') || 'No model details recorded'}
          </DialogDescription>
        </DialogHeader>

        {/* Retiring a unit keeps its whole history; deleting it is refused by the database
            once any service has been logged, so this is the control that gets used. */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Status</span>
          <Select
            value={asset.status}
            disabled={busy}
            onValueChange={(v) => void run(
              () => customerAssetsService.update(asset.id, { status: v as CustomerAsset['status'] }),
              'Status updated',
            )}
          >
            <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="removed">Removed</SelectItem>
              <SelectItem value="replaced">Replaced</SelectItem>
              <SelectItem value="decommissioned">Decommissioned</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">
            Retiring keeps the service history; deleting the unit would erase it.
          </span>
        </div>

        {/* Warranties */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Warranty</h3>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setCertifying(true)}>
              <FileCheck2 className="mr-1 h-3.5 w-3.5" />Issue certificate
            </Button>
          </div>
          {certifying && (
            <WarrantyCertificateDialog workspaceId={asset.workspace_id} assetId={asset.id} onClose={() => setCertifying(false)} onIssued={onChanged} />
          )}
          {warranties.length === 0 ? (
            <p className="text-sm text-muted-foreground"><NoneYet>No warranty recorded.</NoneYet></p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kind</TableHead>
                  <TableHead>Cover</TableHead>
                  <TableHead>Policy</TableHead>
                  <TableHead>Certificate</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {warranties.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell className="capitalize">{w.kind}</TableCell>
                    <TableCell className="text-xs">{formatDate(w.starts_on)} → {formatDate(w.ends_on)}{w.start_source === 'order_date' && <span className="block text-muted-foreground">Provisional until delivery</span>}</TableCell>
                    <TableCell className="font-mono text-xs">{w.policy_number || '—'}</TableCell>
                    <TableCell>
                      <WarrantyDocumentCell warranty={w} busy={busy} onChanged={onChanged} />
                    </TableCell>
                    <TableCell className={statusTone(warrantyState(w) === 'expiring' ? 'warning' : warrantyState(w))}>
                      {warrantyState(w)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button aria-label="Delete" size="sm" variant="ghost" disabled={busy}
                        onClick={() => { if (confirm('Remove this warranty?')) void run(() => customerAssetsService.deleteWarranty(w.id), 'Warranty removed'); }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <FormField label="Kind" htmlFor="wr-kind" className="w-40">
              <Select value={warranty.kind} onValueChange={(v) => setWarranty({ ...warranty, kind: v as WarrantyKind })}>
                <SelectTrigger id="wr-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {WARRANTY_KINDS.map((k) => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Starts" htmlFor="wr-starts">
              <Input id="wr-starts" type="date" value={warranty.starts_on} onChange={(e) => setWarranty({ ...warranty, starts_on: e.target.value })} />
            </FormField>
            <FormField label="Ends" htmlFor="wr-ends">
              <Input id="wr-ends" type="date" value={warranty.ends_on} onChange={(e) => setWarranty({ ...warranty, ends_on: e.target.value })} />
            </FormField>
            <FormField label="Policy no." htmlFor="wr-policy" optional>
              <Input id="wr-policy" value={warranty.policy_number} onChange={(e) => setWarranty({ ...warranty, policy_number: e.target.value })} />
            </FormField>
            <Button variant="outline" disabled={busy || !warranty.ends_on} onClick={() => void addWarranty()}>
              <Plus className="h-4 w-4 mr-1" />Add
            </Button>
          </div>
        </section>

        {/* Service plans */}
        <section className="space-y-2 pt-2">
          <h3 className="text-sm font-semibold flex items-center gap-2"><Wrench className="h-4 w-4" />Service schedule</h3>
          {plans.length === 0 ? (
            <p className="text-sm text-muted-foreground"><NoneYet>No recurring service scheduled.</NoneYet></p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>What</TableHead>
                  <TableHead>How often</TableHead>
                  <TableHead>Next Due</TableHead>
                  <TableHead>Remind</TableHead>
                  <TableHead className="text-right">Price per Visit</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plans.map((p) => {
                  const open = events.find((e) => e.plan_id === p.id && e.status === 'due');
                  return (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium">{p.title}</TableCell>
                      <TableCell>{describeInterval(p)}</TableCell>
                      <TableCell className="text-xs">{formatDate(open?.due_on)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.lead_days}d before{p.notify_customer ? ' · customer too' : ''}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">{p.price_net == null ? '—' : formatMoney(Number(p.price_net))}</TableCell>
                      <TableCell className="text-right">
                        <Button aria-label="Delete" size="sm" variant="ghost" disabled={busy}
                          onClick={() => { if (confirm('Remove this service schedule? Past visits are kept.')) void run(() => customerAssetsService.deletePlan(p.id), 'Schedule removed'); }}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <FormField label="What needs doing" htmlFor="sp-title" className="min-w-48 flex-1">
              <Input id="sp-title" value={plan.title} placeholder="Clean the filters" onChange={(e) => setPlan({ ...plan, title: e.target.value })} />
            </FormField>
            <FormField label="Every (Months)" htmlFor="sp-interval" className="w-28">
              <Input id="sp-interval" type="number" min={1} value={plan.interval_months}
                onChange={(e) => setPlan({ ...plan, interval_months: e.target.value })} />
            </FormField>
            <FormField label="Remind (days)" htmlFor="sp-lead" className="w-28">
              <Input id="sp-lead" type="number" min={0} value={plan.lead_days}
                onChange={(e) => setPlan({ ...plan, lead_days: e.target.value })} />
            </FormField>
            <FormField label="Net Price" htmlFor="sp-price" optional className="w-28">
              <Input id="sp-price" inputMode="decimal" className="text-right tabular-nums" value={plan.price_net}
                onChange={(e) => setPlan({ ...plan, price_net: e.target.value })} />
            </FormField>
            <div className="flex items-center gap-2 pb-2">
              <Switch id="notify-customer" checked={plan.notify_customer}
                onCheckedChange={(v) => setPlan({ ...plan, notify_customer: v })} />
              <Label htmlFor="notify-customer" className="text-xs">Email the customer too</Label>
            </div>
            <Button variant="outline" disabled={busy || !plan.title.trim()} onClick={() => void addPlan()}>
              <Plus className="h-4 w-4 mr-1" />Add
            </Button>
          </div>
        </section>

        {/* History */}
        {history.length > 0 && (
          <section className="space-y-2 pt-2">
            <h3 className="text-sm font-semibold flex items-center gap-2"><AlarmClock className="h-4 w-4" />History</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Due</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>On</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs">{formatDate(e.due_on)}</TableCell>
                    <TableCell className={statusTone(e.status)}>{e.status}</TableCell>
                    <TableCell className="text-xs">{formatDate(e.completed_on)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{e.notes || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
};

// ── Warranty certificate ───────────────────────────────────────────────────
/**
 * Upload / view / remove the certificate for one warranty. The file lives in the private
 * `pdf-documents` bucket; the row stores bucket + path and NEVER a URL, so nothing here can
 * expire. Viewing mints a short-lived signed URL on demand.
 */
const WarrantyDocumentCell: React.FC<{
  warranty: AssetWarranty;
  busy: boolean;
  onChanged: () => Promise<void>;
}> = ({ warranty, busy, onChanged }) => {
  const { toast } = useToast();
  const [working, setWorking] = useState(false);
  const inputId = `warranty-doc-${warranty.id}`;

  const fail = (err: unknown) => toast({
    title: 'That did not work',
    description: getErrorMessage(err),
    variant: 'destructive',
  });

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    try {
      await customerAssetsService.uploadWarrantyDocument(warranty.id, file);
      toast({ title: 'Certificate attached' });
      await onChanged();
    } catch (err) { fail(err); } finally { setWorking(false); }
  };

  const view = async () => {
    setWorking(true);
    try {
      const url = await customerAssetsService.warrantyDocumentUrl(warranty.id);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) { fail(err); } finally { setWorking(false); }
  };

  const detach = async () => {
    if (!confirm('Remove this warranty certificate? The file is deleted.')) return;
    setWorking(true);
    try {
      await customerAssetsService.deleteWarrantyDocument(warranty.id);
      toast({ title: 'Certificate removed' });
      await onChanged();
    } catch (err) { fail(err); } finally { setWorking(false); }
  };

  const disabled = busy || working;

  return (
    <div className="flex items-center gap-1">
      <input
        id={inputId}
        type="file"
        className="hidden"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }}
      />
      {warranty.document_path ? (
        <>
          <Button aria-label="Download" size="sm" variant="ghost" disabled={disabled} onClick={() => void view()}>
            {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          </Button>
          <Button aria-label="Delete" size="sm" variant="ghost" disabled={disabled} onClick={() => void detach()}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" disabled={disabled} asChild={false}
          onClick={() => document.getElementById(inputId)?.click()}>
          {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
          <span className="ml-1 text-xs">Attach</span>
        </Button>
      )}
    </div>
  );
};

export default WarrantiesTab;
