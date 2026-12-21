import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Save, Wallet } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { financeService } from '@/modules/finance/services/financeService';
import { useActivePaymentProviders } from '@/modules/payments/services/invoiceProviderService';
import { quotesService } from '../services/QuotesService';

interface ProviderChoice { slug: string; name: string }

function useProviderChoices(): ProviderChoice[] {
  const modules = useActivePaymentProviders();
  return useMemo(
    () => modules.map((m) => ({ slug: m.slug.replace(/^payments-/, ''), name: m.name })),
    [modules],
  );
}

const ProviderChecklist: React.FC<{
  choices: ProviderChoice[];
  value: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}> = ({ choices, value, disabled, onChange }) => {
  if (choices.length === 0) {
    return <p className="text-xs text-muted-foreground">No payment provider is enabled for this workspace.</p>;
  }
  return (
    <div className="flex flex-wrap gap-4">
      {choices.map((c) => {
        const id = `pay-provider-${c.slug}`;
        return (
          <div key={c.slug} className="flex items-center gap-2">
            <Checkbox
              id={id}
              checked={value.includes(c.slug)}
              disabled={disabled}
              onCheckedChange={(on) => onChange(on ? [...value, c.slug] : value.filter((s) => s !== c.slug))}
            />
            <Label htmlFor={id} className="text-sm font-normal">{c.name}</Label>
          </div>
        );
      })}
    </div>
  );
};

function describeProviders(providers: string[] | null, choices: ProviderChoice[]): string {
  if (providers === null) return 'every connected provider';
  if (providers.length === 0) return 'no online payment';
  return providers.map((s) => choices.find((c) => c.slug === s)?.name ?? s).join(', ');
}

export const QuotePaymentDefaultsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const choices = useProviderChoices();
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bank, setBank] = useState(true);
  const [providers, setProviders] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUnavailable(false);
    financeService.getSettings(workspaceId)
      .then((s) => {
        if (cancelled) return;
        setBank(s.quote_pay_bank_transfer !== false);
        setProviders(s.quote_pay_providers ?? null);
      })
      .catch(() => { if (!cancelled) setUnavailable(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId]);

  const save = async () => {
    try {
      setSaving(true);
      await financeService.updateSettings(workspaceId, { quote_pay_bank_transfer: bank, quote_pay_providers: providers });
      toast({ title: 'Payment defaults saved', description: 'Quotes without their own choice now offer these options.' });
    } catch (e: unknown) {
      toast({ title: 'Could not save payment defaults', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dashboard-card space-y-4">
      <div className="flex items-center gap-2">
        <Wallet className="h-5 w-5" style={{ color: 'hsl(var(--primary))' }} />
        <h2 className="text-xl font-semibold">Payment After Acceptance</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        What the customer is offered on the payment step once they accept a quote, on its pay link and in invoice
        reminders. Each quote can override this on its Terms tab. A provider is offered only while it is connected in
        Finance → Settings → Payments, and bank details list only active accounts marked to show on invoices.
      </p>
      {loading ? (
        <div className="flex h-24 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : unavailable ? (
        <p className="text-sm text-muted-foreground">
          Payment defaults are part of the workspace&apos;s finance settings — ask a finance manager or the workspace owner to set them.
        </p>
      ) : (
        <>
          <FormGrid cols={2}>
            <FormField label="Bank Transfer Details">
              <Select value={bank ? 'show' : 'hide'} onValueChange={(v) => setBank(v === 'show')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="show">Show</SelectItem>
                  <SelectItem value="hide">Hide</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Online Payment">
              <Select
                value={providers === null ? 'all' : providers.length === 0 ? 'none' : 'some'}
                onValueChange={(v) => setProviders(v === 'all' ? null : v === 'none' ? [] : choices.map((c) => c.slug))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Every Connected Provider</SelectItem>
                  <SelectItem value="some">Only Selected Providers</SelectItem>
                  <SelectItem value="none">No Online Payment</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          {providers !== null && providers.length > 0 && (
            <ProviderChecklist choices={choices} value={providers} onChange={setProviders} />
          )}
          <div className="flex justify-end">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save payment defaults
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

export const QuotePaymentOptionsEditor: React.FC<{
  quoteId: string;
  workspaceId: string;
  providers: string[] | null | undefined;
  bankTransfer: boolean | null | undefined;
  onSaved: () => void | Promise<void>;
}> = ({ quoteId, workspaceId, providers, bankTransfer, onSaved }) => {
  const { toast } = useToast();
  const choices = useProviderChoices();
  const [defaults, setDefaults] = useState<{ bank: boolean; providers: string[] | null } | null>(null);
  const [bank, setBank] = useState<boolean | null>(bankTransfer ?? null);
  const [chosen, setChosen] = useState<string[] | null>(providers ?? null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setBank(bankTransfer ?? null); }, [bankTransfer]);
  useEffect(() => { setChosen(providers ?? null); }, [providers]);
  useEffect(() => {
    financeService.getSettings(workspaceId)
      .then((s) => setDefaults({ bank: s.quote_pay_bank_transfer !== false, providers: s.quote_pay_providers ?? null }))
      .catch(() => setDefaults(null));
  }, [workspaceId]);

  const dirty = bank !== (bankTransfer ?? null)
    || JSON.stringify(chosen) !== JSON.stringify(providers ?? null);

  const save = async () => {
    try {
      setSaving(true);
      await quotesService.updateQuote(quoteId, { pay_bank_transfer: bank, pay_providers: chosen });
      toast({ title: 'Payment options saved', description: 'The customer\u2019s payment step and pay link now follow them.' });
      await onSaved();
    } catch (e: unknown) {
      toast({ title: 'Could not save payment options', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const bankDefaultLabel = defaults ? `Workspace Default (${defaults.bank ? 'Show' : 'Hide'})` : 'Workspace Default';
  const providerDefaultLabel = defaults
    ? `Workspace Default (${describeProviders(defaults.providers, choices)})`
    : 'Workspace Default';

  return (
    <div className="dashboard-card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4" style={{ color: 'hsl(var(--primary))' }} />
          <span className="text-sm font-medium">Payment After Acceptance</span>
        </div>
        <Button size="sm" variant="outline" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save payment options
        </Button>
      </div>
      <FormGrid cols={2}>
        <FormField label="Bank Transfer Details">
          <Select
            value={bank === null ? 'default' : bank ? 'show' : 'hide'}
            onValueChange={(v) => setBank(v === 'default' ? null : v === 'show')}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="default">{bankDefaultLabel}</SelectItem>
              <SelectItem value="show">Show</SelectItem>
              <SelectItem value="hide">Hide</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Online Payment">
          <Select
            value={chosen === null ? 'default' : chosen.length === 0 ? 'none' : 'some'}
            onValueChange={(v) => setChosen(v === 'default' ? null : v === 'none' ? [] : choices.map((c) => c.slug))}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="default">{providerDefaultLabel}</SelectItem>
              <SelectItem value="some">Only Selected Providers</SelectItem>
              <SelectItem value="none">No Online Payment</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </FormGrid>
      {chosen !== null && chosen.length > 0 && (
        <ProviderChecklist choices={choices} value={chosen} onChange={setChosen} />
      )}
      <p className="text-xs text-muted-foreground">
        Applies to the payment step after the customer accepts, the pay link and invoice reminders. A provider appears
        only while it is connected; bank details list only active accounts marked to show on invoices.
      </p>
    </div>
  );
};
