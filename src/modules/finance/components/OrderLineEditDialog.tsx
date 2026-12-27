import React, { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { UNITS } from '@/lib/units';
import { ordersService, type LinePurchase, type OrderItem } from '@/modules/finance/services/ordersService';
import { VAT_CATEGORIES } from '@/modules/finance/vatVocabulary';
import { formatMoney } from '@/modules/finance/services/financeService';

interface Props {
  item: OrderItem;
  bought: LinePurchase | null;
  currency: string;
  isSales: boolean;
  /** Why only the cost may change, or null when the whole line may. */
  soldLockedReason: string | null;
  hasDraftInvoice: boolean;
  onClose: () => void;
  onSaved: () => void;
}

/** Edit one order line in place, without rewriting the others. */
export const OrderLineEditDialog: React.FC<Props> = ({ item, bought, currency, isSales, soldLockedReason, hasDraftInvoice, onClose, onSaved }) => {
  const { toast } = useToast();
  const [description, setDescription] = useState(item.description);
  const [quantity, setQuantity] = useState<number | null>(Number(item.quantity));
  const [unit, setUnit] = useState(item.measurement_unit_code ?? '');
  const [price, setPrice] = useState<number | null>(Number(item.unit_price));
  const [vat, setVat] = useState(Number(item.vat_percent ?? 0));
  const [cost, setCost] = useState<number | null>(item.unit_cost == null ? null : Number(item.unit_cost));
  const [saving, setSaving] = useState(false);

  const qty = quantity ?? 0;
  const locked = !!soldLockedReason;
  const vatPercents = [...new Set([...VAT_CATEGORIES.map((v) => v.pct), vat])];

  const save = async () => {
    const patch: Parameters<typeof ordersService.updateLine>[1] = {};
    if (!locked) {
      if (description !== item.description) patch.description = description;
      if (quantity != null && quantity !== Number(item.quantity)) patch.quantity = quantity;
      if (price != null && price !== Number(item.unit_price)) patch.unit_price = price;
      if (unit !== (item.measurement_unit_code ?? '')) patch.measurement_unit_code = unit || null;
      if (vat !== Number(item.vat_percent ?? 0)) patch.vat_percent = vat;
    }
    if (isSales && cost !== (item.unit_cost == null ? null : Number(item.unit_cost))) patch.unit_cost = cost;
    if (Object.keys(patch).length === 0) { onClose(); return; }
    setSaving(true);
    try {
      await ordersService.updateLine(item.id, patch);
      toast({ title: 'Line updated' });
      onSaved();
    } catch (err: unknown) {
      toast({ title: 'Could not update the line', description: (err as { message?: string })?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit Line</DialogTitle>
          <DialogDescription>
            {soldLockedReason ?? (hasDraftInvoice ? 'The draft invoice of this order is updated with the same change.' : 'Changes the line and the order totals.')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <FormSection title={isSales ? 'What You Sell' : 'What You Buy'}>
            <FormField label="Description">
              <Input value={description} disabled={locked} onChange={(e) => setDescription(e.target.value)} />
            </FormField>
            <FormGrid cols={2}>
              <FormField label="Quantity">
                <MoneyInput value={quantity} displayDecimals={null} disabled={locked} onValueChange={setQuantity} />
              </FormField>
              <FormField label="Unit">
                <Select value={unit} onValueChange={setUnit} disabled={locked}>
                  <SelectTrigger><SelectValue placeholder="No unit" /></SelectTrigger>
                  <SelectContent>
                    {UNITS.map((u) => <SelectItem key={u.key} value={u.key}>{u.label}</SelectItem>)}
                    {unit && !UNITS.some((u) => u.key === unit) && <SelectItem value={unit}>{unit}</SelectItem>}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={isSales ? 'Price per Unit' : 'Cost per Unit'} hint={`Without VAT. Line net ${formatMoney(qty * (price ?? 0), currency)}`}>
                <MoneyInput value={price} displayDecimals={null} disabled={locked} onValueChange={setPrice} />
              </FormField>
              <FormField label="VAT">
                <Select value={String(vat)} onValueChange={(v) => setVat(Number(v))} disabled={locked}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{vatPercents.map((p) => <SelectItem key={p} value={String(p)}>{p}%</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            </FormGrid>
          </FormSection>
          {isSales && (
            <FormSection title="What It Costs You" description={bought
              ? `The supplier charges ${bought.quantity} × ${formatMoney(bought.unit_price, currency)} on ${bought.order_number ?? 'its purchase order'}. Below it is spread over the ${qty} you sell.`
              : 'Without VAT. Fill either one; the customer never sees it.'}>
              <FormGrid cols={2}>
                <FormField label="Cost per Unit" optional>
                  <MoneyInput value={cost} displayDecimals={4} onValueChange={setCost} />
                </FormField>
                <FormField label="Cost Total" optional>
                  <MoneyInput value={cost == null ? null : cost * qty} disabled={qty <= 0}
                    onValueChange={(v) => setCost(v == null ? null : Math.round((v / qty) * 1e6) / 1e6)} />
                </FormField>
              </FormGrid>
            </FormSection>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}><X className="mr-1.5 h-4 w-4" /> Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !description.trim() || qty <= 0}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
