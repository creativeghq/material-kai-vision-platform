import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Pipette, Upload, X } from 'lucide-react';

import { WebsiteBrandGuide } from '@/components/core/Profile/WebsiteBrandGuide';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';

import {
  BRAND_KIT_COLOR_FIELDS, BRAND_KIT_COLOR_LABELS, BRAND_KIT_FONTS, isHexColor, type BrandKitColorField,
} from '../creativeVocabulary';
import { logoColours } from '../logoImage';
import { creativeStudioService, logoPublicUrl, type BrandKitInput, type BrandWebsite, type CreativeBrand } from '../services/creativeStudioService';

const EMPTY: BrandKitInput = {
  logo_storage_path: null, logo_dark_storage_path: null, color_primary: null, color_secondary: null,
  color_accent: null, color_text: null, font_family: null, tagline: null, default_cta: null, disclaimer: null,
};
const NO_FONT = '__none';
const WHOLE_WORKSPACE = '__workspace';
type LogoField = 'logo_storage_path' | 'logo_dark_storage_path';

function LogoPicker({ label, hint, path, fallbackUrl, busy, onPick, onClear, dark }: {
  label: string; hint: string; path: string | null; fallbackUrl?: string | null; busy: boolean; dark?: boolean;
  onPick: (f: File) => void; onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const url = logoPublicUrl(path) ?? fallbackUrl ?? null;
  return (
    <FormField label={label} hint={path ? hint : fallbackUrl ? 'Taken from the company until you upload one here.' : hint} optional={dark}>
      <div className="flex items-center gap-3">
        <div className={`flex h-16 w-28 items-center justify-center rounded-sm border border-hairline ${dark ? 'bg-neutral-900' : 'bg-white'}`}>
          {url ? <img src={url} alt={label} className="max-h-14 max-w-[6.5rem] object-contain" /> : <span className="text-xs text-muted-foreground">No logo</span>}
        </div>
        <input ref={input} type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ''; }} />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Upload
        </Button>
        {path && <Button type="button" variant="ghost" size="sm" onClick={onClear}><X className="mr-1 h-4 w-4" />Remove</Button>}
      </div>
    </FormField>
  );
}

export const BrandKitTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [form, setForm] = useState<BrandKitInput>(EMPTY);
  const [used, setUsed] = useState<CreativeBrand | null>(null);
  const [websites, setWebsites] = useState<BrandWebsite[]>([]);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<LogoField | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    Promise.all([creativeStudioService.getBrandKit(workspaceId, siteId), creativeStudioService.listWebsites(workspaceId)])
      .then(([kit, sites]) => {
        if (!live) return;
        setUsed(kit.used);
        setWebsites(sites);
        const { id: _i, website_id: _s, workspace_id: _w, updated_at: _u, updated_by: _b, ...rest } = kit.own ?? { ...EMPTY, id: '', website_id: null, workspace_id: '', updated_at: '', updated_by: null };
        setForm(rest);
      })
      .catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [workspaceId, siteId]);

  const set = <K extends keyof BrandKitInput>(key: K, value: BrandKitInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (v: string) => (v.trim() ? v : null);

  const upload = async (field: LogoField, file: File) => {
    setUploading(field);
    try {
      set(field, await creativeStudioService.uploadLogo(workspaceId, file));
    } catch (e) {
      toast({ title: 'Logo not uploaded', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setUploading(null);
    }
  };

  const voiceSite = siteId ?? websites[0]?.id ?? null;
  const ownLogo = Boolean(form.logo_storage_path || form.logo_dark_storage_path);
  const inheritedLogo = ownLogo ? null : logoPublicUrl(used?.logo_storage_path);
  const inherited = (field: BrandKitColorField) => (siteId && !form.color_primary ? used?.[field] ?? null : null);
  const taken = (field: 'tagline' | 'default_cta' | 'disclaimer') => (siteId && used?.[field] ? `From the company: ${used[field]}` : undefined);
  const logoUrl = logoPublicUrl(form.logo_storage_path) ?? inheritedLogo;
  const fromLogo = async () => {
    try {
      const [primary, accent] = await logoColours(logoUrl!);
      if (!primary) { toast({ title: 'No colour found', description: 'This logo is black, white or grey. Choose the colours yourself.' }); return; }
      setForm((f) => ({ ...f, color_primary: primary, color_accent: accent ?? f.color_accent }));
    } catch (e) { toast({ title: 'The logo could not be read', description: (e as Error).message, variant: 'destructive' }); }
  };
  const badColours = BRAND_KIT_COLOR_FIELDS.filter((f) => form[f] !== null && !isHexColor(form[f]));

  const save = async () => {
    if (badColours.length) return;
    setSaving(true);
    try {
      await creativeStudioService.saveBrandKit(workspaceId, siteId, form);
      toast({ title: 'Brand kit saved', description: 'New creatives use it from now on.' });
    } catch (e) {
      toast({ title: 'Brand kit not saved', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <Card><div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading the brand kit</div></Card>;
  }
  if (error) return <Card><p className="p-6 text-sm text-destructive">Could not load the brand kit: {error}</p></Card>;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Brand Kit</CardTitle>
          <CardDescription>
            How your creatives look. How they sound is set in the{' '}
            <Link className="text-primary underline" to={voiceSite ? `/websites/${voiceSite}?section=articles&view=brand` : '/profile?tab=websites'}>Brand Profile</Link> of the website
            {used?.name ? `, and they are signed as ${used.name}.` : '.'}
          </CardDescription>
        </div>
        <WebsiteBrandGuide websiteId={voiceSite} />
      </CardHeader>
      <CardContent className="space-y-6">
        {websites.length > 0 && (
          <FormGrid>
            <FormField label="Brand Of" hint={siteId ? 'Only for this website. What you leave empty is taken from the company.' : 'Used by every website that sets nothing of its own.'}>
              <Select value={siteId ?? WHOLE_WORKSPACE} onValueChange={(v) => setSiteId(v === WHOLE_WORKSPACE ? null : v)}>
                <SelectTrigger aria-label="Brand of"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={WHOLE_WORKSPACE}>Company</SelectItem>
                  {websites.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
        )}
        <FormSection title="Logos">
          <FormGrid>
            <LogoPicker label="Logo" hint="A transparent PNG or SVG, shown on light backgrounds. In an SVG, convert text to outlines: live text is not drawn." path={form.logo_storage_path}
              fallbackUrl={inheritedLogo} busy={uploading === 'logo_storage_path'}
              onPick={(f) => void upload('logo_storage_path', f)} onClear={() => set('logo_storage_path', null)} />
            <LogoPicker label="Logo on Dark" hint="A light version for dark backgrounds." path={form.logo_dark_storage_path} dark
              busy={uploading === 'logo_dark_storage_path'}
              onPick={(f) => void upload('logo_dark_storage_path', f)} onClear={() => set('logo_dark_storage_path', null)} />
          </FormGrid>
        </FormSection>

        <FormSection title="Colours and Type">
          <FormGrid cols={4}>
            {BRAND_KIT_COLOR_FIELDS.map((field: BrandKitColorField) => (
              <FormField key={field} label={BRAND_KIT_COLOR_LABELS[field]} optional={field !== 'color_primary'}
                hint={badColours.includes(field) ? 'Use a six-digit hex colour, e.g. #1F6F5C.' : undefined}>
                <div className="flex items-center gap-2">
                  <input type="color" aria-label={`${BRAND_KIT_COLOR_LABELS[field]} picker`} className="h-9 w-10 cursor-pointer rounded-sm border border-hairline bg-transparent"
                    value={isHexColor(form[field]) ? form[field]! : inherited(field) ?? '#000000'} onChange={(e) => set(field, e.target.value.toUpperCase())} />
                  <Input value={form[field] ?? ''} placeholder={inherited(field) ? `From the company: ${inherited(field)}` : '#1F6F5C'} maxLength={7}
                    onChange={(e) => set(field, text(e.target.value.toUpperCase()))} />
                </div>
              </FormField>
            ))}
          </FormGrid>
          {logoUrl && <Button type="button" variant="outline" size="sm" onClick={() => void fromLogo()}><Pipette className="h-4 w-4" />Take the colours from the logo</Button>}
          <FormGrid>
            <FormField label="Font" optional>
              <Select value={form.font_family ?? NO_FONT} onValueChange={(v) => set('font_family', v === NO_FONT ? null : v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_FONT}>Not Set</SelectItem>
                  {BRAND_KIT_FONTS.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title="Words on Every Creative">
          <FormGrid>
            <FormField label="Tagline" optional hint="Up to 160 characters.">
              <Input value={form.tagline ?? ''} placeholder={taken('tagline')} maxLength={160} onChange={(e) => set('tagline', text(e.target.value))} />
            </FormField>
            <FormField label="Default Call to Action" optional hint="Up to 60 characters, e.g. Book a table.">
              <Input value={form.default_cta ?? ''} placeholder={taken('default_cta')} maxLength={60} onChange={(e) => set('default_cta', text(e.target.value))} />
            </FormField>
          </FormGrid>
          <FormField label="Disclaimer" optional hint="Printed small where an ad needs it, e.g. prices include VAT.">
            <Textarea value={form.disclaimer ?? ''} placeholder={taken('disclaimer')} maxLength={500} rows={2} onChange={(e) => set('disclaimer', text(e.target.value))} />
          </FormField>
        </FormSection>

        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={saving || badColours.length > 0 || uploading !== null}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save brand kit
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
