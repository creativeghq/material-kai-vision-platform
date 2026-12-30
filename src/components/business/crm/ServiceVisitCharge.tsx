import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { serviceVisitBillingService, type VisitBilling, type VisitChargeLine } from '@/services/serviceVisitBillingService';
import { formatDate } from '@/utils/datetime';
import { formatMoney, parseDecimal, round2 } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

const insuranceHint = (v: VisitBilling) => `Insured${v.insured_by ? ` by ${v.insured_by}` : ''} until ${formatDate(v.insured_until)}`;

/** What the customer pays for one visit, and where that stands. */
export const VisitChargeCell: React.FC<{ visit: VisitBilling; onEdit: () => void }> = ({ visit, onEdit }) => {
  if (visit.billing_status === 'not_applicable') return <span className="text-muted-foreground">—</span>;
  if (visit.billing_status === 'billed') {
    return (
      <span className="inline-flex flex-col items-end">
        <span className="tabular-nums">{formatMoney(visit.charge_net)}</span>
        <Link to={`/finance/invoices/${visit.billed_invoice_id}`} className="text-primary hover:underline">
          {visit.billed_invoice_number ? `Invoice ${visit.billed_invoice_number}` : 'On an invoice'}
        </Link>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-end">
      {visit.insured_until && visit.billing_status !== 'no_charge' && <span className="text-muted-foreground">{insuranceHint(visit)}</span>}
      {visit.billing_status === 'unbilled' && <span className="tabular-nums">{formatMoney(visit.charge_net)}</span>}
      {visit.billing_status === 'no_charge' && (
        <>
          <span>No Charge</span>
          <span className="max-w-56 whitespace-normal text-muted-foreground">{visit.no_charge_reason}</span>
        </>
      )}
      <button type="button" className="text-primary hover:underline" onClick={onEdit}>
        {visit.billing_status === 'unpriced' ? 'Set charge' : 'Change'}
      </button>
    </span>
  );
};

interface DraftLine { key: number; kind: VisitChargeLine['kind']; description: string; quantity: string; unit_price: string }

const draftLines = (visit: VisitBilling): DraftLine[] => (visit.charge_lines?.length
  ? visit.charge_lines.map((l, i) => ({ key: i, kind: l.kind, description: l.description, quantity: String(l.quantity), unit_price: String(l.unit_price) }))
  : [{ key: 0, kind: 'labour', description: visit.plan_title, quantity: '1', unit_price: visit.plan_price_net == null ? '' : String(visit.plan_price_net) }]);

export const VisitChargeDialog: React.FC<{ visit: VisitBilling; onClose: () => void; onSaved: () => void }> = ({ visit, onClose, onSaved }) => {
  const { toast } = useToast();
  const coveredReason = visit.covered_by
    ? `Under ${visit.covered_by} warranty until ${formatDate(visit.covered_until)}, so there is no charge unless you add one.` : null;
  const [charged, setCharged] = useState(visit.billing_status !== 'no_charge');
  const [lines, setLines] = useState<DraftLine[]>(() => draftLines(visit));
  const [reason, setReason] = useState(visit.covered_by && visit.no_charge_reason?.startsWith('Under ') ? '' : visit.no_charge_reason ?? '');
  const [busy, setBusy] = useState(false);

  const parsed = lines.map((l) => ({
    kind: l.kind, description: l.description.trim(), quantity: parseDecimal(l.quantity), unit_price: parseDecimal(l.unit_price),
  }));
  const valid = parsed.every((l) => l.description && l.quantity !== null && l.quantity > 0 && l.unit_price !== null && l.unit_price >= 0);
  const net = parsed.reduce((sum, l) => sum + round2((l.quantity ?? 0) * (l.unit_price ?? 0)), 0);
  const ready = charged ? valid && net > 0 : !!visit.covered_by || reason.trim() !== '';

  const edit = (key: number, patch: Partial<DraftLine>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = async () => {
    setBusy(true);
    try {
      await serviceVisitBillingService.setCharge(visit.event_id, charged
        ? { lines: parsed as VisitChargeLine[] }
        : { noChargeReason: reason.trim() || undefined });
      toast({ title: charged ? 'Charge saved' : 'Saved as no charge' });
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save the charge', description: getErrorMessage(err), variant: 'destructive' });
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Customer Charge</DialogTitle>
          <DialogDescription>{visit.plan_title} on {visit.asset_name}, {formatDate(visit.happened_on)}. Prices are net, VAT is added on the invoice.</DialogDescription>
        </DialogHeader>
        {coveredReason && <p className="text-sm text-muted-foreground">{coveredReason}</p>}
        {visit.insured_until && <p className="text-sm text-muted-foreground">{insuranceHint(visit)}. The work is still charged, and the insurer may refund the customer.</p>}
        <div className="flex items-center gap-2">
          <Switch id="vc-charged" checked={charged} onCheckedChange={setCharged} />
          <Label htmlFor="vc-charged">Charge the customer</Label>
        </div>
        {charged ? (
          <div className="space-y-3">
            {lines.map((l, i) => (
              <div key={l.key} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[7rem_1fr_5rem_6rem_2.25rem]">
                <FormField label="Type" htmlFor={`vc-kind-${l.key}`}>
                  <Select value={l.kind} onValueChange={(v) => edit(l.key, { kind: v as DraftLine['kind'] })}>
                    <SelectTrigger id={`vc-kind-${l.key}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="labour">Labour</SelectItem>
                      <SelectItem value="parts">Parts</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Description" htmlFor={`vc-desc-${l.key}`}>
                  <Input id={`vc-desc-${l.key}`} maxLength={300} value={l.description} onChange={(e) => edit(l.key, { description: e.target.value })} />
                </FormField>
                <FormField label="Quantity" htmlFor={`vc-qty-${l.key}`}>
                  <Input id={`vc-qty-${l.key}`} inputMode="decimal" className="text-right tabular-nums" value={l.quantity} onChange={(e) => edit(l.key, { quantity: e.target.value })} />
                </FormField>
                <FormField label="Net Price" htmlFor={`vc-price-${l.key}`}>
                  <Input id={`vc-price-${l.key}`} inputMode="decimal" className="text-right tabular-nums" value={l.unit_price} onChange={(e) => edit(l.key, { unit_price: e.target.value })} />
                </FormField>
                <Button type="button" size="icon" variant="ghost" disabled={lines.length === 1} aria-label={`Remove line ${i + 1}`}
                  onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" size="sm" variant="outline" disabled={lines.length >= 30}
                onClick={() => setLines([...lines, { key: Math.max(...lines.map((l) => l.key)) + 1, kind: 'parts', description: '', quantity: '1', unit_price: '' }])}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add line
              </Button>
              <span className="text-sm">Net total <span className="font-semibold tabular-nums">{formatMoney(net)}</span></span>
            </div>
          </div>
        ) : (
          <FormField label="Why There Is No Charge" htmlFor="vc-reason" optional={!!visit.covered_by}>
            <Input id="vc-reason" maxLength={300} value={reason} placeholder="Goodwill, part of a contract" onChange={(e) => setReason(e.target.value)} />
          </FormField>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}><X />Cancel</Button>
          <Button disabled={busy || !ready} onClick={() => void save()}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
