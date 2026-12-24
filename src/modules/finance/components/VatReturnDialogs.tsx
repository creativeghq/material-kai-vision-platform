import React from 'react';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';
import { vatReturnsService } from '@/modules/finance/services/vatReturnsService';
import { vatPeriodLabel, type VatTimelinePeriod } from '@/modules/finance/vatTimeline';

const parseAmount = (v: string): number | null => {
  const n = Number(v.replace(',', '.'));
  return v.trim() !== '' && Number.isFinite(n) ? n : null;
};

export const RecordVatReturnDialog: React.FC<{
  workspaceId: string;
  period: VatTimelinePeriod | null;
  periodMonths: number;
  onClose: () => void;
  onSaved: () => void;
}> = ({ workspaceId, period, periodMonths, onClose, onSaved }) => {
  const { toast } = useToast();
  const [kind, setKind] = React.useState<'pay' | 'credit'>('pay');
  const [amount, setAmount] = React.useState('');
  const [creditIn, setCreditIn] = React.useState('');
  const [code, setCode] = React.useState('');
  const [due, setDue] = React.useState('');
  const [instalments, setInstalments] = React.useState<'1' | '2'>('1');
  const [filedOn, setFiledOn] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!period) return;
    const base = period.outcome ?? period.estimate;
    setKind(base != null && base < 0 ? 'credit' : 'pay');
    setAmount(base != null ? String(Math.abs(base)) : '');
    setCreditIn(period.source === 'filed' && period.credit_in_source === 'recorded' && period.credit_in != null ? String(period.credit_in) : '');
    setCode(period.payment_code ?? '');
    setDue(period.due_on);
    setInstalments(period.instalments === 2 ? '2' : '1');
    setFiledOn(period.filed_on ?? todayLocalISO());
  }, [period]);

  if (!period) return null;
  const value = parseAmount(amount);
  const credit = creditIn.trim() === '' ? null : parseAmount(creditIn);
  const twoAllowed = kind === 'pay' && value != null && value > 100;
  const invalid = value == null || value < 0 || (creditIn.trim() !== '' && (credit == null || credit < 0)) || (instalments === '2' && !twoAllowed);

  const save = async () => {
    if (invalid || value == null) return;
    setSaving(true);
    try {
      await vatReturnsService.recordFiling({
        workspaceId,
        from: period.period_start,
        to: period.period_end,
        declaredResult: kind === 'credit' ? -value : value,
        creditCarriedIn: credit,
        paymentCode: kind === 'pay' ? code.trim() || null : null,
        paymentDueOn: kind === 'pay' ? due || null : null,
        instalments: kind === 'pay' && instalments === '2' ? 2 : 1,
        filedOn: filedOn || null,
      });
      toast({ title: `Return for ${vatPeriodLabel(period.period_start, periodMonths)} recorded` });
      onSaved();
    } catch (e) {
      toast({ title: 'Could not record the return', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record Filed Return — {vatPeriodLabel(period.period_start, periodMonths)}</DialogTitle>
          <DialogDescription>
            Enter the result of the return your accountant filed. AADE&apos;s pre-fill for this period was{' '}
            {period.estimate == null ? 'not available' : period.estimate < 0
              ? `a credit of ${formatMoney(-period.estimate, 'EUR')}`
              : `${formatMoney(period.estimate, 'EUR')} to pay`}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormGrid cols={2}>
            <FormField label="Result">
              <Select value={kind} onValueChange={(v) => setKind(v as 'pay' | 'credit')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="pay">VAT To Pay</SelectItem>
                  <SelectItem value="credit">Credit Carried Forward</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Amount (€)">
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </FormField>
          </FormGrid>
          <FormField
            label="Credit Brought In (€)"
            optional
            hint="As printed on the return. Leave empty to carry the previous period's credit."
          >
            <Input inputMode="decimal" value={creditIn} onChange={(e) => setCreditIn(e.target.value)} />
          </FormField>
          {kind === 'pay' && (
            <>
              <FormField label="Payment ID (Ταυτότητα Οφειλής)" optional>
                <Input value={code} onChange={(e) => setCode(e.target.value)} />
              </FormField>
              <FormGrid cols={2}>
                <FormField label="Due Date">
                  <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                </FormField>
                <FormField label="Instalments" hint="Two equal instalments only above €100, filed on time.">
                  <Select value={instalments} onValueChange={(v) => setInstalments(v as '1' | '2')}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">One Payment</SelectItem>
                      <SelectItem value="2" disabled={!twoAllowed}>Two Instalments</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
              </FormGrid>
            </>
          )}
          <FormField label="Filed On" optional>
            <Input type="date" value={filedOn} onChange={(e) => setFiledOn(e.target.value)} />
          </FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={invalid || saving}>
            {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            Save return
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const RecordVatPaymentDialog: React.FC<{
  period: VatTimelinePeriod | null;
  periodMonths: number;
  onClose: () => void;
  onSaved: () => void;
}> = ({ period, periodMonths, onClose, onSaved }) => {
  const { toast } = useToast();
  const [paidOn, setPaidOn] = React.useState(todayLocalISO());
  const [amount, setAmount] = React.useState('');
  const [reference, setReference] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const token = React.useRef<string>(crypto.randomUUID());

  React.useEffect(() => {
    if (!period) return;
    token.current = crypto.randomUUID();
    setPaidOn(todayLocalISO());
    setAmount(period.next_instalment != null ? String(period.next_instalment) : '');
    setReference('');
  }, [period]);

  if (!period || !period.period_id) return null;
  const value = parseAmount(amount);
  const invalid = value == null || value <= 0 || !paidOn;

  const save = async () => {
    if (invalid || value == null || !period.period_id) return;
    setSaving(true);
    try {
      await vatReturnsService.recordPayment({
        periodId: period.period_id, paidOn, amount: value, reference: reference.trim() || null, clientToken: token.current,
      });
      toast({ title: 'Payment recorded' });
      onSaved();
    } catch (e) {
      toast({ title: 'Could not record the payment', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record VAT Payment — {vatPeriodLabel(period.period_start, periodMonths)}</DialogTitle>
          <DialogDescription>
            {formatMoney(period.remaining ?? 0, 'EUR')} still to pay
            {period.payment_code ? ` with payment ID ${period.payment_code}` : ''}.
          </DialogDescription>
        </DialogHeader>
        <FormGrid cols={2}>
          <FormField label="Paid On">
            <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </FormField>
          <FormField label="Amount (€)">
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
        </FormGrid>
        <FormField label="Reference" optional>
          <Input value={reference} onChange={(e) => setReference(e.target.value)} />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={invalid || saving}>
            {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            Save payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
