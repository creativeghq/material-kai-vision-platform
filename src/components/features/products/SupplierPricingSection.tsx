import React, { useId, useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Star, Truck, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/core/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import {
  supplierPricingService, type SupplierProductRow, type SupplierProductInput,
} from '@/services/supplierPricingService';
import { Badge } from '@/components/core/ui/badge';
import { HubCellLink, HubEmptyState } from '@/components/core/hub';

/**
 * "Suppliers & pricing" for one product (#324 phase 5).
 *
 * Every row is THIS workspace's own negotiated deal with that supplier — private, and never
 * written by a manufacturer publishing a price. The sourcing resolver reads these rows
 * preferred-first, then cheapest, and MOQ/lead time feed the procurement flow.
 */
interface Props { productId: string; workspaceId: string }

export const SupplierPricingSection: React.FC<Props> = ({ productId, workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<SupplierProductRow[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [suppliersFailed, setSuppliersFailed] = useState(false);
  const [enforceMoq, setEnforceMoq] = useState(false);
  const [moqSaving, setMoqSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<SupplierProductRow | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, moq] = await Promise.all([
        supplierPricingService.listForProduct(productId),
        supplierPricingService.getEnforceMoq(productId).catch(() => false),
      ]);
      setRows(list);
      setEnforceMoq(moq);
    } catch (e: any) {
      toast({ title: 'Failed to load suppliers', description: e?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [productId, toast]);

  // #368 PD-7. An async write behind a Switch that was never disabled: two quick toggles race,
  // and whichever request the server finishes LAST decides `products.enforce_moq` — which is
  // not necessarily the one the switch is showing. The switch stays latched until the write
  // this position started has come back.
  const toggleEnforceMoq = async (next: boolean) => {
    if (moqSaving) return;
    setMoqSaving(true);
    setEnforceMoq(next); // optimistic — a switch that lags feels broken
    try {
      await supplierPricingService.setEnforceMoq(productId, next);
    } catch (e: any) {
      setEnforceMoq(!next);
      toast({ title: 'Failed', description: e?.message, variant: 'destructive' });
    } finally { setMoqSaving(false); }
  };

  useEffect(() => { void load(); }, [load]);

  // #368 PD-6. This discarded `error`, so a permission or network failure rendered as "no
  // suppliers" — and an operator looking at an empty dropdown adds a supplier that already
  // exists. An empty list now means empty; a failure says so.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from('crm_companies')
        .select('id, name').eq('workspace_id', workspaceId).eq('is_supplier', true).order('name');
      if (cancelled) return;
      if (error) {
        setSuppliersFailed(true);
        setSuppliers([]);
        toast({
          title: 'Could not load suppliers',
          description: `${error.message} — the list below is incomplete, not empty.`,
          variant: 'destructive',
        });
        return;
      }
      setSuppliersFailed(false);
      setSuppliers((data ?? []) as Array<{ id: string; name: string }>);
    })();
    return () => { cancelled = true; };
  }, [workspaceId, toast]);

  const remove = async (row: SupplierProductRow) => {
    setBusyId(row.id);
    try {
      await supplierPricingService.remove(row.id);
      await load();
    } catch (e: any) {
      toast({ title: 'Failed', description: e?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  };

  const prefer = async (row: SupplierProductRow) => {
    setBusyId(row.id);
    try {
      await supplierPricingService.setPreferred(productId, row.id);
      await load();
    } catch (e: any) {
      toast({ title: 'Failed', description: e?.message, variant: 'destructive' });
    } finally { setBusyId(null); }
  };

  return (
    <Card>
      <CardHeader className="pb-3 flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><Truck className="h-4 w-4 text-primary" /> Suppliers &amp; pricing</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            What each supplier charges you for this product. These are your own agreed costs — they stay private to this workspace.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" className="h-8" onClick={load} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
          <Button size="sm" className="h-8" onClick={() => setEditing('new')}>
            <Plus /> Add supplier
          </Button>
        </div>
      </CardHeader>
      <CardContent className={rows.length ? 'p-0' : undefined}>
        {loading ? (
          <div className="flex items-center gap-2 justify-center py-10 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={Truck}
            title="No suppliers yet"
            description="Record who you buy this product from and what they charge. With more than one, the cheapest available source is the one that prices a quote."
            action={<Button size="sm" onClick={() => setEditing('new')}><Plus /> Add supplier</Button>}
          />
        ) : (
          <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
              <tr className="text-[11px] font-semibold text-muted-foreground">
                <th className="text-left px-4 py-2">Supplier</th>
                <th className="hidden md:table-cell text-left px-4 py-2">Their SKU</th>
                <th className="text-right px-4 py-2">Your Cost</th>
                <th className="hidden sm:table-cell text-right px-4 py-2">MOQ</th>
                <th className="hidden sm:table-cell text-right px-4 py-2">Lead Time</th>
                <th className="px-4 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-hairline last:border-0">
                  <td className="px-4 py-2">
                    {r.supplier_name
                      ? <HubCellLink to={`/crm/companies/${r.supplier_company_id}`} className="break-words">{r.supplier_name}</HubCellLink>
                      : <span className="text-muted-foreground">—</span>}
                    {r.is_preferred && <Badge variant="success" className="ml-2">preferred</Badge>}
                  </td>
                  <td className="hidden md:table-cell px-4 py-2 font-mono text-xs text-muted-foreground">{r.supplier_sku || '—'}</td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                    {r.cost != null ? `${r.cost} ${r.currency}` : <span className="text-muted-foreground">not set</span>}
                  </td>
                  <td className="hidden sm:table-cell px-4 py-2 text-right tabular-nums">{r.moq ?? '—'}</td>
                  <td className="hidden sm:table-cell px-4 py-2 text-right tabular-nums">{r.lead_time_days != null ? `${r.lead_time_days}d` : '—'}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {!r.is_preferred && (
                      <Button size="sm" variant="ghost" className="h-8" disabled={busyId === r.id} onClick={() => prefer(r)} title="Make preferred">
                        <Star className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditing(r)}>Edit</Button>
                    <Button size="sm" variant="ghost" className="h-8 text-destructive" aria-label="Remove supplier" disabled={busyId === r.id} onClick={() => remove(r)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}

        {/* MOQ figures above are inert without this: it decides whether a shortfall of 3
            orders 3, or the supplier's minimum of 50. */}
        {rows.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t">
            <div>
              <Label htmlFor={`moq-${productId}`} className="text-sm">Respect Minimum Order Quantities</Label>
              <p className="text-xs text-muted-foreground">
                When on, ordering this product rounds up to the chosen supplier's MOQ and shows their lead time.
              </p>
            </div>
            <Switch id={`moq-${productId}`} checked={enforceMoq} disabled={moqSaving} onCheckedChange={toggleEnforceMoq} />
          </div>
        )}
      </CardContent>

      <SupplierRowDialog
        open={editing !== null}
        row={editing === 'new' ? null : editing}
        suppliers={suppliers}
        onClose={() => setEditing(null)}
        suppliersFailed={suppliersFailed}
        onSave={async (input, id) => {
          await supplierPricingService.upsert(productId, input, id);
          setEditing(null);
          await load();
        }}
      />
    </Card>
  );
};

const SupplierRowDialog: React.FC<{
  open: boolean;
  row: SupplierProductRow | null;
  suppliers: Array<{ id: string; name: string }>;
  /** The supplier fetch failed, so an empty list means "unknown", not "none". */
  suppliersFailed: boolean;
  onClose: () => void;
  onSave: (input: SupplierProductInput, id?: string) => Promise<void>;
}> = ({ open, row, suppliers, suppliersFailed, onClose, onSave }) => {
  const uid = useId();
  const { toast } = useToast();
  const [supplierId, setSupplierId] = useState('');
  const [sku, setSku] = useState('');
  const [cost, setCost] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [moq, setMoq] = useState('');
  const [lead, setLead] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSupplierId(row?.supplier_company_id ?? '');
    setSku(row?.supplier_sku ?? '');
    setCost(row?.cost != null ? String(row.cost) : '');
    setCurrency(row?.currency ?? 'EUR');
    setMoq(row?.moq != null ? String(row.moq) : '');
    setLead(row?.lead_time_days != null ? String(row.lead_time_days) : '');
  }, [open, row]);

  const submit = async () => {
    if (!supplierId) { toast({ title: 'Pick a supplier', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await onSave({
        supplier_company_id: supplierId,
        supplier_sku: sku.trim() || null,
        cost: cost.trim() === '' ? null : Number(cost),
        currency,
        moq: moq.trim() === '' ? null : Number(moq),
        lead_time_days: lead.trim() === '' ? null : Number(lead),
        is_preferred: row?.is_preferred ?? false,
      }, row?.id);
    } catch (e: any) {
      toast({ title: 'Save failed', description: e?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{row ? 'Edit supplier' : 'Add supplier'}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-supplier-id`} className="text-xs text-muted-foreground">Supplier</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger id={`${uid}-supplier-id`}><SelectValue placeholder="Choose a supplier" /></SelectTrigger>
              <SelectContent>
                {suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {suppliersFailed && (
              <p className="text-xs text-destructive">
                The supplier list could not be loaded, so this dropdown is incomplete. Reopen this
                dialog before adding one — the supplier you need may already exist.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-sku`} className="text-xs text-muted-foreground">Their SKU</Label>
            <Input id={`${uid}-sku`} value={sku} onChange={(e) => setSku(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-cost`} className="text-xs text-muted-foreground">Your Cost</Label>
              <Input id={`${uid}-cost`} type="number" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-currency`} className="text-xs text-muted-foreground">Currency</Label>
              <Input id={`${uid}-currency`} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-moq`} className="text-xs text-muted-foreground">Minimum Order Qty</Label>
              <Input id={`${uid}-moq`} type="number" value={moq} onChange={(e) => setMoq(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-lead`} className="text-xs text-muted-foreground">Lead Time (Days)</Label>
              <Input id={`${uid}-lead`} type="number" value={lead} onChange={(e) => setLead(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default SupplierPricingSection;
