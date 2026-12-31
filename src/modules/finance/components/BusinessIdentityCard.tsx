/**
 * Business profile for invoicing — the full Novus-style setup (4 tabs):
 *  1. Billing / issuer — printed on invoices + transmitted to myDATA.
 *  2. Customer contact — shown in customer-facing emails.
 *  3. Personal / confidential — for support contact.
 *  4. My company — type / operating mode / main activity.
 *  + Bank & logo.
 */
import React, { useId, useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Save, Upload, Building2, ImageIcon, Copy, Sparkles, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubSegmented } from '@/components/core/hub';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Button } from '@/components/core/ui/button';
import { ISO_COUNTRY_OPTIONS, isoCountry } from '@/lib/vatCountries';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { aadeService } from '@/modules/myaade';
import { gemiService } from '@/services/gemiService';
import { AddressMapLink } from '@/components/business/crm/AddressMapLink';

type Lang = 'en' | 'gr';
type Field = { key: string; label: string; bilingual?: boolean; textarea?: boolean; placeholder?: string };

const BILLING: Field[] = [
  { key: 'business_name', label: 'Company Name', bilingual: true, placeholder: 'Acme S.A.' },
  { key: 'business_profession', label: 'Activity', bilingual: true, placeholder: 'Wholesale of building materials' },
  { key: 'business_vat', label: 'VAT number', placeholder: 'EL123456789' },
  { key: 'business_gemi', label: 'GEMI number', placeholder: '123456789000' },
  // EMPA/AMP packaging-producer number (N. 4819/2021 art. 11(7)). EOAN issues a plain
  // 2-5 digit number -- no prefix, no fixed width -- so the column carries a digits-only
  // CHECK and no length constraint. Printed in the issuer block of every sales document.
  { key: 'business_amp', label: 'EPR / packaging reg. no. (AMP)', placeholder: '12345' },
  { key: 'business_tax_office', label: 'Tax Office', bilingual: true, placeholder: 'FAE Athinon' },
  { key: 'business_address', label: 'Street', bilingual: true, placeholder: 'Ermou' },
  { key: 'business_street_number', label: 'Number', placeholder: '15' },
  { key: 'business_postal_code', label: 'Postal Code', placeholder: '10563' },
  { key: 'business_city', label: 'City', bilingual: true, placeholder: 'Athens' },
  { key: 'business_country', label: 'Country', bilingual: true, placeholder: 'Greece' },
  { key: 'business_country_code', label: 'Country Code' },
  { key: 'business_phone', label: 'Phone', placeholder: '+30 210 1234567' },
  { key: 'business_fax', label: 'Fax', placeholder: '+30 210 1234568' },
  { key: 'business_email', label: 'Email', placeholder: 'billing@acme.gr' },
  { key: 'business_other', label: 'Other', bilingual: true, placeholder: 'e.g. branch / notes' },
];
const CUSTOMER_CONTACT: Field[] = [
  { key: 'contact_title', label: 'Display Name / Brand', bilingual: true, placeholder: 'Acme' },
  { key: 'contact_email', label: 'Contact Email', placeholder: 'hello@acme.gr' },
  { key: 'contact_phone', label: 'Company Phone', placeholder: '+30 210 1234567' },
  { key: 'contact_fax', label: 'Fax', placeholder: '+30 210 1234568' },
  { key: 'contact_website', label: 'Website', placeholder: 'https://acme.gr' },
  { key: 'contact_linkedin', label: 'LinkedIn', placeholder: 'https://linkedin.com/company/acme' },
  { key: 'contact_facebook', label: 'Facebook', placeholder: 'https://facebook.com/acme' },
  { key: 'contact_hours', label: 'Opening Hours', placeholder: 'Mon–Fri 9:00–17:00' },
];
const PERSONAL: Field[] = [
  { key: 'responsible_name', label: 'Responsible Person', placeholder: 'Maria Papadopoulou' },
  { key: 'personal_landline', label: 'Landline', placeholder: '+30 210 1234567' },
  { key: 'personal_mobile', label: 'Mobile', placeholder: '+30 69x xxx xxxx' },
  { key: 'notification_email', label: 'Notifications Email', placeholder: 'alerts@acme.gr' },
  { key: 'correspondence_address', label: 'Correspondence Address', placeholder: 'Ermou 15, 10563 Athens' },
  { key: 'personal_notes', label: 'Notes & Instructions', textarea: true, placeholder: 'Anything we should know…' },
];
const COMPANY_TYPES = [
  'Sole proprietor / Freelancer', 'Small business (2–10 people)',
  'Medium business (11–50 people)', 'Large business (50+ people)',
];
const MAIN_ACTIVITIES = [
  { group: 'Commerce', items: ['Retail & Wholesale', 'Retail only', 'Wholesale only', 'Food service / Café'] },
  { group: 'Services', items: ['Architect/Engineer/Contractor', 'Lawyer/Notary', 'Accounting services', 'Psychologists/Therapists', 'Technical trade (Electrician/Plumber/etc.)', 'Healthcare professional', 'Tourism/Accommodation', 'NGO', 'Other'] },
];

export interface Kad { code: string; description: string; description_en: string; primary: boolean }

const ALL_TEXT_FIELDS = [...BILLING, ...CUSTOMER_CONTACT, ...PERSONAL];

interface Props {
  workspaceId: string;
  /** Start Here: autosave (its Continue writes nothing), signup prefill, operator-funded ΑΑΔΕ lookup. */
  onboarding?: boolean;
  onSaved?: () => void;
}

function buildPatch(workspaceId: string, data: Record<string, any>): Record<string, any> {
  const patch: Record<string, any> = { workspace_id: workspaceId, updated_at: new Date().toISOString() };
  for (const f of ALL_TEXT_FIELDS) {
    if (!f.bilingual) { patch[f.key] = data[f.key] ?? null; continue; }
    // The form opens in EN but Novus and every completeness check read the base column.
    const base = data[f.key] || null;
    const en = data[`${f.key}_en`] || null;
    patch[f.key] = base ?? en;
    patch[`${f.key}_en`] = en ?? base;
  }
  patch.business_company_type = data.business_company_type ?? null;
  patch.business_seasonal = !!data.business_seasonal;
  patch.main_activity = data.main_activity ?? null;
  patch.business_activities = ((data.business_activities ?? []) as Kad[])
    .filter((k) => k.code.trim() || k.description.trim())
    .map((k) => ({ code: k.code.trim(), description: k.description.trim(), description_en: k.description_en.trim() || k.description.trim(), primary: !!k.primary }));
  return patch;
}

/** ΑΑΔΕ activities win by code; KADs typed by hand that ΑΑΔΕ does not list are kept. */
function mergeKads(cur: Kad[] | undefined, aade: { code: string | null; description: string | null }[], primaryCode: string | null, primaryEn: string | null): Kad[] {
  const byCode = new Map<string, Kad>();
  for (const k of cur ?? []) byCode.set(k.code, { ...k, primary: false });
  for (const a of aade) {
    if (!a.code) continue;
    const prev = byCode.get(a.code);
    byCode.set(a.code, {
      code: a.code,
      description: a.description ?? prev?.description ?? '',
      description_en: (a.code === primaryCode ? primaryEn : null) ?? prev?.description_en ?? a.description ?? '',
      primary: a.code === primaryCode,
    });
  }
  const out = Array.from(byCode.values());
  if (out.length && !out.some((k) => k.primary)) out[0].primary = true;
  return out;
}

export const BusinessIdentityCard: React.FC<Props> = ({ workspaceId, onboarding = false, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  const { user } = useAuth();
  const [data, setData] = useState<Record<string, any>>({});
  const [dirty, setDirty] = useState(false);
  const latest = useRef({ data, dirty });
  latest.current = { data, dirty };
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const [lang, setLang] = useState<Lang>('en');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [aadeLoading, setAadeLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    supabase.from('finance_settings').select('*').eq('workspace_id', workspaceId).maybeSingle()
      .then(({ data: row }) => {
        if (cancelled) return;
        const r: Record<string, any> = row ?? { workspace_id: workspaceId };
        const signupVat = String(user?.user_metadata?.vat_number ?? '').replace(/[^0-9]/g, '');
        const prefill: Record<string, any> = {};
        if (onboarding && !r.business_email && user?.email) prefill.business_email = user.email;
        if (onboarding && !r.business_vat && signupVat.length === 9) prefill.business_vat = signupVat;
        setData({ ...r, ...prefill });
        if (Object.keys(prefill).length) setDirty(true);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [workspaceId, onboarding, user?.email, user?.user_metadata?.vat_number]);

  const set = (k: string, v: any) => { setData((d) => ({ ...d, [k]: v })); setDirty(true); };
  const setMany = (fn: (d: Record<string, any>) => Record<string, any>) => { setData(fn); setDirty(true); };
  const kads = (Array.isArray(data.business_activities) ? data.business_activities : []) as Kad[];

  const persist = useCallback(async (snapshot: Record<string, any>) => {
    // Accounts are managed in Settings → Accounts (single source), not here.
    const { error } = await supabase.from('finance_settings')
      .upsert(buildPatch(workspaceId, snapshot), { onConflict: 'workspace_id' });
    if (!error) onSavedRef.current?.();
    return error;
  }, [workspaceId]);

  const save = async () => {
    setSaving(true);
    try {
      const error = await persist(data);
      if (error) throw error;
      setDirty(false);
      toast({ title: 'Business profile saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!onboarding || !dirty || loading) return;
    const t = window.setTimeout(() => {
      const snapshot = latest.current.data;
      void persist(snapshot).then((error) => {
        if (error) toast({ title: 'Could not save your business details', description: error.message, variant: 'destructive' });
        else if (latest.current.data === snapshot) setDirty(false);
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [onboarding, dirty, loading, data, persist, toast]);

  // Leaving the step inside the debounce window still writes what was typed.
  useEffect(() => () => {
    if (onboarding && latest.current.dirty) void persist(latest.current.data);
  }, [onboarding, persist]);

  /** Prefill from ΑΑΔΕ by VAT: Greek into the base keys, the server translation into `_en`. No
   *  companyId — this is the workspace's OWN business, so nothing is cached onto a CRM row. */
  const lookupAade = async () => {
    const afm = String(data.business_vat ?? '').replace(/[^0-9]/g, '');
    if (afm.length !== 9) {
      toast({ title: 'Need a 9-digit VAT number', description: 'Type the Greek VAT (9 digits) in the VAT number field first.', variant: 'destructive' });
      return;
    }
    setAadeLoading(true);
    try {
      const res = await aadeService.lookup({ afm, reason: onboarding ? 'onboarding' : 'own_business', workspaceId, translate: true });
      if ('error' in res && res.error) {
        toast({ title: 'ΑΑΔΕ lookup failed', description: res.message || res.error, variant: 'destructive' });
        return;
      }
      if ('ok' in res && res.ok) {
        const r = res.basic_rec;
        const en = res.basic_rec_en ?? null;
        const primaryAct = res.activities.find((a) => a.kind === 1) ?? res.activities[0] ?? null;
        // `pick(current, greek, english)` — keep the current value if ΑΑΔΕ gave nothing.
        const pick = (cur: any, gr: string | null | undefined) => gr ?? cur;
        setMany((d) => ({
          ...d,
          // Greek (base) slots — the registered ΑΑΔΕ values.
          business_name: pick(d.business_name, r.onomasia),
          business_profession: pick(d.business_profession, primaryAct?.description),
          business_tax_office: pick(d.business_tax_office, r.doy_descr),
          business_address: pick(d.business_address, r.postal_address),
          business_city: pick(d.business_city, r.postal_area_description),
          // English (_en) slots — the server-side translation. Fall back to the Greek value
          // (better a filled field than an empty one) when translation was unavailable.
          business_name_en: pick(d.business_name_en, en?.onomasia ?? r.onomasia),
          business_profession_en: pick(d.business_profession_en, en?.primary_activity_descr ?? primaryAct?.description),
          business_tax_office_en: pick(d.business_tax_office_en, en?.doy_descr ?? r.doy_descr),
          business_address_en: pick(d.business_address_en, en?.postal_address ?? r.postal_address),
          business_city_en: pick(d.business_city_en, en?.postal_area_description ?? r.postal_area_description),
          // Non-bilingual (single-slot) fields.
          business_street_number: pick(d.business_street_number, r.postal_address_no),
          business_postal_code: pick(d.business_postal_code, r.postal_zip_code),
          business_activities: mergeKads(d.business_activities, res.activities, primaryAct?.code ?? null, en?.primary_activity_descr ?? null),
          business_country: d.business_country || 'Greece',
          business_country_en: d.business_country_en || 'Greece',
          business_country_code: d.business_country_code || 'GR',
        }));
        toast({
          title: 'Prefilled from ΑΑΔΕ',
          description: r.onomasia
            ? `Registered as ${r.onomasia}${en?.onomasia && en.onomasia !== r.onomasia ? ` (${en.onomasia})` : ''}. Review & Save.`
            : 'Review & Save.',
        });

        // ΓΕΜΗ enrichment: fills the GEMI number (ΑΑΔΕ doesn't return it) + the official
        // Latin-character company name, which is better than a machine transliteration for the
        // EN slot. Best-effort — a ΓΕΜΗ miss or unconfigured key never blocks the ΑΑΔΕ prefill.
        try {
          const g = await gemiService.lookup({ afm, reason: 'own_business', workspaceId });
          if ('ok' in g && g.ok) {
            setMany((d) => ({
              ...d,
              business_gemi: g.gemi.ar_gemi ?? d.business_gemi,
              // ΓΕΜΗ's official Latin name wins over the Haiku transliteration when present.
              business_name_en: g.gemi.name_en ?? d.business_name_en,
            }));
            if (g.gemi.ar_gemi) {
              toast({ title: 'ΓΕΜΗ number added', description: `Γ.Ε.ΜΗ.: ${g.gemi.ar_gemi}. Review & Save.` });
            }
          }
        } catch { /* GEMI is a best-effort add-on; ignore failures */ }
      }
    } finally { setAadeLoading(false); }
  };

  const copyBillingToContact = () => setMany((d) => ({
    ...d,
    contact_title: d.business_name ?? '', contact_email: d.business_email ?? '',
    contact_phone: d.business_phone ?? '', contact_fax: d.business_fax ?? '',
  }));

  const uploadLogo = async (file: File) => {
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) { toast({ title: 'PNG/JPG/WEBP only', variant: 'destructive' }); return; }
    setUploading(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png';
      const path = `business-logos/${workspaceId}.${ext}`;
      const { error: upErr } = await supabase.storage.from('generation-images').upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('generation-images').getPublicUrl(path);
      set('business_logo_path', path);
      // The upload succeeded; this row is what makes the logo the workspace's. Discarding the
      // result meant "Logo uploaded" fired while invoices kept printing the old one — the catch
      // cannot see it, because supabase-js resolves rather than throwing on a denial (#347).
      const { error: logoErr } = await supabase.from('finance_settings')
        .upsert({ workspace_id: workspaceId, business_logo_path: path }, { onConflict: 'workspace_id' });
      if (logoErr) throw logoErr;
      set('_logo_url', `${pub.publicUrl}?t=${Date.now()}`);
      toast({ title: 'Logo uploaded' });
    } catch (err: any) {
      toast({ title: 'Upload failed', description: err?.message, variant: 'destructive' });
    } finally { setUploading(false); }
  };

  const logoUrl = data._logo_url
    ?? (data.business_logo_path ? supabase.storage.from('generation-images').getPublicUrl(data.business_logo_path).data.publicUrl : null);

  if (loading) return <Card><CardContent className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></CardContent></Card>;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2"><Building2 className="h-4 w-4" /> Business Profile (Invoicing &amp; myDATA)</CardTitle>
        <div className="flex items-center gap-2">
          <LangToggle lang={lang} onChange={setLang} />
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />} Save
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="billing" className="space-y-4">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
            {[['billing', '1. Billing'], ['contact', '2. Customer Contact'], ['personal', '3. Personal'], ['company', '4. My Company']].map(([v, l]) => (
              <TabsTrigger key={v} value={v}>{l}</TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="billing">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-[1_1_16rem] text-xs text-muted-foreground">Shown when issuing e-invoices &amp; receipts and transmitted to myDATA — mandatory.</p>
              <div className="flex shrink-0 items-center gap-2">
                {/* The registered address as it will be printed — checkable on a map in one click. */}
                <AddressMapLink
                  address={{
                    street: data.business_address as string | null,
                    street_number: data.business_street_number as string | null,
                    postal_code: data.business_postal_code as string | null,
                    city: data.business_city as string | null,
                    country: data.business_country as string | null,
                  }}
                  variant="button"
                  label="Map"
                />
                <Button size="sm" variant="outline" onClick={lookupAade} disabled={aadeLoading}>
                  {aadeLoading ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />} Fetch from ΑΑΔΕ + ΓΕΜΗ
                </Button>
              </div>
            </div>
            <FieldGrid fields={BILLING} data={data} set={set} lang={lang} />
          </TabsContent>

          <TabsContent value="contact">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs text-muted-foreground">Shown in the emails your customers receive.</p>
              <Button size="sm" variant="outline" onClick={copyBillingToContact}><Copy className="h-3.5 w-3.5 mr-1" /> Copy from Billing</Button>
            </div>
            <FieldGrid fields={CUSTOMER_CONTACT} data={data} set={set} lang={lang} />
          </TabsContent>

          <TabsContent value="personal">
            <p className="text-xs text-muted-foreground mb-3">Personal &amp; confidential — used only for support contact, never shown publicly.</p>
            <FieldGrid fields={PERSONAL} data={data} set={set} lang={lang} />
          </TabsContent>

          <TabsContent value="company" className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-business-company-type`}>Company Type</Label>
              <Select value={data.business_company_type ?? ''} onValueChange={(v) => set('business_company_type', v)}>
                <SelectTrigger id={`${uid}-business-company-type`}><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>{COMPANY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-operating`}>Operating</Label>
              <Select value={data.business_seasonal ? 'seasonal' : 'all_year'} onValueChange={(v) => set('business_seasonal', v === 'seasonal')}>
                <SelectTrigger id={`${uid}-operating`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all_year">All Year Round</SelectItem>
                  <SelectItem value="seasonal">Seasonal</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-main-activity`}>Main Activity</Label>
              <Select value={data.main_activity ?? ''} onValueChange={(v) => set('main_activity', v)}>
                <SelectTrigger id={`${uid}-main-activity`}><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  {MAIN_ACTIVITIES.map((g) => (
                    <React.Fragment key={g.group}>
                      <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">{g.group}</div>
                      {g.items.map((it) => <SelectItem key={it} value={it}>{it}</SelectItem>)}
                    </React.Fragment>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold leading-none text-foreground">Activities (KAD)</span>
                <Button size="sm" variant="outline" onClick={() => set('business_activities', [...kads, { code: '', description: '', description_en: '', primary: kads.length === 0 }])}>Add KAD</Button>
              </div>
              <p className="text-xs text-muted-foreground">Prefill from ΑΑΔΕ fills every registered KAD. The primary one prints by default; pick another per invoice.</p>
              {kads.map((k, i) => {
                const upd = (patch: Partial<Kad>) => set('business_activities', kads.map((x, j) => (j === i ? { ...x, ...patch } : patch.primary ? { ...x, primary: false } : x)));
                return (
                  <div key={i} className="grid grid-cols-[6rem_1fr_1fr_auto_auto] items-center gap-2">
                    <Input className="h-8 font-mono text-xs" placeholder="KAD" value={k.code} onChange={(e) => upd({ code: e.target.value })} />
                    <Input className="h-8 text-xs" placeholder="Description (GR)" value={k.description} onChange={(e) => upd({ description: e.target.value })} />
                    <Input className="h-8 text-xs" placeholder="Description (EN)" value={k.description_en} onChange={(e) => upd({ description_en: e.target.value })} />
                    <label className="flex items-center gap-1 text-xs"><input type="radio" checked={k.primary} onChange={() => upd({ primary: true })} /> Primary</label>
                    <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => set('business_activities', kads.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /> Remove</Button>
                  </div>
                );
              })}
            </div>

            {/* Logo lives here now (the separate "Bank & Logo" tab was retired — bank
                details are managed in Settings → Accounts and print from there). */}
            <div className="space-y-2 pt-2 border-t border-hairline">
              <Label htmlFor={`${uid}-logo-printed-on-invoices`}>Logo (Printed on Invoices)</Label>
              <div className="flex items-center gap-4">
                <div className="h-20 w-40 rounded-md border border-hairline bg-muted/20 flex items-center justify-center overflow-hidden">
                  {logoUrl ? <img src={logoUrl} alt="logo" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground flex items-center gap-1"><ImageIcon className="h-4 w-4" /> No logo</span>}
                </div>
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  {uploading ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />} {logoUrl ? 'Replace' : 'Upload'} Logo
                </Button>
                <input id={`${uid}-logo-printed-on-invoices`} ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} />
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
};

const LangToggle: React.FC<{ lang: Lang; onChange: (l: Lang) => void }> = ({ lang, onChange }) => (
  <HubSegmented
    aria-label="Field language"
    value={lang}
    onChange={onChange}
    options={[
      { value: 'en', label: 'EN', title: 'English' },
      { value: 'gr', label: 'GR', title: 'Greek' },
    ]}
  />
);

const FieldGrid: React.FC<{ fields: Field[]; data: Record<string, any>; set: (k: string, v: any) => void; lang: Lang }> = ({ fields, data, set, lang }) => (
  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
    {fields.map((f) => {
      const bound = f.bilingual && lang === 'en' ? `${f.key}_en` : f.key;
      return (
        <div key={f.key} className={`space-y-1 ${f.textarea ? 'md:col-span-2' : ''}`}>
          <Label className="text-xs flex items-center gap-1">
            {f.label}
            {f.bilingual && <span className="text-xs uppercase text-muted-foreground">· {lang}</span>}
          </Label>
          {f.key === 'business_country_code'
            ? <SearchableSelect aria-label={f.label} placeholder="Pick a country" options={ISO_COUNTRY_OPTIONS} value={isoCountry(data[bound])} onChange={(v) => set(bound, v)} />
            : f.textarea
            ? <Textarea rows={2} value={data[bound] ?? ''} placeholder={f.placeholder} onChange={(e) => set(bound, e.target.value)} />
            : <Input value={data[bound] ?? ''} placeholder={f.placeholder} onChange={(e) => set(bound, e.target.value)} />}
        </div>
      );
    })}
  </div>
);
