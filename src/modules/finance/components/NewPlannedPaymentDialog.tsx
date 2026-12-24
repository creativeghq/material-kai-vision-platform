import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import {
  financeService, type PlannedPayment, type PlannedPaymentCategory, type PlannedPaymentDirection,
} from '@/modules/finance/services/financeService';
import { useSessionDraft } from '@/hooks/useSessionDraft';
import { parseDecimal } from '@/utils/decimal';
import { toLocalISODate, todayLocalISO } from '@/utils/datetime';
import { TAX_OBLIGATION_KINDS, TAX_OBLIGATION_META, type TaxObligationKind } from '@/modules/finance/taxObligations';

interface Party { type: 'company' | 'contact'; id: string; label: string }

interface Props {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
  defaultDirection?: PlannedPaymentDirection;
  defaultCategory?: string;
  /** Editing. Direction and currency are read-only: `updatePlannedPayment` carries neither. */
  editing?: PlannedPayment | null;
  /** Start a NEW plan from known facts, e.g. what the accountant's slip says. */
  prefill?: PlannedPaymentPrefill | null;
}

export interface PlannedPaymentPrefill {
  title?: string;
  amount?: number;
  scheduledFor?: string;
  category?: PlannedPaymentCategory;
  obligationKind?: TaxObligationKind | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  paymentCode?: string | null;
  notes?: string;
}

const isObligationCategory = (c: PlannedPaymentCategory) => c === 'tax' || c === 'social_security';
const monthOf = (iso: string | null | undefined) => (iso ? iso.slice(0, 7) : '');
const monthStart = (m: string) => (m ? `${m}-01` : null);
const monthEnd = (m: string) => {
  if (!m) return null;
  const [y, mo] = m.split('-').map(Number);
  return toLocalISODate(new Date(y, mo, 0));
};

const CATEGORIES: { value: PlannedPaymentCategory; label: string }[] = [
  { value: 'supplier_bill', label: 'Supplier Bill' },
  { value: 'rent', label: 'Rent' },
  { value: 'utility', label: 'Utility' },
  { value: 'tax', label: 'Tax' },
  { value: 'salary', label: 'Salary' },
  { value: 'social_security', label: 'Social Security (EFKA)' },
  { value: 'loan', label: 'Loan' },
  { value: 'expense', label: 'Expense' },
  { value: 'expected_receipt', label: 'Expected Receipt (Incoming)' },
  { value: 'other', label: 'Other' },
];

export const NewPlannedPaymentDialog: React.FC<Props> = ({
  workspaceId, open, onOpenChange, onCreated, defaultDirection = 'out', defaultCategory, editing = null, prefill = null,
}) => {
  const { toast } = useToast();
  const isEdit = !!editing;
  const [busy, setBusy] = useState(false);

  const [direction, setDirection] = useState<PlannedPaymentDirection>(defaultDirection);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState<string>('0');
  const [currency, setCurrency] = useState('EUR');
  const [scheduledFor, setScheduledFor] = useState<string>(() => todayLocalISO());
  const [category, setCategory] = useState<PlannedPaymentCategory>('supplier_bill');
  const [reminderAt, setReminderAt] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [obligationKind, setObligationKind] = useState<TaxObligationKind | ''>('');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [paymentCode, setPaymentCode] = useState('');

  const [party, setParty] = useState<Party | null>(null);
  const [partySearch, setPartySearch] = useState('');
  const [partyOptions, setPartyOptions] = useState<Party[]>([]);

  // Draft persistence — survives navigating away + reopening; cleared on Save / Cancel.
  const clearDraft = useSessionDraft(
    `fin-planned-payment:${workspaceId}:${defaultDirection}`,
    open && !isEdit && !prefill,
    { direction, title, amount, currency, scheduledFor, category, reminderAt, notes, party, obligationKind, periodFrom, periodTo, paymentCode },
    (d) => {
      setDirection(d?.direction ?? defaultDirection);
      setTitle(d?.title ?? '');
      setAmount(d?.amount ?? '0');
      setCurrency(d?.currency ?? 'EUR');
      setScheduledFor(d?.scheduledFor ?? todayLocalISO());
      const scoped = CATEGORIES.find((c) => c.value === defaultCategory)?.value;
      setCategory(d?.category ?? scoped ?? (defaultDirection === 'in' ? 'expected_receipt' : 'supplier_bill'));
      setReminderAt(d?.reminderAt ?? '');
      setNotes(d?.notes ?? '');
      setParty(d?.party ?? null);
      setPartySearch('');
      setObligationKind(d?.obligationKind ?? '');
      setPeriodFrom(d?.periodFrom ?? '');
      setPeriodTo(d?.periodTo ?? '');
      setPaymentCode(d?.paymentCode ?? '');
    },
  );

  useEffect(() => {
    if (!open || !prefill || editing) return;
    setDirection('out');
    setTitle(prefill.title ?? '');
    setAmount(prefill.amount != null ? String(prefill.amount) : '0');
    setCurrency('EUR');
    setScheduledFor(prefill.scheduledFor ?? todayLocalISO());
    setCategory(prefill.category ?? 'tax');
    setReminderAt('');
    setNotes(prefill.notes ?? '');
    setParty(null);
    setObligationKind(prefill.obligationKind ?? '');
    setPeriodFrom(monthOf(prefill.periodStart));
    setPeriodTo(monthOf(prefill.periodEnd ?? prefill.periodStart));
    setPaymentCode(prefill.paymentCode ?? '');
  }, [open, prefill, editing]);

  // Editing loads the ROW, not the draft — which would be a half-typed new plan.
  useEffect(() => {
    if (!open || !editing) return;
    setDirection(editing.direction);
    setTitle(editing.title ?? '');
    setAmount(String(editing.amount ?? '0'));
    setCurrency(editing.currency ?? 'EUR');
    setScheduledFor(editing.scheduled_for ?? todayLocalISO());
    setCategory((editing.category ?? 'other') as PlannedPaymentCategory);
    setReminderAt(editing.reminder_at ?? '');
    setNotes(editing.notes ?? '');
    setParty(null);
    setPartySearch('');
    setObligationKind(editing.obligation_kind ?? '');
    setPeriodFrom(monthOf(editing.obligation_period_start));
    setPeriodTo(monthOf(editing.obligation_period_end));
    setPaymentCode(editing.payment_code ?? '');
  }, [open, editing]);

  // Search across CRM
  useEffect(() => {
    if (!open) return;
    const term = partySearch.trim();
    if (term.length < 2) { setPartyOptions([]); return; }
    const filterCol = direction === 'out' ? 'is_supplier' : 'is_client';
    const t = setTimeout(async () => {
      const [companies, contacts] = await Promise.all([
        supabase.from('crm_companies').select('id, name')
          .eq(direction === 'out' ? 'is_supplier' : 'is_customer', true)
          .ilike(CRM_SEARCH_COLUMN, foldedLike(term)).limit(8),
        supabase.from('crm_contacts').select('id, name, first_name, last_name, email')
          .eq(filterCol, true)
          .ilike(CRM_SEARCH_COLUMN, foldedLike(term)).limit(8),
      ]);
      const opts: Party[] = [];
      for (const c of companies.data ?? []) opts.push({ type: 'company', id: c.id, label: `${c.name} (company)` });
      for (const c of contacts.data ?? []) {
        const label = c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || c.id;
        opts.push({ type: 'contact', id: c.id, label });
      }
      setPartyOptions(opts);
    }, 200);
    return () => clearTimeout(t);
  }, [partySearch, open, direction]);

  const handleSave = async () => {
    const parsedAmount = parseDecimal(amount);
    if (parsedAmount == null || parsedAmount <= 0) {
      toast({ title: 'Amount must be positive', variant: 'destructive' }); return;
    }
    if (!title.trim()) {
      toast({ title: 'Title is required', variant: 'destructive' }); return;
    }
    try {
      setBusy(true);
      // Business rollup: a person attached to a company is attributed to the BUSINESS.
      let cpCompanyId = party?.type === 'company' ? party.id : null;
      let cpContactId = party?.type === 'contact' ? party.id : null;
      if (cpContactId && !cpCompanyId) {
        const rolled = await financeService.resolvePrimaryCompanyId(cpContactId).catch(() => null);
        if (rolled) { cpCompanyId = rolled; cpContactId = null; }
      }
      const taxed = isObligationCategory(category);
      const kind = taxed && obligationKind ? obligationKind : null;
      const pStart = taxed ? monthStart(periodFrom) : null;
      const pEnd = taxed ? monthEnd(periodTo || periodFrom) : null;
      const code = taxed ? paymentCode.trim() || null : null;
      if (editing) {
        // Only fields the update carries; an untouched party keeps the one it has.
        await financeService.updatePlannedPayment(editing.id, {
          title: title.trim(),
          amount: parsedAmount,
          scheduled_for: scheduledFor,
          category,
          notes: notes || null,
          reminder_at: reminderAt || null,
          obligation_kind: kind,
          obligation_period_start: pStart,
          obligation_period_end: pEnd,
          payment_code: code,
          ...(party ? { counterparty_company_id: cpCompanyId, counterparty_contact_id: cpContactId } : {}),
        });
      } else {
        await financeService.createPlannedPayment({
          workspaceId, direction, title: title.trim(), amount: parsedAmount, currency,
          scheduledFor, category,
          counterpartyCompanyId: cpCompanyId,
          counterpartyContactId: cpContactId,
          notes: notes || undefined,
          reminderAt: reminderAt || null,
          obligationKind: kind,
          obligationPeriodStart: pStart,
          obligationPeriodEnd: pEnd,
          paymentCode: code,
        });
      }
      toast({ title: editing ? 'Planned payment updated' : 'Planned payment added' });
      clearDraft();
      onCreated();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message ?? 'Error', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit planned payment' : 'Add Planned Payment'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Direction and currency are fixed once a plan exists — cancel it and schedule a new one to change those.'
              : 'Schedule an upcoming payment (or expected receipt). It does not affect AR/AP totals until you mark it Paid.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <FormSection title="Payment">
            <FormGrid>
              <FormField label="Direction">
                <Select value={direction} onValueChange={(v) => setDirection(v as PlannedPaymentDirection)} disabled={isEdit}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="out">Outgoing (we pay)</SelectItem>
                    <SelectItem value="in">Incoming (we expect)</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Category">
                <Select value={category} onValueChange={(v) => setCategory(v as PlannedPaymentCategory)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Title" className="sm:col-span-2">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rent — June 2026" />
              </FormField>
            </FormGrid>
          </FormSection>

          {isObligationCategory(category) && (
            <FormSection title="Tax Details" description="What this pays and the authority's payment ID, so the bank feed can match the transfer.">
              <FormGrid>
                <FormField label="Kind">
                  <Select
                    value={obligationKind || undefined}
                    onValueChange={(v) => setObligationKind(v as TaxObligationKind)}
                    disabled={!!editing?.vat_period_id}
                  >
                    <SelectTrigger><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>
                      {TAX_OBLIGATION_KINDS.filter((k) => TAX_OBLIGATION_META[k].category === category).map((k) => (
                        <SelectItem key={k} value={k}>{TAX_OBLIGATION_META[k].label} ({TAX_OBLIGATION_META[k].greek})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Payment ID" optional hint="Ταυτότητα οφειλής / RF code from the slip.">
                  <Input value={paymentCode} onChange={(e) => setPaymentCode(e.target.value)} className="font-mono" />
                </FormField>
                <FormField label="Period From" optional>
                  <Input type="month" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
                </FormField>
                <FormField label="Period To" optional>
                  <Input type="month" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
                </FormField>
              </FormGrid>
            </FormSection>
          )}

          <FormSection title="Party">
          <FormField label={direction === 'out' ? 'Pay to (CRM)' : 'Expect from (CRM)'} optional>
            {party ? (
              <div className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                <span className="text-sm">{party.label}</span>
                <Button size="sm" variant="ghost" onClick={() => setParty(null)}>Change</Button>
              </div>
            ) : (
              <div className="relative">
                <Input placeholder="Search CRM…" value={partySearch} onChange={(e) => setPartySearch(e.target.value)} />
                {partyOptions.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border border-border/60 bg-popover shadow-md">
                    {partyOptions.map((o) => (
                      <button key={`${o.type}-${o.id}`} type="button"
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => { setParty(o); setPartySearch(''); setPartyOptions([]); }}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* Editing opens with the search box empty because the row carries ids, not a name.
                Empty means KEEP — say so, or it reads as "this plan has no party". */}
            {isEdit && !party && (
              <p className="text-[11px] text-muted-foreground">
                {editing?.counterparty_company_id || editing?.counterparty_contact_id
                  ? 'Leave this empty to keep the party already on this plan; search to move it to another.'
                  : 'This plan has no party attached.'}
              </p>
            )}
          </FormField>
          </FormSection>

          <FormSection title="Amount and Schedule">
            <FormGrid cols={4}>
              <FormField label="Amount">
                <Input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </FormField>
              <FormField label="Currency">
                <Select value={currency} onValueChange={setCurrency} disabled={isEdit}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EUR">EUR</SelectItem><SelectItem value="USD">USD</SelectItem><SelectItem value="GBP">GBP</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Date">
                <Input type="date" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
              </FormField>
              <FormField label="Reminder Date" optional>
                <Input type="date" value={reminderAt} onChange={(e) => setReminderAt(e.target.value)} />
              </FormField>
            </FormGrid>
            <FormField label="Notes" optional>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </FormField>
          </FormSection>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => { clearDraft(); onOpenChange(false); }} disabled={busy}>Cancel</Button>
          <Button onClick={handleSave} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : isEdit ? 'Save changes' : 'Schedule'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
