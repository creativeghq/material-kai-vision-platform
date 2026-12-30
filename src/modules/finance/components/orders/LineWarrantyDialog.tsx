import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { warrantyProgramsService } from '@/services/warrantyProgramsService';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import {
  customerAssetsService, warrantyEndDate, type OrderAssetRow, type WarrantyKind,
} from '@/services/customerAssetsService';
import { todayLocalISO, toLocalISODate } from '@/utils/datetime';
import type { OrderItem, Order } from '@/modules/finance/services/ordersService';

/** Put one sold line under warranty — the order-side half of the installed base (#343). */
export const LineWarrantyDialog: React.FC<{
  order: Order;
  item: OrderItem;
  existing: OrderAssetRow | null;
  onClose: () => void;
  onSaved: () => void;
}> = ({ order, item, existing, onClose, onSaved }) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [months, setMonths] = useState('');
  const undelivered = Number(item.quantity_delivered ?? 0) <= 0;
  const [startsOn, setStartsOn] = useState(() =>
    (undelivered && order.created_at ? toLocalISODate(new Date(order.created_at)) : todayLocalISO()));
  const [datesTyped, setDatesTyped] = useState(false);
  // `ends_on` is the FIELD, not a computed display: it is what gets stored and what the customer
  // can hold us to. "Cover (months)" below is a convenience that asks the database to fill it in.
  const [endsOn, setEndsOn] = useState('');
  const [kind, setKind] = useState<WarrantyKind>('manufacturer');
  const [resolving, setResolving] = useState(false);

  // Adopt whatever is already on record: the existing cover when this line has one, otherwise the
  // product's declared default. An existing period loads its STORED dates — no months are
  // back-derived from them, because "how many months is 2026-01-31 → 2026-02-28" has no single
  // right answer and guessing one would silently move the end date on the next save.
  useEffect(() => {
    let cancelled = false;
    // Deliberately NOT `activeCover`: this is an edit form, so a lapsed period must still load —
    // extending an expired warranty is the reason you would open it.
    const current = (existing?.warranties ?? [])
      .slice()
      .sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0] ?? null;
    if (current) {
      setKind(current.kind); setStartsOn(current.starts_on); setEndsOn(current.ends_on);
      return () => { cancelled = true; };
    }
    void (async () => {
      const d = await warrantyProgramsService.coverMonthsFor(order.workspace_id, item.description ?? '', item.product_id).catch(() => null);
      if (cancelled || d == null || d <= 0) return;
      setMonths(String(d));
      const end = await warrantyEndDate(startsOn, d).catch(() => null);
      if (!cancelled && end) setEndsOn(end);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.product_id, existing]);

  /** Fill the end date from a month count — the DATABASE does the arithmetic, never this file. */
  const applyMonths = async (raw: string, from: string) => {
    const n = Number(raw);
    if (!from || !Number.isFinite(n) || n <= 0) return;
    setResolving(true);
    try {
      const end = await warrantyEndDate(from, n);
      if (end) setEndsOn(end);
    } catch {
      /* leave the operator's own end date alone; it is the field that counts */
    } finally { setResolving(false); }
  };

  // A unit has to belong to somebody. An order with neither a customer company nor a contact has
  // nobody to register it against, and saying so up front beats a 400 from the RPC.
  const hasCustomer = !!(order.customer_company_id || order.customer_contact_id);
  const provisional = undelivered && !datesTyped && Number(months) >= 1;

  const save = async () => {
    if (!endsOn || !hasCustomer) return;
    setSaving(true);
    try {
      await customerAssetsService.warrantOrderLine({
        order_id: order.id,
        order_item_id: item.id,
        // Reuse the unit this line already produced. Registering a second one against the same
        // line is a 23505 — which is what saving from the "covered to …" button used to do.
        asset_id: existing?.id ?? null,
        name: item.description,
        customer_company_id: order.customer_company_id,
        customer_contact_id: order.customer_contact_id,
        project_id: order.project_id ?? null,
        product_id: item.product_id ?? null,
        supplier_company_id: item.supplier_company_id ?? null,
        quantity: Number(item.quantity) || 1,
        purchased_on: order.created_at ? toLocalISODate(new Date(order.created_at)) : null,
        starts_on: startsOn,
        ends_on: endsOn,
        kind,
        provisional_months: provisional ? Math.trunc(Number(months)) : null,
      });
      toast({ title: 'Warranty recorded', description: `${item.description} — covered to ${endsOn}.` });
      onSaved();
    } catch (err: any) {
      toast({ title: 'Could not record the warranty', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? 'Warranty' : 'Add warranty'}</DialogTitle>
          <DialogDescription>
            {hasCustomer
              ? <>Registers <span className="text-foreground">{item.description}</span> in the customer’s installed base, linked to this order and line.</>
              : 'This order has no customer, so there is nobody to register the unit against. Set a customer on the order first.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormGrid>
            <FormField label="Type" htmlFor="wr-kind">
              <Select value={kind} onValueChange={(v) => setKind(v as WarrantyKind)}>
                <SelectTrigger id="wr-kind" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="manufacturer">Manufacturer</SelectItem>
                  <SelectItem value="extended">Extended</SelectItem>
                  <SelectItem value="installer">Installer / Labour</SelectItem>
                  <SelectItem value="insurance">Insurance</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Cover (Months)" htmlFor="wr-months">
              <Input id="wr-months" type="number" min="1" step="1" className="h-9" value={months}
                placeholder="24"
                onChange={(e) => setMonths(e.target.value)}
                onBlur={(e) => void applyMonths(e.target.value, startsOn)} />
            </FormField>
            <FormField label="Starts On" htmlFor="wr-start">
              <Input id="wr-start" type="date" className="h-9" value={startsOn}
                onChange={(e) => { setStartsOn(e.target.value); setDatesTyped(true); }}
                onBlur={(e) => void applyMonths(months, e.target.value)} />
            </FormField>
            <FormField label="Ends On" htmlFor="wr-end">
              <Input id="wr-end" type="date" className="h-9" value={endsOn}
                disabled={resolving}
                onChange={(e) => { setEndsOn(e.target.value); setDatesTyped(true); }} />
            </FormField>
          </FormGrid>
          <p className="text-xs text-muted-foreground">
            Enter a month count to fill the end date, or set the end date directly — that date is
            what gets stored.
            {provisional && ' This line is not delivered yet, so both dates move to the delivery day unless you type them yourself.'}
          </p>
          {existing && (
            <p className="text-xs text-muted-foreground">
              Already registered as <span className="text-foreground">{existing.name}</span>. Saving updates its {kind} cover.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {/* `resolving` gates Save on purpose: "cover months" fills the end date on blur, and
              blur fires BEFORE the click that caused it. Without this, typing 36 and hitting Save
              stores the end date the previous month count produced. */}
          <Button onClick={() => void save()} disabled={saving || resolving || !endsOn || !hasCustomer}>
            {(saving || resolving) && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
