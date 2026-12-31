/**
 * Business Details — the legal entity that processes payments + appears on invoices.
 *
 * Stored on `finance_settings.business_*` columns (one row per workspace, single
 * source of truth). The Finance module SettingsTab edits the same fields, so
 * updates here are immediately visible at /finance → Settings.
 *
 * Mounted as a settingsPanel on /admin/modules/payments/settings → Business.
 */
import React, { useId, useCallback, useEffect, useState } from 'react';
import { Loader2, Save, Building2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { ISO_COUNTRY_OPTIONS, isoCountry } from '@/lib/vatCountries';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';

interface Props { embedded?: boolean }

interface BusinessFields {
  business_name: string;
  business_vat: string;
  business_tax_office: string;
  business_address: string;
  business_city: string;
  business_postal_code: string;
  business_country_code: string;
  business_phone: string;
  business_email: string;
  business_website: string;
}

const EMPTY: BusinessFields = {
  business_name: '',
  business_vat: '',
  business_tax_office: '',
  business_address: '',
  business_city: '',
  business_postal_code: '',
  business_country_code: '',
  business_phone: '',
  business_email: '',
  business_website: '',
};

export const BusinessDetailsPanel: React.FC<Props> = (_props) => {
  const uid = useId();
  const { toast } = useToast();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [fields, setFields] = useState<BusinessFields>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const { activeWorkspaceId } = useWorkspace();
  const load = useCallback(async () => {
    try {
      setLoading(true);
      // The ACTIVE workspace, not the first one this user ever joined (#359 CM-22).
      //
      // `order('created_at').limit(1)` picks whichever membership is oldest, which for anyone in
      // more than one workspace is arbitrary and for the platform operator is the root workspace.
      // These panels write invoice numbering and the business identity that goes on documents, so
      // the wrong answer here configures a tenant nobody meant to touch — and the screen said
      // nothing about which one it had picked.
      const wsId = activeWorkspaceId;
      if (!wsId) throw new Error('No workspace selected');
      setWorkspaceId(wsId);

      const { data: settings } = await (supabase as any)
        .from('finance_settings')
        .select('business_name, business_vat, business_tax_office, business_address, business_city, business_postal_code, business_country_code, business_phone, business_email, business_website')
        .eq('workspace_id', wsId)
        .maybeSingle();

      if (settings) {
        setFields({ ...EMPTY, ...settings });
      }
    } catch (err: any) {
      toast({ title: 'Failed to load business details', description: err?.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast, activeWorkspaceId]);

  useEffect(() => { void load(); }, [load]);

  const handleSave = async () => {
    if (!workspaceId) return;
    try {
      setSaving(true);
      const { error } = await (supabase as any)
        .from('finance_settings')
        .upsert({ workspace_id: workspaceId, ...fields }, { onConflict: 'workspace_id' });
      if (error) throw error;
      toast({ title: 'Business details saved' });
    } catch (err: any) {
      toast({ title: 'Failed to save', description: err?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const update = (k: keyof BusinessFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFields(prev => ({ ...prev, [k]: e.target.value }));

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <CardTitle className="font-light flex items-center gap-2">
          <Building2 className="h-4 w-4 text-primary" />
          Business Details
        </CardTitle>
        <CardDescription>
          The legal entity that processes payments. Shown on invoices, used as the Stripe
          statement descriptor source, and printed on every customer-facing document. One
          source of truth — also editable at <code>/finance → Settings</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Legal / Trading Name *" value={fields.business_name} onChange={update('business_name')} disabled={saving} placeholder="Acme Materials GmbH" />
          <Field label="VAT number" value={fields.business_vat} onChange={update('business_vat')} disabled={saving} placeholder="EL123456789" />
          <Field label="Tax Office" value={fields.business_tax_office} onChange={update('business_tax_office')} disabled={saving} />
          <Field label="Phone" value={fields.business_phone} onChange={update('business_phone')} disabled={saving} />
          <Field label="Email" value={fields.business_email} onChange={update('business_email')} disabled={saving} type="email" />
          <Field label="Website" value={fields.business_website} onChange={update('business_website')} disabled={saving} placeholder="https://example.com" />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`${uid}-business-address`} className="text-sm">Address</Label>
          <Input id={`${uid}-business-address`} value={fields.business_address} onChange={update('business_address')} disabled={saving} placeholder="Street + number" />
          <div className="grid grid-cols-3 gap-2">
            <Input value={fields.business_postal_code} onChange={update('business_postal_code')} disabled={saving} placeholder="Postal Code" />
            <Input value={fields.business_city} onChange={update('business_city')} disabled={saving} placeholder="City" className="col-span-1" />
            <SearchableSelect aria-label="Country" placeholder="Country" options={ISO_COUNTRY_OPTIONS} disabled={saving} value={isoCountry(fields.business_country_code)} onChange={(v) => setFields((prev) => ({ ...prev, business_country_code: v }))} />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} disabled={saving || !fields.business_name.trim()}>
            {saving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</> : <><Save className="h-4 w-4 mr-2" />Save Business Details</>}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

const Field: React.FC<{
  label: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  placeholder?: string;
  type?: string;
}> = ({ label, value, onChange, disabled, placeholder, type }) => (
  <div className="space-y-1">
    <Label className="text-xs">{label}</Label>
    <Input type={type || 'text'} value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} />
  </div>
);
