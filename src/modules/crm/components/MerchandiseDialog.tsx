import React, { useEffect, useState } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { CompanySearchDropdown } from '@/components/business/crm/CompanySearchDropdown';
import { PartySearchDropdown, partyColumns, partyRefOf } from '@/components/business/crm/PartySearchDropdown';
import { useToast } from '@/hooks/use-toast';
import { loadVocabulary, type VocabularyTerm } from '@/services/vocabularies';
import { parseDecimal } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';
import {
  MERCHANDISE_STATUS_LABEL, MERCHANDISE_TYPES, merchandiseService, type MerchandiseItem, type MerchandiseStatus,
} from '@/modules/crm/services/merchandiseService';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'RON', 'TRY'];

export interface MerchandiseDefaults { factoryId?: string; holderCompanyId?: string; holderContactId?: string }

export const MerchandiseDialog: React.FC<{
  workspaceId: string;
  item: MerchandiseItem | null;
  defaults: MerchandiseDefaults;
  onClose: () => void;
  onSaved: () => void;
}> = ({ workspaceId, item, defaults, onClose, onSaved }) => {
  const { toast } = useToast();
  const [types, setTypes] = useState<VocabularyTerm[]>([]);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(item?.item_name ?? '');
  const [type, setType] = useState(item?.merch_type ?? '');
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [cost, setCost] = useState(item?.total_cost != null ? String(item.total_cost) : '');
  const [currency, setCurrency] = useState(item?.currency ?? 'EUR');
  const [sentOn, setSentOn] = useState(item?.sent_on ?? todayLocalISO());
  const [factoryId, setFactoryId] = useState<string | null>(item ? item.factory_company_id : defaults.factoryId ?? null);
  const [holder, setHolder] = useState(item
    ? partyRefOf(item.holder_company_id, item.holder_contact_id)
    : partyRefOf(defaults.holderCompanyId, defaults.holderContactId));
  const [status, setStatus] = useState<MerchandiseStatus>(item?.status ?? 'in_place');
  const [endedOn, setEndedOn] = useState(item?.ended_on ?? todayLocalISO());
  const [notes, setNotes] = useState(item?.notes ?? '');

  useEffect(() => {
    loadVocabulary(MERCHANDISE_TYPES).then(setTypes)
      .catch(() => toast({ title: 'Could not load the types', description: 'Close this window and try again.', variant: 'destructive' }));
  }, [toast]);

  const qty = parseDecimal(quantity);
  const total = cost.trim() ? parseDecimal(cost) : null;
  const costOk = !cost.trim() || (total != null && total >= 0);
  const datesOk = !!sentOn && (status === 'in_place' || (!!endedOn && endedOn >= sentOn));
  const valid = !!name.trim() && !!type && qty != null && qty > 0 && costOk && datesOk;

  const run = async (work: () => Promise<void>, failed: string) => {
    setBusy(true);
    try { await work(); onSaved(); onClose(); } catch (e) {
      toast({ title: failed, description: (e as { message?: string })?.message, variant: 'destructive' });
      setBusy(false);
    }
  };
  const save = () => run(() => merchandiseService.save(workspaceId, {
    item_name: name, merch_type: type, quantity: qty ?? 1, total_cost: total, currency, sent_on: sentOn, status,
    ended_on: status === 'in_place' ? null : endedOn, notes, factory_company_id: factoryId,
    ...partyColumns('holder_company_id', 'holder_contact_id', holder),
  }, item?.id), 'Could not save the merchandise');
  const remove = () => {
    if (item && window.confirm('Delete this item from the register? To record that it came back, use Returned instead.')) {
      void run(() => merchandiseService.remove(item.id), 'Could not delete the merchandise');
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{item ? 'Edit Merchandise' : 'Add Merchandise'}</DialogTitle>
          <DialogDescription>Promotional material from a factory, and who has it now.</DialogDescription>
        </DialogHeader>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) void save(); }}>
          <FormSection title="What Was Sent">
            <FormGrid>
              <FormField label="Item">
                <Input value={name} maxLength={200} placeholder="e.g. Floor stand with 12 boards" onChange={(e) => setName(e.target.value)} />
              </FormField>
              <FormField label="Type" htmlFor="merch-type">
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger id="merch-type"><SelectValue placeholder="Choose a type" /></SelectTrigger>
                  <SelectContent>{types.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Quantity">
                <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </FormField>
              <FormField label="Total Cost" optional htmlFor="merch-cost" hint="For all the pieces together. Leave it empty if you do not know it.">
                <div className="flex gap-2">
                  <Input id="merch-cost" inputMode="decimal" value={cost} aria-invalid={!costOk} onChange={(e) => setCost(e.target.value)} />
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger className="w-24 shrink-0" aria-label="Currency"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[...new Set([currency, ...CURRENCIES])].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Where It Is">
            <FormGrid>
              <FormField label="Sent by Factory" optional htmlFor="merch-factory">
                <CompanySearchDropdown id="merch-factory" placeholder="Search factories…" selectedCompanyId={factoryId} onSelect={setFactoryId} />
              </FormField>
              <FormField label="Who Has It" htmlFor="merch-holder" hint={holder ? undefined : 'Empty means it is with us.'}>
                <PartySearchDropdown id="merch-holder" value={holder} onSelect={setHolder} placeholder="With us" />
              </FormField>
              <FormField label="Sent On">
                <Input type="date" value={sentOn} onChange={(e) => setSentOn(e.target.value)} />
              </FormField>
              <FormField label="Status" htmlFor="merch-status">
                <Select value={status} onValueChange={(v) => setStatus(v as MerchandiseStatus)}>
                  <SelectTrigger id="merch-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(MERCHANDISE_STATUS_LABEL).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              {status !== 'in_place' && (
                <FormField label={status === 'returned' ? 'Returned On' : 'Gone Since'} hint={datesOk ? undefined : 'This cannot be before the day it was sent.'}>
                  <Input type="date" value={endedOn} min={sentOn} onChange={(e) => setEndedOn(e.target.value)} />
                </FormField>
              )}
            </FormGrid>
          </FormSection>
          <FormField label="Notes" optional>
            <Textarea rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
          <DialogFooter>
            {item && <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={busy} onClick={remove}><Trash2 />Delete</Button>}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}><X />Cancel</Button>
            <Button type="submit" disabled={busy || !valid}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
