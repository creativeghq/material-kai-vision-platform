import React, { useState } from 'react';
import { Loader2, ReceiptText } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/core/ui/radio-group';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { OriginCountryCombobox } from '@/components/core/OriginCountryCombobox';

export type BillingKind = 'business' | 'individual';

export interface BillingParty {
  kind: BillingKind;
  name: string;
  vat_number: string;
  tax_office: string;
  street: string;
  street_number: string;
  postal_code: string;
  city: string;
  country_code: string;
  email: string;
  phone: string;
}

/** The buyer of an accepted quote with no customer on it says who the invoice or receipt is for. */
export function PublicBillingDetailsCard({
  prefill, onSubmit,
}: {
  prefill: { name: string | null; email: string | null } | null;
  onSubmit: (party: BillingParty) => Promise<void>;
}) {
  const [party, setParty] = useState<BillingParty>({
    kind: 'business', name: '', vat_number: '', tax_office: '', street: '', street_number: '',
    postal_code: '', city: '', country_code: 'GR', email: prefill?.email ?? '', phone: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof BillingParty) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setParty((p) => ({ ...p, [k]: e.target.value }));
  const business = party.kind === 'business';
  const greek = party.country_code === 'GR';

  const missing = !party.name.trim() || !party.email.trim() || !party.street.trim() || !party.postal_code.trim()
    || !party.city.trim() || !party.country_code
    || (business && !party.vat_number.trim()) || (business && greek && !party.tax_office.trim());

  const submit = async () => {
    if (business && greek && !/^(EL|GR)?\s*\d{9}$/i.test(party.vat_number.replace(/[\s.-]/g, ''))) {
      setError('A Greek ΑΦΜ has 9 digits.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(party);
    } catch (e) {
      setError((e as Error)?.message ?? 'Your details could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ReceiptText className="h-4 w-4 text-primary" /> Billing Details</CardTitle>
        <CardDescription>
          Tell us who the {business ? 'invoice' : 'receipt'} is for. It is issued with these details, and the ways to pay appear right after.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <RadioGroup
          value={party.kind}
          onValueChange={(v) => setParty((p) => ({ ...p, kind: v as BillingKind, name: v === 'individual' && !p.name ? (prefill?.name ?? '') : p.name }))}
          className="grid gap-2 sm:grid-cols-2"
        >
          {([
            ['business', 'Business', 'An invoice with your company VAT number'],
            ['individual', 'Private Individual', 'A retail receipt in your name'],
          ] as const).map(([value, label, hint]) => (
            <Label key={value} htmlFor={`billing-kind-${value}`}
              className={`flex cursor-pointer items-start gap-3 rounded-sm border p-3 ${party.kind === value ? 'border-primary bg-primary/[0.06]' : 'border-hairline'}`}>
              <RadioGroupItem id={`billing-kind-${value}`} value={value} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-semibold">{label}</span>
                <span className="block text-xs font-normal text-muted-foreground">{hint}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>

        <FormSection title={business ? 'Company' : 'Your Details'}>
          <FormGrid cols={2}>
            <FormField label={business ? 'Company Legal Name' : 'Full Name'} className="sm:col-span-2">
              <Input autoComplete={business ? 'organization' : 'name'} value={party.name} onChange={set('name')} />
            </FormField>
            {business && (
              <>
                <FormField label={greek ? 'VAT Number (ΑΦΜ)' : 'VAT Number'}>
                  <Input inputMode={greek ? 'numeric' : 'text'} value={party.vat_number} onChange={set('vat_number')} />
                </FormField>
                <FormField label={greek ? 'Tax Office (ΔΟΥ)' : 'Tax Office'} optional={!greek}>
                  <Input value={party.tax_office} onChange={set('tax_office')} />
                </FormField>
              </>
            )}
            <FormField label="Email" hint="Your invoice and payment confirmation are sent here.">
              <Input type="email" autoComplete="email" value={party.email} onChange={set('email')} />
            </FormField>
            <FormField label="Phone" optional>
              <Input type="tel" autoComplete="tel" value={party.phone} onChange={set('phone')} />
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title="Billing Address">
          <FormGrid cols={6}>
            <FormField label="Street" className="sm:col-span-4">
              <Input autoComplete="address-line1" value={party.street} onChange={set('street')} />
            </FormField>
            <FormField label="Number" optional className="sm:col-span-2">
              <Input value={party.street_number} onChange={set('street_number')} />
            </FormField>
            <FormField label="Postal Code" className="sm:col-span-2">
              <Input autoComplete="postal-code" value={party.postal_code} onChange={set('postal_code')} />
            </FormField>
            <FormField label="City" className="sm:col-span-2">
              <Input autoComplete="address-level2" value={party.city} onChange={set('city')} />
            </FormField>
            <FormField label="Country" htmlFor="billing-country" className="sm:col-span-2">
              <OriginCountryCombobox id="billing-country" value={party.country_code} placeholder="Choose country"
                onChange={(code) => setParty((p) => ({ ...p, country_code: code }))} triggerClassName="w-full" />
            </FormField>
          </FormGrid>
        </FormSection>

        {error && <div className="text-xs text-destructive">{error}</div>}
        <Button className="w-full sm:w-auto" disabled={saving || missing} onClick={submit}>
          {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Continue
        </Button>
      </CardContent>
    </Card>
  );
}
