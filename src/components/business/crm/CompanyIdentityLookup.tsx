// The ONE "who is this business?" control: VAT/ΑΦΜ → ΑΑΔΕ → ΓΕΜΗ → web research (Greek), or
// VIES → web research (rest of EU), with a live progress line and a verified strip, then the
// company name it resolved.
import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Loader2, Search, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { VatCountryCombobox } from '@/components/core/VatCountryCombobox';
import { VAT_COUNTRY_OPTIONS, toVatPrefix } from '@/lib/vatCountries';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { lookupBusinessIdentity, providerFor } from '@/services/identity/registry';
import { researchCompany, summarizeResearch } from '@/modules/crm/services/companyResearch';
import type { CompanyIdentityDraft } from './companyIdentity';

// The draft shape + the pure derivations live in `./companyIdentity` so they are testable in the
// node test environment. Re-exported here so consumers have one import to reach for.
export {
  emptyCompanyIdentity,
  companyIdentityPayload,
  normalizeVat,
  CRM_VAT_COLUMN,
} from './companyIdentity';
export type { CompanyIdentityDraft, CompanyIdentityVerification } from './companyIdentity';

interface Props {
  value: CompanyIdentityDraft;
  onChange: (next: CompanyIdentityDraft) => void;
  /** Told when a lookup starts/ends so the host can disable its own Save while it runs. */
  onBusyChange?: (busy: boolean) => void;
  /** Enter in the name field. */
  onSubmit?: () => void;
  disabled?: boolean;
  nameLabel?: string;
  namePlaceholder?: string;
  autoFocusName?: boolean;
  /** Focus the VAT box instead, so Enter runs the registry lookup on a seeded number. */
  autoFocusVat?: boolean;
  /** Run the registry lookup once on mount: the click that opened this already asked for it. */
  autoLookup?: boolean;
  /** Rendered under the verified strip — e.g. a "this VAT is already in CRM" warning. */
  children?: React.ReactNode;
}

export const CompanyIdentityLookup: React.FC<Props> = ({
  value,
  onChange,
  onBusyChange,
  onSubmit,
  disabled,
  nameLabel = 'Company Name *',
  namePlaceholder = 'e.g. Acme Tiles S.A.',
  autoFocusName,
  autoFocusVat,
  autoLookup,
  children,
}) => {
  const uid = useId();
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  // Instance-scoped: the control is generic, so two could legitimately mount at once and a fixed
  // id would point both labels at the first input.
  const nameFieldId = useId();
  const [busy, setBusy] = useState(false);
  // Sub-phase label while the chain runs ("Checking ΓΕΜΗ registry…").
  const [statusLine, setStatusLine] = useState<string | null>(null);

  const patch = (p: Partial<CompanyIdentityDraft>) => onChange({ ...value, ...p });
  // Opened by a lookup that could not answer; always open for a country no registry covers.
  const [manualOpen, setManualOpen] = useState(false);
  // Why the registry could not fill this in. Kept on screen: a toast is gone before it is read.
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const noRegistry = !providerFor(value.countryCode.trim().toUpperCase());
  const showManual = !value.verified && (value.countryCode !== 'EL' || manualOpen || !!lookupNote);
  const countryName = VAT_COUNTRY_OPTIONS.find((o) => o.code === value.countryCode)?.name ?? value.countryCode;

  // "GB 123 4567 89" typed into the VAT box: the prefix IS the country, so switch to it.
  const onVatInput = (raw: string) => {
    setLookupNote(null);
    const m = /^([A-Za-z]{2})[\s.-]*([A-Za-z]?\d.*)$/.exec(raw.trim());
    const cc = m ? toVatPrefix(m[1]) : '';
    if (m && cc !== value.countryCode && VAT_COUNTRY_OPTIONS.some((o) => o.code === cc)) {
      patch({ countryCode: cc, vatNumber: m[2] });
      return;
    }
    patch({ vatNumber: raw });
  };

  const patchAddress = (p: Record<string, string>) => {
    const fields: Record<string, any> = { ...value.fields, ...p, country_code: value.countryCode, country: countryName };
    const line = [
      [fields.street, fields.street_number].filter(Boolean).join(' '),
      [fields.postal_code, fields.city].filter(Boolean).join(' '),
      countryName,
    ].filter(Boolean).join(', ');
    onChange({ ...value, fields: { ...fields, address: line } });
  };
  const setBusyBoth = (b: boolean) => { setBusy(b); onBusyChange?.(b); };

  /**
   * Soft-identity enrichment (website, socials, phone, email, description, industry) for the
   * NON-Greek path, where VIES has already resolved the legal identity. Runs the shared chain
   * with the registry legs inert — a non-Greek VAT skips ΑΑΔΕ/ΓΕΜΗ by construction — so the
   * blank-only fill rules stay identical to every other CRM surface.
   */
  const runEnrichment = async (
    draft: CompanyIdentityDraft,
    companyName: string,
    countryName: string | null,
    vat: string,
  ) => {
    if (!companyName) return;
    const res = await researchCompany({
      name: companyName,
      countryName: countryName ?? undefined,
      vatNumber: vat || undefined,
      workspaceId: activeWorkspaceId ?? undefined,
      reason: 'crm_enrichment',
      existing: draft.fields,
      onProgress: setStatusLine,
    });
    if (Object.keys(res.fields).length > 0) {
      onChange({ ...draft, fields: { ...draft.fields, ...res.fields } });
      toast({ title: 'Business info found', description: summarizeResearch(res.steps) });
    }
  };

  const runLookup = async () => {
    const cc = value.countryCode.trim().toUpperCase();
    const vat = value.vatNumber.trim();
    if (!vat) {
      toast({ title: 'Enter a VAT number', description: 'Type the VAT / ΑΦΜ to research first.', variant: 'destructive' });
      return;
    }
    setBusyBoth(true);
    try {
      // Which authority answers for this country is the registry's decision, not this
      // component's (#329). The old code hardcoded EL→ΑΑΔΕ / EU→VIES / else→shrug here, which
      // meant adding a country's registry required editing every call site that verifies a VAT.
      const provider = providerFor(cc);
      const res = await lookupBusinessIdentity({
        countryCode: cc,
        vatNumber: vat,
        name: value.name.trim() || undefined,
        workspaceId: activeWorkspaceId ?? undefined,
        onProgress: setStatusLine,
      });

      if (res.skippedReason === 'unsupported_country' || res.skippedReason === 'bad_input') {
        // A real answer, not a fallthrough: this country has no registry we can ask.
        setLookupNote(res.message || 'No registry can check this number.');
        return;
      }
      if (res.valid === null) {
        setLookupNote(`${provider?.label ?? 'The registry'} is unavailable right now.`);
        return;
      }
      if (res.valid === false) {
        setLookupNote(`${provider?.label ?? 'The registry'} does not recognise ${value.countryCode}${vat}.`);
        return;
      }

      const fields: Record<string, any> = { ...value.fields, ...(res.fields ?? {}) };
      const next: CompanyIdentityDraft = {
        ...value,
        fields,
        name: res.legalName || value.name,
        verified: {
          name: (fields.vat_validated_name as string) ?? res.legalName ?? null,
          address: (fields.vat_validated_address as string) ?? res.address ?? null,
          source: res.provider,
          gemiNumber: (fields.gemi_number as string) ?? null,
        },
      };
      onChange(next);
      toast({
        title: res.legalName ? `Verified as ${res.legalName}` : 'VAT verified',
        // Registries answering in Cyrillic/Greek get the Latin rendering alongside, so the toast
        // is readable to a Latin-script user without displacing the authoritative name.
        description: res.legalNameLatin ? `(${res.legalNameLatin})` : res.message,
      });

      // Only when the provider has not already done it — ΑΑΔΕ's lookup IS the enrichment chain,
      // and running it twice would repeat the TAXISnet audit entry it writes to the business.
      if (!provider?.enrichesAutomatically) {
        const countryName = VAT_COUNTRY_OPTIONS.find((o) => o.code === cc)?.name ?? null;
        await runEnrichment(next, res.legalName || next.name, countryName, vat);
      }
    } finally {
      setBusyBoth(false);
      setStatusLine(null);
    }
  };

  const autoRan = useRef(false);
  useEffect(() => {
    if (!autoLookup || autoRan.current || noRegistry || !value.vatNumber.trim() || value.verified) return;
    autoRan.current = true;
    void runLookup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // No registry covers the country: research the business by its name instead.
  const runWebSearch = async () => {
    const name = value.name.trim();
    if (!name) {
      toast({ title: 'Enter the company name first', description: `No registry covers ${countryName}; the web search goes by name.`, variant: 'destructive' });
      return;
    }
    setBusyBoth(true);
    try {
      await runEnrichment(value, name, countryName, value.vatNumber.trim());
    } finally {
      setBusyBoth(false);
      setStatusLine(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* VAT research */}
      <div className="space-y-2">
        <Label htmlFor={`${uid}-vat-number`} className="text-xs">VAT / ΑΦΜ lookup (optional)</Label>
        <div className="flex gap-2">
          <VatCountryCombobox
            value={value.countryCode}
            onChange={(v) => {
              const cc = v || 'EL';
              setLookupNote(null);
              const typedAddress = !value.verified && value.fields.country_code;
              patch(typedAddress
                ? { countryCode: cc, fields: { ...value.fields, country_code: cc, country: VAT_COUNTRY_OPTIONS.find((o) => o.code === cc)?.name ?? cc } }
                : { countryCode: cc });
            }}
            triggerClassName="w-32 shrink-0"
          />
          <Input id={`${uid}-vat-number`}
            value={value.vatNumber}
            autoFocus={autoFocusVat}
            onChange={(e) => onVatInput(e.target.value)}
            placeholder={value.countryCode === 'EL' ? '9-digit ΑΦΜ' : noRegistry ? 'Tax ID (optional)' : 'VAT number'}
            disabled={disabled || busy}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void (noRegistry ? runWebSearch() : runLookup()); } }}
          />
          <Button type="button" variant="outline" onClick={() => void (noRegistry ? runWebSearch() : runLookup())} disabled={disabled || busy} className="shrink-0">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : noRegistry ? <Search className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
            <span className="ml-1">{noRegistry ? 'Search web' : value.countryCode === 'EL' ? 'ΑΑΔΕ' : 'VIES'}</span>
          </Button>
        </div>
        {busy && (
          <div className="space-y-1.5" aria-live="polite">
            <div className="progress-indeterminate" />
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {statusLine ?? 'Contacting the registry…'}
            </div>
          </div>
        )}
        {!busy && value.verified && (
          <div className="flex items-start gap-2 rounded-md border border-hairline bg-surface-sunken p-2 text-xs">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <div>
              <span className="font-medium text-foreground">{value.verified.name || 'Verified'}</span>
              {value.verified.address && <span className="text-muted-foreground"> · {value.verified.address}</span>}
              <span className="text-muted-foreground"> ({value.verified.source.toUpperCase()})</span>
              {value.verified.gemiNumber && <span className="text-muted-foreground"> · Γ.Ε.ΜΗ. {value.verified.gemiNumber}</span>}
            </div>
          </div>
        )}
        {children}
        {noRegistry && !value.verified && (
          <p className="text-[11px] text-muted-foreground">
            No registry covers {countryName}. Fill in the billing address below, or search the web by name to prefill it.
          </p>
        )}
        {lookupNote && !value.verified && (
          <p className="rounded-md border border-hairline bg-[hsl(var(--accent-soft))] p-2 text-xs text-[hsl(var(--accent-text))]">
            {lookupNote} You can still add them: type the name and billing address below — the VAT number is kept as entered.
          </p>
        )}
        {!showManual && !value.verified && (
          <button type="button" className="mt-1 block text-xs text-[hsl(var(--accent-text))] hover:underline" onClick={() => setManualOpen(true)}>
            Enter the address manually
          </button>
        )}
      </div>

      {/* Name — required, prefilled from the lookup */}
      <div className="space-y-1.5">
        <Label htmlFor={nameFieldId} className="text-xs">{nameLabel}</Label>
        <Input
          id={nameFieldId}
          value={value.name}
          autoFocus={autoFocusName}
          disabled={disabled}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={namePlaceholder}
          onKeyDown={(e) => { if (e.key === 'Enter' && onSubmit) { e.preventDefault(); onSubmit(); } }}
        />
      </div>

      {showManual && (
        <div className="space-y-2">
          <Label className="text-xs">Billing Address · {countryName}</Label>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <Input aria-label="Street" placeholder="Street" disabled={disabled} value={String(value.fields.street ?? '')} onChange={(e) => patchAddress({ street: e.target.value })} />
            <Input aria-label="Number" placeholder="No." disabled={disabled} value={String(value.fields.street_number ?? '')} onChange={(e) => patchAddress({ street_number: e.target.value })} />
          </div>
          <div className="grid grid-cols-[8rem_1fr] gap-2">
            <Input aria-label="Postal Code" placeholder="Postal code" disabled={disabled} value={String(value.fields.postal_code ?? '')} onChange={(e) => patchAddress({ postal_code: e.target.value })} />
            <Input aria-label="City" placeholder="City" disabled={disabled} value={String(value.fields.city ?? '')} onChange={(e) => patchAddress({ city: e.target.value })} />
          </div>
        </div>
      )}
    </div>
  );
};

export default CompanyIdentityLookup;
