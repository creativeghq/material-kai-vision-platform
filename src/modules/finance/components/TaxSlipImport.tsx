import React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { parseEdgeError } from '@/utils/edgeError';
import { parseDecimal } from '@/utils/decimal';
import { financeService } from '@/modules/finance/services/financeService';
import { vatReturnsService } from '@/modules/finance/services/vatReturnsService';
import { TAX_OBLIGATION_KINDS, TAX_OBLIGATION_META, type TaxObligationKind } from '@/modules/finance/taxObligations';
import type { PlannedPaymentPrefill } from '@/modules/finance/components/NewPlannedPaymentDialog';

interface SlipFields {
  kind: TaxObligationKind | null;
  taxpayer_vat: string | null;
  taxpayer_matches: boolean | null;
  period_start: string | null;
  period_end: string | null;
  filed_on: string | null;
  result: 'pay' | 'credit' | 'nil' | null;
  amount: number | null;
  credit_in: number | null;
  payment_code: string | null;
  instalments: { amount: number; due_on: string | null }[];
  instalments_foot: boolean | null;
  confidence: number;
}

interface Draft {
  kind: TaxObligationKind;
  periodStart: string;
  periodEnd: string;
  filedOn: string;
  result: 'pay' | 'credit' | 'nil';
  amount: string;
  creditIn: string;
  paymentCode: string;
  instalments: { amount: string; dueOn: string }[];
}

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error ?? new Error('Could not read the file'));
  r.readAsDataURL(file);
});

const periodLabel = (start: string, end: string) => {
  const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  if (!start) return '';
  const a = fmt(start);
  const b = end ? fmt(end) : a;
  return a === b ? a : `${a} – ${b}`;
};

const draftOf = (f: SlipFields): Draft => ({
  kind: f.kind ?? 'other_tax',
  periodStart: f.period_start ?? '',
  periodEnd: f.period_end ?? '',
  filedOn: f.filed_on ?? '',
  result: f.result ?? 'pay',
  amount: f.amount != null ? String(f.amount) : '',
  creditIn: f.credit_in != null ? String(f.credit_in) : '',
  paymentCode: f.payment_code ?? '',
  instalments: f.instalments.map((i) => ({ amount: String(i.amount), dueOn: i.due_on ?? '' })),
});

/** Reads an accountant's slip into a draft the operator checks; nothing is written until they confirm. */
export const TaxSlipImport: React.FC<{
  workspaceId: string;
  onPrefill: (p: PlannedPaymentPrefill) => void;
  onRecorded: () => void;
  children: React.ReactElement<{ onClick?: () => void; disabled?: boolean }>;
}> = ({ workspaceId, onPrefill, onRecorded, children }) => {
  const { toast } = useToast();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [reading, setReading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [fields, setFields] = React.useState<SlipFields | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);

  const read = async (file: File) => {
    setReading(true);
    try {
      const { data, error } = await supabase.functions.invoke('scan-receipt', {
        body: { action: 'scan_tax_slip', workspace_id: workspaceId, content_type: file.type, data_base64: await toBase64(file) },
      });
      if (error) throw new Error((await parseEdgeError(error, 'The slip could not be read.')).message);
      if (!data?.success) throw new Error(data?.error ?? 'The slip could not be read.');
      if (data.status !== 'extracted') throw new Error(data.reason ?? 'The slip could not be read.');
      setFields(data.fields as SlipFields);
      setDraft(draftOf(data.fields as SlipFields));
    } catch (e) {
      toast({ title: 'Could not read the slip', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setReading(false);
    }
  };

  const close = () => { setFields(null); setDraft(null); };
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    if (!draft) return;
    const amount = parseDecimal(draft.amount);
    if (draft.result !== 'nil' && !(amount != null && amount >= 0)) {
      toast({ title: 'Enter the amount', variant: 'destructive' });
      return;
    }
    if (!draft.periodStart) {
      toast({ title: 'Enter the period the slip is for', variant: 'destructive' });
      return;
    }
    const instalments = draft.instalments
      .map((i) => ({ amount: parseDecimal(i.amount), dueOn: i.dueOn }))
      .filter((i): i is { amount: number; dueOn: string } => i.amount != null && i.amount > 0);
    setSaving(true);
    try {
      if (draft.kind === 'vat') {
        await vatReturnsService.recordFiling({
          workspaceId,
          from: draft.periodStart,
          to: draft.periodEnd || draft.periodStart,
          declaredResult: draft.result === 'credit' ? -(amount ?? 0) : draft.result === 'nil' ? 0 : (amount ?? 0),
          creditCarriedIn: parseDecimal(draft.creditIn),
          paymentCode: draft.paymentCode.trim() || null,
          paymentDueOn: instalments[0]?.dueOn || null,
          instalments: instalments.length === 2 ? 2 : 1,
          filedOn: draft.filedOn || null,
        });
        toast({ title: 'VAT return recorded', description: 'Its payments are in Taxes & Contributions.' });
      } else if (instalments.length > 1 && instalments.every((i) => i.dueOn)) {
        const meta = TAX_OBLIGATION_META[draft.kind];
        const period = periodLabel(draft.periodStart, draft.periodEnd);
        for (const [n, i] of instalments.entries()) {
          await financeService.createPlannedPayment({
            workspaceId, direction: 'out', amount: i.amount, scheduledFor: i.dueOn, category: meta.category,
            title: `${meta.label} ${period} — instalment ${n + 1} of ${instalments.length}`,
            obligationKind: draft.kind, obligationPeriodStart: draft.periodStart,
            obligationPeriodEnd: draft.periodEnd || draft.periodStart, paymentCode: draft.paymentCode.trim() || null,
          });
        }
        toast({ title: `${instalments.length} payments added` });
      } else {
        const meta = TAX_OBLIGATION_META[draft.kind];
        close();
        onPrefill({
          title: `${meta.label} ${periodLabel(draft.periodStart, draft.periodEnd)}`,
          amount: instalments[0]?.amount ?? amount ?? 0,
          scheduledFor: instalments[0]?.dueOn || undefined,
          category: meta.category,
          obligationKind: draft.kind,
          periodStart: draft.periodStart,
          periodEnd: draft.periodEnd || draft.periodStart,
          paymentCode: draft.paymentCode.trim() || null,
        });
        return;
      }
      close();
      onRecorded();
    } catch (e) {
      toast({ title: 'Could not save', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const trigger = React.cloneElement(children, {
    onClick: () => inputRef.current?.click(),
    disabled: reading,
  });

  return (
    <>
      {reading ? (
        <Button size="sm" variant="outline" disabled><Loader2 className="mr-1 h-4 w-4 animate-spin" /> Reading the slip…</Button>
      ) : trigger}
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f); }}
      />
      <Dialog open={!!draft} onOpenChange={(v) => { if (!v) close(); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Check what the slip says</DialogTitle>
            <DialogDescription>Read from the document. Correct anything that differs from the paper before saving.</DialogDescription>
          </DialogHeader>
          {draft && fields && (
            <div className="space-y-5">
              {(fields.taxpayer_matches === false || fields.instalments_foot === false || fields.confidence < 0.6) && (
                <div className="flex gap-2 rounded-sm border border-hairline bg-surface-sunken p-3 text-xs">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                  <div className="space-y-1">
                    {fields.taxpayer_matches === false && <p>The slip is for ΑΦΜ {fields.taxpayer_vat}, not this business.</p>}
                    {fields.instalments_foot === false && <p>The instalments do not add up to the total printed.</p>}
                    {fields.confidence < 0.6 && <p>Parts of the document were hard to read.</p>}
                  </div>
                </div>
              )}
              <FormSection title="Obligation">
                <FormGrid>
                  <FormField label="Kind">
                    <Select value={draft.kind} onValueChange={(v) => set({ kind: v as TaxObligationKind })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {TAX_OBLIGATION_KINDS.map((k) => (
                          <SelectItem key={k} value={k}>{TAX_OBLIGATION_META[k].label} ({TAX_OBLIGATION_META[k].greek})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Payment ID" optional>
                    <Input value={draft.paymentCode} onChange={(e) => set({ paymentCode: e.target.value })} className="font-mono" />
                  </FormField>
                  <FormField label="Period From">
                    <Input type="date" value={draft.periodStart} onChange={(e) => set({ periodStart: e.target.value })} />
                  </FormField>
                  <FormField label="Period To">
                    <Input type="date" value={draft.periodEnd} onChange={(e) => set({ periodEnd: e.target.value })} />
                  </FormField>
                </FormGrid>
              </FormSection>
              <FormSection title="Result">
                <FormGrid>
                  <FormField label="Outcome">
                    <Select value={draft.result} onValueChange={(v) => set({ result: v as Draft['result'] })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pay">Tax to Pay</SelectItem>
                        <SelectItem value="credit">Credit Carried Forward</SelectItem>
                        <SelectItem value="nil">Nothing Owed</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label={draft.result === 'credit' ? 'Credit' : 'Total'}>
                    <Input inputMode="decimal" value={draft.amount} onChange={(e) => set({ amount: e.target.value })} disabled={draft.result === 'nil'} />
                  </FormField>
                  {draft.kind === 'vat' && (
                    <>
                      <FormField label="Credit Brought In (401)" optional>
                        <Input inputMode="decimal" value={draft.creditIn} onChange={(e) => set({ creditIn: e.target.value })} />
                      </FormField>
                      <FormField label="Filed On" optional>
                        <Input type="date" value={draft.filedOn} onChange={(e) => set({ filedOn: e.target.value })} />
                      </FormField>
                    </>
                  )}
                </FormGrid>
              </FormSection>
              {draft.result === 'pay' && (
                <FormSection title="Payments" description={draft.kind === 'vat' ? 'One payment, or two equal instalments (only for tax over €100 filed on time).' : 'Each payment the slip asks for.'}>
                  {draft.instalments.map((i, n) => (
                    <FormGrid key={n}>
                      <FormField label={`Instalment ${n + 1}`}>
                        <Input inputMode="decimal" value={i.amount} onChange={(e) => set({ instalments: draft.instalments.map((x, j) => (j === n ? { ...x, amount: e.target.value } : x)) })} />
                      </FormField>
                      <FormField label="Due">
                        <Input type="date" value={i.dueOn} onChange={(e) => set({ instalments: draft.instalments.map((x, j) => (j === n ? { ...x, dueOn: e.target.value } : x)) })} />
                      </FormField>
                    </FormGrid>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => set({ instalments: [...draft.instalments, { amount: '', dueOn: '' }] })}>Add instalment</Button>
                </FormSection>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={saving}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : draft?.kind === 'vat' ? 'Record return' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
